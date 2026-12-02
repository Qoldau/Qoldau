from concurrent.futures import ThreadPoolExecutor

import pytest

from app.storage import CSVStorage, FAQ_FIELDS


def test_concurrent_anonymous_collection_does_not_lose_questions(tmp_path):
    storage = CSVStorage(tmp_path)
    with ThreadPoolExecutor(max_workers=5) as pool:
        ids = list(pool.map(lambda index: storage.collect(f"Реальный вопрос {index}", "ru"), range(20)))
    overview = storage.overview()
    assert len(set(ids)) == 20
    assert overview["stats"]["collected_count"] == 20
    assert len(overview["questions"]) == 20
    assert not list(storage.data_dir.glob("*.tmp"))


def test_feedback_requires_existing_message_and_updates_vote(tmp_path):
    storage = CSVStorage(tmp_path)
    with pytest.raises(KeyError):
        storage.feedback("missing-message", "up")
    storage.log_chat("session", "Вопрос", "ru", {
        "message_id": "answer-1", "intent": "library", "confidence": 0.9, "fallback": False,
    })
    storage.feedback("answer-1", "up")
    storage.feedback("answer-1", "down")
    stats = storage.overview()["stats"]
    assert stats["feedback_count"] == 1
    assert stats["positive_count"] == 0
    assert stats["negative_count"] == 1


def test_annotation_replaces_canonical_placeholder_and_marks_question(tmp_path):
    storage = CSVStorage(tmp_path)
    storage._write(storage.faq_path, [
        {"intent": "library", "language": "ru", "question": "Где библиотека?", "answer": "[ЗАМЕНИТЬ: адрес]"},
        {"intent": "library", "language": "kk", "question": "Кітапхана қайда?", "answer": "[ЗАМЕНИТЬ: мекенжай]"},
    ], FAQ_FIELDS)
    question_id = storage.collect("Как пройти в библиотеку?", "ru")
    storage.annotate(question_id, "library", "Библиотека: подтверждённые данные учебного заведения.", "ru")
    faq = storage._read(storage.faq_path)
    russian = [row for row in faq if row["intent"] == "library" and row["language"] == "ru"]
    assert len(russian) == 2
    assert len({row["answer"] for row in russian}) == 1
    assert "[ЗАМЕНИТЬ:" not in russian[0]["answer"]
    assert next(row for row in faq if row["language"] == "kk")["answer"] == "[ЗАМЕНИТЬ: мекенжай]"
    assert storage.overview()["questions"] == []
    with pytest.raises(ValueError):
        storage.annotate(question_id, "library", "Новый ответ", "ru")


def test_annotation_updates_source_year_and_preserves_other_records_metadata(tmp_path):
    storage = CSVStorage(tmp_path)
    storage._write(storage.faq_path, [
        {"intent": "library", "language": "ru", "question": "Библиотека?", "answer": "Старый ответ", "source_url": "https://aiu.kz/old", "verified": "true", "year": "2025", "review_note": "сохранить"},
        {"intent": "contacts", "language": "kk", "question": "Байланыс?", "answer": "AIU байланыстары", "source_url": "https://aiu.kz/", "verified": "true", "year": "2026", "review_note": "бастапқы"},
    ], [*FAQ_FIELDS, "review_note"])
    question_id = storage.collect("Уточните правила библиотеки?", "ru")
    storage.annotate(question_id, "library", "Проверенный ответ библиотеки", "ru", source_url="https://aiu.kz/library", verified=False, year=2025)
    rows = storage._read(storage.faq_path)
    library = [row for row in rows if row["intent"] == "library"]
    assert all(row["source_url"] == "https://aiu.kz/library" and row["verified"] == "false" and row["year"] == "2025" for row in library)
    assert library[0]["review_note"] == "сохранить"
    contacts = next(row for row in rows if row["intent"] == "contacts")
    assert contacts["source_url"] == "https://aiu.kz/" and contacts["verified"] == "true" and contacts["year"] == "2026"
    assert contacts["review_note"] == "бастапқы"
