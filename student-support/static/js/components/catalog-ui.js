import {
  getCatalog,
  catalog,
  cities,
  universities,
  university,
  city,
  context,
  selectContext,
  loc,
  esc,
  priceText,
  knownThresholds,
  grantGroupsFor,
} from "../utils/catalog.js";
import { grantPage, grantPercent, mountGrantUI } from "../grant-ui.js";
import {programmeChoices,resolveProgrammeChoice} from './grant-programmes.js';
import {comparisonAssets,loadComparisonAssets,normalizedCompareIds,richComparisonTable} from './comparison-data.js';
import {sourceLink} from '../utils/source-link.js';
const copy = {
  ru: {
    cities: "Города",
    universities: "Университеты",
    university: "Университет",
    city: "Город",
    compare: "Сравнение",
    choose: "Выберите свой университет",
    intro: "Поступление начинается с ясности.",
    subtitle:
      "Найдите университет, сравните условия и задайте вопрос помощнику. Всё важное — в одном месте.",
    catalog: "Каталог университетов",
    allCities: "Все города",
    all: "Все университеты",
    open: "О вузе",
    ask: "Спросить помощника",
    grant: "Оценить грант",
    website: "Официальный сайт",
    more: "Подробнее",
    selected: "Ваш университет",
    search: "Поиск по названию или направлению",
    faculties: "Факультеты и школы",
    programs: "Программы и стоимость",
    dorms: "Общежития",
    clubs: "Студенческая жизнь",
    buildings: "Кампус и корпуса",
    contacts: "Адрес и контакты",
    sources: "Источники и проверка",
    faq: "Частые вопросы",
    unknown: "Нет подтверждённых данных",
    noData: "Нет подтверждённых данных в каталоге.",
    addCompare: "Добавить к сравнению",
    removeCompare: "Убрать из сравнения",
    compareHint:
      "Выберите от двух до трёх университетов. Сопоставляйте одну программу, год и категорию конкурса.",
    program: "Программа / группа ББ",
    tuition: "Стоимость обучения",
    threshold: "Исторический балл на грант",
    year: "Год",
    quota: "Конкурс",
    general: "Общий",
    rural: "Сельская квота",
    comparisonNote:
      "Минимальный порог допуска не равен проходному баллу на грант. Отсутствие данных не означает отсутствие программы или общежития.",
    date: "Проверка источников",
    directoryNote:
      "Цены и условия зависят от программы и года. Подтверждайте их в приёмной комиссии.",
    viewCity: "Все вузы города",
    noResults: "Ничего не найдено. Измените запрос.",
    whyTitle: "Помогаем принять следующий шаг",
    why1: "Выберите направление",
    why1Copy:
      "Программы, контакты и условия поступления из открытых источников.",
    why2: "Сравните условия",
    why2Copy: "Смотрите стоимость, исторические баллы и общежития рядом.",
    why3: "Задайте свой вопрос",
    why3Copy: "Помощник учитывает выбранный вуз и честно отмечает пробелы.",
    popular: "С чего начать",
    qa1: "Какие университеты есть в моём городе?",
    qa2: "Где есть общежитие?",
    qa3: "Как оценить шансы на грант?",
    qa4: "Как сравнить стоимость обучения?",
    missingForecast: "Недостаточно истории конкурса для прогноза",
    missingForecastCopy:
      "Мы не подставляем данные другого вуза. Посмотрите опубликованные условия и уточните их в приёмной комиссии.",
    recommendations: "Что ещё рассмотреть",
    recCopy:
      "Только направления с опубликованными историческими порогами той же группы ББ, категории и года. Это ориентир, а не гарантия.",
    coverage: "Покрытие каталога",
    available: "Есть сведения",
    none: "Нет подтверждённых сведений",
    priceYear: "Тариф и учебный год",
    conditions: "Условия и ограничения",
    verified: "Источник проверен",
    unverified: "Требует проверки",
    neutral: "Независимый помощник для студентов",
    support: "Помощь с выбором вуза",
    compareAtLeast: "Добавьте ещё один университет",
    limit: "Для сравнения можно выбрать до трёх вузов.",
  },
  kk: {
    cities: "Қалалар",
    universities: "Университеттер",
    university: "Университет",
    city: "Қала",
    compare: "Салыстыру",
    choose: "Өз университетіңізді таңдаңыз",
    intro: "Оқуға түсуді саналы таңдаудан бастаңыз.",
    subtitle:
      "Университетті тауып, шарттарын салыстырыңыз және көмекшіге сұрақ қойыңыз. Маңызды ақпарат бір жерде.",
    catalog: "Университеттер каталогы",
    allCities: "Барлық қалалар",
    all: "Барлық университеттер",
    open: "ЖОО туралы",
    ask: "Көмекшіге сұрақ қою",
    grant: "Грантты бағалау",
    website: "Ресми сайт",
    more: "Толығырақ",
    selected: "Сіздің университетіңіз",
    search: "Атауы немесе бағыты бойынша іздеу",
    faculties: "Факультеттер мен мектептер",
    programs: "Бағдарламалар мен оқу ақысы",
    dorms: "Жатақханалар",
    clubs: "Студенттік өмір",
    buildings: "Кампус пен ғимараттар",
    contacts: "Мекенжай және байланыс",
    sources: "Дереккөздер мен тексеру",
    faq: "Жиі қойылатын сұрақтар",
    unknown: "Расталған мәлімет жоқ",
    noData: "Каталогта расталған мәлімет жоқ.",
    addCompare: "Салыстыруға қосу",
    removeCompare: "Салыстырудан алу",
    compareHint:
      "Екі немесе үш университетті таңдаңыз. Бірдей бағдарлама, жыл және конкурс санатын салыстырыңыз.",
    program: "Бағдарлама / ББ тобы",
    tuition: "Оқу ақысы",
    threshold: "Грантқа өткен тарихи балл",
    year: "Жыл",
    quota: "Конкурс",
    general: "Жалпы",
    rural: "Ауыл квотасы",
    comparisonNote:
      "Конкурсқа қатысу шегі грантқа өту балына тең емес. Деректің болмауы бағдарлама не жатақхана жоқ дегенді білдірмейді.",
    date: "Дереккөзді тексеру",
    directoryNote:
      "Баға мен шарттар бағдарламаға және жылға байланысты. Қабылдау комиссиясынан растаңыз.",
    viewCity: "Қаладағы барлық ЖОО",
    noResults: "Ештеңе табылмады. Сұрауды өзгертіңіз.",
    whyTitle: "Келесі қадамды таңдауға көмектесеміз",
    why1: "Бағытты таңдаңыз",
    why1Copy:
      "Ашық дереккөздердегі бағдарламалар, байланыс деректері және қабылдау шарттары.",
    why2: "Шарттарды салыстырыңыз",
    why2Copy: "Оқу ақысын, тарихи балдарды және жатақханаларды бірге қараңыз.",
    why3: "Сұрақ қойыңыз",
    why3Copy:
      "Көмекші таңдалған ЖОО-ны ескеріп, жетіспейтін ақпаратты ашық көрсетеді.",
    popular: "Неден бастауға болады",
    qa1: "Менің қаламда қандай университеттер бар?",
    qa2: "Қайда жатақхана бар?",
    qa3: "Грант алу мүмкіндігін қалай бағалаймын?",
    qa4: "Оқу ақысын қалай салыстырамын?",
    missingForecast: "Болжамға конкурс тарихы жеткіліксіз",
    missingForecastCopy:
      "Басқа ЖОО-ның деректерін қолданбаймыз. Жарияланған шарттарды қарап, қабылдау комиссиясынан нақтылаңыз.",
    recommendations: "Басқа қандай бағыттарды қарастыруға болады",
    recCopy:
      "Тек ББ тобы, санаты және жылы бірдей жарияланған тарихи шектер. Бұл бағдар ғана, кепілдік емес.",
    coverage: "Каталогтағы қамту",
    available: "Мәлімет бар",
    none: "Расталған мәлімет жоқ",
    priceYear: "Тариф және оқу жылы",
    conditions: "Шарттар мен шектеулер",
    verified: "Дереккөз тексерілген",
    unverified: "Тексеру қажет",
    neutral: "Студенттерге арналған тәуелсіз көмекші",
    support: "ЖОО таңдауға көмек",
    compareAtLeast: "Тағы бір университетті қосыңыз",
    limit: "Үш университетке дейін салыстыруға болады.",
  },
};
export const ui = (lang = "ru") => copy[lang] || copy.ru;
const link = (url, label, cls = "text-button") => sourceLink(label,url,{className:cls});
const external = (u, t) => link(u.website, t.website);
const art = (kind = 0) =>
  '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="' +
  [
    "M3 27h26M7 27V14h18v13M5 14l11-8 11 8M12 19v4m8-4v4M16 3v3",
    "M4 27h24M7 27V9h7v18M17 27V5h8v22M10 13v3m0 4v3M20 9v3m0 4v3m0 3v2",
    "M3 27h26M8 27V15l8-7 8 7v12M5 15h22M13 27V18h6v9",
  ][kind % 3] +
  '"/></svg>';
