import pytest

from app.dialog import DialogManager


class ControlledModel:
    """Управляемые вероятности позволяют независимо проверить границы диалога."""

    def __init__(self):
        self.last_query = None
        self.ranking = [
            {"intent": "library", "probability": 0.40},
            {"intent": "dormitory_info", "probability": 0.20},
            {"intent": "courses_programs", "probability": 0.10},
        ]

    def predict(self, text):
        self.last_query = text
        if "стоимость обучения" in text and "оқу ақысы" in text:
            return [{"intent": "tuition_fees", "probability": 0.95}, *self.ranking[1:]]
        return list(self.ranking)

    def answer(self, intent, lang="ru"):
        return f"FAQ:{intent}:{lang} [ЗАМЕНИТЬ: проверенные данные]"

    def intents(self):
        return ["library", "dormitory_info", "courses_programs", "tuition_fees", "contacts", "out_of_scope"]


def test_low_confidence_refuses_and_offers_three_topics():
    dialog = DialogManager(ControlledModel(), threshold=0.55)
    response = dialog.respond("student-a", "Неясный вопрос", "ru")
    assert response["fallback"] is True
    assert len(response["suggestions"]) == 3
    assert response["confidence"] == 0.40
    assert not response["contact_offered"]
    assert "FAQ:library" not in response["answer"]


@pytest.mark.parametrize("confidence,fallback", [(0.549, True), (0.55, False)])
def test_threshold_boundary(confidence, fallback):
    model = ControlledModel()
    model.ranking[0]["probability"] = confidence
    response = DialogManager(model, threshold=0.55).respond("student", "Библиотека", "ru")
    assert response["fallback"] is fallback


def test_two_unknowns_offer_human_but_sessions_are_isolated():
    dialog = DialogManager(ControlledModel())
    dialog.respond("student-a", "Непонятно", "ru")
    second = dialog.respond("student-a", "Снова непонятно", "ru")
    other = dialog.respond("student-b", "Непонятно", "ru")
    assert second["contact_offered"] is True
    assert "FAQ:contacts:" in second["answer"]
    assert other["contact_offered"] is False


def test_out_of_scope_never_returns_an_unrelated_topic_answer():
    model = ControlledModel()
    model.ranking[0] = {"intent": "out_of_scope", "probability": 0.95}
    response = DialogManager(model).respond("student", "Расскажи политические новости", "ru")
    assert response["intent"] == "out_of_scope"
    assert response["fallback"] is True
    assert "FAQ:library" not in response["answer"]


def test_success_resets_consecutive_failure_counter():
    model = ControlledModel()
    dialog = DialogManager(model)
    dialog.respond("student", "Непонятно", "ru")
    model.ranking[0] = {"intent": "library", "probability": 0.90}
    known = dialog.respond("student", "Библиотека", "ru")
    assert known["fallback"] is False
    assert known["answer"].startswith("FAQ:library:ru")
    model.ranking[0] = {"intent": "library", "probability": 0.30}
    unknown = dialog.respond("student", "Непонятно", "ru")
    assert unknown["contact_offered"] is False


def test_contextual_tuition_and_language_switch():
    model = ControlledModel()
    model.ranking[0] = {"intent": "courses_programs", "probability": 0.90}
    dialog = DialogManager(model)
    dialog.respond("student", "Какие есть программы?", "ru")
    response = dialog.respond("student", "а сколько это стоит?", "kk")
    assert model.last_query != "а сколько это стоит?"
    assert response["intent"] == "tuition_fees"
    assert response["fallback"] is False
    assert response["answer"].startswith("FAQ:tuition_fees:kk")
