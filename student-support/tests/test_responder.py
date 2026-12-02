"""Разнообразие, сохранение фактов, язык и однослотовый сценарий прогноза."""
import csv
import json
from pathlib import Path

import pytest

from app.dialog import DialogManager
from app.grant_model import GrantService
from app.knowledge import KnowledgeBase
from app.ml import ModelService
from app.responder import FALLBACKS, Responder, detect_language, facts_preserved

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def dialog():
    return DialogManager(ModelService(ROOT),knowledge=KnowledgeBase(ROOT),grant_service=GrantService(ROOT))


def test_every_faq_pair_has_distinct_fact_preserving_variants():
    with (ROOT/'data/faq.csv').open(encoding='utf-8-sig',newline='') as handle:
        rows=list(csv.DictReader(handle))
    seen=set()
    for row in rows:
        key=row['intent'],row['language']
        if key in seen:
            continue
        seen.add(key)
        variants=json.loads(row['answer_variants'])
        assert len(set(variants)) >= (5 if row['intent']=='out_of_scope' else 4),key
        assert all(facts_preserved(row['answer'],candidate) for candidate in variants),key
    assert all(len(set(values))>=5 for values in FALLBACKS.values())


def test_untrusted_variant_cannot_add_price_or_drop_source():
    base='Психология: 1 300 000 ₸. AIU https://aiu.kz'
    assert not facts_preserved(base,base.replace('1 300 000','1 500 000'))
    assert not facts_preserved(base,base.replace('https://aiu.kz',''))
    record={'answer':base,'answer_variants':json.dumps([base+' 99']*4)}
    assert '99' not in Responder().render(base,'tuition_fees','ru',{},record=record)['answer']


@pytest.mark.parametrize('question',["Стоимость обучения на психологии", "Где главный адрес AIU?", "Расскажите анекдот"])
def test_five_repeats_no_adjacent_identical_and_sources_preserved(dialog,question):
    replies=[dialog.respond('repeat',question,'ru') for _ in range(5)]
    assert all(a['answer']!=b['answer'] for a,b in zip(replies,replies[1:]))
    assert all(item['sources'] or (ROOT/item['template_source']).exists() for item in replies)
    if 'Стоимость' in question:
        assert all('1 300 000' in item['answer'] for item in replies)
        assert all(item['fact_cards'][0]['kind']=='tuition' for item in replies)


@pytest.mark.parametrize('text,requested,previous,expected',[
    ('оқу ақысы құқықта қанша','auto','ru','kk'),
    ('У меня 102 балла ҰБТ, каковы шансы?','auto','kk','ru'),
    ('мен 95 жинадым','auto','ru','kk'),
    ('95','auto','kk','kk'),
    ('Какие документы нужны?','kk','ru','kk'),
    ('Ответьте на казахском','ru','ru','kk'),
    ('Орысша жауап беріңіз','kk','kk','ru'),
])
def test_language_detection_and_explicit_switch(text,requested,previous,expected):
    assert detect_language(text,requested,previous)==expected


def test_prediction_collects_one_missing_slot_at_a_time(dialog):
    first=dialog.respond('slots','Сделайте прогноз гранта','ru')
    assert first['missing_slot']=='score'
    second=dialog.respond('slots','102','auto')
    assert second['missing_slot']=='bb_group' and second['slots']['score']==102
    third=dialog.respond('slots','Психология','auto')
    assert third['missing_slot']=='quota' and third['slots']['bb_group']=='B041'
    final=dialog.respond('slots','Общий конкурс','auto')
    assert final['grant_prediction']['bb_group']=='B041'
    assert final['grant_prediction']['score']==102
    assert 'не гарантия' in final['answer']
    assert '/grant-predictor' in final['answer']
    assert final['sources'] and len(final['recent_intents'])==3


def test_kazakh_slots_keep_polite_language_and_no_missing_quota_substitution(dialog):
    first=dialog.respond('kk','мен 95 жинадым, грантқа түсе аламын ба?','auto')
    assert first['lang']=='kk' and first['missing_slot']=='bb_group'
    second=dialog.respond('kk','Психология','auto')
    assert second['lang']=='kk' and second['missing_slot']=='quota'
    rural=dialog.respond('kk','Ауыл квотасы','auto')
    assert rural['lang']=='kk' and rural['missing_slot']=='quota'
    assert 'дерек жоқ' in rural['answer']
    assert 'grant_prediction' not in rural


@pytest.mark.parametrize('score',[0,140])
def test_prediction_score_boundaries_and_context(dialog,score):
    result=dialog.respond('bound',f'У меня {score} баллов, прогноз гранта психология общий конкурс','ru')
    assert result['grant_prediction']['score']==score
    assert 0<=result['grant_prediction']['probability']<=1
    updated=dialog.respond('bound','141','ru')
    assert updated['missing_slot']=='score' and 'score' not in updated['slots']


def test_new_campus_question_cancels_slot_question_and_keeps_recent_context(dialog):
    dialog.respond('switch','Хочу прогноз гранта','ru')
    response=dialog.respond('switch','Какие клубы есть в AIU?','ru')
    assert response['intent']=='student_clubs'
    assert 'missing_slot' not in response
    assert len(response['recent_intents'])<=3


def test_department_followup_does_not_invent_language_availability(dialog):
    dialog.respond('dept','Стоимость обучения на психологии','ru')
    response=dialog.respond('dept','а на казахском отделении?','auto')
    assert response['lang']=='ru'
    assert '[НЕТ ДАННЫХ:' in response['answer']
    assert 'Психология' in response['answer']
    assert response['contact_offered'] and response['sources']


@pytest.mark.parametrize('question',[
    'Каков шанс дождя завтра?',
    'Ертең жаңбыр жауу ықтималдығы қанша?',
])
def test_weather_cannot_reuse_program_or_pending_prediction(dialog,question):
    dialog.respond('weather','Стоимость обучения на психологии','ru')
    pending=dialog.respond('weather','Хочу прогноз гранта','ru')
    assert pending['missing_slot']=='score'
    response=dialog.respond('weather',question,'auto')
    assert response['intent']=='out_of_scope' and response['fallback']
    assert 'missing_slot' not in response and 'grant_prediction' not in response
    assert not dialog.sessions['weather'].grant_pending
    assert '1 300 000' not in response['answer']
