"""Обучение FAQ-классификатора, стратифицированный holdout и 5-fold CV."""
from __future__ import annotations

import json
from pathlib import Path
from datetime import datetime, timezone
from tempfile import TemporaryDirectory

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from fontTools.ttLib import TTFont
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, ConfusionMatrixDisplay
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split
from sklearn.pipeline import FeatureUnion, Pipeline

from app.preprocess import normalize_text

ROOT = Path(__file__).resolve().parent


def save_confusion_plot(actual, predicted, labels) -> None:
    """Матрица использует тот же self-host Noto Sans, что и интерфейс."""
    with TemporaryDirectory(prefix="qoldau-intent-font-",ignore_cleanup_errors=True) as temporary_fonts:
        font_path=Path(temporary_fonts)/"NotoSans-Regular.ttf"
        font=TTFont(ROOT/"static"/"fonts"/"NotoSans-Regular.woff2")
        font.flavor=None
        font.save(font_path)
        font.close()
        font_manager.fontManager.addfont(str(font_path))
        plt.rcParams.update({"font.size":8,"font.family":font_manager.FontProperties(fname=str(font_path)).get_name()})
        fig,ax=plt.subplots(figsize=(15,14))
        ConfusionMatrixDisplay.from_predictions(actual,predicted,labels=labels,xticks_rotation=75,ax=ax,colorbar=False,cmap="Blues")
        ax.set_title("Holdout confusion matrix (20%, seed=42)")
        fig.tight_layout()
        fig.savefig(ROOT/"reports"/"confusion_matrix.png",dpi=140)
        plt.close(fig)


def make_pipeline() -> Pipeline:
    """Char n-grams устойчивы к опечаткам, word n-grams сохраняют смысл фраз."""
    features = FeatureUnion([
        ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), lowercase=False, sublinear_tf=True, max_features=12000)),
        ("word", TfidfVectorizer(analyzer="word", ngram_range=(1, 2), lowercase=False, sublinear_tf=True, max_features=6000)),
    ])
    return Pipeline([("features", features), ("classifier", LogisticRegression(C=35.0, class_weight="balanced", max_iter=2500, solver="lbfgs", random_state=42))])


def train() -> dict:
    dataset = pd.read_csv(ROOT / "data" / "faq.csv", keep_default_na=False)
    required = {"intent", "language", "question", "answer"}
    if not required.issubset(dataset.columns) or dataset.empty:
        raise ValueError("FAQ должен содержать непустые intent, language, question, answer")
    # Один и тот же нормализованный вопрос не должен оказаться в train и test.
    dataset["normalized"] = dataset.question.map(normalize_text)
    collisions = dataset.groupby("normalized").intent.nunique()
    if (collisions > 1).any():
        raise ValueError("Одинаковые вопросы размечены разными интентами")
    dataset = dataset.drop_duplicates("normalized")
    x_train, x_test, y_train, y_test = train_test_split(dataset.normalized, dataset.intent, test_size=0.20, stratify=dataset.intent, random_state=42)
    model = make_pipeline()
    model.fit(x_train, y_train)
    predictions = model.predict(x_test)
    accuracy = float(accuracy_score(y_test, predictions))
    folds = cross_validate(make_pipeline(), dataset.normalized, dataset.intent, cv=StratifiedKFold(n_splits=5, shuffle=True, random_state=42), scoring={"accuracy": "accuracy", "macro_f1": "f1_macro", "weighted_f1": "f1_weighted"}, n_jobs=1)
    cv = folds["test_accuracy"]
    (ROOT / "models").mkdir(exist_ok=True)
    (ROOT / "reports").mkdir(exist_ok=True)
    report_text = classification_report(y_test, predictions, digits=4, zero_division=0)
    report_dict = classification_report(y_test, predictions, output_dict=True, zero_division=0)
    metrics = {"accuracy": accuracy, "cv_mean": float(cv.mean()), "cv_std": float(cv.std()), "cv_scores": cv.tolist(), "samples": len(dataset), "train_samples": len(x_train), "test_samples": len(x_test), "intents": int(dataset.intent.nunique()), "languages": sorted(dataset.language.unique().tolist()), "language_counts": {str(k): int(v) for k, v in dataset.language.value_counts().items()}, "intent_counts": {str(k): int(v) for k, v in dataset.intent.value_counts().items()}, "threshold": 0.55, "trained_at": datetime.now(timezone.utc).isoformat(), "dataset_origin": "Синтетические учебные примеры. Реальные вопросы добавляются через /collect и /admin.", "classification_report": report_dict}
    metrics.update({"macro_f1": float(report_dict["macro avg"]["f1-score"]), "weighted_f1": float(report_dict["weighted avg"]["f1-score"]), "cv_macro_f1_mean": float(folds["test_macro_f1"].mean()), "cv_weighted_f1_mean": float(folds["test_weighted_f1"].mean()), "dataset_origin": "Вопросы синтетические; ответы AIU импортированы из предоставленных данных с source_url/verified/year. Метрики не оценивают актуальность фактов.", "university": "Astana International University", "data_updated_at": "2026-11-25", "language_intent_counts": {str(intent): {str(lang): int(len(group)) for lang, group in sub.groupby("language")} for intent, sub in dataset.groupby("intent")}})
    (ROOT / "reports" / "classification_report.txt").write_text(report_text + "\n5-fold accuracy: " + str(cv.tolist()), encoding="utf-8")
    (ROOT / "reports" / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    audit = dataset.loc[x_test.index, ["question", "language", "intent"]].copy()
    audit["predicted_intent"] = predictions
    audit["confidence"] = model.predict_proba(x_test).max(axis=1)
    audit.to_csv(ROOT / "reports" / "holdout_predictions.csv", index=False, encoding="utf-8")
    save_confusion_plot(y_test,predictions,model.classes_)
    # После оценки на отложенной части финальная модель получает весь FAQ.
    model.fit(dataset.normalized, dataset.intent)
    answers = {intent: {language: group.iloc[0].answer for language, group in rows.groupby("language")} for intent, rows in dataset.groupby("intent")}
    metadata = {intent: {language: {"source_url": str(group.iloc[0].get("source_url", "")), "verified": str(group.iloc[0].get("verified", "false")).lower() == "true", "year": str(group.iloc[0].get("year", ""))} for language, group in rows.groupby("language")} for intent, rows in dataset.groupby("intent")}
    bundle = {"pipeline": model, "answers": answers, "meta": metadata, "metrics": metrics}
    temporary_path = ROOT / "models" / "intent_model.tmp.joblib"
    joblib.dump(bundle, temporary_path)
    temporary_path.replace(ROOT / "models" / "intent_model.joblib")
    # Экспорт дает браузерной демонстрации ту же модель без внешнего API.
    from scripts.export_browser_model import export_model
    export_model(bundle, ROOT / "static" / "js" / "model.json")
    print(json.dumps({"accuracy": accuracy, "macro_f1": metrics["macro_f1"], "weighted_f1": metrics["weighted_f1"], "cv_mean": float(cv.mean()), "samples": len(dataset), "intents": int(dataset.intent.nunique())}, ensure_ascii=False))
    if accuracy < .85:
        print("WARNING: holdout accuracy ниже целевых 85%; проверьте reports/.")
    return metrics


if __name__ == "__main__":
    train()
