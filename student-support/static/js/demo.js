import {
  getCatalog,
  catalog,
  university,
  catalogChat,
  predictCatalogGrant,
  grantGroupsFor,
} from "./utils/catalog.js";
import { chatEngine } from "./chat-engine.js";
import { predictGrant, getGrantModel, grantGroups } from "./grant.js";
import { structuredLookup, resolveProgram, withMetadata } from "./knowledge.js";
// Та же обученная TF-IDF + LogisticRegression, без внешнего API.
let modelPromise;
export function getModel() {
  return (modelPromise ??= fetch("/static/js/model.json").then((r) => {
    if (!r.ok) throw Error("Модель не найдена");
    return r.json();
  }));
}
export function normalize(text) {
  return text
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
function vectorize(text, vector) {
  const counts = new Map();
  const words = text.split(/\s+/).filter(Boolean);
  const add = (token) => {
    const i = Object.hasOwn(vector.vocabulary, token)
      ? vector.vocabulary[token]
      : undefined;
    if (i !== undefined) counts.set(i, (counts.get(i) || 0) + 1);
  };
  if (vector.analyzer === "char_wb") {
    for (const word of words) {
      const w = " " + word + " ";
      for (let n = vector.ngram_range[0]; n <= vector.ngram_range[1]; n++) {
        if (n > w.length) {
          if (n === vector.ngram_range[0]) add(w);
          break;
        }
        for (let i = 0; i <= w.length - n; i++) add(w.slice(i, i + n));
      }
    }
  } else {
    const tokens = text.match(/[\p{L}\p{N}_]{2,}/gu) || [];
    for (let n = vector.ngram_range[0]; n <= vector.ngram_range[1]; n++)
      for (let i = 0; i <= tokens.length - n; i++)
        add(tokens.slice(i, i + n).join(" "));
  }
  let norm = 0;
  for (const [i, count] of counts) {
    const weight =
      (vector.sublinear_tf ? 1 + Math.log(count) : count) * vector.idf[i];
    counts.set(i, weight);
    norm += weight * weight;
  }
  norm = Math.sqrt(norm) || 1;
  for (const [i, w] of counts) counts.set(i, w / norm);
  return counts;
}
export async function predict(text) {
  const model = await getModel();
  const clean = normalize(text);
  const scores = [...model.intercepts];
  let offset = 0;
  for (const vector of model.vectors) {
    const v = vectorize(clean, vector);
    for (let c = 0; c < scores.length; c++)
      for (const [i, w] of v)
        scores[c] += w * model.coefficients[c][i + offset];
    offset += vector.idf.length;
  }
  const max = Math.max(...scores);
  const exp = scores.map((s) => Math.exp(s - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  const sorted = model.classes
    .map((intent, i) => ({ intent, probability: exp[i] / sum }))
    .sort((a, b) => b.probability - a.probability);
  const threshold = model.metrics.threshold ?? 0.55;
  return {
    intent: sorted[0].intent,
    confidence: sorted[0].probability,
    top3: sorted.slice(0, 3),
    threshold,
    decision:
      sorted[0].intent !== "out_of_scope" && sorted[0].probability >= threshold
        ? "answered"
        : "fallback",
    metrics: model.metrics,
  };
}
function read(key) {
  try {
    return JSON.parse(localStorage.getItem("qoldau-" + key) || "[]");
  } catch {
    return [];
  }
}
function write(key, data) {
  localStorage.setItem("qoldau-" + key, JSON.stringify(data.slice(-500)));
}
export function demoStats() {
  const log = read("log"),
    feedback = read("feedback"),
    counts = {};
  for (const x of log) counts[x.intent] = (counts[x.intent] || 0) + 1;
  return {
    stats: {
      total_questions: log.length,
      fallback_percent: log.length
        ? (100 * log.filter((x) => x.fallback).length) / log.length
        : 0,
      positive_percent: feedback.length
        ? (100 * feedback.filter((x) => x.value === 1).length) / feedback.length
        : 0,
      feedback_count: feedback.length,
      top_intents: Object.entries(counts)
        .map(([intent, count]) => ({ intent, count }))
        .sort((a, b) => b.count - a.count),
    },
    questions: read("collected"),
    intents: [],
  };
}
export async function demoCall(path, body, labels) {
  await getCatalog();
  const requestUrl = new URL(path, "https://qoldau.local");
  path = requestUrl.pathname;
  if (path === "/api/catalog") return catalog();
  if (path.startsWith("/api/universities/")) {
    const item = university(path.split("/").at(-1));
    if (!item) throw Error("Unknown university");
    return item;
  }
  if (path === "/api/predict") return predict(body.text);
  if (path === "/api/collect") {
    const items = read("collected");
    items.push({
      id: crypto.randomUUID(),
      question: body.question,
      language: body.language || "ru",
      created_at: new Date().toISOString(),
      status: "pending",
      source: "collect",
    });
    write("collected", items);
    return { ok: true };
  }
  if (path === "/api/feedback") {
    const items = read("feedback").filter(
      (x) => x.message_id !== body.message_id,
    );
    items.push(body);
    write("feedback", items);
    return { ok: true };
  }
  if (path === "/api/admin") return demoStats();
  if (path === "/api/knowledge") return (await getModel()).knowledge;
  if (path === "/api/grant/groups") {
    const id = requestUrl.searchParams.get("university_id") || "aiu";
    if (id !== "aiu") {
      const u = university(id);
      if (!u) throw Error("Unknown university");
      return { groups: grantGroupsFor(u), max_score: 140, university_id: id };
    }
    const model = await getGrantModel();
    return {
      groups: grantGroups(model),
      max_score: model.config.score_max,
      metrics: model.metrics,
    };
  }
  if (path === "/api/grant/metrics") return (await getGrantModel()).metrics;
  if (path === "/api/grant/predict")
    return predictCatalogGrant(body, predictGrant);
  if (path === "/api/outcomes") {
    const items = read("outcomes");
    items.push({
      ...body,
      id: crypto.randomUUID(),
      reviewed: false,
      created_at: new Date().toISOString(),
    });
    write("outcomes", items);
    return { ok: true, local_only: true, reviewed: false };
  }
  if (path === "/api/chat") {
    const model = await getModel(),
      key = "session-" + body.session_id;
    let session;
    try {
      session = JSON.parse(sessionStorage.getItem(key) || "{}");
    } catch {
      session = {};
    }
    const response = await catalogChat(
      body,
      predict,
      (request, state) =>
        chatEngine(request, model, state, predict, predictGrant, null, labels),
      predictGrant,
      session,
    );
    sessionStorage.setItem(key, JSON.stringify(session));
    const log = read("log");
    log.push({ intent: response.intent, fallback: response.fallback });
    write("log", log);
    return response;
  }
  throw Error("Этот инструмент доступен в полной Python-версии проекта.");
}
