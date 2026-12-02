"""Полнота данных AIU, исторические значения и отсутствие утечки тестовых фраз."""
import csv
import json
from collections import Counter
from pathlib import Path

from app.preprocess import normalize_text

ROOT = Path(__file__).resolve().parents[1]
CANONICAL_INTENTS = {
    "greeting", "goodbye", "thanks", "about_university", "admission_documents",
    "admission_deadlines", "tuition_fees", "grants_scholarships", "grants_passing_scores",
    "minimum_score", "courses_programs", "schedule", "dormitory_info",
    "dormitory_addresses", "dormitory_documents", "campus_address", "library",
    "canteen", "contacts", "student_clubs", "exams_retake", "double_degree",
    "out_of_scope", "grant_prediction", "club_aiu_tunes", "club_media_guys", "club_itea",
    "club_basketball", "club_volleyball", "club_psychology", "club_student_alliance",
    "club_journalists", "club_ozge_theatre", "club_zheti_zhargy",
    "club_adal_urpaq", "club_french_speaking",
    "grant_prediction",
}


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def test_faq_metadata_bilingual_coverage_and_missing_markers():
    rows = read_csv(ROOT / "data" / "faq.csv")
    assert rows
    assert {"intent", "language", "question", "answer", "source_url", "verified", "year"} <= rows[0].keys()
    assert set(row["intent"] for row in rows) == CANONICAL_INTENTS
    coverage = Counter((row["intent"], row["language"]) for row in rows)
    assert all(coverage[intent, language] >= 20 for intent in CANONICAL_INTENTS for language in ("ru", "kk"))
    assert all("[ЗАМЕНИТЬ:" not in row["answer"] for row in rows)
    assert any("[НЕТ ДАННЫХ:" in row["answer"] for row in rows)
    assert all(row["verified"].lower() in {"true", "false"} for row in rows)
    assert all(not row["year"] or (len(row["year"]) == 4 and row["year"].isdigit()) for row in rows)


def test_reserved_queries_cover_every_intent_without_training_overlap():
    cases = json.loads((ROOT / "reports" / "intent_test_cases.json").read_text(encoding="utf-8"))
    coverage = Counter((case["intent"], case["language"]) for case in cases)
    assert all(coverage[intent, language] >= 3 for intent in CANONICAL_INTENTS for language in ("ru", "kk"))
    training_questions = {normalize_text(row["question"]) for row in read_csv(ROOT / "data" / "faq.csv")}
    overlap = [case["question"] for case in cases if normalize_text(case["question"]) in training_questions]
    assert not overlap, f"Проверочные вопросы обнаружены в обучающем FAQ: {overlap}"


def test_programs_preserve_supplied_psychology_and_law_values():
    programs = read_csv(ROOT / "data" / "programs.csv")
    assert {"code", "name_kk", "name_ru", "price_year_kzt", "bb_group", "min_grant_score_2025", "grants_count_2025", "source", "verified"} <= programs[0].keys()
    rows = {row["code"]: row for row in programs}
    psychology = rows["6B03103"]
    assert psychology["bb_group"] == "B041"
    assert int(psychology["min_grant_score_2025"]) == 88
    assert int(psychology["grants_count_2025"]) == 4
    law = rows["6B04201"]
    assert int(law["price_year_kzt"]) == 1_490_000
    assert law["verified"].lower() == "false"
    assert not law["min_grant_score_2025"], "В исходной таблице нет проходного балла для права"