const stepArt = (i) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="' +
  [
    "M3 4h7l2 3 2-3h7v15h-7l-2 2-2-2H3ZM12 7v14",
    "M4 4h6v16H4ZM14 4h6v16h-6ZM7 8h.01M17 8h.01M7 12h.01M17 12h.01",
    "M3 4h18v13H9l-6 4ZM7 9h10M7 13h7",
  ][i] +
  '"/></svg>';
const count = (n, lang, what = "uni") =>
  lang === "kk"
    ? n + " " + (what === "uni" ? "ЖОО" : "бағдарлама")
    : n +
      " " +
      (what === "uni"
        ? n % 10 === 1 && n % 100 !== 11
          ? "вуз"
          : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
            ? "вуза"
            : "вузов"
        : n % 10 === 1 && n % 100 !== 11
          ? "программа"
          : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
            ? "программы"
            : "программ");
const mark = (u) => {
  const color=/^#[\da-f]{6}$/i.test(u.brand?.accent||'')?u.brand.accent:'#1f3a5f';
  return `<span class="uni-monogram" style="--university-color:${color}" aria-hidden="true">${esc(u.shortName.slice(0, 5))}</span>`;
};
const note = (text) => (text ? `<p class="data-note">${esc(text)}</p>` : "");
const local = (value, lang) => esc(loc(value, lang));
function compareIds() {
  try {
    const ids = JSON.parse(localStorage.getItem("qoldau-compare") || "[]");
    return normalizedCompareIds(ids,universities());
  } catch {
    return [];
  }
}
export function selectionBar(lang, compact = false) {
  const t = ui(lang),
    ctx = context();
  return `<div class="context-picker ${compact ? "compact" : ""}"><label>${t.city}<select class="input" data-context-city aria-label="${t.city}">${cities()
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === ctx.city_id ? "selected" : ""}>${local(c.name, lang)}</option>`,
    )
    .join(
      "",
    )}</select></label><label>${t.university}<select class="input" data-context-university aria-label="${t.university}">${universities()
    .filter((u) => u.cityId === ctx.city_id)
    .map(
      (u) =>
        `<option value="${u.id}" ${u.id === ctx.university_id ? "selected" : ""}>${esc(u.shortName)} · ${local(u.name, lang)}</option>`,
    )
    .join(
      "",
    )}</select></label>${compact ? "" : `<a class="primary" href="/university?id=${ctx.university_id}" data-route>${t.open}</a>`}</div>`;
}
export function universityCard(u, lang) {
  const t = ui(lang),
    ids = compareIds();
  return `<article class="university-card" data-university-id="${u.id}"><div class="uni-card-top">${mark(u)}<button class="compare-add ${ids.includes(u.id) ? "selected" : ""}" data-add-compare="${u.id}" aria-label="${ids.includes(u.id) ? t.removeCompare : t.addCompare}: ${esc(u.shortName)}" aria-pressed="${ids.includes(u.id)}">${ids.includes(u.id) ? "✓" : "+"}</button></div><p class="uni-city">${local(city(u.cityId)?.name, lang)}</p><h3><a href="/university?id=${u.id}" data-route>${esc(u.shortName)}</a></h3><p class="uni-full-name">${local(u.name, lang)}</p><p class="uni-card-description">${local(u.description, lang)}</p><div class="uni-card-bottom"><a href="/university?id=${u.id}" class="text-button" data-route>${t.more}</a><span>${count((u.programs || []).length, lang, "program")}</span></div></article>`;
}
export function catalogHome(lang) {
  const t=ui(lang),kk=lang==='kk',ctx=context(),u=university(ctx.university_id);
  const programmeCount=universities().reduce((n,x)=>n+(x.programs||[]).length,0);
  return `<section class="academic-hero"><div class="hero-copy"><span class="eyebrow">QOLDAU · ${kk?'БІЛІМГЕ БАСТАЙТЫН ҚАДАМ':'ШАГ НАВСТРЕЧУ ОБРАЗОВАНИЮ'}</span><h1>${kk?'Өз орныңызды табыңыз.<br><em>Өз жолыңызды таңдаңыз.</em>':'Найдите своё место.<br><em>И свой путь.</em>'}</h1><p>${kk?'Қазақстан университеттерімен танысыңыз, мүмкіндіктерді салыстырыңыз және маңызды сұрақтарға жауап табыңыз.':'Узнайте больше об университетах Казахстана, сравните возможности и найдите ответы на важные вопросы.'}</p><div class="hero-actions"><a class="primary" href="/universities" data-route>${kk?'Университет таңдау':'Выбрать университет'}</a><a class="secondary" href="/chat" data-route>${t.ask}</a></div><span class="hero-caption">${kk?'Ресми дереккөздер · Қазақша және орысша':'Официальные источники · На русском и казахском'}</span></div><div class="hero-visual" aria-hidden="true"><img class="campus-art" src="/static/img/qoldau-campus.svg" alt="" width="390" height="340" fetchpriority="high"></div></section><section class="academic-stats" aria-label="${t.coverage}"><div><strong data-count-target="${cities().length}">${cities().length}</strong><span>${kk?'қаладағы мүмкіндіктер':'городов Казахстана'}</span></div><div><strong data-count-target="${universities().length}">${universities().length}</strong><span>${kk?'университет профилі':'профиля университетов'}</span></div><div><strong data-count-target="${programmeCount}">${programmeCount}</strong><span>${kk?'каталогтағы бағдарлама':'программы в каталоге'}</span></div></section><section class="selection-section"><div class="section-heading"><div><span class="eyebrow">${t.selected}</span><h2>${t.choose}</h2></div></div>${selectionBar(lang)}<p class="selected-caption">${local(u.name,lang)}${loc(u.locationNote,lang)?' · '+local(u.locationNote,lang):''}</p></section><section class="city-section"><div class="section-heading"><div><span class="eyebrow">${kk?'ҚАЙДА ОҚЫҒЫҢЫЗ КЕЛЕДІ?':'ГДЕ ВЫ ХОТИТЕ УЧИТЬСЯ?'}</span><h2>${kk?'Қаладан бастаңыз':'Начните с города'}</h2></div><a class="text-button" href="/universities" data-route>${t.all}</a></div><div class="city-grid">${cities().map((c,i)=>`<a href="/city?id=${c.id}" class="city-card" data-route><span class="city-symbol" aria-hidden="true">${art(i)}</span><strong>${local(c.name,lang)}</strong><span>${count(universities().filter(x=>x.cityId===c.id).length,lang)}</span></a>`).join('')}</div></section><section><div class="section-heading"><div><span class="eyebrow">${kk?'САНАЛЫ ТАҢДАУ':'ОСОЗНАННЫЙ ВЫБОР'}</span><h2>${t.whyTitle}</h2></div></div><div class="steps-grid">${[1,2,3].map((x,i)=>`<a class="step-card" href="${['/universities','/compare','/chat'][i]}" data-route><span class="step-icon" aria-hidden="true">${stepArt(i)}</span><h3>${t['why'+x]}</h3><p>${t['why'+x+'Copy']}</p></a>`).join('')}</div></section><section class="selected-preview"><div class="section-heading"><div><span class="eyebrow">${kk?'ЖАҚЫНЫРАҚ ТАНЫСЫҢЫЗ':'ПОЗНАКОМЬТЕСЬ БЛИЖЕ'}</span><h2>${loc(city(ctx.city_id).name,lang)}</h2></div><a href="/city?id=${ctx.city_id}" class="text-button" data-route>${t.viewCity}</a></div><div class="university-grid">${universities().filter(x=>x.cityId===ctx.city_id).slice(0,3).map(x=>universityCard(x,lang)).join('')}</div></section><section class="help-band"><div><span class="eyebrow">QOLDAU AI</span><h2>${kk?'Жақсы сұрақ — жақсы бастама.':'Хороший вопрос — хорошее начало.'}</h2><p>${kk?'Түсініксіз тақырыпты талқылаңыз, оқу жоспарын жасаңыз немесе университет туралы сұраңыз. Көмекші әңгіменің тілін және таңдаған ЖОО-ңызды ескереді.':'Разберите сложную тему, составьте план учёбы или спросите об университете. Помощник учитывает язык разговора и выбранный вами вуз.'}</p></div><a href="/chat" data-route class="primary">${kk?'Әңгімені бастау':'Начать разговор'}</a></section><section class="minimal-faq"><h2>${t.popular}</h2>${[1,2,3,4].map((x,i)=>`<a href="${['/city?id='+ctx.city_id,'/chat','/grant-predictor','/compare'][i]}" data-route><span>${t['qa'+x]}</span><span aria-hidden="true">+</span></a>`).join('')}</section><p class="data-note">${t.directoryNote} · ${t.date}: ${esc(catalog().updatedAt)}</p>`;
}

export function directoryPage(lang) {
  const t = ui(lang),
    param = new URLSearchParams(location.search),
    cityId = param.get("city") || "";
  return `<div class="page-heading"><span class="eyebrow">QOLDAU · ${t.cities}</span><h1>${t.catalog}</h1><p>${t.directoryNote}</p></div><div class="directory-filters"><label class="search-field"><span class="sr-only">${t.search}</span><input type="search" class="input" id="university-search" placeholder="${t.search}"></label><label><span class="sr-only">${t.city}</span><select class="input" id="directory-city"><option value="">${t.allCities}</option>${cities()
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === cityId ? "selected" : ""}>${local(c.name, lang)}</option>`,
    )
    .join(
      "",
    )}</select></label><a href="/compare" data-route class="secondary">${t.compare}</a></div><p class="results-count" id="directory-count"></p><div class="university-grid" id="university-results">${universities()
    .filter((u) => !cityId || u.cityId === cityId)
    .map((u) => universityCard(u, lang))
    .join("")}</div>`;
}
function programsTable(u,lang){
  const t=ui(lang);
  if(!u.programs?.length)return `<p class="muted">${t.noData}</p>`;
  return `<div class="table-scroll"><table class="program-table catalog-programs"><thead><tr><th>${t.program}</th><th>${t.priceYear}</th><th>${t.threshold}</th></tr></thead><tbody>${u.programs.map(p=>`<tr><td><strong>${sourceLink(loc(p.name,lang),p.sourceUrl||u.website)}</strong><small>${esc([p.code,p.bbGroup].filter(Boolean).join(' · '))}</small></td><td>${p.tuition?.amount!=null?sourceLink(priceText(p.tuition,lang),p.tuition.sourceUrl):t.unknown}</td><td>${p.grant?.score!=null?`<strong>${sourceLink(String(p.grant.score),p.grant.sourceUrl)}</strong> <span class="badge ${p.grant.verified?'':'warn'}">${p.grant.verified?t.verified:t.unverified}</span> · ${esc(p.grant.year??t.unknown)}<small>${p.grant.quota==='rural'?t.rural:t.general}</small>`:t.unknown}</td></tr>`).join('')}</tbody></table></div>`;
}
function itemList(items,lang,t){
  return items?.length?`<ul class="catalog-list">${items.map(x=>`<li><strong>${sourceLink(loc(x.name,lang),x.sourceUrl)}</strong>${loc(x.address,lang)?`<p>${sourceLink(loc(x.address,lang),x.sourceUrl)}</p>`:''}${x.price?.amount!=null?`<p>${sourceLink(priceText(x.price,lang),x.price.sourceUrl||x.sourceUrl)}</p>`:''}</li>`).join('')}</ul>`:`<p class="muted">${t.noData}</p>`;
}
export function universityPage(lang) {
  const t = ui(lang),
    id =
      new URLSearchParams(location.search).get("id") || context().university_id,
    u = university(id);
  if (!u) return `<h1>${t.noResults}</h1>`;
  const c = city(u.cityId);
  return `<nav class="catalog-breadcrumb"><a href="/universities" data-route>${t.universities}</a><span>/</span><a href="/city?id=${c.id}" data-route>${local(c.name, lang)}</a></nav><section class="university-hero">${mark(u)}<div><span class="eyebrow">${local(c.name, lang)}</span><h1>${esc(u.shortName)}</h1><p class="uni-official-name">${local(u.name, lang)}</p><p>${local(u.description, lang)}</p>${note(loc(u.locationNote, lang))}<div class="hero-actions"><button class="primary" data-select-uni="${u.id}" data-next="/chat">${t.ask}</button><button class="secondary" data-select-uni="${u.id}" data-next="/grant-predictor">${t.grant}</button>${external(u, t)}<button class="text-button compare-add" data-add-compare="${u.id}" aria-pressed="${compareIds().includes(u.id)}">${compareIds().includes(u.id) ? t.removeCompare : t.addCompare}</button></div></div></section><nav class="section-tabs">${["faculties", "programs", "dorms", "clubs", "contacts"].map((key) => `<a href="#uni-${key}">${t[key]}</a>`).join("")}</nav><div class="university-detail-grid"><div><div data-profile-host="${u.id}" aria-live="polite"></div><section class="catalog-section" id="uni-faculties"><h2>${t.faculties}</h2>${itemList(u.faculties, lang, t)}</section><section class="catalog-section" id="uni-programs"><h2>${t.programs}</h2>${programsTable(u, lang)}${note(loc(u.verification?.notes, lang))}${note(t.comparisonNote)}${u.id === "aiu" ? `<a href="/aiu" data-route class="text-button">${lang === "kk" ? "AIU толық анықтамалығы" : "Полный справочник AIU"}</a>` : ""}</section><section class="catalog-section" id="uni-dorms"><h2>${t.dorms}</h2>${itemList(u.dormitories, lang, t)}</section><section class="catalog-section" id="uni-clubs"><h2>${t.clubs}</h2>${itemList(u.clubs, lang, t)}</section><section class="catalog-section"><h2>${t.buildings}</h2>${itemList(u.buildings, lang, t)}</section><section class="catalog-section"><h2>${t.faq}</h2>${(u.faq || []).map((f) => `<details class="catalog-faq"><summary>${local(f.question, lang)}</summary><p>${sourceLink(loc(f.answer,lang),f.sourceUrl)}</p></details>`).join("") || `<p>${t.noData}</p>`}</section></div><aside class="uni-contact-panel" id="uni-contacts"><span class="eyebrow">${t.contacts}</span><h2>${esc(u.shortName)}</h2><p>${loc(u.address,lang)?sourceLink(loc(u.address,lang),u.contacts?.sourceUrl||u.website):t.unknown}</p>${(u.contacts?.phones || []).map((p) => `<a href="tel:${esc(p.replace(/[^+\d]/g, ""))}">${esc(p)}</a>`).join("")}${(u.contacts?.emails || []).map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join("")}${external(u, t)}<hr><h3>${t.sources}</h3><p>${t.date}: ${esc(u.verification?.checkedAt || catalog().updatedAt)}</p>${note(loc(u.verification?.notes, lang))}<ul class="source-list">${(u.sources || []).map((s) => `<li>${link(s.url, s.title || new URL(s.url).hostname)}</li>`).join("")}</ul></aside></div>`;
}
export function cityPage(lang) {
  const t = ui(lang),
    id = new URLSearchParams(location.search).get("id") || context().city_id,
    c = city(id);
  if (!c) return `<h1>${t.noResults}</h1>`;
  const rows = universities().filter((u) => u.cityId === id);
  return `<div class="page-heading"><span class="eyebrow">KAZAKHSTAN · ${t.cities}</span><h1>${local(c.name, lang)}</h1><p>${count(rows.length, lang)} · ${lang === "kk" ? "Бір қаладағы оқу мүмкіндіктері" : "Возможности обучения в одном городе"}</p></div><div class="university-grid">${rows.map((u) => universityCard(u, lang)).join("")}</div><section class="catalog-section"><div class="section-heading"><h2>${t.compare}</h2><a href="/compare" data-route class="text-button">${t.compare}</a></div><div class="table-scroll"><table class="city-comparison"><thead><tr><th>${t.university}</th><th>${t.programs}</th><th>${t.dorms}</th><th>${t.website}</th></tr></thead><tbody>${rows
    .map(
      (u) =>
        `<tr><td><a href="/university?id=${u.id}" data-route>${esc(u.shortName)}</a><small>${local(u.name, lang)}</small></td><td>${
          (u.programs || [])
            .slice(0, 3)
            .map((p) => sourceLink(loc(p.name,lang),p.sourceUrl||u.website))
            .join("<br>") || t.unknown
        }</td><td>${u.dormitories?.length ? sourceLink(t.available,u.dormitories[0].sourceUrl||u.website) : t.unknown}</td><td>${external(u, t)}</td></tr>`,
    )
    .join("")}</tbody></table></div>${note(t.comparisonNote)}</section>`;
}
export function comparePage(lang) {
  const t = ui(lang),
    query = new URLSearchParams(location.search).get("ids");
  if (query) {
    const valid = normalizedCompareIds(query.split(','),universities());
    localStorage.setItem("qoldau-compare", JSON.stringify(valid));
  }
  const ids = compareIds();
  return `<div class="page-heading"><span class="eyebrow">QOLDAU · ${t.universities}</span><h1>${t.compare}</h1><p>${t.compareHint}</p></div><div class="compare-selectors">${[
    0, 1, 2,
  ]
    .map(
      (i) =>
        `<label>${t.university} ${i + 1}<select class="input" data-compare-slot="${i}"><option value="">${t.university}</option>${universities()
          .map(
            (u) =>
              `<option value="${u.id}" ${ids[i] === u.id ? "selected" : ""} ${ids.includes(u.id)&&ids[i]!==u.id?"disabled":""}>${esc(u.shortName)} · ${local(city(u.cityId).name, lang)}</option>`,
          )
          .join("")}</select></label>`,
    )
    .join(
      "",
    )}</div><div class="comparison-controls"><label>${t.program}<select class="input" id="compare-program"><option value="">${lang === "kk" ? "Барлық бағыттар" : "Все направления"}</option>${[
    ...new Map(
      universities().filter(u=>ids.includes(u.id)).flatMap((u) =>
        (u.programs || []).filter((p) => p.bbGroup).map((p) => [p.bbGroup, p]),
      ),
    ).values(),
  ]
    .sort((a, b) => a.bbGroup.localeCompare(b.bbGroup))
    .map(
      (p) =>
        `<option value="${esc(p.bbGroup)}">${esc(p.bbGroup)} · ${local(p.name, lang)}</option>`,
    )
    .join(
      "",
    )}</select></label></div><p class="comparison-status" id="comparison-status" role="status">${comparisonAssets.details.length?"":lang==="kk"?"Толық анықтамалық жүктелуде…":"Загружается подробный справочник…"}</p><div id="comparison-content">${comparisonTable(ids, lang)}</div>${note(t.comparisonNote)}`;
}
function comparisonTable(ids, lang, group = "") {
  const t=ui(lang),rows=normalizedCompareIds(ids,universities()).map(university);
  if(rows.length<2)return `<div class="empty-state"><h2>${t.compareAtLeast}</h2><p>${t.compareHint}</p><a href="/universities" class="secondary" data-route>${t.catalog}</a></div>`;
  return richComparisonTable(rows,lang,{...comparisonAssets,cities:cities(),group});
}
export function multiGrantPage(lang) {
  const t = ui(lang);
  return `<div class="grant-context"><span class="eyebrow">${t.selected}</span>${selectionBar(lang, true)}</div>${grantPage(lang,{majorChoices:programmeChoices(university(context().university_id),lang)}).replace(" · AIU", " · " + esc(university(context().university_id).shortName))}`;
}
export async function mountMultiGrant(lang, api) {
  const ctx = context(),
    u = university(ctx.university_id),
    form = document.querySelector("#grant-form");
  const choices=programmeChoices(u,lang);
  let cross = [],
    lastResult;
  await mountGrantUI(
    lang,
    async (path, body) => {
      if (path === "/api/grant/groups")
        return api(path + "?university_id=" + ctx.university_id);
      if (path === "/api/grant/predict") {
        const result = await api(path, { ...body, ...ctx });
        lastResult = result;
        cross =
          result.cross_university_alternatives ||
          (result.alternatives || []).filter(
            (a) => a.university_id && a.university_id !== ctx.university_id,
          );
        if (result.data_available === false || result.probability == null) {
          throw Object.assign(
            Error(result.message || ui(lang).missingForecastCopy),
            { missingGrant: true, result },
          );
        }
        return {
          ...result,
          alternatives: (result.alternatives || []).filter(
            (a) => !a.university_id || a.university_id === ctx.university_id,
          ),
        };
      }
      return api(path, body);
    },
    { storageKey: "qoldau-grant-form-" + ctx.university_id,majorChoices:choices },
  );
  if (!form?.isConnected) return;
  const original = form.onsubmit;
  form.onsubmit = async (e) => {
    const resultLang = form.elements.lang.value;
    await original(e);
    if(!form.isConnected)return;
    const result = form.closest('.grant-layout')?.querySelector("#grant-result");
    const error = form.querySelector("#grant-error");
    if (!result) return;
    if (error?.textContent && u.id !== "aiu")
      result.innerHTML = `<section class="panel empty-state"><span class="eyebrow">${esc(u.shortName)}</span><h2>${ui(resultLang).missingForecast}</h2><p>${esc(error.textContent)}</p>${external(u, ui(resultLang))}</section>`;
    else if (!error?.textContent) {
      result.insertAdjacentHTML(
        "afterbegin",
        `<p class="eyebrow">${esc(u.shortName)} · ${loc(city(u.cityId).name, resultLang)}</p>`,
      );
      result.insertAdjacentHTML(
        "beforeend",
        `<section class="panel cross-university-results"><h2>${ui(resultLang).recommendations}</h2><p class="data-note">${ui(resultLang).recCopy}</p>${
          cross.length
            ? cross
                .slice(0, 3)
                .map((a) => {
                  const other = university(a.university_id);
                  if (!other) return "";
                  const params = new URLSearchParams({
                    university: other.id,
                    score: form.elements.score.value,
                    major: a.bb_group,
                    quota: form.elements.quota.value,
                    lang: resultLang,
                  });
                  return `<div class="cross-recommendation"><a class="text-button" href="/grant-predictor?${params}" data-route>${esc(other.shortName)} · ${esc(a[resultLang === "kk" ? "name_kk" : "name_ru"] || a.bb_group)}</a><span>${sourceLink(`${grantPercent(a.probability)}% · ${a.last_year_threshold ?? a.forecast_threshold} / ${a.year ?? lastResult?.last_year}`,a.sourceUrl||a.source_url||other.website)}</span></div>`;
                })
                .join("")
            : `<p class="muted">${resultLang === "kk" ? "Бірдей бағдарлама, жыл және санат бойынша жоғары бағаланған басқа нұсқалар табылмады." : "Других вариантов с более высокой оценкой по той же программе, году и категории не найдено."}</p>`
        }</section>`,
      );
    }
  };
  const params = new URLSearchParams(location.search);
  if (params.has("score") && params.has("major")) {
    form.elements.score.value = params.get("score");
    form.elements.major.value = resolveProgrammeChoice(choices,params.get("major"));
    form.elements.quota.value = params.get("quota") || "general";
    if (["ru", "kk"].includes(params.get("lang")))
      form.elements.lang.value = params.get("lang");
    if(form.elements.major.value)form.requestSubmit();
    else form.querySelector('#grant-error').textContent=lang==='kk'?'Таңдалған ЖОО бағдарламасын тізімнен таңдаңыз.':'Выберите программу выбранного университета из списка.';
  }
}
export function mountCatalogUI(lang, { navigate, onContextChange, toast }) {
  const t = ui(lang),
    main = document.querySelector("#main");
  if (!main) return;
  const comparisonTarget=main.querySelector('#comparison-content');
  if(comparisonTarget)loadComparisonAssets().then(({complete})=>{
    if(!main.isConnected||main.querySelector('#comparison-content')!==comparisonTarget)return;
    comparisonTarget.innerHTML=comparisonTable(compareIds(),lang,main.querySelector('#compare-program')?.value||'');
    const status=main.querySelector('#comparison-status');
    if(status)status.textContent=complete?'':(lang==='kk'?'Қосымша анықтамалықтың бір бөлігі жүктелмеді. Бар деректер көрсетілген.':'Часть дополнительных справочников не загрузилась. Доступные данные показаны.');
  });
  const directoryFilter = () => {
    const q = (
        document.querySelector("#university-search")?.value || ""
      ).toLocaleLowerCase(),
      id = document.querySelector("#directory-city")?.value || "";
    const rows = universities().filter(
      (u) =>
        (!id || u.cityId === id) &&
        [
          u.shortName,
          ...Object.values(u.name),
          ...(u.aliases || []),
          ...(u.programs || []).map((p) => loc(p.name, lang)),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(q),
    );
    const target = document.querySelector("#university-results");
    if (target)
      target.innerHTML =
        rows.map((u) => universityCard(u, lang)).join("") ||
        `<p class="empty-state">${t.noResults}</p>`;
    const count = document.querySelector("#directory-count");
    if (count) count.textContent = rows.length + " / " + universities().length;
  };
  main.addEventListener("input", (e) => {
    if (e.target.id === "university-search") directoryFilter();
  });
  main.addEventListener("change", async (e) => {
    if (e.target.matches("[data-context-city]")) {
      selectContext(null, e.target.value);
      await onContextChange();
    } else if (e.target.matches("[data-context-university]")) {
      selectContext(e.target.value);
      await onContextChange();
    } else if (e.target.id === "directory-city") directoryFilter();
    else if (e.target.matches("[data-compare-slot]")) {
      const ids = [...main.querySelectorAll("[data-compare-slot]")]
        .map((x) => x.value)
        .filter(Boolean);
      localStorage.setItem("qoldau-compare", JSON.stringify([...new Set(ids)]));
      history.replaceState({}, "", "/compare");
      await navigate("/compare");
    } else if (e.target.id === "compare-program") {
      document.querySelector("#comparison-content").innerHTML = comparisonTable(
        compareIds(),
        lang,
        e.target.value,
      );
    }
  });
  main.addEventListener("click", async (e) => {
    const select = e.target.closest("[data-select-uni]");
    if (select) {
      selectContext(select.dataset.selectUni);
      await onContextChange(false);
      await navigate(select.dataset.next || "/university");
      return;
    }
    const add = e.target.closest("[data-add-compare]");
    if (add) {
      let ids = compareIds();
      if (ids.includes(add.dataset.addCompare))
        ids = ids.filter((id) => id !== add.dataset.addCompare);
      else if (ids.length < 3) ids.push(add.dataset.addCompare);
      else {
        toast(t.limit);
        return;
      }
      localStorage.setItem("qoldau-compare", JSON.stringify(ids));
      add.setAttribute("aria-pressed", ids.includes(add.dataset.addCompare));
      add.classList.toggle("selected", ids.includes(add.dataset.addCompare));
      if (add.classList.contains("compare-add"))
        add.textContent = ids.includes(add.dataset.addCompare)
          ? t.removeCompare
          : t.addCompare;
      else add.textContent = ids.includes(add.dataset.addCompare) ? "✓" : "+";
      toast(t.compare + " · " + ids.length + "/3");
    }
  });
  if (document.querySelector("#university-results")) directoryFilter();
}
