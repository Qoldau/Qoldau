"""A founding year, a namesake and a cooperation agreement are distinct facts."""
import json
from pathlib import Path

import pytest

from app.catalog import CatalogService
from app.rag import RagService, profile_topics, validate_grounding


def localized(text):return {lang:text for lang in ('ru','kk','en')}


def source(url):return {'sourceUrl':url,'sourceTitle':'Official test source','checkedAt':'2026-12-02','verified':True}


def make_profile(uid='alpha'):
    origin=source(f'https://{uid}.example.test/history')
    return {'id':uid,'foundedYear':1991,'founder':None,'namedAfter':localized('Иван Петров'),'overview':localized('University history and sourced agreements.'),
            'fieldSources':{'foundedYear':origin,'founder':None,'namedAfter':origin},
            'history':[{'year':2020,'title':localized('Renaming'),'text':localized('The university was renamed in 2020.'),**origin}],
            'partners':[{'name':'Oxford University','type':'university','cooperation':localized('A memorandum for research cooperation, not a guaranteed internship.'),**source(f'https://{uid}.example.test/partners')}],
            'missing':[{'field':'founder','note':localized('A named founder is not documented.')} ]}


@pytest.fixture
def profile_base(tmp_path):
    data=tmp_path/'data';data.mkdir()
    catalog={'cities':[{'id':'test','name':localized('Test city')}],'universities':[]}
    for uid in ('alpha','beta'):
        catalog['universities'].append({'id':uid,'cityId':'test','shortName':uid.upper(),'name':localized(uid.upper()),'aliases':[],
                                        'website':f'https://{uid}.example.test','programs':[],'faculties':[],'dormitories':[],'clubs':[]})
    (data/'catalog.json').write_text(json.dumps(catalog),encoding='utf-8')
    profile=make_profile()
    other=make_profile('beta');other['foundedYear']=1888;other['founder']=localized('Мария Сидорова');other['fieldSources']['founder']=source('https://beta.example.test/founder')
    path=data/'university_profiles_test.json';document={'updatedAt':'2026-12-02','universities':[profile,other]}
    path.write_text(json.dumps(document,ensure_ascii=False),encoding='utf-8')
    return tmp_path,path,document


def retrieve(base,message,lang='ru'):
    return RagService(base).retrieve(message,'alpha','test',{'university_id':'alpha','intent':'about_university'},lang,CatalogService(base))


@pytest.mark.parametrize('question,topic,lang',[
    ('Расскажи историю университета ALPHA','history','ru'),
    ('ALPHA университетінің тарихын түсіндір','history','kk'),
    ('Explain the history of ALPHA university','history','en'),
    ('Кто основал университет ALPHA?','founder','ru'),
    ('Who founded ALPHA university?','founder','en'),
    ('ALPHA университетінің негізін кім қалады?','founder','kk'),
    ('В честь кого назван университет ALPHA?','namedAfter','ru'),
    ('Who is ALPHA university named after?','namedAfter','en'),
    ('ALPHA университеті кімнің атына аталған?','namedAfter','kk'),
    ('С кем сотрудничает университет ALPHA?','partners','ru'),
    ('ALPHA университетінің серіктестері кімдер?','partners','kk'),
    ('Who are ALPHA university partners?','partners','en'),
    ('Расскажи историю вуза','history','ru'),
    ('История ЖОО','history','ru'),
    ('С кем сотрудничает этот вуз?','partners','ru'),
])
def test_three_language_topics_are_institutional_and_sourced(profile_base,question,topic,lang):
    base,_,_=profile_base;result=retrieve(base,question,lang)
    assert topic in profile_topics(question)
    assert result.site_question and result.profile_question
    assert result.profile_records
    assert {f['university_id']for f in result.context['facts']}=={'alpha'}
    assert '1888'not in result.allowed_numbers
    assert all('beta.example.test'not in s['url']for s in result.sources)


