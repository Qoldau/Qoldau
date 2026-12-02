"""Проверки сценария; искусственные значения ниже — только изолированные unit fixtures."""
import csv
import json
from copy import deepcopy
from pathlib import Path

import pytest

from app.grant_model import (GrantService, build_scenarios, load_config, normal_cdf,
    parse_quota, parse_score, temporal_backtest, threshold_interval,
    threshold_probability, train_v2, export_v2, v2_probability)

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def service():
    return GrantService(ROOT)


@pytest.mark.parametrize("text,expected", [
    ("у меня 102 балла, хватит на психологию?", 102),
    ("мен 95 жинадым, грантқа түсе аламын ба?", 95),
    ("Менде 88 ұпай", 88), ("141 балл", 141), ("0", 0),
    ("140", 140), ("ҰБТ: 99/140", 99), ("Балл: 97", 97),
    ("-1 балл", -1), ("102,5 балла", 102.5),
    ("Психология B041, данные 2025 года", None),
    ("телефон +7 7172 476677", None), ("стоимость 1300000 тенге", None),
])
def test_parse_score_keeps_invalid_score_for_validation(text, expected):
    assert parse_score(text) == expected


@pytest.mark.parametrize("text,quota", [("общий", "general"), ("жалпы конкурс", "general"),
    ("сельская квота", "rural"), ("ауыл квотасы", "rural"), ("rural", "rural"), ("квота", None)])
def test_quota_parser(text, quota):
    assert parse_quota(text) == quota


@pytest.mark.parametrize("major,code", [("психология", "B041"), ("psihologiya", "B041"),
    ("Педагогика и психология", "B001"), ("менеджмент", "B044"),
    ("менеджменттегі грант", "B044"), ("IT", "B057"),
    ("ақпараттық технологиялар", "B057"), ("6B03103", "B041"), ("B009", "B009"),
    ("психолгия", "B041")])
def test_bilingual_translit_and_typo_group_resolution(service, major, code):
    assert service.resolve_major(major)["bb_group"] == code


def test_unknown_group_and_unavailable_quota_do_not_invent_history(service):
    assert service.resolve_major("B999") is None
    with pytest.raises(ValueError):
        service.predict(100, "B999")
    with pytest.raises(ValueError, match="Нет истории"):
        service.predict(100, "B041", "rural")


@pytest.mark.parametrize("invalid", [-1, 140.01, 141, float("inf"), float("nan"), True, None, "abc"])
def test_invalid_score_rejected(service, invalid):
    with pytest.raises(ValueError):
        service.predict(invalid, "B041")


def test_physical_boundaries_and_probability_monotonicity(service):
    data = service._data()
    for scenario in data["scenarios"].values():
        probabilities = [threshold_probability(score, scenario["forecast_threshold"], scenario["sigma"], data["config"]) for score in range(141)]
        assert probabilities[0] == 0 and probabilities[-1] == 1
        assert all(a <= b for a, b in zip(probabilities, probabilities[1:]))
        assert all(0 <= value <= 1 for value in probabilities)


def test_intervals_are_80_percent_scenarios_and_sparse_is_wide(service):
    data = service._data()
    for scenario in data["scenarios"].values():
        lo, hi = scenario["interval"]
        assert 0 <= lo <= scenario["forecast_threshold"] <= hi <= 140
        assert threshold_probability(lo, scenario["forecast_threshold"], scenario["sigma"], data["config"]) == pytest.approx(.1, abs=.0003)
        assert threshold_probability(hi, scenario["forecast_threshold"], scenario["sigma"], data["config"]) == pytest.approx(.9, abs=.0003)
    result = service.predict(102, "B041", lang="ru")
    lo, hi = result["interval"]
    narrow = threshold_interval(88, 3, data["config"])
    assert hi - lo > narrow[1] - narrow[0]
    assert result["limited_data"] is True
    assert result["probability_kind"] == "threshold_exceedance_scenario"
    assert "не откалиброван" in " ".join(result["warnings"])


