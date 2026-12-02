import test from 'node:test';
import assert from 'node:assert/strict';
import {requestChat,conversationHistory,ChatRequestError} from '../static/js/utils/chat-transport.js';

const pending=()=>new Promise(()=>{});
test('connection deadline ends even when fetch ignores the abort signal',{timeout:1000},async()=>{
  await assert.rejects(requestChat({message:'test'},{fetcher:pending,connectTimeoutMs:20,totalTimeoutMs:500}),e=>e.code==='connection_timeout');
});
test('idle deadline is not held by a stuck read or reader cancellation',{timeout:1000},async()=>{
  let cancelled=false;
  const reader={read:pending,cancel(){cancelled=true;return pending();}};
  await assert.rejects(requestChat({message:'test'},{fetcher:async()=>({ok:true,headers:new Headers({'content-type':'text/event-stream'}),body:{getReader:()=>reader}}),idleTimeoutMs:20,totalTimeoutMs:500}),e=>e.code==='response_idle_timeout');
  assert.equal(cancelled,true);
});
test('a stalled compatibility JSON body obeys the idle deadline',{timeout:1000},async()=>{
  await assert.rejects(requestChat({message:'test'},{fetcher:async()=>({ok:true,headers:new Headers({'content-type':'application/json'}),json:pending}),idleTimeoutMs:20,totalTimeoutMs:500}),e=>e.code==='response_idle_timeout');
});
test('a complete SSE result does not await a non-cooperative cancel',{timeout:1000},async()=>{
  const bytes=new TextEncoder().encode('event: result\ndata: '+JSON.stringify({answer:'Complete',llm_backend:'gemini',provider_status:'ok'})+'\n\n');
  const r=await requestChat({message:'test'},{fetcher:async()=>({ok:true,headers:new Headers({'content-type':'text/event-stream'}),body:{getReader:()=>({read:async()=>({done:false,value:bytes}),cancel:pending})}})});
  assert.equal(r.answer,'Complete');
});
test('an already cancelled request never starts a network call',async()=>{
  const controller=new AbortController();controller.abort();let calls=0;
  await assert.rejects(requestChat({message:'test'},{signal:controller.signal,fetcher:async()=>{calls++;return null;}}),e=>e.code==='cancelled');assert.equal(calls,0);
});