@pytest.mark.parametrize('answer,valid',[
    ('Университет основан в 1991 году.',True),
    ('The university was founded in 1991.',True),
    ('Университет 1991 жылы құрылған.',True),
    ('Университет основан в 2020 году.',False),
    ('The university was founded in 2020.',False),
    ('Университет 2020 жылы құрылған.',False),
    ('В 2020 году университет переименован.',True),
    ('Основатель не установлен в проверенных источниках.',True),
    ('The founder is not documented.',True),
    ('Негізін қалаушы туралы дерек жоқ.',True),
    ('Основатель — Иван Петров.',False),
    ('The university was founded by Ivan Petrov.',False),
    ('Его основал Иван Петров.',False),
    ('Основатель неизвестен, но его основал Иван Петров.',False),
    ('Позднее здесь работала Ada Lovelace.',False),
    ('Университет назван в честь Ивана Петрова.',True),
    ('Университет назван в честь Марии Сидоровой.',False),
])
def test_year_and_founder_cannot_be_borrowed_from_other_fields(profile_base,answer,valid):
    result=retrieve(profile_base[0],'История и основатель университета ALPHA')
    assert validate_grounding(answer,result)[0]is valid


@pytest.mark.parametrize('answer,valid',[
    ('Партнёр — Oxford University. Есть меморандум о сотрудничестве.',True),
    ('Oxford University is a partner for research cooperation.',True),
    ('Oxford University даёт гарантированную стажировку.',False),
    ('Oxford University provides a guaranteed internship through this partnership.',False),
    ('С Oxford University действует двойной диплом.',False),
    ('The partnership with Oxford University provides a double degree.',False),
    ('Партнёр — MIT.',False),
    ('The university cooperates with Google.',False),
    ('With Oxford University there is research cooperation.',True),
    ('The memorandum does not mean a double degree with Oxford University.',True),
])
def test_agreements_do_not_authorize_invented_partner_or_benefit(profile_base,answer,valid):
    result=retrieve(profile_base[0],'Партнёры университета ALPHA и сотрудничество')
    assert validate_grounding(answer,result)[0]is valid


def test_empty_old_project_does_not_fail_and_unknown_founder_stays_unknown(profile_base):
    base,path,_=profile_base;path.unlink()
    result=retrieve(base,'Основатель университета ALPHA?')
    assert result.profile_question and result.profile_records==[]
    assert validate_grounding('Основатель не установлен.',result)==(True,'')
    assert not validate_grounding('Основатель — Иван Петров.',result)[0]


def test_profile_sources_require_verified_provenance(profile_base):
    base,path,document=profile_base
    document['universities'][0]['fieldSources']['foundedYear']['verified']=False
    path.write_text(json.dumps(document),encoding='utf-8')
    result=retrieve(base,'Когда основан университет ALPHA?')
    assert next(r['value']for r in result.profile_records if r.get('field')=='foundedYear')is None
    assert not validate_grounding('Университет основан в 1991 году.',result)[0]


def test_profile_cache_refreshes_and_history_outweighs_unrelated_details(profile_base):
    base,path,document=profile_base;service=RagService(base)
    detail={'universities':[{'universityId':'alpha','sections':[{'id':f'fees-{i}','title':localized('History'), 'text':localized('history '*500),**source('https://alpha.example.test/fees')}for i in range(20)]}]}
    (base/'data/university_details_filler.json').write_text(json.dumps(detail),encoding='utf-8')
    first=service.retrieve('History of ALPHA university','alpha','test',{},'en',CatalogService(base))
    assert first.context['facts'][0]['kind'].startswith('profile_')
    document['universities'][0]['foundedYear']=1992
    document['universities'][0]['overview']=localized('Updated profile')
    path.write_text(json.dumps(document),encoding='utf-8')
    second=service.retrieve('When was ALPHA university founded?','alpha','test',{},'en',CatalogService(base))
    assert validate_grounding('The university was founded in 1992.',second)==(True,'')
    assert not validate_grounding('The university was founded in 1991.',second)[0]


def test_general_history_education_does_not_receive_university_profiles(profile_base):
    result=retrieve(profile_base[0],'Explain the history of Kazakhstan','en')
    assert not result.site_question and not result.profile_question


@pytest.mark.parametrize('message',['Названия клубов университета ALPHA','На каком основании поступают в университет ALPHA?','Исторический факультет ALPHA: документы'])
def test_club_names_admission_basis_and_history_faculty_are_not_history_requests(profile_base,message):
    assert not retrieve(profile_base[0],message).profile_question


