"""Одна новая генерация после grounding reject, без настоящих запросов Google."""
import asyncio
import json
from pathlib import Path

import httpx
import pytest

from app.gemini import GeminiService, GROUNDING_REPAIR_INSTRUCTION
from app.rag import RetrievedContext

ROOT=Path(__file__).resolve().parents[1]
FAKE_KEY='repair-test-key-not-real'
REJECTED='REJECTED_CANDIDATE_MARKER 999999.'
GOOD='Historical threshold 110.'
FACTS=RetrievedContext({'facts':[{'kind':'grant','text':'Historical threshold 110.'}]},[],{'110'},set(),True,False)
GENERAL=RetrievedContext({},[],set(),set(),False,False)


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv('GEMINI_ENABLED','true')
    monkeypatch.setenv('GEMINI_API_KEY',FAKE_KEY)
    monkeypatch.setenv('GEMINI_RETRY_BASE_MS','0')


def packet(text):
    return {'candidates':[{'content':{'parts':[{'text':text}]},'finishReason':'STOP'}]}


def run_sequence(sequence,*,retry_delays=(0,0),context=FACTS):
    captured=[]
    def handle(request):
        captured.append(request)
        item=sequence[len(captured)-1]
        if isinstance(item,Exception):raise item
        if isinstance(item,int):return httpx.Response(item,json={'error':{'message':'provider failure'}})
        return httpx.Response(200,json=packet(item))
    service=GeminiService(ROOT,httpx.MockTransport(handle),retry_delays=retry_delays)
    async def collect():return [event async for event in service.stream('Current question',context,[{'role':'user','content':'Previous question'},{'role':'assistant','content':'Previous answer'}],'en')]
    events=asyncio.run(collect())
    reply=next(event['reply']for event in events if event['event']=='complete')
    return events,reply,[json.loads(request.content)for request in captured]


def system(body):return '\n'.join(part['text']for part in body['systemInstruction']['parts'])


def test_rejected_then_grounded_answer_is_regenerated_without_rejected_history():
    events,reply,bodies=run_sequence([REJECTED,GOOD])
    assert reply.status=='ok'and reply.text==GOOD and reply.timings['attempts']==2
    assert GROUNDING_REPAIR_INSTRUCTION not in system(bodies[0])
    assert system(bodies[1]).endswith(GROUNDING_REPAIR_INSTRUCTION)
    assert bodies[0]['contents']==bodies[1]['contents']
    assert bodies[0]['generationConfig']==bodies[1]['generationConfig']=={'temperature':.7,'maxOutputTokens':1400}
    assert all(REJECTED not in json.dumps(body)for body in bodies)
    assert REJECTED not in repr(events)
    assert [event['data']['text']for event in events if event['event']=='delta']==[GOOD]
    assert [event['data']for event in events if event.get('data',{}).get('phase')=='retrying']==[{'phase':'retrying','reason':'grounding_rejected','attempt':2,'retry_after_ms':0}]


def test_two_rejected_candidates_stop_after_one_repair_even_with_remaining_attempt():
    events,reply,bodies=run_sequence([REJECTED,REJECTED,'must not be called'])
    assert len(bodies)==2 and reply.status=='grounding_rejected'
    assert reply.guard_reason=='unsupported_numbers'and reply.text is None
    assert reply.timings['attempts']==2
    assert not any(event['event']in {'delta','reset'}for event in events)
    assert len([event for event in events if event.get('data',{}).get('reason')=='grounding_rejected'])==1


@pytest.mark.parametrize('first',[429,503,httpx.ConnectError('transient'),httpx.ReadTimeout('transient')])
def test_network_then_rejected_then_good_uses_at_most_three_total_attempts(first):
    events,reply,bodies=run_sequence([first,REJECTED,GOOD])
    assert len(bodies)==3 and reply.status=='ok'and reply.timings['attempts']==3
    assert GROUNDING_REPAIR_INSTRUCTION not in system(bodies[1])
    assert system(bodies[2]).endswith(GROUNDING_REPAIR_INSTRUCTION)
    assert [event['data']['attempt']for event in events if event.get('data',{}).get('phase')=='retrying']==[2,3]


