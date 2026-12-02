import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {normalizedCompareIds,tariffLabel,tariffMarkup,tariffMatchesGroup,richComparisonTable} from '../static/js/components/comparison-data.js';

const tr=s=>({ru:s,kk:s,en:s});
const url='https://example.edu/fees';
const a={id:'alpha',shortName:'ALPHA',cityId:'city',website:'https://alpha.example.edu',address:tr('Кампус А'),programs:[{code:'6B06101',bbGroup:'B057',name:tr('Информатика'),tuition:{amount:null,currency:'KZT',period:'year'},grant:{score:null}}],faculties:[{name:tr('Школа технологий'),sourceUrl:url}],clubs:[{name:tr('Robotics'),sourceUrl:url}],buildings:[{name:tr('Учебный корпус'),address:tr('Улица 1'),sourceUrl:url}],contacts:{phones:['+7 700 123 45 67'],emails:['office@example.edu'],sourceUrl:url},verification:{checkedAt:'2026-12-02',notes:tr('Для граждан РК, первый курс')}};
const sparse={id:'beta',shortName:'BETA',cityId:'city',website:'https://beta.example.edu',programs:[]};
const detail={universityId:'alpha',tuitionRecords:[{amount:15000,currency:'USD',period:'year',academicYear:'2026–2027',scope:tr('Бакалавриат'),bbGroups:['B057'],sourceUrl:url,verified:true}],housingRecords:[{amount:450000,currency:'KZT',period:'10_months',year:2026,scope:tr('Комната, питание отдельно'),name:tr('Резиденция'),deposit:{amount:45000,currency:'KZT',refundable:true},monthlyInstalment:{amount:45000,currency:'KZT'},sourceUrl:url,verified:true}],staff:[{name:'Петров Иван',role:tr('Профессор'),department:tr('Информатика'),profileUrl:'https://example.edu/ivan'}],statistics:[{metric:'enrollment',value:3500,year:2024,scope:tr('Только факультет'),sourceUrl:url}],sections:[{id:'admissions',title:tr('Документы'),text:tr('Аттестат и заявление'),sourceUrl:url}],resources:[{title:tr('Приёмная комиссия'),url}],missing:[tr('Вакантные места неизвестны')]};
const profile={id:'alpha',foundedYear:1938,founder:tr('Учредитель университетского этапа 1972, не института 1938'),fieldSources:{foundedYear:{sourceUrl:url},founder:{sourceUrl:url}},history:[{year:1972,title:tr('Открытие университета'),text:tr('Отдельный университетский этап'),sourceUrl:url}],partners:[{name:'Partner University',cooperation:tr('Меморандум, без гарантии обмена'),sourceUrl:url}]};
const render=(lang='ru',options={})=>richComparisonTable([a,sparse],lang,{details:[detail],profiles:[profile],cities:[{id:'city',name:tr('Астана')}],...options});