def test_double_degree_evidence_stays_with_its_partner(profile_base):
    base,path,document=profile_base
    document['universities'][0]['partners'].append({'name':'Reading University','type':'university','cooperation':localized('A double degree programme'),**source('https://alpha.example.test/reading')})
    path.write_text(json.dumps(document),encoding='utf-8')
    result=retrieve(base,'Партнёры университета ALPHA и двойные дипломы')
    assert not validate_grounding('С Oxford University есть двойной диплом.',result)[0]
    assert validate_grounding('С Reading University есть двойной диплом.',result)==(True,'')


@pytest.mark.parametrize('uid,answer,valid',[
    ('karu','Университет основан в 1972 году.',True),
    ('karu','Институт основан в 1938 году, университет открыт в 1972 году.',True),
    ('karu','Университет основан в 1992 году.',False),
    ('karu','Институт основан в 1972 году.',False),
    ('zhubanov','Педагогический институт основан в 1966 году.',True),
    ('zhubanov','Региональный университет создан в 2013 году в результате слияния.',True),
    ('zhubanov','Университет создан в 1990 году.',False),
])
def test_real_institution_origin_opening_merger_and_namesake_years_are_distinct(uid,answer,valid):
    base=Path(__file__).parents[1]
    context=RagService(base).retrieve('История университета: когда основан, открыт и преобразован?',uid,None,{'university_id':uid},'ru',CatalogService(base))
    assert validate_grounding(answer,context)[0]is valid


@pytest.mark.parametrize('uid,question,answer,valid',[
    ('nu','Партнеры NU','NU cooperates with MIT.',False),
    ('nu','Who founded NU?','NU was founded by the Government of the Republic of Kazakhstan.',True),
    ('aiu','Who founded AIU?','AIU was founded by the International Science Complex “ASTANA”.',True),
    ('karu','Основатель KarU','Евней Букетов основал учительский институт в 1938 году.',False),
    ('karu','История KarU','Университет получил имя Букетова в 1972 году.',False),
    ('karu','Когда KarU получил имя Букетова?','Имя Букетова присвоено в 1992 году.',True),
    ('karu','Партнеры KarU','С Liaoning Petrochemical University уже открыта совместная лаборатория.',False),
    ('karu','Партнеры KarU','С Liaoning Petrochemical University обсуждается возможность совместной лаборатории.',True),
])
def test_real_profile_entity_and_cooperation_qualifiers(uid,question,answer,valid):
    base=Path(__file__).parents[1]
    result=RagService(base).retrieve(question,uid,None,{'university_id':uid},'en'if question.startswith('Who')else'ru',CatalogService(base))
    assert result.site_question and result.profile_question
    assert validate_grounding(answer,result)[0]is valid


LIVE_CASES=json.loads((Path(__file__).parent/'fixtures/profiles_live_answers.json').read_text(encoding='utf-8'))


@pytest.mark.parametrize('case',LIVE_CASES,ids=lambda c:c['id'])
def test_captured_live_profile_answers_use_only_included_sources(case):
    """Replay captured text locally; this test never contacts a provider."""
    base=Path(__file__).parents[1]
    result=RagService(base).retrieve(case['question'],case['university_id'],None,{'university_id':case['university_id']},case['lang'],CatalogService(base))
    assert validate_grounding(case['answer'],result)[0]is case.get('valid',True)


@pytest.mark.parametrize('index,old,new',[
    (0,'National Laboratory Astana','National Laboratory Atlantis'),
    (0,'Lawrence Berkeley National Laboratory','Massachusetts Institute of Technology'),
    (1,'1992 год','1972 год'),
    (1,'Евнея Арыстановича Букетова','Ивана Ивановича Петрова'),
    (2,'Anar Bazarovna Myrzagalieva','Aidar Bazarovna Myrzagalieva'),
    (2,'Anar Bazarovna Myrzagalieva','Anar Bazarovna Myrzakhaliyeva'),
    (2,'Anar Bazarovna Myrzagalieva','Waqar Ahmad'),
])
def test_live_answer_relaxations_cannot_introduce_unsourced_entity_or_year(index,old,new):
    case=LIVE_CASES[index];assert old in case['answer']
    base=Path(__file__).parents[1]
    result=RagService(base).retrieve(case['question'],case['university_id'],None,{'university_id':case['university_id']},case['lang'],CatalogService(base))
    assert not validate_grounding(case['answer'].replace(old,new),result)[0]


