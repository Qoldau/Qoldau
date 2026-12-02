import test from 'node:test';
import assert from 'node:assert/strict';
import {profileMarkup,tariffsMarkup} from '../static/js/components/university-profile.js';
const source={sourceUrl:'https://example.edu/history'};
test('profile keeps predecessor and reorganisation dates separate and identifies unknown founder',()=>{
  const html=profileMarkup({foundedYear:1935,founder:null,namedAfter:{ru:'Учёный'},fieldSources:{foundedYear:source},overview:{ru:'История'},history:[{year:2020,title:{ru:'Преобразование'},text:{ru:'Новый статус'},...source},{year:1935,title:{ru:'Основание'},text:{ru:'Открыт институт'},...source}],partners:[],missing:[]});
  assert.ok(html.indexOf('history-year">1935')<html.indexOf('history-year">2020'));
  assert.match(html,/Основатель<\/dt><dd>Нет подтверждённых данных/);
  assert.match(html,/>1935<\/a>/);
  assert.match(html,/https:\/\/example.edu\/history/);
});
test('profile safely escapes external names and translates Kazakh labels',()=>{
  const html=profileMarkup({overview:{kk:'Қазақша'},history:[],partners:[{name:'<script>x</script>',cooperation:{kk:'Ынтымақтастық'},sourceUrl:'javascript:alert(1)'}]},'kk');
  assert.match(html,/Құрылған жылы/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|javascript:/);
});
test('fees retain USD currency and a ten month housing period with a separate deposit',()=>{
  const html=tariffsMarkup({tuitionRecords:[{amount:15000,currency:'USD',period:'year',academicYear:'2026-2027',scope:{ru:'Бакалавриат'},...source}],housingRecords:[{amount:450000,currency:'KZT',period:'10_months',year:2026,scope:{ru:'Комната'},deposit:{amount:45000,currency:'KZT'},...source}]});
  const text=html.replace(/<[^>]*>/g,'');
  assert.match(text,/15[^\d]000 USD/);assert.match(text,/за 10 месяцев/);assert.match(text,/2026-2027/);assert.match(text,/Возвратный депозит: 45[^\d]000 KZT/);assert.doesNotMatch(text,/15[^\d]000 KZT/);
  assert.match(html,/>15[^\d]000 USD<\/a>/);
});
test('a shared citizenship label does not hide distinct programme groups',()=>{
  const html=tariffsMarkup({tuitionRecords:[{amount:1000000,currency:'KZT',period:'year',year:2026,scope:{ru:'Граждане РК, 1 курс'},bbGroups:['B057'],programCodes:['6B06101'],...source}]});
  assert.match(html,/B057/);assert.match(html,/6B06101/);
});
