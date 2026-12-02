// REST/SSE transport. Provider details, prompts and credentials never enter logs.
const blockedReasons = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'MALFORMED_FUNCTION_CALL']);
export const modelName = env => env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
export const configured = env => Boolean(env.GEMINI_API_KEY) && String(env.GEMINI_ENABLED).toLowerCase() !== 'false';
const validModel = model => /^[a-z0-9][a-z0-9.-]{1,100}$/.test(model);
const bounded = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
const abortError = () => new DOMException('Operation cancelled', 'AbortError');
const groundingRepairInstruction = 'Regenerate the answer from scratch using only the retrieved facts. Copy all names exactly in their original script; do not add unverified romanization. Do not replace unknown historical roles with current officeholders. If a fact is unknown, say so honestly and cite an available official source. Do not invent or add unsupported facts.';
class ProviderError extends Error {
  constructor(status, retryable = false, retryAfter = 0, groundingRepair = false) { super(status); this.status = status; this.retryable = retryable; this.retryAfter = retryAfter; this.groundingRepair = groundingRepair; }
}
function untilAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(abortError()); };
    signal.addEventListener('abort', abort, {once: true});
    Promise.resolve(promise).then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
async function pause(ms, signal) {
  let timer;
  try { await untilAbort(new Promise(resolve => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}
function visibleText(packet) {
  if (!packet || typeof packet !== 'object' || packet.error) throw new ProviderError('provider_error');
  if (packet.promptFeedback?.blockReason || blockedReasons.has(packet.candidates?.[0]?.finishReason)) throw new ProviderError('empty_response');
  return (packet.candidates?.[0]?.content?.parts || []).filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('');
}
async function readProvider(response, signal, onText, streamed) {
  if (!streamed) {
    let packet;
    try { packet = await untilAbort(response.json(), signal); }
    catch (error) { if (signal.aborted) throw error; throw new ProviderError('provider_error'); }
    onText(visibleText(packet));
    return;
  }
  if (!response.body || !/text\/event-stream/i.test(response.headers.get('content-type') || '')) throw new ProviderError('provider_error');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', bytes = 0;
  const dispatch = event => {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data || data === '[DONE]') return;
    let packet;
    try { packet = JSON.parse(data); } catch { throw new ProviderError('provider_error'); }
    onText(visibleText(packet));
  };
  const drain = final => {
    // A network chunk may end inside a UTF-8 character, CRLF, or JSON event.
    let match;
    while ((match = /\r?\n\r?\n/.exec(pending))) {
      dispatch(pending.slice(0, match.index));
      pending = pending.slice(match.index + match[0].length);
    }
    if (final && pending.trim()) { dispatch(pending); pending = ''; }
  };
  try {
    while (true) {
      const part = await untilAbort(reader.read(), signal);
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 256000) throw new ProviderError('provider_error');
      pending += decoder.decode(part.value, {stream: true});
      if (pending.length > 128000) throw new ProviderError('provider_error');
      drain(false);
    }
    pending += decoder.decode(); drain(true);
  } finally {
    // Also closes an upstream stream when the consumer cancels or a guard rejects.
    reader.cancel().catch(() => {});
  }
}

export async function generate({env, payload, fetcher = fetch, signal, streamed = false, onText = () => {}, onStatus = () => {}, onReset = () => {}, requestId = '', startedAt = Date.now(), guard = () => true}) {
  const timings = {total_ms: 0, first_token_ms: null, attempts: 0};
  const finish = result => ({...result, timings: {...timings, total_ms: Date.now() - startedAt}});
  if (!configured(env)) return finish({status: 'missing_key', retryable: false});
  if (!validModel(modelName(env))) return finish({status: 'provider_error', retryable: false});
  const caller = signal || new AbortController().signal;
  const timeout = bounded(env.GEMINI_TIMEOUT_SECONDS, 25, 1, 25) * 1000;
  const attempts = Math.floor(bounded(env.GEMINI_MAX_ATTEMPTS, 3, 1, 3));
  const retryBase = bounded(env.GEMINI_RETRY_BASE_MS, 300, 0, 750);
  let previousPartial = false, previousPartialReason = 'retry', groundingRepairUsed = false, requestPayload = payload;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (caller.aborted) return finish({status: 'cancelled', retryable: false});
    timings.attempts = attempt;
    if (previousPartial) onReset({reason: previousPartialReason, attempt});
    onStatus({phase: 'connecting', attempt});
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    caller.addEventListener('abort', forwardAbort, {once: true});
    let timedOut = false, text = '', emitted = 0, failure;
    const attemptStart = Date.now();
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
    try {
      const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + modelName(env) + (streamed ? ':streamGenerateContent?alt=sse' : ':generateContent');
      const response = await untilAbort(fetcher(url, {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY}, body: JSON.stringify(requestPayload), signal: controller.signal, redirect: 'manual'}), controller.signal);
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        const retryAfter = bounded(Number(response.headers.get('retry-after')) * 1000, 0, 0, 1500);
        throw new ProviderError(response.status === 429 ? 'rate_limited' : 'provider_error', response.status === 429 || response.status === 503, retryAfter);
      }
      await readProvider(response, controller.signal, fragment => {
        if (!fragment) return;
        if (!text) onStatus({phase: 'generating', attempt});
        if (timings.first_token_ms === null) timings.first_token_ms = Date.now() - startedAt;
        text += fragment;
        if (text.length > 12000 || text.includes(env.GEMINI_API_KEY)) throw new ProviderError('grounding_rejected');
        // Delay a short suffix so a credential split over events can never leak.
        const safeEnd = Math.max(emitted, text.length - String(env.GEMINI_API_KEY).length + 1);
        if (safeEnd > emitted) { onText(text.slice(emitted, safeEnd)); emitted = safeEnd; }
      }, streamed);
      if (!text.trim()) throw new ProviderError('empty_response');
      onStatus({phase: 'verifying', attempt});
      if (!guard(text.trim())) throw new ProviderError('grounding_rejected', false, 0, true);
      if (emitted < text.length) onText(text.slice(emitted));
      if (String(env.GEMINI_LOGGING).toLowerCase() !== 'false') console.info(JSON.stringify({request_id: requestId, attempt, latency_ms: Date.now() - attemptStart, status: 'ok', bytes: new TextEncoder().encode(text).length}));
      return finish({status: 'ok', text: text.trim(), retryable: false});
    } catch (error) {
      failure = caller.aborted ? new ProviderError('cancelled') : timedOut ? new ProviderError('timeout', true) : error instanceof ProviderError ? error : new ProviderError('network_error', true);
      previousPartial = emitted > 0;
      previousPartialReason = failure.status;
      if (String(env.GEMINI_LOGGING).toLowerCase() !== 'false') console.error(JSON.stringify({request_id: requestId, attempt, latency_ms: Date.now() - attemptStart, status: failure.status, bytes: new TextEncoder().encode(text).length}));
    } finally {
      clearTimeout(timer); controller.abort(); caller.removeEventListener('abort', forwardAbort);
    }
    // Only a failed final factual guard can request one new generation. Security,
    // credential, length and provider blocks retain their terminal behavior.
    const repair = failure.groundingRepair && !groundingRepairUsed && attempt < attempts && !caller.aborted;
    if (repair) {
      groundingRepairUsed = true;
      requestPayload = {...payload, systemInstruction: {...payload.systemInstruction, parts: [...(payload.systemInstruction?.parts || []), {text: groundingRepairInstruction}]}};
      failure.retryable = true;
    }
    if (!failure.retryable || attempt === attempts || caller.aborted) {
      if (previousPartial) onReset({reason: failure.status, attempt});
      return finish({status: failure.status, retryable: failure.retryable});
    }
    const wait = repair ? 0 : Math.min(1500, Math.max(failure.retryAfter, retryBase * 2 ** (attempt - 1)));
    onStatus({phase: 'retrying', attempt: attempt + 1, retry_after_ms: wait, ...(repair ? {reason: 'grounding_rejected'} : {})});
    try { await pause(wait, caller); } catch { return finish({status: 'cancelled', retryable: false}); }
  }
}

