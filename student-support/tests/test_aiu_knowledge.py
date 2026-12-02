"""Числа AIU извлекаются из таблиц с обязательным годом и оговорками."""
import csv
from pathlib import Path

import pytest

from app.dialog import DialogManager
from app.knowledge import KnowledgeBase, SCORE_WARNINGS, WARNINGS
from app.ml import ModelService

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def knowledge():
    return KnowledgeBase(ROOT)


@pytest.fixture(scope="module")
def aiu_model():
    return ModelService(ROOT)


def digits(text):
    return "".join(character for character in text if character.isdigit())


def assert_unverified(result, language):
    assert result["verified"] is False
    assert result["answer"].count(WARNINGS[language]) == 1
    assert result["sources"]
    assert any(source["verified"] is False for source in result["sources"])


def test_psychology_grant_is_b041_88_and_four_grants_2025(knowledge):
    result = knowledge.lookup("баллы для психологии", "ru")
    assert result and result["intent"] == "grants_passing_scores"
    assert "B041" in result["answer"]
    assert "88" in result["answer"]
    assert "грантов: 4" in result["answer"]
    assert result["year"] == 2025
    assert "2026" in result["answer"]
    assert_unverified(result, "ru")


def test_law_tuition_in_kazakh_is_specific_but_has_no_invented_year(knowledge):
    result = knowledge.lookup("оқу ақысы құқықта қанша", "kk")
    assert result and result["intent"] == "tuition_fees"
    assert "6B04201" in result["answer"]
    assert "1490000" in digits(result["answer"])
    assert result["year"] is None
    assert "жылы көрсетілмеген" in result["answer"]
    assert_unverified(result, "kk")


@pytest.mark.parametrize("language,question", [
    ("ru", "Сколько стоит право в 2026 году?"),
    ("kk", "2026 жылы құқық оқу ақысы қанша?"),
])
def test_unknown_2026_tuition_returns_missing_data_and_contacts(knowledge, language, question):
    result = knowledge.lookup(question, language)
    assert result
    assert "[НЕТ ДАННЫХ:" in result["answer"]
    assert "2026" in result["answer"]
    assert result["year"] != 2026
    assert result["contact_offered"] is True
    assert "aiu" in result["answer"].lower()
    assert "1490000" not in digits(result["answer"])
    assert_unverified(result, language)


def test_unknown_2026_grant_is_explicitly_historical_not_current(knowledge):
    result = knowledge.lookup("Проходные баллы психология 2026", "ru")
    assert result
    assert "[НЕТ ДАННЫХ:" in result["answer"]
    assert "исторические" in result["answer"]
    assert result["year"] == 2025
    assert SCORE_WARNINGS["ru"] in result["answer"]
    assert_unverified(result, "ru")


def test_2026_tuition_guard_applies_before_program_disambiguation(knowledge):
    result = knowledge.lookup("Сколько стоит обучение в 2026 году?", "ru")
    assert result
    assert "[НЕТ ДАННЫХ:" in result["answer"] and "2026" in result["answer"]
    assert not result["suggestions"]
    assert result["contact_offered"] is True
    assert result["year"] is None


@pytest.mark.parametrize("question,language,comparison", [
    ("У меня 92 балла, хватит на грант психология?", "ru", "92 ≥ 88"),
    ("У меня 75 баллов, хватит на психологию?", "ru", "75 < 88"),
    ("Менде 90 балл психология грантқа жетеді ме?", "kk", "90 ≥ 88"),
])
def test_score_comparison_never_guarantees_admission(knowledge, question, language, comparison):
    result = knowledge.lookup(question, language)
    assert result
    assert comparison in result["answer"]
    assert SCORE_WARNINGS[language] in result["answer"]
    assert result["year"] == 2025
    assert_unverified(result, language)


def test_it_rural_quota_is_not_general_competition(knowledge):
    rural = knowledge.lookup("IT сельская квота баллы", "ru")
    general = knowledge.lookup("IT проходные баллы общий конкурс", "ru")
    assert rural and general
    assert "B057" in rural["answer"] and "80 баллов" in rural["answer"] and "грантов: 82" in rural["answer"]
    assert "B057" in general["answer"] and "81 баллов" in general["answer"] and "грантов: 72" in general["answer"]
    assert rural["year"] == general["year"] == 2025


