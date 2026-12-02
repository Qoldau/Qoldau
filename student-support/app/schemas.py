"""Входные схемы API и ограничения размера пользовательского ввода."""
from typing import Literal
import json
from pathlib import Path

from pydantic import BaseModel, Field, field_validator

_GRANT_CONFIG = json.loads((Path(__file__).resolve().parents[1]/"config"/"grant_config.json").read_text(encoding="utf-8-sig"))
SCORE_MIN = _GRANT_CONFIG["score_min"]
SCORE_MAX = _GRANT_CONFIG["score_max"]


class ChatHistoryMessage(BaseModel):
    role: Literal["user","assistant"]
    content: str = Field(min_length=1,max_length=4000)

    @field_validator("content")
    @classmethod
    def strip_content(cls,value: str) -> str:
        if not value.strip():
            raise ValueError("Сообщение истории не должно быть пустым")
        return value.strip()


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=100)
    message: str = Field(min_length=1, max_length=1000)
    lang: Literal["ru", "kk", "kz", "en", "mixed", "auto"] = "auto"
    language_explicit: bool | None = None
    stream: bool = False
    university_id: str | None = Field(default=None,max_length=80,pattern=r"^[a-z0-9][a-z0-9-]*$")
    city_id: str | None = Field(default=None,max_length=80,pattern=r"^[a-z0-9][a-z0-9-]*$")
    history: list[ChatHistoryMessage] | None = Field(default=None,max_length=10)

    @field_validator("history")
    @classmethod
    def limit_history_size(cls,value):
        if value and sum(len(row.content) for row in value)>20000:
            raise ValueError("История превышает допустимый размер")
        return value

    @field_validator("university_id","city_id",mode="before")
    @classmethod
    def normalize_catalog_id(cls,value):
        return str(value).strip().lower() or None if value is not None else None

    @field_validator("message")
    @classmethod
    def strip_message(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Введите вопрос")
        return value


class PredictRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)

    @field_validator("text")
    @classmethod
    def strip_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Введите фразу")
        return value.strip()


class CollectRequest(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    language: Literal["ru", "kk", "kz"] = "ru"

    @field_validator("question")
    @classmethod
    def strip_question(cls, value: str) -> str:
        if len(value.strip()) < 3:
            raise ValueError("Вопрос должен содержать хотя бы 3 символа")
        return value.strip()


class FeedbackRequest(BaseModel):
    message_id: str = Field(min_length=1, max_length=100)
    value: Literal["up", "down", 1, -1]


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class AnnotateRequest(BaseModel):
    question_id: str = Field(min_length=1, max_length=100)
    intent: str = Field(min_length=1, max_length=80, pattern=r"^[a-z_]+$")
    answer: str = Field(min_length=3, max_length=5000)
    language: Literal["ru", "kk", "kz"] = "ru"
    source_url: str = Field(default="", max_length=1000)
    verified: bool = False
    year: str | int | None = None
    answer_variants: list[str] | None = None

    @field_validator("answer_variants")
    @classmethod
    def variants_preserve_facts(cls,value,info):
        if value is not None:
            from app.responder import facts_preserved
            if len(set(value)) < 4 or any(not facts_preserved(info.data.get("answer",""),variant) for variant in value):
                raise ValueError("Нужны минимум четыре варианта с исходными числами, названиями и ссылками")
        return value

    @field_validator("source_url")
    @classmethod
    def source_must_be_web_url(cls, value: str) -> str:
        value = value.strip()
        if value and not value.startswith(("https://", "http://")):
            raise ValueError("Источник должен быть HTTP/HTTPS-ссылкой")
        return value

    @field_validator("year")
    @classmethod
    def valid_year(cls, value: str | int | None) -> str:
        text = str(value) if value is not None else ""
        if text and not (text.isdigit() and len(text) == 4 and 1900 <= int(text) <= 2100):
            raise ValueError("Год должен содержать четыре цифры либо быть пустым")
        return text

    @field_validator("answer")
    @classmethod
    def strip_answer(cls, value: str) -> str:
        if len(value.strip()) < 3:
            raise ValueError("Добавьте готовый ответ")
        return value.strip()


class GrantPredictRequest(BaseModel):
    score: float = Field(ge=SCORE_MIN, le=SCORE_MAX)
    major: str = Field(min_length=1, max_length=300)
    quota: Literal["general", "rural"] = "general"
    lang: Literal["ru", "kk", "kz"] = "ru"
    university_id: str | None = Field(default=None,max_length=80,pattern=r"^[a-z0-9][a-z0-9-]*$")
    city_id: str | None = Field(default=None,max_length=80,pattern=r"^[a-z0-9][a-z0-9-]*$")

    @field_validator("university_id","city_id",mode="before")
    @classmethod
    def normalize_catalog_id(cls,value):
        return str(value).strip().lower() or None if value is not None else None


class OutcomeRequest(BaseModel):
    score: float = Field(ge=SCORE_MIN, le=SCORE_MAX)
    bb_group: str = Field(min_length=2, max_length=20)
    quota: Literal["general", "rural"] = "general"
    year: int = Field(ge=2000, le=2026)
    got_grant: Literal["yes", "no"]
    consent: Literal[True]
    university_id: str = Field(default="aiu",max_length=80,pattern=r"^[a-z0-9][a-z0-9-]*$")


class OutcomeReviewRequest(BaseModel):
    reviewed: bool
