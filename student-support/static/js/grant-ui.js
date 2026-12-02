// Формы и графики используют только результаты модели, без выдуманных значений.
import {resolveProgrammeChoice,validProgrammeChoice,programmeAlternatives} from './components/grant-programmes.js';
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const text = {
  ru: {
    eyebrow: "МАШИННОЕ ОБУЧЕНИЕ · AIU",
    title: "Грант: оцените свой ориентир",
    intro:
      "Укажите балл ҰБТ и направление. Модель оценит вероятность преодолеть прогнозируемый порог и покажет, насколько ограничены исходные данные.",
    score: "Ваш балл ҰБТ",
    scoreHint:
      "От 0 до 140 баллов. Максимум подтверждён для основного ҰБТ 2026.",
    major: "Специальность или группа ББ",
    majorHint: "Например: Психология, Құқық, IT или B041",
    quota: "Категория конкурса",
    general: "Общий конкурс",
    rural: "Сельская квота",
    language: "Язык результата",
    submit: "Рассчитать ориентир",
    emptyTitle: "Результат появится после расчёта",
    empty:
      "Порог, модельный интервал, история и альтернативные направления — в одном отчёте.",
    loading: "Выполняется расчёт…",
    chance: "Оценка превышения модельного порога",
    threshold: "Прогнозируемый порог",
    interval: "80% модельный интервал",
    last: "Последний опубликованный порог",
    margin: "Ваш балл относительно прошлого порога",
    grants: "Грантов в исходной таблице",
    history: "История и прогноз порога",
    student: "Ваш балл",
    past: "Исторический порог",
    forecast: "Прогноз",
    alternatives: "Другие направления с более высокой оценкой",
    noAlternatives:
      "В доступной таблице нет направлений с более высокой оценкой для этой категории конкурса.",
    disclaimer:
      "Это сценарная оценка по открытым данным, а не гарантия. Подтвердите условия на сайте выбранного вуза и проверьте источник.",
    limited: "Мало исторических данных, прогноз приблизительный",
    limitedDetail:
      "При одном доступном годе разброс задан допущением модели. Процент не является измеренной вероятностью поступления отдельного абитуриента.",
    how: "Как получена оценка",
    howCopy:
      "Публичные пороги по группам ББ → прогноз порога → сравнение с вашим баллом. Модель не знает будущий конкурс или индивидуальные решения о зачислении.",
    mae: "MAE по годам",
    unavailable: "Недоступно: недостаточно лет",
    calibration: "Калибровка вероятностей",
    notValidated: "Нет данных для надёжной проверки",
    sources: "Источники данных",
    points: "баллов",
    ask: "Обсудить в чате",
    unknown: "Нет данных",
    error: "Не удалось выполнить расчёт. Уточните балл, направление и квоту.",
  },
  kk: {
    eyebrow: "МАШИНАЛЫҚ ОҚЫТУ · AIU",
    title: "Грант: өз мүмкіндігіңізді бағалаңыз",
    intro:
      "ҰБТ балыңызды және бағытты көрсетіңіз. Модель болжамды шектен өту ықтималдығын бағалап, бастапқы деректердің шектеулерін көрсетеді.",
    score: "ҰБТ балыңыз",
    scoreHint: "0–140 балл. Ең жоғары балл негізгі ҰБТ-2026 үшін расталған.",
    major: "Мамандық немесе ББ тобы",
    majorHint: "Мысалы: Психология, Құқық, IT немесе B041",
    quota: "Конкурс санаты",
    general: "Жалпы конкурс",
    rural: "Ауыл квотасы",
    language: "Нәтиже тілі",
    submit: "Бағалауды есептеу",
    emptyTitle: "Нәтиже есептеуден кейін көрсетіледі",
    empty:
      "Шек, модельдік аралық, тарих және балама бағыттар бір есепте беріледі.",
    loading: "Есептелуде…",
    chance: "Модельдік шектен өту ықтималдығының бағасы",
    threshold: "Болжамды шек",
    interval: "80% модельдік аралық",
    last: "Соңғы жарияланған өту балы",
    margin: "Балыңыз бен өткен жылғы шектің айырмасы",
    grants: "Бастапқы кестедегі грант саны",
    history: "Өту балының тарихы мен болжамы",
    student: "Сіздің балыңыз",
    past: "Тарихи шек",
    forecast: "Болжам",
    alternatives: "Бағасы жоғарырақ басқа бағыттар",
    noAlternatives:
      "Қолжетімді кестеде осы конкурс санаты үшін бағасы жоғарырақ бағыттар жоқ.",
    disclaimer:
      "Бұл ашық деректерге негізделген сценарий, кепілдік емес. Шарттарды таңдалған ЖОО сайтынан және бастапқы дереккөзден нақтылаңыз.",
    limited: "Тарихи деректер аз, болжам шамамен берілген",
    limitedDetail:
      "Бір жылдық дерек кезінде таралу модельдік жорамалмен беріледі. Пайыз жеке талапкердің оқуға түсу ықтималдығы ретінде өлшенген жоқ.",
    how: "Баға қалай есептеледі",
    howCopy:
      "ББ топтары бойынша ашық өту балдары → шектің болжамы → балыңызбен салыстыру. Модель келесі конкурсты немесе жеке қабылдау шешімдерін білмейді.",
    mae: "Жылдар бойынша MAE",
    unavailable: "Жыл саны жеткіліксіз",
    calibration: "Ықтималдық калибрлеуі",
    notValidated: "Сенімді тексеруге дерек жеткіліксіз",
    sources: "Дереккөздер",
    points: "балл",
    ask: "Чатта талқылау",
    unknown: "Дерек жоқ",
    error: "Есептеу мүмкін болмады. Баллды, бағытты және квотаны нақтылаңыз.",
  },
};
export function grantPercent(value) {
  const p = Number(value);
  return p >= 0.995
    ? ">99"
    : p > 0 && p < 0.005
      ? "<1"
      : String(Math.round(p * 100));
}
const number = (v) =>
  v != null && v !== "" && Number.isFinite(Number(v))
    ? new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(
        Number(v),
      )
    : "—";
