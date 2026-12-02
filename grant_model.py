"""Прогноз порога гранта и честная сценарная неопределённость по истории AIU.

При одном году данных используется последний порог и явно заданное допущение
о разбросе. Это не обученная вероятность поступления отдельного абитуриента.
"""
from __future__ import annotations

import csv
import json
import math
import re
from collections import defaultdict
from pathlib import Path
from threading import RLock
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.preprocess import normalize_text

ROOT = Path(__file__).resolve().parent.parent
OUTCOME_FIELDS = ["score", "bb_group", "quota", "year", "got_grant", "consent", "reviewed", "id", "created_at"]
FEATURES = ["bb_group", "quota", "lag_score", "grants_log", "trend", "gap"]
ALIASES = {
    "B001": ["педагогика и психология", "педагогика жане психология", "pedagogika psihologiya"],
    "B002": ["дошколь", "мектепке дейин", "балабакша", "doshkol"],
    "B003": ["начальн", "бастауыш", "bastauysh"],
    "B006": ["музык", "музыка", "music"],
    "B007": ["художественн", "коркем енбек", "черчен", "коркем"],
    "B009": ["математ", "matemat"],
    "B010": ["физик", "fizik", "physics"],
    "B011": ["информатик", "informatik"],
    "B012": ["хими", "химия", "chemistry", "himi"],
    "B013": ["учителей биологии", "биология мугалим", "биология мугалимдер"],
    "B014": ["географ", "geograf"],
    "B015": ["гуманитар", "гуманитарлык"],
    "B016": ["казахского языка", "казак тили", "kazakh language"],
    "B017": ["русского языка", "орыс тили", "russian language"],
    "B018": ["иностранн", "шет тили", "английск", "агылшын", "english"],
    "B031": ["дизайн", "design", "мода", "сан дизайн"],
    "B034": ["история", "тарих", "history"],
    "B036": ["перевод", "аударма", "translation"],
    "B041": ["психолог", "psiholog", "psikholog", "psycholog"],
    "B044": ["менедж", "менеж", "мендж", "баскар", "management", "menedzh", "menedj"],
    "B046": ["финанс", "каржы", "экономик", "finance", "econom", "банк", "страхов"],
    "B047": ["маркет", "жарнама", "реклам", "marketing"],
    "B050": ["биологи", "biolog"],
    "B051": ["эколог", "окруж", "коршаган", "ecolog"],
    "B052": ["геоинформ", "земле", "жер туралы", "гидролог", "geoinform"],
    "B057": ["информационн", "акпараттык технология", "айти", "it", "data science", "it technology"],
    "B140": ["международные отношения", "халыкаралык катынастар", "дипломат", "international relations"],
}


def fuzzy_ratio(a: str, b: str) -> float:
    """RapidFuzz при наличии; совместимый Indel/LCS fallback для работы офлайн."""
    try:
        from rapidfuzz.fuzz import ratio
        return float(ratio(a, b)) / 100
    except ImportError:
        if not a and not b:
            return 1.
        previous = [0] * (len(b) + 1)
        for left in a:
            current = [0]
            for j, right in enumerate(b, 1):
                current.append(previous[j - 1] + 1 if left == right else max(previous[j], current[-1]))
            previous = current
        return 2 * previous[-1] / max(1, len(a) + len(b))


def read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def load_config(base_dir: Path = ROOT) -> dict[str, Any]:
    return json.loads((base_dir / "config" / "grant_config.json").read_text(encoding="utf-8-sig"))


def truth(value: Any) -> bool:
    return str(value).strip().lower() in {"true", "1", "yes", "да", "иә", "иа"}


