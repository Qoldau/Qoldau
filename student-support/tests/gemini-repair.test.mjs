// Provider-level checks use local responses and a fake key; no external calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generate} from '../hosting/gemini.mjs';

const KEY = 'repair-test-fake-secret';
const ENV = {GEMINI_API_KEY: KEY, GEMINI_MODEL: 'gemini-test', GEMINI_MAX_ATTEMPTS: '3', GEMINI_RETRY_BASE_MS: '0', GEMINI_LOGGING: 'false'};
const payload = () => ({systemInstruction: {parts: [{text: 'VERIFIED facts: tuition 100 KZT.'}]}, contents: [{role: 'user', parts: [{text: 'What is the tuition?'}]}], generationConfig: {temperature: .7, maxOutputTokens: 1400}});
const packet = text => ({candidates: [{content: {parts: [{text}]}}]});
const response = text => new Response(JSON.stringify(packet(text)), {headers: {'content-type': 'application/json'}});
const stream = text => new Response('data: ' + JSON.stringify(packet(text)) + '\n\n', {headers: {'content-type': 'text/event-stream'}});
const BAD = 'Invented tuition is 999999 KZT. This candidate is not grounded in the selected university facts.';
const GOOD = 'Tuition is 100 KZT.';

for (const streamed of [false, true]) {
  test(`one grounding repair replaces a bad answer, without resending its text (${streamed ? 'SSE' : 'JSON'})`, async () => {
    const bodies = [], statuses = [], resets = [];
    const original = payload();
    const originalJson = JSON.stringify(original);
    const result = await generate({env: ENV, payload: original, streamed,
      fetcher: async (_url, options) => {bodies.push(JSON.parse(options.body)); return (streamed ? stream : response)(bodies.length === 1 ? BAD : GOOD);},
      guard: text => text === GOOD, onStatus: s => statuses.push(s), onReset: r => resets.push(r)});
    assert.equal(result.status, 'ok'); assert.equal(result.text, GOOD);
    assert.equal(result.timings.attempts, 2); assert.equal(bodies.length, 2);
    assert.equal(JSON.stringify(original), originalJson);
    assert.deepEqual(bodies[1].contents, original.contents);
    assert.deepEqual(bodies[1].generationConfig, original.generationConfig);
    assert.equal(bodies[1].systemInstruction.parts.length, 2);
    assert.match(bodies[1].systemInstruction.parts[1].text, /only the retrieved facts/);
    assert.match(bodies[1].systemInstruction.parts[1].text, /original script/);
    assert.match(bodies[1].systemInstruction.parts[1].text, /unknown historical roles/);
    assert.doesNotMatch(JSON.stringify(bodies[1]), /999999|This candidate/);
    assert.deepEqual(statuses.find(s => s.phase === 'retrying'), {phase: 'retrying', attempt: 2, retry_after_ms: 0, reason: 'grounding_rejected'});
    assert.equal(resets[0].reason, 'grounding_rejected'); assert.equal(resets[0].attempt, 2);
  });
}

test('a second rejected answer stops after exactly two generations', async () => {
  let calls = 0;
  const result = await generate({env: ENV, payload: payload(), fetcher: async () => {calls++; return response(BAD);}, guard: () => false});
  assert.equal(calls, 2); assert.equal(result.timings.attempts, 2);
  assert.equal(result.status, 'grounding_rejected'); assert.equal(result.retryable, false);
  assert.equal(result.text, undefined);
});