const probeCache = new Map(), probePending = new Map();
export async function probeProvider(env, fetcher = fetch) {
  if (!configured(env)) return {provider_status: 'missing_key', provider_available: false, probe_latency_ms: 0, probe_cached: false};
  if (!validModel(modelName(env))) return {provider_status: 'provider_error', provider_available: false, probe_latency_ms: 0, probe_cached: false};
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(modelName(env) + '\n' + env.GEMINI_API_KEY));
  const key = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
  const cached = probeCache.get(key);
  if (cached && Date.now() - cached.at < 60000) return {...cached.value, probe_cached: true};
  if (probePending.has(key)) return {...await probePending.get(key), probe_cached: true};
  const work = (async () => {
    const start = Date.now(), controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let status;
    try {
      const response = await untilAbort(fetcher('https://generativelanguage.googleapis.com/v1beta/models/' + modelName(env) + ':generateContent', {method: 'POST', headers: {'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY}, body: JSON.stringify({contents: [{role: 'user', parts: [{text: 'Reply OK.'}]}], generationConfig: {temperature: 0, maxOutputTokens: 8}}), redirect: 'manual', signal: controller.signal}), controller.signal);
      if (!response.ok) { response.body?.cancel().catch(() => {}); status = response.status === 429 ? 'rate_limited' : 'provider_error'; }
      else { const packet = await untilAbort(response.json(), controller.signal); status = visibleText(packet).trim() ? 'ok' : 'empty_response'; }
    } catch { status = controller.signal.aborted ? 'timeout' : 'network_error'; }
    finally { clearTimeout(timer); controller.abort(); }
    const value = {provider_status: status, provider_available: status === 'ok', probe_latency_ms: Date.now() - start, probe_cached: false, probe_checked_at: new Date().toISOString()};
    if (probeCache.size >= 8) probeCache.delete(probeCache.keys().next().value);
    probeCache.set(key, {at: Date.now(), value});
    return value;
  })();
  probePending.set(key, work);
  try { return await work; } finally { probePending.delete(key); }
}