def test_exact_observed_facts_and_required_result_fields(service):
    result = service.predict(102, "Психология", "general", "kk")
    assert result["last_year_threshold"] == 88
    assert result["forecast_threshold"] == 88
    assert result["margin"] == 14 and result["grants_count"] == 4
    assert result["history"][0]["year"] == 2025
    assert result["label"] in {"Жоғары", "Орташа", "Төмен"}
    assert {"probability", "interval", "warnings", "sources", "model_version", "limited_data", "alternatives"} <= result.keys()
    assert all(x["probability"] > result["probability"] for x in result["alternatives"])
    assert all(x["bb_group"] != "B041" for x in result["alternatives"])


def test_one_year_has_no_fabricated_temporal_or_outcome_metrics(service):
    metrics = service.metrics()
    assert metrics["history_years"] == [2025]
    assert metrics["history_rows"] == 40
    assert metrics["backtest_rows"] == 0
    assert metrics["mae"] is None
    assert metrics["probability_calibration"] is None
    assert metrics["roc_auc"] is None and metrics["brier_score"] is None
    assert metrics["v2"]["active"] is False
    assert metrics["v2"]["reviewed_rows"] == 0


def test_rolling_year_does_not_use_future_target(service):
    # Искусственная история нужна только для проверки отсутствия утечки в алгоритме.
    # Она не записывается в data/ и не используется в опубликованной модели.
    base = [r for r in service._data()["history"] if r["quota"] == "general"][:12]
    artificial = [{**r, "year": year, "min_score": r["min_score"] - (2025 - year) * 2} for year in (2023, 2024, 2025) for r in base]
    first, metrics = temporal_backtest(artificial, service.config)
    changed = deepcopy(artificial)
    for row in changed:
        if row["year"] == 2025:
            row["min_score"] += 5
    second, _ = temporal_backtest(changed, service.config)
    assert metrics["backtest_years"] == [2024, 2025]
    assert [r["baseline"] for r in first] == [r["baseline"] for r in second]
    assert [r["ridge"] for r in first] == [r["ridge"] for r in second]
    assert [r["selected_forecast"] for r in first] == [r["selected_forecast"] for r in second]
    assert [r["actual"] for r in first] != [r["actual"] for r in second]


def test_unreviewed_anonymous_outcomes_cannot_enable_v2(service, tmp_path):
    (tmp_path / "data").mkdir()
    path = tmp_path / "data" / "applicant_outcomes.csv"
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["score", "bb_group", "quota", "year", "got_grant", "consent", "reviewed"])
        writer.writeheader()
        writer.writerows({"score": 100, "bb_group": "B041", "quota": "general", "year": 2025 if i < 30 else 2026, "got_grant": "yes" if i % 2 else "no", "consent": "true", "reviewed": "false"} for i in range(60))
    pipeline, metrics = train_v2(tmp_path, service._data()["history"], service.config)
    assert pipeline is None
    assert metrics["reviewed_rows"] == 0 and metrics["active"] is False


def test_v2_comparison_uses_same_future_year_and_export_is_equivalent(service, tmp_path):
    # Искусственные исходы — изолированный алгоритмический fixture, не реальные данные.
    (tmp_path / "data").mkdir()
    with (tmp_path / "data" / "applicant_outcomes.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["score", "bb_group", "quota", "year", "got_grant", "consent", "reviewed"])
        writer.writeheader()
        for year, first_score in ((2025, 70), (2026, 60)):
            for i in range(30):
                score = first_score + 2 * i
                writer.writerow({"score": score, "bb_group": "B041", "quota": "general", "year": year, "got_grant": "yes" if score >= 100 else "no", "consent": "true", "reviewed": "true"})
    pipeline, metrics = train_v2(tmp_path, service._data()["history"], service.config)
    assert metrics["comparison"]["same_temporal_holdout"] is True
    assert metrics["comparison"]["holdout_year"] == 2026
    assert metrics["comparison"]["train_rows"] == metrics["comparison"]["test_rows"] == 30
    assert metrics["active"] is True and pipeline is not None
    exported = export_v2(pipeline, metrics)
    import pandas as pd
    for score in (0, 70, 88, 100, 120, 140):
        expected = pipeline.predict_proba(pd.DataFrame([{"score": score, "bb_group": "B041", "quota": "general"}]))[0, 1]
        assert v2_probability(score, "B041", "general", exported) == pytest.approx(expected, abs=1e-12)
