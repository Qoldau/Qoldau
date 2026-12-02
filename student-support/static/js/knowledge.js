// Структурированные ответы берутся только из экспортированных CSV.
const WARN = {
  ru: "Информация может быть неактуальной, проверьте на aiu.kz или в приёмной комиссии",
  kk: "Ақпарат ескірген болуы мүмкін, aiu.kz сайтынан немесе қабылдау комиссиясынан тексеріңіз",
};
const SCORE_WARN = {
  ru: "Это данные 2025 года, в 2026 году проходные баллы могут измениться. Это не гарантия поступления",
  kk: "Бұл 2025 жылғы деректер, 2026 жылы өту балдары өзгеруі мүмкін. Бұл оқуға түсуге кепілдік емес",
};
const ALIASES = {
  dormitory: "dormitory_info",
  campus_map_location: "campus_address",
  contacts_admission_office: "contacts",
};
const SEMANTIC = {
  психолог: ["психолог", "psiholog", "psikholog", "psycholog"],
  право: [
    "право",
    "праве",
    "права",
    "юрист",
    "юриспруд",
    "кукык",
    "quqyq",
    "kukyk",
    "law",
  ],
  менеджмент: [
    "менедж",
    "менеж",
    "мендж",
    "management",
    "menedzh",
    "menedj",
    "баскар",
  ],
  "информационные технологии": [
    "айти",
    "информационн",
    "акпараттык",
    "informati",
    "information technology",
  ],
  финанс: ["финанс", "каржы", "finance"],
  экономик: ["экономик", "econom"],
  дизайн: ["дизайн", "design", "дизаин"],
  перевод: ["перевод", "аударма", "translation"],
  истори: ["истори", "тарих", "history"],
  биологи: ["биологи", "biolog"],
  хими: ["хими", "химия", "himiy", "khim"],
  математ: ["математ", "matemat"],
  физик: ["физик", "fizik", "physic"],
};
const STOP = new Set([
  "стоимость",
  "сколько",
  "стоит",
  "обучение",
  "обучения",
  "баллов",
  "баллы",
  "балл",
  "грант",
  "гранта",
  "минимальный",
  "порог",
  "проходной",
  "проходные",
  "поступление",
  "поступления",
  "канша",
  "акысы",
  "турад",
  "оқу",
  "жылы",
  "какой",
  "какие",
  "хватит",
  "менде",
  "жете",
  "нужно",
  "платное",
  "платный",
  "нужны",
  "сколко",
  "цена",
  "какая",
]);
const KMAP = Object.fromEntries(
  [..."әғқңөұүһіё"].map((c, i) => [c, "агкноуухие"[i]]),
);
const LAT = {
  sh: "ш",
  ch: "ч",
  zh: "ж",
  ng: "н",
  a: "а",
  b: "б",
  c: "с",
  d: "д",
  e: "е",
  f: "ф",
  g: "г",
  h: "х",
  i: "и",
  j: "ж",
  k: "к",
  l: "л",
  m: "м",
  n: "н",
  o: "о",
  p: "п",
  q: "к",
  r: "р",
  s: "с",
  t: "т",
  u: "у",
  v: "в",
  w: "в",
  x: "х",
  y: "ы",
  z: "з",
};
function norm(text, translit = false) {
  let s = String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[әғқңөұүһіё]/g, (c) => KMAP[c]);
  if (translit) s = s.replace(/sh|ch|zh|ng|[a-z]/g, (c) => LAT[c]);
  return s
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const verified = (v) =>
  ["true", "1", "yes"].includes(String(v).trim().toLowerCase());
