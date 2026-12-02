"""Каталог вузов: изоляция контекста и ответы только из опубликованного JSON.

Новые сравнительные сценарии маршрутизируются правилами. Обычные вопросы
по выбранному вузу по-прежнему проходят через существующий классификатор.
Таблицы и модель AIU никогда не используются для другого университета.
"""
from __future__ import annotations

import copy
import json
import math
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.grant_model import parse_quota, parse_score, threshold_interval, threshold_probability
from app.preprocess import normalize_text
from app.responder import Responder, detect_language


def localized(value: Any, lang: str = "ru") -> str:
    if isinstance(value, dict):
        return str(value.get(lang) or value.get("ru") or value.get("kk") or value.get("en") or "")
    return str(value or "")


def numeric(value: Any) -> float | None:
    if isinstance(value, bool) or value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def web_url(value: Any) -> str:
    value = str(value or "").strip()
    parsed = urlparse(value)
    return value if parsed.scheme in {"http", "https"} and parsed.netloc else ""


def known_year(value: Any) -> int | None:
    number = numeric(value)
    return int(number) if number is not None and number.is_integer() and 1900 <= number <= 2100 else None


def format_number(value: float) -> str:
    return str(int(value)) if value.is_integer() else format(value,".12f").rstrip("0").rstrip(".")


@dataclass
class Selection:
    university_id: str | None = "aiu"
    city_id: str | None = "astana"
    language: str = "ru"
    major: str | None = None
    updated_at: float = 0.0
    score: float | None = None
    quota: str | None = None
    grant_pending: bool = False
    last_intent: str | None = None
    recent_intents: list[str] = field(default_factory=list)
    response_state: dict[str,Any] = field(default_factory=dict)


@dataclass
class CatalogDecision:
    response: dict[str, Any] | None
    university_id: str | None
    city_id: str | None


