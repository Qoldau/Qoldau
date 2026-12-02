// Общий браузерный диалог: FAQ/таблицы, слоты прогноза и варианты ответа.
import { structuredLookup, resolveProgram, withMetadata } from "./knowledge.js";
import { detectLanguage, respondVariant, factCards } from "./responder.js";
import {
  getGrantModel,
  parseScore,
  parseQuota,
  resolveMajor,
  suggestMajors,
  predictGrant,
} from "./grant.js";
const norm = (s) =>
  String(s)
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
    );
const record = (model, intent, lang) =>
  model.knowledge?.facts?.[intent]?.[lang] ||
  model.facts?.[intent]?.[lang] || {
    answer:
      model.answers?.[intent]?.[lang] || model.answers?.[intent]?.ru || "",
    ...(model.meta?.[intent]?.[lang] || {}),
  };
function finish(response, message, lang, model, session) {
  session.recent_intents = [
    ...(session.recent_intents || []),
    response.intent,
  ].slice(-3);
  session.slots ??= {};
  session.slots.language = lang;
  if (session.program_id)
    session.slots.specialty = session.slots.bb_group || session.program_id;
  session.response_state ??= {};
  const raw = response.answer,
    rec = record(model, response.intent, lang),
    key =
      response.fallback &&
      (response.intent !== "out_of_scope" ||
        response.confidence < (response.threshold ?? 0.55)) &&
      !response.contact_offered
        ? "fallback"
        : response.intent;
  const v = respondVariant(
    { ...rec, canonical_answer: rec.answer, answer: raw },
    key,
    lang,
    session.response_state,
    {
      question: message,
      fallback_variants: model.response_templates?.fallback?.[lang],
    },
  );
  response.answer = v.answer;
  response.variant_id = v.variant_id;
  response.fact_cards ??= factCards(
    raw,
    response.intent,
    lang,
    response.sources || [],
  );
  response.template_source = response.grant_prediction
    ? "data/grant_history.csv"
    : response.missing_slot || key === "fallback"
      ? "data/response_templates.csv"
      : response.intent === "tuition_fees"
        ? "data/programs.csv"
        : ["grants_passing_scores", "minimum_score"].includes(response.intent)
          ? "data/grants.csv"
          : "data/faq.csv";
  response.lang = lang;
  response.recent_intents = [...session.recent_intents];
  response.slots = { ...session.slots };
  response.message_id = crypto.randomUUID();
  return response;
}
function suggestions(top, labels) {
  const nearest = top
    .filter(
      (x) =>
        !["out_of_scope", "greeting", "goodbye", "thanks"].includes(x.intent),
    )
    .map((x) => ({ intent: x.intent, label: labels[x.intent] || x.intent }));
  for (const i of ["admission_documents", "courses_programs", "contacts"])
    if (!nearest.some((x) => x.intent === i))
      nearest.push({ intent: i, label: labels[i] || i });
  return nearest.slice(0, 3);
}
function grantText(r, lang) {
  const name = r[lang === "kk" ? "name_kk" : "name_ru"] || r.bb_group,
    p = (r.probability * 100).toFixed(0),
    level = ((r.interval_level ?? 0.8) * 100).toFixed(0),
    lo = r.interval[0].toFixed(1),
    hi = r.interval[1].toFixed(1),
    margin = (r.margin >= 0 ? "+" : "") + r.margin.toFixed(0);
  let answer =
    lang === "ru"
      ? `${name}: ${r.label}. Сценарная оценка — ${p}%.\nПрогнозный порог: ${r.forecast_threshold.toFixed(1)}; интервал ${level}%: ${lo}–${hi}.\nПоследний опубликованный порог: ${r.last_year_threshold}; ваш балл: ${r.score}; разница: ${margin}.\nЭто статистический прогноз по открытым данным, а не гарантия. Проверьте на aiu.kz и univision.kz.`
      : `${name}: ${r.label}. Сценарий бойынша бағалау — ${p}%.\nБолжамды өту балы: ${r.forecast_threshold.toFixed(1)}; ${level}% аралық: ${lo}–${hi}.\nСоңғы жарияланған өту балы: ${r.last_year_threshold}; сіздің балыңыз: ${r.score}; айырмасы: ${margin}.\nБұл ашық деректерге негізделген статистикалық болжам, кепілдік емес. aiu.kz және univision.kz сайттарынан тексеріңіз.`;
  if (r.warnings?.length) answer += "\n\n" + r.warnings.join("\n");
  answer += "\n\n/grant-predictor";
  return { answer, name, percent: p };
}
async function grantDialog(
  message,
  lang,
  session,
  grantPredict,
  grantModel,
  force = false,
) {
  const s = norm(message);
  if (
    /weather|погод|дожд|ауа рай|жанбыр|анекдот|политик/.test(s) &&
    !/грант|grant/.test(s)
  ) {
    session.grant_pending = false;
    return null;
  }
  const score = parseScore(message),
    quota = parseQuota(message),
    prediction =
      /прогноз|вероят|шанс|болжа|ыктимал|мумкин|грантка тус|хватит.{0,20}(на|грант)|грант.{0,25}(жет|тус|алам)|оцени.{0,25}грант/.test(
        s,
      ),
    personal =
      score !== null &&
      /у меня|набрал|мой|моим|мен |менде|жина|балым|алдым/.test(s),
    context =
      /грант|grant|бюджет/.test(s) || (session.program_id && prediction),
    followup =
      session.last_intent === "grant_prediction" &&
      (score !== null || quota !== null),
    newTopic =
      /библиот|жатак|общеж|общаг|клуб|club|документ|адрес|мекен|контакт|стоим|акысы|расписан|кесте/.test(
        s,
      );
  if (session.grant_pending && newTopic && !context && score === null)
    session.grant_pending = false;
  if (
    !(
      force ||
      session.grant_pending ||
      followup ||
      (prediction && context) ||
      (personal && context)
    )
  )
    return null;
  const gm = grantModel || (await getGrantModel());
  session.grant_pending = true;
  session.slots ??= {};
  const base = {
    intent: "grant_prediction",
    confidence: 1,
    suggestions: [],
    fallback: false,
    contact_offered: false,
    sources: [],
    verified: false,
    year: null,
  };
  if (score !== null) {
    if (
      !(
        score >= (gm.config?.score_min ?? 0) &&
        score <= (gm.config?.score_max ?? 140)
      )
    ) {
      delete session.slots.score;
      return {
        ...base,
        answer:
          lang === "ru"
            ? "Укажите корректный балл ҰБТ в допустимом диапазоне."
            : "ҰБТ балыңызды рұқсат етілген аралықта дұрыс көрсетіңіз.",
        missing_slot: "score",
      };
    }
    session.slots.score = score;
  }
  if (quota) session.slots.quota = quota;
  const major = resolveMajor(message, gm);
  if (major) session.slots.bb_group = major.bb_group;
  else if (session.program_id && !session.slots.bb_group) {
    const prev = resolveMajor(session.program_id, gm);
    if (prev) session.slots.bb_group = prev.bb_group;
  }
  const missing = ["score", "bb_group", "quota"].find(
    (k) => !Object.hasOwn(session.slots, k),
  );
  if (missing) {
    const prompts = {
      score: ["Какой у вас балл ҰБТ?", "ҰБТ балыңыз қанша?"],
      bb_group: [
        "На какую специальность или группу программ рассчитать прогноз?",
        "Қай мамандық немесе бағдарлама тобы бойынша болжам жасайын?",
      ],
      quota: [
        "Какую категорию конкурса учитывать: общий конкурс или сельскую квоту?",
        "Қай конкурс санатын ескерейін: жалпы конкурс па, әлде ауыл квотасы ма?",
      ],
    };
    let choices = [];
    if (missing === "bb_group")
      choices = suggestMajors(message, gm, 5).map((g) => ({
        intent: "grant_prediction",
        label: g[lang === "kk" ? "name_kk" : "name_ru"] || g.bb_group,
        message: g.bb_group,
      }));
    else if (missing === "quota")
      choices = [
        {
          intent: "grant_prediction",
          label: lang === "ru" ? "Общий конкурс" : "Жалпы конкурс",
          message: lang === "ru" ? "Общий конкурс" : "Жалпы конкурс",
        },
        {
          intent: "grant_prediction",
          label: lang === "ru" ? "Сельская квота" : "Ауыл квотасы",
          message: lang === "ru" ? "Сельская квота" : "Ауыл квотасы",
        },
      ];
    session.last_intent = "grant_prediction";
    return {
      ...base,
      answer: prompts[missing][lang === "kk" ? 1 : 0],
      missing_slot: missing,
      suggestions: choices,
    };
  }
  let r;
  try {
    r = await grantPredict(
      {
        score: session.slots.score,
        major: session.slots.bb_group,
        quota: session.slots.quota,
        lang,
      },
      gm,
    );
  } catch (e) {
    const group =
        (gm.groups || []).find((g) => g.bb_group === session.slots.bb_group) ||
        {},
      choices = (group.quotas || []).map((q) => {
        const label =
          lang === "ru"
            ? q === "general"
              ? "Общий конкурс"
              : "Сельская квота"
            : q === "general"
              ? "Жалпы конкурс"
              : "Ауыл квотасы";
        return { intent: "grant_prediction", label, message: label };
      });
    delete session.slots.quota;
    return {
      ...base,
      answer:
        lang === "ru"
          ? e.message
          : "Бұл топ пен таңдалған квота бойынша болжам жасауға дерек жоқ. Төмендегі қолжетімді санатты таңдаңыз.",
      missing_slot: "quota",
      suggestions: choices,
    };
  }
  const a = grantText(r, lang);
  session.grant_pending = false;
  session.last_intent = "grant_prediction";
  return {
    ...base,
    answer: a.answer,
    sources: r.sources || [],
    verified: !!r.sources?.length && r.sources.every((x) => x.verified),
    year: r.forecast_year,
    grant_prediction: r,
    fact_cards: [
      {
        kind: "grant",
        title: a.name,
        value: r.label,
        detail: a.percent + "%",
        sources: r.sources || [],
      },
    ],
  };
}
export async function chatEngine(
  body,
  model,
  session,
  predict,
  grantPredict = predictGrant,
  grantModel = null,
  labels = {},
) {
  const message = body.message,
    lang = detectLanguage(
      message,
      body.language_explicit === false ? "auto" : body.lang || "auto",
      session.language || "ru",
    );
  session.language = lang;
  const outside =
    /weather|погод|дожд|ауа рай|жанбыр|анекдот|политик/.test(norm(message)) &&
    !/грант|grant/.test(norm(message));
  session.slots ??= {};
  session.program_id =
    resolveProgram(message, model) || session.program_id || session.program;
  if (
    session.program_id &&
    /(?:казахск|русск).{0,12}отделен|язык.{0,10}обуч|оку тили|(?:казак|орыс).{0,12}болим/.test(
      norm(message),
    )
  ) {
    const d = model.knowledge || model,
      pr = (d.programs || []).find((r) => r.code === session.program_id),
      label = pr?.[lang === "kk" ? "name_kk" : "name_ru"] || session.program_id,
      subject =
        (lang === "ru"
          ? "язык обучения и наличие отделения — "
          : "оқу тілі және бөлімнің бар-жоғы — ") + label,
      c = record(model, "contacts", lang),
      sources = withMetadata(c, lang, model).sources,
      answer =
        (lang === "ru"
          ? "[НЕТ ДАННЫХ: " +
            subject +
            "]. Точных подтверждённых данных в базе нет."
          : "[НЕТ ДАННЫХ: " +
            subject +
            "]. Базада нақты расталған деректер жоқ.") +
        "\n\n" +
        c.answer;
    session.last_intent = "courses_programs";
    session.topic = null;
    session.grant_pending = false;
    return finish(
      {
        intent: "courses_programs",
        confidence: 1,
        answer: withMetadata(
          { answer, verified: false, source_url: pr?.source || "", year: "" },
          lang,
        ).answer,
        sources: [...withMetadata(pr || {}, lang).sources, ...sources],
        verified: false,
        year: null,
        suggestions: [],
        fallback: false,
        contact_offered: true,
      },
      message,
      lang,
      model,
      session,
    );
  }
  let g = await grantDialog(message, lang, session, grantPredict, grantModel);
  if (g) return finish(g, message, lang, model, session);
  let structured = outside
    ? null
    : structuredLookup(message, lang, session, model);
  if (structured) {
    session.program_id = structured.program_id || session.program_id;
    session.topic = structured.topic || session.topic;
    session.last_intent = structured.intent;
    session.failures = 0;
    return finish(structured, message, lang, model, session);
  }
  let query = message;
  if (
    !outside &&
    ["courses_programs", "tuition_fees"].includes(session.last_intent) &&
    /сколько.{0,20}(стоит|стоим)|сколько это|қанша|неше теңге/.test(
      message.toLowerCase(),
    )
  )
    query =
      lang === "ru"
        ? "стоимость обучения оқу ақысы сколько стоит обучение"
        : "оқу ақысы қанша тұрады стоимость обучения";
  const p = await predict(query),
    threshold = p.threshold ?? 0.55;
  if (p.intent === "grant_prediction" && p.confidence >= threshold) {
    g = await grantDialog(
      message,
      lang,
      session,
      grantPredict,
      grantModel,
      true,
    );
    if (g) return finish(g, message, lang, model, session);
  }
  if (
    ["tuition_fees", "grants_passing_scores", "minimum_score"].includes(
      p.intent,
    ) &&
    p.confidence >= threshold
  ) {
    structured = structuredLookup(
      message,
      lang,
      { ...session, topic: p.intent },
      model,
      true,
    );
    if (structured) {
      session.program_id = structured.program_id || session.program_id;
      session.topic = structured.topic || session.topic;
      session.last_intent = p.intent;
      session.failures = 0;
      return finish(structured, message, lang, model, session);
    }
  }
  let response = {
    ...p,
    fallback: p.confidence < threshold || p.intent === "out_of_scope",
    contact_offered: false,
    suggestions: suggestions(p.top3 || [], labels),
  };
  if (p.confidence < threshold) {
    session.failures = (session.failures || 0) + 1;
    response.answer =
      lang === "kk"
        ? "Сұрағыңызды нақты түсінбедім. Төмендегі тақырыптардың бірін таңдаңыз немесе сұрақты басқаша жазыңыз."
        : "Не удалось уверенно понять вопрос. Выберите одну из тем ниже или переформулируйте вопрос.";
    response.sources = [];
    response.verified = false;
    response.year = null;
    if (session.failures >= 2) {
      const contact = withMetadata(
        record(model, "contacts", lang),
        lang,
        model,
      );
      response.answer +=
        (lang === "kk"
          ? "\n\nҚабылдау комиссиясының маманына хабарласуға болады.\n"
          : "\n\nМожно обратиться к сотруднику приёмной комиссии.\n") +
        contact.answer;
      response.sources = contact.sources;
      response.verified = contact.verified;
      response.year = contact.year;
      response.contact_offered = true;
    }
  } else {
    Object.assign(
      response,
      withMetadata(record(model, p.intent, lang), lang, model),
    );
    session.failures = 0;
    if (p.intent !== "out_of_scope") {
      session.last_intent = p.intent;
      session.topic = [
        "tuition_fees",
        "grants_passing_scores",
        "minimum_score",
      ].includes(p.intent)
        ? p.intent
        : null;
    }
  }
  return finish(response, message, lang, model, session);
}
