"""HTTP-приложение Student Support. Запуск: uvicorn app.main:app --reload."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import subprocess
import sys
import threading
import time
import uuid
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from app.dialog import DialogManager
from app.ml import ModelService
from app.knowledge import KnowledgeBase
from app.grant_model import GrantService
from app.catalog import CatalogService
from app.gemini import GeminiService,ConversationMemory,GeminiReply,NOTICE
from app.rag import RagService,RetrievedContext,chat_language
from app.schemas import AnnotateRequest, ChatRequest, CollectRequest, FeedbackRequest, LoginRequest, PredictRequest, GrantPredictRequest, OutcomeRequest, OutcomeReviewRequest
from app.storage import CSVStorage


BASE_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BASE_DIR / ".env")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
THRESHOLD = float(os.getenv("CONFIDENCE_THRESHOLD", "0.55"))
if not 0.0 < THRESHOLD < 1.0:
    raise ValueError("CONFIDENCE_THRESHOLD должен быть между 0 и 1")

storage = CSVStorage(BASE_DIR)
model = ModelService(BASE_DIR)
knowledge = KnowledgeBase(BASE_DIR)
grant_service = GrantService(BASE_DIR)
dialog = DialogManager(model, THRESHOLD, knowledge, grant_service)
catalog_service = CatalogService(BASE_DIR)
gemini_service = GeminiService(BASE_DIR)
rag_service = RagService(BASE_DIR)
conversation_memory = ConversationMemory()
LOGGER = logging.getLogger("qoldau.api")
SSE_HEARTBEAT_SECONDS = 4.0
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))
app = FastAPI(title="Student Support API", version="1.0.0", docs_url="/api/docs", redoc_url=None)
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static"), check_dir=False), name="static")
app.mount("/reports", StaticFiles(directory=str(BASE_DIR / "reports"), check_dir=False), name="reports")

_admin_sessions: dict[str, float] = {}
_request_times: dict[str, deque[float]] = defaultdict(deque)
_state_lock = threading.RLock()
_train_lock = threading.Lock()
_grant_train_lock = threading.Lock()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    # JSON API использует same-origin запросы. Cookie нельзя отправлять с чужого сайта.
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        expected = f"{request.url.scheme}://{request.url.netloc}"
        if origin and origin.rstrip("/") != expected:
            return Response("Cross-origin request rejected", status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _limit(request: Request, action: str, count: int, seconds: int = 60) -> None:
    host = request.client.host if request.client else "local"
    key = f"{action}:{host}"
    current = time.monotonic()
    with _state_lock:
        # Удаление истёкших ключей также ограничивает служебную память.
        if len(_request_times) > 5000:
            for stale in [item for item, entries in _request_times.items() if not entries or current - entries[-1] > 600]:
                _request_times.pop(stale, None)
        times = _request_times[key]
        while times and current - times[0] > seconds:
            times.popleft()
        if len(times) >= count:
            raise HTTPException(429, "Слишком много запросов. Попробуйте немного позже.")
        times.append(current)


def require_admin(request: Request) -> None:
    token = request.cookies.get("student_admin", "")
    with _state_lock:
        expiry = _admin_sessions.get(token, 0)
        if expiry <= time.time():
            _admin_sessions.pop(token, None)
            raise HTTPException(401, "Войдите с паролем администратора")


def _metrics() -> dict[str, Any]:
    try:
        return model.metrics()
    except (OSError, ValueError, KeyError):
        return {}


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse(request=request, name="index.html", context={"page": "home"})


@app.get("/chat", response_class=HTMLResponse)
async def chat_page(request: Request):
    return templates.TemplateResponse(request=request, name="chat.html", context={"page": "chat"})


@app.get("/ml-demo", response_class=HTMLResponse)
async def ml_demo_page(request: Request):
    return templates.TemplateResponse(request=request, name="ml_demo.html", context={"page": "ml-demo"})


@app.get("/collect", response_class=HTMLResponse)
async def collect_page(request: Request):
    return templates.TemplateResponse(request=request, name="collect.html", context={"page": "collect"})


@app.get("/admin", response_class=HTMLResponse)
async def admin_page(request: Request):
    return templates.TemplateResponse(request=request, name="admin.html", context={"page": "admin"})


@app.get("/aiu", response_class=HTMLResponse)
async def university_page(request: Request):
    return templates.TemplateResponse(request=request, name="aiu.html", context={"page": "aiu"})


@app.get("/grant-predictor", response_class=HTMLResponse)
async def grant_page(request: Request):
    return templates.TemplateResponse(request=request, name="grant_predictor.html", context={"page":"grant-predictor"})


@app.get("/typography-test", response_class=HTMLResponse)
async def typography_page(request: Request):
    return templates.TemplateResponse(request=request, name="typography_test.html", context={"page":"typography-test"})


@app.get("/universities",response_class=HTMLResponse)
@app.get("/university",response_class=HTMLResponse)
@app.get("/city",response_class=HTMLResponse)
@app.get("/compare",response_class=HTMLResponse)
async def catalog_page(request: Request):
    return templates.TemplateResponse(request=request,name="index.html",context={"page":request.url.path.strip("/")})


@app.get("/api/catalog")
async def get_catalog():
    return await asyncio.to_thread(catalog_service.export)


@app.get("/api/universities/{university_id}")
async def get_university(university_id: str):
    try:
        return await asyncio.to_thread(catalog_service.university,university_id)
    except ValueError as error:
        raise HTTPException(404,str(error)) from error


@app.get("/api/health")
async def health(probe: int = 1):
    gemini=await gemini_service.health(probe=probe!=0)
    intent_model_available=True
    try:
        model.intents()
    except (FileNotFoundError, RuntimeError):
        intent_model_available=False
    status="ok" if gemini.get("provider_available") is not False else "degraded"
    return {"status":status,"mode":"server","threshold":THRESHOLD,"version":"1.2.0","intent_model_available":intent_model_available,**gemini,"gemini":gemini}


@app.get("/api/metrics")
async def metrics():
    return {"metrics": _metrics(), "threshold": THRESHOLD}


@app.get("/api/knowledge")
async def knowledge_data():
    return await asyncio.to_thread(knowledge.export)


async def _prepare_chat(payload: ChatRequest):
    requested="auto" if payload.language_explicit is False else payload.lang
    language,mode=chat_language(payload.message,requested,conversation_memory.language(payload.session_id))
    legacy=language if language in {"ru","kk"}else "ru"
    history=conversation_memory.get(payload.session_id)
    mentions=await asyncio.to_thread(catalog_service.find_universities,payload.message)
    factual=RagService.is_site_question(payload.message,{},mentions)
    decision=await asyncio.to_thread(catalog_service.dispatch,payload.session_id,payload.message,legacy,payload.university_id,payload.city_id,payload.language_explicit,model if factual else None)
    result=decision.response if factual else None
    if result is None and factual:
        try:
            result=await asyncio.to_thread(dialog.respond,payload.session_id,payload.message,legacy,payload.language_explicit)
        except (FileNotFoundError,RuntimeError):
            # Отсутствие классификатора не отключает основной AI-диалог.
            LOGGER.warning(json.dumps({"event":"intent_model_unavailable","status":"reference_only"}))
    if result is None:
        result={"intent":"general_assistance","confidence":0.,"answer":"","suggestions":[],"fallback":False,"sources":[],"verified":False,"fact_cards":[]}
    result.update({"university_id":decision.university_id,"city_id":decision.city_id,"lang":language})
    result.setdefault("message_id",uuid.uuid4().hex)
    if decision.university_id=="aiu" and result.get("grant_prediction"):
        prediction=result["grant_prediction"]
        prediction["cross_university_alternatives"]=catalog_service.recommendations("aiu",prediction.get("score",0),prediction.get("bb_group"),prediction.get("last_year"),prediction.get("quota","general"),prediction.get("probability",0))
    retrieved=await asyncio.to_thread(rag_service.retrieve,payload.message,decision.university_id,decision.city_id,result,language,catalog_service)if factual else RetrievedContext({},[],set(),set(),False,False)
    return result,retrieved,history,language,mode


async def _finish_chat(payload,result,retrieved,llm,language,mode,started):
    result={**result,"provider_status":llm.status,"provider_notice":llm.notice,"llm_backend":"gemini"if llm.text is not None else"knowledge","llm_model":gemini_service.model,"request_id":llm.request_id,"timings":{**llm.timings,"total_ms":round((time.monotonic()-started)*1000)}}
    if llm.text is not None:
        result.update({"answer":llm.text,"lang":language,"language_mode":mode,"fallback":False,"sources":retrieved.sources,"verified":False,"routing":"gemini_rag"if retrieved.site_question else"gemini_general"})
        if not retrieved.site_question:
            result.update({"classifier_intent":result.get("intent"),"intent":"general_assistance","sources":[],"verified":False,"year":None,"fact_cards":[],"suggestions":[]})
    elif not result.get("answer"):
        suffix={"ru":"Попробуйте повторить запрос.","kk":"Сұрауды қайталап көріңіз.","en":"Please try your request again."}[language]
        result.update(answer=llm.notice+" "+suffix,fallback=True)
    conversation_memory.append_turn(payload.session_id,payload.message,result["answer"],language)
    await asyncio.to_thread(storage.log_chat,payload.session_id,payload.message,language,result)
    return result


def _sse(event,data):
    return "event: "+event+"\ndata: "+json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n\n"


@app.post("/api/chat")
async def chat(payload: ChatRequest, request: Request):
    _limit(request,"chat",60)
    started=time.monotonic();request_id=uuid.uuid4().hex
    try:
        result,retrieved,history,language,mode=await _prepare_chat(payload)
    except ValueError as error:
        raise HTTPException(422,str(error)) from error
    meta={"request_id":request_id,"university_id":result.get("university_id"),"city_id":result.get("city_id"),"lang":language}
    if not payload.stream and "text/event-stream"not in request.headers.get("accept",""):
        llm=await gemini_service.generate(payload.message,retrieved,history,language,mode,request_id)
        return await _finish_chat(payload,result,retrieved,llm,language,mode,started)
    async def events():
        yield _sse("meta",meta)
        queue=asyncio.Queue()
        async def produce():
            try:
                async for item in gemini_service.stream(payload.message,retrieved,history,language,mode,request_id):
                    if item["event"]!="complete":
                        await queue.put((item["event"],item["data"]));continue
                    reply=item["reply"]
                    if reply.text is not None:
                        final=await _finish_chat(payload,result,retrieved,reply,language,mode,started)
                        await queue.put(("result",final))
                    else:
                        await queue.put(("error",{**meta,"code":reply.status,"message":reply.notice,"provider_notice":reply.notice,"provider_status":reply.status,"retryable":reply.retryable,"fallback_requested":True,"llm_backend":"fallback","timings":{**reply.timings,"total_ms":round((time.monotonic()-started)*1000)}}))
            except asyncio.CancelledError:
                raise
            except Exception as error:
                LOGGER.error(json.dumps({"event":"chat_stream_error","request_id":request_id,"status":"internal_error","error_type":type(error).__name__}))
                await queue.put(("error",{**meta,"code":"internal_error","message":NOTICE[language]["unavailable"],"provider_status":"internal_error","retryable":False}))
        task=asyncio.create_task(produce())
        try:
            while True:
                try:event,data=await asyncio.wait_for(queue.get(),SSE_HEARTBEAT_SECONDS)
                except TimeoutError:
                    yield ": heartbeat\n\n";continue
                yield _sse(event,data)
                if event in {"result","error"}:break
        finally:
            task.cancel();await asyncio.gather(task,return_exceptions=True)
    return StreamingResponse(events(),media_type="text/event-stream",headers={"Cache-Control":"no-store","X-Accel-Buffering":"no","Connection":"keep-alive"})


@app.post("/api/predict")
async def predict(payload: PredictRequest, request: Request):
    _limit(request, "predict", 60)
    try:
        top = await asyncio.to_thread(model.predict, payload.text)
    except (FileNotFoundError, RuntimeError) as error:
        raise HTTPException(503, "Модель недоступна. Выполните python train.py.") from error
    best = top[0]
    accepted = best["probability"] >= THRESHOLD and best["intent"] != "out_of_scope"
    return {"intent": best["intent"], "confidence": best["probability"], "top3": top, "threshold": THRESHOLD,
            "decision": "answered" if accepted else "refused", "metrics": _metrics()}


@app.post("/api/collect", status_code=201)
async def collect(payload: CollectRequest, request: Request):
    _limit(request, "collect", 10)
    question_id = await asyncio.to_thread(storage.collect, payload.question, DialogManager._lang(payload.language))
    return {"ok": True, "id": question_id}


@app.post("/api/feedback")
async def feedback(payload: FeedbackRequest, request: Request):
    _limit(request, "feedback", 60)
    value = "up" if payload.value in {"up", 1} else "down"
    try:
        await asyncio.to_thread(storage.feedback, payload.message_id, value)
    except KeyError as error:
        raise HTTPException(404, "Сообщение не найдено") from error
    return {"ok": True}


@app.post("/api/admin/login")
async def admin_login(payload: LoginRequest, request: Request, response: Response):
    _limit(request, "login", 8, 300)
    if not ADMIN_PASSWORD or ADMIN_PASSWORD in {"change-this-before-use", "CHANGE_ME"}:
        raise HTTPException(503, "Задайте свой ADMIN_PASSWORD в файле .env и перезапустите сервер.")
    if not secrets.compare_digest(payload.password.encode("utf-8"), ADMIN_PASSWORD.encode("utf-8")):
        raise HTTPException(401, "Неверный пароль")
    token = secrets.token_urlsafe(32)
    with _state_lock:
        current = time.time()
        for expired in [key for key, expiry in _admin_sessions.items() if expiry <= current]:
            _admin_sessions.pop(expired, None)
        _admin_sessions[token] = current + 8 * 3600
    response.set_cookie("student_admin", token, max_age=8 * 3600, httponly=True,
                        secure=request.url.scheme == "https", samesite="strict", path="/api/admin")
    return {"ok": True}


@app.post("/api/admin/logout")
async def admin_logout(request: Request, response: Response):
    with _state_lock:
        _admin_sessions.pop(request.cookies.get("student_admin", ""), None)
    response.delete_cookie("student_admin", path="/api/admin")
    return {"ok": True}


@app.get("/api/admin", dependencies=[Depends(require_admin)])
async def admin_overview():
    overview = await asyncio.to_thread(storage.overview)
    return {**overview, "intents": model.intents(), "metrics": _metrics(), "retraining": _train_lock.locked(), "grant_metrics":_grant_metrics(), "grant_retraining":_grant_train_lock.locked()}


@app.post("/api/admin/annotate", dependencies=[Depends(require_admin)])
async def annotate(payload: AnnotateRequest):
    if payload.intent not in model.intents():
        raise HTTPException(422, "Выберите существующий интент")
    # Одна блокировка сериализует изменение FAQ и снимок данных для обучения.
    # Проверка locked() отдельно от записи оставляла бы короткое окно гонки.
    if not _train_lock.acquire(blocking=False):
        raise HTTPException(409, "Дождитесь завершения обучения")
    try:
        await asyncio.to_thread(storage.annotate, payload.question_id, payload.intent, payload.answer,
                                DialogManager._lang(payload.language), payload.source_url, payload.verified, payload.year, payload.answer_variants)
    except KeyError as error:
        raise HTTPException(404, "Вопрос не найден") from error
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    finally:
        _train_lock.release()
    return {"ok": True, "message": "Вопрос добавлен в FAQ. Переобучите модель, чтобы обновить классификатор."}


def _run_training() -> dict[str, Any]:
    if not _train_lock.acquire(blocking=False):
        raise HTTPException(409, "Модель уже обучается")
    try:
        # Запускается только фиксированный скрипт, без shell и пользовательских аргументов.
        process = subprocess.run([sys.executable, str(BASE_DIR / "train.py")], cwd=BASE_DIR,
                                 capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=600)
        if process.returncode:
            raise HTTPException(500, "Обучение завершилось с ошибкой. Предыдущая модель продолжает работать; проверьте FAQ и запустите train.py в консоли.")
        model.reload()
        return {"ok": True, "metrics": _metrics(), "message": "Модель переобучена и перезагружена"}
    except subprocess.TimeoutExpired as error:
        raise HTTPException(504, "Обучение превысило 10 минут. Предыдущая модель продолжает работать.") from error
    finally:
        _train_lock.release()


@app.post("/api/admin/retrain", dependencies=[Depends(require_admin)])
async def retrain():
    return await asyncio.to_thread(_run_training)


def _grant_metrics() -> dict:
    try:
        return grant_service.metrics()
    except (OSError,RuntimeError,ValueError,KeyError):
        return {}


@app.get("/api/grant/groups")
async def grant_groups(university_id: str | None = None,city_id: str | None = None):
    try:
        if university_id and university_id!="aiu":
            university = catalog_service.university(university_id)
            if city_id and university.get("cityId")!=city_id:
                raise ValueError("Университет не относится к выбранному городу")
            return {"groups":catalog_service.grant_groups(university_id),"university_id":university_id,"city_id":university.get("cityId"),"max_score":grant_service.max_score,"min_score":grant_service.config["score_min"],"metrics":{},"data_source":"data/catalog.json"}
        if city_id and not university_id:
            catalog_service.city(city_id)
            return {"groups":[],"universities":catalog_service.city_universities(city_id),"university_id":None,"city_id":city_id,"max_score":grant_service.max_score,"min_score":grant_service.config["score_min"],"message":"Выберите университет"}
        if city_id and city_id!="astana":
            raise ValueError("Выбранный университет не относится к выбранному городу")
    except ValueError as error:
        raise HTTPException(422,str(error)) from error
    return {"groups":await asyncio.to_thread(grant_service.groups),"max_score":grant_service.max_score,"min_score":grant_service.config["score_min"],"config":grant_service.config,"metrics":_grant_metrics(),"university_id":"aiu","city_id":"astana"}


@app.get("/api/grant/metrics")
async def grant_metrics():
    return {"metrics":_grant_metrics()}


@app.post("/api/grant/predict")
async def grant_predict(payload: GrantPredictRequest, request: Request):
    _limit(request,"grant_predict",60)
    try:
        if payload.university_id and payload.university_id!="aiu":
            university = catalog_service.university(payload.university_id)
            if payload.city_id and university.get("cityId")!=payload.city_id:
                raise ValueError("Университет не относится к выбранному городу")
            return await asyncio.to_thread(catalog_service.predict_grant,payload.university_id,payload.score,payload.major,payload.quota,DialogManager._lang(payload.lang))
        if payload.city_id and not payload.university_id:
            catalog_service.city(payload.city_id)
            return {"probability":None,"data_available":False,"university_id":None,"city_id":payload.city_id,"message":"Выберите университет для прогноза" if payload.lang=="ru" else "Болжам үшін университетті таңдаңыз","universities":catalog_service.city_universities(payload.city_id),"sources":[]}
        if payload.city_id and payload.city_id!="astana":
            raise ValueError("Выбранный университет не относится к выбранному городу")
        result = await asyncio.to_thread(grant_service.predict,payload.score,payload.major,payload.quota,DialogManager._lang(payload.lang))
        alternatives=catalog_service.recommendations("aiu",payload.score,result.get("bb_group"),result.get("last_year"),payload.quota,result.get("probability",0))
        return {**result,"university_id":"aiu","city_id":"astana","data_available":True,"cross_university_alternatives":alternatives}
    except ValueError as error:
        use_catalog = (payload.university_id is not None and payload.university_id!="aiu") or (payload.city_id is not None and payload.university_id is None)
        suggestions = [] if use_catalog else grant_service.suggest_majors(payload.major,limit=5)
        raise HTTPException(422,{"message":str(error),"suggestions":suggestions}) from error
    except (FileNotFoundError,RuntimeError) as error:
        raise HTTPException(503,"Модель прогноза недоступна. Выполните python train_grant.py.") from error


@app.post("/api/outcomes",status_code=201)
async def collect_outcome(payload: OutcomeRequest,request: Request):
    _limit(request,"outcomes",5,300)
    if payload.university_id!="aiu":
        raise HTTPException(422,"Сбор исходов для обучения сейчас поддерживает только AIU")
    group = grant_service.resolve_major(payload.bb_group)
    if not group or group["bb_group"] != payload.bb_group.upper():
        raise HTTPException(422,"Выберите группу из списка")
    available = next((item for item in grant_service.groups() if item["bb_group"]==group["bb_group"]),{})
    if payload.quota not in available.get("quotas",[]):
        raise HTTPException(422,"Для этой группы нет данных выбранной категории конкурса")
    row_id = await asyncio.to_thread(storage.collect_outcome,payload.model_dump())
    return {"ok":True,"id":row_id,"reviewed":False,"message":"Запись сохранена анонимно и будет проверена перед обучением модели."}


@app.get("/api/admin/outcomes",dependencies=[Depends(require_admin)])
async def admin_outcomes():
    rows = await asyncio.to_thread(storage.outcomes)
    return {"outcomes":rows[-500:],"metrics":_grant_metrics()}


@app.post("/api/admin/outcomes/{outcome_id}/review",dependencies=[Depends(require_admin)])
async def review_outcome(outcome_id: str,payload: OutcomeReviewRequest):
    if not _grant_train_lock.acquire(blocking=False):
        raise HTTPException(409,"Дождитесь завершения обучения прогноза")
    try:
        await asyncio.to_thread(storage.review_outcome,outcome_id,payload.reviewed)
    except KeyError as error:
        raise HTTPException(404,"Запись не найдена") from error
    finally:
        _grant_train_lock.release()
    return {"ok":True}


def _run_grant_training() -> dict:
    if not _grant_train_lock.acquire(blocking=False):
        raise HTTPException(409,"Модель прогноза уже обучается")
    try:
        process = subprocess.run([sys.executable,str(BASE_DIR/"train_grant.py")],cwd=BASE_DIR,capture_output=True,text=True,encoding="utf-8",errors="replace",timeout=600)
        if process.returncode:
            raise HTTPException(500,"Обучение прогноза завершилось с ошибкой. Проверьте данные через train_grant.py; прежняя модель остаётся доступной.")
        grant_service.reload()
        return {"ok":True,"metrics":_grant_metrics()}
    except subprocess.TimeoutExpired as error:
        raise HTTPException(504,"Обучение прогноза превысило 10 минут") from error
    finally:
        _grant_train_lock.release()


@app.post("/api/admin/retrain-grant",dependencies=[Depends(require_admin)])
async def retrain_grant():
    return await asyncio.to_thread(_run_grant_training)
