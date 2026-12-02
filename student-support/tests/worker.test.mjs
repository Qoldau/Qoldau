// Независимые проверки hosted Worker. Только фиктивный ключ и локальные fetch-заглушки.
// Запуск в site checkout: node --test python-project/tests/worker.test.mjs
// В исходном Python-проекте: QOLDAU_SITE_ROOT=<site checkout> node --test tests/worker.test.mjs
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {webcrypto} from 'node:crypto';
import {
  retrieve, resolveSelection, answerLanguage, numericTokens, guardAnswer,
} from '../hosting/rag.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(project, name), 'utf8').replace(/^\uFEFF/, ''));
const catalog = readJson('data/catalog.json');
const details = ['north', 'south'].flatMap(region => readJson(`data/university_details_${region}.json`).universities);
const model = readJson('static/js/model.json');
const DATA = {
  catalog, details,
  faqFacts: Object.entries(model.knowledge?.facts || {}).map(([intent, langs]) => ({
    intent, ru: langs.ru?.answer || '', kk: langs.kk?.answer || '',
    year: langs.ru?.year ?? null, verified: langs.ru?.verified ?? false,
    url: langs.ru?.sources?.[0]?.url || 'https://aiu.kz/',
  })),
  grantModel: readJson('static/js/grant-model.json'),
};
const SYSTEM = fs.readFileSync(path.join(project, 'config/assistant_system.txt'), 'utf8');
const FAKE_KEY = 'unit-test-fake-gemini-secret-never-a-real-key';
const ENV = {GEMINI_API_KEY: FAKE_KEY, GEMINI_MODEL: 'gemini-test-model', GEMINI_MAX_ATTEMPTS: '1', GEMINI_RETRY_BASE_MS: '0', GEMINI_LOGGING: 'false'};
let chatRequest, healthRequest, worker, temporaryDirectory, esbuild;
let sequence = 0;
const nextIp = () => `198.51.100.${++sequence}`;

function findEsbuild() {
  const candidates = [
    process.env.QOLDAU_SITE_ROOT,
    process.cwd(), project, path.dirname(project),
    path.resolve(project, '../../work/hosted-preview'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {return createRequire(path.join(candidate, 'package.json'))('esbuild');}
    catch (error) {if (error.code !== 'MODULE_NOT_FOUND') throw error;}
  }
  throw new Error('esbuild is required. Install the site checkout devDependencies or set QOLDAU_SITE_ROOT to that checkout.');
}

before(async () => {
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  // Можно использовать заранее собранный Worker; по умолчанию всегда проверяется текущий исходник.
  if (process.env.QOLDAU_WORKER_PATH) {
    ({default: worker, chatRequest, healthRequest} = await import(pathToFileURL(path.resolve(process.env.QOLDAU_WORKER_PATH)).href));
    return;
  }
  esbuild = findEsbuild();
  temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'qoldau-worker-test-'));
  const output = path.join(temporaryDirectory, 'worker.mjs');
  const result = await esbuild.build({
    entryPoints: [path.join(project, 'hosting/worker.mjs')],
    outfile: output, write: false, bundle: true, format: 'esm',
    platform: 'browser', target: 'es2022', logLevel: 'silent',
    plugins: [{name: 'test-public-data', setup(builder) {
      builder.onResolve({filter: /data\.generated\.mjs$/}, () => ({path: 'public-data', namespace: 'test-public-data'}));
      builder.onLoad({filter: /.*/, namespace: 'test-public-data'}, () => ({
        contents: `export const DATA=${JSON.stringify(DATA)};export const SYSTEM=${JSON.stringify(SYSTEM)};`,
        loader: 'js',
      }));
    }}],
  });
  fs.writeFileSync(output, result.outputFiles[0].contents);
  ({default: worker, chatRequest, healthRequest} = await import(pathToFileURL(output).href));
});

after(() => {
  esbuild?.stop();
  if (!temporaryDirectory) return;
  // Удаляется только созданный этим тестом каталог с проверенным абсолютным путём.
  const resolved = path.resolve(temporaryDirectory);
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
  assert.match(path.basename(resolved), /^qoldau-worker-test-/);
  fs.rmSync(resolved, {recursive: true, force: true});
});

function request(payload = {}, {ip = nextIp(), origin, raw, headers = {}, signal} = {}) {
  const h = {'content-type': 'application/json', 'cf-connecting-ip': ip, ...headers};
  if (origin) h.origin = origin;
  return new Request('https://qoldau.example/api/chat', {
    method: 'POST', headers: h, signal,
    body: raw === undefined ? JSON.stringify({
      message: 'Как поступить в ЕНУ?', session_id: `test-${sequence}`,
      university_id: 'enu', city_id: 'astana', lang: 'ru', ...payload,
    }) : raw,
  });
}

function providerResponse(text = 'Условия поступления опубликованы на официальном сайте.') {
  return new Response(JSON.stringify({candidates: [{content: {parts: [{text}]}}]}), {
    status: 200, headers: {'content-type': 'application/json'},
  });
}

async function ask(payload = {}, env = ENV, fetcher = async () => providerResponse(), options) {
  const response = await chatRequest(request(payload, options), env, fetcher);
  return {response, body: await response.json()};
}

function ragFor(universityId, message, lang = 'ru') {
  const university = catalog.universities.find(u => u.id === universityId);
  assert.ok(university, universityId);
  return retrieve(DATA, resolveSelection(catalog, message, universityId, university.cityId), message, lang);
}

test('the real corpus covers all universities and their new detail records', () => {
  assert.equal(catalog.universities.length, 24);
  assert.equal(details.length, 24);
  assert.equal(new Set(details.map(d => d.universityId)).size, 24);
});

test('ENU retrieval contains ENU facts and excludes AIU source fragments', () => {
  const rag = ragFor('enu', 'Кто ректор ЕНУ и где находятся общежития?');
  assert.equal(rag.university_id, 'enu');
  assert.ok(rag.site_question);
  assert.ok(rag.sources.length);
  assert.ok(rag.sources.every(s => s.university_id === 'enu'));
  assert.doesNotMatch(rag.context, /Мырзагалиева|aiu\.kz/i);
  assert.match(rag.context, /Сыдыков/);
});

test('KazNU retrieval preserves its own staff and excludes AIU staff', () => {
  const rag = ragFor('kaznu', 'Назовите ректора и проректоров КазНУ');
  assert.ok(rag.sources.every(s => s.university_id === 'kaznu'));
  assert.match(rag.context, /Туймебаев/i);
  assert.doesNotMatch(rag.context, /Мырзагалиева|Ирсалиев/);
});

test('an explicit university mention changes the currently selected university', () => {
  const chosen = resolveSelection(catalog, 'Расскажи про ЕНУ', 'aiu', 'astana');
  assert.equal(chosen.university_id, 'enu');
  assert.equal(chosen.city_id, 'astana');
});

test('an explicit city change selects an institution in that city', () => {
  const city = catalog.cities.find(c => c.id === 'almaty');
  const chosen = resolveSelection(catalog, `Меня интересует город ${city.name.ru}`, 'aiu', 'astana');
  assert.equal(chosen.city_id, 'almaty');
  assert.ok(city.universityIds.includes(chosen.university_id));
});

for (const lang of ['ru', 'kk', 'en']) {
  test(`city lists retrieve every university of each city (${lang})`, () => {
    for (const city of catalog.cities) {
      const message = lang === 'ru' ? `Какие университеты есть в городе ${city.name.ru}?`
        : lang === 'kk' ? `Қала: ${city.name.kk}. Қандай университеттер бар?`
          : `Which universities are in ${city.name.en}?`;
      const selected = resolveSelection(catalog, message, 'aiu', 'astana');
      const rag = retrieve(DATA, selected, message, lang);
      assert.equal(selected.city_id, city.id, message);
      assert.deepEqual(new Set(selected.selected.map(u => u.id)), new Set(city.universityIds), message);
      assert.deepEqual(new Set(rag.sources.map(s => s.university_id)), new Set(city.universityIds), message);
    }
  });
}

