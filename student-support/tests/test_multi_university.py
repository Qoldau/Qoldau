"""Изоляция вузов, сопоставимость сравнений и источник числовых сценариев."""
from __future__ import annotations

import copy
import importlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.catalog import CatalogService
from app.schemas import ChatRequest,GrantPredictRequest
from app.storage import CSVStorage

ROOT=Path(__file__).resolve().parents[1]


def fixture_catalog() -> dict:
    """Значения ниже — явно тестовые, не сведения реальных университетов."""
    def institution(uid,short,city_id,amount,price_year,threshold,threshold_year=2025):
        url=f'https://{uid}.example.test'
        return {'id':uid,'cityId':city_id,'shortName':short,'name':{'ru':short+' тестовый университет','kk':short+' сынақ университеті','en':short+' test university'},'aliases':[short,uid],
                'website':url,'description':{'ru':'Тестовая запись '+short,'kk':short+' сынақ жазбасы'},'address':{'ru':short+'-ADDRESS','kk':short+'-МЕКЕНЖАЙ'},
                'contacts':{'phones':[short+'-CONTACT'],'emails':[uid+'@example.test'],'sourceUrl':url+'/contacts'},
                'faculties':[{'name':{'ru':'Факультет IT '+short,'kk':'IT факультеті '+short},'sourceUrl':url+'/faculties'}],
                'programs':[{'code':'6B06101','bbGroup':'B057','name':{'ru':'Информационные технологии','kk':'Ақпараттық технологиялар'},
                    'tuition':{'amount':amount,'currency':'KZT','period':'year','year':price_year,'sourceUrl':url+'/tuition','verified':False},
                    'grant':{'score':threshold,'year':threshold_year,'quota':'general','sourceUrl':url+'/grant','verified':False}}],
                'dormitories':[],'clubs':[],'buildings':[],'faq':[],'sources':[{'url':url,'title':short,'checkedAt':'2026-12-01'}],
                'verification':{'checkedAt':'2026-12-01','notes':{'ru':'Тест','kk':'Сынақ'},'todo':[]},'brand':{'accent':None},'locationNote':{'ru':'','kk':''}}
    aiu=institution('aiu','AIU','astana',1200000,2025,81)
    enu=institution('enu','ЕНУ','astana',1000000,2025,90)
    kaznu=institution('kaznu','КазНУ','almaty',900000,2024,70)
    nu=institution('nu','NU','astana',None,None,None,None)
    nu['aliases']+=['НУ','Nazarbayev']
    sdu=institution('sdu','SDU','almaty',None,None,None,None)
    sdu['address']={'ru':'Каскелен — тестовый адрес','kk':'Қаскелең — сынақ мекенжайы'}
    sdu['locationNote']={'ru':'Группировка по региону Алматы; фактический кампус в Каскелене.','kk':'Алматы өңірі бойынша топтастырылған; нақты кампус Қаскелеңде.'}
    enu['dormitories']=[{'name':{'ru':'Тестовое общежитие ЕНУ','kk':'ЕНУ сынақ жатақханасы'},'address':{'ru':'ENU-DORM-ADDRESS','kk':'ENU-ЖАТАҚХАНА'},'price':{'amount':None,'currency':'KZT','period':'month','year':None,'sourceUrl':enu['website']+'/dorm','verified':False},'sourceUrl':enu['website']+'/dorm'}]
    return {'version':1,'updatedAt':'2026-12-01','cities':[{'id':'astana','name':{'ru':'Астана','kk':'Астана','en':'Astana'},'universityIds':['aiu','enu','nu']},{'id':'almaty','name':{'ru':'Алматы','kk':'Алматы','en':'Almaty'},'universityIds':['kaznu','sdu']}],'universities':[aiu,enu,kaznu,nu,sdu]}


class Classifier:
    def __init__(self):
        self.calls=[]

    def predict(self,text):
        self.calls.append(text)
        return [{'intent':'library','probability':.91},{'intent':'out_of_scope','probability':.04},{'intent':'contacts','probability':.01}]


@pytest.fixture
def service(tmp_path):
    (tmp_path/'data').mkdir()
    (tmp_path/'data/catalog.json').write_text(json.dumps(fixture_catalog(),ensure_ascii=False),encoding='utf-8')
    return CatalogService(tmp_path)


def test_optional_request_ids_keep_legacy_defaults():
    assert ChatRequest(session_id='s',message='Здравствуйте').university_id is None
    assert GrantPredictRequest(score=90,major='B057').university_id is None
    assert ChatRequest(session_id='s',message='Адрес',university_id=' ENU ').university_id=='enu'


def test_aiu_delegation_is_preserved(service):
    decision=service.dispatch('legacy','Где библиотека?',model=Classifier())
    assert decision.response is None and decision.university_id=='aiu'
    assert decision.city_id=='astana'