@pytest.mark.parametrize('answer,valid',[
    ('Professor Ivan Petrov.',True),
    ('Professor Ivan Sidorov.',False),
    ('Professor Ivon Petrov.',False),
])
def test_transliterated_staff_name_is_one_complete_included_person(profile_base,answer,valid):
    base=profile_base[0]
    detail={'universities':[{'universityId':'alpha','staff':[{'name':name,'role':localized('Professor'),'department':localized('Teaching'),'sourceUrl':'https://alpha.example.test/staff'}for name in ('Иван Петров','Пётр Сидоров')]}]}
    (base/'data/university_details_test.json').write_text(json.dumps(detail,ensure_ascii=False),encoding='utf-8')
    result=retrieve(base,'История университета ALPHA и преподаватели','en')
    assert validate_grounding(answer,result)[0]is valid


@pytest.mark.parametrize('surname',['Гумиленконың','гумиленконың','Гумилевовтің','Гумилевтіңтің','Пушкиннің'])
def test_kazakh_genitive_requires_exact_known_name_and_one_suffix(surname):
    case=next(c for c in LIVE_CASES if c['id']=='enu_namesake_kazakh')
    base=Path(__file__).parents[1]
    result=RagService(base).retrieve(case['question'],'enu',None,{'university_id':'enu'},'kk',CatalogService(base))
    assert not validate_grounding(case['answer'].replace('Гумилевтің',surname),result)[0]


@pytest.mark.parametrize('question,answer,valid',[
    ('История и основатель университета ALPHA','Юридический учредитель остаётся неизвестным.',True),
    ('История и основатель университета ALPHA',"The founder's identity awaits official confirmation.",True),
    ('История и основатель университета ALPHA',"The founder's identity is still under review.",True),
    ('История университета ALPHA','### University History\nSee Academic Calendar.',True),
    ('История университета ALPHA','Published Student Resource Library.',True),
    ('История университета ALPHA','### Official Sources\nStudent Guide and Academic Calendar.',True),
    ('Основатель университета ALPHA','Основатель — Иван Петров.',False),
    ('Основатель университета ALPHA','Founder:\nJohn Doe',False),
    ('Основатель университета ALPHA','The founder is a private association.',False),
    ('История университета ALPHA','John Doe worked at this university.',False),
    ('История университета ALPHA','John Doe — Rector.',False),
    ('История университета ALPHA','The current rector of ALPHA is John Doe.',False),
    ('Кто преподаватель университета ALPHA?','### Official Staff Directory\nSee Academic Calendar.',True),
    ('Кто преподаватель университета ALPHA?','[Student Resource Library](https://alpha.example.test)',True),
    ('Кто преподаватель университета ALPHA?','John Doe',False),
    ('Партнеры университета ALPHA','Partners:\n- Oxford University\n- MIT',False),
    ('История и основатель университета ALPHA','The founder is unknown. The university was founded in 2020.',False),
])
def test_attribution_scope_distinguishes_claims_from_headings_resources_and_unknowns(profile_base,question,answer,valid):
    result=retrieve(profile_base[0],question)
    assert validate_grounding(answer,result)[0]is valid


@pytest.mark.parametrize('case_id,old,new,valid',[
    ('aiu_reverse_role_1','Ainar Bazarovna','Anar Bazarovna',True),
    ('aiu_reverse_role_2','Anar Bazarovna','Ainar Bazarovna',False),
    ('aiu_reverse_role_3','Anar Bazarovna','Ainar Bazarovna',False),
])
def test_reverse_role_claim_still_requires_the_published_name(case_id,old,new,valid):
    case=next(c for c in LIVE_CASES if c['id']==case_id)
    base=Path(__file__).parents[1]
    result=RagService(base).retrieve(case['question'],'aiu',None,{'university_id':'aiu'},'en',CatalogService(base))
    assert old in case['answer']
    assert validate_grounding(case['answer'].replace(old,new),result)[0]is valid
