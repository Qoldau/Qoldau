import {sourceLink} from '../utils/source-link.js';
import {loc,esc} from '../utils/catalog.js';

let profilesPromise, detailsPromise;
const words={
  ru:{about:'Об университете',history:'История',partners:'Партнёры и сотрудничество',founded:'Год основания',founder:'Основатель',named:'В честь кого назван',source:'Официальный источник',unknown:'Нет подтверждённых данных',missing:'Что требует уточнения',tariffs:'Опубликованные тарифы',tuition:'Обучение',housing:'Проживание',conditions:'Стоимость зависит от программы, года и категории. Сохраняем валюту и период официального тарифа.',deposit:'Возвратный депозит',period:{year:'за учебный год',month:'в месяц',day:'в сутки',semester:'за семестр',credit:'за кредит','10_months':'за 10 месяцев'},empty:'Подтверждённые сведения пока не внесены.',failed:'Не удалось загрузить историю. Обновите страницу или откройте официальный сайт.',partnerNote:'Перечислены опубликованные примеры сотрудничества. Доступность обмена и условия участия уточняйте отдельно.'},
  kk:{about:'Университет туралы',history:'Тарихы',partners:'Серіктестер және ынтымақтастық',founded:'Құрылған жылы',founder:'Құрылтайшы',named:'Кімнің құрметіне аталған',source:'Ресми дереккөз',unknown:'Расталған дерек жоқ',missing:'Нені нақтылау керек',tariffs:'Жарияланған тарифтер',tuition:'Оқу',housing:'Тұру',conditions:'Баға бағдарламаға, жылға және санатқа байланысты. Ресми тарифтің валютасы мен кезеңі сақталады.',deposit:'Қайтарылатын депозит',period:{year:'оқу жылына',month:'айына',day:'тәулігіне',semester:'семестрге',credit:'кредитке','10_months':'10 айға'},empty:'Расталған мәліметтер әзірге енгізілмеген.',failed:'Тарихты жүктеу мүмкін болмады. Бетті жаңартыңыз немесе ресми сайтты ашыңыз.',partnerNote:'Жарияланған ынтымақтастық мысалдары берілген. Алмасу мүмкіндігі мен қатысу шарттарын бөлек нақтылаңыз.'},
  en:{about:'About the university',history:'History',partners:'Partners and cooperation',founded:'Founded',founder:'Founder',named:'Namesake',source:'Official source',unknown:'No confirmed data yet',missing:'Details to confirm',tariffs:'Published fees',tuition:'Tuition',housing:'Housing',conditions:'Fees depend on the programme, year and category. Currency and period follow the official source.',deposit:'Refundable deposit',period:{year:'per academic year',month:'per month',day:'per day',semester:'per semester',credit:'per credit','10_months':'for 10 months'},empty:'Verified information has not been added yet.',failed:'History could not be loaded. Refresh the page or visit the official website.',partnerNote:'These are published examples of cooperation. Confirm current exchange availability and participation conditions separately.'}
};
const web=url=>/^https?:\/\//.test(url||'');
const originNote={ru:'Истоки института и открытие университета могут относиться к разным годам. Смотрите этапы и пояснения в истории.',kk:'Институттың басталуы мен университеттің ашылуы әр жылдарға сәйкес келуі мүмкін. Кезеңдер мен түсіндірмелерді тарихынан қараңыз.',en:'An earlier institute and the university may have different founding dates. See the timeline for the distinction.'};
const link=(url,label)=>web(url)?`<a class="text-button" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(label)}</a>`:'';
async function json(url){const r=await fetch(url);if(!r.ok)throw Error('Profile data unavailable');return r.json();}

