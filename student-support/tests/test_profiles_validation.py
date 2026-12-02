"""Profile validation rejects unsupported known values and unexplained nulls."""
from copy import deepcopy
import importlib.util
from pathlib import Path

import pytest

_spec=importlib.util.spec_from_file_location('validate_profiles',Path(__file__).parents[1]/'tools/validate_profiles.py')
validator=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(validator)


def localized(text='Verified text'):return dict(ru=text,kk=text,en=text)


def source():return dict(sourceUrl='https://university.example.test/history',sourceTitle='Official history',checkedAt='2026-12-02',verified=True)


def document():
    return {'updatedAt':'2026-12-02','universities':[{'id':'alpha','foundedYear':1991,'founder':None,'namedAfter':localized('Иван Петров'),
        'overview':localized(),'fieldSources':{'foundedYear':source(),'founder':None,'namedAfter':source()},
        'history':[{'year':1991,'title':localized('Opening'),'text':localized(),**source()}],
        'partners':[{'name':'Oxford University','type':'university','cooperation':localized('A dated memorandum'),**source()}],
        'missing':[{'field':'founder','note':localized('Founder not identified in official sources')}]}]}


def validate(doc,ids={'alpha'},partial=False):return validator.validate_profiles([('profile.json',doc)],ids,partial=partial)


def test_valid_complete_profile_and_explicit_unknown_founder():assert validate(document())==[]


@pytest.mark.parametrize('case',[
    'unknown_id','duplicate_id','missing_locale','empty_locale','invalid_updated_date','invalid_source_date','source_after_updated',
    'unsafe_url','relative_url','url_credentials','url_space','url_bad_port','unverified_field','missing_source_title',
    'boolean_year','future_year','decimal_year','missing_known_source','unexplained_null','missing_field','missing_field_source',
    'invalid_partner_type','duplicate_partner','duplicate_history','future_event','missing_history_text','missing_partner_locale',
    'invalid_missing_note','duplicate_missing_field','missing_history_array',
])
def test_invalid_source_scope_and_schema_rejected(case):
    doc=document();u=doc['universities'][0]
    if case=='unknown_id':u['id']='invented'
    elif case=='duplicate_id':doc['universities'].append(deepcopy(u))
    elif case=='missing_locale':del u['overview']['kk']
    elif case=='empty_locale':u['namedAfter']['en']=' '
    elif case=='invalid_updated_date':doc['updatedAt']='2026-02-30'
    elif case=='invalid_source_date':u['fieldSources']['foundedYear']['checkedAt']='2026-13-01'
    elif case=='source_after_updated':u['fieldSources']['foundedYear']['checkedAt']='2026-12-03'
    elif case=='unsafe_url':u['fieldSources']['foundedYear']['sourceUrl']='javascript:alert(1)'
    elif case=='relative_url':u['fieldSources']['foundedYear']['sourceUrl']='/history'
    elif case=='url_credentials':u['fieldSources']['foundedYear']['sourceUrl']='https://user:secret@example.test/history'
    elif case=='url_space':u['fieldSources']['foundedYear']['sourceUrl']='https://example.test/old history'
    elif case=='url_bad_port':u['fieldSources']['foundedYear']['sourceUrl']='https://example.test:999999/history'
    elif case=='unverified_field':u['fieldSources']['foundedYear']['verified']=False
    elif case=='missing_source_title':u['fieldSources']['namedAfter']['sourceTitle']=''
    elif case=='boolean_year':u['foundedYear']=True
    elif case=='future_year':u['foundedYear']=2027
    elif case=='decimal_year':u['foundedYear']=1991.5
    elif case=='missing_known_source':u['fieldSources']['namedAfter']=None
    elif case=='unexplained_null':u['missing']=[]
    elif case=='missing_field':del u['foundedYear']
    elif case=='missing_field_source':del u['fieldSources']['founder']
    elif case=='invalid_partner_type':u['partners'][0]['type']='sponsor'
    elif case=='duplicate_partner':u['partners'].append({**u['partners'][0],'name':'  OXFORD   UNIVERSITY '})
    elif case=='duplicate_history':u['history'].append(deepcopy(u['history'][0]))
    elif case=='future_event':u['history'][0]['year']=2027
    elif case=='missing_history_text':del u['history'][0]['text']['en']
    elif case=='missing_partner_locale':del u['partners'][0]['cooperation']['kk']
    elif case=='invalid_missing_note':u['missing'][0]['note']='unknown'
    elif case=='duplicate_missing_field':u['missing'].append(deepcopy(u['missing'][0]))
    elif case=='missing_history_array':del u['history']
    assert validate(doc),case


@pytest.mark.parametrize('field',['foundedYear','founder','namedAfter'])
def test_every_null_requires_its_own_localized_reason(field):
    doc=document();u=doc['universities'][0];u[field]=None;u['fieldSources'][field]=None
    u['missing']=[row for row in u['missing']if row['field']!=field]
    assert any(field in error and 'missing'in error for error in validate(doc))
    u['missing'].append({'field':field,'note':localized('Not verified in official sources')})
    assert validate(doc)==[]


def test_all_catalog_ids_required_but_partial_validation_is_explicit():
    assert validate(document(),{'alpha','beta'})
    assert validate(document(),{'alpha','beta'},partial=True)==[]


def test_duplicate_ids_across_fragments_rejected():
    assert validator.validate_profiles([('north.json',document()),('south.json',document())],{'alpha'})


def test_empty_partner_and_history_lists_are_allowed_without_fabrication():
    doc=document();doc['universities'][0].update(history=[],partners=[])
    assert validate(doc)==[]
