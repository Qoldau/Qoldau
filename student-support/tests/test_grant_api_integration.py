"""Публичный прогноз, добровольные исходы и защита админских операций."""
import importlib
import subprocess

import pytest
from fastapi.testclient import TestClient

from app.storage import CSVStorage


@pytest.fixture
def api(tmp_path,monkeypatch):
    main=importlib.import_module('app.main')
    monkeypatch.setattr(main,'storage',CSVStorage(tmp_path))
    monkeypatch.setattr(main,'ADMIN_PASSWORD','test-grant-admin')
    main._request_times.clear()
    main._admin_sessions.clear()
    with TestClient(main.app) as client:
        yield client,main
    main._request_times.clear()
    main._admin_sessions.clear()


def test_grant_groups_source_config_and_predict_route(api):
    client,_=api
    data=client.get('/api/grant/groups').json()
    assert data['max_score']==data['config']['score_max']==140
    assert any(group['bb_group']=='B041' for group in data['groups'])
    result=client.post('/api/grant/predict',json={'score':102,'major':'Психология','quota':'general','lang':'ru'})
    assert result.status_code==200
    body=result.json()
    assert body['bb_group']=='B041' and body['sources']
    assert body['limited_data'] and body['warnings']
    assert client.post('/api/grant/predict',json={'score':141,'major':'B041'}).status_code==422
    assert client.post('/api/grant/predict',json={'score':90,'major':'unknown-specialty'}).status_code==422


def test_outcomes_require_consent_and_review_before_training(api):
    client,main=api
    payload={'score':95,'bb_group':'B041','quota':'general','year':2025,'got_grant':'yes','consent':False}
    assert client.post('/api/outcomes',json=payload).status_code==422
    assert main.storage.outcomes()==[]
    response=client.post('/api/outcomes',json={**payload,'consent':True})
    assert response.status_code==201 and response.json()['reviewed'] is False
    outcome_id=response.json()['id']
    assert main.storage.outcomes()[0]['reviewed']=='false'
    path=f'/api/admin/outcomes/{outcome_id}/review'
    assert client.post(path,json={'reviewed':True}).status_code==401
    assert client.post('/api/admin/login',json={'password':'test-grant-admin'}).status_code==200
    rows=client.get('/api/admin/outcomes').json()['outcomes']
    assert len(rows)==1 and rows[0]['consent']=='true'
    assert client.post(path,json={'reviewed':True}).status_code==200
    assert main.storage.outcomes()[0]['reviewed']=='true'


def test_grant_retrain_protected_and_reload_after_success(api,monkeypatch):
    client,main=api
    assert client.post('/api/admin/retrain-grant').status_code==401
    client.post('/api/admin/login',json={'password':'test-grant-admin'})
    reloaded=[]
    monkeypatch.setattr(main.subprocess,'run',lambda command,**kwargs: subprocess.CompletedProcess(command,0,'',''))
    monkeypatch.setattr(main.grant_service,'reload',lambda:reloaded.append(True))
    assert client.post('/api/admin/retrain-grant').status_code==200
    assert reloaded==[True] and not main._grant_train_lock.locked()
    main._grant_train_lock.acquire()
    try:
        assert client.post('/api/admin/retrain-grant').status_code==409
    finally:
        main._grant_train_lock.release()