def test_unknown_law_grant_and_unknown_rural_quota_are_not_fabricated(knowledge):
    law = knowledge.lookup("проходные баллы на право", "ru")
    psychology_rural = knowledge.lookup("психология сельская квота баллы", "ru")
    assert law and psychology_rural
    for result in (law, psychology_rural):
        assert "[НЕТ ДАННЫХ:" in result["answer"]
        assert result["contact_offered"] is True
    assert "грантов:" not in law["answer"]
    assert "сельская квота" in psychology_rural["answer"]


def test_unknown_program_offers_three_to_five_selectable_options(knowledge):
    result = knowledge.lookup("Сколько стоит обучение на неизвестной специальности?", "ru")
    assert result
    assert 3 <= len(result["suggestions"]) <= 5
    assert all(suggestion.get("message") and suggestion.get("label") for suggestion in result["suggestions"])
    assert "уточните" in result["answer"].lower()
    chosen = result["suggestions"][0]
    followup = knowledge.lookup(chosen["message"], "ru")
    assert followup and followup["intent"] == "tuition_fees"
    assert not followup["suggestions"]


def test_new_campus_question_does_not_reuse_previous_price_context(knowledge):
    result = knowledge.lookup("а где библиотека?", "ru", program="6B03103", topic="tuition_fees")
    assert result is None


def test_new_unknown_program_does_not_reuse_previous_psychology_price(knowledge):
    result = knowledge.lookup("Сколько стоит ветеринария?", "ru", program="6B03103", topic="tuition_fees")
    assert result and 3 <= len(result["suggestions"]) <= 5
    assert "1300000" not in digits(result["answer"])


def test_explicit_program_code_resolves_duplicate_names_unambiguously(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    fields = ["code", "name_ru", "name_kk", "price_year_kzt", "source", "verified", "year"]
    with (data_dir / "programs.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows([
            {"code": "6B00001", "name_ru": "Психология", "name_kk": "Психология", "price_year_kzt": "100", "source": "https://example.test/fixture", "verified": "false", "year": ""},
            {"code": "6B00002", "name_ru": "Психология", "name_kk": "Психология", "price_year_kzt": "200", "source": "https://example.test/fixture", "verified": "false", "year": ""},
        ])
    result = KnowledgeBase(tmp_path).lookup("Стоимость обучения 6B00001 Психология", "ru")
    assert result and not result["suggestions"]
    assert "100 ₸/год" in result["answer"]
    assert "6B00002" not in result["answer"]


@pytest.mark.parametrize("language,question", [
    ("ru", "Минимальный порог менеджмент"),
    ("kk", "Менеджмент шекті балл қанша?"),
])
def test_minimum_enrollment_score_is_not_the_grant_score(knowledge, language, question):
    result = knowledge.lookup(question, language)
    assert result and result["intent"] == "minimum_score"
    assert "B044" in result["answer"] and "75" in result["answer"]
    assert result["year"] == 2025
    assert SCORE_WARNINGS[language] in result["answer"]


def test_requested_dormitory_address_is_available_in_real_dialog(aiu_model):
    result = DialogManager(aiu_model).respond("amanat", "общага на Аманат адрес", "ru")
    assert result["intent"] == "dormitory_addresses"
    assert not result["fallback"]
    assert "Аманат" in result["answer"] and "14" in result["answer"]
    assert result["sources"]


def test_known_clubs_are_listed_in_real_dialog(aiu_model):
    result = DialogManager(aiu_model).respond("clubs", "какие клубы есть", "ru")
    assert result["intent"] == "student_clubs"
    assert not result["fallback"]
    answer = result["answer"].lower()
    for name in ["aiu tunes", "media guys", "itea", "basketball", "volleyball", "psychology", "student alliance", "journalists", "ozge", "zheti zhargy", "adal urpaq", "french"]:
        assert name in answer


@pytest.mark.parametrize("intent,language", [("library", "ru"), ("canteen", "kk"), ("admission_documents", "ru")])
def test_missing_faq_facts_keep_marker_and_offer_aiu_contacts(knowledge, intent, language):
    class KnownIntentModel:
        base_dir = ROOT

        def predict(self, text):
            return [{"intent": intent, "probability": 0.99}]

        def intents(self):
            return [intent, "contacts"]

    result = DialogManager(KnownIntentModel(), knowledge=knowledge).respond("missing", "Уточните данные", language)
    assert "[НЕТ ДАННЫХ:" in result["answer"]
    assert "aiu" in result["answer"].lower()
    assert "7172" in digits(result["answer"])
    assert result["sources"]