test('comparison IDs are distinct, known and bounded to three universities',()=>{
  assert.deepEqual(normalizedCompareIds(['a','a','bad','b','c','d'],['a','b','c','d'].map(id=>({id}))),['a','b','c']);assert.deepEqual(normalizedCompareIds(null,[a]),[]);
});
test('tariffs preserve their currency, actual period and academic year',()=>{
  assert.match(tariffLabel(detail.tuitionRecords[0]),/15.000 USD.*за учебный год.*2026–2027/);assert.match(tariffLabel(detail.housingRecords[0]),/450.000 KZT.*за 10 месяцев.*2026/);assert.doesNotMatch(tariffLabel(detail.housingRecords[0]),/в месяц/);
});
test('unknown amount, currency and period never receive invented defaults or a zero',()=>{
  for(const r of [{amount:null,currency:'KZT',period:'year'},{amount:0,currency:'KZT',period:'year'},{amount:100,period:'year'},{amount:100,currency:'USD'}])assert.equal(tariffLabel(r),null);
});
test('housing deposit and instalment remain separate from the tariff',()=>{
  const html=tariffMarkup(detail.housingRecords[0]);assert.match(html,/Депозит:.*45.000 KZT/);assert.match(html,/возвратный/);assert.match(html,/Ежемесячный платёж:.*45.000 KZT/);assert.match(html,/питание отдельно/);
});
test('programme-group filters distinguish exact groups and unknown code mappings',()=>{
  assert.equal(tariffMatchesGroup({bbGroups:['B057']},a,'B057'),true);assert.equal(tariffMatchesGroup({bbGroups:['B073']},a,'B057'),false);assert.equal(tariffMatchesGroup({programCodes:['6B06101']},a,'B057'),true);assert.equal(tariffMatchesGroup({programCodes:['UNKNOWN']},a,'B057'),null);assert.equal(tariffMatchesGroup({},a,'B057'),null);
});
test('rich comparison retains available facts beside sparse universities',()=>{
  const html=render();for(const s of ['15','USD','2026–2027','за 10 месяцев','Петров Иван','Школа технологий','Robotics','Учебный корпус','1972','Меморандум','3500','2024','Только факультет','Аттестат и заявление','Кампус А'])assert.ok(html.includes(s),s);assert.match(html,/Нет подтверждённых данных/);assert.doesNotMatch(html,/Уточняйте|>0 KZT|>0 USD/);
});
test('comparison links the amount or named fact itself, not a separate source label',()=>{
  const html=render();assert.match(html,/href="https:\/\/example.edu\/fees"[^>]*>15[^<]*USD/);assert.match(html,/href="https:\/\/example.edu\/ivan"[^>]*>Петров Иван<\/a>/);assert.doesNotMatch(html,/>Источник<|>Дереккөз</);
});
test('sparse price data does not hide known dormitory addresses or invent a housing tariff',()=>{
  const html=richComparisonTable([{...sparse,dormitories:[{name:tr('Дом студентов'),address:tr('Улица 15'),sourceUrl:url}]},a],'ru');assert.match(html,/Дом студентов/);assert.match(html,/Улица 15/);assert.doesNotMatch(html,/0 KZT|0 USD/);
});
test('unmapped scoped tariffs remain visible with an explicit mapping limitation',()=>{
  const d={...detail,tuitionRecords:[{...detail.tuitionRecords[0],bbGroups:undefined,programCodes:['6BUNKNOWN']}]};const html=render('ru',{details:[d],group:'B057'});assert.match(html,/USD/);assert.match(html,/Связь с выбранной группой ББ не подтверждена/);
});
test('long lists remain complete in native disclosure controls',()=>{
  const d={...detail,staff:Array.from({length:8},(_,i)=>({name:'Человек '+i,role:tr('Преподаватель'),sourceUrl:url}))};const html=render('ru',{details:[d]});assert.match(html,/<details class="comparison-more"/);for(let i=0;i<8;i++)assert.ok(html.includes('Человек '+i));
});
test('Kazakh comparison labels and non-default currency survive translation',()=>{
  const html=render('kk');assert.match(html,/Жарияланған оқу ақысы/);assert.match(html,/10 айға/);assert.match(html,/USD/);assert.match(html,/Расталған мәлімет жоқ/);
});
test('untrusted labels and URLs stay escaped and non-executable',()=>{
  const d={...detail,staff:[{name:'<script>x</script>',role:tr('Преподаватель'),sourceUrl:'javascript:alert(1)'}]};const html=render('ru',{details:[d]});assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|javascript:/);
});
test('no floating comparison tray is created or mounted by catalogue bindings',()=>{
  const code=fs.readFileSync(new URL('../static/js/components/catalog-ui.js',import.meta.url),'utf8');assert.doesNotMatch(code,/updateCompareTray|createElement\(["']aside["']\)|compare-tray/);
});
test('all shipped scoped tariff and housing records remain available when catalogue programme prices are sparse',()=>{
  const catalogue=JSON.parse(fs.readFileSync(new URL('../data/catalog.json',import.meta.url)));
  const details=['north','south'].flatMap(part=>JSON.parse(fs.readFileSync(new URL(`../data/university_details_${part}.json`,import.meta.url))).universities);
  const profiles=['north','south'].flatMap(part=>JSON.parse(fs.readFileSync(new URL(`../data/university_profiles_${part}.json`,import.meta.url))).universities);
  let checked=0;
  for(const detail of details){const u=catalogue.universities.find(u=>u.id===detail.universityId);const other=catalogue.universities.find(v=>v.id!==u.id);const html=richComparisonTable([u,other],'ru',{details,profiles,cities:catalogue.cities});for(const record of [...(detail.tuitionRecords||[]),...(detail.housingRecords||[])]){const label=tariffLabel(record);assert.ok(label&&html.includes(label),`${u.id}: ${label}`);checked++;}}
  assert.ok(checked>=61,'baseline scoped prices must not disappear');
});
for(const housing of [
  {id:'dormitory-fees-2026-2027',title:tr('Тарифы общежития')},
  {id:'costs',title:{ru:'Стоимость проживания',kk:'Тұру ақысы',en:'Accommodation fees'}},
  {id:'student-residence-fees',title:tr('Student residence fees')},
])test(`housing fees stay out of tuition while scoped tuition remains visible: ${housing.id}`,()=>{
  const d={...detail,tuitionRecords:[],housingRecords:[],sections:[
    {...housing,text:tr('Только жильё: 40000 KZT в месяц'),sourceUrl:url},
    {id:'fees-first-year',title:tr('Стоимость обучения'),text:tr('Только обучение: 1550000 KZT за год, первый курс, граждане РК'),sourceUrl:url},
  ]};
  const html=render('ru',{details:[d]});
  const tuition=html.match(/<tr><th scope="row">Опубликованная стоимость<\/th>([\s\S]*?)<\/tr>/)[1];
  const residence=html.match(/<tr><th scope="row">Жильё и заселение<\/th>([\s\S]*?)<\/tr>/)[1];
  assert.match(tuition,/1550000 KZT за год, первый курс, граждане РК/);assert.doesNotMatch(tuition,/40000 KZT|Только жильё/);
  assert.match(residence,/40000 KZT в месяц/);assert.doesNotMatch(residence,/1550000 KZT|Только обучение/);
});
