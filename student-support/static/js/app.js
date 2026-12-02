import {academicShell} from './components/academic-shell.js';
import {mountPageMotion} from './components/page-motion.js';
import {requestChat, conversationHistory, ChatRequestError, chatErrorMessage} from './utils/chat-transport.js';
import {mountUniversityExtras} from './components/university-extras.js';
import {mountUniversityProfile} from './components/university-profile.js';
import {
  getCatalog,
  context,
  selectContext,
  university,
  city,
  loc,
} from "./utils/catalog.js";
import {
  ui,
  selectionBar,
  catalogHome,
  directoryPage,
  universityPage,
  cityPage,
  comparePage,
  multiGrantPage,
  mountMultiGrant,
  mountCatalogUI,
} from "./components/catalog-ui.js";
import { demoCall, getModel } from "./demo.js";
import { guidePage, mountGuide, institutionIntro } from "./aiu.js";
import { grantPage, mountGrantUI, grantMethodSection } from "./grant-ui.js";
import {
  typographyPage,
  outcomeForm,
  mountOutcomeForm,
} from "./extra-pages.js";
import { mountAdminGrant } from "./admin-grant.js";
const $ = (s, p = document) => p.querySelector(s);
const escape = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icons = {
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  chat: "M21 11a8 8 0 0 1-8 8H6l-4 3V11a9 9 0 0 1 19 0ZM7 10h.01M12 10h.01M17 10h.01",
  flask: "M9 3h6m-5 0v6l-6 10q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8",
  edit: "m16 3 5 5-12 12-6 1 1-6ZM14 5l5 5",
  shield: "m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6ZM8 12l3 3 5-6",
  help: "M9 8a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  moon: "M20 15a9 9 0 0 1-11-11A9 9 0 1 0 20 15Z",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  chevron: "m9 5 7 7-7 7",
  down: "m6 9 6 6 6-6",
  book: "M3 4h6c2 0 3 2 3 2s1-2 3-2h6v15h-6c-2 0-3 2-3 2s-1-2-3-2H3ZM12 6v15",
  cap: "m2 9 10-5 10 5-10 5ZM6 11v6c4 3 8 3 12 0v-6m4-2v7",
  building: "M3 21h18M5 21V9h14v12M3 9l9-6 9 6M9 13v4m6-4v4m-3 1v3",
  bot: "M9 3h6M12 3v3M5 6h14a2 2 0 0 1 2 2v11H3V8a2 2 0 0 1 2-2ZM8 11v2m8-2v2M9 16h6M1 11v4m22-4v4",
  refresh:
    "M20 7v5h-5M4 17v-5h5M5 7a8 8 0 0 1 13-2l2 2M4 17l2 2a8 8 0 0 0 13-2",
  send: "m3 4 18 8-18 8 3-8ZM6 12h15",
  plus: "M12 5v14M5 12h14",
  clock: "M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  check: "m5 12 4 4L19 6",
  heart: "M20 5c-4-4-8 1-8 1S8 1 4 5s1 10 8 15c7-5 12-11 8-15Z",
  thumbup: "M7 10 12 3c3 0 0 7 0 7h7q3 0 2 3l-2 7H7ZM3 10h4v11H3Z",
  thumbdown: "M7 14 12 21c3 0 0-7 0-7h7q3 0 2-3l-2-7H7ZM3 3h4v11H3Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  lock: "M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2",
  mail: "M3 5h18v14H3ZM3 5l9 8 9-8",
  sparkles: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3ZM20 2v4m-2-2h4",
};
const icon = (name, cls = "") =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name] || icons.chat}"/></svg>`;
let lang = localStorage.getItem("qoldau-lang") || "ru";
if (!["ru", "kk"].includes(lang)) lang = "ru";
let theme = localStorage.getItem("qoldau-theme") || "light";
document.body.classList.toggle("dark", theme === "dark");
let server = false;
let hostedLLM = false;
let ready = fetch("/api/health?probe=0", {signal:AbortSignal.timeout(5000), cache:"no-store"})
  .then((r) =>
    r.headers.get("content-type")?.includes("application/json")
      ? r.json()
      : Promise.reject(),
  )
  .then((data) => {
    server = data.mode === "server";
    hostedLLM = data.mode === "hybrid";
    return server;
  })
  .catch(() => false);