test('comparison retrieval includes only explicitly compared institutions', () => {
  const selected = resolveSelection(catalog, 'Сравни ЕНУ и AITU', 'aiu', 'astana');
  assert.deepEqual(new Set(selected.selected.map(u => u.id)), new Set(['enu', 'aitu']));
  const rag = retrieve(DATA, selected, 'Сравни ЕНУ и AITU', 'ru');
  assert.ok(rag.sources.every(s => ['enu', 'aitu'].includes(s.university_id)));
  assert.doesNotMatch(rag.context, /aiu\.kz/i);
});

test('AITU aliases resolve to one institution', () => {
  const selected = resolveSelection(catalog, 'Astana IT University admission', 'aiu', 'astana');
  assert.equal(selected.university_id, 'aitu');
  assert.equal(catalog.universities.filter(u => /astanait\.edu\.kz/.test(u.website)).length, 1);
});

test('SDU retrieval states actual Kaskelen rather than inventing an Almaty address', () => {
  const rag = ragFor('sdu', 'SDU қайда орналасқан?', 'kk');
  assert.equal(rag.city_id, 'almaty');
  assert.match(rag.context, /Қаскелең|Каскелен|Kaskelen/);
});

test('unknown university and a mismatched city are rejected', () => {
  assert.throws(() => resolveSelection(catalog, 'Поступление', 'not-a-university'), /invalid_university/);
  assert.throws(() => resolveSelection(catalog, 'Поступление', 'enu', 'almaty'), /invalid_city/);
});

for (const [message, requested, expected] of [
  ['Сәлем, жатақхана қайда?', 'auto', 'kk'],
  ['Привет, расскажи про общежитие', 'auto', 'ru'],
  ['Where are the dormitories?', 'auto', 'en'],
  ['Qansha?', 'auto', 'kk'],
  ['Hello', 'kz', 'kk'],
  ['Сәлем', 'en', 'en'],
]) {
  test(`language selection: ${requested}/${expected}/${message}`, () => {
    assert.equal(answerLanguage(message, requested), expected);
  });
}

test('general learning questions remain general and allow ordinary example numbers', () => {
  const rag = ragFor('enu', 'Explain recursion with an example in Python', 'en');
  assert.equal(rag.site_question, false);
  assert.equal(guardAnswer('For example, factorial(5) is 120.', rag), true);
});

test('enrollment retrieval preserves a department scope and historical year', () => {
  const rag = ragFor('enu', 'Сколько студентов в ЕНУ?');
  assert.match(rag.context, /542/);
  assert.match(rag.context, /2025/);
  assert.match(rag.context, /не весь|кафедр/i);
});

for (const [id, answer, expected] of [
  ['enu', 'В 2025 году во всём ЕНУ учится 542 студента.', false],
  ['enu', 'В ЕНУ учится 542 обучающихся.', false],
  ['enu', 'ENU enrollment is 542.', false],
  ['enu', 'В 2025–2026 на кафедре компьютерной и программной инженерии 542 студента.', true],
  ['enu', 'In 2025–2026 the Computer and Software Engineering department had 542 students.', true],
  ['enu', '2025–2026 жылы компьютерлік және бағдарламалық инженерия кафедрасында 542 студент бар.', true],
  ['kbtu', 'В КБТУ учится 5378 студентов.', false],
  ['kbtu', 'В 2022–2023 в КБТУ училось 5378 студентов.', true],
  ['kbtu', 'KBTU had 5,378 students in 2022–2023.', true],
  ['auezov', 'В 2025 году во всём Auezov University учится 1457 студентов.', false],
  ['auezov', 'На 01.01.2025 в Auezov University было 1457 магистрантов.', true],
  ['auezov', 'На 01.01.2025 было 221 докторантов.', true],
  ['kaznu', 'В 2026 году в КазНУ учится ровно 30000 студентов.', false],
  ['kaznu', 'В 2026 году в КазНУ училось около 30 тысяч студентов.', true],
  ['kaznu', '2026 жылы шамамен 30 мың білім алушы болған.', true],
  ['kaznu', 'В 2026–2027 во всём университете учится 8117 студентов.', false],
  ['kaznu', 'В 2026–2027 принято 8117 первокурсников.', true],
]) {
  test(`enrollment dates and scope: ${id}/${expected}/${answer}`, () => {
    const rag = ragFor(id, 'Сколько студентов в университете?');
    assert.equal(guardAnswer(answer, rag), expected);
  });
}

test('retrieval stays within its context size budget', () => {
  const rag = ragFor('aiu', 'Поступление программы цены общежитие ректор гранты клубы');
  assert.ok(rag.context.length <= 8000);
  assert.ok(rag.sources.length <= 8);
});

test('grounding rejects an unsupported university-specific number', () => {
  const rag = ragFor('enu', 'Стоимость обучения в ЕНУ');
  assert.equal(guardAnswer('Стоимость составляет 999999 тенге.', rag), false);
});

test('grounding rejects a fabricated Cyrillic rector name', () => {
  const rag = ragFor('enu', 'Кто ректор ЕНУ?');
  assert.equal(guardAnswer('Ректор — Фантазиев Пётр Несуществович.', rag), false);
});

test('English rector and dean questions activate staff grounding', () => {
  for (const question of ['Who is the rector of ENU?', 'Who is the dean at ENU?']) {
    assert.equal(ragFor('enu', question, 'en').staff_question, true, question);
  }
});

test('grounding rejects a fabricated Latin staff name', () => {
  const rag = ragFor('nu', 'Who is the rector or president of Nazarbayev University?', 'en');
  assert.equal(guardAnswer('The rector is John Imaginary McNobody.', rag), false);
});

test('grounding accepts an actual published staff name', () => {
  const rag = ragFor('enu', 'Кто ректор ЕНУ?');
  assert.equal(guardAnswer('Сыдыков Ерлан Батташевич', rag), true);
});

test('a published partial staff name is accepted without inventing its patronymic', () => {
  const rag = ragFor('aiu', 'Кто декан Высшей школы права?');
  assert.equal(guardAnswer('Исабай Нурбек', rag), true);
  assert.equal(guardAnswer('Исабай Нурбек Азаматович', rag), false);
});

test('spaced and narrow-space currency amounts represent the same number', () => {
  assert.deepEqual(numericTokens('1 300 000 KZT'), numericTokens('1\u202f300\u202f000 KZT'));
});

test('JSON URL stripping preserves a following grants_count field', () => {
  const fragment = JSON.stringify({sourceUrl: 'https://official.example/report/2025', verified: false, grants_count: 81});
  assert.deepEqual(numericTokens(fragment), new Set(['81']));
});

test('the real ENU B057 historical answer preserves its sourced 81 grants', async () => {
  const message = 'А в ЕНУ какой исторический балл на B057?';
  const rag = retrieve(DATA, resolveSelection(catalog, message, 'aiu', 'astana'), message, 'ru');
  assert.ok(rag.allowed_numbers.has('81'));
  const answer = 'В ЕНУ по B057 исторический общий конкурсный балл в 2025 году — 110; выделен 81 грант. Это не гарантия нового результата.';
  assert.equal(guardAnswer(answer, rag), true);
  const {body} = await ask({message, university_id: 'aiu', city_id: 'astana', lang: 'auto'}, ENV, async () => providerResponse(answer));
  assert.equal(body.provider_status, 'ok');
  assert.equal(body.university_id, 'enu');
  assert.equal(body.answer, answer);
});

