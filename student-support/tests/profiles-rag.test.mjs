import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {retrieve,resolveSelection,guardAnswer,profileTopics} from '../hosting/rag.mjs';

const tr=text=>({ru:text,kk:text,en:text});
const source=url=>({sourceUrl:url,sourceTitle:'Official test source',checkedAt:'2026-12-02',verified:true});
const profile=id=>({id,foundedYear:1991,founder:null,namedAfter:tr('Иван Петров'),overview:tr('University history and sourced agreements.'),fieldSources:{foundedYear:source(`https://${id}.example.test/history`),founder:null,namedAfter:source(`https://${id}.example.test/history`)},history:[{year:2020,title:tr('Renaming'),text:tr('The university was renamed in 2020.'),...source(`https://${id}.example.test/history`)}],partners:[{name:'Oxford University',type:'university',cooperation:tr('A memorandum for research cooperation, not a guaranteed internship.'),...source(`https://${id}.example.test/partners`)}],missing:[{field:'founder',note:tr('A named founder is not documented.')} ]});
function data(){return{catalog:{cities:[{id:'test',name:tr('Test city')}],universities:['alpha','beta'].map(id=>({id,cityId:'test',shortName:id.toUpperCase(),name:tr(id.toUpperCase()),aliases:[],website:`https://${id}.example.test`,programs:[],faculties:[],dormitories:[],clubs:[]}))},details:[],profiles:[profile('alpha'),{...profile('beta'),foundedYear:1888,founder:tr('Мария Сидорова')}],faqFacts:[]};}
const ask=(message,lang='ru',DATA=data())=>retrieve(DATA,resolveSelection(DATA.catalog,message,'alpha','test'),message,lang);

for(const [question,topic,lang] of [
  ['Расскажи историю университета ALPHA','history','ru'],['ALPHA университетінің тарихын түсіндір','history','kk'],['Explain the history of ALPHA university','history','en'],
  ['Кто основал университет ALPHA?','founder','ru'],['Who founded ALPHA university?','founder','en'],['ALPHA университетінің негізін кім қалады?','founder','kk'],
  ['В честь кого назван университет ALPHA?','namedAfter','ru'],['Who is ALPHA university named after?','namedAfter','en'],['ALPHA университеті кімнің атына аталған?','namedAfter','kk'],
  ['С кем сотрудничает университет ALPHA?','partners','ru'],['ALPHA университетінің серіктестері кімдер?','partners','kk'],['Who are ALPHA university partners?','partners','en'],
  ['Расскажи историю вуза','history','ru'],['История ЖОО','history','ru'],['С кем сотрудничает этот вуз?','partners','ru'],
])test(`profile topic and university scope: ${question}`,()=>{const rag=ask(question,lang);assert.ok(profileTopics(question).has(topic));assert.equal(rag.profile_question,true);assert.ok(rag.profile_records.length);assert.ok(!rag.allowed_numbers.has('1888'));assert.ok(rag.sources.every(s=>s.university_id==='alpha'));});

for(const [answer,expected]of[
  ['Университет основан в 1991 году.',true],['The university was founded in 1991.',true],['Университет 1991 жылы құрылған.',true],
  ['Университет основан в 2020 году.',false],['The university was founded in 2020.',false],['Университет 2020 жылы құрылған.',false],['В 2020 году университет переименован.',true],
  ['Основатель не установлен в проверенных источниках.',true],['The founder is not documented.',true],['Негізін қалаушы туралы дерек жоқ.',true],
  ['Основатель — Иван Петров.',false],['The university was founded by Ivan Petrov.',false],['Его основал Иван Петров.',false],
  ['Основатель неизвестен, но его основал Иван Петров.',false],['Позднее здесь работала Ada Lovelace.',false],
  ['Университет назван в честь Ивана Петрова.',true],['Университет назван в честь Марии Сидоровой.',false],
])test(`founding guard: ${answer}`,()=>assert.equal(guardAnswer(answer,ask('История и основатель университета ALPHA')),expected));

for(const [answer,expected]of[
  ['Партнёр — Oxford University. Есть меморандум о сотрудничестве.',true],['Oxford University is a partner for research cooperation.',true],
  ['Oxford University даёт гарантированную стажировку.',false],['Oxford University provides a guaranteed internship through this partnership.',false],
  ['С Oxford University действует двойной диплом.',false],['The partnership with Oxford University provides a double degree.',false],
  ['Партнёр — MIT.',false],['The university cooperates with Google.',false],
  ['With Oxford University there is research cooperation.',true],['The memorandum does not mean a double degree with Oxford University.',true],
])test(`partnership guard: ${answer}`,()=>assert.equal(guardAnswer(answer,ask('Партнёры университета ALPHA и сотрудничество')),expected));