@pytest.mark.parametrize('last',[GOOD,REJECTED])
def test_repair_instruction_survives_network_retry_without_second_repair(last):
    events,reply,bodies=run_sequence([REJECTED,503,last])
    assert len(bodies)==3 and reply.timings['attempts']==3
    assert reply.status==('ok'if last==GOOD else'grounding_rejected')
    assert all(system(body).count(GROUNDING_REPAIR_INSTRUCTION)==1 for body in bodies[1:])
    assert len([event for event in events if event.get('data',{}).get('reason')=='grounding_rejected'])==1
    assert REJECTED not in repr(events)


def test_network_retries_can_exhaust_the_budget_before_grounding_check():
    events,reply,bodies=run_sequence([429,503,REJECTED])
    assert len(bodies)==3 and reply.status=='grounding_rejected'
    assert not any(event.get('data',{}).get('reason')=='grounding_rejected'for event in events)
    assert all(GROUNDING_REPAIR_INSTRUCTION not in system(body)for body in bodies)


@pytest.mark.parametrize('delays,expected',[((),1),((0,),2)])
def test_injected_attempt_budget_limits_repairs(delays,expected):
    events,reply,bodies=run_sequence([REJECTED,REJECTED],retry_delays=delays)
    assert len(bodies)==expected and reply.timings['attempts']==expected
    assert reply.status=='grounding_rejected'


@pytest.mark.parametrize('case',['secret','length','blocked','invalid_json','empty'])
def test_security_length_blocks_and_invalid_payloads_never_request_repair(case):
    calls=[]
    def handle(request):
        calls.append(request)
        if case=='invalid_json':return httpx.Response(200,text='{')
        body={'promptFeedback':{'blockReason':'SAFETY'}}if case=='blocked'else packet(FAKE_KEY if case=='secret'else 'x'*16001 if case=='length'else '')
        return httpx.Response(200,json=body)
    service=GeminiService(ROOT,httpx.MockTransport(handle),retry_delays=(0,0))
    async def collect():return [event async for event in service.stream('Question',FACTS,[])]
    events=asyncio.run(collect())
    assert len(calls)==1
    assert next(event['reply']for event in events if event['event']=='complete').status==('blocked'if case=='blocked'else'invalid_response')
    assert not any(event['event']=='delta'or event.get('data',{}).get('phase')=='retrying'for event in events)
    assert FAKE_KEY not in repr(events)


class PartialFailure(httpx.AsyncByteStream):
    async def __aiter__(self):
        yield ('data: '+json.dumps(packet('Partial answer'))+'\n\n').encode()
        raise httpx.ReadError('transient')


def test_partial_general_stream_reset_does_not_trigger_grounding_repair():
    calls=[]
    def handle(request):
        calls.append(request)
        return httpx.Response(200,headers={'content-type':'text/event-stream'},stream=PartialFailure())if len(calls)==1 else httpx.Response(200,json=packet('New answer'))
    async def collect():return [event async for event in GeminiService(ROOT,httpx.MockTransport(handle),retry_delays=(0,0)).stream('Question',GENERAL,[])]
    events=asyncio.run(collect())
    assert len(calls)==2 and any(event['event']=='reset'for event in events)
    assert all(GROUNDING_REPAIR_INSTRUCTION not in system(json.loads(request.content))for request in calls)
    assert not any(event.get('data',{}).get('reason')=='grounding_rejected'for event in events)


def test_cancellation_during_repair_closes_upstream_without_third_attempt():
    async def run():
        calls=[];entered=asyncio.Event()
        class Stalled(httpx.AsyncByteStream):
            closed=False
            async def __aiter__(self):
                entered.set();await asyncio.Event().wait();yield b''
            async def aclose(self):self.closed=True
        stream=Stalled()
        def handle(request):
            calls.append(request)
            return httpx.Response(200,json=packet(REJECTED))if len(calls)==1 else httpx.Response(200,headers={'content-type':'text/event-stream'},stream=stream)
        async def collect():return [event async for event in GeminiService(ROOT,httpx.MockTransport(handle),retry_delays=(0,0)).stream('Question',FACTS,[])]
        task=asyncio.create_task(collect());await entered.wait();task.cancel()
        with pytest.raises(asyncio.CancelledError):await task
        assert len(calls)==2 and stream.closed
    asyncio.run(run())
