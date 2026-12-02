"""Потоковая надёжность: только локальные transport-заглушки, без настоящего ключа."""
import asyncio
import importlib
import json
import logging
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.gemini import ConversationMemory, GeminiService
from app.rag import RagService, RetrievedContext, chat_language
from app.storage import CSVStorage

ROOT=Path(__file__).resolve().parents[1]
FAKE="stream-test-private-not-a-real-key"
GENERAL=RetrievedContext({},[],set(),set(),False,False)

@pytest.fixture(autouse=True)
def configure(monkeypatch):
    monkeypatch.setenv("GEMINI_ENABLED","true")
    monkeypatch.setenv("GEMINI_API_KEY",FAKE)
    monkeypatch.setenv("GEMINI_RETRY_BASE_MS","0")

def packet(text="",**extra):
    return {"candidates":[{"content":{"parts":[{"text":text}]},**extra}]}

class Chunks(httpx.AsyncByteStream):
    def __init__(self,items,delay=0,error=None):
        self.items=items;self.delay=delay;self.error=error;self.closed=False;self.entered=asyncio.Event()
    async def __aiter__(self):
        self.entered.set()
        for item in self.items:
            if self.delay:await asyncio.sleep(self.delay)
            yield ("data: "+json.dumps(item,ensure_ascii=False)+"\n\n").encode()
        if self.error:raise self.error
    async def aclose(self):self.closed=True

def sse_response(stream):return httpx.Response(200,headers={"content-type":"text/event-stream"},stream=stream)

async def collect(service,context=GENERAL,message="Hello"):
    return [event async for event in service.stream(message,context,[],"en",request_id="test-request")]

def terminal(events):return next(event["reply"]for event in events if event["event"]=="complete")

def test_general_uses_true_upstream_sse_and_emits_before_completion():
    async def run():
        captured=[];gate=asyncio.Event()
        class Gated(Chunks):
            async def __aiter__(self):
                yield ("data: "+json.dumps(packet("Hello "))+"\n\n").encode()
                await gate.wait()
                yield ("data: "+json.dumps(packet("world",finishReason="STOP"))+"\n\n").encode()
        stream=Gated([])
        def handle(request):captured.append(request);return sse_response(stream)
        service=GeminiService(ROOT,httpx.MockTransport(handle))
        events=service.stream("Hello",GENERAL,[],"en")
        assert (await anext(events))["data"]["phase"]=="connecting"
        first=await anext(events)
        assert first=={"event":"delta","data":{"text":"Hello "}}
        assert not gate.is_set()
        gate.set();rest=[event async for event in events]
        assert terminal(rest).text=="Hello world" and stream.closed
        assert ":streamGenerateContent"in str(captured[0].url)and captured[0].url.params["alt"]=="sse"
        body=json.loads(captured[0].content)
        assert body["generationConfig"]["temperature"]==.7
        assert "RETRIEVED DATA"not in body["systemInstruction"]["parts"][0]["text"]
        assert FAKE not in str(captured[0].url)
    asyncio.run(run())

@pytest.mark.parametrize("answer,valid",[("Исторический балл 110.",True),("Стоимость 999999 KZT.",False)])
def test_university_facts_are_buffered_until_verified(answer,valid):
    context=RetrievedContext({"facts":["110"]},[],{"110"},set(),True,False)
    stream=Chunks([packet(answer),packet("",finishReason="STOP")])
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(lambda _:sse_response(stream))),context))
    assert terminal(events).status==("ok"if valid else"grounding_rejected")
    kinds=[e["event"]for e in events]
    if valid:assert kinds.index("delta")>next(i for i,e in enumerate(events)if e.get("data",{}).get("phase")=="verifying")
    else:assert "delta"not in kinds

def test_429_then_503_retry_and_succeed_at_most_three_attempts():
    calls=[]
    def handle(request):
        calls.append(request)
        return httpx.Response([429,503,200][len(calls)-1],json=packet("Recovered"))
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(handle))))
    assert len(calls)==3 and terminal(events).status=="ok"
    assert terminal(events).timings["attempts"]==3
    assert [e["data"]["attempt"]for e in events if e.get("data",{}).get("phase")=="retrying"]==[2,3]

@pytest.mark.parametrize("failure",["network","timeout"])
def test_transient_failures_are_bounded_and_sanitized(failure):
    calls=[]
    def handle(request):
        calls.append(request)
        raise httpx.ConnectError(FAKE)if failure=="network"else httpx.ReadTimeout(FAKE)
    reply=terminal(asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(handle)))))
    assert len(calls)==3 and reply.timings["attempts"]==3
    assert reply.status==("unavailable"if failure=="network"else"timeout")and reply.retryable
    assert FAKE not in repr(reply)