def test_explicit_university_overrides_old_selection_and_uses_classifier(service):
    model=Classifier()
    first=service.dispatch('switch','Какой адрес ЕНУ?',university_id='aiu',model=model)
    assert first.university_id=='enu' and first.city_id=='astana'
    assert 'ЕНУ-ADDRESS' in first.response['answer']
    assert 'AIU' not in first.response['answer'] and 'Аманат' not in first.response['answer']
    assert first.response['classifier_intent']=='library' and model.calls
    second=service.dispatch('switch','Телефон для связи',model=model)
    assert second.university_id=='enu' and 'ЕНУ-CONTACT' in second.response['answer']
    third=service.dispatch('switch','Адрес КазНУ',model=model)
    assert third.university_id=='kaznu' and third.city_id=='almaty'


@pytest.mark.parametrize('question',['Какие вузы в Астане?','Астанада қандай университеттер бар?'])
def test_city_aliases_include_locative_forms(service,question):
    result=service.dispatch('city',question,model=Classifier()).response
    assert result['intent']=='city_universities'
    assert set(result['catalog_universities'])=={'aiu','enu','nu'}


def test_city_switch_does_not_reuse_aiu(service):
    result=service.dispatch('city','Вузы в Алматы',model=Classifier())
    assert result.city_id=='almaty' and result.university_id=='kaznu'
    assert 'AIU' not in result.response['answer']
    assert 'Каскелене' in result.response['answer']


def test_lowercase_particle_nu_does_not_switch_university(service):
    service.dispatch('nu','Адрес ЕНУ',model=Classifier())
    result=service.dispatch('nu','ну, а сколько стоит?',model=Classifier())
    assert result.university_id=='enu'
    assert service.dispatch('nu','Адрес НУ',model=Classifier()).university_id=='nu'


def test_explicit_compare_can_cross_city_boundaries(service):
    result=service.dispatch('compare','Сравни ЕНУ и КазНУ',model=Classifier()).response
    assert result['intent']=='compare_universities'
    assert result['catalog_universities']==['enu','kaznu']
    assert {row['id'] for row in result['comparison']}=={'enu','kaznu'}


def test_cheaper_uses_same_program_year_currency_and_period_only(service):
    result=service.dispatch('cheap','Где дешевле IT в Астане?',model=Classifier()).response
    assert result['comparable'] and [row['university_id'] for row in result['comparison']]==['enu','aiu']
    assert all(row['year']==2025 and row['bb_group']=='B057' for row in result['comparison'])
    assert not any(row['university_id']=='nu' for row in result['comparison'])
    assert '1e+' not in result['answer'] and 'Тест' in result['answer']
    changed=service.export()
    next(row for row in changed['universities'] if row['id']=='enu')['programs'][0]['tuition']['year']=2026
    service.path.write_text(json.dumps(changed),encoding='utf-8')
    mismatch=service.dispatch('cheap2','Где дешевле IT в Астане?',model=Classifier()).response
    assert not mismatch['comparable'] and mismatch['comparison']==[]


def test_dormitory_search_preserves_unknown_price(service):
    result=service.dispatch('dorm','Где есть общежития в Астане?',model=Classifier()).response
    assert result['intent']=='dormitory_search'
    assert {row['university_id'] for row in result['dormitories']}=={'enu'}
    assert '[НЕТ ДАННЫХ: стоимость проживания]' in result['answer']
    assert '30000' not in result['answer']


def test_missing_non_aiu_data_is_sourced_without_aiu_facts(service):
    result=service.dispatch('unknown','Часы библиотеки ЕНУ',model=Classifier()).response
    assert '[НЕТ ДАННЫХ:' in result['answer'] and result['contact_offered']
    assert 'AIU' not in result['answer']
    assert all('enu.example.test' in row['url'] for row in result['sources'])
    assert service.predict_grant('nu',100,'B057')['probability'] is None


def test_non_aiu_slots_ask_once_then_use_only_selected_history(service):
    model=Classifier()
    first=service.dispatch('slots','Хочу прогноз гранта ЕНУ',model=model).response
    assert first['missing_slot']=='score'
    second=service.dispatch('slots','100',model=model).response
    assert second['missing_slot']=='major'
    third=service.dispatch('slots','IT',model=model).response
    assert third['missing_slot']=='quota'
    result=service.dispatch('slots','Общий конкурс',model=model).response
    prediction=result['grant_prediction']
    assert prediction['university_id']=='enu' and prediction['last_year_threshold']==90
    assert prediction['score']==100 and prediction['bb_group']=='B057'
    assert prediction['forecast_year'] is None and prediction['scenario_assumptions']['sigma']==12


def test_unknown_quota_never_uses_aiu_general_or_rural_score(service):
    result=service.predict_grant('enu',100,'B057','rural')
    assert result['probability'] is None and not result['data_available']
    assert result['last_year_threshold'] is None
    assert all('enu.example.test' in row['url'] for row in result['sources'])


