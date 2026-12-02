// Сценарный прогноз порога гранта. Числа и допущения загружаются из обученного артефакта.
let grantModelPromise;
export function getGrantModel() {
  return (grantModelPromise ??= fetch("/static/js/grant-model.json").then(
    (response) => {
      if (!response.ok) throw Error("Модель прогноза ещё не обучена");
      return response.json();
    },
  ));
}
function normalize(text) {
  return String(text)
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
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function parseScore(text) {
  const raw = String(text)
    .normalize("NFKC")
    .trim()
    .replaceAll(",", ".")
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
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const patterns = [
    /(?<![\p{L}\p{N}_])(-?\d+(?:\.\d+)?)\s*\/\s*140\b/u,
    /(?<![\p{L}\p{N}_])(-?\d+(?:\.\d+)?)\s*(?:балл[\p{L}\p{N}_]*|бал(?=\s|$)|упай[\p{L}\p{N}_]*|жинадым|жинаган|набрал[\p{L}\p{N}_]*)/u,
    /(?:балл[\p{L}\p{N}_]*|бал(?=\s|$)|упай[\p{L}\p{N}_]*|score)\s*[:=]?\s*(-?\d+(?:\.\d+)?)(?!\d)/u,
    /(?:у меня|менде|мен|я набрал|набрала|набрал)\s+(-?\d+(?:\.\d+)?)(?!\d)/u,
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}
export function parseQuota(text) {
  const clean = normalize(text);
  if (/сельск|ауыл|rural|auyl/u.test(clean)) return "rural";
  if (/(?:^|\s)общ[\p{L}\p{N}_]*(?:\s|$)|жалпы|general|jalpy/u.test(clean))
    return "general";
  return null;
}
function fuzzyRatio(a, b) {
  if (!a && !b) return 1;
  let prev = new Array(b.length + 1).fill(0);
  for (const left of a) {
    const curr = [0];
    for (let j = 1; j <= b.length; j++)
      curr.push(
        left === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]),
      );
    prev = curr;
  }
  return (2 * prev[b.length]) / Math.max(1, a.length + b.length);
}
export function grantGroups(model) {
  return model?.groups || [];
}
export function resolveMajor(text, model) {
  const clean = normalize(text),
    groups = grantGroups(model);
  if (!clean) return null;
  const code = clean.match(/\b[bв](\d{3})\b/u);
  if (code) {
    const found = groups.find((g) => g.bb_group === "B" + code[1]);
    return found ? { ...found, confidence: 1, match_type: "code" } : null;
  }
  const scores = [];
  for (const group of groups) {
    const candidates = [group.name_ru, group.name_kk, ...(group.aliases || [])]
      .filter(Boolean)
      .map(normalize);
    if (candidates.includes(clean)) {
      scores.push([3 + clean.length / 1000, group, "exact"]);
      continue;
    }
    const matches = candidates.filter(
      (name) =>
        name && (name === "it" ? /\bit\b/.test(clean) : clean.includes(name)),
    );
    if (matches.length)
      scores.push([
        1 + Math.max(...matches.map((x) => x.length)) / 1000,
        group,
        "alias",
      ]);
  }
  if (scores.length) {
    scores.sort((a, b) => b[0] - a[0]);
    let [, group, kind] = scores[0];
    if (group.bb_group === "B050" && /учител|мугалим|teacher/.test(clean))
      group = groups.find((g) => g.bb_group === "B013") || group;
    return {
      ...group,
      confidence: kind === "exact" ? 1 : 0.94,
      match_type: kind,
    };
  }
  let best = [0, null];
  for (const group of groups)
    for (const value of [group.name_ru, group.name_kk, ...(group.aliases || [])]
      .filter(Boolean)
      .map(normalize)) {
      if (value.length < 4) continue;
      const ratio = fuzzyRatio(clean.slice(0, 240), value);
      if (ratio > best[0]) best = [ratio, group];
    }
  return best[0] >= 0.76
    ? {
        ...best[1],
        confidence: Math.round(best[0] * 1e4) / 1e4,
        match_type: "fuzzy",
      }
    : null;
}
export function suggestMajors(text, model, limit = 5) {
  const clean = normalize(text).slice(0, 240);
  return grantGroups(model)
    .map((group) => ({
      group,
      score: Math.max(
        ...[group.name_ru, group.name_kk, ...(group.aliases || [])]
          .filter(Boolean)
          .map((value) => fuzzyRatio(clean, normalize(value))),
      ),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.group);
}
export function normalCDF(z) {
  if (z === 0) return 0.5;
  const x = Math.abs(z),
    t = 1 / (1 + 0.2316419 * x),
    p =
      t *
      (0.31938153 +
        t *
          (-0.356563782 +
            t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const value = 1 - 0.3989422804014327 * Math.exp((-x * x) / 2) * p;
  return z > 0 ? value : 1 - value;
}
export function thresholdProbability(score, center, sigma, config) {
  const min = config.score_min,
    max = config.score_max;
  if (score <= min) return 0;
  if (score >= max) return 1;
  const lo = normalCDF((min - center) / sigma),
    hi = normalCDF((max - center) / sigma);
  return Math.max(
    0,
    Math.min(
      1,
      (normalCDF((score - center) / sigma) - lo) / Math.max(1e-12, hi - lo),
    ),
  );
}
function v2Probability(score, group, quota, model) {
  const vector = [];
  for (const [value, categories] of [
    [group, model.categories[0]],
    [quota, model.categories[1]],
  ])
    for (const category of categories) vector.push(Number(value === category));
  vector.push((score - model.score_mean) / model.score_scale);
  const logit =
    model.intercept +
    vector.reduce((sum, value, i) => sum + value * model.coefficients[i], 0);
  return 1 / (1 + Math.exp(-Math.max(-700, Math.min(700, logit))));
}
function warningsFor(scenario, lang, v2) {
  let warnings;
  if (lang === "ru") {
    warnings = [
      "Это статистический сценарий по открытым данным, а не гарантия. Проверьте на aiu.kz и univision.kz.",
      "Нет данных о конкурсе каждого абитуриента: процент показывает вероятность превысить предполагаемый порог при допущениях модели, а не подтверждённую вероятность получения гранта.",
      "Количество грантов относится к последнему наблюдаемому году, распределение следующего года неизвестно.",
      "Сочетание профильных предметов, право на квоту и особые шкалы творческих/сокращённых программ модель не проверяет.",
    ];
    if (scenario.limited_data)
      warnings.unshift(
        "Мало исторических данных, прогноз приблизительный. 80% интервал сценарный: разброс задан допущением и не откалиброван на будущих годах.",
      );
    if (!scenario.sources.every((x) => x.verified))
      warnings.push(
        "Источники порогов не подтверждены приёмной комиссией AIU; проверьте актуальные правила и результаты.",
      );
  } else {
    warnings = [
      "Бұл ашық дерекке сүйенген статистикалық сценарий, кепілдік емес. aiu.kz және univision.kz сайттарынан тексеріңіз.",
      "Әр талапкердің конкурс нәтижелері жоқ: пайыз модель жорамалы бойынша болжамды шектен асу ықтималдығын көрсетеді, грант алудың расталған ықтималдығы емес.",
      "Грант саны соңғы белгілі жылға тиесілі; келесі жылғы үлестірім белгісіз.",
      "Бейіндік пәндердің сәйкестігін, квота құқығын және шығармашылық/қысқартылған бағдарламалардың бөлек шкаласын модель тексермейді.",
    ];
    if (scenario.limited_data)
      warnings.unshift(
        "Тарихи дерек аз, болжам жуық. 80% аралық сценарийлік: шашырау жорамалмен берілген, келесі жылдармен калибрленбеген.",
      );
    if (!scenario.sources.every((x) => x.verified))
      warnings.push(
        "Өту балдары AIU қабылдау комиссиясы тарапынан расталмаған; өзекті ережелер мен нәтижені тексеріңіз.",
      );
  }
  if (v2)
    warnings =
      lang === "ru"
        ? [
            "Оценка исходов v2 проверялась на отдельном последующем годе; это не гарантия поступления. Проверьте на aiu.kz и univision.kz.",
            "Добровольная выборка проверенных исходов может отличаться от всех будущих абитуриентов.",
            "Интервал относится к порогу v1; оценка индивидуального исхода v2 вычисляется отдельно.",
            "Право на квоту, сочетание профильных предметов и будущие правила приёма не проверяются.",
          ]
        : [
            "v2 нәтижелер болжамы бөлек кейінгі жылда тексерілген; бұл оқуға түсу кепілдігі емес. aiu.kz және univision.kz сайттарынан тексеріңіз.",
            "Тексерілген ерікті нәтижелер таңдауы барлық болашақ талапкерлерден өзгеше болуы мүмкін.",
            "Аралық v1 шегіне қатысты; v2 жеке нәтиже ықтималдығы бөлек есептеледі.",
            "Квота құқығы, бейіндік пәндер сәйкестігі және болашақ қабылдау ережелері тексерілмейді.",
          ];
  return warnings;
}
export async function predictGrant(payload, providedModel) {
  const model = providedModel || (await getGrantModel()),
    config = model.config,
    lang = ["kk", "kz"].includes(payload.lang) ? "kk" : "ru",
    quota = payload.quota || "general";
  if (
    typeof payload.score === "boolean" ||
    payload.score === null ||
    String(payload.score).trim() === ""
  )
    throw Error("Балл должен быть числом");
  const score = Number(payload.score);
  if (
    !Number.isFinite(score) ||
    score < config.score_min ||
    score > config.score_max
  )
    throw Error(
      `Балл ҰБТ должен быть от ${config.score_min} до ${config.score_max}`,
    );
  if (!["general", "rural"].includes(quota))
    throw Error("Неизвестная квота: выберите general или rural");
  const group = resolveMajor(payload.major, model);
  if (!group)
    throw Error("Не удалось определить группу ББ. Выберите её из списка");
  const scenario = model.scenarios[group.bb_group + "|" + quota];
  if (!scenario)
    throw Error("Нет истории AIU для этой группы и выбранной квоты");
  const active = Boolean(model.v2?.active),
    probabilityFor = (item) =>
      active
        ? v2Probability(score, item.bb_group, quota, model.v2)
        : thresholdProbability(
            score,
            item.forecast_threshold,
            item.sigma,
            config,
          ),
    round = (value) => Math.round(value * 1e6) / 1e6,
    probability = round(probabilityFor(scenario)),
    labelKey =
      probability >= 0.75 ? "high" : probability >= 0.4 ? "medium" : "low",
    labels = {
      ru: { high: "Высокая", medium: "Средняя", low: "Низкая" },
      kk: { high: "Жоғары", medium: "Орташа", low: "Төмен" },
    },
    alternatives = [];
  for (const other of model.groups) {
    if (other.bb_group === group.bb_group) continue;
    const item = model.scenarios[other.bb_group + "|" + quota];
    if (!item) continue;
    const chance = round(probabilityFor(item));
    if (chance > probability + 0.000001)
      alternatives.push({
        bb_group: other.bb_group,
        name_ru: other.name_ru,
        name_kk: other.name_kk,
        probability: chance,
        forecast_threshold: item.forecast_threshold,
        grants_count: item.grants_count,
      });
  }
  alternatives.sort(
    (a, b) =>
      b.probability - a.probability ||
      a.forecast_threshold - b.forecast_threshold ||
      (a.bb_group < b.bb_group ? -1 : 1),
  );
  return {
    probability,
    label: labels[lang][labelKey],
    label_key: labelKey,
    forecast_threshold: scenario.forecast_threshold,
    interval: scenario.interval,
    interval_level: config.interval_level,
    last_year_threshold: scenario.last_year_threshold,
    last_year: scenario.last_year,
    margin: Math.round((score - scenario.last_year_threshold) * 1e4) / 1e4,
    grants_count: scenario.grants_count,
    history: scenario.history,
    alternatives: alternatives.slice(0, 3),
    limited_data: scenario.limited_data,
    warnings: warningsFor(scenario, lang, active),
    sources: scenario.sources,
    model_version: model.model_version,
    probability_kind: active
      ? "outcome_estimate_v2"
      : "threshold_exceedance_scenario",
    uncertainty_method: scenario.uncertainty_method,
    bb_group: group.bb_group,
    name_ru: group.name_ru,
    name_kk: group.name_kk,
    quota,
    score,
    forecast_year: scenario.forecast_year,
  };
}