export function profileMarkup(p,lang='ru'){
  const t=words[lang]||words.ru;
  const fact=(key,value)=>{
    const field={founded:'foundedYear',founder:'founder',named:'namedAfter'}[key],source=p.fieldSources?.[field];
    const text=value==null?'':loc(value,lang);
    return `<div><dt>${esc(t[key])}</dt><dd>${text?sourceLink(text,source?.sourceUrl,{title:source?.sourceTitle}):t.unknown}</dd></div>`;
  };
  return `<section class="catalog-section profile-about" id="uni-about"><span class="eyebrow">QOLDAU · ${esc(t.about)}</span><h2>${esc(t.about)}</h2><p class="profile-overview">${esc(loc(p.overview,lang))}</p><p class="data-note">${esc(originNote[lang]||originNote.ru)}</p><dl class="profile-facts">${fact('founded',p.foundedYear)}${fact('founder',p.founder)}${fact('named',p.namedAfter)}</dl></section><section class="catalog-section" id="uni-history"><h2>${esc(t.history)}</h2><div class="history-timeline">${[...(p.history||[])].sort((a,b)=>a.year-b.year).map((e,i)=>`<details class="history-event" ${i===0?'open':''}><summary><span class="history-year">${esc(e.year)}</span><span>${esc(loc(e.title,lang))}</span></summary><div class="history-content"><p>${sourceLink(loc(e.text,lang),e.sourceUrl,{title:e.sourceTitle})}</p></div></details>`).join('')||`<p class="muted">${t.empty}</p>`}</div></section><section class="catalog-section" id="uni-partners"><h2>${esc(t.partners)}</h2><p class="data-note">${t.partnerNote}</p><div class="partner-grid">${(p.partners||[]).map(e=>`<article class="partner-card"><h3>${sourceLink(e.name,e.sourceUrl,{title:e.sourceTitle})}</h3><p>${esc(loc(e.cooperation,lang))}</p></article>`).join('')||`<p class="muted">${t.empty}</p>`}</div>${p.missing?.length?`<details class="catalog-faq"><summary>${t.missing}</summary><ul>${p.missing.map(m=>`<li>${esc(loc(m.note,lang))}</li>`).join('')}</ul></details>`:''}</section>`;
}

export function tariffsMarkup(u,lang='ru'){
  const t=words[lang]||words.ru;
  const money=r=>`${new Intl.NumberFormat(lang==='kk'?'kk-KZ':lang==='en'?'en-US':'ru-RU').format(r.amount)} ${String(r.currency||'')}`;
  const group=(records,title)=>(records||[]).length?`<h3>${title}</h3><div class="tariff-grid">${records.map(r=>`<article class="tariff-card"><strong>${sourceLink(money(r),r.sourceUrl,{title:r.sourceTitle})}</strong><span>${esc(t.period[r.period]||r.period)} · ${esc(r.academicYear||r.year)}</span>${r.name?`<h4>${esc(loc(r.name,lang))}</h4>`:''}<p>${esc(loc(r.scope,lang))}</p>${(r.bbGroups?.length||r.programCodes?.length)?`<p class="tariff-codes">${[...(r.programCodes||[]),...(r.bbGroups||[])].map(esc).join(' · ')}</p>`:''}${r.address?`<p>${esc(loc(r.address,lang))}</p>`:''}${r.deposit?`<p>${t.deposit}: ${sourceLink(money(r.deposit),r.sourceUrl,{title:r.sourceTitle})}</p>`:''}</article>`).join('')}</div>`:'';
  if(!(u.tuitionRecords?.length||u.housingRecords?.length))return '';
  return `<section id="uni-tariffs" class="catalog-section"><h2>${t.tariffs}</h2><p class="data-note">${t.conditions}</p>${group(u.tuitionRecords,t.tuition)}${group(u.housingRecords,t.housing)}</section>`;
}

export async function mountUniversityProfile(id,lang){
  const host=document.querySelector('[data-profile-host]');if(!host)return;
  const t=words[lang]||words.ru;
  try{
    const data=await(profilesPromise??=json('/static/data/university_profiles.json'));
    if(!host.isConnected||host.dataset.profileHost!==id)return;
    const p=data.universities.find(x=>x.id===id);
    host.innerHTML=p?profileMarkup(p,lang):`<p class="data-note">${t.empty}</p>`;
    if(p)document.querySelector('.section-tabs')?.insertAdjacentHTML('afterbegin',`<a href="#uni-about">${t.about}</a><a href="#uni-history">${t.history}</a><a href="#uni-partners">${t.partners}</a>`);
  }catch{profilesPromise=undefined;if(host.isConnected)host.innerHTML=`<p class="data-note" role="status">${t.failed}</p>`;}
  try{
    const data=await(detailsPromise??=json('/static/data/university_details.json'));
    if(!host.isConnected)return;
    const detail=data.universities.find(x=>x.universityId===id);
    if(detail)document.querySelector('#uni-programs')?.insertAdjacentHTML('beforebegin',tariffsMarkup(detail,lang));
  }catch{detailsPromise=undefined;}
}
