import {sourceLink as embeddedSourceLink} from './utils/source-link.js';
// Справочник показывает те же записи, которые использует диалоговый менеджер.
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const copy = {
  ru: {
    title: "Справочник AIU",
    intro:
      "Программы, гранты и жизнь в кампусе. Сведения из открытых источников, проверенные при обновлении базы.",
    updated: "Обновлено 25.11.2026",
    notice:
      "Данные из открытых источников требуют проверки в AIU. Цены из предоставленной таблицы не имеют подтверждённого года; баллы относятся к 2025 году.",
    guide: "Справочник AIU",
    programs: "Программы и стоимость",
    grants: "Гранты · 2025",
    campus: "Кампус и общежития",
    clubs: "Студенческие клубы",
    search: "Название, код или группа…",
    code: "Код",
    program: "Программа",
    price: "Тенге в год",
    status: "Достоверность",
    check: "Требует проверки",
    verified: "Подтверждено источником",
    noYear: "Год не указан",
    ask: "Спросить",
    empty: "В базе нет совпадений. Уточните программу в приёмной комиссии.",
    source: "Источник",
    group: "Группа ББ",
    score: "Проходной · 2025",
    count: "Грантов · 2025",
    minimum: "Минимальный порог · 2025",
    general: "Общий конкурс",
    rural: "Сельская квота",
    all: "Все категории",
    costNote:
      "Это предоставленная справочная таблица без подтверждённого года. На официальном сайте есть реестр тарифов 2026–2027: суммы могут отличаться. Проверяйте программу, год набора и курс.",
    scoreNote:
      "Это данные 2025 года, в 2026 году проходные баллы могут измениться. Это не гарантия поступления.",
    official: "Официальный каталог AIU",
    missing: "Нет подтверждённых данных",
    knownClubs:
      "Клубы из базы Qoldau. Полный актуальный список и условия вступления проверяйте на aiu.kz.",
  },
  kk: {
    title: "AIU анықтамалығы",
    intro:
      "Бағдарламалар, гранттар және кампус өмірі. База жаңартылғанда ашық дереккөздерден тексерілген мәліметтер.",
    updated: "Жаңартылды: 25.11.2026",
    notice:
      "Ашық көздерден жиналған деректерді AIU-дан тексеру қажет. Ұсынылған оқу ақысы кестесінің жылы расталмаған; өту балдары 2025 жылға қатысты.",
    guide: "AIU анықтамалығы",
    programs: "Бағдарламалар мен оқу ақысы",
    grants: "Гранттар · 2025",
    campus: "Кампус және жатақханалар",
    clubs: "Студенттік клубтар",
    search: "Атауы, коды немесе тобы…",
    code: "Код",
    program: "Бағдарлама",
    price: "Жылына, теңге",
    status: "Дерек мәртебесі",
    check: "Тексеру қажет",
    verified: "Дереккөз растайды",
    noYear: "Жылы көрсетілмеген",
    ask: "Сұрау",
    empty:
      "Базада сәйкестік жоқ. Қабылдау комиссиясынан бағдарламаны нақтылаңыз.",
    source: "Дереккөз",
    group: "ББ тобы",
    score: "Өту балы · 2025",
    count: "Гранттар · 2025",
    minimum: "Ең төменгі балл · 2025",
    general: "Жалпы конкурс",
    rural: "Ауыл квотасы",
    all: "Барлық санаттар",
    costNote:
      "Бұл — жылы расталмаған ұсынылған анықтамалық кесте. Ресми сайтта 2026–2027 тарифтері бар: сомалар өзгеше болуы мүмкін. Бағдарламаны, қабылдау жылын және курсты тексеріңіз.",
    scoreNote:
      "Бұл 2025 жылғы деректер, 2026 жылы өту балдары өзгеруі мүмкін. Бұл оқуға түсуге кепілдік емес.",
    official: "AIU ресми каталогы",
    missing: "Расталған деректер жоқ",
    knownClubs:
      "Qoldau базасындағы клубтар. Толық тізім мен қосылу шарттарын aiu.kz сайтынан тексеріңіз.",
  },
};
const labels = {
  ru: {
    about_university: "Об университете",
    dormitory_info: "AIU-Dorms",
    dormitory_addresses: "Адреса общежитий",
    dormitory_documents: "Документы для заселения",
    campus_address: "Главный кампус",
    contacts: "Контакты AIU",
    admission_documents: "Документы для поступления",
    double_degree: "Двойной диплом",
    library: "Библиотека",
    canteen: "Столовая",
  },
  kk: {
    about_university: "Университет туралы",
    dormitory_info: "AIU-Dorms",
    dormitory_addresses: "Жатақхана мекенжайлары",
    dormitory_documents: "Орналасу құжаттары",
    campus_address: "Бас кампус",
    contacts: "AIU байланыстары",
    admission_documents: "Қабылдау құжаттары",
    double_degree: "Қос диплом",
    library: "Кітапхана",
    canteen: "Асхана",
  },
};
const truth = (v) => String(v).toLowerCase() === "true";
const money = (v) =>
  v && Number.isFinite(Number(v))
    ? new Intl.NumberFormat("ru-RU").format(Number(v))
    : "—";