const year = (v) => (/^\d{4}$/.test(String(v)) ? Number(v) : null);
function pack(answer, records, lang) {
  const sources = [];
  for (const row of records) {
    for (const raw of String(row.source_url || row.source || "").match(
      /https?:\/\/[^\s|;,]+/g,
    ) || []) {
      const item = {
        url: raw.replace(/\.$/, ""),
        verified: verified(row.verified),
        year: year(row.year),
      };
      if (
        !sources.some(
          (x) =>
            x.url === item.url &&
            x.verified === item.verified &&
            x.year === item.year,
        )
      )
        sources.push(item);
    }
  }
  const ok = records.length > 0 && records.every((r) => verified(r.verified));
  if (records.length && !ok && !answer.includes(WARN[lang]))
    answer += "\n\n" + WARN[lang];
  const ys = [
    ...new Set(records.map((r) => year(r.year)).filter((x) => x !== null)),
  ];
  return {
    answer,
    sources,
    verified: ok,
    year: ys.length === 1 ? ys[0] : null,
  };
}
export function withMetadata(record, lang = "ru", model = null) {
  if (!record) return { answer: "", sources: [], verified: false, year: null };
  lang = lang === "kk" ? "kk" : "ru";
  let answer = String(record.answer || "");
  const records = [record],
    c = model && answer.includes("[НЕТ ДАННЫХ:") ? contact(model, lang) : null;
  if (c && c.answer !== record.answer && !answer.includes(c.answer)) {
    answer += "\n\n" + c.answer;
    records.push(c);
  }
  return pack(answer, records, lang);
}
function data(model) {
  return model.knowledge || model;
}
function fact(model, intent, lang) {
  intent = ALIASES[intent] || intent;
  const d = data(model);
  const raw = d.facts?.[intent]?.[lang] || model.facts?.[intent]?.[lang];
  if (raw) return raw;
  const answer = model.answers?.[intent]?.[lang] || model.answers?.[intent]?.ru;
  if (answer)
    return {
      answer,
      ...(model.meta?.[intent]?.[lang] ||
        model.metadata?.[intent]?.[lang] ||
        {}),
    };
  return null;
}
function contact(model, lang) {
  return (
    fact(model, "contacts", lang) ||
    fact(model, "contacts_admission_office", lang)
  );
}
function missing(subject, lang, records, model) {
  const c = contact(model, lang);
  let answer =
    lang === "ru"
      ? `[НЕТ ДАННЫХ: ${subject}]. Точных подтверждённых данных в базе нет.`
      : `[НЕТ ДАННЫХ: ${subject}]. Базада нақты расталған деректер жоқ.`;
  if (c) answer += "\n\n" + c.answer;
  return {
    ...pack(answer, [...records, ...(c ? [c] : []), { verified: false }], lang),
    year: null,
    fallback: false,
    contact_offered: true,
  };
}
const name = (r, lang) =>
  r[lang === "kk" ? "name_kk" : "name_ru"] ||
  r.name_ru ||
  r.code ||
  r.bb_group ||
  "";
