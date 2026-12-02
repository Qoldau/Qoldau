// Каталог — единственный источник фактов для выбранного университета.
import { parseScore, parseQuota, thresholdProbability } from "../grant.js";
import { detectLanguage, respondVariant } from "../responder.js";
let dataPromise, data;
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const loc = (v, lang = "ru") =>
  v && typeof v === "object"
    ? v[lang] || v.ru || v.kk || v.en || ""
    : String(v ?? "");
export const norm = (v) =>
  String(v ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /[әғқңөұүһіё]/g,
      (c) =>
        ({
          ә: "а",
          ғ: "г",
          қ: "к",
          ң: "н",
          ө: "о",
          ұ: "у",
          ү: "у",
          һ: "х",
          і: "и",
          ё: "е",
        })[c],
    )
    .replace(/[^\p{L}\p{N}_\s]/gu, " ")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export async function getCatalog() {
  return (dataPromise ??= fetch("/static/data/catalog.json")
    .then((r) => {
      if (!r.ok) throw Error("Каталог недоступен / Каталог қолжетімсіз");
      return r.json();
    })
    .then((v) => {
      if (!Array.isArray(v.universities) || !Array.isArray(v.cities))
        throw Error("Некорректный каталог");
      data = v;
      return v;
    })
    .catch((e) => {
      dataPromise = undefined;
      throw e;
    }));
}
export function catalog() {
  if (!data) throw Error("Catalog not loaded");
  return data;
}
export const universities = () => catalog().universities;
export const cities = () => catalog().cities;
export const university = (id) => universities().find((u) => u.id === id);
export const city = (id) => cities().find((c) => c.id === id);
const num = (v) =>
  typeof v === "boolean" || v === null || v === undefined || v === ""
    ? null
    : Number.isFinite(Number(v))
      ? Number(v)
      : null;
const year = (v) =>
  num(v) !== null &&
  Number.isInteger(num(v)) &&
  num(v) >= 1900 &&
  num(v) <= 2100
    ? num(v)
    : null;
