// Same-origin chat transport. A failed request is always visible and retryable in the UI.
const copy={
  ru:{timeout:'Сервер долго отвечает, попробуйте ещё раз.',network:'Не удалось связаться с сервером. Проверьте соединение и попробуйте ещё раз.',busy:'Сервис ИИ сейчас занят. Попробуйте ещё раз чуть позже.',missing:'ИИ не настроен на сервере. Сообщите администратору сайта.',invalid:'Ответ сервера прервался. Попробуйте ещё раз.',grounding:'Не удалось подтвердить ответ по источникам. Попробуйте уточнить вопрос.',unavailable:'ИИ временно недоступен. Попробуйте ещё раз.',cancelled:'Запрос остановлен.'},
  kk:{timeout:'Сервер ұзақ жауап беріп жатыр. Қайта көріңіз.',network:'Сервермен байланыс орнамады. Интернетті тексеріп, қайта көріңіз.',busy:'ИИ қызметі қазір бос емес. Сәл кейінірек қайта көріңіз.',missing:'Сервердегі ИИ бапталмаған. Сайт әкімшісіне хабарлаңыз.',invalid:'Сервер жауабы үзіліп қалды. Қайта көріңіз.',grounding:'Жауап дереккөздермен расталмады. Сұрағыңызды нақтылап көріңіз.',unavailable:'ИИ уақытша қолжетімсіз. Қайта көріңіз.',cancelled:'Сұрау тоқтатылды.'},
  en:{timeout:'The server is taking too long. Please try again.',network:'Could not reach the server. Check your connection and try again.',busy:'The AI service is busy. Please try again shortly.',missing:'AI is not configured on the server. Contact the site administrator.',invalid:'The response was interrupted. Please try again.',grounding:'The response could not be verified against the sources. Please clarify your question.',unavailable:'AI is temporarily unavailable. Please try again.',cancelled:'Request stopped.'}
};
export function chatErrorMessage(code,lang='ru'){
  const t=copy[lang]||copy.ru;
  if(/timeout|deadline|idle/.test(code))return t.timeout;
  if(/rate_limit|overloaded|busy/.test(code))return t.busy;
  if(/missing_key|not_configured|disabled/.test(code))return t.missing;
  if(/grounding/.test(code))return t.grounding;
  if(/invalid|incomplete|empty/.test(code))return t.invalid;
  if(code==='cancelled')return t.cancelled;
  return /network|connection/.test(code)?t.network:t.unavailable;
}
export class ChatRequestError extends Error{
  constructor(code,lang='ru',details={}){super(chatErrorMessage(code,lang));this.name='ChatRequestError';this.code=code;this.retryable=details.retryable!==false;this.requestId=details.request_id||null;this.details=details;}
}
export function conversationHistory(messages,maxChars=7000){
  let budget=maxChars;
  const chosen=[];
  for(const m of messages.filter(m=>['user','bot','assistant'].includes(m.role)&&!m.error&&!m.syntheticGreeting&&!m.streaming).slice(-10).reverse()){
    if(budget<=0)break;const content=String(m.text??m.content??'').slice(0,Math.min(1400,budget));if(!content.trim())continue;
    chosen.push({role:m.role==='user'?'user':'assistant',content});budget-=content.length;
  }
  return chosen.reverse();
}
function waitForAbort(promise,signal){
  if(signal.aborted)return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(signal.reason);};
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
  });
}
function cancelReader(reader){
  if(!reader)return;
  try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}
}
export async function requestChat(payload,options={}){
  const {url='/api/chat',onEvent=()=>{},lang='ru',fetcher=fetch,signal,connectTimeoutMs=15000,idleTimeoutMs=15000,totalTimeoutMs=100000}=options;
  const controller=new AbortController();let idleTimer,reader,terminal=null,currentLang=lang,firstEvent=null,currentRequestId=payload.request_id;
  const started=performance.now();
  const abort=code=>{if(!controller.signal.aborted)controller.abort(new ChatRequestError(code,currentLang,{request_id:currentRequestId}));};
  const totalTimer=setTimeout(()=>abort('timeout'),totalTimeoutMs);
  const connectTimer=setTimeout(()=>abort('connection_timeout'),connectTimeoutMs);
  const externalAbort=()=>abort('cancelled');
  if(signal?.aborted)externalAbort();else signal?.addEventListener('abort',externalAbort,{once:true});
  const resetIdle=()=>{clearTimeout(idleTimer);idleTimer=setTimeout(()=>abort('response_idle_timeout'),idleTimeoutMs);};
  const emit=(event,data)=>{if(firstEvent===null)firstEvent=performance.now()-started;if(data.lang)currentLang=data.lang;if(data.request_id)currentRequestId=data.request_id;onEvent({event,data});};
  const accept=(event,data)=>{
    if(event==='error')throw new ChatRequestError(data.code||data.provider_status||'unavailable',currentLang,data);
    if(event==='result'){
      if(data.fallback_requested||(data.provider_status&&data.provider_status!=='ok'&&data.llm_backend!=='gemini'))throw new ChatRequestError(data.provider_status||'unavailable',currentLang,data);
      if(typeof data.answer!=='string'||!data.answer.trim())throw new ChatRequestError('empty_response',currentLang,data);
      terminal=data;
    }
    emit(event,data);
  };
  try{
    if(controller.signal.aborted)throw controller.signal.reason;
    const response=await waitForAbort(fetcher(url,{method:'POST',headers:{'content-type':'application/json','accept':'text/event-stream'},body:JSON.stringify({...payload,stream:true}),credentials:'same-origin',cache:'no-store',signal:controller.signal}),controller.signal);
    clearTimeout(connectTimer);resetIdle();
    if(!response.headers.get('content-type')?.includes('text/event-stream')){
      let data;try{data=await waitForAbort(response.json(),controller.signal)}catch{if(controller.signal.aborted)throw controller.signal.reason;throw new ChatRequestError('invalid_response',currentLang,{request_id:payload.request_id})}
      if(!response.ok||data.fallback_requested)throw new ChatRequestError(data.code||data.provider_status||(response.status===429?'rate_limited':'unavailable'),currentLang,data);
      accept('result',data);
    }else{
      if(!response.ok||!response.body)throw new ChatRequestError('unavailable',currentLang,{request_id:payload.request_id});
      reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
      const consume=()=>{let match;while((match=/\r?\n\r?\n/.exec(buffer))){const frame=buffer.slice(0,match.index);buffer=buffer.slice(match.index+match[0].length);let event='message';const lines=[];for(const line of frame.split(/\r?\n/)){if(line.startsWith('event:'))event=line.slice(6).trim();else if(line.startsWith('data:'))lines.push(line.slice(5).replace(/^ /,''));}if(!lines.length)continue;let data;try{data=JSON.parse(lines.join('\n'))}catch{throw new ChatRequestError('invalid_response',currentLang,{request_id:payload.request_id})}if(data&&typeof data==='object')accept(event,data);}};
      while(true){const part=await waitForAbort(reader.read(),controller.signal);if(part.done)break;resetIdle();buffer+=decoder.decode(part.value,{stream:true});if(buffer.length>262144)throw new ChatRequestError('invalid_response',currentLang,{request_id:payload.request_id});consume();if(terminal){cancelReader(reader);break;}}
      if(!terminal){buffer+=decoder.decode();consume();}
      if(!terminal)throw new ChatRequestError('incomplete_response',currentLang,{request_id:payload.request_id});
    }
    return {...terminal,timings:{...terminal.timings,client_total_ms:Math.round(performance.now()-started),client_first_event_ms:Math.round(firstEvent??0)}};
  }catch(error){
    if(controller.signal.aborted)throw controller.signal.reason instanceof ChatRequestError?controller.signal.reason:new ChatRequestError('timeout',currentLang,{request_id:payload.request_id});
    if(error instanceof ChatRequestError)throw error;
    throw new ChatRequestError('network_error',currentLang,{request_id:payload.request_id});
  }finally{clearTimeout(totalTimer);clearTimeout(connectTimer);clearTimeout(idleTimer);signal?.removeEventListener('abort',externalAbort);cancelReader(reader);}
}