let sessionId = sessionStorage.getItem("qoldau-session") || crypto.randomUUID();
sessionStorage.setItem("qoldau-session", sessionId);
let route = location.pathname.replace(/\/$/, "") || "/";
let messages = [];
let busy = false;
let activeChatAbort = null;
let chatGeneration = 0;
let pendingDraw = false;
let chatLanguageExplicit = false;
const strings = {
  ru: {
    home: "Главная",
    assistant: "AI-помощник",
    ml: "Как это работает",
    collect: "Задать свой вопрос",
    admin: "Админ-панель",
    space: "НАВИГАЦИЯ",
    brandSub: "AIU · поддержка студентов",
    human: "Контакты университета",
    humanCopy: "Для подтверждения условий поступления обратитесь в AIU.",
    contact: "Связаться с приёмной",
    student: "Для студентов",
    welcome: "Поддержка студентов AIU",
    always: "Поступление · Грант · Кампус",
    eyebrow: "ASTANA INTERNATIONAL UNIVERSITY",
    hero: "Поступление.<br>Грант. Кампус.",
    heroCopy:
      "Навигация по возможностям Astana International University: оценка гранта, ответы о поступлении и жизнь в кампусе.",
    openChat: "Открыть чат",
    topics: "Выберите задачу",
    topicsCaption: "Три основных сценария",
    admission: "Поступление",
    admissionCopy: "Документы, сроки<br>и первые шаги",
    study: "Учёба",
    studyCopy: "Программы, расписание<br>и стипендии",
    campus: "Жизнь в кампусе",
    campusCopy: "Общежитие, библиотека<br>и студенческие клубы",
    popular: "Популярные вопросы",
    popularCaption: "Информация из базы AIU",
    faq1: "Как оценить возможность получения гранта?",
    faq2: "Какие документы нужны для поступления?",
    faq3: "Где находятся общежития AIU?",
    faq4: "Какие студенческие клубы есть в AIU?",
    faqHint:
      "Ответ берётся из базы AIU: помощник укажет источник, год и необходимость проверки.",
    askBot: "Спросить помощника",
    safe: "Отвечаем по базе знаний. Если ответа нет — честно скажем.",
    bot: "Qoldau · AIU",
    botStatus: "Помощник по вопросам обучения",
    today: "Сегодня",
    greeting:
      "Здравствуйте. Я Qoldau, помощник для студентов AIU.\n\nПомогу с поступлением, программами, грантами и кампусом. Для оценки гранта укажите балл ҰБТ и специальность; недостающие сведения уточню по одному.",
    hint1: "Оценить грант",
    hint2: "Стоимость программ",
    hint3: "Общежития AIU",
    hintCopy: "Пишите как удобно — Qoldau учитывает язык и контекст разговора.",
    placeholder: "Введите вопрос об AIU…",
    footnote: "Открытые источники · Проверяйте год и актуальность в AIU",
    demo: "Демо: обученная ML-модель в браузере. Данные хранятся на этом устройстве.",
    refresh: "Начать новый диалог",
    send: "Отправить сообщение",
    footer: "AIU · Поддержка студентов",
    bilingual: "Qoldau · Қазақша / Русский",
    download: "Скачать проект",
    lightTheme: "Светлая тема",
    darkTheme: "Тёмная тема",
    topIntents: "Популярные темы",
    total: "всего",
    collectTitle: "Помогите уточнить базу знаний",
    collectCopy:
      "Отправьте вопрос о поступлении, обучении или кампусе. Команда проверит сведения и подготовит ответ.",
    yourQuestion: "Ваш вопрос",
    collectPlaceholder:
      "Например: какие условия действуют для перевода на другую программу?",
    collectPrivacy:
      "Не указывайте имя, телефон или другие личные данные. Форма анонимная.",
    submit: "Отправить вопрос",
    why: "От вопроса — к полезному ответу",
    step1: "Вы отправляете вопрос о поступлении, обучении или кампусе.",
    step2: "Команда проверяет вопрос и готовит точный ответ.",
    step3: "После обучения помощник распознаёт ещё одну тему.",
    sent: "Вопрос сохранён",
    sentCopy: "Команда сможет проверить его и дополнить базу знаний.",
    another: "Отправить ещё один вопрос",
    mlTitle: "Как Qoldau готовит ответ",
    mlCopy:
      "Qoldau ищет сведения в источниках вузов и помогает сформулировать ответ. Здесь можно отдельно проверить распознавание темы вопроса и увидеть работу учебной модели.",
    tryPhrase: "Попробуй свою фразу",
    analyze: "Распознать намерение",
    modelReady: "Обученная модель",
    top3: "Три ближайшие темы",
    threshold: "Порог уверенности",
    answered: "Ответ по FAQ",
    fallback: "Нужно уточнение",
    outOfScope: "Вне тем помощника",
    accuracy: "Accuracy · тестовая выборка",
    cv: "Среднее · 5-fold CV",
    samples: "Примеров в датасете",
    pipeline: "Путь твоего вопроса",
    input: "Вопрос",
    tfidf: "TF-IDF",
    classifier: "Классификатор",
    faq: "Ответ FAQ",
    metricsNote:
      "Вопросы для обучения синтетические, фактические ответы — из источников AIU и предоставленных таблиц. Метрики оценивают распознавание намерений, а не актуальность тарифов или баллов.",
    adminTitle: "Пространство команды",
    adminCopy:
      "Реальные вопросы помогают базе знаний расти. Проверяй ответы перед добавлением в FAQ.",
    password: "Пароль администратора",
    login: "Войти",
    adminHelp:
      "Пароль задаётся в ADMIN_PASSWORD в файле .env локального проекта.",
    demoAdmin: "Панель демонстрации",
    demoAdminCopy:
      "Здесь показаны только данные этого браузера. Защищённая админ-панель, CSV, разметка и переобучение доступны при запуске Python-проекта.",
    totalQuestions: "Вопросов в чате",
    fallbackShare: "Непонятых вопросов",
    positiveShare: "Положительных оценок",
    queue: "Вопросы для проверки",
    emptyQueue: "Новых вопросов пока нет.",
    retrain: "Переобучить классификатор AIU",
    logout: "Выйти",
    save: "Добавить в FAQ",
    answer: "Проверенный ответ",
    retraining: "Модель обучается. Это может занять несколько минут…",
    feedbackSaved: "Спасибо! Оценка сохранена.",
    noConnection:
      "Не удалось получить ответ. Проверь подключение и попробуй снова.",
    modelLoading: "Загружаем обученную модель…",
    demoStored: "В демо вопрос сохранён только в этом браузере.",
    dataNotice:
      "Учебная база: сведения об учебном заведении ещё нужно заполнить.",
    localOnly: "Полный режим: FastAPI + локальная ML-модель",
    aiu: "Справочник AIU",
    verifiedLabel: "Источник проверен",
    unverifiedLabel: "Требует проверки",
    sourceLabel: "Источники",
    f1: "F1 macro · тестовая выборка",
    grant: "Прогноз гранта",
    typography: "Типографика",
    studentSupport: "Поддержка студентов",
  },
  kk: {
    home: "Басты бет",
    assistant: "AI-көмекші",
    ml: "Қалай жұмыс істейді",
    collect: "Сұрағыңды ұсын",
    admin: "Әкімші панелі",
    space: "ҚЫЗМЕТТЕР",
    brandSub: "AIU · студенттерге қолдау",
    human: "Университет байланыстары",
    humanCopy: "Қабылдау шарттарын растау үшін AIU-ға хабарласыңыз.",
    contact: "Қабылдау бөлімімен байланыс",
    student: "Студенттерге арналған",
    welcome: "AIU студенттеріне қолдау",
    always: "Оқуға түсу · Грант · Кампус",
    eyebrow: "ASTANA INTERNATIONAL UNIVERSITY",
    hero: "Оқуға түсу.<br>Грант. Кампус.",
    heroCopy:
      "Astana International University мүмкіндіктері: грантты бағалау, қабылдау туралы жауаптар және кампус өмірі.",
    openChat: "Чатты ашу",
    topics: "Қажетті қызметті таңдаңыз",
    topicsCaption: "Үш негізгі мүмкіндік",
    admission: "Оқуға түсу",
    admissionCopy: "Құжаттар, мерзімдер<br>және алғашқы қадамдар",
    study: "Оқу",
    studyCopy: "Бағдарламалар, кесте<br>және шәкіртақы",
    campus: "Кампус өмірі",
    campusCopy: "Жатақхана, кітапхана<br>және студенттік клубтар",
    popular: "Жиі қойылатын сұрақтар",
    popularCaption: "AIU базасындағы ақпарат",
    faq1: "Грант алу мүмкіндігін қалай бағалауға болады?",
    faq2: "Оқуға түсу үшін қандай құжаттар керек?",
    faq3: "AIU жатақханалары қайда орналасқан?",
    faq4: "AIU-да қандай студенттік клубтар бар?",
    faqHint:
      "AIU базасындағы жауапта дереккөз, жыл және тексеру қажеттігі көрсетіледі.",
    askBot: "Көмекшіден сұрау",
    safe: "Білім базасы бойынша жауап береміз. Жауап болмаса — ашық айтамыз.",
    bot: "Qoldau · AIU",
    botStatus: "Оқу мәселелері бойынша көмекші",
    today: "Бүгін",
    greeting:
      "Сәлеметсіз бе. Мен Qoldau — AIU студенттеріне арналған көмекшімін.\n\nОқуға түсу, бағдарламалар, грант және кампус туралы көмектесемін. Грантты бағалау үшін ҰБТ балыңыз бен мамандығыңызды жазыңыз; жетіспейтін мәліметті бір-бірден сұраймын.",
    hint1: "Грантты бағалау",
    hint2: "Бағдарламалар бағасы",
    hint3: "AIU жатақханалары",
    hintCopy: "Өзіңізге ыңғайлы тілде жазыңыз — Qoldau әңгіме мәнмәтінін ескереді.",
    placeholder: "AIU туралы сұрағыңызды жазыңыз…",
    footnote: "Ашық дереккөздер · Жылын және өзектілігін AIU-дан тексеріңіз",
    demo: "Демо: ML-модель браузерде жұмыс істейді. Деректер осы құрылғыда сақталады.",
    refresh: "Жаңа диалог бастау",
    send: "Хабарлама жіберу",
    footer: "AIU · Студенттерге қолдау",
    bilingual: "Qoldau · Қазақша / Русский",
    download: "Жобаны жүктеу",
    lightTheme: "Ашық тақырып",
    darkTheme: "Қараңғы тақырып",
    topIntents: "Танымал тақырыптар",
    total: "барлығы",
    collectTitle: "Білім базасын толықтыруға көмектесіңіз",
    collectCopy:
      "Оқуға түсу, оқу немесе кампус туралы сұрағыңызды жіберіңіз. Команда мәліметтерді тексеріп, жауап дайындайды.",
    yourQuestion: "Сұрағыңыз",
    collectPlaceholder:
      "Мысалы: басқа бағдарламаға ауысудың қандай шарттары бар?",
    collectPrivacy:
      "Аты-жөніңізді, телефон нөміріңізді немесе басқа жеке деректеріңізді көрсетпеңіз. Нысан анонимді.",
    submit: "Сұрақты жіберу",
    why: "Сұрақтан пайдалы жауапқа дейін",
    step1: "Оқуға түсу, оқу немесе кампус туралы сұрағыңызды жібересіз.",
    step2: "Команда сұрақты тексеріп, нақты жауап дайындайды.",
    step3: "Қайта оқытудан кейін көмекші жаңа сұрақты таниды.",
    sent: "Сұрағыңыз сақталды",
    sentCopy: "Команда оны тексеріп, білім базасын толықтыра алады.",
    another: "Тағы сұрақ жіберу",
    mlTitle: "Qoldau жауапты қалай дайындайды",
    mlCopy:
      "Qoldau ЖОО дереккөздерінен мәлімет тауып, жауап дайындауға көмектеседі. Бұл бөлімде сұрақ тақырыбын тануды және оқу моделінің жұмысын бөлек тексере аласыз.",
    tryPhrase: "Өз сөйлеміңді тексер",
    analyze: "Ниетті анықтау",
    modelReady: "Оқытылған модель",
    top3: "Ең жақын үш тақырып",
    threshold: "Сенімділік шегі",
    answered: "FAQ бойынша жауап",
    fallback: "Нақтылау қажет",
    outOfScope: "Көмекші тақырыбынан тыс",
    accuracy: "Accuracy · тест жиыны",
    cv: "Орташа · 5-fold CV",
    samples: "Датасеттегі мысалдар",
    pipeline: "Сұрағыңның жолы",
    input: "Сұрақ",
    tfidf: "TF-IDF",
    classifier: "Жіктеуіш",
    faq: "FAQ жауабы",
    metricsNote:
      "Оқу сұрақтары синтетикалық, нақты жауаптар AIU дереккөздері мен ұсынылған кестелерден алынған. Көрсеткіштер тарифтердің өзектілігін емес, ниетті тануды бағалайды.",
    adminTitle: "Команда кеңістігі",
    adminCopy:
      "Нақты сұрақтар білім базасын толықтырады. FAQ-ға қоспас бұрын жауапты тексер.",
    password: "Әкімші құпиясөзі",
    login: "Кіру",
    adminHelp:
      "Құпиясөз жергілікті жобаның .env файлындағы ADMIN_PASSWORD арқылы беріледі.",
    demoAdmin: "Демонстрация панелі",
    demoAdminCopy:
      "Мұнда тек осы браузердегі деректер көрсетілген. Қорғалған әкімші панелі, CSV, белгілеу және қайта оқыту Python жобасында қолжетімді.",
    totalQuestions: "Чаттағы сұрақтар",
    fallbackShare: "Түсініксіз сұрақтар",
    positiveShare: "Оң бағалар",
    queue: "Тексеруге арналған сұрақтар",
    emptyQueue: "Әзірше жаңа сұрақ жоқ.",
    retrain: "Модельді қайта оқыту",
    logout: "Шығу",
    save: "FAQ-ға қосу",
    answer: "Тексерілген жауап",
    retraining: "Модель оқытылуда. Бірнеше минут қажет болуы мүмкін…",
    feedbackSaved: "Рақмет! Баға сақталды.",
    noConnection: "Жауап алу мүмкін болмады. Байланысты тексеріп, қайтала.",
    modelLoading: "Оқытылған модель жүктелуде…",
    demoStored: "Демода сұрақ тек осы браузерде сақталады.",
    dataNotice: "Оқу базасы: оқу орны туралы мәліметтерді толтыру қажет.",
    localOnly: "Толық режим: FastAPI + жергілікті ML-модель",
    aiu: "AIU анықтамалығы",
    verifiedLabel: "Дереккөз тексерілген",
    unverifiedLabel: "Тексеру қажет",
    sourceLabel: "Дереккөздер",
    f1: "F1 macro · тест жиыны",
    grant: "Грант болжамы",
    typography: "Типография",
    studentSupport: "Студенттерге қолдау",
  },
};
const intentLabels = {
  ru: {
    greeting: "Приветствие",
    goodbye: "Прощание",
    thanks: "Благодарность",
    admission_documents: "Документы для поступления",
    admission_deadlines: "Сроки поступления",
    tuition_fees: "Стоимость обучения",
    grants_scholarships: "Гранты и стипендии",
    courses_programs: "Программы обучения",
    schedule: "Расписание занятий",
    dormitory_info: "Общежития AIU",
    campus_address: "Главный кампус",
    library: "Библиотека",
    canteen: "Столовая",
    contacts: "Контакты AIU",
    student_clubs: "Студенческие клубы",
    exams_retake: "Экзамены и пересдача",
    out_of_scope: "Вне тем помощника",
    about_university: "Об AIU",
    grants_passing_scores: "Проходные баллы 2025",
    minimum_score: "Минимальный порог",
    dormitory_addresses: "Адреса общежитий",
    dormitory_documents: "Документы для заселения",
    double_degree: "Двойной диплом",
    club_tunes: "AIU Tunes",
    club_media: "Media Guys",
    club_itea: "ITea",
    club_basketball: "AIU Basketball",
    club_volleyball: "AIU Volleyball Team",
    club_psychology: "AIU Psychology Club",
    club_alliance: "AIU Student Alliance",
    club_journalists: "AIU Journalists",
    club_theatre: "Ozge theatre",
    club_zheti_zhargy: "Zheti Zhargy",
    club_adal_urpaq: "Adal urpaq",
    club_french: "French-speaking club",
    club_aiu_tunes: "AIU Tunes",
    club_media_guys: "Media Guys",
    club_student_alliance: "AIU Student Alliance",
    club_ozge_theatre: "Ozge theatre",
    club_french_speaking: "French-speaking club",
    grant_prediction: "Прогноз гранта",
  },
  kk: {
    greeting: "Сәлемдесу",
    goodbye: "Қоштасу",
    thanks: "Алғыс",
    admission_documents: "Қабылдау құжаттары",
    admission_deadlines: "Қабылдау мерзімдері",
    tuition_fees: "Оқу ақысы",
    grants_scholarships: "Гранттар мен шәкіртақы",
    courses_programs: "Оқу бағдарламалары",
    schedule: "Сабақ кестесі",
    dormitory_info: "AIU жатақханалары",
    campus_address: "Бас кампус",
    library: "Кітапхана",
    canteen: "Асхана",
    contacts: "AIU байланыстары",
    student_clubs: "Студенттік клубтар",
    exams_retake: "Емтихан және қайта тапсыру",
    out_of_scope: "Тақырыптан тыс",
    about_university: "AIU туралы",
    grants_passing_scores: "2025 өту балдары",
    minimum_score: "Ең төменгі балл",
    dormitory_addresses: "Жатақхана мекенжайлары",
    dormitory_documents: "Орналасу құжаттары",
    double_degree: "Қос диплом",
    club_tunes: "AIU Tunes",
    club_media: "Media Guys",
    club_itea: "ITea",
    club_basketball: "AIU Basketball",
    club_volleyball: "AIU Volleyball Team",
    club_psychology: "AIU Psychology Club",
    club_alliance: "AIU Student Alliance",
    club_journalists: "AIU Journalists",
    club_theatre: "Ozge theatre",
    club_zheti_zhargy: "Zheti Zhargy",
    club_adal_urpaq: "Adal urpaq",
    club_french: "French-speaking club",
    club_aiu_tunes: "AIU Tunes",
    club_media_guys: "Media Guys",
    club_student_alliance: "AIU Student Alliance",
    club_ozge_theatre: "Ozge theatre",
    club_french_speaking: "French-speaking club",
    grant_prediction: "Грант болжамы",
  },
};
const t = (key) => {
  const value = strings[lang][key] || key;
  let u;
  try {
    u = university(context().university_id);
  } catch {
    return value;
  }
  if (key === "bot") return "Qoldau · " + u.shortName;
  if (key === "greeting") return lang === "kk" ? "Сәлем! Мен Qoldau." : "Привет! Я Qoldau.";
  if (key === "placeholder")
    return lang === "kk"
      ? "Сұрағыңызды жазыңыз…"
      : "Напишите свой вопрос…";
  if (key === "footer")
    return lang === "kk"
      ? "Qoldau · ЖОО таңдауға көмек"
      : "Qoldau · Помощь с выбором вуза";
  if (key === "footnote")
    return lang === "kk"
      ? "Ашық дереккөздер · Шарттарды ЖОО-дан нақтылаңыз"
      : "Открытые источники · Уточняйте условия в вузе";
  if (key === "hint3") return lang === "kk" ? "Жатақхана" : "Общежитие";
  if (key === "humanCopy")
    return lang === "kk"
      ? "Қабылдау шарттарын " + u.shortName + " сайтынан нақтылаңыз."
      : "Уточняйте условия поступления на сайте " + u.shortName + ".";
  return value;
};
function factCards(m) {
  if (!Array.isArray(m.fact_cards) || !m.fact_cards.length) return "";
  return `<div class="fact-cards">${m.fact_cards.map((card) => `<div class="chat-fact-card"><span>${escape(card.title || "AIU")}</span><strong>${escape(card.value || "")}</strong>${card.detail ? `<p>${escape(card.detail)}</p>` : ""}</div>`).join("")}</div>`;
}
function grantChatCard(m) {
  const g = m.grant_prediction;
  if (!g || g.probability == null || g.forecast_threshold == null) return "";
  const language = m.response_lang || lang,
    kk = language === "kk";
  const format = (v) =>
    v == null
      ? "—"
      : new Intl.NumberFormat(kk ? "kk-KZ" : "ru-RU", {
          maximumFractionDigits: 1,
        }).format(v);
  const params = new URLSearchParams({
    university: g.university_id || m.university_id || "aiu",
    score: g.score,
    major: g.bb_group,
    quota: g.quota || "general",
    lang: language,
  });
  return `<div class="chat-grant-card"><div class="chat-grant-facts"><div><span>${kk ? "Тарихи өту балы" : "Исторический порог"} · ${escape(g.last_year)}</span><strong>${escape(format(g.last_year_threshold))}</strong></div><div><span>${kk ? "80% сценарийлік аралық" : "80% сценарный интервал"}</span><strong>${escape(format(g.interval?.[0]))}–${escape(format(g.interval?.[1]))}</strong></div><div><span>${kk ? "Балыңыздың айырмасы" : "Разница с вашим баллом"}</span><strong>${escape(format(g.margin))}</strong></div></div><a href="/grant-predictor?${params}" data-route class="text-button">${kk ? "Толық есеп пен басқа ЖОО нұсқалары" : "Полный расчёт и варианты других вузов"}</a></div>`;
}
function messageSources(m) {
  if (!m.sources?.length) return "";
  const links = m.sources
    .filter((s) => /^https?:\/\//.test(s.url))
    .flatMap((s) => {
      try {
        const host = new URL(s.url).hostname;
        return [
          `<a href="${escape(s.url)}" target="_blank" rel="noopener noreferrer">${escape(host)}</a>`,
        ];
      } catch {
        return [];
      }
    });
  return `<div class="message-sources"><span class="badge ${m.verified ? "" : "warn"}">${t(m.verified ? "verifiedLabel" : "unverifiedLabel")}${m.year ? " · " + m.year : ""}</span><span>${t("sourceLabel")}: ${[...new Set(links)].join(" · ")}</span></div>`;
}
function toast(text) {
  $("#toast").textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("show"), 4200);
}
// Полная версия обращается к FastAPI; статическая демонстрация — к модели браузера.
async function api(path, body, options={}) {
  // Every chat message reaches the server. Intent/FAQ logic never intercepts it here.
  if(path==='/api/chat')return requestChat({...context(),...body},{lang,onEvent:options.onEvent,signal:options.signal});
  await ready;
  if(body&&['/api/grant/predict','/api/outcomes'].includes(path))body={...context(),...body};
  if(!server)return demoCall(path,body,intentLabels[lang]);
  const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,credentials:'same-origin'});
  let data;try{data=await response.json()}catch{throw Error(t('noConnection'))}
  if(!response.ok){const error=Error(typeof data.detail==='string'?data.detail:t('noConnection'));error.status=response.status;throw error;}
  return data;
}

