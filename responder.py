"""Разнообразные ответы с неизменными фактами; внешняя LLM не используется."""
from __future__ import annotations

import csv
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from app.knowledge import WARNINGS
from app.preprocess import normalize_text

FALLBACKS = {
    "ru": [
        "Не удалось уверенно определить тему. Уточните вопрос или выберите ближайший вариант ниже.",
        "Пока не уверен, что правильно понял вас. Какой из предложенных разделов ближе к вашему вопросу?",
        "Помогите уточнить запрос: речь о поступлении, обучении или кампусе? Можно выбрать тему ниже.",
        "Для точного ответа мне нужно немного больше контекста. Переформулируйте вопрос или нажмите на подходящую тему.",
        "В базе не нашлось уверенного совпадения. Укажите, пожалуйста, что именно вы хотите узнать об AIU.",
        "Давайте уточним вопрос. Выберите близкую тему — так я смогу обратиться к нужным данным.",
    ],
    "kk": [
        "Сұрағыңыздың тақырыбын нақты анықтай алмадым. Нақтылап жазыңыз немесе төмендегі нұсқаны таңдаңыз.",
        "Сізді дұрыс түсінгеніме әлі сенімді емеспін. Ұсынылған тақырыптардың қайсысы сұрағыңызға жақын?",
        "Нақтылап жібересіз бе: сұрағыңыз қабылдау, оқу әлде кампус туралы ма? Төменнен тақырып таңдауға болады.",
        "Дәл жауап беру үшін қосымша мәлімет қажет. Сұрағыңызды басқаша қойып көріңіз немесе тиісті тақырыпты басыңыз.",
        "Базадан сенімді сәйкестік табылмады. AIU туралы нақты не білгіңіз келетінін жазыңызшы.",
        "Сұрағыңызды бірге нақтылайық. Жақын тақырыпты таңдасаңыз, қажетті деректерге жүгіне аламын.",
    ],
}


def detect_language(text: str, requested: str = "auto", previous: str = "ru") -> str:
    """Явная просьба сильнее выбора UI; неоднозначный короткий ответ хранит язык."""
    lower = text.casefold()
    department = re.search(r"отделени|обучени|бөлім|болим|оқу тілі|оку тили", lower)
    if not department and re.search(r"на казахском|по казахски|қазақша(?: жауап| айт| жаз)?|казакша жауап", lower):
        return "kk"
    if not department and re.search(r"на русском|по русски|орысша(?: жауап| айт| жаз)?", lower):
        return "ru"
    if requested in {"kk", "kz", "ru"}:
        return "kk" if requested in {"kk", "kz"} else "ru"
    cleaned = re.sub(r"ұбт|ент|убт", "", lower)
    if re.search(r"[әғқңөұүһі]", cleaned):
        return "kk"
    if re.search(r"\b(мен|менде|канша|кайда|жинадым|жетед|грантка|sizde|qansha|zhinadym|tuse|alamyn)\b", cleaned):
        return "kk"
    if re.search(r"\b(какой|какие|где|как|сколько|меня|баллов|хватит|общежитие|стоимость|привет)\b", cleaned):
        return "ru"
    return previous if previous in {"ru", "kk"} else "ru"


def numbers(text: str) -> Counter[str]:
    return Counter(re.findall(r"\d+(?:[.,]\d+)?", text))


def facts_preserved(base: str, candidate: str) -> bool:
    """Новые числовые утверждения запрещены; ссылки и названия не удаляются."""
    if numbers(base) != numbers(candidate):
        return False
    names = re.findall(r"https?://\S+|\b[\w.+-]+@[\w.-]+\.[A-Za-z]+|\b(?:AIU|BLCU|Platonus|ITea)\b", base)
    return all(name in candidate for name in names)


def make_variants(answer: str, lang: str, intent: str = "") -> list[str]:
    """Меняется композиция, фактический текст остаётся неизменным."""
    parts = [part.strip() for part in re.split(r"\n+|;\s+", answer) if part.strip()]
    bullets = "\n".join("• " + part for part in parts)
    if lang == "kk":
        return [answer, "Сұрағыңыз бойынша деректер:\n\n" + answer,
                "Негізгі мәліметтерді ретімен көрсетейін:\n" + bullets,
                answer + "\n\nҚай тұсын нақтылағыңыз келеді?",
                "Осы сұраққа қайта оралайық. Базада мына мәлімет бар:\n\n" + answer,
                "Тексеруіңізге ыңғайлы болу үшін:\n" + bullets]
    return [answer, "По вашему вопросу в базе есть следующие сведения:\n\n" + answer,
            "Основные сведения по пунктам:\n" + bullets,
            answer + "\n\nКакую деталь вы хотели бы уточнить?",
            "Вернусь к вашему вопросу. Вот сведения из базы:\n\n" + answer,
            "Для удобства проверки:\n" + bullets]


class Responder:
    def __init__(self, base_dir: Path | None = None):
        self.base_dir = base_dir

    def render(self, answer: str, intent: str, lang: str, state: dict[str, Any], question: str = "", record: dict | None = None) -> dict:
        candidates = []
        if intent == "fallback":
            candidates = list(FALLBACKS[lang])
        elif record and record.get("answer_variants") and normalize_text(record.get("answer", "")) in normalize_text(answer):
            try:
                parsed = json.loads(record["answer_variants"]) if isinstance(record["answer_variants"], str) else record["answer_variants"]
                candidates = [str(value) for value in parsed if isinstance(value, str)]
            except (ValueError, TypeError):
                candidates = []
        if intent != "fallback":
            for warning in WARNINGS.values():
                if warning in answer:
                    candidates = [value if warning in value else value + "\n\n" + warning for value in candidates]
            candidates = [value for value in candidates if facts_preserved(answer, value)]
        if len(set(candidates)) < 4:
            candidates = make_variants(answer, lang, intent)
        candidates = list(dict.fromkeys(candidates))
        memory = state.setdefault("response_variants", {})
        key = f"{intent}:{lang}"
        previous = memory.get(key, {})
        initial = 0 if len(question.split()) <= 8 else min(2, len(candidates) - 1)
        index = (previous.get("index", initial - 1) + 1) % len(candidates)
        if candidates[index] == previous.get("answer"):
            index = (index + 1) % len(candidates)
        memory[key] = {"index": index, "answer": candidates[index]}
        return {"answer": candidates[index], "variant_id": index}


def fact_cards(answer: str, intent: str, lang: str, sources: list[dict]) -> list[dict]:
    """Карточки цитируют найденный ответ, а не создают новые значения."""
    cards = []
    if intent == "tuition_fees":
        for line in answer.splitlines():
            match = re.match(r"(.+?):\s*(?:жылына )?([\d ]+)\s*₸(?:/год)?", line)
            if match:
                cards.append({"kind": "tuition", "title": match[1], "value": match[2].strip() + " ₸", "detail": "в год" if lang == "ru" else "жылына", "sources": sources})
    elif intent in {"campus_address", "dormitory_addresses"}:
        cards.append({"kind": "address", "title": "Адрес" if lang == "ru" else "Мекенжай", "value": answer.split("\n\n")[0], "detail": "", "sources": sources})
    elif intent in {"contacts", "contacts_admission_office"}:
        cards.append({"kind": "contacts", "title": "Контакты AIU" if lang == "ru" else "AIU байланыстары", "value": answer.split("\n\n")[0], "detail": "", "sources": sources})
    return cards
