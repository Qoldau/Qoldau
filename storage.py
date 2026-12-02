"""CSV-хранилище для одного локального процесса; изменения записываются атомарно."""
from __future__ import annotations

import csv
import json
import os
import threading
import uuid
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


COLLECTED_FIELDS = ["id", "question", "language", "status", "created_at"]
CHAT_FIELDS = ["id", "session_id", "question", "language", "intent", "confidence", "fallback", "status", "created_at"]
FEEDBACK_FIELDS = ["message_id", "value", "created_at"]
FAQ_FIELDS = ["intent", "language", "question", "answer", "source_url", "verified", "year", "answer_variants"]
OUTCOME_FIELDS = ["score", "bb_group", "quota", "year", "got_grant", "consent", "reviewed", "id", "created_at"]


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class CSVStorage:
    def __init__(self, base_dir: Path):
        self.data_dir = Path(base_dir) / "data"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.collected_path = self.data_dir / "collected_questions.csv"
        self.chat_path = self.data_dir / "chat_log.csv"
        self.feedback_path = self.data_dir / "feedback.csv"
        self.faq_path = self.data_dir / "faq.csv"
        self.outcomes_path = self.data_dir / "applicant_outcomes.csv"
        for path, fields in [(self.collected_path, COLLECTED_FIELDS), (self.chat_path, CHAT_FIELDS), (self.feedback_path, FEEDBACK_FIELDS)]:
            if not path.exists():
                self._write(path, [], fields)
        if not self.outcomes_path.exists():
            self._write(self.outcomes_path, [], OUTCOME_FIELDS)

    @staticmethod
    def _read(path: Path) -> list[dict[str, str]]:
        if not path.exists():
            return []
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            return list(csv.DictReader(handle))

    @staticmethod
    def _write(path: Path, rows: list[dict[str, Any]], fields: list[str]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
        try:
            with temp.open("w", encoding="utf-8-sig", newline="") as handle:
                writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
                writer.writeheader()
                writer.writerows(rows)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)

    def collect(self, question: str, language: str) -> str:
        row = {"id": str(uuid.uuid4()), "question": question, "language": language, "status": "pending", "created_at": now()}
        with self.lock:
            rows = self._read(self.collected_path)
            rows.append(row)
            self._write(self.collected_path, rows, COLLECTED_FIELDS)
        return row["id"]

    def log_chat(self, session_id: str, question: str, language: str, result: dict[str, Any]) -> None:
        row = {"id": result["message_id"], "session_id": session_id, "question": question, "language": language,
               "intent": result["intent"], "confidence": result["confidence"], "fallback": str(result["fallback"]).lower(),
               "status": "pending" if result["fallback"] else "handled", "created_at": now()}
        with self.lock:
            rows = self._read(self.chat_path)
            rows.append(row)
            self._write(self.chat_path, rows, CHAT_FIELDS)

    def feedback(self, message_id: str, value: str) -> None:
        with self.lock:
            chats = self._read(self.chat_path)
            if not any(row["id"] == message_id for row in chats):
                raise KeyError("Сообщение не найдено")
            rows = [row for row in self._read(self.feedback_path) if row["message_id"] != message_id]
            rows.append({"message_id": message_id, "value": value, "created_at": now()})
            self._write(self.feedback_path, rows, FEEDBACK_FIELDS)

    def annotate(self, question_id: str, intent: str, answer: str, language: str,
                 source_url: str = "", verified: bool = False, year: str | int | None = None,
                 answer_variants: list[str] | None = None) -> None:
        with self.lock:
            source_path = None
            source_fields = None
            source_rows = None
            source_row = None
            for path, fields in [(self.collected_path, COLLECTED_FIELDS), (self.chat_path, CHAT_FIELDS)]:
                rows = self._read(path)
                match = next((row for row in rows if row["id"] == question_id), None)
                if match:
                    source_path, source_fields, source_rows, source_row = path, fields, rows, match
                    break
            if source_row is None:
                raise KeyError("Вопрос не найден")
            if source_row["status"] == "labeled":
                raise ValueError("Вопрос уже добавлен в FAQ")
            faq = self._read(self.faq_path)
            faq_fields = list(dict.fromkeys(FAQ_FIELDS + [key for row in faq for key in row if key is not None]))
            metadata = {"source_url": source_url, "verified": str(verified).lower(), "year": str(year) if year is not None else ""}
            from app.responder import facts_preserved, make_variants
            variants = answer_variants or make_variants(answer, language, intent)
            if len(set(variants)) < 4 or any(not facts_preserved(answer, variant) for variant in variants):
                raise ValueError("Нужны минимум четыре варианта с теми же числами, названиями и ссылками")
            metadata["answer_variants"] = json.dumps(variants, ensure_ascii=False)
            # Все перефразы одного интента и языка используют один проверенный ответ.
            # Иначе старый ответ-заглушка мог бы остаться первым в выборке модели.
            for row in faq:
                if row["intent"] == intent and row["language"] == language:
                    row["answer"] = answer
                    row.update(metadata)
            # Повторная попытка после сбоя не создаёт дубликат строки FAQ.
            if not any(row["question"] == source_row["question"] and row["language"] == language and row["intent"] == intent for row in faq):
                faq.append({"intent": intent, "language": language, "question": source_row["question"], "answer": answer, **metadata})
            self._write(self.faq_path, faq, faq_fields)
            source_row["status"] = "labeled"
            self._write(source_path, source_rows, source_fields)

    def overview(self) -> dict[str, Any]:
        with self.lock:
            chats = self._read(self.chat_path)
            collected = self._read(self.collected_path)
            feedback = self._read(self.feedback_path)
            faq = self._read(self.faq_path)
            outcomes = self._read(self.outcomes_path)
        pending = [{**row, "source": "collected"} for row in collected if row["status"] == "pending"]
        pending += [{**row, "source": "unrecognized"} for row in chats if row["status"] == "pending" and row["fallback"] == "true"]
        pending.sort(key=lambda row: row["created_at"], reverse=True)
        total = len(chats)
        positive = sum(row["value"] == "up" for row in feedback)
        counts = Counter(row["intent"] for row in chats)
        return {"stats": {
            "total_questions": total, "collected_count": len(collected), "pending_count": len(pending),
            "fallback_percent": round(100 * sum(row["fallback"] == "true" for row in chats) / total, 1) if total else 0,
            "positive_percent": round(100 * positive / len(feedback), 1) if feedback else 0,
            "feedback_count": len(feedback), "positive_count": positive, "negative_count": len(feedback) - positive,
            "faq_count": len(faq), "top_intents": [{"intent": key, "count": value} for key, value in counts.most_common(8)]},
            "questions": pending[:500], "outcomes_stats": {"total":len(outcomes),"reviewed":sum(row.get("reviewed")=="true" for row in outcomes),"unreviewed":sum(row.get("reviewed")!="true" for row in outcomes)}}

    def collect_outcome(self, payload: dict[str, Any]) -> str:
        row = {key: payload[key] for key in ["score","bb_group","quota","year","got_grant"]}
        row.update({"id":str(uuid.uuid4()),"consent":"true","reviewed":"false","created_at":now()})
        with self.lock:
            rows = self._read(self.outcomes_path)
            rows.append(row)
            self._write(self.outcomes_path,rows,OUTCOME_FIELDS)
        return row["id"]

    def outcomes(self) -> list[dict[str,str]]:
        with self.lock:
            return self._read(self.outcomes_path)

    def review_outcome(self, outcome_id: str, reviewed: bool) -> None:
        with self.lock:
            rows = self._read(self.outcomes_path)
            row = next((row for row in rows if row.get("id")==outcome_id),None)
            if row is None:
                raise KeyError("Запись не найдена")
            row["reviewed"] = str(reviewed).lower()
            self._write(self.outcomes_path,rows,OUTCOME_FIELDS)