export function grantPage(lang,options={}) {
  const t = text[lang];
  const choices=Array.isArray(options.majorChoices)?options.majorChoices:null;
  const majorControl=choices?`<select class="input" id="grant-major" name="major" required ${choices.length?'':'disabled'}><option value="">${lang==='kk'?'Бағдарламаны таңдаңыз':'Выберите программу'}</option>${choices.map(c=>`<option value="${esc(c.value)}">${esc(c.label)}</option>`).join('')}</select>${choices.length?'':`<p class="field-help">${lang==='kk'?'Каталогта ҰБТ бойынша бағалауға жарайтын бакалавриат бағдарламалары жоқ.':'В каталоге нет подходящих программ бакалавриата для оценки по ҰБТ.'}</p>`}`:`<input class="input" id="grant-major" name="major" list="grant-major-list" autocomplete="off" placeholder="${t.majorHint}" maxlength="200" required><datalist id="grant-major-list"></datalist>`;
  return `<div class="page-heading grant-heading"><span class="eyebrow">${t.eyebrow}</span><h1>${t.title}</h1><p>${t.intro}</p></div><div class="grant-layout"><section class="panel grant-form-panel"><form id="grant-form"><div class="form-row"><label for="grant-score" class="field">${t.score}</label><input id="grant-score" name="score" class="input score-input" type="number" min="0" max="140" step="1" inputmode="numeric" placeholder="102" required aria-describedby="score-help"><p id="score-help" class="field-help">${t.scoreHint}</p></div><div class="form-row"><label class="field" for="grant-major">${t.major}</label>${majorControl}</div><div class="form-row"><label class="field" for="grant-quota">${t.quota}</label><select class="input" id="grant-quota" name="quota"><option value="general">${t.general}</option><option value="rural">${t.rural}</option></select></div><div class="form-row"><label class="field" for="grant-lang">${t.language}</label><select class="input" id="grant-lang" name="lang"><option value="ru" ${lang === "ru" ? "selected" : ""}>Русский</option><option value="kk" ${lang === "kk" ? "selected" : ""}>Қазақша</option></select></div><button class="primary" type="submit">${t.submit}</button><p id="grant-error" class="error-text" role="alert"></p></form><div class="grant-method-note"><h2>${t.how}</h2><p>${t.howCopy}</p><a href="/ml-demo" data-route class="text-button">${lang === "ru" ? "Данные и ограничения модели" : "Модель деректері мен шектеулері"}</a></div></section><section id="grant-result" class="grant-result" aria-live="polite"><div class="panel grant-empty"><svg class="forecast-illustration" viewBox="0 0 180 110" aria-hidden="true"><path d="M12 94H168M20 94V14M30 77L65 63L102 68L153 28" fill="none" stroke="currentColor" stroke-width="2"/><path d="M30 60L65 42L102 52L153 14V48L102 85L65 81L30 93Z" fill="currentColor" opacity=".08"/><circle cx="153" cy="28" r="5" fill="currentColor"/></svg><h2>${t.emptyTitle}</h2><p>${t.empty}</p></div></section></div>`;
}
export function thresholdChart(result, score, lang) {
  const t = text[lang];
  const history = (result.history || []).filter((r) =>
    Number.isFinite(Number(r.min_score ?? r.threshold)),
  );
  const scenarioOnly =
    result.probability_kind === "historical_threshold_scenario";
  const forecastYear =
    result.forecast_year ??
    (Math.max(...history.map((r) => Number(r.year))) || 2025) + 1;
  const all = [
    ...history.map((r) => ({
      year: Number(r.year),
      value: Number(r.min_score ?? r.threshold),
      forecast: false,
    })),
    {
      year: scenarioOnly
        ? lang === "kk"
          ? "Сценарий"
          : "Сценарий"
        : forecastYear,
      value: Number(result.forecast_threshold),
      forecast: true,
    },
  ];
  const x = (i) => (all.length === 1 ? 50 : 15 + (70 * i) / (all.length - 1));
  const y = (value) => 100 * (1 - Number(value) / 140);
  const line = all
    .map((p, i) => `${i ? "L" : "M"} ${10 * x(i)} ${2.2 * y(p.value)}`)
    .join(" ");
  const fx = x(all.length - 1),
    range = result.interval || [];
  return `<div class="threshold-chart" role="img" aria-label="${esc(t.history)}"><div class="chart-y"><span>140</span><span>70</span><span>0</span></div><div class="chart-plot"><svg viewBox="0 0 1000 220" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0H1000M0 110H1000M0 220H1000" class="chart-grid"/><path d="M0 ${2.2 * y(score)}H1000" class="student-line"/><path d="${line}" class="forecast-line"/></svg>${range.length === 2 ? `<div class="forecast-band" style="left:${fx - 5}%;width:10%;top:${y(range[1])}%;height:${y(range[0]) - y(range[1])}%"></div>` : ""}${all.map((p, i) => `<span class="chart-point ${p.forecast ? "predicted" : ""}" style="left:${x(i)}%;top:${y(p.value)}%" title="${p.year}: ${number(p.value)}"></span>`).join("")}<div class="chart-student" style="top:${y(score)}%">${number(score)}</div></div><div class="chart-years">${all.map((p) => `<span>${p.year}${p.forecast ? " · " + t.forecast : ""}</span>`).join("")}</div></div><div class="chart-legend"><span><i class="legend-history"></i>${t.past}</span><span><i class="legend-forecast"></i>${t.forecast}</span><span><i class="legend-student"></i>${t.student}</span></div>`;
}
export function grantResult(result, score, lang) {
  const t = text[lang],
    p = Math.max(0, Math.min(1, Number(result.probability))),
    label =
      result.label ||
      (p >= 0.75
        ? lang === "ru"
          ? "Высокая"
          : "Жоғары"
        : p >= 0.4
          ? lang === "ru"
            ? "Средняя"
            : "Орташа"
          : lang === "ru"
            ? "Низкая"
            : "Төмен");
  const title =
    result[lang === "kk" ? "name_kk" : "name_ru"] ||
    result.major_name ||
    result.bb_group;
  const sources = [
    ...new Set(
      (result.sources || [])
        .map((s) => (typeof s === "string" ? s : s.url || s.source_url))
        .filter((s) => /^https?:\/\//.test(s || "")),
    ),
  ];
  return `<div class="panel probability-panel"><div class="result-program"><span class="eyebrow">${esc(result.bb_group)} · ${result.forecast_year || ""}</span><h2>${esc(title)}</h2></div><div class="probability-main"><strong class="probability-number">${esc(grantPercent(p))}<span>%</span></strong><div><span class="result-label">${esc(label)}</span><p>${t.chance}</p></div></div><div class="probability-scale"><span style="width:${100 * p}%"></span></div><div class="scale-labels"><span>0%</span><span>40%</span><span>75%</span><span>100%</span></div>${result.limited_data ? `<div class="limited-warning"><strong>${t.limited}</strong><p>${t.limitedDetail}</p></div>` : ""}<div class="forecast-facts"><div><span>${t.threshold}</span><strong>${number(result.forecast_threshold)}</strong></div><div><span>${t.interval}</span><strong>${number(result.interval?.[0])}–${number(result.interval?.[1])}</strong></div><div><span>${t.last}</span><strong>${number(result.last_year_threshold)}</strong></div><div><span>${t.margin}</span><strong>${Number(result.margin) > 0 ? "+" : ""}${number(result.margin)}</strong></div><div><span>${t.grants}</span><strong>${number(result.grants_count)}</strong></div></div><p class="grant-disclaimer">${t.disclaimer}</p></div><section class="panel chart-panel"><h2>${t.history}</h2>${thresholdChart(result, score, lang)}</section><section class="panel"><h2>${t.alternatives}</h2><div class="alternative-list">${
    (result.alternatives || [])
      .slice(0, 3)
      .map(
        (a) =>
          `<button class="alternative-row" data-alternative="${esc(a.bb_group)}"><span><strong>${esc(a[lang === "kk" ? "name_kk" : "name_ru"] || a.bb_group)}</strong><small>${esc(a.bb_group)}</small></span><b>${esc(grantPercent(a.probability))}%</b></button>`,
      )
      .join("") || `<p class="muted">${t.noAlternatives}</p>`
  }</div></section><section class="panel result-sources"><h2>${t.sources}</h2>${sources.map((url) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url.includes("univision.kz") ? "univision.kz" : url.includes("aiu.kz") ? "aiu.kz" : url)}</a>`).join("")}<div class="model-warnings">${(result.warnings || []).map((w) => `<p>${esc(w)}</p>`).join("")}</div></section>`;
}
export async function mountGrantUI(lang, api, options = {}) {
  const storageKey = options.storageKey || "qoldau-grant-form";
  const form = document.querySelector("#grant-form");
  if (!form) return;
  const choices=Array.isArray(options.majorChoices)?options.majorChoices:null;
  const layout=form.closest('.grant-layout'),resultRoot=layout?.querySelector('#grant-result')||document.querySelector('#grant-result');
  const errorRoot=form.querySelector('#grant-error');
  const submitButton=form.querySelector('button[type=submit]');
  submitButton.disabled=true;
  form.onsubmit=e=>e.preventDefault();
  const invalidMajor=()=>{errorRoot.textContent=lang==='kk'?'Таңдалған ЖОО бағдарламасын тізімнен таңдаңыз.':'Выберите программу выбранного университета из списка.';};
  let groups = [];
  try {
    const data = await api("/api/grant/groups");
    if(!form.isConnected)return;
    groups = Array.isArray(data) ? data : data.groups || [];
    const max = data.max_score ?? 140;
    form.querySelector("#grant-score").max = max;
    const list=form.querySelector('#grant-major-list');
    if(list)list.innerHTML = groups
      .map(
        (g) =>
          `<option value="${esc(g.bb_group + " — " + (g[lang === "kk" ? "name_kk" : "name_ru"] || g.bb_group))}"></option>`,
      )
      .join("");
  } catch (e) {
    if(form.isConnected)errorRoot.textContent = e.message;
  }
  if(!form.isConnected)return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    if (saved)
      for (const k of ["score", "major", "quota"])
        if (saved[k] != null) form.elements[k].value = k==='major'&&choices?resolveProgrammeChoice(choices,String(saved[k])):saved[k];
  } catch {}
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if(choices&&!validProgrammeChoice(choices,data.major)){invalidMajor();return;}
    const payload = {
      score: Number(data.score),
      major: data.major,
      quota: data.quota,
      lang: data.lang,
    };
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    button.textContent = text[payload.lang].loading;
    errorRoot.textContent = "";
    sessionStorage.setItem(storageKey, JSON.stringify(payload));
    try {
      const result = await api("/api/grant/predict", payload);
      const root = resultRoot;
      if (!root||!form.isConnected) return;
      root.innerHTML = grantResult(choices?{...result,alternatives:programmeAlternatives(choices,result.alternatives)}:result, payload.score, payload.lang);
      root.onclick = (event) => {
        const alt = event.target.closest("[data-alternative]");
        if (alt) {
          const value=choices?resolveProgrammeChoice(choices,alt.dataset.alternative):alt.dataset.alternative;
          if(!value){invalidMajor();return;}
          form.elements.major.value = value;
          form.requestSubmit();
        }
      };
      if (innerWidth < 800)
        root.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      if (form.isConnected)
        errorRoot.textContent =
          error.message || text[payload.lang].error;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = text[lang].submit;
      }
    }
  };
  submitButton.disabled=Boolean(choices&&!choices.length);
}
export function grantMethodSection(metrics, lang) {
  const t = text[lang];
  const mae = metrics?.mae ?? metrics?.rolling_mae ?? metrics?.backtest_mae;
  return `<section class="panel grant-method-section"><span class="eyebrow">GRANT FORECAST · V1</span><h2>${t.how}</h2><p>${t.howCopy}</p><p>${lang === "ru" ? "При достаточной истории используются one-hot группы и квоты, прошлый порог (lag), число грантов, тренд и разрыв в годах. Ridge сравнивается с базовым прогнозом на последующих годах. Сейчас доступен один год: используется последний порог с явно заданным широким разбросом." : "Тарих жеткілікті болса, топ пен квотаның one-hot белгілері, өткен шек (lag), грант саны, тренд және жыл аралығы қолданылады. Ridge кейінгі жылдарда базалық болжаммен салыстырылады. Қазір бір жыл ғана бар: соңғы шек пен анық көрсетілген кең жорамалдық таралу қолданылады."}</p><div class="flow"><span>${lang === "ru" ? "Группа и квота" : "Топ және квота"}</span><span>${lang === "ru" ? "История порогов" : "Өту балдарының тарихы"}</span><span>${lang === "ru" ? "Число грантов" : "Грант саны"}</span><span>${lang === "ru" ? "Порог и неопределённость" : "Шек және белгісіздік"}</span></div><div class="metric-grid"><div class="metric"><strong>${mae == null ? "—" : number(mae)}</strong><span>${t.mae}</span><p>${mae == null ? t.unavailable : ""}</p></div><div class="metric"><strong>${(metrics?.brier_score ?? metrics?.calibration?.brier) == null ? "—" : number(metrics.brier_score ?? metrics.calibration?.brier)}</strong><span>${t.calibration}</span><p>${t.notValidated}</p></div></div><div class="limited-warning"><strong>${t.limited}</strong><p>${t.limitedDetail}</p></div><p>${t.disclaimer}</p><a href="/grant-predictor" data-route class="primary">${lang === "ru" ? "Открыть прогноз гранта" : "Грант болжамын ашу"}</a></section>`;
}
