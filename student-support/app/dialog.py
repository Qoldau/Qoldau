"""Диалог в рамках FAQ: уверенность, уточнения и передача человеку."""
from __future__ import annotations

import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.knowledge import ALIASES, KnowledgeBase, with_metadata
from app.preprocess import normalize_text
from app.responder import Responder, detect_language, fact_cards


LABELS: dict[str, tuple[str, str]] = {
    "greeting": ("Приветствие", "Сәлемдесу"), "goodbye": ("Завершить разговор", "Қоштасу"), "thanks": ("Благодарность", "Алғыс"),
    "admission_documents": ("Документы для поступления", "Қабылдау құжаттары"),
    "admission_deadlines": ("Сроки поступления", "Қабылдау мерзімі"), "tuition_fees": ("Стоимость обучения", "Оқу ақысы"),
    "grants_scholarships": ("Гранты и стипендии", "Гранттар мен шәкіртақы"), "courses_programs": ("Учебные программы", "Оқу бағдарламалары"),
    "schedule": ("Расписание занятий", "Сабақ кестесі"), "dormitory": ("Общежитие", "Жатақхана"),
    "campus_map_location": ("Карта кампуса", "Кампус картасы"), "library": ("Библиотека", "Кітапхана"),
    "canteen": ("Столовая", "Асхана"), "contacts_admission_office": ("Приёмная комиссия", "Қабылдау комиссиясы"),
    "student_clubs": ("Студенческие клубы", "Студенттік клубтар"), "exams_retake": ("Экзамены и пересдача", "Емтихан және қайта тапсыру"),
    "out_of_scope": ("Вопрос вне тематики", "Тақырыптан тыс сұрақ"),
}
LABELS.update({
    "about_university": ("Об AIU", "AIU туралы"), "grants_passing_scores": ("Проходные баллы на грант", "Грантқа өту балдары"),
    "minimum_score": ("Минимальный порог", "Ең төменгі балл"), "dormitory_info": ("Общежития AIU", "AIU жатақханалары"),
    "dormitory_addresses": ("Адреса общежитий", "Жатақхана мекенжайлары"), "dormitory_documents": ("Документы для заселения", "Жатақхана құжаттары"),
    "campus_address": ("Главный корпус AIU", "AIU негізгі ғимараты"), "contacts": ("Контакты AIU", "AIU байланыстары"),
    "double_degree": ("Двойной диплом", "Қос диплом"),
    "grant_prediction": ("Прогноз гранта", "Грант болжамы"),
})
for club_intent, club_name in {
    "club_aiu_tunes": "AIU Tunes", "club_media_guys": "Media Guys", "club_itea": "ITea",
    "club_basketball": "AIU Basketball", "club_volleyball": "AIU Volleyball Team", "club_psychology": "AIU Psychology Club",
    "club_student_alliance": "AIU Student Alliance", "club_journalists": "AIU Journalists", "club_ozge_theatre": "Ozge theatre",
    "club_zheti_zhargy": "Zheti Zhargy", "club_adal_urpaq": "Adal urpaq", "club_french_speaking": "French-speaking club",
}.items():
    LABELS[club_intent] = (club_name, club_name)


class ModelProtocol(Protocol):
    def predict(self, text: str) -> list[dict[str, Any]]: ...
    def answer(self, intent: str, lang: str) -> str: ...
    def intents(self) -> list[str]: ...


@dataclass
class Session:
    last_intent: str | None = None
    misunderstandings: int = 0
    language: str = "ru"
    updated_at: float = 0.0
    program: str | None = None
    topic: str | None = None
    recent_intents: list[str] = field(default_factory=list)
    slots: dict[str, Any] = field(default_factory=dict)
    response_state: dict[str, Any] = field(default_factory=dict)
    grant_pending: bool = False


