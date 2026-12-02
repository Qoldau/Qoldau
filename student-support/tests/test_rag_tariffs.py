"""Новые тарифы берутся из выбранного вуза вместе с условиями и источником."""
import json

import pytest

from app.catalog import CatalogService
from app.rag import RagService, numeric_tokens, validate_grounding


def test_academic_year_range_keeps_years_positive_and_grant_margin_negative():
    assert numeric_tokens('2026-2027, margin -2')=={'2026','2027','-2'}


@pytest.mark.parametrize('text,expected',[
    ('15,000 USD',{'15000'}),
    ('1,1 млн',{'1100000'}),
])
def test_english_thousands_and_decimal_multiplier_remain_distinct(text,expected):
    assert numeric_tokens(text)==expected


@pytest.fixture
def tariff_base(tmp_path):
    data=tmp_path/'data';data.mkdir()
    catalog={'cities':[{'id':'astana','name':{'ru':'Астана'}}],'universities':[]}
    for uid in ('aiu','nu','enu'):
        catalog['universities'].append({'id':uid,'cityId':'astana','shortName':uid.upper(),'name':{'ru':uid.upper()},'website':f'https://{uid}.example.test','contacts':{'phones':['+7 (7172) 00-00-00']},'programs':[]})
    (data/'catalog.json').write_text(json.dumps(catalog),encoding='utf-8')
    details={'universities':[
        {'universityId':'aiu','sections':[{'id':'fees','title':{'ru':'Стоимость обучения'},'text':{'ru':'Обучение AIU стоит 777777 KZT.'},'verified':True,'sourceUrl':'https://aiu.example.test/fees'}]},
        {'universityId':'nu','sections':[{'id':'fees-2026-2027','title':{'ru':'Стоимость бакалавриата'},'text':{'ru':'Бакалавриат NU: 15 000 USD за учебный год 2026–2027, местные и иностранные студенты. Телефон +7 (7172) 00-00-00.'},'verified':True,'sourceUrl':'https://nu.example.test/admissions'}]},
        {'universityId':'enu','sections':[{'id':'housing-2026-2027','title':{'ru':'Стоимость общежития'},'text':{'ru':'Общежитие ENU №2: 242 000 теңге за учебный год 2026–2027; для назначенных факультетов.'},'verified':True,'sourceUrl':'https://enu.example.test/housing'}]},
    ]}
    path=data/'university_details_tariffs.json'
    path.write_text(json.dumps(details,ensure_ascii=False),encoding='utf-8')
    return tmp_path,path,details


def query(base,uid,message):
    return RagService(base).retrieve(message,uid,'astana',{'university_id':uid,'intent':'about_university','answer':''},'ru',CatalogService(base))


def write_details(fixture):
    _,path,details=fixture
    path.write_text(json.dumps(details,ensure_ascii=False),encoding='utf-8')


@pytest.mark.parametrize('uid,message,answer,amount',[
    ('nu','Сколько стоит бакалавриат NU?','Бакалавриат: 15 000 USD за учебный год 2026–2027.','15000'),
    ('enu','Сколько стоит общежитие ENU?','Общежитие №2 стоит 242 000 теңге за учебный год 2026–2027.','242000'),
    ('enu','Стоимость общежития ENU?','Стоимость общежития №2: 242 000 тг за учебный год 2026–2027.','242000'),
])
def test_verified_price_sections_are_accepted(tariff_base,uid,message,answer,amount):
    base,_,_=tariff_base
    context=query(base,uid,message)
    assert amount in context.money_numbers
    assert validate_grounding(answer,context)==(True,'')
    assert {row['university_id']for row in context.context['facts']}=={uid}
    assert '777777'not in context.allowed_numbers


@pytest.mark.parametrize('answer',['Стоимость 7 теңге.','Стоимость 7 тг.','Стоимость 999999 KZT.','Стоимость 777777 KZT.'])
def test_phone_invented_and_other_university_fees_rejected(tariff_base,answer):
    base,_,_=tariff_base
    context=query(base,'nu','Стоимость бакалавриата NU?')
    assert '7'in context.allowed_numbers
    assert not validate_grounding(answer,context)[0]


@pytest.mark.parametrize('verified,section_id',[(False,'housing'),(True,'missing-price'),(True,'dormitory-date-conflict')])
def test_unverified_and_missing_sections_do_not_authorize_prices(tariff_base,verified,section_id):
    base,_,details=tariff_base
    section=details['universities'][2]['sections'][0]
    section.update(verified=verified,id=section_id)
    write_details(tariff_base)
    context=query(base,'enu','Стоимость общежития ENU?')
    assert '242000'not in context.money_numbers
    assert validate_grounding('Стоимость 242000 теңге.',context)==(False,'unsupported_price')


def record(amount=15000,**changes):
    return {'amount':amount,'currency':'USD','period':'year','year':2026,'academicYear':'2026-2027','scope':{'ru':'Бакалавриат, местные и иностранные студенты'},'sourceUrl':'https://nu.example.test/contract','verified':True,**changes}


def test_ten_month_housing_contract_is_not_lost_or_annualized(tariff_base):
    base,_,details=tariff_base
    enu=details['universities'][2]
    enu['sections']=[]
    enu['housingRecords']=[record(158000,currency='KZT',period='10_months',name='Campus №1',scope={'ru':'Иностранные студенты, 10 месяцев без страхования'},sourceUrl='https://enu.example.test/contract')]
    write_details(tariff_base)
    context=query(base,'enu','Стоимость общежития ENU для иностранных студентов за 10 месяцев?')
    assert '158000' in context.money_numbers
    assert '10_months' in json.dumps(context.context)
    assert validate_grounding('Для иностранных студентов: 158000 KZT за 10 месяцев без страхования, тариф 2026 года.',context)[0]