class CatalogService:
    def __init__(self, base_dir: Path):
        self.path = Path(base_dir) / "data" / "catalog.json"
        self._stamp: tuple[int, int] | None = None
        self._catalog: dict[str, Any] = {"version": 1, "updatedAt": "", "cities": [], "universities": []}
        self._lock = threading.RLock()
        self.sessions: dict[str, Selection] = {}
        self.responder = Responder(Path(base_dir))

    def _load(self) -> dict[str, Any]:
        with self._lock:
            if self.path.exists():
                stat = self.path.stat()
                stamp = stat.st_mtime_ns, stat.st_size
                if stamp != self._stamp:
                    loaded = json.loads(self.path.read_text(encoding="utf-8-sig"))
                    if not isinstance(loaded.get("universities"), list) or not isinstance(loaded.get("cities"), list):
                        raise ValueError("Каталог должен содержать universities и cities")
                    ids = [row["id"] for row in loaded["universities"]]
                    if len(ids) != len(set(ids)):
                        raise ValueError("В каталоге повторяются идентификаторы вузов")
                    self._catalog, self._stamp = loaded, stamp
            return self._catalog

    def export(self) -> dict[str, Any]:
        return copy.deepcopy(self._load())

    def university(self, university_id: str) -> dict[str, Any]:
        row = next((row for row in self._load()["universities"] if row["id"] == university_id), None)
        if row is None:
            raise ValueError("Неизвестный университет")
        return copy.deepcopy(row)

    def city(self, city_id: str) -> dict[str, Any]:
        row = next((row for row in self._load()["cities"] if row["id"] == city_id), None)
        if row is None:
            raise ValueError("Неизвестный город")
        return copy.deepcopy(row)

    def city_universities(self, city_id: str | None) -> list[dict[str, Any]]:
        return [row for row in self._load()["universities"] if city_id is None or row.get("cityId") == city_id]

    @staticmethod
    def _mentions(text: str, aliases: list[str]) -> int | None:
        norm = normalize_text(text)
        positions = []
        for alias in aliases:
            original_alias = alias
            alias = normalize_text(alias)
            if not alias:
                continue
            if alias == "ну" and not re.search(r"(?<!\w)"+re.escape(str(original_alias).upper())+r"(?!\w)",text) and not re.search(r"университет|вуз|nazar|назарбаев",norm):
                continue
            # Краткие аббревиатуры не ищутся внутри случайных слов.
            suffix = r"(?:да|де|та|те|га|ге|нын|нин|дан|ден)?" if len(alias) >= 3 else ""
            match = re.search(rf"(?<!\w){re.escape(alias)}{suffix}(?!\w)", norm)
            if match:
                positions.append(match.start())
        return min(positions) if positions else None

    def find_universities(self, text: str) -> list[dict[str, Any]]:
        found = []
        for row in self._load()["universities"]:
            names = row.get("name", {})
            aliases = [row["id"], row.get("shortName", ""), *row.get("aliases", [])]
            aliases.extend(names.values() if isinstance(names, dict) else [names])
            position = self._mentions(text, aliases)
            if position is not None:
                found.append((position, row))
        return [row for _, row in sorted(found, key=lambda item: item[0])]

    def find_cities(self, text: str) -> list[dict[str, Any]]:
        found = []
        for row in self._load()["cities"]:
            aliases = [row["id"], *row.get("name", {}).values(),*row.get("aliases",[])]
            # Русский предложный падеж: «в Астане», «в Караганде».
            aliases += [name[:-1] + "е" for name in aliases if len(name) > 4 and name.endswith("а")]
            position = self._mentions(text, aliases)
            if position is not None:
                found.append((position, row))
        return [row for _, row in sorted(found, key=lambda item: item[0])]

    def _selection(self, session_id: str, message: str, university_id: str | None, city_id: str | None) -> tuple[Selection, list[dict], list[dict]]:
        now = time.monotonic()
        for key in [key for key, value in self.sessions.items() if now - value.updated_at > 7200]:
            self.sessions.pop(key, None)
        if len(self.sessions) >= 5000 and session_id not in self.sessions:
            self.sessions.pop(min(self.sessions, key=lambda key: self.sessions[key].updated_at))
        state = self.sessions.setdefault(session_id, Selection())
        old_university = state.university_id
        if university_id is not None:
            if university_id == "aiu" and not self._load()["universities"]:
                state.university_id, state.city_id = "aiu", "astana"
            else:
                chosen = self.university(university_id)
                if city_id is not None and chosen.get("cityId") != city_id:
                    raise ValueError("Выбранный университет не относится к выбранному городу каталога")
                state.university_id, state.city_id = chosen["id"], chosen.get("cityId")
        elif city_id is not None:
            self.city(city_id)
            if state.city_id != city_id:
                state.university_id = next((row["id"] for row in self.city_universities(city_id)),None)
            state.city_id = city_id
        mentioned = self.find_universities(message)
        cities = self.find_cities(message)
        if len(mentioned) == 1:
            state.university_id, state.city_id = mentioned[0]["id"], mentioned[0].get("cityId")
        elif not mentioned and cities:
            if state.city_id != cities[0]["id"]:
                state.university_id = next((row["id"] for row in self.city_universities(cities[0]["id"])),None)
            state.city_id = cities[0]["id"]
        if state.university_id != old_university:
            state.major = None
            state.score,state.quota,state.grant_pending = None,None,False
        state.updated_at = now
        return state, mentioned, cities

    @staticmethod
    def _sources(university: dict, rows: list[dict] | None = None) -> list[dict[str, Any]]:
        result = []
        for row in rows or []:
            url = web_url(row.get("sourceUrl") or row.get("source_url") or row.get("url"))
            if url:
                item = {"url": url, "verified": row.get("verified") is True, "year": known_year(row.get("year"))}
                if item not in result:
                    result.append(item)
        if not result:
            urls = [row.get("url") for row in university.get("sources", [])] or [university.get("website")]
            result = [{"url": url, "verified": False, "year": None} for value in urls if (url := web_url(value))]
        return result

    def _response(self, state: Selection, intent: str, answer: str, institutions: list[dict], *, rows: list[dict] | None = None, suggestions: list[dict] | None = None, **extra) -> dict[str, Any]:
        state.last_intent = intent
        state.recent_intents = (state.recent_intents+[intent])[-3:]
        sources = []
        for university in institutions:
            for source in self._sources(university, rows):
                if source not in sources:
                    sources.append(source)
        variant = self.responder.render(answer,intent,state.language,state.response_state)
        return {"message_id": str(uuid.uuid4()), "intent": intent, "confidence": 1.0, **variant,
                "suggestions": suggestions or [], "fallback": False, "contact_offered": False,
                "sources": sources, "verified": bool(sources) and all(row["verified"] for row in sources),
                "year": None, "lang": state.language, "university_id": state.university_id,
                "city_id": state.city_id, "catalog_universities": [row["id"] for row in institutions],
                "fact_cards": [], "routing": "catalog_rule", "template_source": "data/catalog.json",
                "recent_intents":state.recent_intents[:],"slots":{key:value for key,value in {"specialty":state.major,"score":state.score,"quota":state.quota,"language":state.language}.items() if value is not None},**extra}

    def _contacts(self, university: dict, lang: str) -> str:
        contacts = university.get("contacts", {})
        values = [*contacts.get("phones", []), *contacts.get("emails", [])]
        if university.get("website"):
            values.append(university["website"])
        return ("Контакты: " if lang == "ru" else "Байланыс: ") + "; ".join(str(value) for value in values) if values else ""

    def _missing(self, state: Selection, university: dict, intent: str, subject: str) -> dict:
        lang = state.language
        name = university.get("shortName") or localized(university.get("name"), lang)
        answer = (f"{name}: [НЕТ ДАННЫХ: {subject}]. Подтверждённых данных для этого вуза в каталоге нет.\n"
                  if lang == "ru" else f"{name}: [НЕТ ДАННЫХ: {subject}]. Бұл университет бойынша каталогта расталған дерек жоқ.\n")
        answer += self._contacts(university, lang)
        return self._response(state, intent, answer, [university], verified=False, contact_offered=True, data_available=False)

    @staticmethod
    def _new_intent(text: str, mentioned: list[dict], cities: list[dict]) -> str | None:
        norm = normalize_text(text)
        dorm = re.search(r"общеж|общаг|жатак|dorm", norm)
        if re.search(r"дешев|недорог|арзан|cheaper|afford", norm):
            return "cheaper_universities"
        if re.search(r"сравн|салыстыр|compare|\bvs\b", norm) or len(mentioned) > 1:
            return "compare_universities"
        if dorm and not mentioned and (cities or re.search(r"каких|университет|вуз|кай|бар|find|ізде|изде", norm)):
            return "dormitory_search"
        if re.search(r"университет|вузы|вузов|вуз|универ|университеттер|универлер", norm) and (cities or re.search(r"какие|список|перечень|тізім|тизим|кайсы", norm)):
            return "city_universities"
        if cities and not mentioned and len(norm.split())<=2:
            return "city_universities"
        return None

    @staticmethod
    def _program_rank(text: str, program: dict) -> float:
        norm = normalize_text(text)
        code, group = str(program.get("code", "")).lower(), str(program.get("bbGroup", "")).lower()
        if any(value and re.search(rf"(?<!\w){re.escape(value)}(?!\w)", norm) for value in [code, group]):
            return 1.0
        names = [normalize_text(value) for value in program.get("name", {}).values() if value]
        names += [normalize_text(value) for value in program.get("aliases", [])]
        score = 0.0
        concepts = {"психолог": r"психолог|psiholog|psycholog", "менедж": r"менедж|management|баскар", "право": r"право|кукык|юрист|law", "финанс": r"финанс|каржы|finance", "эконом": r"эконом|econom", "информ": r"\bit\b|айти|информацион|акпараттык|программир|программная инженер|software|computer"}
        for name in names:
            if len(name) >= 4 and name in norm:
                score = max(score, .97)
            for concept, pattern in concepts.items():
                if re.search(pattern, norm) and (concept in name or (concept == "информ" and re.search(r"программ|software|computer|акпарат|компьют|есептеу", name)) or (concept == "право" and "кукык" in name)):
                    score = max(score, .72 if concept == "психолог" and "педагог" in name and "педагог" not in norm else .90)
            for word in name.split():
                if len(word) >= 5:
                    for token in norm.split():
                        if len(token) >= 5 and SequenceMatcher(None, word, token).ratio() >= .85:
                            score = max(score, .82)
        return score

    def _programs(self, university: dict, text: str) -> list[dict]:
        ranked = sorted([(self._program_rank(text, row), row) for row in university.get("programs", [])], key=lambda item: item[0], reverse=True)
        if not ranked or ranked[0][0] < .70:
            return []
        best = ranked[0][0]
        cutoff = 1.0 if best == 1.0 else best - .025
        return [row for score, row in ranked if score >= cutoff]

    def _program_choices(self, state: Selection, university: dict, intent: str) -> list[dict]:
        prefix = ("Стоимость" if intent == "tuition_fees" else "Баллы на грант") if state.language == "ru" else ("Оқу ақысы" if intent == "tuition_fees" else "Грантқа өту балы")
        return [{"intent": intent, "label": localized(row.get("name"), state.language), "message": f"{prefix}: {university.get('shortName','')} {row.get('code','')} {localized(row.get('name'),state.language)}"} for row in university.get("programs", [])[:5]]

    @staticmethod
    def _university_only(message: str, university: dict) -> bool:
        residual=normalize_text(message)
        aliases=[university["id"],university.get("shortName", ""),*university.get("aliases",[]),*university.get("name",{}).values()]
        found=False
        for alias in sorted([normalize_text(alias) for alias in aliases if alias],key=len,reverse=True):
            residual,count=re.subn(rf"(?<!\w){re.escape(alias)}(?:да|де|та|те|га|ге|нын|нин|дан|ден)?(?!\w)"," ",residual)
            found=found or count>0
        allowed={"о","об","про","расскажи","расскажите","туралы","акпарат","бериниз","info","about"}
        return found and all(word in allowed for word in residual.split())

    def _city_response(self, state: Selection, intent: str = "city_universities") -> dict:
        universities = self.city_universities(state.city_id)
        city_name = localized(self.city(state.city_id).get("name"), state.language) if state.city_id else ""
        title = (f"Подборка вузов для города/региона {city_name}:" if state.language == "ru" else f"{city_name} қаласы/өңірі бойынша университеттер:")
        lines = []
        for row in universities:
            line = f"• {row.get('shortName') or localized(row.get('name'),state.language)} — {localized(row.get('name'),state.language)}"
            note = localized(row.get("locationNote"),state.language)
            if note:
                line += f". {note}"
            lines.append(line)
        if not lines:
            lines = ["[НЕТ ДАННЫХ: университеты выбранного города]" if state.language == "ru" else "[НЕТ ДАННЫХ: таңдалған қаланың университеттері]"]
        suggestions = [{"intent": "about_university", "label": row.get("shortName", row["id"]), "message": f"{'Расскажите о' if state.language=='ru' else 'Ақпарат беріңіз:'} {row.get('shortName',row['id'])}"} for row in universities[:5]]
        return self._response(state,intent,title+"\n"+"\n".join(lines),universities,suggestions=suggestions,universities=copy.deepcopy(universities))

    def _compare(self, state: Selection, mentioned: list[dict]) -> dict:
        universities = mentioned or self.city_universities(state.city_id)[:5]
        lines = []
        for row in universities:
            name = row.get("shortName") or localized(row.get("name"),state.language)
            address = localized(row.get("address"),state.language) or "[НЕТ ДАННЫХ: адрес]"
            note = localized(row.get("locationNote"),state.language)
            lines.append(f"{name}: {address}. {row.get('website','')}"+(f"\n{note}" if note else ""))
            conditions=localized(row.get("verification",{}).get("notes"),state.language)
            if conditions:
                lines[-1]+="\n"+conditions
        suffix = ("Цены и проходные баллы сравниваются только при совпадении программы, года и категории конкурса. Пропуски не означают нулевую стоимость или отсутствие общежития." if state.language=="ru" else "Баға мен өту балдары бағдарлама, жыл және конкурс санаты сәйкес болғанда ғана салыстырылады. Бос дерек тегін оқу немесе жатақхана жоқ дегенді білдірмейді.")
        return self._response(state,"compare_universities","\n\n".join(lines+[suffix]),universities,comparison=copy.deepcopy(universities))

    def _dormitories(self, state: Selection, universities: list[dict], intent: str = "dormitory_search") -> dict:
        lines, rows, found = [], [], []
        for university in universities:
            for dorm in university.get("dormitories",[]):
                name = university.get("shortName") or localized(university.get("name"),state.language)
                address = localized(dorm.get("address"),state.language)
                detail = localized(dorm.get("name"),state.language)
                line = f"{name}: {detail}"+(f" — {address}" if address else "")
                price = dorm.get("price",{})
                amount = numeric(price.get("amount"))
                if amount is not None and web_url(price.get("sourceUrl")):
                    line += f"; {format_number(amount)} {price.get('currency','KZT')}/{price.get('period','month')} ({price.get('year') or '[НЕТ ДАННЫХ: год]'})"
                else:
                    line += "; [НЕТ ДАННЫХ: стоимость проживания]"
                lines.append(line)
                rows += [dorm,price]
                found.append({"university_id":university["id"],**copy.deepcopy(dorm)})
        if not lines:
            answer = "[НЕТ ДАННЫХ: подтверждённые сведения об общежитиях для выбранных вузов]. Проверьте официальные страницы." if state.language=="ru" else "[НЕТ ДАННЫХ: таңдалған университеттердің жатақханалары туралы расталған мәлімет]. Ресми сайттарды тексеріңіз."
        else:
            answer = "\n".join(lines)
            answer += "\n"+("Неуказанная цена требует уточнения в соответствующем вузе." if state.language=="ru" else "Көрсетілмеген бағаны тиісті университеттен нақтылау қажет.")
        return self._response(state,intent,answer,universities,rows=rows,dormitories=found,data_available=bool(found))

    def _cheaper(self, state: Selection, message: str, universities: list[dict] | None = None) -> dict:
        universities = universities or self.city_universities(state.city_id)
        entries = []
        unknown = 0
        for university in universities:
            for program in self._programs(university,message):
                tuition = program.get("tuition",{})
                amount, year = numeric(tuition.get("amount")), known_year(tuition.get("year"))
                if amount is None or year is None or not web_url(tuition.get("sourceUrl")):
                    unknown += 1
                    continue
                entries.append({"university_id":university["id"],"university":university.get("shortName"),"program":localized(program.get("name"),state.language),"code":program.get("code"),"bb_group":program.get("bbGroup"),"amount":amount,"year":year,"currency":tuition.get("currency","KZT"),"period":tuition.get("period","year"),"sourceUrl":tuition["sourceUrl"],"verified":tuition.get("verified") is True,"conditions":localized(university.get("verification",{}).get("notes"),state.language)})
        buckets: dict[tuple,list] = {}
        for row in entries:
            key = row["bb_group"] or normalize_text(row["program"]),row["year"],row["currency"],row["period"]
            buckets.setdefault(key,[]).append(row)
        eligible = [rows for rows in buckets.values() if len({row["university_id"] for row in rows})>=2]
        if not eligible:
            answer = "[НЕТ ДАННЫХ: сопоставимые цены одной программы за один год минимум в двух вузах]. Не могу достоверно назвать самый дешёвый вариант. Уточните программу или проверьте официальные тарифы." if state.language=="ru" else "[НЕТ ДАННЫХ: бір бағдарлама мен бір жыл бойынша кемінде екі университеттің салыстырмалы бағасы]. Ең арзан нұсқаны сенімді атай алмаймын. Бағдарламаны нақтылаңыз немесе ресми тарифтерді тексеріңіз."
            return self._response(state,"cheaper_universities",answer,universities,comparison=[],comparable=False,unknown_prices=unknown)
        chosen = max(eligible,key=lambda rows:rows[0]["year"])
        chosen.sort(key=lambda row:row["amount"])
        lines = [f"{row['university']}: {row['program']} — {format_number(row['amount'])} {row['currency']}/{row['period']}, {row['year']}"+("\n"+row["conditions"] if row["conditions"] else "") for row in chosen]
        lines.append("Сравнение ограничено известными тарифами одного года; неизвестные и несопоставимые цены исключены." if state.language=="ru" else "Салыстыру бір жылдағы белгілі тарифтермен шектелген; белгісіз және сәйкес емес бағалар енгізілмеді.")
        return self._response(state,"cheaper_universities","\n".join(lines),universities,rows=chosen,comparison=chosen,comparable=True,unknown_prices=unknown)

    def _grant_chat(self, state: Selection, university: dict, message: str, predicted: str, confidence: float) -> dict | None:
        norm,lang = normalize_text(message),state.language
        if re.search(r"weather|погод|дожд|ауа рай|жанбыр|анекдот|политик",norm) and not re.search(r"грант|grant",norm):
            state.grant_pending=False
            return None
        score,quota = parse_score(message),parse_quota(message)
        personal = score is not None and re.search(r"у меня|набрал|менде|мен |жина|балым|алдым",norm)
        prediction = re.search(r"прогноз|вероят|шанс|болжа|ыктимал|мумкин|хватит.{0,20}(на|грант)|грант.{0,25}(жет|тус|алам)",norm)
        topic = re.search(r"грант|grant|бюджет",norm) or (prediction and state.major)
        new_topic = re.search(r"библиот|общеж|общаг|жатак|клуб|club|адрес|контакт|телефон|стоим|акысы|расписан|кесте",norm)
        if state.grant_pending and new_topic and not topic and score is None:
            state.grant_pending=False
        active = state.grant_pending or (state.last_intent=="grant_prediction" and (score is not None or quota is not None)) or (predicted=="grant_prediction" and confidence>=.55) or (topic and (prediction or personal))
        if not active:
            return None
        state.grant_pending=True
        if score is not None:
            if not 0<=score<=140:
                state.score=None
                result=self._response(state,"grant_prediction","Укажите корректный балл ҰБТ от 0 до 140." if lang=="ru" else "ҰБТ балын 0–140 аралығында дұрыс көрсетіңіз.",[university],missing_slot="score")
                return result
            state.score=score
        if quota:
            state.quota=quota
        programs=self._programs(university,message)
        if programs:
            state.major=programs[0].get("code") or localized(programs[0].get("name"),lang)
        missing = "score" if state.score is None else "major" if not state.major else "quota" if state.quota is None else None
        if missing:
            prompts={"score":("Какой у вас балл ҰБТ?","ҰБТ балыңыз қанша?"),"major":("Для какой программы рассчитать сценарий?","Қай бағдарлама бойынша сценарийді есептейін?"),"quota":("Какую категорию учитывать: общий конкурс или сельскую квоту?","Қай санатты ескерейін: жалпы конкурс па, әлде ауыл квотасы ма?")}
            choices=[]
            if missing=="major":
                choices=[{"intent":"grant_prediction","label":localized(row.get("name"),lang),"message":row.get("code") or localized(row.get("name"),lang)} for row in university.get("programs",[])[:5]]
            elif missing=="quota":
                choices=[{"intent":"grant_prediction","label":label,"message":label} for label in (["Общий конкурс","Сельская квота"] if lang=="ru" else ["Жалпы конкурс","Ауыл квотасы"])]
            return self._response(state,"grant_prediction",prompts[missing][lang=="kk"],[university],suggestions=choices,missing_slot=missing)
        prediction=self.predict_grant(university["id"],state.score,state.major,state.quota,lang)
        state.grant_pending=False
        return self._response(state,"grant_prediction",prediction["message"],[university],sources=prediction["sources"],grant_prediction=prediction,data_available=prediction["data_available"],year=prediction.get("last_year"))

    def _institution_answer(self, state: Selection, university: dict, message: str, predicted: str, confidence: float = 0.0) -> dict:
        lang, norm = state.language, normalize_text(message)
        intent = predicted
        mentioned_programs=self._programs(university,message)
        if mentioned_programs and self._program_rank(message,mentioned_programs[0])>=.9:
            groups={row.get("bbGroup") or row.get("code") for row in mentioned_programs}
            if len(groups)==1:
                state.major=mentioned_programs[0].get("code") or localized(mentioned_programs[0].get("name"),lang)
        grant_response = self._grant_chat(state,university,message,predicted,confidence)
        if grant_response:
            return grant_response
        outside = re.search(r"weather|погод|дожд|ауа рай|жанбыр|анекдот|политик",norm)
        if outside:
            intent = "out_of_scope"
        elif re.search(r"общеж|общаг|жатак|dorm",norm):
            return self._dormitories(state,[university],"dormitory_info")
        elif re.search(r"стоим|цена|акысы|tuition|price",norm):
            intent = "tuition_fees"
        elif re.search(r"клуб|club",norm):
            intent = "student_clubs"
        elif re.search(r"адрес|мекенжай|где наход|кампус|корпус|building",norm):
            intent = "campus_address"
        elif re.search(r"телефон|контакт|байланыс|email|почта",norm):
            intent = "contacts"
        elif re.search(r"факульт|бағдарлам|багдарлам|программ|мамандык|специальност",norm):
            intent = "courses_programs"
        elif self._university_only(message,university):
            intent = "about_university"
        name = university.get("shortName") or localized(university.get("name"),lang)
        if intent in {"grant_prediction","grants_passing_scores"}:
            programs = self._programs(university,message)
            requested_quota = parse_quota(message) or "general"
            known = [(row,row.get("grant",{})) for row in programs if numeric(row.get("grant",{}).get("score")) is not None and known_year(row.get("grant",{}).get("year")) and web_url(row.get("grant",{}).get("sourceUrl")) and row.get("grant",{}).get("quota","general")==requested_quota]
            if not known:
                return self._missing(state,university,intent,"исторические проходные баллы на грант" if lang=="ru" else "грантқа тарихи өту балдары")
            lines = [f"{name}: {localized(row.get('name'),lang)} — {grant['score']}, {grant['year']}, {grant.get('quota','general')}" for row,grant in known]
            lines.append("Это исторические результаты конкурса, а не минимальный порог допуска и не гарантия поступления." if lang=="ru" else "Бұл конкурс тарихындағы нәтиже; қабылдаудың ең төменгі талабы немесе оқуға түсу кепілдігі емес.")
            return self._response(state,intent,"\n".join(lines),[university],rows=[grant for _,grant in known])
        if intent == "tuition_fees":
            programs = self._programs(university,message)
            if not programs and state.major and re.fullmatch(r"(?:а )?(?:сколько стоит|сколько это стоит|стоимость|канша|оку акысы)",norm):
                programs = self._programs(university,state.major)
            if not programs:
                result = self._missing(state,university,intent,"стоимость выбранной программы" if lang=="ru" else "таңдалған бағдарламаның оқу ақысы")
                result["suggestions"] = self._program_choices(state,university,intent)
                return result
            state.major = programs[0].get("code") or localized(programs[0].get("name"),lang)
            lines, rows = [], []
            for program in programs:
                tuition = program.get("tuition",{})
                amount = numeric(tuition.get("amount"))
                label = f"{name}: {localized(program.get('name'),lang)} ({program.get('code','')})"
                if amount is None or not web_url(tuition.get("sourceUrl")):
                    lines.append(label+": [НЕТ ДАННЫХ: стоимость обучения]")
                else:
                    lines.append(f"{label}: {format_number(amount)} {tuition.get('currency','KZT')}/{tuition.get('period','year')}, {tuition.get('year') or '[НЕТ ДАННЫХ: год]'}")
                rows.append(tuition)
            price_summary="\n".join(lines)
            conditions=localized(university.get("verification",{}).get("notes"),lang)
            if conditions:
                lines.append(conditions)
            return self._response(state,intent,"\n".join(lines),[university],rows=rows,fact_cards=[{"kind":"tuition","title":name,"value":price_summary,"detail":conditions,"sources":self._sources(university,rows)}])
        for faq in university.get("faq",[]):
            if faq.get("intent") == intent and localized(faq.get("answer"),lang):
                return self._response(state,intent,localized(faq["answer"],lang),[university],rows=[faq],routing="intent_classifier")
        if intent == "contacts":
            return self._response(state,intent,name+"\n"+self._contacts(university,lang),[university],rows=[university.get("contacts",{})])
        if intent in {"campus_address","campus_map_location"}:
            address = localized(university.get("address"),lang)
            buildings = [f"{localized(row.get('name'),lang)}: {localized(row.get('address'),lang)}" for row in university.get("buildings",[]) if localized(row.get("address"),lang)]
            if not address and not buildings:
                return self._missing(state,university,intent,"адрес и корпуса" if lang=="ru" else "мекенжай және ғимараттар")
            answer = name+": "+address+"\n"+"\n".join(buildings)
            note = localized(university.get("locationNote"),lang)
            if note:
                answer += "\n"+note
            return self._response(state,intent,answer.strip(),[university],rows=university.get("buildings",[]),fact_cards=[{"kind":"address","title":name,"value":address,"detail":note,"sources":self._sources(university)}])
        if intent == "student_clubs" or intent.startswith("club_"):
            clubs = university.get("clubs",[])
            if not clubs:
                return self._missing(state,university,"student_clubs","студенческие клубы" if lang=="ru" else "студенттік клубтар")
            return self._response(state,"student_clubs",name+":\n"+"\n".join("• "+localized(row.get("name"),lang) for row in clubs),[university],rows=clubs)
        if intent == "courses_programs":
            use_faculties = bool(re.search(r"факульт|school|faculty|мектеп",norm))
            rows = university.get("faculties" if use_faculties else "programs",[])
            if not rows:
                return self._missing(state,university,intent,"факультеты и программы" if lang=="ru" else "факультеттер және бағдарламалар")
            return self._response(state,intent,name+":\n"+"\n".join("• "+(str(row.get("code",""))+" "+localized(row.get("name"),lang)).strip() for row in rows),[university],rows=rows)
        if intent == "about_university":
            description = localized(university.get("description"),lang)
            return self._response(state,intent,localized(university.get("name"),lang)+("\n"+description if description else "")+"\n"+university.get("website",""),[university])
        if intent in {"greeting","goodbye","thanks","out_of_scope"}:
            phrases = {"greeting":("Здравствуйте! Выбран университет ","Сәлеметсіз бе! Таңдалған университет: "),"goodbye":("До свидания! Вы можете вернуться к вопросам о ","Сау болыңыз! Кейін осы университет туралы сұрай аласыз: "),"thanks":("Рад помочь. Текущий университет: ","Көмектескеніме қуаныштымын. Қазір таңдалған университет: "),"out_of_scope":("Я помогаю с вопросами обучения, поступления и кампуса. Текущий университет: ","Мен оқу, қабылдау және кампус туралы сұрақтарға көмектесемін. Таңдалған университет: ")}
            return self._response(state,intent,phrases[intent][lang=="kk"]+name,[university],fallback=intent=="out_of_scope")
        return self._missing(state,university,intent,"запрошенные сведения" if lang=="ru" else "сұралған мәлімет")

    def dispatch(self, session_id: str, message: str, lang: str = "auto", university_id: str | None = None, city_id: str | None = None, language_explicit: bool | None = None, model: Any = None) -> CatalogDecision:
        with self._lock:
            state, mentioned, cities = self._selection(session_id,message,university_id,city_id)
            state.language = detect_language(message,"auto" if language_explicit is False else lang,state.language)
            new_intent = self._new_intent(message,mentioned,cities)
            if new_intent == "city_universities":
                response = self._city_response(state)
            elif new_intent == "compare_universities":
                response = self._compare(state,mentioned)
            elif new_intent == "dormitory_search":
                response = self._dormitories(state,self.city_universities(state.city_id))
            elif new_intent == "cheaper_universities":
                response = self._cheaper(state,message,mentioned if len(mentioned)>1 else None)
            elif state.university_id is None:
                response = self._city_response(state)
            elif state.university_id == "aiu":
                response = None
            else:
                university = self.university(state.university_id)
                top = model.predict(message) if model is not None else []
                best = top[0] if top else {"intent":"about_university","probability":0.0}
                response = self._institution_answer(state,university,message,best["intent"],float(best["probability"]))
                response["classifier_intent"] = best["intent"]
                response["classifier_confidence"] = float(best["probability"])
            return CatalogDecision(response,state.university_id,state.city_id)

    def grant_groups(self, university_id: str) -> list[dict]:
        university = self.university(university_id)
        groups: dict[str,dict] = {}
        for program in university.get("programs",[]):
            group = program.get("bbGroup") or program.get("code")
            if not group:
                continue
            row = groups.setdefault(group,{"bb_group":group,"name_ru":localized(program.get("name"),"ru"),"name_kk":localized(program.get("name"),"kk"),"bb_name_ru":localized(program.get("name"),"ru"),"bb_name_kk":localized(program.get("name"),"kk"),"quotas":[],"years":[],"data_available":False})
            grant = program.get("grant",{})
            if numeric(grant.get("score")) is not None and known_year(grant.get("year")) and web_url(grant.get("sourceUrl")):
                row["data_available"] = True
                quota,year = grant.get("quota","general"),known_year(grant.get("year"))
                if quota not in row["quotas"]:
                    row["quotas"].append(quota)
                if year not in row["years"]:
                    row["years"].append(year)
        return list(groups.values())

    def predict_grant(self, university_id: str, score: float, major: str, quota: str = "general", lang: str = "ru") -> dict:
        university = self.university(university_id)
        if not 0<=score<=140 or not math.isfinite(score):
            raise ValueError("Балл должен быть от 0 до 140")
        if quota not in {"general","rural"}:
            raise ValueError("Неизвестная категория конкурса")
        programs = self._programs(university,major)
        name = university.get("shortName") or localized(university.get("name"),lang)
        base = {"university_id":university_id,"city_id":university.get("cityId"),"score":score,"major":major,"quota":quota,"probability":None,"label":None,"forecast_threshold":None,"forecast_year":None,"interval":None,"last_year_threshold":None,"last_year":None,"margin":None,"grants_count":None,"alternatives":[],"cross_university_alternatives":[],"data_available":False,"limited_data":True,"sources":self._sources(university),"model_version":"catalog-history-v1","probability_kind":"unavailable","bb_group":programs[0].get("bbGroup") if programs else None,"name_ru":localized(programs[0].get("name"),"ru") if programs else major,"name_kk":localized(programs[0].get("name"),"kk") if programs else major}
        known = [(row,row.get("grant",{})) for row in programs if numeric(row.get("grant",{}).get("score")) is not None and 0<=float(row["grant"]["score"])<=140 and known_year(row["grant"].get("year")) and web_url(row["grant"].get("sourceUrl")) and row["grant"].get("quota","general")==quota]
        if not known:
            message = (f"{name}: [НЕТ ДАННЫХ: исторический проходной балл для выбранной программы и квоты]. Вероятность не рассчитана.\n" if lang=="ru" else f"{name}: [НЕТ ДАННЫХ: таңдалған бағдарлама мен квотаның тарихи өту балы]. Ықтималдық есептелмеді.\n")+self._contacts(university,lang)
            return {**base,"message":message,"warnings":[message]}
        distinct = {(row.get("bbGroup") or row.get("code"),numeric(grant["score"]),known_year(grant["year"])) for row,grant in known}
        if len(distinct)>1:
            message = "Уточните программу: найдено несколько разных исторических результатов." if lang=="ru" else "Бағдарламаны нақтылаңыз: бірнеше түрлі тарихи нәтиже табылды."
            return {**base,"message":message,"warnings":[message],"suggestions":[{"code":row.get("code"),"name":row.get("name")} for row,_ in known]}
        program,grant = known[0]
        center,year = float(grant["score"]),int(grant["year"])
        config = {"score_min":0,"score_max":140,"interval_level":.8}
        probability = threshold_probability(score,center,12.0,config)
        interval = threshold_interval(center,12.0,config)
        key = "high" if probability>=.75 else "medium" if probability>=.4 else "low"
        label = {"ru":{"high":"Высокая","medium":"Средняя","low":"Низкая"},"kk":{"high":"Жоғары","medium":"Орташа","low":"Төмен"}}[lang][key]
        warning = (f"Это сценарий относительно опубликованного порога {year} с допущением σ=12 баллов, а не обученная вероятность поступления. Интервал 80% сценарный; калибровка по этому вузу не выполнена. Это не гарантия." if lang=="ru" else f"Бұл {year} жылғы жарияланған шекке қатысты σ=12 балл жорамалымен жасалған сценарий; оқуға түсу ықтималдығын үйретілген модельмен бағалау емес. 80% аралық сценарийлік; бұл университет үшін калибрлеу жүргізілмеген. Бұл кепілдік емес.")
        message = f"{name}: {localized(program.get('name'),lang)} — {label}, {probability*100:.0f}%.\n{warning}"
        result = {**base,"data_available":True,"probability":round(probability,6),"label":label,"label_key":key,"forecast_threshold":center,"interval":interval,"interval_level":.8,"last_year_threshold":center,"last_year":year,"margin":score-center,"grants_count":grant.get("grantsCount",grant.get("grants_count")),"bb_group":program.get("bbGroup"),"name_ru":localized(program.get("name"),"ru"),"name_kk":localized(program.get("name"),"kk"),"history":[{"year":year,"min_score":center}],"sources":self._sources(university,[grant]),"warnings":[warning],"message":message,"uncertainty_method":"assumed_sigma_12_last_threshold","probability_kind":"historical_threshold_scenario","scenario_assumptions":{"sigma":12,"calibrated":False}}
        result["cross_university_alternatives"] = self.recommendations(university_id,score,program.get("bbGroup"),year,quota,probability)
        result["alternatives"] = result["cross_university_alternatives"][:]
        return result

    def recommendations(self, university_id: str, score: float, bb_group: str | None, year: int | None, quota: str, probability: float) -> list[dict]:
        if not bb_group or not year:
            return []
        alternatives = []
        config={"score_min":0,"score_max":140,"interval_level":.8}
        for other in self._load()["universities"]:
            if other["id"]==university_id:
                continue
            for candidate in other.get("programs",[]):
                same_group = candidate.get("bbGroup")==bb_group
                threshold = candidate.get("grant",{})
                other_score = numeric(threshold.get("score"))
                if not same_group or other_score is None or not 0<=other_score<=140 or known_year(threshold.get("year"))!=year or threshold.get("quota","general")!=quota or not web_url(threshold.get("sourceUrl")):
                    continue
                chance = threshold_probability(score,other_score,12.0,config)
                if chance>probability+1e-6:
                    alternatives.append({"university_id":other["id"],"city_id":other.get("cityId"),"university":other.get("shortName"),"bb_group":candidate.get("bbGroup"),"name_ru":localized(candidate.get("name"),"ru"),"name_kk":localized(candidate.get("name"),"kk"),"probability":round(chance,6),"last_year_threshold":other_score,"margin":score-other_score,"year":year,"quota":quota,"sourceUrl":threshold["sourceUrl"]})
        alternatives.sort(key=lambda row:-row["probability"])
        seen = set()
        return [row for row in alternatives if not ((key:=(row["university_id"],row["bb_group"])) in seen or seen.add(key))][:3]
