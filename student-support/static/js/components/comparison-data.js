import {esc,loc} from '../utils/catalog.js';
import {sourceLink} from '../utils/source-link.js';

const copy={
  ru:{unknown:'Нет подтверждённых данных',overview:'О вузе',city:'Город',founded:'Основание и история',founder:'Учредитель',named:'В честь кого назван',programmes:'Образовательные программы',fees:'Опубликованная стоимость',grants:'Исторические баллы на грант',housing:'Жильё и заселение',clubs:'Клубы и студенческая жизнь',staff:'Публичные преподаватели и сотрудники',faculties:'Факультеты и школы',campuses:'Кампусы и корпуса',admissions:'Поступление и документы',resources:'Полезные официальные страницы',contacts:'Адрес и контакты',statistics:'Датированная численность',partners:'Партнёрства',quality:'Проверка и пробелы',show:'Ещё',conditions:'Условия',yearUnknown:'Год не указан',deposit:'Депозит',refundable:'возвратный',instalment:'Ежемесячный платёж',website:'Официальный сайт',unverified:'Требует проверки',general:'Общий конкурс',rural:'Сельская квота',checked:'Проверено',origin:'Истоки института и открытие университета могут относиться к разным годам.',unmapped:'Связь с выбранной группой ББ не подтверждена; показаны собственные условия тарифа.',period:{year:'за учебный год',month:'в месяц',day:'в сутки',semester:'за семестр',credit:'за кредит','10_months':'за 10 месяцев'}},
  kk:{unknown:'Расталған мәлімет жоқ',overview:'ЖОО туралы',city:'Қала',founded:'Құрылуы және тарихы',founder:'Құрылтайшы',named:'Кімнің құрметіне аталған',programmes:'Білім беру бағдарламалары',fees:'Жарияланған оқу ақысы',grants:'Грантқа өткен тарихи балдар',housing:'Тұру және орналасу',clubs:'Клубтар және студенттік өмір',staff:'Ашық жарияланған оқытушылар мен қызметкерлер',faculties:'Факультеттер мен мектептер',campuses:'Кампустар мен ғимараттар',admissions:'Қабылдау және құжаттар',resources:'Пайдалы ресми беттер',contacts:'Мекенжай және байланыс',statistics:'Жылы көрсетілген студент саны',partners:'Серіктестік',quality:'Тексеру және жетіспейтін мәлімет',show:'Тағы',conditions:'Шарттар',yearUnknown:'Жылы көрсетілмеген',deposit:'Депозит',refundable:'қайтарылатын',instalment:'Ай сайынғы төлем',website:'Ресми сайт',unverified:'Тексеру қажет',general:'Жалпы конкурс',rural:'Ауыл квотасы',checked:'Тексерілген',origin:'Институттың басталуы мен университеттің ашылуы әр жылға сәйкес келуі мүмкін.',unmapped:'Таңдалған ББ тобымен байланысы расталмаған; тарифтің өз шарттары көрсетілген.',period:{year:'оқу жылына',month:'айына',day:'тәулігіне',semester:'семестрге',credit:'кредитке','10_months':'10 айға'}}
};
const words=lang=>copy[lang]||copy.ru;
const text=(v,lang)=>esc(loc(v,lang));
const source=(value,url)=>sourceLink(String(value??''),url);
const unique=items=>[...new Map(items.map(x=>[JSON.stringify(x),x])).values()];
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;

export function normalizedCompareIds(ids,universities){
  const known=new Set(universities.map(u=>u.id));
  return Array.isArray(ids)?[...new Set(ids.filter(id=>typeof id==='string'&&known.has(id)))].slice(0,3):[];
}

export function tariffLabel(record,lang='ru'){
  const t=words(lang);
  if(!positive(record?.amount)||!record.currency||!record.period)return null;
  const amount=new Intl.NumberFormat(lang==='kk'?'kk-KZ':'ru-RU',{maximumFractionDigits:2}).format(record.amount);
  return `${amount} ${record.currency} · ${t.period[record.period]||record.period} · ${record.academicYear||record.year||t.yearUnknown}`;
}

export function tariffMatchesGroup(record,university,group){
  if(!group)return true;
  if(record.bbGroups?.length)return record.bbGroups.includes(group);
  if(record.programCodes?.length){const mapped=(university.programs||[]).filter(p=>p.bbGroup&&record.programCodes.includes(p.code));return mapped.length?mapped.some(p=>p.bbGroup===group):null;}
  return null;
}

function fold(items,lang,limit=3){
  const rows=items.filter(Boolean);
  if(!rows.length)return '';
  const list=values=>`<ul class="comparison-facts">${values.map(v=>`<li>${v}</li>`).join('')}</ul>`;
  return list(rows.slice(0,limit))+(rows.length>limit?`<details class="comparison-more"><summary>${words(lang).show}: ${rows.length-limit}</summary>${list(rows.slice(limit))}</details>`:'');
}

