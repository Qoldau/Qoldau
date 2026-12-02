"""Единая нормализация русских и казахских вопросов для обучения и API."""
from __future__ import annotations

import re
import unicodedata

KAZAKH_MAP = str.maketrans("әғқңөұүһіё", "агкноуухие")
LATIN_MAP = {"sh": "ш", "ch": "ч", "zh": "ж", "ng": "н", "a": "а", "b": "б", "c": "с", "d": "д", "e": "е", "f": "ф", "g": "г", "h": "х", "i": "и", "j": "ж", "k": "к", "l": "л", "m": "м", "n": "н", "o": "о", "p": "п", "q": "к", "r": "р", "s": "с", "t": "т", "u": "у", "v": "в", "w": "в", "x": "х", "y": "ы", "z": "з"}


def normalize_text(text: str, transliterate: bool = False) -> str:
    """Сводит варианты букв к общему виду, удаляет пунктуацию и лишние пробелы."""
    if not isinstance(text, str):
        raise TypeError("Текст должен быть строкой")
    normalized = unicodedata.normalize("NFKC", text).lower().translate(KAZAKH_MAP)
    if transliterate:
        normalized = re.sub(r"sh|ch|zh|ng|[a-z]", lambda match: LATIN_MAP[match.group()], normalized)
    normalized = re.sub(r"[^\w\s]", " ", normalized, flags=re.UNICODE)
    normalized = normalized.replace("_", " ")
    return " ".join(normalized.split())


preprocess = normalize_text