const web = (v) => {
  try {
    const u = new URL(String(v || ""));
    return ["https:", "http:"].includes(u.protocol) ? String(v) : "";
  } catch {
    return "";
  }
};
const uniq = (rows) => [
  ...new Map(rows.map((r) => [JSON.stringify(r), r])).values(),
];
export function context() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem("qoldau-context") || "null");
  } catch {}
  const u =
    university(saved?.university_id) || university("aiu") || universities()[0];
  if (!u) throw Error("В каталоге нет университетов");
  return { university_id: u.id, city_id: u.cityId };
}
export function selectContext(universityId, cityId) {
  if (universityId && !university(universityId))
    throw Error("Неизвестный университет");
  if (cityId && !city(cityId)) throw Error("Неизвестный город");
  let u = university(universityId);
  if (u && cityId && u.cityId !== cityId)
    throw Error("Университет не относится к выбранному городу");
  if (!u && cityId) u = universities().find((x) => x.cityId === cityId);
  if (!u) return context();
  const value = { university_id: u.id, city_id: u.cityId };
  localStorage.setItem("qoldau-context", JSON.stringify(value));
  return value;
}
const escapeRE = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function mentions(text, aliases) {
  const q = norm(text),
    positions = [];
  for (const raw of aliases.filter(Boolean)) {
    const a = norm(raw);
    if (!a) continue;
    if (
      a === "ну" &&
      !new RegExp(
        "(?<![\\p{L}\\p{N}_])" +
          escapeRE(String(raw).toUpperCase()) +
          "(?![\\p{L}\\p{N}_])",
        "u",
      ).test(text) &&
      !/университет|вуз|nazar|назарбаев/.test(q)
    )
      continue;
    const suffix =
      a.length >= 3 ? "(?:да|де|та|те|га|ге|нын|нин|дан|ден)?" : "";
    const m = q.match(
      new RegExp(
        "(?<![\\p{L}\\p{N}_])" + escapeRE(a) + suffix + "(?![\\p{L}\\p{N}_])",
        "u",
      ),
    );
    if (m) positions.push(m.index);
  }
  return positions.length ? Math.min(...positions) : null;
}
function findUniversities(text) {
  return universities()
    .map((u) => ({
      u,
      p: mentions(text, [
        u.id,
        u.shortName,
        ...Object.values(u.name || {}),
        ...(u.aliases || []),
      ]),
    }))
    .filter((x) => x.p !== null)
    .sort((a, b) => a.p - b.p)
    .map((x) => x.u);
}
function findCities(text) {
  return cities()
    .map((c) => {
      const a = [c.id, ...Object.values(c.name || {}), ...(c.aliases || [])];
      a.push(
        ...a
          .filter((s) => s.length > 4 && s.endsWith("а"))
          .map((s) => s.slice(0, -1) + "е"),
      );
      return { c, p: mentions(text, a) };
    })
    .filter((x) => x.p !== null)
    .sort((a, b) => a.p - b.p)
    .map((x) => x.c);
}
export function detectContext(message) {
  const us = findUniversities(message),
    cs = findCities(message);
  return { university: us[0], city: cs[0], universities: us, cities: cs };
}
export function priceText(item, lang = "ru") {
  const amount = num(item?.amount);
  if (amount === null)
    return lang === "kk"
      ? "ЖОО сайтынан нақтылаңыз"
      : "Уточняйте на сайте вуза";
  const currency =
      item.currency === "KZT" || !item.currency ? "₸" : item.currency,
    period = item.period || "year",
    unit =
      {
        month: lang === "kk" ? "ай" : "месяц",
        year: lang === "kk" ? "жыл" : "год",
        credit: "кредит",
      }[period] || period;
  return (
    new Intl.NumberFormat(lang === "kk" ? "kk-KZ" : "ru-RU").format(amount) +
    " " +
    currency +
    " / " +
    unit +
    (item.year ? " · " + item.year : "")
  );
}
function sequenceRatio(a, b) {
  function blocks(alo, ahi, blo, bhi) {
    let size = 0,
      ai = alo,
      bi = blo,
      prev = new Map();
    for (let i = alo; i < ahi; i++) {
      const next = new Map();
      for (let j = blo; j < bhi; j++)
        if (a[i] === b[j]) {
          const n = (prev.get(j - 1) || 0) + 1;
          next.set(j, n);
          if (n > size) {
            size = n;
            ai = i - n + 1;
            bi = j - n + 1;
          }
        }
      prev = next;
    }
    return size
      ? size +
          (ai > alo && bi > blo ? blocks(alo, ai, blo, bi) : 0) +
          (ai + size < ahi && bi + size < bhi
            ? blocks(ai + size, ahi, bi + size, bhi)
            : 0)
      : 0;
  }
  return a.length + b.length
    ? (2 * blocks(0, a.length, 0, b.length)) / (a.length + b.length)
    : 1;
}
function programRank(text, p) {
  const q = norm(text),
    words = q.split(" "),
    code = String(p.code || "").toLowerCase(),
    group = String(p.bbGroup || "").toLowerCase();
  if ([code, group].some((v) => v && words.includes(v))) return 1;
  let score = 0;
  const names = [...Object.values(p.name || {}), ...(p.aliases || [])]
      .filter(Boolean)
      .map(norm),
    concepts = {
      психолог: /психолог|psiholog|psycholog/,
      менедж: /менедж|management|баскар/,
      право: /право|кукык|юрист|law/,
      финанс: /финанс|каржы|finance/,
      эконом: /эконом|econom/,
      информ:
        /\bit\b|айти|информацион|акпараттык|программир|программная инженер|software|computer/,
    };
  for (const n of names) {
    if (n.length >= 4 && q.includes(n)) score = Math.max(score, 0.97);
    for (const [c, re] of Object.entries(concepts))
      if (
        re.test(q) &&
        (n.includes(c) ||
          (c === "информ" &&
            /программ|software|computer|акпарат|компьют|есептеу/.test(n)) ||
          (c === "право" && n.includes("кукык")))
      )
        score = Math.max(
          score,
          c === "психолог" && n.includes("педагог") && !q.includes("педагог")
            ? 0.72
            : 0.9,
        );
    for (const w of n.split(" "))
      if (w.length >= 5)
        for (const t of words)
          if (t.length >= 5 && sequenceRatio(w, t) >= 0.85)
            score = Math.max(score, 0.82);
  }
  return score;
}
function matchingPrograms(u, text) {
  const rows = (u.programs || [])
    .map((p) => ({ p, s: programRank(text, p) }))
    .sort((a, b) => b.s - a.s);
  if (!rows.length || rows[0].s < 0.7) return [];
  const cutoff = rows[0].s === 1 ? 1 : rows[0].s - 0.025;
  return rows.filter((x) => x.s >= cutoff).map((x) => x.p);
}
export const matchProgram = (u, major) => matchingPrograms(u, major)[0];
const knownGrant = (p, quota = "general") =>
  num(p.grant?.score) !== null &&
  num(p.grant.score) >= 0 &&
  num(p.grant.score) <= 140 &&
  year(p.grant?.year) !== null &&
  web(p.grant?.sourceUrl) &&
  (p.grant.quota || "general") === quota;
export const knownThresholds = (u, quota = "general") =>
  (u.programs || []).filter((p) => knownGrant(p, quota));