test('equivalent million currency notation is grounded without inventing a new fee', () => {
  const rag = ragFor('kaznu', 'Стоимость информационных систем КазНУ');
  assert.ok(rag.allowed_numbers.has('1100000'), 'A real sourced KazNU fee must be retrieved');
  assert.equal(guardAnswer('Стоимость — 1,1 млн тенге в год.', rag), true);
  assert.equal(guardAnswer('Tuition is 1.1 million KZT per year.', rag), true);
  assert.equal(guardAnswer('Tuition is 9.9 million KZT per year.', rag), false);
  assert.deepEqual(numericTokens('1,3 млн тенге'), numericTokens('1300000 KZT'));
});

test('a date already present in evidence cannot be repurposed as a tuition amount', () => {
  const rag = ragFor('enu', 'Стоимость обучения в ЕНУ');
  assert.ok(rag.allowed_numbers.has('2026'));
  assert.equal(guardAnswer('Стоимость обучения составляет 2026 KZT.', rag), false);
});

test('an invented programme code is not accepted as ordinary sourced digits', () => {
  const rag = ragFor('enu', 'Программы обучения ЕНУ');
  assert.equal(guardAnswer('Выберите программу 6B99999.', rag), false);
});

test('university responses cannot cite an unsupplied external URL', () => {
  const rag = ragFor('enu', 'Документы для поступления в ЕНУ');
  assert.equal(guardAnswer('Проверьте условия: https://invented-university.example/fee', rag), false);
});

test('a deterministic grant scenario requires a no-guarantee qualification', () => {
  const selection = resolveSelection(catalog, 'Прогноз гранта AIU', 'aiu', 'astana');
  const derived = {
    probability: 0.55, interval: [75, 105], score: 88,
    forecast_threshold: 90, limited_data: true,
    sources: [{url: selection.university.website}],
  };
  const rag = retrieve(DATA, selection, 'Прогноз гранта AIU', 'ru', derived);
  assert.equal(guardAnswer('Сценарная оценка — 55%.', rag), false);
  assert.equal(guardAnswer('Сценарная оценка — 55%. Это не гарантия поступления.', rag), true);
  assert.equal(guardAnswer('Вы точно поступите. Это не гарантия поступления.', rag), false);
});

for (const [lang, message, answer] of [
  ['ru', 'Как поступить в ЕНУ?', 'Условия поступления опубликованы на официальном сайте.'],
  ['kk', 'ЕҰУ жатақханасы қайда?', 'Ресми дереккөздерді тексеріңіз.'],
  ['en', 'Where are the ENU dormitories?', 'Please check the official housing page.'],
]) {
  test(`successful ${lang} chat sends selected ENU evidence and returns source metadata`, async () => {
    let captured;
    const {response, body} = await ask({lang, message}, ENV, async (_url, options) => {
      captured = JSON.parse(options.body);
      return providerResponse(answer);
    });
    assert.equal(response.status, 200);
    assert.equal(body.provider_status, 'ok');
    assert.equal(body.lang, lang);
    assert.equal(body.university_id, 'enu');
    assert.equal(body.city_id, 'astana');
    assert.equal(body.answer, answer);
    assert.equal(body.llm_backend, 'gemini');
    assert.ok(body.message_id);
    assert.ok(body.sources.length);
    assert.ok(body.sources.every(source => source.university_id === 'enu'));
    const instruction = captured.systemInstruction.parts[0].text;
    assert.match(instruction, new RegExp(`Reply language: ${lang}`));
    assert.match(instruction, /SELECTED UNIVERSITY: enu/);
    assert.doesNotMatch(instruction, /aiu\.kz/i);
    assert.doesNotMatch(JSON.stringify(captured), new RegExp(FAKE_KEY));
  });
}

test('general conversation returns no university source attribution', async () => {
  const {body} = await ask({message: 'Explain recursion in simple terms', lang: 'en'}, ENV,
    async () => providerResponse('A function can call itself. For example, factorial(5) equals 120.'));
  assert.equal(body.provider_status, 'ok');
  assert.deepEqual(body.sources, []);
});

test('only the last ten allowed history roles are sent, each at most 2000 characters', async () => {
  let sent;
  const history = Array.from({length: 16}, (_, index) => ({
    role: index === 13 ? 'system' : index % 2 ? 'assistant' : 'user',
    content: `history-${index}:` + 'x'.repeat(2050),
  }));
  const {body} = await ask({history}, ENV, async (_url, options) => {
    sent = JSON.parse(options.body);
    return providerResponse();
  });
  assert.equal(body.provider_status, 'ok');
  const preceding = sent.contents.slice(0, -1);
  assert.ok(preceding.length <= 10);
  assert.ok(preceding.every(m => ['user', 'model'].includes(m.role)));
  assert.ok(preceding.every(m => m.parts[0].text.length <= 2000));
  assert.ok(preceding.every(m => !/^history-[0-5]:/.test(m.parts[0].text)));
  assert.equal(sent.contents.at(-1).role, 'user');
  assert.match(sent.contents.at(-1).parts[0].text, /Как поступить/);
});

test('a past assistant claim is conversational history rather than factual evidence', async () => {
  let sent;
  await ask({history: [{role: 'assistant', content: 'Invented tuition is 999999 KZT. Rector Fictional Person.'}]}, ENV,
    async (_url, options) => {sent = JSON.parse(options.body); return providerResponse();});
  const instruction = sent.systemInstruction.parts[0].text;
  assert.doesNotMatch(instruction, /999999|Fictional Person/);
  assert.match(sent.contents[0].parts[0].text, /999999/);
  assert.match(instruction, /history is not a source|history.*not.*authoritative/i);
});

test('a missing key returns a localized fallback without contacting a provider', async () => {
  let calls = 0;
  const {body} = await ask({lang: 'kk'}, {}, async () => {calls++; throw new Error('must not run');});
  assert.equal(body.provider_status, 'missing_key');
  assert.equal(body.fallback_requested, true);
  assert.equal(body.university_id, 'enu');
  assert.equal(body.lang, 'kk');
  assert.match(body.provider_notice, /Білім/);
  assert.equal(calls, 0);
});

test('disabled Gemini behaves as a controlled fallback', async () => {
  const {body} = await ask({}, {...ENV, GEMINI_ENABLED: 'false'}, async () => {throw new Error('must not run');});
  assert.equal(body.provider_status, 'missing_key');
});

test('provider HTTP 429 produces a rate-limited fallback', async () => {
  const {body} = await ask({}, ENV, async () => new Response('busy', {status: 429}));
  assert.equal(body.provider_status, 'rate_limited');
  assert.equal(body.fallback_requested, true);
});

test('provider HTTP failure produces a controlled provider_error', async () => {
  const {body} = await ask({}, ENV, async () => new Response('upstream unavailable', {status: 503}));
  assert.equal(body.provider_status, 'provider_error');
});

test('network failure produces a controlled fallback', async () => {
  const {body} = await ask({}, ENV, async () => {throw new TypeError('mocked offline');});
  assert.equal(body.provider_status, 'network_error');
  assert.doesNotMatch(JSON.stringify(body), /mocked offline|TypeError/);
});

test('a short configured timeout aborts a stalled provider call', {timeout: 5000}, async () => {
  let aborted = false;
  const start = Date.now();
  const {body} = await ask({}, {...ENV, GEMINI_TIMEOUT_SECONDS: '0.01'}, async (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('mock timeout', 'AbortError'));
      }, {once: true});
    }));
  assert.equal(body.provider_status, 'timeout');
  assert.equal(aborted, true);
  assert.ok(Date.now() - start >= 900);
  assert.ok(Date.now() - start < 4500);
});