class DialogManager:
    def __init__(self, model: ModelProtocol, threshold: float = 0.55, knowledge: KnowledgeBase | None = None, grant_service: Any = None):
        self.model = model
        self.threshold = threshold
        self.sessions: dict[str, Session] = {}
        self.lock = threading.RLock()
        self.knowledge = knowledge or (KnowledgeBase(model.base_dir) if hasattr(model, "base_dir") else None)
        self.responder = Responder(getattr(model, "base_dir", None))
        self.grant_service = grant_service

    def _finish(self, response: dict, session: Session, message: str, lang: str) -> dict:
        intent = response["intent"]
        session.recent_intents = (session.recent_intents + [intent])[-3:]
        session.slots["language"] = lang
        if session.program:
            session.slots["specialty"] = session.slots.get("bb_group") or session.program
        raw_answer = response["answer"]
        record = self.knowledge.faq_record(intent, lang) if self.knowledge else None
        response_key = "fallback" if response.get("fallback") and (intent != "out_of_scope" or response.get("confidence",0)<self.threshold) and not response.get("contact_offered") else intent
        rendered = self.responder.render(raw_answer, response_key, lang, session.response_state, message, record)
        response.update(rendered)
        response["template_source"] = ("data/grant_history.csv" if response.get("grant_prediction") else "data/response_templates.csv" if response.get("missing_slot") or response_key=="fallback" else "data/programs.csv" if intent=="tuition_fees" else "data/grants.csv" if intent in {"grants_passing_scores","minimum_score"} else "data/faq.csv")
        response.setdefault("fact_cards", fact_cards(raw_answer, intent, lang, response.get("sources", [])))
        response.update({"lang": lang, "recent_intents": session.recent_intents[:], "slots": dict(session.slots)})
        return response

    def _grant_dialog(self, message: str, lang: str, session: Session, force: bool = False) -> dict | None:
        if self.grant_service is None:
            return None
        from app.grant_model import parse_score, parse_quota
        norm = normalize_text(message)
        if re.search(r"weather|погод|дожд|ауа рай|жанбыр|анекдот|политик",norm) and not re.search(r"грант|grant",norm):
            session.grant_pending=False
            return None
        score = parse_score(message)
        quota = parse_quota(message)
        prediction_words = re.search(r"прогноз|вероят|шанс|болжа|ыктимал|мумкин|грантка тус|хватит.{0,20}(на|грант)|грант.{0,25}(жет|тус|алам)|оцени.{0,25}грант", norm)
        personal = score is not None and re.search(r"у меня|набрал|мой|моим|мен |менде|жина|балым|алдым", norm)
        grant_context = re.search(r"грант|grant|бюджет", norm) or (session.program and prediction_words)
        followup = session.last_intent == "grant_prediction" and (score is not None or quota is not None)
        new_topic = re.search(r"библиот|жатак|общеж|общаг|клуб|club|документ|адрес|мекен|контакт|стоим|акысы|расписан|кесте", norm)
        if session.grant_pending and new_topic and not grant_context and score is None:
            session.grant_pending = False
        active = force or session.grant_pending or followup or (prediction_words and grant_context) or (personal and grant_context)
        if not active:
            return None
        session.grant_pending = True
        if score is not None:
            if not self.grant_service.config.get("score_min",0) <= score <= self.grant_service.max_score:
                session.slots.pop("score",None)
                return {"intent":"grant_prediction","confidence":1.0,"answer":"Укажите корректный балл ҰБТ в допустимом диапазоне." if lang=="ru" else "ҰБТ балыңызды рұқсат етілген аралықта дұрыс көрсетіңіз.","missing_slot":"score","suggestions":[],"fallback":False,"contact_offered":False,"sources":[],"verified":False,"year":None}
            session.slots["score"] = score
        if quota:
            session.slots["quota"] = quota
        major = self.grant_service.resolve_major(message)
        if major:
            session.slots["bb_group"] = major["bb_group"]
        elif session.program and not session.slots.get("bb_group"):
            previous = self.grant_service.resolve_major(session.program)
            if previous:
                session.slots["bb_group"] = previous["bb_group"]
        prompts = {
            "score": ("Какой у вас балл ҰБТ?", "ҰБТ балыңыз қанша?"),
            "bb_group": ("На какую специальность или группу программ рассчитать прогноз?", "Қай мамандық немесе бағдарлама тобы бойынша болжам жасайын?"),
            "quota": ("Какую категорию конкурса учитывать: общий конкурс или сельскую квоту?", "Қай конкурс санатын ескерейін: жалпы конкурс па, әлде ауыл квотасы ма?"),
        }
        missing = next((key for key in ["score","bb_group","quota"] if key not in session.slots), None)
        if missing:
            choices = []
            if missing == "bb_group":
                for group in self.grant_service.suggest_majors(message, limit=5):
                    choices.append({"intent":"grant_prediction","label":group.get("name_kk" if lang=="kk" else "name_ru",group["bb_group"]),"message":group["bb_group"]})
            elif missing == "quota":
                choices = [{"intent":"grant_prediction","label":"Общий конкурс" if lang=="ru" else "Жалпы конкурс","message":"Общий конкурс" if lang=="ru" else "Жалпы конкурс"}, {"intent":"grant_prediction","label":"Сельская квота" if lang=="ru" else "Ауыл квотасы","message":"Сельская квота" if lang=="ru" else "Ауыл квотасы"}]
            session.last_intent = "grant_prediction"
            return {"intent":"grant_prediction","confidence":1.0,"answer":prompts[missing][lang=="kk"],"missing_slot":missing,"suggestions":choices,"fallback":False,"contact_offered":False,"sources":[],"verified":False,"year":None}
        try:
            result = self.grant_service.predict(session.slots["score"],session.slots["bb_group"],session.slots["quota"],lang)
        except ValueError as error:
            choices = []
            group = next((item for item in self.grant_service.groups() if item["bb_group"]==session.slots["bb_group"]),{})
            for available in group.get("quotas",[]):
                label = ("Общий конкурс" if available=="general" else "Сельская квота") if lang=="ru" else ("Жалпы конкурс" if available=="general" else "Ауыл квотасы")
                choices.append({"intent":"grant_prediction","label":label,"message":label})
            session.slots.pop("quota",None)
            return {"intent":"grant_prediction","confidence":1.0,"answer":str(error) if lang=="ru" else "Бұл топ пен таңдалған квота бойынша болжам жасауға дерек жоқ. Төмендегі қолжетімді санатты таңдаңыз.","missing_slot":"quota","suggestions":choices,"fallback":False,"contact_offered":False,"sources":[],"verified":False,"year":None}
        name = result.get("name_kk" if lang=="kk" else "name_ru",result.get("bb_group",""))
        probability = result["probability"]*100
        low, high = result["interval"]
        level = result.get("interval_level",.8)*100
        if lang=="ru":
            answer = f"{name}: {result['label']}. Сценарная оценка — {probability:.0f}%.\nПрогнозный порог: {result['forecast_threshold']:.1f}; интервал {level:.0f}%: {low:.1f}–{high:.1f}.\nПоследний опубликованный порог: {result['last_year_threshold']:g}; ваш балл: {result['score']:g}; разница: {result['margin']:+.0f}."
            answer += "\nЭто статистический прогноз по открытым данным, а не гарантия. Проверьте на aiu.kz и univision.kz."
        else:
            answer = f"{name}: {result['label']}. Сценарий бойынша бағалау — {probability:.0f}%.\nБолжамды өту балы: {result['forecast_threshold']:.1f}; {level:.0f}% аралық: {low:.1f}–{high:.1f}.\nСоңғы жарияланған өту балы: {result['last_year_threshold']:g}; сіздің балыңыз: {result['score']:g}; айырмасы: {result['margin']:+.0f}."
            answer += "\nБұл ашық деректерге негізделген статистикалық болжам, кепілдік емес. aiu.kz және univision.kz сайттарынан тексеріңіз."
        if result.get("warnings"):
            answer += "\n\n" + "\n".join(result["warnings"])
        answer += "\n\n/grant-predictor"
        session.grant_pending = False
        session.last_intent = "grant_prediction"
        sources = result.get("sources", [])
        return {"intent":"grant_prediction","confidence":1.0,"answer":answer,"suggestions":[],"fallback":False,"contact_offered":False,"sources":sources,"verified":all(item.get("verified") for item in sources) if sources else False,"year":result.get("forecast_year"),"grant_prediction":result,"fact_cards":[{"kind":"grant","title":name,"value":result['label'],"detail":f"{probability:.0f}%","sources":sources}]}

    def _answer(self, intent: str, lang: str) -> dict[str, Any]:
        record = self.knowledge.faq_record(intent, lang) if self.knowledge else None
        if record is None and hasattr(self.model, "record"):
            record = self.model.record(intent, lang)
        if record:
            answer = with_metadata(record["answer"], [record], lang)
            # Отсутствующие сведения всегда сопровождаются реальными контактами из FAQ.
            if "[НЕТ ДАННЫХ:" in record["answer"] and intent not in {"contacts", "contacts_admission_office"} and self.knowledge:
                contact = self.knowledge.contact_record(lang)
                if contact and contact["answer"] not in answer["answer"]:
                    answer = with_metadata(record["answer"] + "\n\n" + contact["answer"], [record, contact], lang)
            return answer
        return {"answer": self.model.answer(intent, lang), "sources": [], "verified": False, "year": None}

    @staticmethod
    def _lang(lang: str) -> str:
        return "kk" if lang in {"kk", "kz"} else "ru"

    def _suggestions(self, top: list[dict[str, Any]], lang: str) -> list[dict[str, str]]:
        ignored = {"greeting", "goodbye", "thanks", "out_of_scope"}
        intents = [item["intent"] for item in top if item["intent"] not in ignored]
        for default in ["admission_documents", "courses_programs", "contacts"]:
            if default not in intents:
                intents.append(default)
        return [{"intent": intent, "label": LABELS.get(intent, (intent, intent))[lang == "kk"]} for intent in intents[:3]]

    def respond(self, session_id: str, message: str, lang: str = "auto", language_explicit: bool | None = None) -> dict[str, Any]:
        with self.lock:
            current = time.monotonic()
            # Контекст ограничен временем и количеством сессий.
            expired = [key for key, value in self.sessions.items() if current - value.updated_at > 7200]
            for key in expired:
                self.sessions.pop(key, None)
            if session_id not in self.sessions and len(self.sessions) >= 5000:
                oldest = min(self.sessions, key=lambda key: self.sessions[key].updated_at)
                self.sessions.pop(oldest)
            session = self.sessions.setdefault(session_id, Session())
            language = detect_language(message, "auto" if language_explicit is False else lang, session.language)
            normalized_message=normalize_text(message)
            outside=bool(re.search(r"weather|погод|дожд|ауа рай|жанбыр|анекдот|политик",normalized_message)) and not bool(re.search(r"грант|grant",normalized_message))
            session.language, session.updated_at = language, current
            if self.knowledge:
                mentioned_program = self.knowledge.resolve_program(message)
                if mentioned_program:
                    session.program = mentioned_program
                if session.program and re.search(r"(?:казахск|русск).{0,12}отделен|язык.{0,10}обуч|оку тили|(?:казак|орыс).{0,12}болим",normalize_text(message)):
                    program_record = next((row for row in self.knowledge._read("programs.csv") if row.get("code")==session.program),None)
                    label = self.knowledge._name(program_record,language) if program_record else session.program
                    subject = ("язык обучения и наличие отделения — " if language=="ru" else "оқу тілі және бөлімнің бар-жоғы — ")+label
                    missing = self.knowledge.missing(subject,language,[program_record] if program_record else [])
                    session.last_intent="courses_programs"
                    session.topic=None
                    session.grant_pending=False
                    return self._finish({"message_id":str(uuid.uuid4()),"intent":"courses_programs","confidence":1.0,"suggestions":[],**missing},session,message,language)
            grant_response = self._grant_dialog(message, language, session)
            if grant_response:
                return self._finish({"message_id":str(uuid.uuid4()),**grant_response},session,message,language)
            if self.knowledge and not outside:
                structured = self.knowledge.lookup(message, language, session.program, session.topic)
                if structured:
                    session.program = structured.pop("program", None) or session.program
                    session.topic = structured.pop("topic", None) or session.topic
                    session.last_intent = structured["intent"]
                    session.misunderstandings = 0
                    return self._finish({"message_id": str(uuid.uuid4()), **structured},session,message,language)
            query = message
            # Уточнение направляется в классификатор с контекстом, без выдумывания ответа.
            if not outside and session.last_intent in {"courses_programs", "tuition_fees"} and re.search(r"сколько.{0,20}(стоит|стоим)|сколько это|қанша|неше теңге", message.lower()):
                query = "стоимость обучения оқу ақысы сколько стоит обучение" if language == "ru" else "оқу ақысы қанша тұрады стоимость обучения"
            top = self.model.predict(query)
            best = top[0] if top else {"intent": "out_of_scope", "probability": 0.0}
            intent, confidence = best["intent"], float(best["probability"])
            if intent == "grant_prediction" and confidence >= self.threshold:
                grant_response = self._grant_dialog(message,language,session,force=True)
                if grant_response:
                    return self._finish({"message_id":str(uuid.uuid4()),**grant_response},session,message,language)
            if self.knowledge and confidence >= self.threshold and intent in {"tuition_fees", "grants_passing_scores", "minimum_score"}:
                structured = self.knowledge.lookup(message, language, session.program, intent, force=True)
                if structured:
                    session.program = structured.pop("program", None) or session.program
                    session.topic = structured.pop("topic", None) or session.topic
                    session.last_intent = intent
                    session.misunderstandings = 0
                    return self._finish({"message_id": str(uuid.uuid4()), **structured},session,message,language)
            contact_offered = False
            metadata: dict[str, Any] = {"sources": [], "verified": False, "year": None}
            fallback = confidence < self.threshold
            if fallback:
                session.misunderstandings += 1
                answer = ("Сұрағыңызды нақты түсінбедім. Төмендегі тақырыптардың бірін таңдаңыз немесе сұрақты басқаша жазыңыз."
                          if language == "kk" else "Не удалось уверенно понять вопрос. Выберите одну из тем ниже или переформулируйте вопрос.")
                if session.misunderstandings >= 2:
                    contact_offered = True
                    contact_intent = "contacts" if "contacts" in self.model.intents() else "contacts_admission_office"
                    contact = self._answer(contact_intent, language)
                    metadata = {key: contact[key] for key in ["sources", "verified", "year"]}
                    answer += ("\n\nҚабылдау комиссиясының маманына хабарласуға болады.\n" if language == "kk" else "\n\nМожно обратиться к сотруднику приёмной комиссии.\n") + contact["answer"]
            elif intent == "out_of_scope":
                # Явный вопрос вне тематики получает заранее подготовленный отказ из FAQ.
                record_answer = self._answer(intent, language)
                answer = record_answer.pop("answer")
                metadata = record_answer
                fallback = True
                session.misunderstandings = 0
            else:
                record_answer = self._answer(intent, language)
                answer = record_answer.pop("answer")
                metadata = record_answer
                session.last_intent = intent
                session.misunderstandings = 0
                if self.knowledge and intent in {"tuition_fees", "grants_passing_scores", "minimum_score"}:
                    session.topic = intent
                else:
                    session.topic = None
            return self._finish({"message_id": str(uuid.uuid4()), "intent": intent, "confidence": round(confidence, 6),
                    "answer": answer, "suggestions": self._suggestions(top, language), "fallback": fallback,
                    "contact_offered": contact_offered, **metadata},session,message,language)
