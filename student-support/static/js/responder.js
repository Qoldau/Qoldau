// Меняется композиция ответа; числовые факты и ссылки сохраняются.
const WARN = {
  ru: "Информация может быть неактуальной, проверьте на aiu.kz или в приёмной комиссии",
  kk: "Ақпарат ескірген болуы мүмкін, aiu.kz сайтынан немесе қабылдау комиссиясынан тексеріңіз",
};
export const FALLBACKS = {
  ru: [
    "Не удалось уверенно определить тему. Уточните вопрос или выберите ближайший вариант ниже.",
    "Пока не уверен, что правильно понял вас. Какой из предложенных разделов ближе к вашему вопросу?",
    "Помогите уточнить запрос: речь о поступлении, обучении или кампусе? Можно выбрать тему ниже.",
    "Для точного ответа мне нужно немного больше контекста. Переформулируйте вопрос или нажмите на подходящую тему.",
    "В базе не нашлось уверенного совпадения. Укажите, пожалуйста, что именно вы хотите узнать об AIU.",
    "Давайте уточним вопрос. Выберите близкую тему — так я смогу обратиться к нужным данным.",
  ],
  kk: [
    "Сұрағыңыздың тақырыбын нақты анықтай алмадым. Нақтылап жазыңыз немесе төмендегі нұсқаны таңдаңыз.",
    "Сізді дұрыс түсінгеніме әлі сенімді емеспін. Ұсынылған тақырыптардың қайсысы сұрағыңызға жақын?",
    "Нақтылап жібересіз бе: сұрағыңыз қабылдау, оқу әлде кампус туралы ма? Төменнен тақырып таңдауға болады.",
    "Дәл жауап беру үшін қосымша мәлімет қажет. Сұрағыңызды басқаша қойып көріңіз немесе тиісті тақырыпты басыңыз.",
    "Базадан сенімді сәйкестік табылмады. AIU туралы нақты не білгіңіз келетінін жазыңызшы.",
    "Сұрағыңызды бірге нақтылайық. Жақын тақырыпты таңдасаңыз, қажетті деректерге жүгіне аламын.",
  ],
};
export function detectLanguage(text, requested = "auto", previous = "ru") {
  const s = String(text).toLowerCase(),
    department = /отделени|обучени|бөлім|болим|оқу тілі|оку тили/.test(s);
  if (
    !department &&
    /на казахском|по казахски|қазақша(?: жауап| айт| жаз)?|казакша жауап/.test(
      s,
    )
  )
    return "kk";
  if (!department && /на русском|по русски|орысша(?: жауап| айт| жаз)?/.test(s))
    return "ru";
  if (["ru", "kk", "kz"].includes(requested))
    return requested === "ru" ? "ru" : "kk";
  const clean = s.replace(/ұбт|ент|убт/g, "");
  if (/[әғқңөұүһі]/.test(clean)) return "kk";
  if (
    /(?:^|[^\p{L}])(мен|менде|канша|кайда|жинадым|жетед|грантка|sizde|qansha|zhinadym|tuse|alamyn)(?=$|[^\p{L}])/u.test(
      clean,
    )
  )
    return "kk";
  if (
    /(?:^|[^\p{L}])(какой|какие|где|как|сколько|меня|баллов|хватит|общежитие|стоимость|привет)(?=$|[^\p{L}])/u.test(
      clean,
    )
  )
    return "ru";
  return ["ru", "kk"].includes(previous) ? previous : "ru";
}
const numbers = (s) =>
  (String(s).match(/\d+(?:[.,]\d+)?/g) || []).sort().join("|");
export function factsPreserved(base, candidate) {
  if (numbers(base) !== numbers(candidate)) return false;
  return (
    base.match(
      /https?:\/\/\S+|\b[\w.+-]+@[\w.-]+\.[A-Za-z]+|\b(?:AIU|BLCU|Platonus|ITea)\b/g,
    ) || []
  ).every((x) => candidate.includes(x));
}
export function makeVariants(answer, lang) {
  const parts = answer
      .split(/\n+|;\s+/)
      .map((x) => x.trim())
      .filter(Boolean),
    bullets = parts.map((x) => "• " + x).join("\n");
  return lang === "kk"
    ? [
        answer,
        "Сұрағыңыз бойынша деректер:\n\n" + answer,
        "Негізгі мәліметтерді ретімен көрсетейін:\n" + bullets,
        answer + "\n\nҚай тұсын нақтылағыңыз келеді?",
        "Осы сұраққа қайта оралайық. Базада мына мәлімет бар:\n\n" + answer,
        "Тексеруіңізге ыңғайлы болу үшін:\n" + bullets,
      ]
    : [
        answer,
        "По вашему вопросу в базе есть следующие сведения:\n\n" + answer,
        "Основные сведения по пунктам:\n" + bullets,
        answer + "\n\nКакую деталь вы хотели бы уточнить?",
        "Вернусь к вашему вопросу. Вот сведения из базы:\n\n" + answer,
        "Для удобства проверки:\n" + bullets,
      ];
}
export function respondVariant(record, intent, lang, state = {}, options = {}) {
  const answer = record.answer || "";
  let candidates = [];
  if (intent === "fallback")
    candidates = [...(options.fallback_variants || FALLBACKS[lang])];
  else if (
    record.answer_variants &&
    String(answer).includes(record.canonical_answer || record.answer)
  ) {
    try {
      const v =
        typeof record.answer_variants === "string"
          ? JSON.parse(record.answer_variants)
          : record.answer_variants;
      candidates = v.filter((x) => typeof x === "string");
    } catch {
      candidates = [];
    }
  }
  if (intent !== "fallback") {
    for (const w of Object.values(WARN))
      if (answer.includes(w))
        candidates = candidates.map((x) =>
          x.includes(w) ? x : x + "\n\n" + w,
        );
    candidates = candidates.filter((x) => factsPreserved(answer, x));
  }
  if (new Set(candidates).size < 4) candidates = makeVariants(answer, lang);
  candidates = [...new Set(candidates)];
  state.response_variants ??= {};
  const key = intent + ":" + lang,
    previous = state.response_variants[key] || {},
    initial =
      (options.question || "").trim().split(/\s+/).length <= 8
        ? 0
        : Math.min(2, candidates.length - 1);
  let index = ((previous.index ?? initial - 1) + 1) % candidates.length;
  if (candidates[index] === previous.answer)
    index = (index + 1) % candidates.length;
  state.response_variants[key] = { index, answer: candidates[index] };
  return { answer: candidates[index], variant_id: index, state };
}
export function factCards(answer, intent, lang, sources = []) {
  const cards = [];
  if (intent === "tuition_fees") {
    for (const line of answer.split("\n")) {
      const m = line.match(/^(.+?):\s*(?:жылына )?([\d ]+)\s*₸(?:\/год)?/);
      if (m)
        cards.push({
          kind: "tuition",
          title: m[1],
          value: m[2].trim() + " ₸",
          detail: lang === "ru" ? "в год" : "жылына",
          sources,
        });
    }
  } else if (["campus_address", "dormitory_addresses"].includes(intent))
    cards.push({
      kind: "address",
      title: lang === "ru" ? "Адрес" : "Мекенжай",
      value: answer.split("\n\n")[0],
      detail: "",
      sources,
    });
  else if (["contacts", "contacts_admission_office"].includes(intent))
    cards.push({
      kind: "contacts",
      title: lang === "ru" ? "Контакты AIU" : "AIU байланыстары",
      value: answer.split("\n\n")[0],
      detail: "",
      sources,
    });
  return cards;
}
