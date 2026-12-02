import importlib
import subprocess

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.dialog import DialogManager
from app.storage import CSVStorage, FAQ_FIELDS


class APIModel:
    def __init__(self):
        self.reloaded = False

    def predict(self, text):
        return [
            {"intent": "library", "probability": 0.90},
            {"intent": "dormitory_info", "probability": 0.05},
            {"intent": "courses_programs", "probability": 0.02},
        ]

    def answer(self, intent, lang="ru"):
        return f"Готовый FAQ-ответ {intent} ({lang})"

    def intents(self):
        return ["library", "dormitory_info", "courses_programs"]

    def metrics(self):
        return {"accuracy": 0.90, "cv_mean": 0.88}

    def reload(self):
        self.reloaded = True


@pytest.fixture
def api(tmp_path, monkeypatch):
    main = importlib.import_module("app.main")
    storage = CSVStorage(tmp_path)
    storage._write(storage.faq_path, [
        {"intent": "library", "language": "ru", "question": "Библиотека?", "answer": "[ЗАМЕНИТЬ: данные]"},
    ], FAQ_FIELDS)
    model = APIModel()
    monkeypatch.setattr(main, "storage", storage)
    monkeypatch.setattr(main, "model", model)
    monkeypatch.setattr(main, "dialog", DialogManager(model))
    monkeypatch.setattr(main, "ADMIN_PASSWORD", "test-admin-password")
    main._request_times.clear()
    main._admin_sessions.clear()
    with TestClient(main.app) as client:
        yield client, main, storage, model
    main._request_times.clear()
    main._admin_sessions.clear()


@pytest.mark.parametrize("path", ["/", "/aiu", "/chat", "/grant-predictor", "/ml-demo", "/collect", "/admin", "/typography-test"])
def test_all_pages_render_html(api, path):
    client, _, _, _ = api
    response = client.get(path)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert "<html" in response.text.lower()


def test_chat_persists_then_feedback_updates_existing_vote(api):
    client, _, storage, _ = api
    response = client.post("/api/chat", json={"session_id": "test", "message": "Где библиотека?", "lang": "kk"})
    assert response.status_code == 200
    body = response.json()
    assert body["intent"] == "library" and body["fallback"] is False
    assert body["answer"].endswith("(kk)")
    assert client.post("/api/feedback", json={"message_id": body["message_id"], "value": 1}).status_code == 200
    assert client.post("/api/feedback", json={"message_id": body["message_id"], "value": "down"}).status_code == 200
    assert storage.overview()["stats"]["feedback_count"] == 1
    assert storage.overview()["stats"]["negative_count"] == 1
    assert client.post("/api/feedback", json={"message_id": "missing", "value": "up"}).status_code == 404


def test_validation_and_cross_origin_rejection(api):
    client, _, _, _ = api
    assert client.post("/api/chat", json={"session_id": "test", "message": "   "}).status_code == 422
    assert client.post("/api/predict", json={"text": ""}).status_code == 422
    assert client.post("/api/collect", json={"question": "Вопрос"}, headers={"Origin": "https://foreign.example"}).status_code == 403
    result = client.post("/api/predict", json={"text": "Библиотека"}).json()
    assert result["decision"] == "answered"
    assert len(result["top3"]) == 3
    assert result["threshold"] == 0.55


def test_demo_decision_refuses_out_of_scope_despite_high_probability(api, monkeypatch):
    client, _, _, model = api
    monkeypatch.setattr(model, "predict", lambda text: [{"intent": "out_of_scope", "probability": 0.99}])
    result = client.post("/api/predict", json={"text": "Какая погода завтра?"})
    assert result.status_code == 200
    assert result.json()["decision"] == "refused"


