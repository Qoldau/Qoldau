"""Потокобезопасная загрузка классификатора и ответов из FAQ."""
from __future__ import annotations

import csv
from pathlib import Path
from threading import RLock

import joblib

from app.preprocess import normalize_text


class ModelService:
    def __init__(self, base_dir: Path | None = None) -> None:
        self.base_dir = Path(base_dir) if base_dir else Path(__file__).resolve().parent.parent
        self._lock = RLock()
        self._bundle: dict = {}
        if (self.base_dir / "models" / "intent_model.joblib").exists():
            self.reload()

    def _ensure_ready(self) -> None:
        if not self._bundle:
            self.reload()

    def reload(self) -> None:
        """Готовый объект заменяется атомарно после успешной загрузки с диска."""
        path = self.base_dir / "models" / "intent_model.joblib"
        if not path.exists():
            raise FileNotFoundError("Модель не найдена. Выполните python train.py")
        loaded = joblib.load(path)
        with self._lock:
            self._bundle = loaded

    def predict(self, text: str) -> list[dict]:
        normalized = normalize_text(text)
        self._ensure_ready()
        with self._lock:
            pipeline = self._bundle["pipeline"]
            probabilities = pipeline.predict_proba([normalized])[0]
            ranking = sorted(zip(pipeline.classes_, probabilities), key=lambda item: item[1], reverse=True)[:3]
        return [{"intent": str(intent), "probability": float(probability)} for intent, probability in ranking]

    def answer(self, intent: str, lang: str = "ru") -> str:
        return self.record(intent, lang)["answer"]

    def record(self, intent: str, lang: str = "ru") -> dict:
        """Ответ и происхождение из актуального CSV; предупреждение добавляет диалог."""
        self._ensure_ready()
        intent = {"dormitory": "dormitory_info", "campus_map_location": "campus_address", "contacts_admission_office": "contacts"}.get(intent, intent)
        language = "kk" if lang.lower() in {"kk", "kz"} else "ru"
        # FAQ читается заново: редактор может обновить ответы без переобучения.
        with (self.base_dir / "data" / "faq.csv").open(encoding="utf-8-sig", newline="") as handle:
            rows = list(csv.DictReader(handle))
        exact = next((row for row in rows if row["intent"] == intent and row["language"] == language), None)
        if exact:
            return {"answer": exact["answer"], "answer_variants":exact.get("answer_variants", ""), "source_url": exact.get("source_url", ""), "verified": str(exact.get("verified", "false")).lower() == "true", "year": exact.get("year", "")}
        with self._lock:
            options = self._bundle["answers"].get(intent, {})
            return {"answer": options.get(language) or options.get("ru") or "[НЕТ ДАННЫХ: ответ отсутствует в FAQ AIU]", "source_url": "", "verified": False, "year": ""}

    def metrics(self) -> dict:
        self._ensure_ready()
        with self._lock:
            return dict(self._bundle["metrics"])

    def intents(self) -> list[str]:
        self._ensure_ready()
        with self._lock:
            return list(map(str, self._bundle["pipeline"].classes_))
