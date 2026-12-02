"""Проверяемые ответы из CSV и структурированный поиск без генерации фактов."""
from __future__ import annotations

import csv
import json
import re
from difflib import SequenceMatcher
from pathlib import Path
from threading import RLock
from typing import Any

from app.preprocess import normalize_text

WARNINGS = {
    "ru": "Информация может быть неактуальной, проверьте на aiu.kz или в приёмной комиссии",
    "kk": "Ақпарат ескірген болуы мүмкін, aiu.kz сайтынан немесе қабылдау комиссиясынан тексеріңіз",
}
SCORE_WARNINGS = {
    "ru": "Это данные 2025 года, в 2026 году проходные баллы могут измениться. Это не гарантия поступления",
    "kk": "Бұл 2025 жылғы деректер, 2026 жылы өту балдары өзгеруі мүмкін. Бұл оқуға түсуге кепілдік емес",
}
ALIASES = {"dormitory": "dormitory_info", "campus_map_location": "campus_address", "contacts_admission_office": "contacts"}


def verified(value: Any) -> bool:
    return str(value).strip().lower() in {"true", "1", "yes"}


def year_value(value: Any) -> int | None:
    return int(value) if str(value).isdigit() and len(str(value)) == 4 else None


def with_metadata(answer: str, records: list[dict[str, Any]], lang: str) -> dict[str, Any]:
    """Предупреждение добавляется один раз; источник и год не теряются."""
    sources = []
    for row in records:
        source = row.get("source_url") or row.get("source") or ""
        urls = re.findall(r"https?://[^\s|;,]+", str(source))
        for url in urls:
            item = {"url": url.rstrip("."), "verified": verified(row.get("verified")), "year": year_value(row.get("year"))}
            if item not in sources:
                sources.append(item)
    is_verified = bool(records) and all(verified(row.get("verified")) for row in records)
    if records and not is_verified and WARNINGS[lang] not in answer:
        answer += "\n\n" + WARNINGS[lang]
    years = {year_value(row.get("year")) for row in records} - {None}
    return {"answer": answer, "sources": sources, "verified": is_verified, "year": next(iter(years)) if len(years) == 1 else None}


# Это только словарь языковых вариантов, а не таблица цен или баллов.
SEMANTIC_ALIASES = {
    "психолог": ["психолог", "psiholog", "psikholog", "psycholog"],
    "право": ["право", "праве", "права", "юрист", "юриспруд", "кукык", "quqyq", "kukyk", "law"],
    "менеджмент": ["менедж", "менеж", "мендж", "management", "menedzh", "menedj", "баскар"],
    "информационные технологии": ["айти", "информационн", "акпараттык", "informati", "information technology"],
    "финанс": ["финанс", "каржы", "finance"],
    "экономик": ["экономик", "econom"],
    "дизайн": ["дизайн", "design", "дизаин"],
    "перевод": ["перевод", "аударма", "translation"],
    "истори": ["истори", "тарих", "history"],
    "биологи": ["биологи", "biolog"],
    "хими": ["хими", "химия", "himiy", "khim"],
    "математ": ["математ", "matemat"],
    "физик": ["физик", "fizik", "physic"],
}
STOP = {"стоимость", "сколько", "стоит", "обучение", "обучения", "баллов", "баллы", "балл", "грант", "гранта", "минимальный", "порог", "проходной", "проходные", "поступление", "поступления", "канша", "акысы", "турад", "оқу", "жылы", "какой", "какие", "хватит", "менде", "жете", "нужно", "платное", "платный", "нужны", "сколко", "стоит", "цена", "какая"}