def test_admin_auth_collection_annotation_and_logout(api):
    client, _, storage, _ = api
    assert client.get("/api/admin").status_code == 401
    assert client.post("/api/admin/retrain").status_code == 401
    assert client.post("/api/admin/login", json={"password": "wrong"}).status_code == 401
    collected = client.post("/api/collect", json={"question": "Можно ли продлить книгу?", "language": "ru"})
    assert collected.status_code == 201
    question_id = collected.json()["id"]
    login = client.post("/api/admin/login", json={"password": "test-admin-password"})
    assert login.status_code == 200
    assert "httponly" in login.headers["set-cookie"].lower()
    overview = client.get("/api/admin").json()
    assert overview["questions"][0]["id"] == question_id
    annotation = {"question_id": question_id, "intent": "library", "answer": "Подтверждённый ответ библиотеки", "language": "ru", "source_url": "https://aiu.kz/library", "verified": False, "year": 2025}
    assert client.post("/api/admin/annotate", json=annotation).status_code == 200
    assert client.post("/api/admin/annotate", json=annotation).status_code == 409
    assert client.post("/api/admin/annotate", json={**annotation, "intent": "unknown_intent"}).status_code == 422
    assert storage.overview()["questions"] == []
    faq_rows = storage._read(storage.faq_path)
    assert all(row["source_url"] == "https://aiu.kz/library" and row["verified"] == "false" and row["year"] == "2025" for row in faq_rows)
    assert client.post("/api/admin/logout").status_code == 200
    assert client.get("/api/admin").status_code == 401


def test_example_admin_password_cannot_be_used(api, monkeypatch):
    client, main, _, _ = api
    monkeypatch.setattr(main, "ADMIN_PASSWORD", "change-this-before-use")
    response = client.post("/api/admin/login", json={"password": "change-this-before-use"})
    assert response.status_code == 503


@pytest.mark.parametrize("metadata", [{"source_url": "javascript:alert(1)"}, {"year": "26"}])
def test_invalid_source_and_year_are_rejected(api, metadata):
    client, _, _, _ = api
    client.post("/api/admin/login", json={"password": "test-admin-password"})
    response = client.post("/api/admin/annotate", json={
        "question_id": "test", "intent": "library", "answer": "Проверенный ответ", "language": "ru", **metadata,
    })
    assert response.status_code == 422


def test_training_hot_reloads_only_after_success(api, monkeypatch):
    _, main, _, model = api
    commands = []

    def successful_run(command, **kwargs):
        commands.append((command, kwargs))
        return subprocess.CompletedProcess(command, 0, stdout="trained", stderr="")

    monkeypatch.setattr(main.subprocess, "run", successful_run)
    result = main._run_training()
    assert result["ok"] is True
    assert model.reloaded is True
    assert commands[0][0][1].endswith("train.py")
    assert "shell" not in commands[0][1]
    assert not main._train_lock.locked()


def test_failed_training_keeps_existing_model_and_releases_lock(api, monkeypatch):
    _, main, _, model = api
    monkeypatch.setattr(main.subprocess, "run", lambda *args, **kwargs: subprocess.CompletedProcess(args[0], 1, "", "failure"))
    with pytest.raises(HTTPException) as error:
        main._run_training()
    assert error.value.status_code == 500
    assert model.reloaded is False
    assert not main._train_lock.locked()


def test_concurrent_training_is_rejected(api):
    _, main, _, _ = api
    main._train_lock.acquire()
    try:
        with pytest.raises(HTTPException) as error:
            main._run_training()
        assert error.value.status_code == 409
    finally:
        main._train_lock.release()


def test_annotation_cannot_write_during_training(api):
    client, main, storage, _ = api
    client.post("/api/admin/login", json={"password": "test-admin-password"})
    question_id = client.post("/api/collect", json={"question": "Как продлить книгу?"}).json()["id"]
    main._train_lock.acquire()
    try:
        response = client.post("/api/admin/annotate", json={
            "question_id": question_id, "intent": "library", "answer": "Проверенный ответ", "language": "ru",
        })
    finally:
        main._train_lock.release()
    assert response.status_code == 409
    assert storage.overview()["questions"][0]["id"] == question_id
    assert len(storage._read(storage.faq_path)) == 1