def test_per_attempt_deadline_retries_stalled_streams():
    async def run():
        calls=[]
        class Stalled(Chunks):
            async def __aiter__(self):
                self.entered.set();await asyncio.Event().wait();yield b""
        def handle(request):
            calls.append(request)
            return sse_response(Stalled([]))if len(calls)<3 else httpx.Response(200,json=packet("Recovered"))
        reply=terminal(await collect(GeminiService(ROOT,httpx.MockTransport(handle),attempt_timeout=.02)))
        assert reply.status=="ok"and reply.timings["attempts"]==3
    asyncio.run(run())

def test_retry_after_partial_output_resets_before_new_answer():
    calls=[]
    def handle(request):
        calls.append(request)
        return sse_response(Chunks([packet("Old partial")],error=httpx.ReadError(FAKE)))if len(calls)==1 else httpx.Response(200,json=packet("New answer"))
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(handle))))
    reset=next(i for i,e in enumerate(events)if e["event"]=="reset")
    assert any(e["event"]=="delta"and e["data"]["text"]=="Old partial"for e in events[:reset])
    assert events[reset]["data"]["attempt"]==2
    assert terminal(events).text=="New answer"

def test_cancellation_closes_the_upstream_without_retry():
    async def run():
        class Stalled(Chunks):
            async def __aiter__(self):
                self.entered.set();await asyncio.Event().wait();yield b""
        stream=Stalled([]);calls=[]
        def handle(request):calls.append(request);return sse_response(stream)
        task=asyncio.create_task(collect(GeminiService(ROOT,httpx.MockTransport(handle))))
        await stream.entered.wait();task.cancel()
        with pytest.raises(asyncio.CancelledError):await task
        assert stream.closed and len(calls)==1
    asyncio.run(run())

@pytest.mark.parametrize("payload",[
    {"promptFeedback":{"blockReason":"SAFETY"}},packet("do not display",finishReason="SAFETY"),
])
def test_provider_blocks_have_no_visible_text_and_no_retries(payload):
    calls=[]
    def handle(request):calls.append(request);return sse_response(Chunks([payload]))
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(handle))))
    assert terminal(events).status=="blocked"and len(calls)==1
    assert not any(e["event"]=="delta"for e in events)

def test_thought_parts_and_split_secret_echo_are_never_displayed():
    payload={"candidates":[{"content":{"parts":[{"thought":True,"text":"private thought"},{"text":"Safe"}]}}]}
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(lambda _:sse_response(Chunks([payload]))))))
    assert terminal(events).text=="Safe"and "private thought"not in repr(events)
    events=asyncio.run(collect(GeminiService(ROOT,httpx.MockTransport(lambda _:sse_response(Chunks([packet(FAKE[:12]),packet(FAKE[12:])]))))))
    assert terminal(events).status=="invalid_response"
    assert not any(e["event"]=="delta"for e in events)

@pytest.mark.parametrize("message,language",[
    ("как готовиться к ҰБТ","ru"),("Подскажи план подготовки к ҰБТ по математике","ru"),
    ("ҰБТ-ға қалай дайындалуға болады?","kk"),("Сәлем! Маған математикадан көмектесіңіз","kk"),
    ("Explain recursion with an example","en"),
])
def test_dominant_language_and_general_exam_questions_have_no_rag(message,language):
    assert chat_language(message,"auto","ru")[0]==language
    assert not RagService.is_site_question(message,{"missing_slot":"score"},[])

def test_memory_has_ten_messages_and_eight_thousand_character_budget():
    memory=ConversationMemory()
    for i in range(20):memory.append_turn("s",str(i)+"u"*2500,str(i)+"a"*2500,"ru")
    history=memory.get("s")
    assert len(history)<=10 and sum(len(r["content"])for r in history)<=8000
    assert all(len(r["content"])<=2000 for r in history)
    assert history[-1]["content"].startswith("19")

@pytest.mark.parametrize("message",["Кто ректор ЕНУ и сколько студентов?","Стоимость программ КазНУ","AIU грант психология 89 баллов"])
def test_real_retrieved_context_has_an_eight_thousand_character_budget(message):
    from app.catalog import CatalogService
    catalog=CatalogService(ROOT)
    selected="enu"if "ЕНУ"in message else"kaznu"if "КазНУ"in message else"aiu"
    context=RagService(ROOT).retrieve(message,selected,"astana"if selected!="kaznu"else"almaty",{"university_id":selected},"ru",catalog)
    assert len(json.dumps(context.context,ensure_ascii=False,separators=(",",":")))<=8000

def test_health_probe_coalesces_concurrent_requests():
    async def run():
        calls=[]
        async def handle(request):
            calls.append(request);await asyncio.sleep(.02)
            return httpx.Response(200,json=packet("OK"))
        service=GeminiService(ROOT,httpx.MockTransport(handle))
        results=await asyncio.gather(*(service.health()for _ in range(8)))
        assert len(calls)==1 and all(r["provider_available"]for r in results)
        assert sum(not r["probe_cached"]for r in results)==1
    asyncio.run(run())