def test_recommendations_require_same_group_year_and_quota(service):
    result=service.predict_grant('enu',85,'B057')
    assert result['data_available'] and result['probability_kind']=='historical_threshold_scenario'
    assert result['cross_university_alternatives']
    assert all(row['bb_group']=='B057' and row['year']==2025 and row['quota']=='general' for row in result['cross_university_alternatives'])
    assert all('sourceUrl' in row and 'margin' in row for row in result['cross_university_alternatives'])
    changed=service.export()
    next(row for row in changed['universities'] if row['id']=='kaznu')['programs'][0]['grant']['year']=2024
    service.path.write_text(json.dumps(changed),encoding='utf-8')
    assert 'kaznu' not in {row['university_id'] for row in service.predict_grant('enu',85,'B057')['cross_university_alternatives']}


def test_bm_medical_group_is_not_relabelled(service):
    changed=service.export()
    for row in changed['universities']:
        row['programs'][0]['bbGroup']='BM086'
    service.path.write_text(json.dumps(changed),encoding='utf-8')
    result=service.predict_grant('enu',105,'BM086')
    assert result['bb_group']=='BM086'
    assert all(row['bb_group']=='BM086' for row in result['cross_university_alternatives'])


def test_probability_monotone_and_interval_uses_truncated_distribution(service):
    results=[service.predict_grant('enu',score,'B057') for score in (0,90,140)]
    assert [row['probability'] for row in results]==sorted(row['probability'] for row in results)
    assert results[0]['probability']==0 and results[-1]['probability']==1
    assert results[1]['interval'][0]<90<results[1]['interval'][1]
    assert 'не гарантия' in results[1]['warnings'][0]


@pytest.fixture
def api(service,tmp_path,monkeypatch):
    main=importlib.import_module('app.main')
    monkeypatch.setattr(main,'catalog_service',service)
    monkeypatch.setattr(main,'storage',CSVStorage(tmp_path))
    monkeypatch.setattr(main,'model',Classifier())
    main._request_times.clear()
    with TestClient(main.app) as client:
        yield client,main


@pytest.mark.parametrize('path',['/universities','/university?id=enu','/city?id=almaty','/compare'])
def test_catalog_shell_routes(api,path):
    client,_=api
    assert client.get(path).status_code==200


def test_catalog_read_routes_and_invalid_selection(api):
    client,_=api
    assert len(client.get('/api/catalog').json()['universities'])==5
    assert client.get('/api/universities/enu').json()['id']=='enu'
    assert client.get('/api/universities/unknown').status_code==404
    result=client.post('/api/chat',json={'session_id':'api','message':'Адрес ЕНУ','university_id':'aiu'})
    assert result.status_code==200 and result.json()['university_id']=='enu'
    assert client.post('/api/chat',json={'session_id':'api','message':'Адрес','university_id':'unknown'}).status_code==422


def test_non_aiu_api_does_not_call_aiu_grant_service(api,monkeypatch):
    client,main=api
    def forbidden(*args,**kwargs):
        raise AssertionError('AIU model must not be consulted')
    monkeypatch.setattr(main.grant_service,'predict',forbidden)
    monkeypatch.setattr(main.grant_service,'suggest_majors',forbidden)
    result=client.post('/api/grant/predict',json={'score':100,'major':'B057','university_id':'enu','city_id':'astana'})
    assert result.status_code==200 and result.json()['last_year_threshold']==90
    missing=client.post('/api/grant/predict',json={'score':100,'major':'B057','university_id':'nu'})
    assert missing.status_code==200 and missing.json()['probability'] is None
    assert client.post('/api/grant/predict',json={'score':100,'major':'B057','university_id':'unknown'}).status_code==422
    city_only=client.post('/api/grant/predict',json={'score':100,'major':'B057','city_id':'almaty'}).json()
    assert city_only['probability'] is None and city_only['university_id'] is None


def test_other_university_outcomes_cannot_enter_aiu_training(api):
    client,main=api
    response=client.post('/api/outcomes',json={'score':90,'bb_group':'B057','year':2025,'quota':'general','got_grant':'yes','consent':True,'university_id':'enu'})
    assert response.status_code==422 and main.storage.outcomes()==[]


def test_real_catalog_other_unknown_thresholds_are_never_inferred_from_aiu():
    real=CatalogService(ROOT)
    if not real.path.exists():
        pytest.skip('Каталог ещё не подготовлен')
    for row in real.export()['universities']:
        if row['id']=='aiu':
            continue
        for program in row.get('programs',[]):
            grant=program.get('grant',{})
            if grant.get('score') is None:
                prediction=real.predict_grant(row['id'],100,program.get('code') or program.get('bbGroup') or program['name']['ru'])
                # При неоднозначном коротком коде другая известная строка допустима
                # только после явного уточнения; NULL этой записи не превращается в ноль.
                assert prediction['probability'] is None or any(p.get('grant',{}).get('score') is not None for p in row.get('programs',[]))