export function grantGroupsFor(u) {
  const groups = new Map();
  for (const p of u.programs || []) {
    const id = p.bbGroup || p.code;
    if (!id) continue;
    if (!groups.has(id))
      groups.set(id, {
        bb_group: id,
        name_ru: loc(p.name, "ru"),
        name_kk: loc(p.name, "kk"),
        bb_name_ru: loc(p.name, "ru"),
        bb_name_kk: loc(p.name, "kk"),
        quotas: [],
        years: [],
        data_available: false,
      });
    const r = groups.get(id);
    if (knownGrant(p, p.grant?.quota || "general")) {
      r.data_available = true;
      if (!r.quotas.includes(p.grant.quota || "general"))
        r.quotas.push(p.grant.quota || "general");
      if (!r.years.includes(year(p.grant.year)))
        r.years.push(year(p.grant.year));
    }
  }
  return [...groups.values()];
}
function sources(u, rows = []) {
  let found = [];
  for (const r of rows) {
    const url = web(r?.sourceUrl || r?.source_url || r?.url);
    if (url)
      found.push({ url, verified: r.verified === true, year: year(r.year) });
  }
  found = uniq(found);
  if (!found.length)
    found = (u.sources?.length ? u.sources.map((r) => r.url) : [u.website])
      .map(web)
      .filter(Boolean)
      .map((url) => ({ url, verified: false, year: null }));
  return found;
}
const contact = (u, lang) => {
  const v = [
    ...(u.contacts?.phones || []),
    ...(u.contacts?.emails || []),
    u.website,
  ].filter(Boolean);
  return v.length
    ? (lang === "ru" ? "Контакты: " : "Байланыс: ") + v.join("; ")
    : "";
};
const scenarioConfig = { score_min: 0, score_max: 140, interval_level: 0.8 };
function interval(center) {
  return [0.1, 0.9].map((p) => {
    let lo = 0,
      hi = 140;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (thresholdProbability(mid, center, 12, scenarioConfig) < p) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 100) / 100;
  });
}
function recommendations(id, score, bbGroup, y, quota, probability) {
  if (!bbGroup || !y) return [];
  const rows = [];
  for (const u of universities()) {
    if (u.id === id) continue;
    for (const p of u.programs || []) {
      if (
        p.bbGroup !== bbGroup ||
        !knownGrant(p, quota) ||
        year(p.grant.year) !== Number(y)
      )
        continue;
      const threshold = num(p.grant.score),
        chance = thresholdProbability(score, threshold, 12, scenarioConfig);
      if (chance > probability + 1e-6)
        rows.push({
          university_id: u.id,
          city_id: u.cityId,
          university: u.shortName,
          bb_group: p.bbGroup,
          name_ru: loc(p.name, "ru"),
          name_kk: loc(p.name, "kk"),
          probability: Math.round(chance * 1e6) / 1e6,
          last_year_threshold: threshold,
          margin: score - threshold,
          year: Number(y),
          quota,
          sourceUrl: p.grant.sourceUrl,
        });
    }
  }
  rows.sort((a, b) => b.probability - a.probability);
  const seen = new Set();
  return rows
    .filter((r) => {
      const key = r.university_id + "|" + r.bb_group;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}
export async function predictCatalogGrant(body, aiuPredict) {
  await getCatalog();
  const lang = ["kk", "kz"].includes(body.lang) ? "kk" : "ru";
  if (!body.university_id && body.city_id) {
    if (!city(body.city_id)) throw Error("Неизвестный город");
    return {
      probability: null,
      data_available: false,
      university_id: null,
      city_id: body.city_id,
      message:
        lang === "ru"
          ? "Выберите университет для прогноза"
          : "Болжам үшін университетті таңдаңыз",
      universities: universities().filter((u) => u.cityId === body.city_id),
      sources: [],
    };
  }
  const id = body.university_id || "aiu",
    u = university(id);
  if (!u) throw Error("Неизвестный университет");
  if (body.city_id && u.cityId !== body.city_id)
    throw Error("Университет не относится к выбранному городу");
  const score = num(body.score),
    quota = body.quota || "general";
  if (score === null || score < 0 || score > 140)
    throw Error("Балл должен быть от 0 до 140");
  if (!["general", "rural"].includes(quota))
    throw Error("Неизвестная категория конкурса");
  if (id === "aiu") {
    const r = await aiuPredict({ ...body, score });
    return {
      ...r,
      university_id: id,
      city_id: u.cityId,
      data_available: true,
      cross_university_alternatives: recommendations(
        id,
        score,
        r.bb_group,
        r.last_year,
        quota,
        r.probability || 0,
      ),
    };
  }
  const ps = matchingPrograms(u, body.major),
    base = {
      university_id: id,
      city_id: u.cityId,
      score,
      major: body.major,
      quota,
      probability: null,
      label: null,
      forecast_threshold: null,
      forecast_year: null,
      interval: null,
      last_year_threshold: null,
      last_year: null,
      margin: null,
      grants_count: null,
      alternatives: [],
      cross_university_alternatives: [],
      data_available: false,
      limited_data: true,
      sources: sources(u),
      model_version: "catalog-history-v1",
      probability_kind: "unavailable",
      bb_group: ps[0]?.bbGroup || null,
      name_ru: ps[0] ? loc(ps[0].name, "ru") : body.major,
      name_kk: ps[0] ? loc(ps[0].name, "kk") : body.major,
    };
  const known = ps.filter((p) => knownGrant(p, quota));
  if (!known.length) {
    const message =
      (lang === "ru"
        ? `${u.shortName}: [НЕТ ДАННЫХ: исторический проходной балл для выбранной программы и квоты]. Вероятность не рассчитана.\n`
        : `${u.shortName}: [НЕТ ДАННЫХ: таңдалған бағдарлама мен квотаның тарихи өту балы]. Ықтималдық есептелмеді.\n`) +
      contact(u, lang);
    return { ...base, message, warnings: [message] };
  }
  const distinct = new Set(
    known.map((p) =>
      JSON.stringify([
        p.bbGroup || p.code,
        num(p.grant.score),
        year(p.grant.year),
      ]),
    ),
  );
  if (distinct.size > 1) {
    const message =
      lang === "ru"
        ? "Уточните программу: найдено несколько разных исторических результатов."
        : "Бағдарламаны нақтылаңыз: бірнеше түрлі тарихи нәтиже табылды.";
    return {
      ...base,
      message,
      warnings: [message],
      suggestions: known.map((p) => ({ code: p.code, name: p.name })),
    };
  }
  const p = known[0],
    g = p.grant,
    center = num(g.score),
    y = year(g.year),
    probability = thresholdProbability(score, center, 12, scenarioConfig),
    key = probability >= 0.75 ? "high" : probability >= 0.4 ? "medium" : "low",
    label = {
      ru: { high: "Высокая", medium: "Средняя", low: "Низкая" },
      kk: { high: "Жоғары", medium: "Орташа", low: "Төмен" },
    }[lang][key],
    warning =
      lang === "ru"
        ? `Это сценарий относительно опубликованного порога ${y} с допущением σ=12 баллов, а не обученная вероятность поступления. Интервал 80% сценарный; калибровка по этому вузу не выполнена. Это не гарантия.`
        : `Бұл ${y} жылғы жарияланған шекке қатысты σ=12 балл жорамалымен жасалған сценарий; оқуға түсу ықтималдығын үйретілген модельмен бағалау емес. 80% аралық сценарийлік; бұл университет үшін калибрлеу жүргізілмеген. Бұл кепілдік емес.`,
    alts = recommendations(id, score, p.bbGroup, y, quota, probability);
  return {
    ...base,
    data_available: true,
    probability: Math.round(probability * 1e6) / 1e6,
    label,
    label_key: key,
    forecast_threshold: center,
    interval: interval(center),
    interval_level: 0.8,
    last_year_threshold: center,
    last_year: y,
    margin: score - center,
    grants_count: g.grantsCount ?? g.grants_count ?? null,
    bb_group: p.bbGroup || null,
    name_ru: loc(p.name, "ru"),
    name_kk: loc(p.name, "kk"),
    history: [{ year: y, min_score: center }],
    sources: sources(u, [g]),
    warnings: [warning],
    message: `${u.shortName}: ${loc(p.name, lang)} — ${label}, ${(probability * 100).toFixed(0)}%.\n${warning}`,
    uncertainty_method: "assumed_sigma_12_last_threshold",
    probability_kind: "historical_threshold_scenario",
    scenario_assumptions: { sigma: 12, calibrated: false },
    alternatives: alts,
    cross_university_alternatives: alts,
  };
}
function selection(body, session) {
  const previous = session.catalog_state || {
      ...context(),
      language: "ru",
      major: null,
      score: null,
      quota: null,
      grant_pending: false,
      recent_intents: [],
      response_state: {},
    },
    s = { ...previous },
    old = s.university_id;
  if (body.university_id) {
    const u = university(body.university_id);
    if (!u) throw Error("Неизвестный университет");
    if (body.city_id && u.cityId !== body.city_id)
      throw Error("Университет не относится к выбранному городу каталога");
    s.university_id = u.id;
    s.city_id = u.cityId;
  } else if (body.city_id) {
    if (!city(body.city_id)) throw Error("Неизвестный город");
    if (s.city_id !== body.city_id)
      s.university_id =
        universities().find((u) => u.cityId === body.city_id)?.id || null;
    s.city_id = body.city_id;
  }
  const us = findUniversities(body.message),
    cs = findCities(body.message);
  if (us.length === 1) {
    s.university_id = us[0].id;
    s.city_id = us[0].cityId;
  } else if (!us.length && cs.length) {
    if (s.city_id !== cs[0].id)
      s.university_id =
        universities().find((u) => u.cityId === cs[0].id)?.id || null;
    s.city_id = cs[0].id;
  }
  if (s.university_id !== old) {
    s.major = null;
    s.score = null;
    s.quota = null;
    s.grant_pending = false;
  }
  s.language = detectLanguage(
    body.message,
    body.language_explicit === false ? "auto" : body.lang || "auto",
    s.language || "ru",
  );
  session.catalog_state = s;
  if (s.university_id) selectContext(s.university_id, s.city_id);
  return { s, us, cs };
}
function response(s, intent, answer, us, extra = {}, rows = []) {
  s.last_intent = intent;
  s.recent_intents = [...(s.recent_intents || []), intent].slice(-3);
  s.response_state ??= {};
  const v = respondVariant({ answer }, intent, s.language, s.response_state),
    ss = uniq(us.flatMap((u) => sources(u, rows))),
    slots = Object.fromEntries(
      Object.entries({
        specialty: s.major,
        score: s.score,
        quota: s.quota,
        language: s.language,
      }).filter(([, v]) => v !== null && v !== undefined),
    );
  return {
    message_id: crypto.randomUUID(),
    intent,
    confidence: 1,
    answer: v.answer,
    variant_id: v.variant_id,
    suggestions: [],
    fallback: false,
    contact_offered: false,
    sources: ss,
    verified: ss.length > 0 && ss.every((x) => x.verified),
    year: null,
    lang: s.language,
    university_id: s.university_id,
    city_id: s.city_id,
    catalog_universities: us.map((u) => u.id),
    fact_cards: [],
    routing: "catalog_rule",
    template_source: "data/catalog.json",
    recent_intents: [...s.recent_intents],
    slots,
    ...extra,
  };
}
function missing(s, u, intent, subject) {
  const answer =
    (s.language === "ru"
      ? `${u.shortName}: [НЕТ ДАННЫХ: ${subject}]. Подтверждённых данных для этого вуза в каталоге нет.\n`
      : `${u.shortName}: [НЕТ ДАННЫХ: ${subject}]. Бұл университет бойынша каталогта расталған дерек жоқ.\n`) +
    contact(u, s.language);
  return response(s, intent, answer, [u], {
    verified: false,
    contact_offered: true,
    data_available: false,
  });
}
function newIntent(text, us, cs) {
  const q = norm(text),
    dorm = /общеж|общаг|жатак|dorm/.test(q);
  if (/дешев|недорог|арзан|cheaper|afford/.test(q))
    return "cheaper_universities";
  if (/сравн|салыстыр|compare|\bvs\b/.test(q) || us.length > 1)
    return "compare_universities";
  if (
    dorm &&
    !us.length &&
    (cs.length || /каких|университет|вуз|кай|бар|find|ізде|изде/.test(q))
  )
    return "dormitory_search";
  if (
    /университет|вузы|вузов|вуз|универ|университеттер|универлер/.test(q) &&
    (cs.length || /какие|список|перечень|тізім|тизим|кайсы/.test(q))
  )
    return "city_universities";
  if (cs.length && !us.length && q.split(" ").length <= 2)
    return "city_universities";
  return null;
}
function cityReply(s) {
  const us = universities().filter((u) => !s.city_id || u.cityId === s.city_id),
    name = loc(city(s.city_id)?.name, s.language),
    title =
      s.language === "ru"
        ? `Подборка вузов для города/региона ${name}:`
        : `${name} қаласы/өңірі бойынша университеттер:`,
    lines = us.map(
      (u) =>
        "• " +
        u.shortName +
        " — " +
        loc(u.name, s.language) +
        (loc(u.locationNote, s.language)
          ? ". " + loc(u.locationNote, s.language)
          : ""),
    );
  if (!lines.length)
    lines.push(
      s.language === "ru"
        ? "[НЕТ ДАННЫХ: университеты выбранного города]"
        : "[НЕТ ДАННЫХ: таңдалған қаланың университеттері]",
    );
  return response(s, "city_universities", title + "\n" + lines.join("\n"), us, {
    universities: us,
    suggestions: us
      .slice(0, 5)
      .map((u) => ({
        intent: "about_university",
        label: u.shortName || u.id,
        message:
          (s.language === "ru" ? "Расскажите о" : "Ақпарат беріңіз:") +
          " " +
          (u.shortName || u.id),
      })),
  });
}
function compareReply(s, mentioned) {
  const us = mentioned.length
      ? mentioned
      : universities()
          .filter((u) => !s.city_id || u.cityId === s.city_id)
          .slice(0, 5),
    lines = us.map(
      (u) =>
        `${u.shortName}: ${loc(u.address, s.language) || "[НЕТ ДАННЫХ: адрес]"}. ${u.website || ""}` +
        (loc(u.locationNote, s.language)
          ? "\n" + loc(u.locationNote, s.language)
          : "") +
        (loc(u.verification?.notes, s.language)
          ? "\n" + loc(u.verification.notes, s.language)
          : ""),
    );
  lines.push(
    s.language === "ru"
      ? "Цены и проходные баллы сравниваются только при совпадении программы, года и категории конкурса. Пропуски не означают нулевую стоимость или отсутствие общежития."
      : "Баға мен өту балдары бағдарлама, жыл және конкурс санаты сәйкес болғанда ғана салыстырылады. Бос дерек тегін оқу немесе жатақхана жоқ дегенді білдірмейді.",
  );
  return response(s, "compare_universities", lines.join("\n\n"), us, {
    comparison: us,
  });
}
function dormReply(s, us, intent = "dormitory_search") {
  const lines = [],
    rows = [],
    found = [];
  for (const u of us)
    for (const d of u.dormitories || []) {
      let line =
        u.shortName +
        ": " +
        loc(d.name, s.language) +
        (loc(d.address, s.language) ? " — " + loc(d.address, s.language) : "");
      const p = d.price || {},
        amount = num(p.amount);
      line +=
        amount !== null && web(p.sourceUrl)
          ? `; ${amount} ${p.currency || "KZT"}/${p.period || "month"} (${p.year || "[НЕТ ДАННЫХ: год]"})`
          : "; [НЕТ ДАННЫХ: стоимость проживания]";
      lines.push(line);
      rows.push(d, p);
      found.push({ university_id: u.id, ...d });
    }
  const answer = lines.length
    ? lines.join("\n") +
      "\n" +
      (s.language === "ru"
        ? "Неуказанная цена требует уточнения в соответствующем вузе."
        : "Көрсетілмеген бағаны тиісті университеттен нақтылау қажет.")
    : s.language === "ru"
      ? "[НЕТ ДАННЫХ: подтверждённые сведения об общежитиях для выбранных вузов]. Проверьте официальные страницы."
      : "[НЕТ ДАННЫХ: таңдалған университеттердің жатақханалары туралы расталған мәлімет]. Ресми сайттарды тексеріңіз.";
  return response(
    s,
    intent,
    answer,
    us,
    { dormitories: found, data_available: !!found.length },
    rows,
  );
}
function cheapReply(s, message, explicit) {
  const us =
      explicit.length > 1
        ? explicit
        : universities().filter((u) => !s.city_id || u.cityId === s.city_id),
    entries = [];
  let unknown = 0;
  for (const u of us)
    for (const p of matchingPrograms(u, message)) {
      const t = p.tuition || {},
        amount = num(t.amount),
        y = year(t.year);
      if (amount === null || y === null || !web(t.sourceUrl)) {
        unknown++;
        continue;
      }
      entries.push({
        university_id: u.id,
        university: u.shortName,
        program: loc(p.name, s.language),
        code: p.code,
        bb_group: p.bbGroup,
        amount,
        year: y,
        currency: t.currency || "KZT",
        period: t.period || "year",
        sourceUrl: t.sourceUrl,
        verified: t.verified === true,
        conditions: loc(u.verification?.notes, s.language),
      });
    }
  const buckets = new Map();
  for (const r of entries) {
    const key = JSON.stringify([
      r.bb_group || norm(r.program),
      r.year,
      r.currency,
      r.period,
    ]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  const eligible = [...buckets.values()].filter(
    (rows) => new Set(rows.map((r) => r.university_id)).size >= 2,
  );
  if (!eligible.length)
    return response(
      s,
      "cheaper_universities",
      s.language === "ru"
        ? "[НЕТ ДАННЫХ: сопоставимые цены одной программы за один год минимум в двух вузах]. Не могу достоверно назвать самый дешёвый вариант. Уточните программу или проверьте официальные тарифы."
        : "[НЕТ ДАННЫХ: бір бағдарлама мен бір жыл бойынша кемінде екі университеттің салыстырмалы бағасы]. Ең арзан нұсқаны сенімді атай алмаймын. Бағдарламаны нақтылаңыз немесе ресми тарифтерді тексеріңіз.",
      us,
      { comparison: [], comparable: false, unknown_prices: unknown },
    );
  eligible.sort((a, b) => b[0].year - a[0].year);
  const chosen = eligible[0].sort((a, b) => a.amount - b.amount),
    lines = chosen.map(
      (r) =>
        `${r.university}: ${r.program} — ${r.amount} ${r.currency}/${r.period}, ${r.year}` +
        (r.conditions ? "\n" + r.conditions : ""),
    );
  lines.push(
    s.language === "ru"
      ? "Сравнение ограничено известными тарифами одного года; неизвестные и несопоставимые цены исключены."
      : "Салыстыру бір жылдағы белгілі тарифтермен шектелген; белгісіз және сәйкес емес бағалар енгізілмеді.",
  );
  return response(
    s,
    "cheaper_universities",
    lines.join("\n"),
    us,
    { comparison: chosen, comparable: true, unknown_prices: unknown },
    chosen,
  );
}
async function grantChat(s, u, message, predicted, confidence) {
  const q = norm(message),
    lang = s.language;
  if (
    /weather|погод|дожд|ауа рай|жанбыр|анекдот|политик/.test(q) &&
    !/грант|grant/.test(q)
  ) {
    s.grant_pending = false;
    return null;
  }
  const score = parseScore(message),
    quota = parseQuota(message),
    personal =
      score !== null && /у меня|набрал|менде|мен |жина|балым|алдым/.test(q),
    prediction =
      /прогноз|вероят|шанс|болжа|ыктимал|мумкин|хватит.{0,20}(на|грант)|грант.{0,25}(жет|тус|алам)/.test(
        q,
      ),
    topic = /грант|grant|бюджет/.test(q) || (prediction && s.major),
    newTopic =
      /библиот|общеж|общаг|жатак|клуб|club|адрес|контакт|телефон|стоим|акысы|расписан|кесте/.test(
        q,
      );
  if (s.grant_pending && newTopic && !topic && score === null)
    s.grant_pending = false;
  if (
    !(
      s.grant_pending ||
      (s.last_intent === "grant_prediction" &&
        (score !== null || quota !== null)) ||
      (predicted === "grant_prediction" && confidence >= 0.55) ||
      (topic && (prediction || personal))
    )
  )
    return null;
  s.grant_pending = true;
  if (score !== null) {
    if (score < 0 || score > 140) {
      s.score = null;
      return response(
        s,
        "grant_prediction",
        lang === "ru"
          ? "Укажите корректный балл ҰБТ от 0 до 140."
          : "ҰБТ балын 0–140 аралығында дұрыс көрсетіңіз.",
        [u],
        { missing_slot: "score" },
      );
    }
    s.score = score;
  }
  if (quota) s.quota = quota;
  const ps = matchingPrograms(u, message);
  if (ps.length) s.major = ps[0].code || loc(ps[0].name, lang);
  const missing =
    s.score === null || s.score === undefined
      ? "score"
      : !s.major
        ? "major"
        : !s.quota
          ? "quota"
          : null;
  if (missing) {
    const prompts = {
      score: ["Какой у вас балл ҰБТ?", "ҰБТ балыңыз қанша?"],
      major: [
        "Для какой программы рассчитать сценарий?",
        "Қай бағдарлама бойынша сценарийді есептейін?",
      ],
      quota: [
        "Какую категорию учитывать: общий конкурс или сельскую квоту?",
        "Қай санатты ескерейін: жалпы конкурс па, әлде ауыл квотасы ма?",
      ],
    };
    let choices = [];
    if (missing === "major")
      choices = (u.programs || [])
        .slice(0, 5)
        .map((p) => ({
          intent: "grant_prediction",
          label: loc(p.name, lang),
          message: p.code || loc(p.name, lang),
        }));
    else if (missing === "quota")
      choices = (
        lang === "ru"
          ? ["Общий конкурс", "Сельская квота"]
          : ["Жалпы конкурс", "Ауыл квотасы"]
      ).map((label) => ({ intent: "grant_prediction", label, message: label }));
    return response(
      s,
      "grant_prediction",
      prompts[missing][lang === "kk" ? 1 : 0],
      [u],
      { missing_slot: missing, suggestions: choices },
    );
  }
  const r = await predictCatalogGrant({
    university_id: u.id,
    score: s.score,
    major: s.major,
    quota: s.quota,
    lang,
  });
  s.grant_pending = false;
  return response(s, "grant_prediction", r.message, [u], {
    sources: r.sources,
    grant_prediction: r,
    data_available: r.data_available,
    year: r.last_year,
  });
}
function onlyUniversity(message, u) {
  let residual = norm(message),
    found = false;
  const aliases = [
    u.id,
    u.shortName,
    ...(u.aliases || []),
    ...Object.values(u.name || {}),
  ]
    .filter(Boolean)
    .map(norm)
    .sort((a, b) => b.length - a.length);
  for (const a of aliases) {
    const re = new RegExp(
      "(?<![\\p{L}\\p{N}_])" +
        escapeRE(a) +
        "(?:да|де|та|те|га|ге|нын|нин|дан|ден)?(?![\\p{L}\\p{N}_])",
      "gu",
    );
    residual = residual.replace(re, () => {
      found = true;
      return " ";
    });
  }
  const allowed = new Set([
    "о",
    "об",
    "про",
    "расскажи",
    "расскажите",
    "туралы",
    "акпарат",
    "бериниз",
    "info",
    "about",
  ]);
  return (
    found &&
    residual
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .every((w) => allowed.has(w))
  );
}
async function institutionReply(s, u, message, predicted, confidence) {
  const lang = s.language,
    q = norm(message),
    ps = matchingPrograms(u, message);
  if (
    ps.length &&
    programRank(message, ps[0]) >= 0.9 &&
    new Set(ps.map((p) => p.bbGroup || p.code)).size === 1
  )
    s.major = ps[0].code || loc(ps[0].name, lang);
  const gr = await grantChat(s, u, message, predicted, confidence);
  if (gr) return gr;
  let intent = predicted;
  const outside = /weather|погод|дожд|ауа рай|жанбыр|анекдот|политик/.test(q);
  if (outside) intent = "out_of_scope";
  else if (/общеж|общаг|жатак|dorm/.test(q))
    return dormReply(s, [u], "dormitory_info");
  else if (/стоим|цена|акысы|tuition|price/.test(q)) intent = "tuition_fees";
  else if (/клуб|club/.test(q)) intent = "student_clubs";
  else if (/адрес|мекенжай|где наход|кампус|корпус|building/.test(q))
    intent = "campus_address";
  else if (/телефон|контакт|байланыс|email|почта/.test(q)) intent = "contacts";
  else if (/факульт|бағдарлам|багдарлам|программ|мамандык|специальност/.test(q))
    intent = "courses_programs";
  else if (onlyUniversity(message, u)) intent = "about_university";
  const name = u.shortName || loc(u.name, lang);
  if (["grant_prediction", "grants_passing_scores"].includes(intent)) {
    const quota = parseQuota(message) || "general",
      known = matchingPrograms(u, message).filter((p) => knownGrant(p, quota));
    if (!known.length)
      return missing(
        s,
        u,
        intent,
        lang === "ru"
          ? "исторические проходные баллы на грант"
          : "грантқа тарихи өту балдары",
      );
    const lines = known.map(
      (p) =>
        `${name}: ${loc(p.name, lang)} — ${p.grant.score}, ${p.grant.year}, ${p.grant.quota || "general"}`,
    );
    lines.push(
      lang === "ru"
        ? "Это исторические результаты конкурса, а не минимальный порог допуска и не гарантия поступления."
        : "Бұл конкурс тарихындағы нәтиже; қабылдаудың ең төменгі талабы немесе оқуға түсу кепілдігі емес.",
    );
    return response(
      s,
      intent,
      lines.join("\n"),
      [u],
      {},
      known.map((p) => p.grant),
    );
  }
  if (intent === "tuition_fees") {
    let rows = matchingPrograms(u, message);
    if (
      !rows.length &&
      s.major &&
      /^(?:а )?(?:сколько стоит|сколько это стоит|стоимость|канша|оку акысы)$/.test(
        q,
      )
    )
      rows = matchingPrograms(u, s.major);
    if (!rows.length) {
      const r = missing(
          s,
          u,
          intent,
          lang === "ru"
            ? "стоимость выбранной программы"
            : "таңдалған бағдарламаның оқу ақысы",
        ),
        prefix = lang === "ru" ? "Стоимость" : "Оқу ақысы";
      r.suggestions = (u.programs || [])
        .slice(0, 5)
        .map((p) => ({
          intent,
          label: loc(p.name, lang),
          message: `${prefix}: ${name} ${p.code || ""} ${loc(p.name, lang)}`,
        }));
      return r;
    }
    s.major = rows[0].code || loc(rows[0].name, lang);
    const lines = rows.map((p) => {
        const t = p.tuition || {},
          amount = num(t.amount),
          label = `${name}: ${loc(p.name, lang)} (${p.code || ""})`;
        return amount === null || !web(t.sourceUrl)
          ? label + ": [НЕТ ДАННЫХ: стоимость обучения]"
          : `${label}: ${amount} ${t.currency || "KZT"}/${t.period || "year"}, ${t.year || "[НЕТ ДАННЫХ: год]"}`;
      }),
      ts = rows.map((p) => p.tuition || {});
    const priceSummary = lines.join("\n"),
      conditions = loc(u.verification?.notes, lang);
    if (conditions) lines.push(conditions);
    return response(
      s,
      intent,
      lines.join("\n"),
      [u],
      {
        fact_cards: [
          {
            kind: "tuition",
            title: name,
            value: priceSummary,
            detail: conditions,
            sources: sources(u, ts),
          },
        ],
      },
      ts,
    );
  }
  const faq = (u.faq || []).find(
    (f) => f.intent === intent && loc(f.answer, lang),
  );
  if (faq)
    return response(
      s,
      intent,
      loc(faq.answer, lang),
      [u],
      { routing: "intent_classifier" },
      [faq],
    );
  if (intent === "contacts")
    return response(s, intent, name + "\n" + contact(u, lang), [u], {}, [
      u.contacts || {},
    ]);
  if (["campus_address", "campus_map_location"].includes(intent)) {
    const address = loc(u.address, lang),
      buildings = (u.buildings || [])
        .filter((b) => loc(b.address, lang))
        .map((b) => loc(b.name, lang) + ": " + loc(b.address, lang));
    if (!address && !buildings.length)
      return missing(
        s,
        u,
        intent,
        lang === "ru" ? "адрес и корпуса" : "мекенжай және ғимараттар",
      );
    const note = loc(u.locationNote, lang),
      answer = (
        name +
        ": " +
        address +
        "\n" +
        buildings.join("\n") +
        (note ? "\n" + note : "")
      ).trim();
    return response(
      s,
      intent,
      answer,
      [u],
      {
        fact_cards: [
          {
            kind: "address",
            title: name,
            value: address,
            detail: note,
            sources: sources(u),
          },
        ],
      },
      u.buildings || [],
    );
  }
  if (intent === "student_clubs" || intent.startsWith("club_")) {
    if (!u.clubs?.length)
      return missing(
        s,
        u,
        "student_clubs",
        lang === "ru" ? "студенческие клубы" : "студенттік клубтар",
      );
    return response(
      s,
      "student_clubs",
      name + ":\n" + u.clubs.map((c) => "• " + loc(c.name, lang)).join("\n"),
      [u],
      {},
      u.clubs,
    );
  }
  if (intent === "courses_programs") {
    const rows = /факульт|school|faculty|мектеп/.test(q)
      ? u.faculties || []
      : u.programs || [];
    if (!rows.length)
      return missing(
        s,
        u,
        intent,
        lang === "ru"
          ? "факультеты и программы"
          : "факультеттер және бағдарламалар",
      );
    return response(
      s,
      intent,
      name +
        ":\n" +
        rows
          .map((r) => "• " + ((r.code || "") + " " + loc(r.name, lang)).trim())
          .join("\n"),
      [u],
      {},
      rows,
    );
  }
  if (intent === "about_university")
    return response(
      s,
      intent,
      loc(u.name, lang) +
        (loc(u.description, lang) ? "\n" + loc(u.description, lang) : "") +
        "\n" +
        (u.website || ""),
      [u],
    );
  if (["greeting", "goodbye", "thanks", "out_of_scope"].includes(intent)) {
    const phrases = {
      greeting: [
        "Здравствуйте! Выбран университет ",
        "Сәлеметсіз бе! Таңдалған университет: ",
      ],
      goodbye: [
        "До свидания! Вы можете вернуться к вопросам о ",
        "Сау болыңыз! Кейін осы университет туралы сұрай аласыз: ",
      ],
      thanks: [
        "Рад помочь. Текущий университет: ",
        "Көмектескеніме қуаныштымын. Қазір таңдалған университет: ",
      ],
      out_of_scope: [
        "Я помогаю с вопросами обучения, поступления и кампуса. Текущий университет: ",
        "Мен оқу, қабылдау және кампус туралы сұрақтарға көмектесемін. Таңдалған университет: ",
      ],
    };
    return response(
      s,
      intent,
      phrases[intent][lang === "kk" ? 1 : 0] + name,
      [u],
      { fallback: intent === "out_of_scope" },
    );
  }
  return missing(
    s,
    u,
    intent,
    lang === "ru" ? "запрошенные сведения" : "сұралған мәлімет",
  );
}
export async function catalogChat(body, predict, aiuChat, aiuGrant, session) {
  await getCatalog();
  const { s, us, cs } = selection(body, session),
    intent = newIntent(body.message, us, cs);
  let r;
  if (intent === "city_universities") r = cityReply(s);
  else if (intent === "compare_universities") r = compareReply(s, us);
  else if (intent === "dormitory_search")
    r = dormReply(
      s,
      universities().filter((u) => !s.city_id || u.cityId === s.city_id),
    );
  else if (intent === "cheaper_universities")
    r = cheapReply(s, body.message, us);
  else if (!s.university_id) r = cityReply(s);
  else if (s.university_id === "aiu") {
    r = await aiuChat(
      { ...body, university_id: "aiu", city_id: s.city_id },
      session,
    );
    if (r.grant_prediction) {
      const g = r.grant_prediction;
      g.cross_university_alternatives = recommendations(
        "aiu",
        g.score || 0,
        g.bb_group,
        g.last_year,
        g.quota || "general",
        g.probability || 0,
      );
    }
    return { ...r, university_id: "aiu", city_id: s.city_id };
  } else {
    const p = await predict(body.message);
    r = await institutionReply(
      s,
      university(s.university_id),
      body.message,
      p.intent,
      p.confidence,
    );
    r.classifier_intent = p.intent;
    r.classifier_confidence = p.confidence;
  }
  r.router = r.routing;
  return r;
}