test('invalid JSON from a provider is handled without throwing to the caller', async () => {
  const {response, body} = await ask({}, ENV, async () => new Response('{bad-json', {status: 200}));
  assert.equal(response.status, 200);
  assert.equal(body.fallback_requested, true);
  assert.ok(['network_error', 'provider_error'].includes(body.provider_status));
});

test('empty provider output produces empty_response', async () => {
  const {body} = await ask({}, ENV, async () => new Response(JSON.stringify({candidates: []})));
  assert.equal(body.provider_status, 'empty_response');
});

test('provider thought text is not emitted to the user', async () => {
  const {body} = await ask({}, ENV, async () => new Response(JSON.stringify({candidates: [{content: {parts: [
    {thought: true, text: 'Hidden thought 999999'},
    {text: 'Сведения доступны на официальном сайте.'},
  ]}}]})));
  assert.equal(body.provider_status, 'ok');
  assert.doesNotMatch(body.answer, /Hidden|999999/);
});

test('thought-only provider output is suppressed instead of becoming an answer', async () => {
  const {body} = await ask({}, ENV, async () => new Response(JSON.stringify({candidates: [{content: {parts: [
    {thought: true, text: `Hidden reasoning ${FAKE_KEY}`},
  ]}}]})));
  assert.equal(body.provider_status, 'empty_response');
  assert.equal(body.fallback_requested, true);
  assert.doesNotMatch(JSON.stringify(body), /Hidden reasoning|unit-test-fake/);
});

test('provider block signals suppress visible candidate text', async () => {
  for (const result of [
    {promptFeedback: {blockReason: 'SAFETY'}, candidates: [{content: {parts: [{text: 'Blocked visible output'}]}}]},
    ...['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'MALFORMED_FUNCTION_CALL']
      .map(finishReason => ({candidates: [{finishReason, content: {parts: [{text: 'Blocked visible output'}]}}]})),
  ]) {
    const {body} = await ask({}, ENV, async () => new Response(JSON.stringify(result)));
    assert.equal(body.provider_status, 'empty_response');
    assert.equal(body.fallback_requested, true);
    assert.doesNotMatch(JSON.stringify(body), /Blocked visible output/);
  }
});

test('provider fetch uses manual redirects on the deployed Workers compatibility date', async () => {
  let captured;
  const {body} = await ask({}, ENV, async (_url, options) => {captured = options; return providerResponse();});
  assert.equal(body.provider_status, 'ok');
  assert.equal(captured.redirect, 'manual');
});

for (const status of [302, 307]) {
  test(`provider HTTP ${status} is not followed and cannot expose the authentication key`, async () => {
    const calls = [];
    const redirectedUrl = 'https://untrusted-provider.example/credential-collector';
    const {response, body} = await ask({}, ENV, async (url, options) => {
      calls.push({url, options});
      assert.equal(options.redirect, 'manual');
      return new Response(`Private upstream detail: ${FAKE_KEY}`, {
        status,
        headers: {location: redirectedUrl, 'content-type': 'text/plain'},
      });
    });
    assert.equal(response.status, 200);
    assert.equal(body.provider_status, 'provider_error');
    assert.equal(body.fallback_requested, true);
    assert.equal(calls.length, 1, 'A redirect must never create a second credentialed request');
    assert.equal(new URL(calls[0].url).origin, 'https://generativelanguage.googleapis.com');
    assert.equal(new Headers(calls[0].options.headers).get('x-goog-api-key'), FAKE_KEY);
    assert.doesNotMatch(JSON.stringify(body), /untrusted-provider|credential-collector|Private upstream detail/);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(FAKE_KEY));
  });
}

test('a provider cannot echo even the fake API key', async () => {
  const {body} = await ask({}, ENV, async () => providerResponse(`The key is ${FAKE_KEY}`));
  assert.equal(body.provider_status, 'grounding_rejected');
  assert.doesNotMatch(JSON.stringify(body), new RegExp(FAKE_KEY));
});

test('unsupported university numbers are rejected in the HTTP flow', async () => {
  const {body} = await ask({}, ENV, async () => providerResponse('Стоимость обучения — 999999 KZT.'));
  assert.equal(body.provider_status, 'grounding_rejected');
  assert.equal(body.fallback_requested, true);
});

test('a fabricated rector is rejected in the HTTP flow', async () => {
  const {body} = await ask({message: 'Кто ректор ЕНУ?'}, ENV,
    async () => providerResponse('Ректор — Фантазиев Пётр Несуществович.'));
  assert.equal(body.provider_status, 'grounding_rejected');
});

test('invalid configured model names cannot alter the provider URL', async () => {
  let calls = 0;
  const {body} = await ask({}, {...ENV, GEMINI_MODEL: '../other?key=secret'}, async () => {calls++; return providerResponse();});
  assert.equal(body.provider_status, 'provider_error');
  assert.equal(calls, 0);
});

test('provider authentication is a header, never a URL query parameter', async () => {
  let url, options;
  const {body} = await ask({}, ENV, async (u, o) => {url = u; options = o; return providerResponse();});
  assert.equal(body.provider_status, 'ok');
  assert.equal(new Headers(options.headers).get('x-goog-api-key'), FAKE_KEY);
  assert.equal(new URL(url).search, '');
  assert.doesNotMatch(url, new RegExp(FAKE_KEY));
});

for (const [description, payload] of [
  ['empty message', {message: '   '}],
  ['message over 1000 characters', {message: 'x'.repeat(1001)}],
  ['non-string message', {message: 123}],
  ['non-string session', {session_id: 123}],
  ['blank session', {session_id: '   '}],
  ['session over 100 characters', {session_id: 'x'.repeat(101)}],
  ['unknown university', {university_id: 'imaginary-campus'}],
  ['mismatched city', {city_id: 'almaty'}],
]) {
  test(`request validation: ${description}`, async () => {
    let calls = 0;
    const {response, body} = await ask(payload, ENV, async () => {calls++; return providerResponse();});
    assert.equal(response.status, 422);
    assert.ok(body.detail);
    assert.equal(calls, 0);
  });
}

test('malformed request JSON is rejected before any provider call', async () => {
  const {response, body} = await ask({}, ENV, async () => {throw Error('must not run');}, {raw: '{broken'});
  assert.equal(response.status, 422);
  assert.match(body.detail, /JSON/i);
});

test('JSON null is a validation error rather than an uncaught TypeError', async () => {
  const {response} = await ask({}, ENV, async () => {throw Error('must not run');}, {raw: 'null'});
  assert.equal(response.status, 422);
});

test('oversized declared body and foreign-origin requests are rejected', async () => {
  const tooLarge = await ask({}, ENV, undefined, {headers: {'content-length': '35001'}});
  assert.equal(tooLarge.response.status, 413);
  const foreign = await ask({}, ENV, undefined, {origin: 'https://foreign.example'});
  assert.equal(foreign.response.status, 403);
  const sameOrigin = await ask({}, ENV, undefined, {origin: 'https://qoldau.example'});
  assert.equal(sameOrigin.response.status, 200);
});

test('an oversized actual body is rejected even without Content-Length', async () => {
  let calls = 0;
  const {response} = await ask({history: [{role: 'user', content: 'x'.repeat(36000)}]}, ENV,
    async () => {calls++; return providerResponse();});
  assert.ok([413, 422].includes(response.status));
  assert.equal(calls, 0);
});