export function tariffMarkup(record,lang='ru',{unmapped=false}={}){
  const t=words(lang),label=tariffLabel(record,lang);
  if(!label)return '';
  const secondary=(key,title)=>{
    const value=record[key];
    return positive(value?.amount)&&value.currency?`<p>${title}: ${source(`${new Intl.NumberFormat(lang==='kk'?'kk-KZ':'ru-RU').format(value.amount)} ${value.currency}`,record.sourceUrl)}${key==='deposit'&&value.refundable?` · ${t.refundable}`:''}</p>`:'';
  };
  return `<strong>${source(label,record.sourceUrl)}</strong>${record.verified===false?` <span class="comparison-note">${t.unverified}</span>`:''}${record.name?`<p>${source(loc(record.name,lang),record.sourceUrl)}</p>`:''}${record.address?`<p>${source(loc(record.address,lang),record.sourceUrl)}</p>`:''}<p>${text(record.scope,lang)}</p>${record.bbGroups?.length||record.programCodes?.length?`<p class="comparison-codes">${[...(record.programCodes||[]),...(record.bbGroups||[])].map(esc).join(' · ')}</p>`:''}${secondary('deposit',t.deposit)}${secondary('monthlyInstalment',t.instalment)}${unmapped?`<p class="comparison-note">${t.unmapped}</p>`:''}`;
}

const housingSectionPattern=/dorm|hous|residen|accommod|общеж|жатақ|жатак|заселен|прожив|тұру|туру/i;
function sectionFacts(detail,pattern,lang,exclude=null){
  return (detail?.sections||[]).filter(s=>{const metadata=[s.id,...Object.values(s.title||{})].join(' ');return pattern.test(metadata)&&(!exclude||!exclude.test(metadata));}).map(s=>`<strong>${source(loc(s.title,lang),s.sourceUrl)}</strong><p>${text(s.text,lang)}</p>${s.sourceDate?`<p class="comparison-note">${esc(s.sourceDate)}</p>`:''}`);
}

function namedFacts(items,lang){
  return (items||[]).map(x=>`${source(loc(x.name,lang),x.sourceUrl)}${x.address?`<p>${source(loc(x.address,lang),x.sourceUrl)}</p>`:''}`);
}

function feeFacts(u,detail,lang,group){
  const records=(detail?.tuitionRecords||[]).filter(r=>tariffMatchesGroup(r,u,group)!==false);
  const typed=records.map(r=>tariffMarkup(r,lang,{unmapped:Boolean(group&&tariffMatchesGroup(r,u,group)===null)}));
  const catalogue=(u.programs||[]).filter(p=>(!group||p.bbGroup===group)&&positive(p.tuition?.amount)).map(p=>`${source(loc(p.name,lang),p.tuition.sourceUrl)}<div>${tariffMarkup({...p.tuition,scope:{},programCodes:p.code?[p.code]:[],bbGroups:p.bbGroup?[p.bbGroup]:[]},lang)}</div>`);
  return fold([...typed,...catalogue,...sectionFacts(detail,/fees|tuition|тариф|стоимост|оқу ақы|оку ақы/i,lang,housingSectionPattern)],lang,2);
}

function housingFacts(u,detail,lang){
  const t=words(lang);
  const catalogue=(u.dormitories||[]).map(d=>`${source(loc(d.name,lang),d.sourceUrl)}${d.address?`<p>${source(loc(d.address,lang),d.sourceUrl)}</p>`:''}${tariffLabel(d.price,lang)?`<div>${tariffMarkup({...d.price,scope:{}},lang)}</div>`:''}`);
  return fold([...(detail?.housingRecords||[]).map(r=>tariffMarkup(r,lang)),...catalogue,...sectionFacts(detail,housingSectionPattern,lang)],lang,2)||`<span class="comparison-unknown">${t.unknown}</span>`;
}