@pytest.fixture
def api(tmp_path,monkeypatch):
    main=importlib.import_module("app.main")
    monkeypatch.setattr(main,"storage",CSVStorage(tmp_path))
    monkeypatch.setattr(main,"conversation_memory",ConversationMemory())
    main._request_times.clear()
    return main

def parse_events(text):
    result=[]
    for part in text.split("\n\n"):
        if not part.startswith("event:"):continue
        event,data=part.split("\ndata: ",1)
        result.append((event[7:],json.loads(data)))
    return result

@pytest.mark.parametrize("message,language",[
    ("Привет","ru"),("как готовиться к ҰБТ","ru"),("ҰБТ-ға қалай дайындалуға болады?","kk"),
    ("Explain recursion with an example","en"),("Оцени мои шансы на грант","ru"),
])
def test_api_always_calls_gemini_including_greeting_and_missing_slots(api,monkeypatch,message,language):
    captured=[]
    def handle(request):captured.append(request);return sse_response(Chunks([packet("Ответ AI без справочного шаблона.")]))
    monkeypatch.setattr(api,"gemini_service",GeminiService(ROOT,httpx.MockTransport(handle)))
    with TestClient(api.app)as client:
        response=client.post("/api/chat",json={"session_id":"five","message":message,"lang":"auto","stream":True})
    events=parse_events(response.text)
    assert response.headers["content-type"].startswith("text/event-stream")
    assert events[0][0]=="meta"and events[0][1]["lang"]==language
    assert captured and events[-1][0]=="result"
    result=events[-1][1]
    assert result["answer"]=="Ответ AI без справочного шаблона."and result["provider_status"]=="ok"
    assert result["request_id"]==events[0][1]["request_id"]
    assert result["timings"]["attempts"]==1
    if message!="Оцени мои шансы на грант":
        assert "RETRIEVED DATA"not in json.loads(captured[0].content)["systemInstruction"]["parts"][0]["text"]

def test_api_stream_failure_is_one_error_without_automatic_faq_result(api,monkeypatch):
    monkeypatch.setattr(api,"gemini_service",GeminiService(ROOT,httpx.MockTransport(lambda _:httpx.Response(401,json={"error":{"message":FAKE}}))))
    with TestClient(api.app)as client:
        response=client.post("/api/chat",headers={"accept":"text/event-stream"},json={"session_id":"fail","message":"Привет"})
    events=parse_events(response.text)
    assert events[-1][0]=="error"and not any(event=="result"for event,_ in events)
    assert events[-1][1]["provider_notice"]and events[-1][1]["request_id"]
    assert FAKE not in response.text

def test_api_heartbeats_are_sent_while_waiting(api,monkeypatch):
    monkeypatch.setattr(api,"SSE_HEARTBEAT_SECONDS",.01)
    monkeypatch.setattr(api,"gemini_service",GeminiService(ROOT,httpx.MockTransport(lambda _:sse_response(Chunks([packet("Hello")],delay=.05)))))
    with TestClient(api.app)as client:
        response=client.post("/api/chat",json={"session_id":"heartbeat","message":"Hello","stream":True})
    assert ": heartbeat\n\n"in response.text
    assert parse_events(response.text)[-1][0]=="result"

def test_health_is_active_cached_and_fast_metadata_does_not_call_google(api,monkeypatch):
    calls=[]
    def handle(request):calls.append(request);return httpx.Response(503,json={"error":{"message":FAKE}})
    service=GeminiService(ROOT,httpx.MockTransport(handle));monkeypatch.setattr(api,"gemini_service",service)
    with TestClient(api.app)as client:
        fast=client.get("/api/health?probe=0").json()
        assert fast["configured"]and fast["provider_available"]is None and not calls
        first=client.get("/api/health").json();second=client.get("/api/health").json()
    assert len(calls)==1 and calls[0].method=="POST"and ":generateContent"in str(calls[0].url)
    assert first["provider_available"]is False and first["status"]=="degraded"
    assert second["probe_cached"]and FAKE not in json.dumps(second)

def test_health_missing_key_is_honest(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    status=asyncio.run(GeminiService(ROOT).health())
    assert not status["configured"]and not status["provider_available"]and status["provider_status"]=="not_configured"

def test_structured_logs_do_not_contain_message_context_or_key(caplog):
    caplog.set_level(logging.INFO,logger="qoldau.gemini")
    service=GeminiService(ROOT,httpx.MockTransport(lambda _:httpx.Response(200,json=packet("Hello"))))
    asyncio.run(collect(service,message="PRIVATE_QUESTION_MARKER"))
    assert "test-request"in caplog.text
    assert FAKE not in caplog.text and "PRIVATE_QUESTION_MARKER"not in caplog.text