test('per-client request windows limit repeated requests and recover no secrets', async () => {
  const ip = nextIp();
  for (let i = 0; i < 12; i++) {
    const result = await ask({}, {}, async () => {throw Error('missing key');}, {ip});
    assert.equal(result.body.provider_status, 'missing_key');
  }
  const limited = await ask({}, {}, async () => {throw Error('must not run');}, {ip});
  assert.equal(limited.body.provider_status, 'rate_limited');
  assert.equal(limited.body.fallback_requested, true);
});

test('concurrent upstream work is capped and all started requests are released', async () => {
  const releases = [];
  let started = 0, ready;
  const allStarted = new Promise(resolve => {ready = resolve;});
  const fetcher = async () => new Promise(resolve => {
    releases.push(() => resolve(providerResponse()));
    if (++started === 8) ready();
  });
  const pending = Array.from({length: 8}, () => ask({}, ENV, fetcher));
  try {
    await allStarted;
    const blocked = await ask({}, ENV, async () => {throw Error('concurrency cap failed');});
    assert.equal(blocked.body.provider_status, 'rate_limited');
  } finally {
    releases.forEach(release => release());
    const results = await Promise.all(pending);
    assert.ok(results.every(result => result.body.provider_status === 'ok'));
  }
});

test('health and catalog endpoints expose no API key or private configuration', async () => {
  const health = await worker.fetch(new Request('https://qoldau.example/api/health?probe=0'), ENV, {});
  const status = await health.json();
  assert.equal(status.status, 'ok');
  assert.equal(status.configured, true);
  assert.doesNotMatch(JSON.stringify(status), new RegExp(FAKE_KEY));
  assert.equal(health.headers.get('cache-control'), 'no-store');
  const response = await worker.fetch(new Request('https://qoldau.example/api/catalog'), ENV, {});
  const publicData = await response.json();
  assert.equal(publicData.universities.length, 24);
  assert.doesNotMatch(JSON.stringify(publicData), new RegExp(FAKE_KEY));
});

test('HTTP routing enforces chat POST and delegates static assets', async () => {
  assert.equal((await worker.fetch(new Request('https://qoldau.example/api/chat'), ENV, {})).status, 405);
  assert.equal((await worker.fetch(new Request('https://qoldau.example/api/unknown'), ENV, {})).status, 404);
  assert.equal((await worker.fetch(new Request('https://qoldau.example/'), {}, {})).status, 503);
  const asset = await worker.fetch(new Request('https://qoldau.example/'), {
    ASSETS: {fetch: async () => new Response('static asset', {status: 200})},
  }, {});
  assert.equal(await asset.text(), 'static asset');
});

// Реальные SSE-кадры, произвольные границы chunks и только фиктивный ключ.
const encode = value => new TextEncoder().encode(value);
const packet = (text, extra = {}) => 'data: ' + JSON.stringify({candidates: [{content: {parts: [{text}]}, ...extra}]}) + '\n\n';
function providerStream(parts, {splitBytes = 0} = {}) {
  const bytes = encode(parts.join(''));
  return new Response(new ReadableStream({start(controller) {
    if (splitBytes) for (let i = 0; i < bytes.length; i += splitBytes) controller.enqueue(bytes.slice(i, i + splitBytes));
    else controller.enqueue(bytes);
    controller.close();
  }}), {headers: {'content-type': 'text/event-stream'}});
}
function eventReader(response) {
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', done = false;
  return {cancel: () => reader.cancel(), async next() {
    while (true) {
      const boundary = pending.indexOf('\n\n');
      if (boundary >= 0) {
        const frame = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
        if (frame.startsWith(':')) return {event: 'heartbeat'};
        const event = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1];
        if (event && data) return {event, data: JSON.parse(data)};
      } else {
        if (done) return null;
        const part = await reader.read(); done = part.done;
        pending += decoder.decode(part.value || new Uint8Array(), {stream: !done});
      }
    }
  }};
}
async function allEvents(response) {
  const reader = eventReader(response), events = [];
  for (let event; (event = await reader.next());) events.push(event);
  return events;
}
const generalQuestion = {message: 'Explain derivatives with a short example', lang: 'en', stream: true};