def parse_score(text: str) -> float | None:
    """Извлекает балл, включая ошибочный >140: диапазон проверяется отдельно.

    Даты, телефон и номер программы без слов о балле не считаются баллом.
    """
    raw = str(text).strip().replace(",", ".")
    if re.fullmatch(r"-?\d+(?:\.\d+)?", raw):
        return float(raw)
    patterns = [
        r"(?<![\w])(-?\d+(?:[.,]\d+)?)\s*/\s*140\b",
        r"(?<![\w])(-?\d+(?:[.,]\d+)?)\s*(?:балл\w*|бал\b|упай\w*|жинадым|жинаган|набрал\w*)",
        r"(?:балл\w*|бал\b|упай\w*|score)\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)\b",
        r"(?:у меня|менде|мен|я набрал|набрала|набрал)\s+(-?\d+(?:[.,]\d+)?)\b",
    ]
    # Для десятичного разделителя и минуса исходный текст важнее удаления пунктуации.
    normalized_raw = raw.lower().translate(str.maketrans("әғқңөұүһіё", "агкноуухие"))
    for pattern in patterns:
        match = re.search(pattern, normalized_raw)
        if match:
            return float(match.group(1).replace(",", "."))
    return None


def parse_quota(text: str) -> str | None:
    clean = normalize_text(text)
    if re.search(r"сельск|ауыл|rural|auyl", clean):
        return "rural"
    if re.search(r"(?:^|\s)общ\w*(?:\s|$)|жалпы|general|jalpy", clean):
        return "general"
    return None