class KnowledgeBase:
    def __init__(self, base_dir: Path):
        self.base_dir = Path(base_dir)
        self._cache: dict[str, tuple[tuple[int,int],list[dict[str,str]]]] = {}
        self._cache_lock = RLock()

    def _read(self, name: str) -> list[dict[str, str]]:
        path = self.base_dir / "data" / name
        if not path.exists():
            return []
        stat = path.stat()
        stamp = (stat.st_mtime_ns,stat.st_size)
        with self._cache_lock:
            cached = self._cache.get(name)
            if cached and cached[0] == stamp:
                return cached[1]
            with path.open(encoding="utf-8-sig", newline="") as handle:
                rows = list(csv.DictReader(handle))
            self._cache[name] = (stamp,rows)
            return rows

    def faq_record(self, intent: str, lang: str) -> dict[str, Any] | None:
        canonical = ALIASES.get(intent, intent)
        rows = self._read("faq.csv")
        return next((row for row in rows if row.get("intent") == canonical and row.get("language") == lang), None)

    def contact_record(self, lang: str) -> dict[str, Any] | None:
        return self.faq_record("contacts", lang) or self.faq_record("contacts_admission_office", lang)

    def missing(self, subject: str, lang: str, records: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        contact = self.contact_record(lang)
        text = (f"[НЕТ ДАННЫХ: {subject}]. Точных подтверждённых данных в базе нет."
                if lang == "ru" else f"[НЕТ ДАННЫХ: {subject}]. Базада нақты расталған деректер жоқ.")
        if contact:
            text += "\n\n" + contact["answer"]
        metadata = with_metadata(text, [*(records or []), *([contact] if contact else []), {"verified": False}], lang)
        metadata["year"] = None
        return {**metadata, "fallback": False, "contact_offered": True}

    def export(self) -> dict[str, Any]:
        facts: dict[str, dict[str, Any]] = {}
        for row in self._read("faq.csv"):
            facts.setdefault(row["intent"], {}).setdefault(row["language"], row)
        meta_path = self.base_dir / "data" / "knowledge_meta.json"
        meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
        return {"programs": self._read("programs.csv"), "grants": self._read("grants.csv"), "facts": facts,
                "updated_at": meta.get("updated_at", "2026-11-25"), "university": meta.get("university", "Astana International University (AIU)")}

    @staticmethod
    def _normalized(text: str) -> str:
        return normalize_text(text)

    @staticmethod
    def _name(row: dict[str, Any], lang: str) -> str:
        return row.get("name_kk" if lang == "kk" else "name_ru") or row.get("name_ru") or row.get("code") or row.get("bb_group", "")

    def _concepts(self, text: str) -> set[str]:
        norm = self._normalized(text)
        found = {canonical for canonical, variants in SEMANTIC_ALIASES.items() if any(variant in norm for variant in variants)}
        if re.search(r"\b(it|ит)\b", norm):
            found.add("информационные технологии")
        return found

    def _rank(self, text: str, rows: list[dict[str, str]]) -> list[tuple[float, dict[str, str]]]:
        norm = self._normalized(text)
        translit = normalize_text(text, transliterate=True)
        concepts = self._concepts(text)
        tokens = [word for word in (norm + " " + translit).split() if len(word) >= 4 and word not in STOP and not word.isdigit()]
        scored = []
        for row in rows:
            code = (row.get("code") or row.get("bb_group") or "").lower()
            names = [self._normalized(row.get("name_ru", "")), self._normalized(row.get("name_kk", ""))]
            names += [self._normalized(name) for name in row.get("aliases", "").split("|") if name]
            names = [name for name in names if name and "нет данных" not in name]
            if code and re.search(rf"(?<!\w){re.escape(code)}(?!\w)", norm, re.I):
                score = 1.0
            else:
                score = 0.0
                for name in names:
                    if len(name) > 3 and name in norm:
                        score = max(score, .97)
                    for concept in concepts:
                        if concept in name or (concept == "информационные технологии" and any(part in name for part in ["акпараттык технология", "информационные технолог"])):
                            value = .93
                            if concept == "психолог" and "педагог" in name and "педагог" not in norm:
                                value = .67
                            score = max(score, value)
                    for token in tokens:
                        for word in name.split():
                            if len(word) < 4:
                                continue
                            if token[:5] == word[:5]:
                                score = max(score, .88)
                            elif min(len(token), len(word)) >= 5:
                                ratio = SequenceMatcher(None, token, word).ratio()
                                if ratio >= .78:
                                    score = max(score, ratio * .90)
            doctoral = bool(re.search(r"phd|доктор|\b8d", norm))
            if score < 1.0 and code.startswith("8d") and not doctoral:
                score *= .75
            elif score < 1.0 and doctoral and code.startswith("6b"):
                score *= .75
            scored.append((score, row))
        return sorted(scored, key=lambda item: item[0], reverse=True)

    def resolve_program(self, text: str) -> str | None:
        """Однозначная сущность сохраняется даже в вопросе без цены или баллов."""
        for rows in [self._read("programs.csv"), [row for row in self._read("grants.csv") if row.get("category", "general") == "general"]]:
            ranked = self._rank(text, rows)
            if ranked and ranked[0][0] >= .90:
                best = ranked[0][0]
                close = [row for score, row in ranked if score >= (1.0 if best >= 1.0 else best - .025)]
                if len(close) == 1:
                    return close[0].get("code") or close[0].get("bb_group")
        return None

    @staticmethod
    def _topic(text: str) -> str | None:
        norm = normalize_text(text)
        if re.search(r"минималь|минимум|порог|шекти|ен томен|платн.{0,18}(бал|поступ)|акылы.{0,18}(бал|тус)", norm):
            return "minimum_score"
        if re.search(r"балл|балдар|балмен|бал жет|канша бал|упай|score|grant|квот|грант.{0,18}(канша|неше|от|ету)|хватит|жетед|достаточ", norm):
            return "grants_passing_scores"
        if re.search(r"стоим|стоит|стоят|цена|цену|сколко|канша.{0,12}(акы|тенге|турад)|акысы|акы |окуы.{0,12}канша|tuition|stoit|price|oq[uý].{0,10}aq", norm):
            return "tuition_fees"
        return None

    def _choices(self, topic: str, lang: str, ranked: list[tuple[float, dict[str, str]]], rows: list[dict[str, str]]) -> dict[str, Any]:
        pool = [row for _, row in ranked if "нет данных" not in self._normalized(self._name(row, lang))] or rows
        unique: list[dict[str, str]] = []
        seen = set()
        for row in pool:
            key = row.get("code") or row.get("bb_group")
            if key not in seen:
                unique.append(row)
                seen.add(key)
            if len(unique) == 5:
                break
        prefix = ("Стоимость обучения" if topic == "tuition_fees" else "Минимальный порог" if topic == "minimum_score" else "Проходной балл на грант") if lang == "ru" else ("Оқу ақысы" if topic == "tuition_fees" else "Ең төменгі балл" if topic == "minimum_score" else "Грантқа өту балы")
        suggestions = []
        for row in unique:
            key = row.get("code") or row.get("bb_group")
            name = self._name(row, lang)
            suggestions.append({"intent": topic, "label": f"{name} ({key})", "message": f"{prefix}: {key} {name}"})
        return {"intent": topic, "confidence": 1.0, "answer": "Уточните программу или группу: выберите вариант ниже либо напишите код." if lang == "ru" else "Бағдарламаны немесе топты нақтылаңыз: төменнен таңдаңыз не кодын жазыңыз.",
                "suggestions": suggestions, "fallback": False, "contact_offered": False, "sources": [], "verified": False, "year": None, "topic": topic, "program": None}

    def lookup(self, text: str, lang: str = "ru", program: str | None = None, topic: str | None = None, force: bool = False) -> dict[str, Any] | None:
        """Отдельная числовая ветка включается только для учебного вопроса/контекста."""
        if re.search(r"\d+\s*[+*=]\s*\d+", text):
            return None
        norm = self._normalized(text)
        detected = self._topic(text)
        programs = self._read("programs.csv")
        grants = self._read("grants.csv")
        general = [row for row in grants if row.get("category", "general") == "general"]
        program_rank = self._rank(text, programs)
        group_rank = self._rank(text, general)
        known = any(score >= .70 for score, _ in program_rank + group_rank)
        if detected is None and (program or known) and re.search(r"грант|grant", norm):
            detected = "grants_passing_scores"
        if detected is None and (program or known) and re.search(r"платн|акылы", norm):
            detected = "minimum_score"
        # Новая тема кампуса должна попасть в ML, даже если вопрос начинается с «а».
        new_subject = re.search(r"библиот|китапхан|общеж|общаг|жатак|клуб|club|blcu|документ|кужат|адрес|мекен|контакт|байланыс|срок|мерзим|столов|асхан|расписан|кесте|экзамен|емтихан|ректор|универ|курс|программ|багдарлам", norm)
        short_followup = re.fullmatch(r"(?:(?:а|ал) )?(?:сколько|канша|неше)(?: это)?", norm)
        if detected is None and topic and not new_subject and (known or (program and short_followup)):
            detected = topic
        if detected is None and force:
            detected = topic
        if detected is None:
            return None
        academic = re.search(r"обуч|учеб|универ|поступ|aiu|аиу|ок[уы]|маман|специал|грант", norm)
        if not force and not known and not program and not academic:
            return None
        selected_topic = detected
        is_tuition = selected_topic == "tuition_fees"
        rows = programs if is_tuition else general
        ranked = program_rank if is_tuition else group_rank
        if is_tuition and re.search(r"\b2026\b", norm):
            source_rows = [row for score, row in ranked if score >= .90][:5]
            result = self.missing("стоимость обучения на 2026 год" if lang == "ru" else "2026 жылғы оқу ақысы", lang, source_rows)
            code = source_rows[0].get("code") if source_rows else program
            return {**result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "topic": selected_topic, "program": code}
        strong = [(score, row) for score, row in ranked if score >= .70]
        if not strong and not is_tuition and program_rank and program_rank[0][0] >= .70:
            explicit_group = program_rank[0][1].get("bb_group")
            strong = [(1.0, row) for row in general if row.get("bb_group") == explicit_group]
        context_words = {"меня", "этом", "году", "томен", "шекти", "бакалавриат", "бакалавр", "skolko", "stoit", "tuition", "price", "стоимостью"}
        unresolved_subject = any(len(word) >= 4 and word not in STOP and word not in context_words and not word.isdigit()
                                 and not re.match(r"сельск|ауыл|квот|общ|конкурс|обуч|поступ|достаточ|хват|жетед|окы|турад", word)
                                 for word in norm.split())
        if not strong and program and not known and not unresolved_subject:
            context_program = next((row for row in programs if row.get("code") == program), None)
            context_group = (context_program or {}).get("bb_group") or program
            strong = [(1.0, row) for row in rows if (row.get("code") if is_tuition else row.get("bb_group")) == (program if is_tuition else context_group)]
        # У программы может быть цена без опубликованного проходного балла, или наоборот.
        alternate = program_rank if not is_tuition else group_rank
        if not strong and alternate and alternate[0][0] >= .70:
            target = alternate[0][1]
            label = self._name(target, lang)
            result = self.missing(("стоимость обучения" if is_tuition else "проходной/минимальный балл") + f" — {label}", lang, [target])
            return {**result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "topic": selected_topic, "program": target.get("code") or target.get("bb_group")}
        if not strong:
            return self._choices(selected_topic, lang, ranked, rows)
        # Точное имя имеет приоритет над совпавшими частями длинных названий.
        best_score = strong[0][0]
        epsilon = .10 if len(self._concepts(text)) > 1 else .025
        selected = [row for score, row in strong if score >= (1.0 if best_score >= 1.0 else best_score - epsilon)]
        if len(selected) > 1 and len(self._concepts(text)) <= 1 and not re.search(r"\b(и|мен|жане|барлык|все)\b", norm):
            return self._choices(selected_topic, lang, strong, rows)
        selected = selected[:8]
        chosen_code = selected[0].get("code") or selected[0].get("bb_group")
        if is_tuition:
            if re.search(r"\b2026\b", norm):
                result = self.missing("стоимость обучения на 2026 год" if lang == "ru" else "2026 жылғы оқу ақысы", lang, selected)
                return {**result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "topic": selected_topic, "program": chosen_code}
            lines = []
            for row in selected:
                price = row.get("price_year_kzt", "")
                label = f"{self._name(row, lang)} ({row.get('code', '')})"
                if not str(price).isdigit():
                    lines.append(f"{label}: [НЕТ ДАННЫХ: стоимость обучения]")
                else:
                    amount = f"{int(price):,}".replace(",", " ")
                    lines.append(f"{label}: {amount} ₸/год" if lang == "ru" else f"{label}: жылына {amount} ₸")
            answer = "\n".join(lines) + ("\nГод цен в исходной таблице не указан." if lang == "ru" else "\nБастапқы кестеде бағаның жылы көрсетілмеген.")
            result = with_metadata(answer, selected, lang)
        else:
            rural = bool(re.search(r"сельск|ауыл|rural", norm))
            category = "rural" if rural else "general"
            selected_grants = [next((row for row in grants if row.get("bb_group") == item.get("bb_group") and row.get("category", "general") == category), {}) for item in selected]
            score_match = re.search(r"(?:у меня|набрал[аи]?|менде|баллым|my score)\s*(\d{1,3})|(?<!\d)(\d{1,3})\s*(?:балл|балмен|бал |бал$|упай)", norm)
            student_score = int(next(group for group in score_match.groups() if group)) if score_match else None
            lines, records = [], []
            for item, row in zip(selected, selected_grants):
                label = f"{self._name(item, lang)} ({item.get('bb_group', '')})"
                if not row:
                    missing_result = self.missing(f"{label}: {'сельская квота' if rural else 'проходной балл'}", lang, [item])
                    return {**missing_result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "topic": selected_topic, "program": chosen_code}
                value = row.get("min_admission_score" if selected_topic == "minimum_score" else "min_score", "")
                if not str(value).isdigit():
                    result = self.missing(f"{label}: минимальный балл", lang, [row])
                    return {**result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "topic": selected_topic, "program": chosen_code}
                records.append(row)
                if selected_topic == "minimum_score":
                    lines.append(f"{label}: минимальный порог зачисления 2025 — {value} баллов." if lang == "ru" else f"{label}: 2025 жылғы қабылдаудың ең төменгі шегі — {value} балл.")
                else:
                    contest = ("сельская квота" if rural else "общий конкурс") if lang == "ru" else ("ауыл квотасы" if rural else "жалпы конкурс")
                    count = row.get("grants_count", "")
                    lines.append(f"{label}: {contest}, 2025 — {value} баллов; грантов: {count}." if lang == "ru" else f"{label}: {contest}, 2025 — {value} балл; грант саны: {count}.")
                if student_score is not None:
                    sign = "≥" if student_score >= int(value) else "<"
                    lines.append((f"Ваш результат: {student_score} {sign} {value}." if lang == "ru" else f"Сіздің нәтижеңіз: {student_score} {sign} {value}."))
            answer = "\n".join(lines)
            if re.search(r"\b2026\b", norm):
                answer = ("[НЕТ ДАННЫХ: точные проходные баллы 2026]. Ниже только исторические данные.\n" if lang == "ru" else "[НЕТ ДАННЫХ: 2026 жылғы нақты өту балдары]. Төменде тек өткен жылғы деректер.\n") + answer
            answer += ("\nПлатное обучение требует достижения минимального порога; грант зависит от конкурса." if lang == "ru" else "\nАқылы оқу үшін ең төменгі шек қажет; грант конкурсқа байланысты.")
            answer += "\n\n" + SCORE_WARNINGS[lang]
            result = with_metadata(answer, records, lang)
        return {**result, "intent": selected_topic, "confidence": 1.0, "suggestions": [], "fallback": False, "contact_offered": False, "topic": selected_topic, "program": chosen_code}