for (const failures of [['network', 'bad', 'good'], ['bad', 'network', 'good'], ['network', 'network', 'bad'], ['bad', 'network', 'network']]) {
  test(`network and repair share the three-attempt budget: ${failures.join('/')}`, async () => {
    const bodies = [], statuses = [];
    const result = await generate({env: ENV, payload: payload(), onStatus: s => statuses.push(s), guard: text => text === GOOD,
      fetcher: async (_url, options) => {
        bodies.push(JSON.parse(options.body));
        const step = failures[bodies.length - 1];
        assert.ok(step, 'A fourth attempt must never occur');
        if (step === 'network') throw new TypeError('private transport detail');
        return response(step === 'good' ? GOOD : BAD);
      }});
    assert.equal(bodies.length, 3); assert.equal(result.timings.attempts, 3);
    assert.equal(result.status, failures.at(-1) === 'good' ? 'ok' : failures.at(-1) === 'bad' ? 'grounding_rejected' : 'network_error');
    assert.ok(statuses.filter(s => s.reason === 'grounding_rejected').length <= 1);
    if (failures[0] === 'bad') {
      assert.equal(bodies[1].systemInstruction.parts.length, 2);
      assert.deepEqual(bodies[2].systemInstruction, bodies[1].systemInstruction);
    }
  });
}

test('a configured one-attempt budget does not allow an extra repair', async () => {
  let calls = 0;
  const result = await generate({env: {...ENV, GEMINI_MAX_ATTEMPTS: '1'}, payload: payload(), fetcher: async () => {calls++; return response(BAD);}, guard: () => false});
  assert.equal(calls, 1); assert.equal(result.status, 'grounding_rejected');
});

test('a grounded general answer still uses only one generation', async () => {
  let calls = 0;
  const result = await generate({env: ENV, payload: payload(), fetcher: async () => {calls++; return response('The derivative measures change.');}, guard: () => true});
  assert.equal(calls, 1); assert.equal(result.timings.attempts, 1); assert.equal(result.status, 'ok');
});

for (const [name,fetcher] of [
  ['credential echo', async () => response('Never reveal this: ' + KEY)],
  ['overlong text', async () => response('x'.repeat(12001))],
  ['provider safety block', async () => new Response(JSON.stringify({promptFeedback: {blockReason: 'SAFETY'}}), {headers: {'content-type': 'application/json'}})],
  ['authorization failure', async () => new Response('Unauthorized', {status: 401})],
  ['redirect', async () => new Response(null, {status: 302, headers: {location: 'https://elsewhere.invalid/'}})],
]) {
  test(`${name} never triggers factual repair`, async () => {
    let calls = 0, guards = 0;
    const statuses = [];
    const result = await generate({env: ENV, payload: payload(), fetcher: async (...args) => {calls++; return fetcher(...args);}, guard: () => {guards++; return false;}, onStatus: s => statuses.push(s)});
    assert.equal(calls, 1); assert.equal(guards, 0); assert.notEqual(result.status, 'ok');
    assert.equal(statuses.filter(s => s.reason === 'grounding_rejected').length, 0);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(KEY));
  });
}

test('cancelling on repair status prevents the replacement request', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await generate({env: ENV, payload: payload(), signal: controller.signal,
    fetcher: async () => {calls++; return response(BAD);}, guard: () => false,
    onStatus: s => {if (s.reason === 'grounding_rejected') controller.abort();}});
  assert.equal(calls, 1); assert.equal(result.status, 'cancelled');
});

test('cancelling an established repair request aborts upstream without a third call', async () => {
  const controller = new AbortController(); let calls = 0, aborted = false;
  const result = await generate({env: ENV, payload: payload(), signal: controller.signal, guard: () => false,
    fetcher: async (_url, options) => {
      if (++calls === 1) return response(BAD);
      options.signal.addEventListener('abort', () => {aborted = true;}, {once: true});
      queueMicrotask(() => controller.abort());
      return new Promise(() => {});
    }});
  assert.equal(calls, 2); assert.equal(aborted, true); assert.equal(result.status, 'cancelled');
});

test('partial output is reset before a repaired generation replaces it', async () => {
  let calls = 0, visible = '', resetCount = 0;
  const result = await generate({env: ENV, payload: payload(), streamed: true, guard: text => text === GOOD,
    fetcher: async () => stream(++calls === 1 ? BAD : GOOD), onText: text => {visible += text;},
    onReset: reset => {assert.equal(reset.reason, 'grounding_rejected'); resetCount++; visible = '';}});
  assert.equal(resetCount, 1); assert.equal(visible, GOOD); assert.equal(result.text, GOOD);
});