test('old DATA without profiles still works and cannot invent a founder',()=>{const DATA=data();delete DATA.profiles;const rag=ask('Основатель университета ALPHA?','ru',DATA);assert.deepEqual(rag.profile_records,[]);assert.equal(guardAnswer('Основатель не установлен.',rag),true);assert.equal(guardAnswer('Основатель — Иван Петров.',rag),false);});
test('unverified profile fields fail closed',()=>{const DATA=data();DATA.profiles[0].fieldSources.foundedYear.verified=false;const rag=ask('Когда основан университет ALPHA?','ru',DATA);assert.equal(rag.profile_records.find(r=>r.field==='foundedYear').value,null);assert.equal(guardAnswer('Университет основан в 1991 году.',rag),false);});
test('profile evidence wins over irrelevant details and never truncates profile JSON',()=>{const DATA=data();DATA.details=[{universityId:'alpha',sections:Array.from({length:20},(_,i)=>({id:'fees-'+i,title:tr('History'),text:tr('history '.repeat(500)),...source('https://alpha.example.test/fees')}))}];const rag=ask('History of ALPHA university','en',DATA);assert.match(rag.sources[0].title,/Official/);for(const f of rag.context.matchAll(/\{"kind":"profile_[^\n]+/g))assert.doesNotThrow(()=>JSON.parse(f[0]));});
test('general history education does not receive profiles',()=>{const rag=ask('Explain the history of Kazakhstan','en');assert.equal(rag.site_question,false);assert.equal(rag.profile_question,false);});
for(const message of ['Названия клубов университета ALPHA','На каком основании поступают в университет ALPHA?','Исторический факультет ALPHA: документы'])test(`ordinary topic does not become profile request: ${message}`,()=>assert.equal(ask(message).profile_question,false));
test('double-degree proof stays with its named partner',()=>{const DATA=data();DATA.profiles[0].partners.push({name:'Reading University',type:'university',cooperation:tr('A double degree programme'),...source('https://alpha.example.test/reading')});const rag=ask('Партнёры университета ALPHA и двойные дипломы','ru',DATA);assert.equal(guardAnswer('С Oxford University есть двойной диплом.',rag),false);assert.equal(guardAnswer('С Reading University есть двойной диплом.',rag),true);});
for(const[uid,answer,expected]of[
  ['karu','Университет основан в 1972 году.',true],['karu','Институт основан в 1938 году, университет открыт в 1972 году.',true],['karu','Университет основан в 1992 году.',false],['karu','Институт основан в 1972 году.',false],
  ['zhubanov','Педагогический институт основан в 1966 году.',true],['zhubanov','Региональный университет создан в 2013 году в результате слияния.',true],['zhubanov','Университет создан в 1990 году.',false],
])test(`real institutional history stages: ${uid}: ${answer}`,()=>{
  const catalog=JSON.parse(fs.readFileSync(new URL('../data/catalog.json',import.meta.url))),profiles=JSON.parse(fs.readFileSync(new URL('../data/university_profiles_north.json',import.meta.url))).universities;
  const message='История университета: когда основан, открыт и преобразован?',selection=resolveSelection(catalog,message,uid);
  const rag=retrieve({catalog,profiles,details:[],faqFacts:[]},selection,message,'ru');assert.equal(guardAnswer(answer,rag),expected);
});
for(const[uid,message,answer,expected]of[
  ['nu','Партнеры NU','NU cooperates with MIT.',false],['nu','Who founded NU?','NU was founded by the Government of the Republic of Kazakhstan.',true],
  ['aiu','Who founded AIU?','AIU was founded by the International Science Complex “ASTANA”.',true],
  ['karu','Основатель KarU','Евней Букетов основал учительский институт в 1938 году.',false],
  ['karu','История KarU','Университет получил имя Букетова в 1972 году.',false],['karu','Когда KarU получил имя Букетова?','Имя Букетова присвоено в 1992 году.',true],
  ['karu','Партнеры KarU','С Liaoning Petrochemical University уже открыта совместная лаборатория.',false],['karu','Партнеры KarU','С Liaoning Petrochemical University обсуждается возможность совместной лаборатории.',true],
])test(`real profile qualifier: ${uid}: ${answer}`,()=>{
  const catalog=JSON.parse(fs.readFileSync(new URL('../data/catalog.json',import.meta.url))),profiles=['north','south'].flatMap(part=>JSON.parse(fs.readFileSync(new URL(`../data/university_profiles_${part}.json`,import.meta.url))).universities);
  const rag=retrieve({catalog,profiles,details:[],faqFacts:[]},resolveSelection(catalog,message,uid),message,message.startsWith('Who')?'en':'ru');assert.equal(rag.site_question,true);assert.equal(rag.profile_question,true);assert.equal(guardAnswer(answer,rag),expected);
});

const liveCases=JSON.parse(fs.readFileSync(new URL('./fixtures/profiles_live_answers.json',import.meta.url)));
function realLiveRag(c){
  const catalog=JSON.parse(fs.readFileSync(new URL('../data/catalog.json',import.meta.url)));
  const profiles=['north','south'].flatMap(part=>JSON.parse(fs.readFileSync(new URL(`../data/university_profiles_${part}.json`,import.meta.url))).universities);
  const details=['north','south'].flatMap(part=>JSON.parse(fs.readFileSync(new URL(`../data/university_details_${part}.json`,import.meta.url))).universities);
  return retrieve({catalog,profiles,details,faqFacts:[]},resolveSelection(catalog,c.question,c.university_id),c.question,c.lang);
}
for(const c of liveCases)test(`captured live response without provider call: ${c.id}`,()=>assert.equal(guardAnswer(c.answer,realLiveRag(c)),c.valid??true));
for(const[index,old,replacement]of[
  [0,'National Laboratory Astana','National Laboratory Atlantis'],
  [0,'Lawrence Berkeley National Laboratory','Massachusetts Institute of Technology'],
  [1,'1992 год','1972 год'],[1,'Евнея Арыстановича Букетова','Ивана Ивановича Петрова'],
  [2,'Anar Bazarovna Myrzagalieva','Aidar Bazarovna Myrzagalieva'],
  [2,'Anar Bazarovna Myrzagalieva','Anar Bazarovna Myrzakhaliyeva'],
  [2,'Anar Bazarovna Myrzagalieva','Waqar Ahmad'],
])test(`live response still rejects unsourced change: ${replacement}`,()=>{const c=liveCases[index];assert.ok(c.answer.includes(old));assert.equal(guardAnswer(c.answer.replaceAll(old,replacement),realLiveRag(c)),false);});
for(const[answer,expected]of[['Professor Ivan Petrov.',true],['Professor Ivan Sidorov.',false],['Professor Ivon Petrov.',false]])test(`transliteration keeps a complete sourced staff identity: ${answer}`,()=>{
  const DATA=data();DATA.details=[{universityId:'alpha',staff:['Иван Петров','Пётр Сидоров'].map(name=>({name,role:tr('Professor'),department:tr('Teaching'),sourceUrl:'https://alpha.example.test/staff'}))}];
  assert.equal(guardAnswer(answer,ask('История университета ALPHA и преподаватели','en',DATA)),expected);
});
for(const surname of ['Гумиленконың','гумиленконың','Гумилевовтің','Гумилевтіңтің','Пушкиннің'])test(`Kazakh genitive requires the complete known name and one suffix: ${surname}`,()=>{
  const c=liveCases.find(c=>c.id==='enu_namesake_kazakh');assert.equal(guardAnswer(c.answer.replace('Гумилевтің',surname),realLiveRag(c)),false);
});
for(const[question,answer,expected]of[
  ['История и основатель университета ALPHA','Юридический учредитель остаётся неизвестным.',true],
  ['История и основатель университета ALPHA',"The founder's identity awaits official confirmation.",true],
  ['История и основатель университета ALPHA',"The founder's identity is still under review.",true],
  ['История университета ALPHA','### University History\nSee Academic Calendar.',true],
  ['История университета ALPHA','Published Student Resource Library.',true],
  ['История университета ALPHA','### Official Sources\nStudent Guide and Academic Calendar.',true],
  ['Основатель университета ALPHA','Основатель — Иван Петров.',false],
  ['Основатель университета ALPHA','Founder:\nJohn Doe',false],
  ['Основатель университета ALPHA','The founder is a private association.',false],
  ['История университета ALPHA','John Doe worked at this university.',false],
  ['История университета ALPHA','John Doe — Rector.',false],
  ['История университета ALPHA','The current rector of ALPHA is John Doe.',false],
  ['Кто преподаватель университета ALPHA?','### Official Staff Directory\nSee Academic Calendar.',true],
  ['Кто преподаватель университета ALPHA?','[Student Resource Library](https://alpha.example.test)',true],
  ['Кто преподаватель университета ALPHA?','John Doe',false],
  ['Партнеры университета ALPHA','Partners:\n- Oxford University\n- MIT',false],
  ['История и основатель университета ALPHA','The founder is unknown. The university was founded in 2020.',false],
])test(`assertion scope, not arbitrary Title Case: ${answer}`,()=>assert.equal(guardAnswer(answer,ask(question)),expected));
for(const[id,old,replacement,expected]of[
  ['aiu_reverse_role_1','Ainar Bazarovna','Anar Bazarovna',true],
  ['aiu_reverse_role_2','Anar Bazarovna','Ainar Bazarovna',false],
  ['aiu_reverse_role_3','Anar Bazarovna','Ainar Bazarovna',false],
])test(`reverse role attribution preserves the source name: ${id}`,()=>{const c=liveCases.find(c=>c.id===id);assert.ok(c.answer.includes(old));assert.equal(guardAnswer(c.answer.replaceAll(old,replacement),realLiveRag(c)),expected);});