function brand() {
  return '<a href="/" class="brand" data-route aria-label="Qoldau"><span class="brand-mark">q</span><span class="brand-name">Qoldau</span></a>';
}
function quickMenu(){const kk=lang==='kk';return '<div class="quick-menu-wrap"><button class="icon-button quick-menu-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="quick-menu" aria-label="'+(kk?'Жылдам мәзір':'Быстрое меню')+'"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button><nav id="quick-menu" class="quick-menu" role="menu" hidden>'+[['/universities',kk?'Университеттер':'Университеты'],['/compare',kk?'Салыстыру':'Сравнение'],['/chat',kk?'Көмекшіге сұрақ':'Спросить помощника'],['/grant-predictor',kk?'Грант болжамы':'Прогноз гранта'],['/ml-demo',kk?'Жауап қалай құрылады':'Как формируется ответ'],['/collect',kk?'Сұрақ қалдыру':'Оставить вопрос']].map(([url,label])=>'<a href="'+url+'" role="menuitem" data-route>'+label+'</a>').join('')+'</nav></div>';}
function shell(content) {
  const labels=ui(lang),u=university(context().university_id);
  return academicShell({content,lang,route,theme,u,labels,t,icon,quickMenu,server});
}
function chatMarkup() {
  return `<section class="chat-panel" aria-label="${t("assistant")}"><div class="chat-header"><div class="bot-avatar">${icon("bot")}</div><div class="chat-title"><h2>${t("bot")}</h2><p><span class="online-dot"></span>${t("botStatus")}</p></div><button class="icon-button reset-chat" title="${t("refresh")}" aria-label="${t("refresh")}">${icon("refresh")}</button></div>${hostedLLM||server?`<div class="mode-banner">${lang==='kk'?'ЖОО деректері және оқуға көмек · Маңызды шарттарды ресми сайттан нақтылаңыз':'Источники вузов и помощь с учёбой · Важные условия уточняйте на официальном сайте'}</div>`:`<div class="mode-banner">${t("demo")}</div>`}<div class="chat-messages" role="log" aria-live="polite" aria-relevant="additions"><div class="chat-date">${t("today")} · Qoldau</div><div id="message-list"></div></div><div class="chat-bottom"><form class="chat-composer"><textarea rows="1" maxlength="1000" aria-label="${t("yourQuestion")}" placeholder="${t("placeholder")}" required></textarea><button type="submit" class="send-button" aria-label="${t("send")}">${icon("send")}</button></form><p class="chat-footnote">${t("footnote")}</p></div></section>`;
}
function home() {
  const kk = lang === "kk";
  const scenarios = [
    [
      "/grant-predictor",
      "flask",
      t("grant"),
      kk
        ? "ҰБТ балыңыз бойынша модельдік бағалау"
        : "Модельная оценка по вашему баллу ҰБТ",
    ],
    [
      "/chat",
      "chat",
      kk ? "Чат-көмекші" : "Чат-помощник",
      kk
        ? "Қабылдау, оқу және кампус туралы жауаптар"
        : "Поступление, обучение и кампус",
    ],
    [
      "/aiu",
      "book",
      kk ? "Мамандықтар мен бағасы" : "Программы и стоимость",
      kk
        ? "Бағдарламалар, топтар және дереккөздер"
        : "Программы, группы ББ и источники",
    ],
  ];
  return `<div class="welcome-line"><h1>${t("welcome")}</h1><span class="small-copy">${t("always")}</span></div><div class="home-grid"><div class="home-left"><section class="hero"><div class="eyebrow">ASTANA INTERNATIONAL UNIVERSITY</div><h2>${t("hero")}</h2><p>${t("heroCopy")}</p><div class="hero-actions"><a href="/grant-predictor" data-route class="primary">${t("grant")}</a><a href="/chat" data-route class="secondary">${t("openChat")}</a></div></section><section><div class="section-heading"><h2>${t("topics")}</h2><span class="caption">${t("topicsCaption")}</span></div><div class="topic-grid">${scenarios.map(([href, ico, title, desc]) => `<a class="topic-card" href="${href}" data-route><div class="topic-icon">${icon(ico)}</div><h3>${title}</h3><p>${desc}</p></a>`).join("")}</div></section><section><div class="section-heading"><h2>${t("popular")}</h2><span class="caption">${t("popularCaption")}</span></div><div class="faq-list">${["grant_prediction", "admission_documents", "dormitory_addresses", "student_clubs"].map((intent, i) => `<div class="faq-item"><button class="faq-question" aria-expanded="false">${icon(["flask", "cap", "building", "book"][i])}<span>${t("faq" + (i + 1))}</span>${icon("down", "chevron")}</button><div class="faq-answer" hidden>${t("faqHint")}<button class="text-button" data-ask="${intent}">${t("askBot")}</button></div></div>`).join("")}</div></section><p class="lower-note">${icon("shield")}${t("safe")}</p>${institutionIntro(lang)}</div>${chatMarkup()}</div>`;
}
function mlPage() {
  return `<div class="page-heading"><span class="eyebrow">QOLDAU LAB</span><h1>${t("mlTitle")}</h1><p>${t("mlCopy")}</p></div><div class="metric-grid" id="metrics"><div class="metric"><strong>…</strong><span>${t("modelLoading")}</span></div></div><div class="page-grid"><section class="panel"><h2>${t("tryPhrase")}</h2><form id="predict-form"><label class="field" for="predict-text">${t("yourQuestion")}</label><textarea class="input textarea" id="predict-text" maxlength="1000" required>${t("faq1")}</textarea><p class="field-help">${t("threshold")}: 0.55 · TF-IDF + LogisticRegression</p><button class="primary" type="submit">${icon("flask")}${t("analyze")}</button></form><div id="predict-error" class="error-text" role="alert"></div><div class="flow"><span>${t("input")}</span>${icon("chevron")}<span>${t("tfidf")}</span>${icon("chevron")}<span>${t("classifier")}</span>${icon("chevron")}<span>${t("faq")}</span></div></section><section class="panel"><h2>${t("top3")}</h2><div id="prediction"><p class="muted">${t("tryPhrase")}</p></div></section></div><p class="muted">${t("metricsNote")}</p>`;
}
function collectPage() {
  return `<div class="page-heading"><span class="eyebrow">QOLDAU COMMUNITY</span><h1>${t("collectTitle")}</h1><p>${t("collectCopy")}</p></div><div class="page-grid"><section class="panel" id="collect-panel"><form id="collect-form"><label class="field" for="collect-question">${t("yourQuestion")}</label><textarea class="input textarea" id="collect-question" placeholder="${t("collectPlaceholder")}" minlength="5" maxlength="1000" required></textarea><p class="field-help">${t("collectPrivacy")}</p>${!server ? `<p class="field-help">${t("demoStored")}</p>` : ""}<button class="primary" type="submit">${icon("mail")}${t("submit")}</button><div class="error-text" role="alert" id="collect-error"></div></form></section><aside class="panel info-card"><div class="topic-icon green">${icon("heart")}</div><h2>${t("why")}</h2><ul><li>${t("step1")}</li><li>${t("step2")}</li><li>${t("step3")}</li></ul></aside></div>`;
}
function adminLogin() {
  return `<section class="panel login-panel"><div class="topic-icon green">${icon("lock")}</div><h2>${t("adminTitle")}</h2><p>${t("adminCopy")}</p><form id="login-form"><label class="field" for="admin-password">${t("password")}</label><input type="password" class="input" id="admin-password" autocomplete="current-password" required><p class="field-help">${t("adminHelp")}</p><button class="primary">${t("login")}</button><div id="login-error" class="error-text" role="alert"></div></form></section>`;
}
// Пользовательские вопросы и FAQ-ответы выводятся только как экранированный текст.
function botText(value){return escape(value).replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/^#{1,4}\s+(.+)$/gm,'<strong class="answer-subheading">$1</strong>').replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/^\s*\*\s+/gm,'• ');}
function citeSources(html,sources=[]){return html.replace(/\[(S\d+)\]/g,(token,id)=>{const index=sources.findIndex(s=>s.id===id),source=sources[index];return source&&/^https?:\/\//.test(source.url)?'<a class="source-citation" href="'+escape(source.url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+escape(source.title||'Источник')+'">['+(index+1)+']</a>':token;});}
function messageHtml(m,i){
  const entrance=m.hasRendered?'':' message-enter';
  if(m.role==='user')return '<div class="message user'+entrance+'"><div class="message-body"><div class="bubble">'+escape(m.text)+'</div><div class="message-meta">'+escape(m.time)+'</div></div></div>';
  const locale=m.response_lang||lang;
  const retry=locale==='kk'?'Қайталау':locale==='en'?'Try again':'Повторить';
  const body=m.text?citeSources(botText(m.text),m.sources||[]):'<span class="stream-placeholder">'+(locale==='kk'?'Жауап дайындалып жатыр…':locale==='en'?'Preparing a response…':'Готовлю ответ…')+'</span>';
  const status=m.streaming?'<div class="stream-status" role="status"><span class="stream-indicator" aria-hidden="true"></span>'+escape(m.statusText||'')+'</div>':'';
  const failure=m.error?'<div class="chat-error-actions"><button type="button" class="secondary retry-chat" data-retry-chat="'+i+'" '+(busy?'disabled':'')+'>'+retry+'</button>'+(m.error.requestId?'<span class="request-reference">'+(locale==='kk'?'Сұрау':locale==='en'?'Request':'Запрос')+' '+escape(m.error.requestId.slice(0,8))+'</span>':'')+'</div>':'';
  const engine=m.llm_backend==='gemini'&&!m.streaming&&!m.error?'<span class="answer-engine">Gemini · Qoldau</span>':'';
  const notice=m.provider_notice?'<p class="provider-notice">'+escape(m.provider_notice)+'</p>':'';
  const suggestions=m.suggestions?.length?'<div class="suggestions">'+m.suggestions.map(a=>'<button class="suggestion" data-ask="'+escape(a.intent)+'" '+(a.message?'data-message="'+escape(a.message)+'"':'')+'>'+escape(a.label||intentLabels[lang][a.intent])+'</button>').join('')+'</div>':'';
  const feedback=m.id&&!m.error?'<div class="feedback"><button data-feedback="1" data-index="'+i+'" class="'+(m.feedback===1?'selected':'')+'" aria-label="Полезно / Пайдалы" aria-pressed="'+(m.feedback===1)+'">'+icon('thumbup')+'</button><button data-feedback="-1" data-index="'+i+'" class="'+(m.feedback===-1?'selected':'')+'" aria-label="Не полезно / Пайдалы емес" aria-pressed="'+(m.feedback===-1)+'">'+icon('thumbdown')+'</button></div>':'';
  return '<div class="message'+entrance+(m.error?' message-error':'')+'"><div class="mini-avatar">'+icon('bot')+'</div><div class="message-body"><div class="bubble" '+(m.error?'role="alert"':'')+'>'+body+'</div>'+status+engine+notice+failure+factCards(m)+grantChatCard(m)+messageSources(m)+'<div class="message-meta">Qoldau · '+escape(m.time)+feedback+'</div>'+suggestions+'</div></div>';
}

function time() {
  return new Intl.DateTimeFormat(lang === "kk" ? "kk-KZ" : "ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}
function drawMessages() {
  if (!$("#message-list")) return;
  if (!messages.length)
    messages = [
      {
        role: "bot",
        text: t("greeting"),
        syntheticGreeting: true,
        time: time(),
      },
    ];
  const scrollBox=$(".chat-messages");
  const followEnd=!scrollBox||scrollBox.scrollHeight-scrollBox.scrollTop-scrollBox.clientHeight<110;
  $("#message-list").innerHTML =
    messages.map(messageHtml).join("") +
    (messages.length === 1
      ? `<p class="chat-subtle">${t("hintCopy")}</p>`
      : "") +
    (busy && !messages.some(m=>m.streaming)
      ? '<div class="message typing" aria-label="Qoldau печатает"><div class="mini-avatar">' +
        icon("bot") +
        '</div><div class="bubble"><span></span><span></span><span></span></div></div>'
      : "");
  messages.forEach(m=>{m.hasRendered=true;});
  const box = $(".chat-messages");
  if(followEnd)box.scrollTop = box.scrollHeight;
  $(".send-button").disabled = busy;
}
// Один активный запрос сохраняет порядок сообщений и контекст диалога.
function scheduleChatDraw(){if(pendingDraw)return;pendingDraw=true;requestAnimationFrame(()=>{pendingDraw=false;drawMessages();});}
function resetConversation(){chatGeneration++;activeChatAbort?.abort();activeChatAbort=null;busy=false;sessionId=crypto.randomUUID();sessionStorage.setItem('qoldau-session',sessionId);messages=[];}
function chatPhase(phase,locale,attempt=1){
  const copies={ru:{connecting:'Подключаюсь к ИИ…',repairing:'Уточняю ответ по источникам…',retrying:'Повторяю подключение · попытка '+attempt+' из 3',verifying:'Проверяю сведения по источникам…',streaming:'Qoldau отвечает…'},kk:{connecting:'ЖИ-ге қосылып жатырмын…',repairing:'Жауапты дереккөздер бойынша нақтылап жатырмын…',retrying:'Қайта қосылып жатырмын · '+attempt+'/3 әрекет',verifying:'Мәліметтерді дереккөздермен тексеріп жатырмын…',streaming:'Qoldau жауап беріп жатыр…'},en:{connecting:'Connecting to AI…',repairing:'Refining the answer using the sources…',retrying:'Reconnecting · attempt '+attempt+' of 3',verifying:'Checking the sources…',streaming:'Qoldau is responding…'}};
  return(copies[locale]||copies.ru)[phase]||(copies[locale]||copies.ru).streaming;
}
async function runChatRequest(message,payload){
  const generation=++chatGeneration;const abort=new AbortController();activeChatAbort=abort;busy=true;
  message.text='';message.error=null;message.llm_backend=null;message.provider_notice=null;message.groundingRepair=false;message.streaming=true;message.statusText=chatPhase('connecting',message.response_lang||lang);message.retryPayload=payload;drawMessages();
  try{
    const data=await api('/api/chat',payload,{signal:abort.signal,onEvent:({event,data})=>{
      if(generation!==chatGeneration)return;
      if(data.lang)message.response_lang=data.lang;
      if(event==='meta'){message.request_id=data.request_id;message.university_id=data.university_id;}
      else if(event==='status'){
        if(data.phase==='retrying')message.groundingRepair=data.reason==='grounding_rejected';
        const phase=message.groundingRepair&&['retrying','connecting','generating'].includes(data.phase)?'repairing':data.phase;
        message.statusText=chatPhase(phase,message.response_lang||lang,data.attempt||1);
      }
      else if(event==='reset'){message.text='';message.statusText=chatPhase(message.groundingRepair?'repairing':'retrying',message.response_lang||lang,data.attempt||2);}
      else if(event==='delta'){message.text+=data.text||'';message.statusText=chatPhase('streaming',message.response_lang||lang);}
      scheduleChatDraw();
    }});
    if(generation!==chatGeneration)return;
    if(data.university_id)selectContext(data.university_id,data.city_id);
    Object.assign(message,{text:data.answer,llm_backend:data.llm_backend,provider_notice:data.provider_notice,missing_slot:data.missing_slot,id:data.message_id,fact_cards:data.fact_cards,response_lang:data.lang,university_id:data.university_id,grant_prediction:data.grant_prediction,suggestions:data.suggestions,sources:data.sources,verified:data.verified,year:data.year,timings:data.timings});
  }catch(error){
    if(generation!==chatGeneration)return;
    const failure=error instanceof ChatRequestError?error:new ChatRequestError('network_error',message.response_lang||lang,{request_id:payload.request_id});
    message.text=chatErrorMessage(failure.code,message.response_lang||lang);message.error={code:failure.code,retryable:failure.retryable,requestId:message.request_id||failure.requestId||payload.request_id};message.sources=[];message.suggestions=[];message.fact_cards=[];message.grant_prediction=null;
  }finally{
    if(generation===chatGeneration){message.streaming=false;message.statusText='';busy=false;activeChatAbort=null;await render();}
  }
}
async function sendMessage(text){
  text=text.trim();if(!text||busy)return;
  const history=conversationHistory(messages);
  messages.push({role:'user',text,time:time()});
  const payload={...context(),session_id:sessionId,request_id:crypto.randomUUID(),message:text,lang:'auto',language_explicit:false,history};
  const message={role:'bot',text:'',time:time(),retryPayload:payload};messages.push(message);
  const field=$('.chat-composer textarea');if(field)field.value='';
  await runChatRequest(message,payload);
}

async function askIntent(intent, message) {
  if (!["/", "/chat"].includes(route)) await navigate("/chat");
  const q = {
    ru: {
      grant_prediction: "Хочу оценить возможность получения гранта",
      admission_documents: "Какие документы нужны для поступления?",
      courses_programs: "Какие программы обучения есть?",
      dormitory_info: "Есть ли общежитие для студентов?",
      grants_scholarships: "Как получить грант или стипендию?",
      schedule: "Где посмотреть расписание занятий?",
      grants_passing_scores: "Баллы для психологии на грант",
      student_clubs: "Какие студенческие клубы есть?",
      contacts: "Как связаться с приёмной комиссией?",
    },
    kk: {
      grant_prediction: "Грант алу мүмкіндігін бағалағым келеді",
      admission_documents: "Оқуға түсу үшін қандай құжаттар керек?",
      courses_programs: "Қандай оқу бағдарламалары бар?",
      dormitory_info: "Студенттерге жатақхана бар ма?",
      grants_scholarships: "Грант немесе шәкіртақыны қалай алуға болады?",
      schedule: "Сабақ кестесін қайдан көруге болады?",
      grants_passing_scores: "Психологияға грантқа өту балы қанша?",
      student_clubs: "Қандай студенттік клубтар бар?",
      contacts: "Қабылдау комиссиясына қалай хабарласуға болады?",
    },
  };
  sendMessage(
    message ||
      q[lang][intent] ||
      intentLabels[lang][intent] ||
      intent.replaceAll("_", " "),
  );
  $(".chat-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
async function render() {
  await Promise.all([ready, getCatalog()]);
  if (route === "/aiu" && context().university_id !== "aiu") {
    selectContext("aiu");
    sessionId = crypto.randomUUID();
    sessionStorage.setItem("qoldau-session", sessionId);
    messages = [];
  }
  const requested = new URLSearchParams(location.search).get("id");
  if (route === "/university" && university(requested))
    selectContext(requested);
  document.documentElement.lang = lang;
  document.title =
    (route === "/university"
      ? university(context().university_id).shortName + " · "
      : "") +
    "Qoldau — " +
    (lang === "kk"
      ? "университет таңдауға көмек"
      : "помощь с выбором университета");
  const grantUniversity = new URLSearchParams(location.search).get(
    "university",
  );
  if (route === "/grant-predictor" && university(grantUniversity))
    selectContext(grantUniversity);
  const selectedUni = university(context().university_id);
  document.body.dataset.university = selectedUni.id;
  document.documentElement.style.setProperty(
    "--accent",
    theme === "dark" ? "#a9c7e4" : "#1f3a5f",
  );
  const content =
    route === "/universities"
      ? directoryPage(lang)
      : route === "/university"
        ? universityPage(lang)
        : route === "/city"
          ? cityPage(lang)
          : route === "/compare"
            ? comparePage(lang)
            : route === "/grant-predictor"
              ? multiGrantPage(lang)
              : route === "/typography-test"
                ? typographyPage(lang)
                : route === "/aiu"
                  ? guidePage(lang)
                  : route === "/ml-demo"
                    ? mlPage()
                    : route === "/collect"
                      ? collectPage()
                      : route === "/admin"
                        ? `<div id="admin-root"><p class="muted">${t("modelLoading")}</p></div>`
                        : route === "/chat"
                          ? `<div class="chat-context">${selectionBar(lang, true)}</div><div class="wide-chat">${chatMarkup()}</div>`
                          : catalogHome(lang);
  $("#app").innerHTML = shell(content);
  mountPageMotion($("#main"));
  if (["/", "/chat"].includes(route)) drawMessages();
  if (route === "/ml-demo") initML();
  if (route === "/admin") initAdmin();
  if (route === "/aiu") initGuide();
  if(route==='/university'){mountUniversityExtras(context().university_id,lang);mountUniversityProfile(context().university_id,lang);}
  if (route === "/grant-predictor") mountMultiGrant(lang, api);
  if (route === "/collect") {
    if (context().university_id === "aiu")
      $("#main").insertAdjacentHTML(
        "beforeend",
        '<p class="eyebrow">AIU · ' +
          (lang === "kk"
            ? "Ерікті тарихи нәтижелер"
            : "Добровольные исторические исходы") +
          "</p>" +
          outcomeForm(lang, server),
      );
    mountOutcomeForm(lang, api);
  }
  bindForms();
  mountCatalogUI(lang, {
    navigate,
    toast,
    onContextChange: async (redraw = true) => {
      resetConversation();
      if (redraw) {
        history.replaceState({}, "", route);
        await render();
      }
    },
  });
}
async function navigate(path) {
  route = new URL(path, location.origin).pathname.replace(/\/$/, "") || "/";
  history.pushState({}, "", path);
  await render();
  window.scrollTo({ top: 0, behavior: "instant" });
}
async function initGuide() {
  try {
    const data = server
      ? await api("/api/knowledge")
      : (await getModel()).knowledge;
    if ($("#guide-content"))
      mountGuide(data, lang, async (message) => {
        await navigate("/chat");
        await sendMessage(message);
      });
  } catch (e) {
    if ($("#guide-content")) $("#guide-content").textContent = e.message;
  }
}
function metricCards(m) {
  const cv =
    typeof m.cv_mean === "number" ? m.cv_mean : m.cross_validation?.mean;
  return `<div class="metric"><strong>${m.accuracy == null ? "—" : (m.accuracy * 100).toFixed(1) + "%"}</strong><span>${t("accuracy")}</span></div><div class="metric"><strong>${(m.macro_f1 ?? m.f1_macro) == null ? "—" : ((m.macro_f1 ?? m.f1_macro) * 100).toFixed(1) + "%"}</strong><span>${t("f1")}</span></div><div class="metric"><strong>${cv == null ? "—" : (cv * 100).toFixed(1) + "%"}</strong><span>${t("cv")}</span></div><div class="metric"><strong>${m.samples ?? m.total_samples ?? "—"}</strong><span>${t("samples")}</span></div>`;
}
async function initML() {
  try {
    const m = server ? await api("/api/metrics") : await getModel();
    if ($("#metrics")) $("#metrics").innerHTML = metricCards(m.metrics);
    if ($("#predict-text")) await runPrediction($("#predict-text").value);
    if (route === "/ml-demo" && !$(".grant-method-section")) {
      const gm = await api("/api/grant/metrics");
      if ($("#main"))
        $("#main").insertAdjacentHTML(
          "beforeend",
          grantMethodSection(gm.metrics || gm, lang),
        );
    }
  } catch (e) {
    if ($("#predict-error")) $("#predict-error").textContent = e.message;
  }
}
async function runPrediction(text) {
  const btn = $("#predict-form button");
  if (btn) btn.disabled = true;
  try {
    const p = await api("/api/predict", { text });
    if (!$("#prediction")) return;
    const top = p.top3 || p.predictions || [];
    const refused = p.intent === "out_of_scope" || p.confidence < p.threshold;
    $("#prediction").innerHTML =
      top
        .map(
          (x) =>
            `<div class="probability-row"><div class="probability-label"><span>${escape(intentLabels[lang][x.intent] || x.intent)}</span><strong>${(100 * x.probability).toFixed(1)}%</strong></div><div class="probability-track"><div class="probability-bar" style="width:${Math.max(0, Math.min(100, 100 * x.probability))}%"></div></div></div>`,
        )
        .join("") +
      `<div class="prediction-result"><span class="badge ${refused ? "warn" : ""}">${icon(refused ? "help" : "check")}${p.intent === "out_of_scope" ? t("outOfScope") : refused ? t("fallback") : t("answered")}</span><p class="muted">intent: <code>${escape(p.intent)}</code><br>${t("threshold")}: ${p.threshold}</p></div>`;
    if (p.metrics?.accuracy != null)
      $("#metrics").innerHTML = metricCards(p.metrics);
  } catch (e) {
    if ($("#predict-error")) $("#predict-error").textContent = e.message;
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function initAdmin() {
  try {
    const data = await api("/api/admin");
    if ($("#admin-root")) drawAdmin(data);
  } catch (e) {
    if (!$("#admin-root")) return;
    if (e.status === 401 || e.status === 403) {
      $("#admin-root").innerHTML = adminLogin();
      bindLogin();
    } else
      $("#admin-root").innerHTML =
        `<p class="error-text">${escape(e.message)}</p>`;
  }
}
function drawAdmin(data) {
  const s = data.stats;
  $("#admin-root").innerHTML =
    `<div class="page-heading"><span class="eyebrow">QOLDAU TEAM</span><h1>${t(server ? "adminTitle" : "demoAdmin")}</h1><p>${t(server ? "adminCopy" : "demoAdminCopy")}</p></div><div class="metric-grid"><div class="metric"><strong>${s.total_questions}</strong><span>${t("totalQuestions")}</span></div><div class="metric"><strong>${Number(s.fallback_percent).toFixed(0)}%</strong><span>${t("fallbackShare")}</span></div><div class="metric"><strong>${Number(s.positive_percent).toFixed(0)}%</strong><span>${t("positiveShare")} · ${s.feedback_count} ${t("total")}</span></div></div>${server ? `<div class="toolbar"><button class="primary" id="retrain-button">${icon("refresh")}${t("retrain")}</button><button class="secondary" id="logout-button">${t("logout")}</button><span id="retrain-status" class="progress-status" role="status"></span></div>` : `<p class="mode-banner" style="border-radius:10px">${t("demo")}</p>`}<div class="page-grid"><section class="panel"><h2>${t("queue")}</h2>${data.questions.length ? data.questions.map((q) => `<div class="question-row"><p>${escape(q.question)}</p><span class="muted">${escape(q.language || "ru")} · ${escape(q.source || "collect")}</span>${server ? `<form class="annotation-controls" data-question-id="${escape(q.id)}"><select class="input" name="intent" aria-label="Intent">${data.intents.map((i) => `<option value="${escape(i)}">${escape(intentLabels[lang][i] || i)}</option>`).join("")}</select><select class="input" name="language" aria-label="Язык"><option value="ru" ${q.language === "ru" ? "selected" : ""}>Русский</option><option value="kk" ${q.language === "kk" ? "selected" : ""}>Қазақша</option></select><input class="input" type="url" name="source_url" placeholder="https://aiu.kz/…" aria-label="Источник / Дереккөз"><input class="input" type="number" name="year" min="1900" max="2100" placeholder="Год / Жыл" aria-label="Год / Жыл"><label class="field"><input type="checkbox" name="verified"> ${lang === "ru" ? "Сведения проверены по источнику" : "Деректер дереккөзден тексерілді"}</label><textarea class="input" name="answer" placeholder="${t("answer")}" required minlength="3"></textarea><button class="primary">${t("save")}</button></form>` : ""}</div>`).join("") : `<div class="empty">${t("emptyQueue")}</div>`}</section><aside class="panel"><h2>${t("topIntents")}</h2>${
      (Array.isArray(s.top_intents)
        ? s.top_intents
        : Object.entries(s.top_intents || {}).map(([intent, count]) => ({
            intent,
            count,
          }))
      )
        .slice(0, 8)
        .map(
          (x) =>
            `<div class="probability-row"><div class="probability-label"><span>${escape(intentLabels[lang][x.intent] || x.intent)}</span><strong>${x.count}</strong></div><div class="probability-track"><div class="probability-bar" style="width:${(100 * x.count) / (s.total_questions || 1)}%"></div></div></div>`,
        )
        .join("") || `<p class="muted">${t("emptyQueue")}</p>`
    }</aside></div>`;
  bindAdmin();
  mountAdminGrant(lang, server, api);
}
function bindLogin() {
  const form = $("#login-form");
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault();
      form.querySelector("button").disabled = true;
      try {
        await api("/api/admin/login", { password: $("#admin-password").value });
        await initAdmin();
      } catch (err) {
        $("#login-error").textContent = err.message;
      } finally {
        if (form.isConnected) form.querySelector("button").disabled = false;
      }
    };
}
function bindAdmin() {
  if ($("#logout-button"))
    $("#logout-button").onclick = async () => {
      await api("/api/admin/logout", {});
      await initAdmin();
    };
  if ($("#retrain-button"))
    $("#retrain-button").onclick = async () => {
      $("#retrain-button").disabled = true;
      $("#retrain-status").textContent = t("retraining");
      try {
        await api("/api/admin/retrain", {});
        toast(
          lang === "ru"
            ? "Модель переобучена и загружена"
            : "Модель қайта оқытылып, жүктелді",
        );
        await initAdmin();
      } catch (e) {
        $("#retrain-status").textContent = e.message;
        $("#retrain-button").disabled = false;
      }
    };
  document.querySelectorAll(".annotation-controls").forEach(
    (form) =>
      (form.onsubmit = async (e) => {
        e.preventDefault();
        const fields = new FormData(form);
        form.querySelector("button").disabled = true;
        try {
          await api("/api/admin/annotate", {
            question_id: form.dataset.questionId,
            intent: fields.get("intent"),
            answer: fields.get("answer"),
            language: fields.get("language"),
            source_url: fields.get("source_url") || "",
            verified: fields.get("verified") === "on",
            year: fields.get("year") ? Number(fields.get("year")) : null,
          });
          toast(
            lang === "ru" ? "Вопрос добавлен в FAQ" : "Сұрақ FAQ-ға қосылды",
          );
          await initAdmin();
        } catch (err) {
          toast(err.message);
          form.querySelector("button").disabled = false;
        }
      }),
  );
}
function bindForms() {
  const composer = $(".chat-composer");
  if (composer) {
    composer.onsubmit = (e) => {
      e.preventDefault();
      sendMessage(composer.querySelector("textarea").value);
    };
    composer.querySelector("textarea").onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        composer.requestSubmit();
      }
    };
  }
  const predict = $("#predict-form");
  if (predict)
    predict.onsubmit = (e) => {
      e.preventDefault();
      $("#predict-error").textContent = "";
      runPrediction($("#predict-text").value);
    };
  const collect = $("#collect-form");
  if (collect)
    collect.onsubmit = async (e) => {
      e.preventDefault();
      const btn = collect.querySelector("button");
      btn.disabled = true;
      try {
        await api("/api/collect", {
          question: $("#collect-question").value.trim(),
          language: lang,
        });
        $("#collect-panel").innerHTML =
          `<div class="success-state"><div class="success-circle">${icon("check")}</div><h2>${t("sent")}</h2><p>${t("sentCopy")}</p>${!server ? `<p class="muted">${t("demoStored")}</p>` : ""}<button class="primary" id="another-question">${t("another")}</button></div>`;
        $("#another-question").onclick = () => render();
      } catch (err) {
        $("#collect-error").textContent = err.message;
        btn.disabled = false;
      }
    };
}
document.addEventListener("click", async (e) => {
  const toggle=e.target.closest('.quick-menu-toggle');const popup=document.querySelector('#quick-menu');
  if(toggle&&popup){popup.hidden=!popup.hidden;toggle.setAttribute('aria-expanded',String(!popup.hidden));if(!popup.hidden)popup.querySelector('a')?.focus();return;}
  if(popup&&!e.target.closest('.quick-menu-wrap')){popup.hidden=true;document.querySelector('.quick-menu-toggle')?.setAttribute('aria-expanded','false');}
  const a = e.target.closest("[data-route]");
  if (a) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    await navigate(a.getAttribute("href"));
    return;
  }
  const language = e.target.closest("[data-lang]");
  if (language) {
    lang = language.dataset.lang;
    chatLanguageExplicit = true;
    localStorage.setItem("qoldau-lang", lang);
    if (messages.length === 1) messages = [];
    await render();
    return;
  }
  if (e.target.closest(".theme-button")) {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem("qoldau-theme", theme);
    document.body.classList.toggle("dark", theme === "dark");
    await render();
    return;
  }
  const retry=e.target.closest('[data-retry-chat]');
  if(retry){const message=messages[Number(retry.dataset.retryChat)];if(!busy&&message?.retryPayload){await runChatRequest(message,{...message.retryPayload,request_id:crypto.randomUUID()});}return;}
  const ask = e.target.closest("[data-ask]");
  if (ask) {
    await askIntent(ask.dataset.ask, ask.dataset.message);
    return;
  }
  const faq = e.target.closest(".faq-question");
  if (faq) {
    const open = faq.getAttribute("aria-expanded") === "true";
    faq.setAttribute("aria-expanded", !open);
    faq.nextElementSibling.hidden = open;
    return;
  }
  if (e.target.closest(".focus-chat")) {
    $(".chat-panel").scrollIntoView({ behavior: "smooth", block: "center" });
    $(".chat-composer textarea").focus();
    return;
  }
  if (e.target.closest(".reset-chat")) {
    resetConversation();
    drawMessages();
    return;
  }
  const vote = e.target.closest("[data-feedback]");
  if (vote) {
    const msg = messages[Number(vote.dataset.index)];
    try {
      await api("/api/feedback", {
        message_id: msg.id,
        value: Number(vote.dataset.feedback),
      });
      msg.feedback = Number(vote.dataset.feedback);
      drawMessages();
      toast(t("feedbackSaved"));
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  if (e.target.closest(".mobile-menu")) {
    $(".sidebar").style.top=document.querySelector('.academic-header').getBoundingClientRect().bottom+'px';
    const open=$(".sidebar").classList.toggle("open");
    $(".mobile-menu").setAttribute("aria-expanded",String(open));
    return;
  }
  if ($(".sidebar.open") && !e.target.closest(".sidebar"))
    {$(".sidebar").classList.remove("open");$(".mobile-menu")?.setAttribute("aria-expanded","false");}
});
window.addEventListener("popstate", () => {
  route = location.pathname.replace(/\/$/, "") || "/";
  render();
});
render();

document.addEventListener('keydown',e=>{const popup=document.querySelector('#quick-menu');if(!popup||popup.hidden)return;if(e.key==='Escape'){popup.hidden=true;const toggle=document.querySelector('.quick-menu-toggle');toggle?.setAttribute('aria-expanded','false');toggle?.focus();}else if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();const links=[...popup.querySelectorAll('a')];const i=links.indexOf(document.activeElement);links[(i+(e.key==='ArrowDown'?1:links.length-1))%links.length]?.focus();}});

document.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.querySelector(".sidebar.open")){document.querySelector(".sidebar").classList.remove("open");const b=document.querySelector(".mobile-menu");b?.setAttribute("aria-expanded","false");b?.focus();}});
