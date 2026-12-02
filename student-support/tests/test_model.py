from pathlib import Path

import pytest

from app.ml import ModelService


@pytest.fixture(scope="module")
def trained_model():
    base = Path(__file__).resolve().parents[1]
    if not (base / "models" / "intent_model.joblib").exists():
        pytest.fail("Сначала обучите модель: python train.py")
    return ModelService(base)


@pytest.mark.parametrize(
    "question,expected",
    [
        ("Какие документы нужны для поступления?", "admission_documents"),
        ("Где находится библиотека?", "library"),
        ("Жатақхана бар ма?", "dormitory_info"),
        ("Сколько стоит обучение?", "tuition_fees"),
        ("Какая погода завтра?", "out_of_scope"),
    ],
)
def test_real_model_recognizes_student_topics(trained_model, question, expected):
    ranking = trained_model.predict(question)
    assert ranking[0]["intent"] == expected
    assert len(ranking) == 3
    probabilities = [item["probability"] for item in ranking]
    assert probabilities == sorted(probabilities, reverse=True)
    assert all(0 <= value <= 1 for value in probabilities)


def test_model_is_bilingual_and_institution_answers_are_loaded(trained_model):
    assert len(trained_model.intents()) >= 36
    for language in ("kk", "ru"):
        answer = trained_model.answer("about_university", language)
        assert "2018" in answer
        assert "[ЗАМЕНИТЬ:" not in answer
    assert trained_model.answer("library", "kz") == trained_model.answer("library", "kk")


def test_report_records_actual_evaluation(trained_model):
    metrics = trained_model.metrics()
    assert metrics
    # Значения проверяются после обучения и отражают реальный holdout, а не константу.
    accuracy = metrics.get("accuracy", metrics.get("test_accuracy"))
    assert accuracy is not None
    assert accuracy >= 0.85
    assert len(metrics["cv_scores"]) == 5
    assert all(0 <= score <= 1 for score in metrics["cv_scores"])
    assert set(trained_model.intents()).issubset(metrics["classification_report"])