def test_structured_tariff_conditions_are_preserved_as_one_fact(tariff_base):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[]
    row=record();nu['tuitionRecords']=[row,record(12000,scope={'ru':'Foundation'})]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость бакалавриата NU?')
    facts=[item for item in context.context['facts']if item['kind']=='tuition_record']
    assert len(facts)==1 and json.loads(facts[0]['text'])==row
    assert context.money_numbers=={'15000'}
    assert validate_grounding('Бакалавриат 15000 USD за 2026 год.',context)[0]
    assert any(source['url']==row['sourceUrl']and source['year']==2026 for source in context.sources)
    assert len(json.dumps(context.context,ensure_ascii=False,separators=(',',':')))<=8000


def test_structured_dormitory_tariff_and_deposit_are_not_tuition(tariff_base):
    base,_,details=tariff_base
    enu=details['universities'][2];enu['sections']=[]
    enu['housingRecords']=[record(242000,currency='KZT',scope={'ru':'Дом №2, назначенные факультеты'},sourceUrl='https://enu.example.test/contract',deposit={'amount':45000,'currency':'KZT'},monthlyInstalment={'amount':45000,'currency':'KZT'})]
    write_details(tariff_base)
    context=query(base,'enu','Стоимость общежития ENU?')
    assert context.money_numbers=={'242000','45000'}
    assert validate_grounding('Общежитие 242000 тг в год, депозит 45000 теңге.',context)[0]
    assert not any(row['kind']=='housing_record'for row in query(base,'enu','Стоимость бакалавриата ENU?').context['facts'])


@pytest.mark.parametrize('structured',[False,True])
def test_usd_tuition_cannot_be_relabelled_as_kzt(tariff_base,structured):
    base,_,details=tariff_base
    if structured:
        nu=details['universities'][1];nu['sections']=[]
        nu['tuitionRecords']=[record(12000)]
        write_details(tariff_base)
    amount=12000 if structured else 15000
    context=query(base,'nu','Стоимость бакалавриата NU?')
    assert validate_grounding(f'Стоимость {amount} USD за 2026 год.',context)[0]
    assert validate_grounding(f'Стоимость {amount} KZT за 2026 год.',context)==(False,'unsupported_price_currency')
    assert validate_grounding(f'Стоимость {amount} теңге за 2026 год.',context)==(False,'unsupported_price_currency')


def test_nested_deposit_keeps_its_own_currency(tariff_base):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[]
    nu['housingRecords']=[record(450000,currency='KZT',scope={'ru':'Общежитие,2026–2027'},deposit={'amount':45000,'currency':'KZT','refundable':True})]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость общежития NU?')
    assert validate_grounding('Общежитие450000 KZT, возвратный депозит45000 теңге.',context)[0]
    assert validate_grounding('Депозит45000 USD.',context)==(False,'unsupported_price_currency')


@pytest.mark.parametrize('changes',[{'verified':False},{'sourceUrl':''},{'amount':True},{'amount':-1},{'currency':''},{'period':None},{'scope':None}])
def test_invalid_or_unverified_records_are_not_price_evidence(tariff_base,changes):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[];nu['tuitionRecords']=[record(**changes)]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость бакалавриата NU?')
    assert not context.money_numbers


def test_group_specific_records_do_not_cross_programmes(tariff_base):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[]
    nu['tuitionRecords']=[record(bbGroups=['B057']),record(999999,bbGroups=['B083'])]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость B057 в NU?')
    assert context.money_numbers=={'15000'}
    assert '999999'not in context.allowed_numbers


def test_house_number_filters_housing_records(tariff_base):
    base,_,details=tariff_base
    enu=details['universities'][2];enu['sections']=[]
    enu['housingRecords']=[record(242000,currency='KZT',name='№2',scope={'ru':'Назначенные факультеты'}),record(330000,currency='KZT',name='№7',scope={'ru':'Назначенные факультеты'})]
    write_details(tariff_base)
    context=query(base,'enu','Стоимость общежития №2 ENU?')
    assert context.money_numbers=={'242000'}
    assert '330000'not in context.allowed_numbers


def test_citizenship_specific_prices_are_not_interchanged(tariff_base):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[]
    nu['tuitionRecords']=[record(1009600,currency='KZT',scope={'ru':'Бакалавриат, граждане РК'}),record(1250000,currency='KZT',scope={'ru':'Бакалавриат, иностранные граждане'})]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость бакалавриата NU для иностранцев?')
    assert context.money_numbers=={'1250000'}
    assert '1009600'not in context.allowed_numbers


def test_oversize_record_is_not_cut_into_a_price_without_conditions(tariff_base):
    base,_,details=tariff_base
    nu=details['universities'][1];nu['sections']=[]
    nu['tuitionRecords']=[record(scope={'ru':'Бакалавриат '+('условия '*1800)})]
    write_details(tariff_base)
    context=query(base,'nu','Стоимость бакалавриата NU?')
    assert not context.money_numbers
    assert not any(row['kind']=='tuition_record'for row in context.context['facts'])