def normal_cdf(z: float) -> float:
    """Одинаковая аппроксимация в Python/JS; ошибка менее 8e-8."""
    if z == 0:
        return .5
    positive = z > 0
    x = abs(z)
    t = 1 / (1 + .2316419 * x)
    polynomial = t * (.319381530 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    value = 1 - .3989422804014327 * math.exp(-x * x / 2) * polynomial
    return value if positive else 1 - value


def threshold_probability(score: float, center: float, sigma: float, config: dict) -> float:
    """CDF предполагаемого порога, усечённого физическими границами шкалы."""
    minimum, maximum = float(config["score_min"]), float(config["score_max"])
    if score <= minimum:
        return 0.
    if score >= maximum:
        return 1.
    low, high = normal_cdf((minimum - center) / sigma), normal_cdf((maximum - center) / sigma)
    return max(0., min(1., (normal_cdf((score - center) / sigma) - low) / max(1e-12, high - low)))


def threshold_interval(center: float, sigma: float, config: dict) -> list[float]:
    tail = (1 - float(config["interval_level"])) / 2
    result = []
    for probability in (tail, 1 - tail):
        low, high = float(config["score_min"]), float(config["score_max"])
        for _ in range(60):
            mid = (low + high) / 2
            if threshold_probability(mid, center, sigma, config) < probability:
                low = mid
            else:
                high = mid
        result.append(round((low + high) / 2, 2))
    return result


def load_history(base_dir: Path, config: dict) -> list[dict]:
    rows = read_csv(base_dir / "data" / "grant_history.csv")
    seen, result = set(), []
    for row in rows:
        try:
            year, score, grants = int(row["year"]), float(row["min_score"]), int(row["grants_count"])
        except (ValueError, KeyError) as exc:
            raise ValueError("В grant_history.csv нужны реальные числовые год, порог и число грантов") from exc
        code = row["bb_group"].upper()
        if not re.fullmatch(r"B\d{3}", code) or row["quota"] not in {"general", "rural"}:
            raise ValueError("Неизвестный код группы или квота в истории")
        if not config["score_min"] <= score <= config["score_max"] or grants < 1:
            raise ValueError("Некорректный порог или число грантов в истории")
        key = (year, code, row["quota"])
        if key in seen:
            raise ValueError(f"Повтор записи истории: {key}")
        seen.add(key)
        result.append({**row, "year": year, "bb_group": code, "min_score": score, "grants_count": grants, "verified": truth(row.get("verified"))})
    return sorted(result, key=lambda row: (row["year"], row["bb_group"], row["quota"]))


def build_groups(history: list[dict], programs: list[dict]) -> list[dict]:
    by_group = defaultdict(list)
    for row in history:
        by_group[row["bb_group"]].append(row)
    groups = []
    for code, rows in sorted(by_group.items()):
        latest = rows[-1]
        aliases = list(ALIASES.get(code, []))
        for program in programs:
            if program.get("bb_group") == code:
                aliases.extend([program["code"], program.get("name_ru", ""), program.get("name_kk", ""), *program.get("aliases", "").split("|")])
        groups.append({"bb_group": code, "code": code, "name_ru": latest["bb_name_ru"], "name_kk": latest["bb_name_kk"], "quotas": sorted({row["quota"] for row in rows}), "years": sorted({row["year"] for row in rows}), "aliases": list(dict.fromkeys(normalize_text(x) for x in aliases if x and "НЕТ ДАННЫХ" not in x))})
    return groups


def resolve_group(text: str, groups: list[dict]) -> dict | None:
    clean = normalize_text(text)
    if not clean:
        return None
    codes = re.findall(r"\b[bв](\d{3})\b", clean)
    if codes:
        exact = next((g for g in groups if g["bb_group"] == "B" + codes[0]), None)
        return {**exact, "confidence": 1., "match_type": "code"} if exact else None
    scores = []
    for group in groups:
        names = [group["name_ru"], group["name_kk"], *group["aliases"]]
        candidates = [normalize_text(name) for name in names if name]
        if clean in candidates:
            scores.append((3 + len(clean) / 1000, group, "exact"))
            continue
        matches = [name for name in candidates if name and (re.search(r"\bit\b", clean) if name == "it" else name in clean)]
        if matches:
            scores.append((1 + max(len(x) for x in matches) / 1000, group, "alias"))
    if scores:
        _, winner, kind = max(scores, key=lambda item: item[0])
        # Названия педагогических групп имеют приоритет только при явном контексте.
        if winner["bb_group"] == "B050" and re.search(r"учител|мугалим|teacher", clean):
            winner = next((g for g in groups if g["bb_group"] == "B013"), winner)
        return {**winner, "confidence": 1. if kind == "exact" else .94, "match_type": kind}
    # Опечатки: мягкое сопоставление отдельных названий, без принудительного выбора.
    best = (0., None)
    for group in groups:
        variants = [normalize_text(group["name_ru"]), normalize_text(group["name_kk"]), *group["aliases"]]
        for value in variants:
            if len(value) < 4:
                continue
            ratio = fuzzy_ratio(clean[:240], value)
            if ratio > best[0]:
                best = (ratio, group)
    if best[0] >= .76:
        return {**best[1], "confidence": round(best[0], 4), "match_type": "fuzzy"}
    return None


def transition_features(prior: list[dict], target_year: int) -> dict:
    ordered = sorted(prior, key=lambda x: x["year"])
    last = ordered[-1]
    trend = (last["min_score"] - ordered[-2]["min_score"]) / (last["year"] - ordered[-2]["year"]) if len(ordered) > 1 else 0.
    return {"bb_group": last["bb_group"], "quota": last["quota"], "lag_score": last["min_score"], "grants_log": math.log1p(last["grants_count"]), "trend": trend, "gap": target_year - last["year"]}


def transitions(history: list[dict]) -> tuple[pd.DataFrame, np.ndarray, list[dict]]:
    by_pair = defaultdict(list)
    features, deltas, targets = [], [], []
    for row in sorted(history, key=lambda x: x["year"]):
        key = row["bb_group"], row["quota"]
        prior = by_pair[key]
        if prior:
            feature = transition_features(prior, row["year"])
            features.append(feature)
            deltas.append(row["min_score"] - feature["lag_score"])
            targets.append(row)
        prior.append(row)
    return pd.DataFrame(features, columns=FEATURES), np.asarray(deltas), targets


def make_ridge(config: dict) -> Pipeline:
    features = ColumnTransformer([
        ("categorical", OneHotEncoder(handle_unknown="ignore", sparse_output=False), ["bb_group", "quota"]),
        ("numerical", StandardScaler(), ["lag_score", "grants_log", "trend", "gap"]),
    ])
    return Pipeline([("features", features), ("regressor", Ridge(alpha=float(config["ridge_alpha"])))])


def temporal_backtest(history: list[dict], config: dict) -> tuple[list[dict], dict]:
    """Каждый год прогнозируется исключительно по более ранним годам."""
    years = sorted({row["year"] for row in history})
    backtest = []
    for year in years[1:]:
        past = [r for r in history if r["year"] < year]
        features, delta, _ = transitions(past)
        ridge = make_ridge(config).fit(features, delta) if len(delta) >= 10 else None
        for row in [r for r in history if r["year"] == year]:
            prior = [r for r in past if r["bb_group"] == row["bb_group"] and r["quota"] == row["quota"]]
            if not prior:
                continue
            feature = transition_features(prior, year)
            baseline = feature["lag_score"]
            ridge_prediction = baseline + float(ridge.predict(pd.DataFrame([feature], columns=FEATURES))[0]) if ridge else None
            if ridge_prediction is not None:
                ridge_prediction = max(config["score_min"], min(config["score_max"], ridge_prediction))
            backtest.append({"year": year, "bb_group": row["bb_group"], "quota": row["quota"], "actual": row["min_score"], "baseline": baseline, "ridge": ridge_prediction})
    baseline_mae = float(np.mean([abs(x["actual"] - x["baseline"]) for x in backtest])) if backtest else None
    comparable = [x for x in backtest if x["ridge"] is not None]
    ridge_mae = float(np.mean([abs(x["actual"] - x["ridge"]) for x in comparable])) if comparable else None
    comparable_baseline_mae = float(np.mean([abs(x["actual"] - x["baseline"]) for x in comparable])) if comparable else None
    choose_ridge = len(years) >= 3 and len(comparable) >= 10 and ridge_mae is not None and ridge_mae < comparable_baseline_mae
    method = "ridge_temporal" if choose_ridge else "last_observed_threshold"
    # Выбор метода на каждом шаге также использует только уже прошедшие фолды.
    for row in backtest:
        previous = [x for x in backtest if x["year"] < row["year"] and x["ridge"] is not None]
        use_ridge = len(previous) >= 10 and np.mean([abs(x["actual"] - x["ridge"]) for x in previous]) < np.mean([abs(x["actual"] - x["baseline"]) for x in previous])
        row["selected_forecast"] = row["ridge"] if use_ridge and row["ridge"] is not None else row["baseline"]
        row["selected_method"] = "ridge_temporal" if use_ridge and row["ridge"] is not None else "last_observed_threshold"
    residuals = [x["actual"] - x["selected_forecast"] for x in backtest]
    # Калибровка интервала проверяется по последующему году, не по тем же остаткам.
    calibrated = []
    for row in backtest:
        previous = [x for x in backtest if x["year"] < row["year"]]
        if len(previous) < config["minimum_residual_count"]:
            continue
        residual = [x["actual"] - x["selected_forecast"] for x in previous]
        sigma = max(config["residual_sigma_floor"], float(np.std(residual, ddof=1)))
        low, high = threshold_interval(row["selected_forecast"] + float(np.mean(residual)), sigma, config)
        calibrated.append(low <= row["actual"] <= high)
    metrics = {"history_years": years, "history_rows": len(history), "backtest_rows": len(backtest), "backtest_years": sorted({r["year"] for r in backtest}), "mae": float(np.mean(np.abs(residuals))) if residuals else None, "baseline_mae": baseline_mae, "ridge_mae": ridge_mae, "ridge_comparison_baseline_mae": comparable_baseline_mae, "selected_method": method, "interval_80_temporal_coverage": float(np.mean(calibrated)) if calibrated else None, "interval_calibration_rows": len(calibrated), "probability_calibration": None, "roc_auc": None, "brier_score": None, "limited_data": len(years) < 3, "uncertainty_assumed": len(residuals) < config["minimum_residual_count"], "note": "Нет временного бэктеста: доступен только один год." if not backtest else "Годы тестирования отделены во времени; метрики порога не являются калибровкой вероятности поступления."}
    return backtest, {**metrics, "residuals": residuals}


def sources_for(rows: list[dict]) -> list[dict]:
    sources = []
    for row in rows:
        source = {"url": row["source_url"], "year": row["year"], "verified": bool(row["verified"])}
        if source not in sources:
            sources.append(source)
    return sources


def build_scenarios(history: list[dict], config: dict, metrics: dict, ridge: Pipeline | None) -> dict:
    by_pair = defaultdict(list)
    for row in history:
        by_pair[(row["bb_group"], row["quota"])].append(row)
    scenarios = {}
    for (group, quota), records in by_pair.items():
        ordered = sorted(records, key=lambda row: row["year"])
        last = ordered[-1]
        year = max(int(config["forecast_year"]), last["year"] + 1)
        feature = transition_features(ordered, year)
        center = float(last["min_score"])
        if ridge is not None:
            center += float(ridge.predict(pd.DataFrame([feature], columns=FEATURES))[0])
        residuals = metrics.get("residuals", [])
        sparse = len(ordered) < 3 or len(residuals) < config["minimum_residual_count"]
        if sparse:
            sigma = config["assumed_sigma_one_year"] if len(ordered) == 1 else config["assumed_sigma_two_years"]
            uncertainty = "assumed_sparse"
        else:
            center += float(np.mean(residuals))
            sigma = max(float(config["residual_sigma_floor"]), float(np.std(residuals, ddof=1)))
            uncertainty = "pooled_temporal_residuals"
        center = max(config["score_min"], min(config["score_max"], center))
        scenarios[f"{group}|{quota}"] = {"bb_group": group, "quota": quota, "forecast_threshold": round(center, 4), "sigma": float(sigma), "interval": threshold_interval(center, sigma, config), "last_year_threshold": float(last["min_score"]), "last_year": last["year"], "forecast_year": year, "grants_count": last["grants_count"], "history": [{"year": r["year"], "min_score": r["min_score"], "grants_count": r["grants_count"], "source_url": r["source_url"], "verified": r["verified"]} for r in ordered], "sources": sources_for(ordered), "limited_data": sparse, "uncertainty_method": uncertainty, "model_method": metrics["selected_method"]}
    return scenarios


def make_v2() -> Pipeline:
    features = ColumnTransformer([
        ("category", OneHotEncoder(handle_unknown="ignore", sparse_output=False), ["bb_group", "quota"]),
        ("score", StandardScaler(), ["score"]),
    ])
    return Pipeline([("features", features), ("classifier", LogisticRegression(C=1., max_iter=2000, random_state=42))])


def train_v2(base_dir: Path, history: list[dict], config: dict) -> tuple[Pipeline | None, dict]:
    records = []
    codes = {r["bb_group"] for r in history}
    for row in read_csv(base_dir / "data" / "applicant_outcomes.csv"):
        if not truth(row.get("consent")) or not truth(row.get("reviewed")):
            continue
        if str(row.get("got_grant", "")).lower() not in {"yes", "no", "true", "false", "1", "0", "да", "нет"}:
            continue
        try:
            score, year = float(row["score"]), int(row["year"])
        except (ValueError, KeyError):
            continue
        if not config["score_min"] <= score <= config["score_max"] or row["bb_group"] not in codes or row["quota"] not in {"general", "rural"} or not 2000 <= year <= int(config["forecast_year"]):
            continue
        records.append({"score": score, "year": year, "bb_group": row["bb_group"], "quota": row["quota"], "target": int(truth(row["got_grant"]))})
    summary = {"active": False, "reviewed_rows": len(records), "required_rows": config["minimum_v2_rows"], "reason": "Недостаточно проверенных реальных исходов с временной контрольной выборкой.", "comparison": None}
    if len(records) < config["minimum_v2_rows"] or len({r["year"] for r in records}) < 2:
        return None, summary
    holdout_year = max(r["year"] for r in records)
    train_rows = [r for r in records if r["year"] < holdout_year]
    test_rows = [r for r in records if r["year"] == holdout_year]
    if len(train_rows) < config["minimum_v2_train"] or len(test_rows) < config["minimum_v2_test"]:
        return None, summary
    minimum = config["minimum_v2_class_support"]
    if any(sum(r["target"] == label for r in batch) < minimum for batch in (train_rows, test_rows) for label in (0, 1)):
        return None, summary
    past = [r for r in history if r["year"] < holdout_year]
    if not past:
        return None, {**summary, "reason": "Нет истории порогов до тестового года для честного сравнения v1 и v2."}
    _, past_metrics = temporal_backtest(past, config)
    features, delta, _ = transitions(past)
    ridge = make_ridge(config).fit(features, delta) if past_metrics["selected_method"] == "ridge_temporal" and len(delta) else None
    scenarios = build_scenarios(past, {**config, "forecast_year": holdout_year}, past_metrics, ridge)
    if any(f"{r['bb_group']}|{r['quota']}" not in scenarios for r in test_rows):
        return None, {**summary, "reason": "У части тестовых исходов нет предыдущих порогов той же группы и квоты."}
    pipeline = make_v2().fit(pd.DataFrame(train_rows), [r["target"] for r in train_rows])
    v2 = pipeline.predict_proba(pd.DataFrame(test_rows))[:, 1]
    v1 = [threshold_probability(r["score"], scenarios[f"{r['bb_group']}|{r['quota']}"]["forecast_threshold"], scenarios[f"{r['bb_group']}|{r['quota']}"]["sigma"], config) for r in test_rows]
    target = [r["target"] for r in test_rows]
    comparison = {"holdout_year": holdout_year, "train_rows": len(train_rows), "test_rows": len(test_rows), "v1_auc": float(roc_auc_score(target, v1)), "v2_auc": float(roc_auc_score(target, v2)), "v1_brier": float(brier_score_loss(target, v1)), "v2_brier": float(brier_score_loss(target, v2)), "same_temporal_holdout": True}
    activate = comparison["v2_brier"] < comparison["v1_brier"] and comparison["v2_auc"] >= comparison["v1_auc"]
    summary.update({"comparison": comparison, "active": activate, "reason": "v2 улучшает Brier и не ухудшает AUC на одинаковом последующем годе." if activate else "v2 не прошла сравнение Brier/AUC; остаётся сценарная v1."})
    if activate:
        pipeline.fit(pd.DataFrame(records), [r["target"] for r in records])
        if pipeline.named_steps["classifier"].coef_[0, -1] < 0:
            return None, {**summary, "active": False, "reason": "v2 не активирована: оценка не монотонна по баллу после финального обучения."}
        return pipeline, summary
    return None, summary


def export_v2(pipeline: Pipeline | None, metadata: dict) -> dict:
    if pipeline is None:
        return metadata
    encoder = pipeline.named_steps["features"].named_transformers_["category"]
    scaler = pipeline.named_steps["features"].named_transformers_["score"]
    classifier = pipeline.named_steps["classifier"]
    return {**metadata, "categories": [x.tolist() for x in encoder.categories_], "score_mean": float(scaler.mean_[0]), "score_scale": float(scaler.scale_[0]), "coefficients": classifier.coef_[0].tolist(), "intercept": float(classifier.intercept_[0])}


def train_artifact(base_dir: Path = ROOT) -> dict:
    config = load_config(base_dir)
    history = load_history(base_dir, config)
    if not history:
        raise ValueError("Нет реальной истории проходных баллов AIU")
    backtest, internal_metrics = temporal_backtest(history, config)
    features, delta, _ = transitions(history)
    ridge = make_ridge(config).fit(features, delta) if internal_metrics["selected_method"] == "ridge_temporal" and len(delta) else None
    v2, v2_metrics = train_v2(base_dir, history, config)
    metrics = {k: v for k, v in internal_metrics.items() if k != "residuals"}
    metrics["v2"] = v2_metrics
    model_version = ("outcome-v2" if v2 else "threshold-scenario-v1") + "-" + str(config["forecast_year"])
    payload = {"format": "qoldau-grant-v1", "model_version": model_version, "config": config, "groups": build_groups(history, read_csv(base_dir / "data" / "programs.csv")), "history": history, "scenarios": build_scenarios(history, config, internal_metrics, ridge), "metrics": metrics, "v2": export_v2(v2, v2_metrics)}
    return {"data": payload, "ridge": ridge, "v2_pipeline": v2, "backtest": backtest}


def validate_score(score: Any, config: dict) -> float:
    if isinstance(score, bool):
        raise ValueError("Балл должен быть числом")
    try:
        number = float(score)
    except (TypeError, ValueError) as exc:
        raise ValueError("Балл должен быть числом") from exc
    if not math.isfinite(number) or not config["score_min"] <= number <= config["score_max"]:
        raise ValueError(f"Балл ҰБТ должен быть от {config['score_min']} до {config['score_max']}")
    return number


def v2_probability(score: float, group: str, quota: str, model: dict) -> float:
    vector = []
    for value, categories in zip((group, quota), model["categories"]):
        vector.extend(float(value == category) for category in categories)
    vector.append((score - model["score_mean"]) / model["score_scale"])
    logit = model["intercept"] + sum(a * b for a, b in zip(vector, model["coefficients"]))
    return 1 / (1 + math.exp(-max(-700, min(700, logit))))


def predict_from_data(data: dict, score: Any, major: str, quota: str = "general", lang: str = "ru") -> dict:
    language = "kk" if lang in {"kk", "kz"} else "ru"
    number = validate_score(score, data["config"])
    if quota not in {"general", "rural"}:
        raise ValueError("Неизвестная квота: выберите general или rural")
    group = resolve_group(major, data["groups"])
    if not group:
        raise ValueError("Не удалось определить группу ББ. Выберите её из списка")
    key = f"{group['bb_group']}|{quota}"
    scenario = data["scenarios"].get(key)
    if not scenario:
        raise ValueError("Нет истории AIU для этой группы и выбранной квоты")
    v2_active = data.get("v2", {}).get("active", False)
    def probability_for(item: dict) -> float:
        return v2_probability(number, item["bb_group"], quota, data["v2"]) if v2_active else threshold_probability(number, item["forecast_threshold"], item["sigma"], data["config"])
    probability = round(probability_for(scenario), 6)
    label_key = "high" if probability >= .75 else "medium" if probability >= .40 else "low"
    labels = {"ru": {"high": "Высокая", "medium": "Средняя", "low": "Низкая"}, "kk": {"high": "Жоғары", "medium": "Орташа", "low": "Төмен"}}
    alternatives = []
    for other in data["groups"]:
        if other["bb_group"] == group["bb_group"]:
            continue
        other_scenario = data["scenarios"].get(f"{other['bb_group']}|{quota}")
        if other_scenario is None:
            continue
        other_probability = round(probability_for(other_scenario), 6)
        if other_probability > probability + .000001:
            alternatives.append({"bb_group": other["bb_group"], "name_ru": other["name_ru"], "name_kk": other["name_kk"], "probability": other_probability, "forecast_threshold": other_scenario["forecast_threshold"], "grants_count": other_scenario["grants_count"]})
    alternatives.sort(key=lambda row: (-row["probability"], row["forecast_threshold"], row["bb_group"]))
    if language == "ru":
        warnings = ["Это статистический сценарий по открытым данным, а не гарантия. Проверьте на aiu.kz и univision.kz.", "Нет данных о конкурсе каждого абитуриента: процент показывает вероятность превысить предполагаемый порог при допущениях модели, а не подтверждённую вероятность получения гранта.", "Количество грантов относится к последнему наблюдаемому году, распределение следующего года неизвестно.", "Сочетание профильных предметов, право на квоту и особые шкалы творческих/сокращённых программ модель не проверяет."]
        if scenario["limited_data"]:
            warnings.insert(0, "Мало исторических данных, прогноз приблизительный. 80% интервал сценарный: разброс задан допущением и не откалиброван на будущих годах.")
        if not all(x["verified"] for x in scenario["sources"]):
            warnings.append("Источники порогов не подтверждены приёмной комиссией AIU; проверьте актуальные правила и результаты.")
    else:
        warnings = ["Бұл ашық дерекке сүйенген статистикалық сценарий, кепілдік емес. aiu.kz және univision.kz сайттарынан тексеріңіз.", "Әр талапкердің конкурс нәтижелері жоқ: пайыз модель жорамалы бойынша болжамды шектен асу ықтималдығын көрсетеді, грант алудың расталған ықтималдығы емес.", "Грант саны соңғы белгілі жылға тиесілі; келесі жылғы үлестірім белгісіз.", "Бейіндік пәндердің сәйкестігін, квота құқығын және шығармашылық/қысқартылған бағдарламалардың бөлек шкаласын модель тексермейді."]
        if scenario["limited_data"]:
            warnings.insert(0, "Тарихи дерек аз, болжам жуық. 80% аралық сценарийлік: шашырау жорамалмен берілген, келесі жылдармен калибрленбеген.")
        if not all(x["verified"] for x in scenario["sources"]):
            warnings.append("Өту балдары AIU қабылдау комиссиясы тарапынан расталмаған; өзекті ережелер мен нәтижені тексеріңіз.")
    if v2_active:
        if language == "ru":
            warnings = ["Оценка исходов v2 проверялась на отдельном последующем годе; это не гарантия поступления. Проверьте на aiu.kz и univision.kz.", "Добровольная выборка проверенных исходов может отличаться от всех будущих абитуриентов.", "Интервал относится к порогу v1; оценка индивидуального исхода v2 вычисляется отдельно.", "Право на квоту, сочетание профильных предметов и будущие правила приёма не проверяются."]
        else:
            warnings = ["v2 нәтижелер болжамы бөлек кейінгі жылда тексерілген; бұл оқуға түсу кепілдігі емес. aiu.kz және univision.kz сайттарынан тексеріңіз.", "Тексерілген ерікті нәтижелер таңдауы барлық болашақ талапкерлерден өзгеше болуы мүмкін.", "Аралық v1 шегіне қатысты; v2 жеке нәтиже ықтималдығы бөлек есептеледі.", "Квота құқығы, бейіндік пәндер сәйкестігі және болашақ қабылдау ережелері тексерілмейді."]
    return {"probability": probability, "label": labels[language][label_key], "label_key": label_key, "forecast_threshold": scenario["forecast_threshold"], "interval": scenario["interval"], "interval_level": data["config"]["interval_level"], "last_year_threshold": scenario["last_year_threshold"], "last_year": scenario["last_year"], "margin": round(number - scenario["last_year_threshold"], 4), "grants_count": scenario["grants_count"], "history": scenario["history"], "alternatives": alternatives[:3], "limited_data": scenario["limited_data"], "warnings": warnings, "sources": scenario["sources"], "model_version": data["model_version"], "probability_kind": "outcome_estimate_v2" if v2_active else "threshold_exceedance_scenario", "uncertainty_method": scenario["uncertainty_method"], "bb_group": group["bb_group"], "name_ru": group["name_ru"], "name_kk": group["name_kk"], "quota": quota, "score": number, "forecast_year": scenario["forecast_year"]}


class GrantService:
    def __init__(self, base_dir: Path = ROOT) -> None:
        self.base_dir = Path(base_dir)
        self._lock = RLock()
        self.config = load_config(self.base_dir)
        self.max_score = self.config["score_max"]
        self._bundle = None
        if (self.base_dir / "models" / "grant_model.joblib").exists():
            self.reload()

    def reload(self) -> None:
        path = self.base_dir / "models" / "grant_model.joblib"
        if not path.exists():
            raise FileNotFoundError("Запустите python train_grant.py")
        loaded = joblib.load(path)
        with self._lock:
            self._bundle = loaded
            self.config = loaded["data"]["config"]
            self.max_score = self.config["score_max"]

    def _data(self) -> dict:
        with self._lock:
            if self._bundle is None:
                self.reload()
            return self._bundle["data"]

    def groups(self) -> list[dict]:
        try:
            return self._data()["groups"]
        except FileNotFoundError:
            config = load_config(self.base_dir)
            return build_groups(load_history(self.base_dir, config), read_csv(self.base_dir / "data" / "programs.csv"))

    def resolve_major(self, text: str) -> dict | None:
        return resolve_group(text, self.groups())

    def suggest_majors(self, text: str, limit: int = 5) -> list[dict]:
        clean = normalize_text(text)
        groups = self.groups()
        return sorted(groups, key=lambda group: max(fuzzy_ratio(clean[:240], normalize_text(value)) for value in [group["name_ru"], group["name_kk"], *group["aliases"]]), reverse=True)[:limit]

    def metrics(self) -> dict:
        try:
            return self._data()["metrics"]
        except FileNotFoundError:
            return {"status": "not_trained", "mae": None, "probability_calibration": None, "v2": {"active": False}}

    def predict(self, score: float, major: str, quota: str = "general", lang: str = "ru") -> dict:
        return predict_from_data(self._data(), score, major, quota, lang)