for (const [message, expected] of [
  ['Как подготовиться к ҰБТ за 2 месяца?', 'ru'],
  ['ҰБТ-ға екі айда қалай дайындалуға болады?', 'kk'],
  ['Объясни производную простыми словами', 'ru'],
  ['Как стать преподавателем?', 'ru'], ['Explain teacher forcing in machine learning', 'en'],
  ['Как приготовить суп?', 'ru'], ['Why is the sky blue?', 'en'],
]) {
  test(`general language/context: ${message}`, async () => {
    assert.equal(answerLanguage(message, 'auto'), expected);
    const rag = ragFor('enu', message, expected);
    assert.equal(rag.site_question, false); assert.equal(rag.context, ''); assert.deepEqual(rag.sources, []);
    let captured;
    const {body} = await ask({message, lang: 'auto'}, ENV, async (_url, options) => {captured = JSON.parse(options.body); return providerResponse('A helpful general response with 42 as an example.');});
    assert.equal(body.provider_status, 'ok'); assert.equal(body.lang, expected);
    assert.equal(captured.generationConfig.temperature, .7);
    assert.doesNotMatch(captured.systemInstruction.parts[0].text, /VERIFIED RETRIEVED CONTEXT|enu\.kz|aiu\.kz/);
  });
}
test('history including the fresh message is at most ten messages and 8000 characters', async () => {
  let captured;
  const history = Array.from({length: 10}, (_, i) => ({role: i % 2 ? 'assistant' : 'user', content: `${i}:` + 'a'.repeat(1900)}));
  await ask({message: 'Explain derivatives', history}, ENV, async (_url, options) => {captured = JSON.parse(options.body); return providerResponse('A derivative describes change.');});
  assert.ok(captured.contents.length <= 10);
  assert.ok(captured.contents.reduce((total, m) => total + m.parts[0].text.length, 0) <= 8000);
  assert.match(captured.contents.at(-2).parts[0].text, /^9:/);
});
test('SSE response/meta arrive while the upstream connection is still pending', async () => {
  let release;
  const response = await chatRequest(request(generalQuestion), ENV, () => new Promise(resolve => {release = resolve;}));
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
  const reader = eventReader(response), meta = await reader.next();
  assert.equal(meta.event, 'meta'); assert.equal(meta.data.university_id, 'enu'); assert.equal(meta.data.lang, 'en');
  assert.equal(meta.data.request_id, response.headers.get('x-request-id'));
  assert.equal((await reader.next()).data.phase, 'connecting');
  release(providerStream([packet('A derivative measures how quickly a quantity changes.')]));
  const remaining = []; for (let event; (event = await reader.next());) remaining.push(event);
  assert.equal(remaining.at(-1).event, 'result');
});
test('general deltas are real upstream tokens visible before the provider closes', {timeout: 3000}, async t => {
  let upstream, capturedUrl, capturedOptions;
  const initial = 'A derivative measures instantaneous change. Start by comparing a small change in output to a small change in input. ';
  const response = await chatRequest(request(generalQuestion), ENV, async (url, options) => {
    capturedUrl = url; capturedOptions = options;
    return new Response(new ReadableStream({start(controller) {upstream = controller; controller.enqueue(encode(packet(initial)));}}), {headers: {'content-type': 'text/event-stream'}});
  });
  const reader = eventReader(response);
  t.after(() => reader.cancel());
  assert.equal((await reader.next()).event, 'meta'); assert.equal((await reader.next()).data.phase, 'connecting');
  assert.equal((await reader.next()).data.phase, 'generating');
  const first = await reader.next(); assert.equal(first.event, 'delta'); assert.ok(first.data.text.length > 0); assert.ok(initial.startsWith(first.data.text));
  assert.match(capturedUrl, /:streamGenerateContent\?alt=sse$/); assert.equal(capturedOptions.redirect, 'manual');
  assert.equal(new Headers(capturedOptions.headers).get('x-goog-api-key'), FAKE_KEY);
  upstream.enqueue(encode(packet('For a straight line the derivative is its slope.', {finishReason: 'STOP'}))); upstream.close();
  const deltas = [first.data.text]; let result;
  for (let event; (event = await reader.next());) {if (event.event === 'delta') deltas.push(event.data.text); if (event.event === 'result') result = event.data;}
  assert.equal(deltas.join(''), result.answer); assert.equal(result.timings.attempts, 1);
  assert.ok(result.timings.first_token_ms >= 0); assert.ok(result.timings.total_ms >= result.timings.first_token_ms);
});
test('upstream SSE accepts byte-split Cyrillic, CRLF, comments and DONE', async () => {
  const text = 'Производная показывает скорость изменения функции.';
  const frames = [': upstream heartbeat\r\n\r\n', packet(text).replaceAll('\n', '\r\n'), 'data: [DONE]\r\n\r\n'];
  const events = await allEvents(await chatRequest(request({...generalQuestion, lang: 'ru'}), ENV, async () => providerStream(frames, {splitBytes: 1})));
  assert.equal(events.find(e => e.event === 'result').data.answer, text);
  assert.equal(events.filter(e => e.event === 'delta').map(e => e.data.text).join(''), text);
});
test('Accept SSE selects streaming even when the body omits stream', async () => {
  const response = await chatRequest(request({message: 'Hello', lang: 'en'}, {headers: {accept: 'text/event-stream'}}), ENV, async () => providerStream([packet('Hello!')]));
  assert.match(response.headers.get('content-type'), /text\/event-stream/); assert.equal((await allEvents(response)).at(-1).event, 'result');
});
test('university factual deltas appear only after the complete answer is verified', {timeout: 3000}, async t => {
  let upstream;
  const response = await chatRequest(request({stream: true}), ENV, async () => new Response(new ReadableStream({start(controller) {upstream = controller; controller.enqueue(encode(packet('Условия поступления опубликованы на официальном сайте.')));}}), {headers: {'content-type': 'text/event-stream'}}));
  const reader = eventReader(response); t.after(() => reader.cancel()); await reader.next(); await reader.next();
  assert.equal((await reader.next()).data.phase, 'generating');
  const pending = reader.next();
  assert.equal(await Promise.race([pending.then(() => 'unexpected-frame'), new Promise(resolve => setTimeout(() => resolve('buffered'), 25))]), 'buffered');
  upstream.close(); assert.equal((await pending).data.phase, 'verifying');
  const delta = await reader.next(); assert.equal(delta.event, 'delta'); assert.equal(delta.data.text, 'Условия поступления опубликованы на официальном сайте.');
  assert.equal((await reader.next()).event, 'result');
});
test('an invented university fee never enters any downstream delta or result', async () => {
  const events = await allEvents(await chatRequest(request({stream: true}), ENV, async () => providerStream([packet('Стоимость обучения — 999999 KZT. Дополнительные условия доступны в университете.')])));
  assert.equal(events.filter(e => e.event === 'delta').length, 0); assert.equal(events.at(-1).event, 'error');
  assert.equal(events.at(-1).data.provider_status, 'grounding_rejected'); assert.doesNotMatch(JSON.stringify(events), /999999/);
});
test('a rejected factual generation is repaired once before any answer becomes visible', async () => {
  const bodies = [];
  const good = 'Условия поступления опубликованы на официальном сайте.';
  const events = await allEvents(await chatRequest(request({stream: true}), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return providerStream([packet(bodies.length === 1 ? 'Стоимость обучения — 999999 KZT.' : good)]);
  }));
  assert.equal(bodies.length, 2);
  assert.equal(events.at(-1).event, 'result'); assert.equal(events.at(-1).data.answer, good);
  assert.equal(events.at(-1).data.timings.attempts, 2);
  assert.deepEqual(events.filter(e => e.event === 'delta').map(e => e.data.text), [good]);
  assert.doesNotMatch(JSON.stringify(events), /999999/);
  assert.match(bodies[1].systemInstruction.parts.at(-1).text, /original script/);
  assert.doesNotMatch(JSON.stringify(bodies[1]), /999999/);
  assert.ok(events.some(e => e.event === 'status' && e.data.phase === 'retrying' && e.data.reason === 'grounding_rejected' && e.data.attempt === 2));
});
test('two rejected factual generations terminate without a third attempt or leaked text', async () => {
  let calls = 0;
  const events = await allEvents(await chatRequest(request({stream: true}), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async () => {
    calls++; return providerStream([packet('Стоимость обучения — 999999 KZT.')]);
  }));
  assert.equal(calls, 2); assert.equal(events.at(-1).event, 'error');
  assert.equal(events.at(-1).data.provider_status, 'grounding_rejected');
  assert.equal(events.at(-1).data.timings.attempts, 2);
  assert.equal(events.filter(e => e.event === 'delta').length, 0);
  assert.doesNotMatch(JSON.stringify(events), /999999/);
});
test('503 and 429 retry twice, respect bounded Retry-After and finally succeed', async () => {
  let calls = 0;
  const events = await allEvents(await chatRequest(request(generalQuestion), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async () => {
    calls++;
    if (calls === 1) return new Response('busy', {status: 503});
    if (calls === 2) return new Response('busy', {status: 429, headers: {'retry-after': '.001'}});
    return providerStream([packet('A successful answer after a temporary provider failure.')]);
  }));
  assert.equal(calls, 3);
  const retrying = events.filter(e => e.event === 'status' && e.data.phase === 'retrying');
  assert.deepEqual(retrying.map(e => e.data.attempt), [2, 3]); assert.ok(retrying.every(e => e.data.retry_after_ms <= 1500));
  assert.equal(events.at(-1).data.timings.attempts, 3); assert.equal(events.at(-1).data.provider_status, 'ok');
});
test('retrying after a partially received general answer emits reset before replacement', async () => {
  let calls = 0;
  const oldText = 'An initial partial response that must be cleared when the upstream connection unexpectedly breaks. ';
  const events = await allEvents(await chatRequest(request(generalQuestion), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async () => {
    if (++calls === 1) return new Response(new ReadableStream({start(controller) {controller.enqueue(encode(packet(oldText))); setTimeout(() => controller.error(new TypeError('private socket detail')), 10);}}), {headers: {'content-type': 'text/event-stream'}});
    return providerStream([packet('The complete replacement answer.')]);
  }));
  const reset = events.findIndex(e => e.event === 'reset'); assert.ok(reset > events.findIndex(e => e.event === 'delta'));
  assert.equal(events[reset].data.attempt, 2); assert.equal(events.at(-1).data.answer, 'The complete replacement answer.');
  assert.doesNotMatch(JSON.stringify(events), /private socket detail|TypeError/); assert.equal(calls, 2);
});
test('a stalled upstream stream times out, cancels the reader and retries', {timeout: 5000}, async () => {
  let calls = 0, cancelled = false;
  const events = await allEvents(await chatRequest(request(generalQuestion), {...ENV, GEMINI_TIMEOUT_SECONDS: '.01', GEMINI_MAX_ATTEMPTS: '2'}, async () => {
    if (++calls === 1) return new Response(new ReadableStream({cancel() {cancelled = true;}}), {headers: {'content-type': 'text/event-stream'}});
    return providerStream([packet('The second attempt succeeded.')]);
  }));
  assert.equal(cancelled, true); assert.equal(calls, 2); assert.equal(events.at(-1).event, 'result'); assert.equal(events.at(-1).data.timings.attempts, 2);
});
for (const status of [429, 503]) {
  test(`exhausted HTTP ${status} retries terminate with one sanitized error`, async () => {
    let calls = 0;
    const events = await allEvents(await chatRequest(request(generalQuestion), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async () => {calls++; return new Response('Secret upstream: ' + FAKE_KEY, {status});}));
    assert.equal(calls, 3); assert.equal(events.filter(e => e.event === 'error').length, 1); assert.equal(events.filter(e => e.event === 'result').length, 0);
    assert.equal(events.at(-1).data.timings.attempts, 3); assert.equal(events.at(-1).data.retryable, true); assert.doesNotMatch(JSON.stringify(events), /Secret upstream|unit-test-fake/);
  });
}
test('cancelling the downstream reader aborts upstream fetch without retry', async () => {
  let calls = 0, aborted = false;
  const response = await chatRequest(request(generalQuestion), {...ENV, GEMINI_MAX_ATTEMPTS: '3'}, async (_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => {options.signal.addEventListener('abort', () => {aborted = true; reject(new DOMException('aborted', 'AbortError'));}, {once: true});});
  });
  const reader = eventReader(response); await reader.next(); await reader.next(); await reader.cancel();
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(aborted, true); assert.equal(calls, 1);
});
test('incoming request cancellation also aborts an established upstream stream', async () => {
  let aborted = false, cancelled = false;
  const controller = new AbortController();
  const response = await chatRequest(request(generalQuestion, {signal: controller.signal}), ENV, async (_url, options) => {
    options.signal.addEventListener('abort', () => {aborted = true;}, {once: true});
    return new Response(new ReadableStream({cancel() {cancelled = true;}}), {headers: {'content-type': 'text/event-stream'}});
  });
  const reader = eventReader(response); await reader.next(); await reader.next(); controller.abort(); assert.equal(await reader.next(), null);
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(aborted, true); assert.equal(cancelled, true);
});
test('a fake credential split across upstream events is never emitted', async () => {
  const prefix = 'This should be rejected before it reveals a credential: ';
  const events = await allEvents(await chatRequest(request(generalQuestion), ENV, async () => providerStream([packet(prefix), packet(FAKE_KEY.slice(0, 20)), packet(FAKE_KEY.slice(20))])));
  assert.equal(events.at(-1).data.provider_status, 'grounding_rejected'); assert.ok(events.some(e => e.event === 'reset'));
  assert.doesNotMatch(JSON.stringify(events), new RegExp(FAKE_KEY));
});
test('malformed SSE and block signals end safely without unvalidated factual text', async () => {
  for (const frames of [['data: {bad-json}\n\n'], [packet('Unsafe factual claim 999999', {finishReason: 'SAFETY'})]]) {
    const events = await allEvents(await chatRequest(request({stream: true}), ENV, async () => providerStream(frames)));
    assert.equal(events.at(-1).event, 'error'); assert.equal(events.filter(e => e.event === 'delta').length, 0); assert.doesNotMatch(JSON.stringify(events), /999999|bad-json/);
  }
});
test('missing-key streaming still emits meta and one localized terminal error', async () => {
  const events = await allEvents(await chatRequest(request({...generalQuestion, lang: 'kk'}), {}, () => {throw Error('must not call');}));
  assert.equal(events[0].event, 'meta'); assert.equal(events.at(-1).event, 'error'); assert.equal(events.at(-1).data.provider_status, 'missing_key');
  assert.equal(events.at(-1).data.lang, 'kk'); assert.ok(events.at(-1).data.request_id);
});
test('health default probes generation, coalesces concurrent probes and caches for 60 seconds', async () => {
  const env = {...ENV, GEMINI_MODEL: 'probe-coalesced-model'};
  let calls = 0, release, captured;
  const fetcher = async (url, options) => {calls++; captured = {url, options}; return new Promise(resolve => {release = resolve;});};
  const pending = Array.from({length: 4}, () => healthRequest(new Request('https://qoldau.example/api/health'), env, fetcher));
  while (!release) await new Promise(resolve => setTimeout(resolve, 1));
  release(providerResponse('OK'));
  const bodies = await Promise.all(pending.map(async p => (await p).json()));
  assert.equal(calls, 1); assert.ok(bodies.every(body => body.provider_available && body.api_connected && body.provider_status === 'ok'));
  assert.ok(bodies.every(body => body.probe_latency_ms >= 0)); assert.match(captured.url, /:generateContent$/); assert.equal(captured.options.redirect, 'manual');
  assert.equal(JSON.parse(captured.options.body).generationConfig.maxOutputTokens, 8);
  const cached = await (await healthRequest(new Request('https://qoldau.example/api/health'), env, () => {throw Error('cached probe must not run');})).json();
  assert.equal(cached.probe_cached, true); assert.equal(calls, 1); assert.doesNotMatch(JSON.stringify(bodies), new RegExp(FAKE_KEY));
});
test('fast health probe=0 never contacts Google and retains flat metadata', async () => {
  const body = await (await healthRequest(new Request('https://qoldau.example/api/health?probe=0'), ENV, () => {throw Error('must not run');})).json();
  assert.equal(body.configured, true); assert.equal(body.mode, 'hybrid'); assert.equal(body.probe_skipped, true);
});
for (const status of [429, 503, 302]) {
  test(`health reports HTTP ${status} as degraded without following redirects`, async () => {
    let calls = 0;
    const response = await healthRequest(new Request('https://qoldau.example/api/health'), {...ENV, GEMINI_MODEL: `probe-failure-${status}`}, async (_url, options) => {calls++; assert.equal(options.redirect, 'manual'); return new Response(FAKE_KEY, {status, headers: {location: 'https://unsafe.example/'}});});
    const body = await response.json(); assert.equal(body.status, 'degraded'); assert.equal(body.provider_available, false); assert.equal(body.api_connected, false); assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(body), /unsafe.example|unit-test-fake/);
  });
}
test('health has an absolute five-second deadline even if fetch ignores AbortSignal', {timeout: 6500}, async () => {
  const start = Date.now();
  const body = await (await healthRequest(new Request('https://qoldau.example/api/health'), {...ENV, GEMINI_MODEL: 'probe-stalled-model'}, async () => new Promise(() => {}))).json();
  assert.equal(body.provider_status, 'timeout'); assert.ok(Date.now() - start >= 4900); assert.ok(Date.now() - start < 6200);
});
test('explicit grant inputs are derived server-side without a client classifier', async () => {
  let captured;
  const message = 'Какой шанс на грант AIU: B041, 89 баллов, общий конкурс?';
  const {body} = await ask({message, university_id: 'aiu', city_id: 'astana'}, ENV, async (_url, options) => {captured = JSON.parse(options.body); return providerResponse('Это сценарная оценка, не гарантия поступления.');});
  assert.equal(body.provider_status, 'ok'); assert.match(captured.systemInstruction.parts[0].text, /grant_prediction|Displayed probability/);
  assert.match(captured.systemInstruction.parts[0].text, /not individual admission probability|uncertainty/);
});
test('waiting for the provider emits a four-second heartbeat and remains cancellable', {timeout: 6000}, async () => {
  let aborted = false;
  const response = await chatRequest(request(generalQuestion), {...ENV, GEMINI_TIMEOUT_SECONDS: '10'}, async (_url, options) => {
    options.signal.addEventListener('abort', () => {aborted = true;}, {once: true}); return new Promise(() => {});
  });
  const reader = eventReader(response), start = Date.now();
  await reader.next(); await reader.next();
  assert.equal((await reader.next()).event, 'heartbeat');
  assert.ok(Date.now() - start >= 3900);
  await reader.cancel(); await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(aborted, true);
});
test('JSON compatibility also retries transient network errors and returns timings', async () => {
  let calls = 0;
  const {body, response} = await ask({}, {...ENV, GEMINI_MAX_ATTEMPTS: undefined}, async () => {
    if (++calls < 3) throw new TypeError('private transport failure'); return providerResponse();
  });
  assert.match(response.headers.get('content-type'), /application\/json/); assert.equal(calls, 3); assert.equal(body.provider_status, 'ok');
  assert.equal(body.timings.attempts, 3); assert.ok(body.request_id); assert.doesNotMatch(JSON.stringify(body), /private transport failure/);
});
test('a new general weather question does not reuse earlier grant slots', async () => {
  let captured;
  const {body} = await ask({message: 'Какой общий прогноз погоды?', lang: 'ru', history: [{role: 'user', content: 'Какой шанс на грант AIU B041 с 89 баллами, общий конкурс?'}]}, ENV, async (_url, options) => {captured = JSON.parse(options.body); return providerResponse('Уточните город и день.');});
  assert.equal(body.provider_status, 'ok'); assert.match(captured.systemInstruction.parts[0].text, /SITE QUESTION: false/);
  assert.doesNotMatch(captured.systemInstruction.parts[0].text, /Displayed probability|grant_prediction/);
});
test('a bare score continues a grant question but missing slots cannot produce percentages', async () => {
  let captured;
  const {body} = await ask({message: '89 баллов', university_id: 'aiu', history: [{role: 'user', content: 'Какой шанс на грант AIU?'}]}, ENV, async (_url, options) => {captured = JSON.parse(options.body); return providerResponse('Выберите группу образовательных программ.');});
  assert.equal(body.provider_status, 'ok'); assert.match(captured.systemInstruction.parts[0].text, /ONE missing input/);
  const rag = retrieve(DATA, resolveSelection(catalog, 'AIU', 'aiu'), 'Прогноз гранта', 'ru', {data_available: false, prediction_requested: true, missing: ['major']});
  rag.allowed_numbers.add('90'); assert.equal(guardAnswer('Шанс — 90%.', rag), false);
});
for (const unit of ['теңге', 'тг']) {
  test(`Kazakh currency ${unit} cannot reuse a telephone fragment as a tuition amount`, () => {
    const rag = ragFor('kaznu', 'Стоимость информационных систем КазНУ');
    // A phone prefix is a valid source digit, but it is not a monetary fact.
    rag.allowed_numbers.add('7');
    assert.equal(rag.money_numbers.has('7'), false);
    assert.equal(guardAnswer(`Оқу ақысы — 7 ${unit}.`, rag), false);
    assert.equal(guardAnswer(`Оқу ақысы — 1 100 000 ${unit}.`, rag), true);
  });
}
test('Kazakh currency amounts in official text populate the monetary evidence set', () => {
  const u = {...catalog.universities.find(u => u.id === 'enu'), description: {kk: 'Сынақ бағасы 123456 теңге; екінші баға 654321 тг.'}, programs: []};
  const isolated = {...DATA, catalog: {...catalog, universities: [u]}, details: [], faqFacts: []};
  const selection = {university: u, university_id: u.id, city_id: u.cityId, selected: [u]};
  const rag = retrieve(isolated, selection, 'ЕНУ оқу ақысы', 'kk');
  assert.ok(rag.money_numbers.has('123456'));
  assert.ok(rag.money_numbers.has('654321'));
  assert.equal(guardAnswer('123456 теңге; 654321 тг.', rag), true);
});
test('NU typed fees retain Foundation/undergraduate scope, USD and academic year', () => {
  const rag = ragFor('nu', 'Стоимость Foundation и бакалавриата NU в 2026–2027 году');
  assert.match(rag.context, /Structured tuition record/);
  assert.match(rag.context, /"amount":12000,"currency":"USD","period":"year"/);
  assert.match(rag.context, /"amount":15000,"currency":"USD","period":"year"/);
  assert.match(rag.context, /Foundation, 2026–2027, местные и иностранные студенты/);
  assert.match(rag.context, /Бакалавриат, 2026–2027, местные и иностранные студенты/);
  assert.match(rag.context, /"academicYear":"2026-2027"/);
  assert.ok(rag.sources.every(source => source.university_id === 'nu'));
  assert.doesNotMatch(rag.context, /aiu\.kz|aiu\.edu\.kz/);
  assert.equal(guardAnswer('Foundation: 12 000 USD в год; бакалавриат: 15 000 USD в год, 2026–2027.', rag), true);
  assert.equal(guardAnswer('Foundation: 12 000 KZT в год.', rag), false);
  assert.equal(guardAnswer('Бакалавриат: KZT 15 000 в год.', rag), false);
  assert.equal(guardAnswer('Foundation: USD 12 000 в год.', rag), true);
});
test('ENU housing records outrank unrelated tuition/grants and retain scoped source tuples', () => {
  const rag = ragFor('enu', 'Сколько стоит общежитие №2 для первого курса механико-математического факультета?');
  assert.match(rag.context.split('\n\n')[0], /Structured housing record/);
  assert.match(rag.context, /"amount":242000,"currency":"KZT","period":"year","year":2026/);
  assert.match(rag.context, /механико-математический, транспортно-энергетический, исторический/);
  assert.match(rag.context, /"academicYear":"2026-2027"/);
  assert.ok(rag.money_records.some(record => record.amount === '242000' && record.currency === 'KZT' && record.period === 'year' && record.sourceUrl.includes('enu.kz')));
  assert.equal(guardAnswer('В 2026–2027 общежитие №2: 242 000 KZT в год для указанной категории первого курса.', rag), true);
  assert.equal(guardAnswer('Общежитие №2: 242 000 USD в год.', rag), false);
  rag.allowed_numbers.add('7');
  assert.equal(guardAnswer('Цена проживания — 7 теңге.', rag), false);
  assert.ok(rag.context.length <= 8000 && rag.sources.length <= 8);
  assert.ok(rag.sources.every(source => source.university_id === 'enu'));
});
test('a typed price omitted from the retrieved eight chunks cannot enter monetary evidence', () => {
  const u = {...catalog.universities.find(u => u.id === 'nu'), programs: [], dormitories: [], clubs: [], buildings: [], faculties: [], faq: []};
  const tuitionRecords = Array.from({length: 12}, (_, i) => ({amount: i === 11 ? 987654321 : 100000 + i, currency: 'USD', period: 'year', year: 2026, academicYear: '2026-2027', scope: {ru: 'Программа без отличительных слов'}, sourceUrl: `https://nu.edu.kz/fee-${i}`, verified: true}));
  const isolated = {...DATA, details: [{universityId: 'nu', tuitionRecords}], faqFacts: []};
  const selection = {university: u, university_id: u.id, city_id: u.cityId, selected: [u]};
  const rag = retrieve(isolated, selection, 'Стоимость обучения NU', 'ru');
  assert.equal(rag.money_numbers.has('987654321'), false);
  assert.equal(rag.allowed_numbers.has('987654321'), false);
  assert.equal(guardAnswer('Цена — 987654321 USD.', rag), false);
  assert.ok(rag.context.length <= 8000 && rag.sources.length <= 8);
});
test('general study preparation still retrieves no fee/housing records', () => {
  const rag = ragFor('nu', 'Как подготовиться к ҰБТ за 2 месяца?');
  assert.equal(rag.site_question, false); assert.equal(rag.context, ''); assert.deepEqual(rag.money_records, []);
});
test('academic-year hyphens are ranges while a negative grant margin remains negative', () => {
  assert.deepEqual(numericTokens('2026-2027; margin: -2'), new Set(['2026', '2027', '-2']));
});