function concepts(text) {
  const s = norm(text),
    out = new Set(
      Object.entries(SEMANTIC)
        .filter(([, variants]) => variants.some((v) => s.includes(v)))
        .map(([key]) => key),
    );
  if (s.split(" ").some((w) => w === "it" || w === "ит"))
    out.add("информационные технологии");
  return out;
}
// Аналог matching-blocks ratio у Python SequenceMatcher для коротких слов.
function ratio(a, b) {
  function blocks(alo, ahi, blo, bhi) {
    let best = 0,
      ai = alo,
      bi = blo,
      prev = new Map();
    for (let i = alo; i < ahi; i++) {
      const curr = new Map();
      for (let j = blo; j < bhi; j++) {
        if (a[i] === b[j]) {
          const size = (prev.get(j - 1) || 0) + 1;
          curr.set(j, size);
          if (size > best) {
            best = size;
            ai = i - size + 1;
            bi = j - size + 1;
          }
        }
      }
      prev = curr;
    }
    if (!best) return 0;
    return (
      best +
      (ai > alo && bi > blo ? blocks(alo, ai, blo, bi) : 0) +
      (ai + best < ahi && bi + best < bhi
        ? blocks(ai + best, ahi, bi + best, bhi)
        : 0)
    );
  }
  return a.length + b.length
    ? (2 * blocks(0, a.length, 0, b.length)) / (a.length + b.length)
    : 1;
}
function rank(text, rows) {
  const s = norm(text),
    tr = norm(text, true),
    cs = concepts(text),
    tokens = (s + " " + tr)
      .split(" ")
      .filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  return rows
    .map((row) => {
      const code = String(row.code || row.bb_group || "").toLowerCase(),
        names = [
          row.name_ru,
          row.name_kk,
          ...String(row.aliases || "").split("|"),
        ]
          .filter(Boolean)
          .map((x) => norm(x))
          .filter((x) => x && !x.includes("нет данных"));
      let score = 0;
      if (code && s.split(" ").includes(code)) score = 1;
      else
        for (const n of names) {
          if (n.length > 3 && s.includes(n)) score = Math.max(score, 0.97);
          for (const c of cs)
            if (
              n.includes(c) ||
              (c === "информационные технологии" &&
                ["акпараттык технология", "информационные технолог"].some((p) =>
                  n.includes(p),
                ))
            )
              score = Math.max(
                score,
                c === "психолог" &&
                  n.includes("педагог") &&
                  !s.includes("педагог")
                  ? 0.67
                  : 0.93,
              );
          for (const token of tokens)
            for (const w of n.split(" ")) {
              if (w.length < 4) continue;
              if (token.slice(0, 5) === w.slice(0, 5))
                score = Math.max(score, 0.88);
              else if (Math.min(token.length, w.length) >= 5) {
                const r = ratio(token, w);
                if (r >= 0.78) score = Math.max(score, r * 0.9);
              }
            }
        }
      const doctoral = /phd|доктор|\b8d/.test(s);
      if (score < 1 && code.startsWith("8d") && !doctoral) score *= 0.75;
      else if (score < 1 && doctoral && code.startsWith("6b")) score *= 0.75;
      return [score, row];
    })
    .sort((a, b) => b[0] - a[0]);
}
export function resolveProgram(text, model) {
  const d = data(model);
  for (const rows of [
    d.programs || [],
    (d.grants || []).filter((r) => (r.category || "general") === "general"),
  ]) {
    const ranked = rank(text, rows);
    if (ranked[0]?.[0] >= 0.9) {
      const close = ranked.filter(
        (x) => x[0] >= (ranked[0][0] >= 1 ? 1 : ranked[0][0] - 0.025),
      );
      if (close.length === 1) return close[0][1].code || close[0][1].bb_group;
    }
  }
  return null;
}
function getTopic(s) {
  if (
    /минималь|минимум|порог|шекти|ен томен|платн.{0,18}(бал|поступ)|акылы.{0,18}(бал|тус)/.test(
      s,
    )
  )
    return "minimum_score";
  if (
    /балл|балдар|балмен|бал жет|канша бал|упай|score|grant|квот|грант.{0,18}(канша|неше|от|ету)|хватит|жетед|достаточ/.test(
      s,
    )
  )
    return "grants_passing_scores";
  if (
    /стоим|стоит|стоят|цена|цену|сколко|канша.{0,12}(акы|тенге|турад)|акысы|акы |окуы.{0,12}канша|tuition|stoit|price|oq[uý].{0,10}aq/.test(
      s,
    )
  )
    return "tuition_fees";
  return null;
}
function choices(topic, lang, ranked, rows) {
  let pool = ranked
    .map((x) => x[1])
    .filter((r) => !norm(name(r, lang)).includes("нет данных"));
  if (!pool.length) pool = rows;
  const seen = new Set(),
    unique = [];
  for (const r of pool) {
    const key = r.code || r.bb_group;
    if (!seen.has(key)) {
      unique.push(r);
      seen.add(key);
    }
    if (unique.length === 5) break;
  }
  const prefix =
    lang === "ru"
      ? topic === "tuition_fees"
        ? "Стоимость обучения"
        : topic === "minimum_score"
          ? "Минимальный порог"
          : "Проходной балл на грант"
      : topic === "tuition_fees"
        ? "Оқу ақысы"
        : topic === "minimum_score"
          ? "Ең төменгі балл"
          : "Грантқа өту балы";
  return {
    intent: topic,
    confidence: 1,
    answer:
      lang === "ru"
        ? "Уточните программу или группу: выберите вариант ниже либо напишите код."
        : "Бағдарламаны немесе топты нақтылаңыз: төменнен таңдаңыз не кодын жазыңыз.",
    suggestions: unique.map((r) => ({
      intent: topic,
      label: `${name(r, lang)} (${r.code || r.bb_group})`,
      message: `${prefix}: ${r.code || r.bb_group} ${name(r, lang)}`,
    })),
    fallback: false,
    contact_offered: false,
    sources: [],
    verified: false,
    year: null,
    topic,
    program_id: null,
  };
}
export function structuredLookup(
  text,
  lang = "ru",
  context = {},
  model = {},
  force = false,
) {
  if (/\d+\s*[+*=]\s*\d+/.test(text)) return null;
  lang = lang === "kk" ? "kk" : "ru";
  const d = data(model),
    s = norm(text),
    program = context.program_id || context.program || null,
    programs = d.programs || [],
    grants = d.grants || [],
    general = grants.filter((r) => (r.category || "general") === "general"),
    pr = rank(text, programs),
    gr = rank(text, general),
    known = [...pr, ...gr].some((x) => x[0] >= 0.7);
  let topic = getTopic(s);
  if (!topic && (program || known) && /грант|grant/.test(s))
    topic = "grants_passing_scores";
  if (!topic && (program || known) && /платн|акылы/.test(s))
    topic = "minimum_score";
  const newSubject =
      /библиот|китапхан|общеж|общаг|жатак|клуб|club|blcu|документ|кужат|адрес|мекен|контакт|байланыс|срок|мерзим|столов|асхан|расписан|кесте|экзамен|емтихан|ректор|универ|курс|программ|багдарлам/.test(
        s,
      ),
    shortFollowup = /^(?:(?:а|ал) )?(?:сколько|канша|неше)(?: это)?$/.test(s);
  if (
    !topic &&
    context.topic &&
    !newSubject &&
    (known || (program && shortFollowup))
  )
    topic = context.topic;
  if (!topic && (force || context.force)) topic = context.topic;
  if (!topic) return null;
  if (
    !force &&
    !context.force &&
    !known &&
    !program &&
    !/обуч|учеб|универ|поступ|aiu|аиу|ок[уы]|маман|специал|грант/.test(s)
  )
    return null;
  const tuition = topic === "tuition_fees",
    rows = tuition ? programs : general,
    ranked = tuition ? pr : gr;
  if (tuition && /\b2026\b/.test(s)) {
    const sr = ranked
      .filter((x) => x[0] >= 0.9)
      .slice(0, 5)
      .map((x) => x[1]);
    return {
      ...missing(
        lang === "ru"
          ? "стоимость обучения на 2026 год"
          : "2026 жылғы оқу ақысы",
        lang,
        sr,
        model,
      ),
      intent: topic,
      confidence: 1,
      suggestions: [],
      topic,
      program_id: sr[0]?.code || program,
    };
  }
  let strong = ranked.filter((x) => x[0] >= 0.7);
  if (!strong.length && !tuition && pr[0]?.[0] >= 0.7) {
    const group = pr[0][1].bb_group;
    strong = general.filter((r) => r.bb_group === group).map((r) => [1, r]);
  }
  const contextWords = new Set([
      "меня",
      "этом",
      "году",
      "томен",
      "шекти",
      "бакалавриат",
      "бакалавр",
      "skolko",
      "stoit",
      "tuition",
      "price",
      "стоимостью",
    ]),
    unresolved = s
      .split(" ")
      .some(
        (w) =>
          w.length >= 4 &&
          !STOP.has(w) &&
          !contextWords.has(w) &&
          !/^\d+$/.test(w) &&
          !/^сельск|^ауыл|^квот|^общ|^конкурс|^обуч|^поступ|^достаточ|^хват|^жетед|^окы|^турад/.test(
            w,
          ),
      );
  if (!strong.length && program && !known && !unresolved) {
    const cp = programs.find((r) => r.code === program),
      cg = cp?.bb_group || program;
    strong = rows
      .filter(
        (r) => (tuition ? r.code : r.bb_group) === (tuition ? program : cg),
      )
      .map((r) => [1, r]);
  }
  const alternate = tuition ? gr : pr;
  if (!strong.length && alternate[0]?.[0] >= 0.7) {
    const target = alternate[0][1],
      result = missing(
        (tuition ? "стоимость обучения" : "проходной/минимальный балл") +
          ` — ${name(target, lang)}`,
        lang,
        [target],
        model,
      );
    return {
      ...result,
      intent: topic,
      confidence: 1,
      suggestions: [],
      topic,
      program_id: target.code || target.bb_group,
    };
  }
  if (!strong.length) return choices(topic, lang, ranked, rows);
  const best = strong[0][0],
    epsilon = concepts(text).size > 1 ? 0.1 : 0.025;
  let selected = strong
    .filter((x) => x[0] >= (best >= 1 ? 1 : best - epsilon))
    .map((x) => x[1]);
  if (
    selected.length > 1 &&
    concepts(text).size <= 1 &&
    !s.split(" ").some((w) => ["и", "мен", "жане", "барлык", "все"].includes(w))
  )
    return choices(topic, lang, strong, rows);
  selected = selected.slice(0, 8);
  const code = selected[0].code || selected[0].bb_group;
  let result;
  if (tuition) {
    if (/\b2026\b/.test(s))
      return {
        ...missing(
          lang === "ru"
            ? "стоимость обучения на 2026 год"
            : "2026 жылғы оқу ақысы",
          lang,
          selected,
          model,
        ),
        intent: topic,
        confidence: 1,
        suggestions: [],
        topic,
        program_id: code,
      };
    const lines = selected.map((r) => {
      const label = `${name(r, lang)} (${r.code || ""})`,
        price = String(r.price_year_kzt ?? "");
      if (!/^\d+$/.test(price))
        return `${label}: [НЕТ ДАННЫХ: стоимость обучения]`;
      const amount = String(Number(price)).replace(
        /\B(?=(\d{3})+(?!\d))/g,
        " ",
      );
      return lang === "ru"
        ? `${label}: ${amount} ₸/год`
        : `${label}: жылына ${amount} ₸`;
    });
    result = pack(
      lines.join("\n") +
        (lang === "ru"
          ? "\nГод цен в исходной таблице не указан."
          : "\nБастапқы кестеде бағаның жылы көрсетілмеген."),
      selected,
      lang,
    );
  } else {
    const rural = /сельск|ауыл|rural/.test(s),
      category = rural ? "rural" : "general",
      selectedGrants = selected.map((i) =>
        grants.find(
          (r) =>
            r.bb_group === i.bb_group && (r.category || "general") === category,
        ),
      ),
      sm = s.match(
        /(?:у меня|набрал[аи]?|менде|баллым|my score)\s*(\d{1,3})|(?<!\d)(\d{1,3})\s*(?:балл|балмен|бал |бал$|упай)/,
      ),
      score = sm ? Number(sm[1] || sm[2]) : null,
      lines = [],
      records = [];
    for (let n = 0; n < selected.length; n++) {
      const item = selected[n],
        r = selectedGrants[n],
        label = `${name(item, lang)} (${item.bb_group || ""})`;
      if (!r)
        return {
          ...missing(
            `${label}: ${rural ? "сельская квота" : "проходной балл"}`,
            lang,
            [item],
            model,
          ),
          intent: topic,
          confidence: 1,
          suggestions: [],
          topic,
          program_id: code,
        };
      const value = String(
        r[topic === "minimum_score" ? "min_admission_score" : "min_score"] ??
          "",
      );
      if (!/^\d+$/.test(value))
        return {
          ...missing(`${label}: минимальный балл`, lang, [r], model),
          intent: topic,
          confidence: 1,
          suggestions: [],
          topic,
          program_id: code,
        };
      records.push(r);
      if (topic === "minimum_score")
        lines.push(
          lang === "ru"
            ? `${label}: минимальный порог зачисления 2025 — ${value} баллов.`
            : `${label}: 2025 жылғы қабылдаудың ең төменгі шегі — ${value} балл.`,
        );
      else {
        const contest =
          lang === "ru"
            ? rural
              ? "сельская квота"
              : "общий конкурс"
            : rural
              ? "ауыл квотасы"
              : "жалпы конкурс";
        lines.push(
          lang === "ru"
            ? `${label}: ${contest}, 2025 — ${value} баллов; грантов: ${r.grants_count || ""}.`
            : `${label}: ${contest}, 2025 — ${value} балл; грант саны: ${r.grants_count || ""}.`,
        );
      }
      if (score !== null) {
        const sign = score >= Number(value) ? "≥" : "<";
        lines.push(
          lang === "ru"
            ? `Ваш результат: ${score} ${sign} ${value}.`
            : `Сіздің нәтижеңіз: ${score} ${sign} ${value}.`,
        );
      }
    }
    let answer = lines.join("\n");
    if (/\b2026\b/.test(s))
      answer =
        (lang === "ru"
          ? "[НЕТ ДАННЫХ: точные проходные баллы 2026]. Ниже только исторические данные.\n"
          : "[НЕТ ДАННЫХ: 2026 жылғы нақты өту балдары]. Төменде тек өткен жылғы деректер.\n") +
        answer;
    answer +=
      (lang === "ru"
        ? "\nПлатное обучение требует достижения минимального порога; грант зависит от конкурса."
        : "\nАқылы оқу үшін ең төменгі шек қажет; грант конкурсқа байланысты.") +
      "\n\n" +
      SCORE_WARN[lang];
    result = pack(answer, records, lang);
  }
  return {
    ...result,
    intent: topic,
    confidence: 1,
    suggestions: [],
    fallback: false,
    contact_offered: false,
    topic,
    program_id: code,
  };
}