const payload={session_id:'transport-test',request_id:'transport-request',message:'Сәлем'};
const frame=(event,data)=>`event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
function stream(frames,chunkSize=11){const bytes=new TextEncoder().encode(frames);return new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=chunkSize)c.enqueue(bytes.slice(i,i+chunkSize));c.close()}}),{headers:{'content-type':'text/event-stream'}});}
const result={answer:'Сәлем! Қалыңыз қалай?',provider_status:'ok',llm_backend:'gemini',lang:'kk'};
test('SSE handles split UTF-8, CRLF and heartbeat comments',async()=>{const events=[];const r=await requestChat(payload,{fetcher:async()=>stream(': heartbeat\r\n\r\n'+frame('meta',{lang:'kk'})+frame('delta',{text:'Сәлем!'})+frame('result',result),1),onEvent:e=>events.push(e)});assert.equal(r.answer,result.answer);assert.deepEqual(events.map(e=>e.event),['meta','delta','result']);assert.equal(events[1].data.text,'Сәлем!');});
test('a real delta reaches the consumer before the terminal result',async()=>{let release;const events=[];const wait=new Promise(r=>release=r);const pending=requestChat(payload,{fetcher:async()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(frame('delta',{text:'Early text'})));wait.then(()=>{c.enqueue(new TextEncoder().encode(frame('result',result)));c.close()})}}),{headers:{'content-type':'text/event-stream'}}),onEvent:e=>events.push(e)});await new Promise(r=>setTimeout(r,5));assert.equal(events[0]?.event,'delta');assert.equal(events.some(e=>e.event==='result'),false);release();await pending;});
test('reset and retry status are forwarded without stitching two answers',async()=>{const events=[];await requestChat(payload,{fetcher:async()=>stream(frame('delta',{text:'Old'})+frame('reset',{attempt:2})+frame('status',{phase:'retrying',attempt:2})+frame('delta',{text:'New'})+frame('result',result)),onEvent:e=>events.push(e)});assert.deepEqual(events.map(e=>e.event),['delta','reset','status','delta','result']);});
test('request uses same-origin server SSE and does not call a model URL',async()=>{let capture;await requestChat(payload,{fetcher:async(url,init)=>{capture={url,init};return stream(frame('result',result))}});assert.equal(capture.url,'/api/chat');assert.equal(capture.init.credentials,'same-origin');assert.equal(capture.init.headers.accept,'text/event-stream');assert.equal(JSON.parse(capture.init.body).stream,true);assert.equal(capture.init.headers['x-goog-api-key'],undefined);});
test('SSE server failure surfaces its code and request reference',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>stream(frame('error',{code:'timeout',request_id:'safe-id',retryable:true}))}),e=>e instanceof ChatRequestError&&e.code==='timeout'&&e.requestId==='safe-id'&&e.message.includes('Сервер долго отвечает'));});
test('legacy failure JSON never silently becomes a knowledge-base answer',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>Response.json({answer:'Old template',fallback_requested:true,provider_status:'timeout'})}),e=>e.code==='timeout'&&!e.message.includes('Old template'));});
test('JSON success remains compatible with an older server',async()=>{const r=await requestChat(payload,{fetcher:async()=>Response.json(result)});assert.equal(r.answer,result.answer);});
test('network errors are clear, retryable, and have no raw provider details',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>{throw Error('private transport stack')}}),e=>e.code==='network_error'&&e.retryable&&!e.message.includes('private'));});
test('HTTP 429 is an explicit retryable error',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>Response.json({provider_status:'rate_limited'},{status:429})}),e=>e.code==='rate_limited'&&e.message.includes('занят'));});
test('a truncated stream cannot be shown as a completed answer',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>stream(frame('delta',{text:'Partial'}))}),e=>e.code==='incomplete_response');});
test('malformed event JSON is rejected',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>stream('event: delta\ndata: broken\n\n')}),e=>e.code==='invalid_response');});
test('no headers: the connection deadline aborts fetch',async()=>{await assert.rejects(requestChat(payload,{connectTimeoutMs:8,fetcher:async(_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}))}),e=>e.code==='connection_timeout');});
test('heartbeat silence is bounded by the idle timeout',async()=>{await assert.rejects(requestChat(payload,{idleTimeoutMs:8,fetcher:async(_url,init)=>new Response(new ReadableStream({start(c){init.signal.addEventListener('abort',()=>c.error(init.signal.reason),{once:true})}}),{headers:{'content-type':'text/event-stream'}})}),e=>e.code==='response_idle_timeout');});
test('external cancellation ends the current request',async()=>{const controller=new AbortController();const pending=requestChat(payload,{signal:controller.signal,fetcher:async(_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}))});controller.abort();await assert.rejects(pending,e=>e.code==='cancelled');});
test('a response must include a final result even when it has heartbeats',async()=>{await assert.rejects(requestChat(payload,{fetcher:async()=>stream(': ping\n\n')}),e=>e.code==='incomplete_response');});
test('history is limited to ten messages and the total character budget',()=>{const messages=Array.from({length:30},(_,i)=>({role:i%2?'bot':'user',text:String(i)+'x'.repeat(2000)}));const history=conversationHistory(messages);assert.ok(history.length<=10);assert.ok(history.reduce((n,m)=>n+m.content.length,0)<=7000);assert.equal(history.at(-1).role,'assistant');assert.match(history.at(-1).content,/^29/);});
test('history omits synthetic greetings, failures and pending responses',()=>{const h=conversationHistory([{role:'bot',text:'greeting',syntheticGreeting:true},{role:'user',text:'question'},{role:'bot',text:'failed',error:{code:'timeout'}},{role:'bot',text:'draft',streaming:true},{role:'bot',text:'real answer'}]);assert.deepEqual(h.map(m=>m.content),['question','real answer']);});