function sourceLink(record, text) {
  const url = String(record?.source_url || record?.source || "").match(
    /https?:\/\/[^\s|;,]+/,
  )?.[0];
  return embeddedSourceLink(text,url);
}
export function institutionIntro(lang) {
  const t = copy[lang];
  return `<section class="institution-banner"><div><span class="aiu-wordmark">AIU</span><strong>Astana International University</strong><span class="institution-date">${t.updated}</span></div><p>${t.notice}</p><a href="/aiu" data-route class="text-button">${t.guide}</a></section>`;
}
export function guidePage(lang) {
  const t = copy[lang];
  return `<div class="page-heading"><span class="eyebrow">ASTANA INTERNATIONAL UNIVERSITY</span><h1>${t.title}</h1><p>${t.intro}</p></div>${institutionIntro(lang)}<div class="guide-tabs" role="tablist">${["programs", "grants", "campus", "clubs"].map((tab, i) => `<button role="tab" aria-selected="${i === 0}" data-guide-tab="${tab}" class="${i === 0 ? "active" : ""}">${t[tab]}</button>`).join("")}</div><div id="guide-content" aria-live="polite"><p class="muted">…</p></div>`;
}
export function mountGuide(data, lang, onAsk) {
  const t = copy[lang];
  let selected = "programs",
    query = "",
    category = "all";
  const name = (row) =>
    row[lang === "kk" ? "name_kk" : "name_ru"] ||
    row.name_ru ||
    row.code ||
    row.bb_group;
  const fact = (intent) =>
    data.facts?.[intent]?.[lang] || data.facts?.[intent]?.ru;
  const status = (row) =>
    `<span class="badge ${truth(row.verified) ? "" : "warn"}">${truth(row.verified) ? t.verified : t.check}</span>`;
  function factCard(intent) {
    const r = fact(intent);
    if (!r) return "";
    return `<article class="panel aiu-fact"><h2>${sourceLink(r,labels[lang][intent] || intent)}</h2><p>${esc(r.answer)}</p><div class="fact-footer">${status(r)}${r.year ? `<span class="muted">${esc(r.year)}</span>` : ""}</div></article>`;
  }
  function render() {
    const root = document.querySelector("#guide-content");
    if (!root) return;
    const normalized = query.toLowerCase().trim();
    if (selected === "campus") {
      root.innerHTML = `<div class="aiu-facts">${["about_university", "campus_address", "contacts", "dormitory_info", "dormitory_addresses", "dormitory_documents", "admission_documents", "double_degree", "library", "canteen"].map(factCard).join("")}</div>`;
      return;
    }
    if (selected === "clubs") {
      const clubs = Object.keys(data.facts || {}).filter((i) =>
        i.startsWith("club_"),
      );
      root.innerHTML = `<p class="muted">${t.knownClubs}</p><div class="aiu-facts">${clubs
        .map((i) => {
          const r = fact(i);
          return `<article class="panel aiu-fact"><h2>${sourceLink(r,r?.answer?.split(/[.\n—]/)[0] || i.replace("club_", "").replaceAll("_", " "))}</h2><p>${esc(r?.answer)}</p><div class="fact-footer">${status(r)}${sourceLink(r, t.source)}<button class="text-button" data-guide-ask="${esc(lang === "kk" ? r?.question : r?.question)}">${t.ask}</button></div></article>`;
        })
        .join("")}</div>`;
      return;
    }
    const grants = selected === "grants";
    const rows = (grants ? data.grants : data.programs) || [];
    const filtered = rows.filter(
      (r) =>
        (!normalized ||
          [r.code, r.bb_group, r.name_ru, r.name_kk].some((v) =>
            String(v || "")
              .toLowerCase()
              .includes(normalized),
          )) &&
        (!grants || category === "all" || r.category === category),
    );
    root.innerHTML = `<div class="guide-filter"><label class="sr-only" for="program-search">${t.search}</label><input id="program-search" class="input" placeholder="${t.search}" value="${esc(query)}">${grants ? `<select class="input" id="quota-filter" aria-label="${t.grants}"><option value="all">${t.all}</option><option value="general" ${category === "general" ? "selected" : ""}>${t.general}</option><option value="rural" ${category === "rural" ? "selected" : ""}>${t.rural}</option></select>` : ""}<a class="text-button" href="https://aiu.kz/programs/bachelor?lang=${lang}" target="_blank" rel="noopener noreferrer">${t.official}</a></div><p class="guide-caution">${grants ? t.scoreNote : t.costNote}</p><div class="table-scroll"><table class="program-table"><thead><tr><th>${grants ? t.group : t.code}</th><th>${t.program}</th><th>${grants ? t.score : t.price}</th>${grants ? `<th>${t.count}</th><th>${t.minimum}</th>` : ""}<th>${t.status}</th><th></th></tr></thead><tbody>${filtered.map((row) => `<tr><td><code>${esc(row.code || row.bb_group)}</code></td><td>${sourceLink(row,name(row))}${grants ? `<small>${row.category === "rural" ? t.rural : t.general}</small>` : `<small>${esc(row.bb_group || "")} · ${t.noYear}</small>`}</td><td><strong>${grants ? esc(row.min_grant_score_2025 ?? row.min_score ?? row.score ?? "—") : money(row.price_year_kzt)}</strong></td>${grants ? `<td>${esc(row.grants_count_2025 ?? row.grants_count ?? row.count ?? "—")}</td><td>${esc(row.minimum_score_2025 ?? row.min_admission_score_2025 ?? row.min_admission_score ?? "—")}</td>` : ""}<td>${status(row)}</td><td><button class="secondary" data-guide-ask="${esc(grants ? (lang === "ru" ? `Проходной балл на грант ${row.bb_group} ${row.category === "rural" ? "сельская квота" : ""}` : `Грантқа өту балы ${row.bb_group} ${row.category === "rural" ? "ауыл квотасы" : ""}`) : lang === "ru" ? `Сколько стоит обучение ${row.code}?` : `${row.code} оқу ақысы қанша?`)}">${t.ask}</button></td></tr>`).join("") || `<tr><td colspan="7">${t.empty}</td></tr>`}</tbody></table></div>`;
    const input = root.querySelector("#program-search");
    input.oninput = () => {
      const pos = input.selectionStart;
      query = input.value;
      render();
      const next = document.querySelector("#program-search");
      next.focus();
      next.setSelectionRange(pos, pos);
    };
    const select = root.querySelector("#quota-filter");
    if (select)
      select.onchange = () => {
        category = select.value;
        render();
      };
  }
  document.querySelectorAll("[data-guide-tab]").forEach(
    (button) =>
      (button.onclick = () => {
        selected = button.dataset.guideTab;
        query = "";
        document.querySelectorAll("[data-guide-tab]").forEach((b) => {
          b.classList.toggle("active", b === button);
          b.setAttribute("aria-selected", b === button);
        });
        render();
      }),
  );
  document.querySelector("#guide-content").onclick = (e) => {
    const button = e.target.closest("[data-guide-ask]");
    if (button) onAsk(button.dataset.guideAsk);
  };
  render();
}
