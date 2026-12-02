"""Компактный перенос TF-IDF + LogisticRegression в браузер без sklearn runtime."""
from __future__ import annotations

import json
import csv
from pathlib import Path


def export_model(bundle: dict, output_path: Path) -> None:
    pipeline = bundle["pipeline"]
    vectors = []
    for name, vectorizer in pipeline.named_steps["features"].transformer_list:
        vectors.append({"name": name, "analyzer": vectorizer.analyzer, "ngram_range": list(vectorizer.ngram_range), "vocabulary": {token: int(index) for token, index in vectorizer.vocabulary_.items()}, "idf": vectorizer.idf_.round(9).tolist(), "sublinear_tf": True, "norm": "l2"})
    classifier = pipeline.named_steps["classifier"]
    root = Path(__file__).resolve().parent.parent
    records = {}
    for name in ("programs", "grants"):
        path = root / "data" / f"{name}.csv"
        if path.exists():
            with path.open(encoding="utf-8-sig", newline="") as handle:
                records[name] = list(csv.DictReader(handle))
        else:
            records[name] = []
    facts = {}
    with (root / "data" / "faq.csv").open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            facts.setdefault(row["intent"], {}).setdefault(row["language"], row)
    # Отдельный экспорт после исправления фактов не требует повторного обучения NLP.
    answers = {intent: {language: record["answer"] for language, record in languages.items()} for intent, languages in facts.items()}
    meta = {intent: {language: {"source_url": record.get("source_url", ""), "verified": str(record.get("verified", "false")).lower() == "true", "year": record.get("year", "")} for language, record in languages.items()} for intent, languages in facts.items()}
    metadata_path = root / "data" / "knowledge_meta.json"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig")) if metadata_path.exists() else {}
    knowledge = {**metadata, "programs": records["programs"], "grants": records["grants"], "facts": facts, "updated_at": metadata.get("updated_at", "2026-11-25"), "university": metadata.get("university", "Astana International University (AIU)")}
    template_path = root / "data" / "response_templates.csv"
    response_templates = {}
    if template_path.exists():
        with template_path.open(encoding="utf-8-sig",newline="") as handle:
            for row in csv.DictReader(handle):
                response_templates.setdefault(row["intent"],{})[row["language"]] = json.loads(row["answer_variants"])
    payload = {"format": "tfidf-logistic-v1", "normalization": {"lowercase": True, "unicode": "NFKC", "kazakh_from": "әғқңөұүһіё", "kazakh_to": "агкноуухие"}, "vectors": vectors, "classes": classifier.classes_.tolist(), "coefficients": classifier.coef_.round(9).tolist(), "intercepts": classifier.intercept_.round(9).tolist(), "answers": answers, "meta": meta, "metrics": bundle["metrics"], "programs": records["programs"], "grants": records["grants"], "facts": facts, "knowledge": knowledge, "updated_at": knowledge["updated_at"], "university": knowledge["university"]}
    payload["response_templates"] = response_templates
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    import joblib
    root = Path(__file__).resolve().parent.parent
    export_model(joblib.load(root / "models" / "intent_model.joblib"), root / "static" / "js" / "model.json")