export function richComparisonTable(rows,lang='ru',{details=[],profiles=[],cities=[],group=''}={}){
  const t=words(lang),detailFor=id=>details.find(d=>d.universityId===id)||{},profileFor=id=>profiles.find(p=>p.id===id)||{};
  const programs=u=>(u.programs||[]).filter(p=>!group||p.bbGroup===group);
  const facts=[
    ['overview',u=>{const p=profileFor(u.id),value=loc(p.overview||u.description,lang);return value?source(value,u.website):'';}],
    ['city',u=>text(cities.find(c=>c.id===u.cityId)?.name||u.cityId,lang)],
    ['founded',u=>{const p=profileFor(u.id);return `${p.foundedYear!=null?`<strong>${source(p.foundedYear,p.fieldSources?.foundedYear?.sourceUrl)}</strong><p class="comparison-note">${t.origin}</p>`:''}${fold([...(p.history||[])].sort((a,b)=>a.year-b.year).map(h=>`${source(`${h.year} · ${loc(h.title,lang)}`,h.sourceUrl)}<p>${text(h.text,lang)}</p>`),lang,2)}`;}],
    ['founder',u=>{const p=profileFor(u.id);return p.founder?source(loc(p.founder,lang),p.fieldSources?.founder?.sourceUrl):'';}],
    ['named',u=>{const p=profileFor(u.id);return p.namedAfter?source(loc(p.namedAfter,lang),p.fieldSources?.namedAfter?.sourceUrl):'';}],
    ['programmes',u=>fold(programs(u).map(p=>`${source(loc(p.name,lang),p.tuition?.sourceUrl||u.website)}<p class="comparison-codes">${[p.code,p.bbGroup].filter(Boolean).map(esc).join(' · ')}</p>`),lang,4)],
    ['fees',u=>feeFacts(u,detailFor(u.id),lang,group)],
    ['grants',u=>fold(programs(u).filter(p=>p.grant?.score!=null).map(p=>`${source(loc(p.name,lang),p.grant.sourceUrl)}<p><strong>${source(`${p.grant.score} · ${p.grant.year??t.yearUnknown}`,p.grant.sourceUrl)}</strong> · ${p.grant.quota==='rural'?t.rural:t.general}${p.grant.verified===false?` · ${t.unverified}`:''}</p>`),lang)],
    ['housing',u=>housingFacts(u,detailFor(u.id),lang)],
    ['clubs',u=>fold([...namedFacts(u.clubs,lang),...sectionFacts(detailFor(u.id),/club|student.life|студент.*жизн|клуб/i,lang)],lang)],
    ['staff',u=>fold((detailFor(u.id).staff||[]).map(p=>`${source(p.name,p.profileUrl||p.sourceUrl)}<p>${text(p.role,lang)}</p><p>${text(p.department,lang)}</p>`),lang,3)],
    ['faculties',u=>fold(namedFacts(u.faculties,lang),lang,3)],
    ['campuses',u=>fold(namedFacts(u.buildings,lang),lang,3)],
    ['admissions',u=>fold(sectionFacts(detailFor(u.id),/admission|document|поступ|қабыл|кабыл|құжат|кужат/i,lang),lang,2)],
    ['resources',u=>fold(unique(detailFor(u.id).resources||[]).map(r=>source(loc(r.title,lang),r.url)),lang,4)],
    ['statistics',u=>fold((detailFor(u.id).statistics||[]).filter(s=>s.value!=null).map(s=>`${source(`${s.value} · ${s.year??t.yearUnknown}`,s.sourceUrl)}<p>${text(s.scope,lang)}</p>`),lang)],
    ['partners',u=>fold((profileFor(u.id).partners||[]).map(p=>`${source(p.name,p.sourceUrl)}<p>${text(p.cooperation,lang)}</p>`),lang,2)],
    ['contacts',u=>`${loc(u.address,lang)?`<p>${source(loc(u.address,lang),u.contacts?.sourceUrl||u.website)}</p>`:''}${(u.contacts?.phones||[]).map(p=>`<a href="tel:${esc(p.replace(/[^+\d]/g,''))}">${esc(p)}</a>`).join('<br>')}${(u.contacts?.emails||[]).map(e=>`<p><a href="mailto:${esc(e)}">${esc(e)}</a></p>`).join('')}<p>${source(t.website,u.website)}</p>`],
    ['quality',u=>`${u.verification?.checkedAt?`<p>${t.checked}: ${esc(u.verification.checkedAt)}</p>`:''}${loc(u.verification?.notes,lang)?`<p>${text(u.verification.notes,lang)}</p>`:''}${fold([...(detailFor(u.id).missing||[]).map(m=>text(m,lang)),...(profileFor(u.id).missing||[]).map(m=>text(m.note,lang))],lang,2)}`]
  ];
  return `<div class="table-scroll compare-scroll rich-comparison"><table class="compare-table"><caption class="sr-only">${lang==='kk'?'Таңдалған университеттерді салыстыру':'Сравнение выбранных университетов'}</caption><thead><tr><th scope="col">${lang==='kk'?'Көрсеткіш':'Показатель'}</th>${rows.map(u=>`<th scope="col"><a href="/university?id=${esc(u.id)}" data-route>${esc(u.shortName)}</a></th>`).join('')}</tr></thead><tbody>${facts.map(([key,render])=>`<tr><th scope="row">${t[key]}</th>${rows.map(u=>`<td>${render(u)||`<span class="comparison-unknown">${t.unknown}</span>`}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

let assetsPromise;
export const comparisonAssets={details:[],profiles:[]};
export async function loadComparisonAssets(){
  return assetsPromise??=(async()=>{
    const results=await Promise.allSettled(['/static/data/university_details.json','/static/data/university_profiles.json'].map(async url=>{const r=await fetch(url);if(!r.ok)throw Error('Comparison data unavailable');const d=await r.json();if(!Array.isArray(d.universities))throw Error('Invalid comparison data');return d.universities;}));
    results.forEach((r,i)=>{if(r.status==='fulfilled')comparisonAssets[i?'profiles':'details']=r.value;});
    if(results.some(r=>r.status==='rejected'))assetsPromise=undefined;
    return {data:comparisonAssets,complete:results.every(r=>r.status==='fulfilled')};
  })();
}
