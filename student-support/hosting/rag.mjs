// Shared hosting adapter: every factual fragment keeps its own institution and URL.
export const normalize=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[әғқңөұүһіё]/g,c=>({'ә':'а','ғ':'г','қ':'к','ң':'н','ө':'о','ұ':'у','ү':'у','һ':'х','і':'и','ё':'е'}[c])).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const localized=(v,lang='ru')=>v&&typeof v==='object'?v[lang]||v.ru||v.kk||v.en||'':String(v??'');
const profilePatterns={
  foundedYear:/(?:^|\s)основан(?:а|о|ы)?(?:\s|$)|(?:год|дат).{0,20}основани|основание (?:универс|вуз)|(?:^|\s)(?:учрежден|образован|создан)(?:а|о|ы)?(?:\s|$)|created|(?:^|\s)открыт(?:а|о)?(?:\s|$)|founded|founding|establish|when.{0,25}opened|(?:^|\s)ашылган|(?:^|\s)ашылды|(?:^|\s)курылган|(?:^|\s)курылды|негизи калан/,
  founder:/основател|учредител|основал|учредил|founder|founded by|established by|who founded|who established|негизин.{0,15}(?:кала|сал)|курушы|ким курган|курды/,
  namedAfter:/в честь|(?:^|\s)назван(?:а|о)?(?:\s|$)|получил.{0,35}имя|присвоен.{0,35}им|им(?:я|ени).{0,50}присвоен|почему.{0,20}называ|чье имя|имя.{0,20}носит|носит.{0,20}имя|named after|named in hono|why.{0,25}(?:called|named)|namesake|кимнин аты|кимнин есими|атына|атымен атал|есими бер/,
  history:/(?:^|\s)истори(?:я|ю|и|ей)(?:\s|$)|историческ.{0,15}справ|тарих|history|timeline|хронолог|переимен|renam|milestone/,
  partners:/партнер|сотруднич|соглашен|меморанд|двойно.{0,15}диплом|partner|collaborat|cooperat|agreement|memorandum|double.?degree|сериктес|ынтымак|келисим|кос диплом/,
};
export const profileTopics=message=>new Set(Object.entries(profilePatterns).filter(([,p])=>p.test(normalize(message))).map(([k])=>k));
export function profileRequest(message,mentioned=false){
  const text=normalize(message);
  return profileTopics(message).size>0&&(mentioned||/универ|(?:^|\s)(?:вуз|жоо)|universit|institute|академи|college/.test(text)||/^(?:(?:его |ее |its )?(?:история|тарихы|history|основатель|учредитель|founder|partners|партнеры|сериктестери)|кто (?:его )?основал|who founded (?:it|this)|с кем (?:он |университет )?сотрудничает)$/.test(text));
}
function profileNameMatches(candidate,values){
  const tokens=normalize(candidate.replace(/^(?:Основатель|Учредитель|Профессор|Ректор|История|Founder|Professor|Rector|History|With|The|Partner|Partners|Имя)\s+/i,'')).split(' ').filter(w=>w.length>=2&&!['the','and','of','by','на','по','из','имени','атындагы','университет','university','institute'].includes(w));
  return values.some(v=>{const known=normalize(v).split(' ');return tokens.length>0&&tokens.every(w=>known.some(k=>sourceTokenMatches(w,k)));});
}
function sourceTokenMatches(left,right){
  if(left===right)return true;
  const table={а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
  const latin=word=>[...word].map(c=>table[c]??c).join('');
  if(latin(left)===latin(right))return true;
  if(!/^[а-я]+$/.test(left)||!/^[а-я]+$/.test(right))return false;
  // Normalized Kazakh genitives require the complete sourced base plus one suffix.
  const genitives=['нын','нин','дын','дин','тын','тин'];
  if(genitives.some(e=>right.length>=3&&left===right+e||left.length>=3&&right===left+e))return true;
  const endings=['иями','ями','ами','ого','ему','ому','ыми','ими','ией','ия','ий','ый','ые','ие','ей','ой','ая','яя','ую','юю','ам','ям','ах','ях','ов','ев','ом','ем','ы','а','у','я','ю','е','и','й'];
  const forms=word=>new Set([word,...endings.filter(e=>word.endsWith(e)&&word.length-e.length>=4).map(e=>word.slice(0,-e.length))]);
  const a=forms(left),b=forms(right);return[...a].some(w=>b.has(w));
}
const sourceNames=value=>String(value??'').match(/[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+(?:[ -]+[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+){1,3}/g)||[];
function profileMentioned(value,sentence){
  const tokens=normalize(value).split(' ').filter(w=>w.length>=4&&!['university','университет','университета','institute','имени','атындагы'].includes(w)),words=normalize(sentence).split(' ');
  const hits=tokens.filter(w=>words.some(k=>sourceTokenMatches(k,w))).length;
  const last=tokens.at(-1)||'',surname=last.length>=5&&words.some(w=>sourceTokenMatches(w,last));
  return Boolean(tokens.length&&hits>=Math.min(2,tokens.length)||surname||(value.match(/\b[A-Z]{2,}\b/g)||[]).some(a=>words.includes(a.toLowerCase())));
}
function founderScopeSupported(sentence,values){
  const excluded=new Set();let excludedInstitute=false;
  for(const value of values){const text=normalize(value);for(const m of text.matchAll(/(?:^|\s)(?:не|not)\s.{0,100}?\b(1\d{3}|20\d{2})\b/g))excluded.add(Number(m[1]));for(const m of text.matchAll(/\b(1\d{3}|20\d{2})\b.{0,70}?емес/g))excluded.add(Number(m[1]));excludedInstitute||=/(?:^|\s)(?:не|not)\s.{0,70}(?:институт|institute)/.test(text);}
  for(const clause of sentence.split(',')){const text=normalize(clause);if(!profileTopics(clause).has('founder')||/не (?:основал|основатель|был основател|являлся основател)|not.{0,20}founder/.test(text))continue;if((clause.match(/\b(?:1\d{3}|20\d{2})\b/g)||[]).some(y=>excluded.has(Number(y))))return false;if(excludedInstitute&&/институт|institute/.test(text))return false;}
  return true;
}
function institutionScope(value){
  const text=normalize(value),patterns={university:/универс|universit|(?:^|\s)вуз/,institute:/институт|institut/,college:/колледж|college/,faculty:/факульт|faculty|department|кафедр|school|мектеп/,facility:/библиот|library|корпус|building|dorm|общеж|campus/};
  return new Set(Object.entries(patterns).filter(([,p])=>p.test(text)).map(([k])=>k));
}
function foundingYearsSupported(sentence,records,foundedYear){
  const creation='основан|основани|учрежден|образован|открыт|создан|founded|founding|established|opened|created|курылган|курылды|ашылган|ашылды|негизи калан';
  const stages=records.filter(r=>r.kind==='profile_history').filter(r=>new RegExp(creation+'|преобразован|возобнов|объедин|слияни|reopen|merg|reorg|became|university status|мартеб|бирик').test(normalize(JSON.stringify(r.title)+' '+JSON.stringify(r.text)))).map(r=>{const title=institutionScope(JSON.stringify(r.title));return{year:r.year,scope:title.size?title:institutionScope(JSON.stringify(r.text))};});
  for(const clause of sentence.split(/[,;.!?\n]/)){
    const text=normalize(clause),years=[...text.matchAll(/\b(?:1\d{3}|20\d{2})\b/g)];if(!years.length)continue;
    for(const verb of text.matchAll(new RegExp(creation,'g'))){
      const nearest=years.reduce((a,b)=>Math.abs(a.index+a[0].length/2-(verb.index+verb[0].length/2))<=Math.abs(b.index+b[0].length/2-(verb.index+verb[0].length/2))?a:b),claimed=Number(nearest[0]);
      if(claimed===foundedYear)continue;
      const scope=institutionScope(clause);
      if(!stages.some(s=>s.year===claimed&&(!scope.size||!s.scope.size||[...scope].some(k=>s.scope.has(k)))))return false;
    }
  }
  return true;
}
const negativeAttribution=text=>/(?:^|\s)(?:не|нет|not|no|cannot|without)(?:\s|$)|неизвест|неустанов|неподтверж|неуказ|unknown|unresolved|unavailable|unidentified|unspecified|undocumented|unconfirmed|белгис|жок|расталма|аныкталма/.test(normalize(text));
function founderAttribution(sentence,institutionNames){
  if(negativeAttribution(sentence)||/^\s*#{1,6}\s/.test(sentence)||/^\s*\*\*[^*]+\*\*\s*:?\s*$/.test(sentence))return false;
  const text=normalize(sentence);
  if(/основал|учредил|founded by|established by|негизин.{0,15}(?:кала|сал)|ким курган|курды|(?:основател[а-я]*|учредител[а-я]*)\s+(?:явля|стал|был|есть|это)|(?:founder|founding (?:organization|entity|body))\s+(?:is|was|are)\b/.test(text))return true;
  if(/(?:основател[а-я]*|учредител[а-я]*|founder)\s*[:—-]\s*\S/i.test(sentence))return true;
  const labels=new Set(['the founder','legal founder','founding organization','founding entity','founding body','юридический учредитель']);
  const names=[...sourceNames(sentence),...(sentence.match(/(?<![\p{L}\p{N}])[A-ZА-ЯӘҒҚҢӨҰҮҺІ]{2,}(?![\p{L}\p{N}])/gu)||[])];
  return names.some(name=>!labels.has(normalize(name))&&!profileNameMatches(name,institutionNames));
}
function personAttributions(answer,directStaff=false){
  const name='[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+(?:[ -]+[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+){0,3}';
  const role='преподавател[а-я]*|профессор[а-я]*|ректор[а-я]*|декан[а-я]*|lecturer|professor|rector|dean|teacher|president|оқытушы[а-я]*|окытушы[а-я]*';
  const work='работал[а-я]*|работает|служил[а-я]*|преподавал[а-я]*|возглав[а-я]*|руководил[а-я]*|назначен[а-я]*|worked|taught|served|headed|appointed';
  const relation='is|was|became|стал[ао]?|был[ао]?|является';
  const insensitive=value=>value.split('|').map(p=>p.replace(/^[\p{L}]+/u,s=>[...s].map(c=>`[${c}${c.toUpperCase()}]`).join('')).replaceAll('[а-я]','[а-яА-Я]').replaceAll('[ао]','[аоАО]')).join('|');
  const r=insensitive(role),w=insensitive(work),v=insensitive(relation);
  const reverseRole='[Aa]s(?:\\s+(?:the|a|an))?|(?:[Ss]erves?|[Ss]erved|[Aa]cts?|[Aa]cted)\\s+(?:as(?:\\s+(?:the|a|an))?|in\\s+(?:the\\s+)?role\\s+of)';
  const patterns=[`(?:${r})\\s*[:,—-]?\\s*(${name})`,`(?:${r})[^.!?;\\n]{0,90}?(?:^|\\s)(?:${v})\\s+(${name})`,`(${name})\\s*(?:[—,:-]|(?:${v}))?\\s+(?:${r})`,`(${name})\\s+(?:${reverseRole})\\s+(?:${r})`,`(?:${w})[^.!?;\\n]{0,65}?(${name})`,`(${name})\\s+(?:${w})`];
  const candidates=[];let pendingRole=false;
  // The role/verb is case insensitive while candidate names keep their capitals.
  for(const line of String(answer).split(/\r?\n/)){
    const heading=line.replace(/^\s*#{1,6}\s*/,'').replaceAll('**','').trim().replace(/:$/,'');
    if(new RegExp(`^(?:(?:current|first|нынешний|первый)\\s+)?(?:${role})$`,'iu').test(heading)){pendingRole=true;continue;}
    if(/^\s*#{1,6}\s/.test(line)||/^\s*\*\*[^*]+\*\*\s*:?\s*$/.test(line))continue;
    const clean=line.replaceAll('**','');
    for(const pattern of patterns)for(const m of clean.matchAll(new RegExp(pattern,'gu')))candidates.push(m[1]);
    if(directStaff||pendingRole){const plain=clean.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,'').trim().replace(/[.:]+$/,'').replace(/\s*\[S\d+(?:\s*,\s*S\d+)*\]\s*$/,'').trim();if(sourceNames(plain).some(n=>n===plain)&&!/^(?:see|read|consult|open|visit|check|browse|смотрите|откройте|проверьте)\s/i.test(plain))candidates.push(plain);}
    if(line.trim())pendingRole=false;
  }
  const ignored=new Set(['the','no','his','her','our','его','ее','это','имя','нет','данные','данных','информация','staff','faculty']);
  return candidates.filter(c=>!ignored.has(normalize(c)));
}
export function guardProfileClaims(answer,records=[],requested=false,includedEntities=[]){
  const fields=Object.fromEntries(records.filter(r=>r.kind==='profile_field').map(r=>[r.field,r.value]));
  const partners=records.filter(r=>r.kind==='profile_partner');
  const institutionNames=records.filter(r=>r.kind==='profile_identity').map(r=>r.university_name);
  const person=/[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+(?:[ -]+[А-ЯӘҒҚҢӨҰҮҺІЁA-Z][а-яәғқңөұүһіёa-z]+){1,3}/g;
  const joined=String(answer).replace(/^\s*(?:#{1,6}\s*)?(?:\*\*)?(Основатель|Учредитель|Founder|Namesake|Партнеры|Партнёры|Partners)(?:\*\*)?\s*:?\s*\n\s*(?:[-*•]\s+)?/gim,'$1: ');
  for(const sentence of joined.split(/(?<=[.!?])\s+|\n+|;\s*|,?\s+(?:но|but|однако|however|бірақ|бирак|алайда)\s+/)){
    const text=normalize(sentence);
    const topics=profileTopics(sentence);
    if(topics.has('foundedYear')){
      if(!foundingYearsSupported(sentence,records,fields.foundedYear))return false;
    }
    for(const field of ['founder','namedAfter'])if(topics.has(field)){
      if(negativeAttribution(sentence))continue;
      if(field==='founder'&&!founderAttribution(sentence,institutionNames))continue;
      if(field==='namedAfter'&&!/в честь|получил.{0,35}имя|присвоен.{0,35}им|им(?:я|ени).{0,50}присвоен|носит.{0,20}имя|named after|named in hono|namesake|кимнин аты|кимнин есими|атына|атымен атал|есими бер/.test(text))continue;
      if(fields[field]==null)return false;
      const values=typeof fields[field]==='object'?Object.values(fields[field]):[fields[field]];
      if(!values.some(v=>profileMentioned(v,sentence)))return false;
      if(field==='founder'&&!founderScopeSupported(sentence,values))return false;
      if(field==='namedAfter'){const years=(sentence.match(/\b(?:1\d{3}|20\d{2})\b/g)||[]).map(Number),namedYears=new Set(records.filter(r=>r.kind==='profile_history'&&/присвоен|им(?:я|ени)|named|namesake|есим|атын/.test(normalize(JSON.stringify([r.title,r.text])))).map(r=>r.year));if(years.some(y=>!namedYears.has(y)))return false;}
      for(const name of [...(sentence.match(person)||[]),...(sentence.match(/(?<![\p{L}\p{N}])[A-ZА-ЯӘҒҚҢӨҰҮҺІ]{2,}(?![\p{L}\p{N}])/gu)||[])])if(!profileNameMatches(name,[...values,...institutionNames]))return false;
    }
    const benefit=/гарантирован|guaranteed|стажиров|internship|лаборатор|laborator|зертхана|double.?degree|двойно.{0,15}диплом|кос диплом/.test(text);
    const item=sentence.replace(/^\s*[-*•]\s+/,'').replaceAll('**','').trim();
    const partnerItem=Boolean(requested&&partners.length&&/^\s*[-*•]\s+/.test(sentence)&&(sourceNames(item).some(n=>n===item)||/^[A-Z]{2,}$/.test(item)));
    if((topics.has('partners')||requested&&partners.length&&benefit||partnerItem)&&(requested||partners.length)){
      if(!partners.length)return false;
      const negated=/не.{0,15}(?:гарант|означает|подтверждает)|not.{0,20}(?:guarante|mean|confirm)|кепилдик.{0,15}емес|билдирмей/.test(text);
      if(!negated&&/гарантирован|автоматически.{0,30}стаж|guaranteed|automatic.{0,30}internship|кепилден|автоматты.{0,30}тагылым/.test(text))return false;
      if(!negated&&/двойно.{0,15}диплом|double.?degree|кос диплом/.test(text)){
        const matched=partners.filter(p=>profileMentioned(p.name,sentence)),checks=(matched.length?matched:partners).map(p=>/двойно.{0,15}диплом|double.?degree|кос диплом/.test(normalize(JSON.stringify(p.cooperation))));
        if(!(matched.length?checks.every(Boolean):checks.some(Boolean)))return false;
      }
      const matched=partners.filter(p=>profileMentioned(p.name,sentence)),evidence=(matched.length?matched:partners).map(p=>normalize(JSON.stringify(p.cooperation))),conditional=/возмож|обсужда|планир|предлага|possible|potential|discuss|propos|plan|opportunit|not.{0,20}guaranteed|мумкин|жоспар|талкыла/;
      for(const subject of [/лаборатор|laborator|зертхана/,/стажиров|internship|тагылым/])if(subject.test(text)){
        if(!evidence.some(e=>subject.test(e)))return false;
        if(!negated&&evidence.some(e=>subject.test(e)&&conditional.test(e))&&!conditional.test(text))return false;
      }
      const names=[...partners.flatMap(p=>[p.name,...sourceNames(JSON.stringify(p.cooperation))]),...records.filter(r=>r.kind==='profile_identity').map(r=>r.university_name)];
      const singleNames=[...sentence.matchAll(/(?:\b[Ww]ith|(?:^|\s)[Сс])\s+([A-ZА-ЯӘҒҚҢӨҰҮҺІ][\p{L}&-]+)/gu)].map(m=>m[1]);
      for(const name of [...(sentence.match(person)||[]),...(sentence.match(/\b[A-Z]{2,}\b/g)||[]),...singleNames]){
        if(['official partners','partner universities','university partners','international cooperation','university','institute'].includes(normalize(name)))continue;
        if(!profileNameMatches(name,names))return false;
      }
    }
  }
  return true;
}
export function answerLanguage(message,requested='auto'){
  if(/на английском|по английски|in english|ағылшынша|агылшынша/i.test(message))return'en';
  if(/на казахском|қазақша|казакша/i.test(message))return'kk';
  if(/на русском|по русски|орысша/i.test(message))return'ru';
  if(requested==='en')return'en';if(requested==='kk'||requested==='kz')return'kk';if(requested==='ru')return'ru';
  // Exam acronyms do not change the language of an otherwise Russian sentence.
  const sample=String(message).replace(/ҰБТ|ұбт|ЕНТ|ЕҰУ|ЖОО/g,'');
  const ru=(sample.toLowerCase().match(/(?:^|\s)(?:как|что|сколько|где|когда|почему|объясни|подготовиться|подготовка|месяц\w*|расскажи|можно|мне|за|на|по)(?=\s|[,.?!]|$)/g)||[]).length;
  const kk=(sample.toLowerCase().match(/(?:^|\s)(?:қалай|калай|қанша|канша|қайда|кайда|қандай|кандай|мен|үшін|ушин|дайындал|болады|беріңіз|туралы)(?=\s|[,.?!]|$)/g)||[]).length;
  if(ru>=2&&ru>kk)return'ru';
  if(/[әғқңөұүһі]/i.test(sample)||/\b(?:men|qansha|qai|zhatakhana)\b/i.test(message)||kk>ru)return'kk';return /[а-яё]/i.test(message)?'ru':'en';
}
export function resolveSelection(catalog,message,universityId='aiu',cityId){
  let u=catalog.universities.find(x=>x.id===universityId);if(!u)throw Error('invalid_university');if(cityId&&cityId!==u.cityId)throw Error('invalid_city');
  const q=' '+normalize(message)+' ';
  const has=aliases=>aliases.filter(Boolean).some(a=>{const n=normalize(a);if(n==='ну'&&!/НУ/.test(message))return false;return n.length>1&&q.includes(' '+n+' ')});
  const mentioned=catalog.universities.filter(x=>has([x.id,x.shortName,...Object.values(x.name),...(x.aliases||[])]));
  const city=catalog.cities.find(x=>has([x.id,...Object.values(x.name),...(x.aliases||[])]));
  if(mentioned.length)u=mentioned[0];else if(city&&city.id!==u.cityId)u=catalog.universities.find(x=>x.cityId===city.id);
  const compare=/сравн|салыстыр|compare|cheaper|дешев|арзан/.test(q);
  const cityList=city&&/(?:какие|какой|каких|кай|кандай|тізім|тизим|list|which|what).*(?:вуз|универ|жоо|universit)|(?:вуз|универ|жоо|universit).*(?:город|кал|city|есть|бар)/.test(q);
  return{university:u,university_id:u.id,city_id:u.cityId,selected:compare&&mentioned.length>1?mentioned.slice(0,3):cityList?catalog.universities.filter(x=>x.cityId===city.id):[u],city};
}
const codes=text=>String(text).match(/\b(?:[68][BDM]\d{5}|BM?\d{3})\b/gi)||[];
export function numericTokens(text){
  // URL внутри JSON заканчивается кавычкой: соседние grants_count и другие поля сохраняются.
  const value=String(text).replace(/https?:\/\/[^\s"'<>}\]]+|[\w.+-]+@[\w.-]+/g,' ').replace(/\b(?:[68][BDM]\d{5}|BM?\d{3})\b/gi,' ').replace(/^\s*\d+[.)]\s+/gm,'').replace(/\[\d+\]/g,'').replace(/(?<=\d)[–—-](?=\d)/g,';');
  const matches=value.match(/[-+]?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)*(?:\s*(?:млн|миллион[а-я]*|million|тыс\.?|тысяч[а-я]*|thousand|мың|мын))?/gi)||[];
  const result=new Set();for(const match of matches){const multiplier=/млн|миллион|million/i.test(match)?1e6:/тыс|thousand|мың|мын/i.test(match)?1e3:1;let raw=match.replace(/[^\d.,+\-]/g,'');if((multiplier===1&&/^[+-]?[1-9]\d{0,2}(?:,\d{3})+$/.test(raw))||/^[+-]?\d{1,3}(?:,\d{3}){2,}$/.test(raw))raw=raw.replaceAll(',','');else if(/^[+-]?\d{1,3}(?:\.\d{3}){2,}$/.test(raw))raw=raw.replaceAll('.','');else raw=raw.replace(',','.');const n=Number(raw)*multiplier;if(Number.isFinite(n))result.add(String(Number(n.toFixed(7))));}return result;
}
// Keep amount and currency together; a sourced USD figure is not a KZT price.
function moneyMentions(text){
  const number=String.raw`\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)*(?:\s*(?:млн|миллион[а-я]*|million|тыс\.?|тысяч[а-я]*|thousand|мың|мын))?`;
  const currency=String.raw`(?:₸|теңге|тенге|тг\.?|KZT|USD|US\$|\$|доллар[а-я]*)`;
  const pattern=new RegExp(`(${number})\\s*(${currency})(?![\\p{L}])|(${currency})\\s*(${number})`,'giu');
  const result=[];
  for(const match of String(text).matchAll(pattern))for(const amount of numericTokens(match[1]||match[4]))result.push({amount,currency:/USD|\$|доллар/i.test(match[2]||match[3])?'USD':'KZT'});
  return result;
}

function enrollmentScopeMatches(record,text){
  const scope=normalize(Object.values(record.scope||{}).join(' ')),claim=normalize(text);
  const department=/(?:только.*кафедр|only.*department)/.test(scope);
  const masters=/(?:только магистрант|only master)/.test(scope);
  const doctoral=/(?:только докторант|only doctoral)/.test(scope);
  const firstYear=/(?:только первокурс|only new first year)/.test(scope);
  const uncertainCoverage=/(?:охват.*не установлен|coverage.*not.*established)/.test(scope);
  if(department&&!/кафедр|department/.test(claim))return false;
  if(masters&&!/магистрант|магистратур|master/.test(claim))return false;
  if(doctoral&&!/докторант|докторантур|doctoral|phd/.test(claim))return false;
  if(firstYear&&!/первокурс|первого курса|первый курс|first year|биринши курс|1 курс/.test(claim))return false;
  if(uncertainCoverage&&(!/диаграмм|chart|кафедр|department/.test(claim)||!/не установлен|не подтвержден|not established|not confirmed|аныкталмаган|расталмаган/.test(claim)))return false;
  if((department||masters||doctoral||firstYear||uncertainCoverage)&&/во всем|по всему университет|всего в университете|во всем вузе|whole university|entire university|university wide|букил университет|университет бойынша жалпы/.test(claim))return false;
  if(/около|округлен|approximately|rounded|шамамен/.test(scope)){
    if(!/около|примерно|приблизительно|порядка|округлен|about|around|approximately|roughly|rounded|шамамен|жуык|донгелектел/.test(claim))return false;
    if(/ровно|точно|exactly|precisely|дәл|накты сан/.test(claim))return false;
  }
  return true;
}

function enrollmentClaimsGrounded(answer,rag){
  const records=rag.enrollment_records||[];
  const number=String.raw`\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)*(?:\s*(?:тыс\.?|тысяч[а-я]*|thousand|млн|миллион[а-я]*|million|мың|мын))?`;
  const people=String.raw`(?:студент(?:ов|а|ы|і|тер[\p{L}]*)?|обучающ(?:ихся|иеся|ийся|егося|имся)|магистрант[\p{L}]*|докторант[\p{L}]*|students?|learners?|undergraduates?|postgraduates?|білім\s+алушы[\p{L}]*|билим\s+алушы[\p{L}]*)(?=$|[^\p{L}])`;
  const parts=String(answer).split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  for(let i=0;i<parts.length;i++){
    const sentence=parts[i],values=new Set();
    for(const match of sentence.matchAll(new RegExp(`(${number})\\s*${people}`,'giu')))for(const n of numericTokens(match[1]))values.add(n);
    const metric=/enroll?ment|контингент|численност|студенттер.*саны|білім алушы.*саны|билим алушы.*саны/i.test(sentence);
    if(metric||rag.enrollment_question)for(const n of numericTokens(sentence))if(records.some(r=>String(r.value)===n))values.add(n);
    for(const match of sentence.matchAll(new RegExp(`(?:enroll?ment|контингент|численност[а-я]*)[^\\d]{0,60}(${number})`,'giu')))for(const n of numericTokens(match[1]))if(!/^(?:19|20)\d{2}$/.test(n))values.add(n);
    const previous=parts[i-1]||'';
    const local=(previous.length<160&&/:\s*$/.test(previous)?previous+'\n':'')+sentence;
    for(const n of values){
      const matching=records.filter(r=>String(r.value)===n);
      if(!matching.some(record=>new RegExp(`(?:^|\\D)${record.year}(?:\\D|$)`).test(local)&&enrollmentScopeMatches(record,local)))return false;
    }
  }
  return true;
}
export function retrieve(DATA,selection,message,lang,derived=null){
  const q=normalize(message), terms=q.split(' ').filter(t=>t.length>2);
  const mentioned=selection.selected.some(u=>[u.id,u.shortName,...(u.aliases||[]),...Object.values(u.name||{})].some(a=>{const n=normalize(a);if(n==='ну'&&!/НУ/.test(message))return false;return n.length>1&&(' '+q+' ').includes(' '+n+' ');}));
  const profileRequested=profileRequest(message,mentioned),profileWanted=profileTopics(message);
  const studyPlan=/подготов|готовиться|подготовиться|дайындал|дайындык|prepare|preparation|study plan|learning plan/.test(q);
  const generalCareer=/как стать|how to become|career|карьер|выбрать професси|выбор професси|teacher forcing|кто такой|что такое|what is a|what does a/.test(q);
  const factual=/стоимост|цен[аыу]|сколько.*стоит|оплат|оку акы|tuition|fee|общежит|жатак|dorm|проходн|конкурсн|порогов|minimum score|cutoff|cut off|канша бал|сколько.*балл/.test(q);
  const site=Boolean(derived)||mentioned||profileRequested||(!studyPlan&&!generalCareer&&/(универ|\bвуз|\bжоо|universit|college|campus|tuition|dorm|faculty|admission|grant|грант|общежит|жатак|факульт|стипенд|стоимост|оплат|оку акы|поступ|преподав|окытушы|ректор|декан|rector|dean|staff|lecturer|teacher|professor|студент.*сколько|студент.*канша|клуб|club|контакт|байланыс|мекенжай|study at)/i.test(q))||factual;
  const staff=/препод|окыт|ректор|декан|rector|dean|staff|teacher|professor|lecturer|отчеств|имена|имя|мугалим/.test(q);
  const stats=/сколько.*студент|студент.*сколько|студент.*канша|enrollment|student.*number|how many.*student/.test(q);
  const housing=/общежит|жатак|dorm|housing|student house|студент.*уй/.test(q);
  const fees=/стоимост|цен[аыу]|сколько.*стоит|оплат|оку акы|tuition|fee|price|cost/.test(q);
  const empty={site_question:false,context:'',sources:[],allowed_numbers:new Set(),allowed_codes:new Set(),money_numbers:new Set(),money_records:[],enrollment_records:[],enrollment_question:false,derived:null,staff_question:false,staff_names:[],profile_question:false,profile_records:[],university_id:selection.university_id,city_id:selection.city_id};
  if(!site)return empty;
  const chunks=[];
  const push=(u,kind,text,url,title,priceRecords=[],profileRecord=null,profileIdentity=null)=>{if(!text||!/^https?:\/\//.test(url||''))return;chunks.push({id:'S'+(chunks.length+1),university_id:u.id,kind,text:String(text),url,title:title||u.shortName,priceRecords,profileRecord,profileIdentity});};
  for(const u of selection.selected){
    push(u,'overview',[u.shortName,localized(u.name,lang),localized(u.description,lang),localized(u.address,lang),...(u.contacts?.phones||[]),...(u.contacts?.emails||[]),localized(u.verification?.notes,lang),u.website].filter(Boolean).join('\n'),u.website);
    for(const f of u.faculties||[])push(u,'programs',localized(f.name,lang),f.sourceUrl);
    for(const p of u.programs||[])push(u,'programs',[localized(p.name,lang),p.code,p.bbGroup,'Tuition: '+JSON.stringify(p.tuition),'Historical competitive grant: '+JSON.stringify(p.grant)].join('\n'),p.tuition?.sourceUrl||p.grant?.sourceUrl||u.website,null,[p.tuition]);
    for(const d of u.dormitories||[])push(u,'dormitory',[localized(d.name,lang),localized(d.address,lang),JSON.stringify(d.price)].join('\n'),d.sourceUrl,null,[d.price]);
    for(const c of u.clubs||[])push(u,'clubs',localized(c.name,lang),c.sourceUrl);
    for(const b of u.buildings||[])push(u,'campus',[localized(b.name,lang),localized(b.address,lang)].join('\n'),b.sourceUrl);
    for(const f of u.faq||[])push(u,'faq',[localized(f.question,lang),localized(f.answer,lang)].join('\n'),f.sourceUrl);
    if(profileRequested)for(const profile of (DATA.profiles||[]).filter(p=>p.id===u.id)){
      const identity={kind:'profile_identity',university_name:[localized(u.name,lang),u.shortName,...(u.aliases||[])].filter(Boolean).join(' ')};
      for(const field of ['foundedYear','founder','namedAfter']){
        const source=profile.fieldSources?.[field],valid=source?.verified===true&&/^https?:\/\//.test(source.sourceUrl||'');
        const record={kind:'profile_field',field,value:valid?profile[field]??null:null};
        const text=valid&&profile[field]!=null?record:{...record,missing:(profile.missing||[]).filter(x=>x.field===field).map(x=>localized(x.note,lang))};
        push(u,valid&&profile[field]!=null?'profile_field':'profile_missing',JSON.stringify(text),valid?source.sourceUrl:u.website,source?.sourceTitle||'Unknown profile field',[],record,identity);
      }
      if(profileWanted.has('partners')){
        for(const p of profile.partners||[])if(p.verified===true&&/^https?:\/\//.test(p.sourceUrl||'')){
          const record={kind:'profile_partner',name:p.name,type:p.type,cooperation:p.cooperation};
          push(u,'profile_partner',JSON.stringify(record),p.sourceUrl,p.sourceTitle,[],record,identity);
        }
        if(!profile.partners?.length)push(u,'profile_missing',JSON.stringify({field:'partners',value:null,missing:(profile.missing||[]).filter(x=>x.field==='partners').map(x=>localized(x.note,lang))}),u.website);
      }
      if([...profileWanted].some(x=>x!=='partners'))for(const h of profile.history||[])if(h.verified===true&&/^https?:\/\//.test(h.sourceUrl||'')){
        const record={kind:'profile_history',year:h.year,title:h.title,text:h.text};
        push(u,'profile_history',JSON.stringify(record),h.sourceUrl,h.sourceTitle,[],record,identity);
      }
      push(u,'profile_overview',localized(profile.overview,lang),u.website);
    }
    const extra=DATA.details.find(d=>d.universityId===u.id);
    for(const record of extra?.tuitionRecords||[])push(u,'fees','Structured tuition record: '+JSON.stringify({...record,scope:localized(record.scope,lang)}),record.sourceUrl,'Official tuition record with scope',[record]);
    for(const record of extra?.housingRecords||[])push(u,'dormitory','Structured housing record: '+JSON.stringify({...record,scope:localized(record.scope,lang)}),record.sourceUrl,'Official housing record with scope',[record,record.deposit,record.monthlyInstalment]);
    for(const s of extra?.sections||[])push(u,s.id,[localized(s.title,lang),localized(s.text,lang),s.sourceDate?'Source date: '+s.sourceDate:''].join('\n'),s.sourceUrl,s.sourceTitle);
    for(const p of extra?.staff||[])push(u,'staff',[p.name,localized(p.role,lang),localized(p.department,lang)].join('\n'),p.profileUrl||p.sourceUrl,'Official professional profile');
    for(const s of extra?.statistics||[])push(u,'statistics',[s.metric,s.value,'Year: '+s.year,localized(s.scope,lang)].join('\n'),s.sourceUrl,'Dated statistic');
    for(const r of extra?.resources||[])push(u,r.kind,localized(r.title,lang),r.url);
    if(extra?.missing?.length)push(u,'missing',extra.missing.map(x=>localized(x,lang)).join('\n'),u.website);
    if(u.id==='aiu')for(const f of DATA.faqFacts||[])push(u,'faq',f[lang]||f.ru,f.url||u.website);
  }
  if(derived?.data_available!==false&&derived?.probability!=null)push(selection.university,'grant_prediction',JSON.stringify(derived)+'\nDisplayed probability: '+Math.round(derived.probability*100)+'%; displayed interval: '+derived.interval.map(x=>Number(x.toFixed(1))).join('–'),derived.sources?.[0]?.url||selection.university.website,'Calculated statistical scenario; not individual admission probability');
  if(derived?.prediction_requested&&derived?.data_available===false)push(selection.university,'grant_prediction','No calculated probability is available. Ask for ONE missing input at a time: '+(derived.missing||[]).join(', ')+'. Never invent a percentage or apply another university threshold.',selection.university.website);
  for(const c of chunks){const text=normalize(c.text),profileRank=profileRequested?({profile_field:55,profile_missing:50,profile_partner:65,profile_history:45,profile_overview:20}[c.kind]||0)+(profileWanted.has(c.profileRecord?.field)?30:0):0;c.score=profileRank+terms.reduce((s,t)=>s+(text.includes(t)?2:text.includes(t.slice(0,5))?1:0),0)+(c.kind==='overview'?4:0)+(staff&&c.kind==='staff'?(housing?45:15):0)+(stats&&c.kind==='statistics'?18:0)+(housing&&c.kind==='dormitory'?(c.priceRecords.length?40:18):0)+(fees&&!housing&&c.kind==='fees'?(c.priceRecords.length?40:18):0)+(derived&&c.kind==='grant_prediction'?30:0)+(c.kind==='missing'?(staff||stats?14:2):0);}
  const ranked=chunks.sort((a,b)=>b.score-a.score);
  // Preserve one identity/source per explicitly compared institution or city listing.
  const identities=selection.selected.length>1?selection.selected.map(u=>ranked.find(c=>c.university_id===u.id&&c.kind==='overview')).filter(Boolean):[];
  const selected=[...identities,...ranked.filter(c=>!identities.includes(c))].slice(0,8);
  let budget=8000;const sources=[],evidence=[],included=[];
  for(const c of selected){
    const header='['+c.id+'] '+c.university_id+' | '+c.kind+' | '+c.url+'\n';
    if(budget<=header.length+30)break;
    const whole=['profile_field','profile_history','profile_partner','profile_missing'].includes(c.kind);
    if(whole&&c.text.length>budget-header.length-2)continue;
    const text=whole?c.text:c.text.slice(0,Math.min(2000,budget-header.length-2));
    evidence.push(header+text);sources.push({id:c.id,url:c.url,title:c.title,university_id:c.university_id});included.push({...c,text});budget-=header.length+text.length+2;
  }
  const context=evidence.join('\n\n'),money_numbers=new Set(),money_records=[],enrollment_records=[];
  for(const u of selection.selected){const extra=DATA.details.find(d=>d.universityId===u.id);for(const stat of extra?.statistics||[])if(context.includes(String(stat.value))&&context.includes(stat.sourceUrl))enrollment_records.push(stat);}
  for(const c of included){
    const visibleNumbers=numericTokens(c.text);
    for(const record of c.priceRecords)if(typeof record?.amount==='number'&&visibleNumbers.has(String(record.amount))&&record.currency&&c.text.includes(record.currency))money_records.push({amount:String(record.amount),currency:record.currency,period:record.period,year:record.year,academicYear:record.academicYear,scope:record.scope,sourceUrl:c.url});
    money_records.push(...moneyMentions(c.text).map(record=>({...record,sourceUrl:c.url})));
  }
  for(const record of money_records)money_numbers.add(record.amount);
  const profile_records=included.flatMap(c=>[c.profileRecord,c.profileIdentity].filter(Boolean));
  return{site_question:site,context,sources,allowed_numbers:numericTokens(context),allowed_codes:new Set(codes(context).map(x=>x.toUpperCase())),money_numbers,money_records,enrollment_records,enrollment_question:stats,derived,staff_question:staff,staff_names:DATA.details.filter(d=>selection.selected.some(u=>u.id===d.universityId)).flatMap(d=>(d.staff||[]).map(s=>s.name)).filter(name=>normalize(context).includes(normalize(name))),profile_question:profileRequested,profile_records,university_id:selection.university_id,city_id:selection.city_id};
}

export function guardAnswer(answer,rag){
  if(!answer||answer.length>12000)return false;if(!rag.site_question)return true;
  if(rag.profile_question&&!guardProfileClaims(answer,rag.profile_records,true,sourceNames(rag.context)))return false;
  if(rag.derived?.prediction_requested&&rag.derived?.probability==null&&/\d+(?:[.,]\d+)?\s*(?:%|процент|пайыз|percent)/i.test(answer))return false;
  for(const n of numericTokens(answer))if(!rag.allowed_numbers.has(n))return false;
  for(const c of codes(answer))if(!rag.allowed_codes.has(c.toUpperCase()))return false;
  for(const url of answer.match(/https?:\/\/[^\s)\]<>]+/g)||[])if(!rag.sources.some(s=>s.url.replace(/\/$/,'')===url.replace(/[\/.,;]+$/,'')))return false;
  for(const record of moneyMentions(answer))if(!rag.money_numbers.has(record.amount)||rag.money_records&&!rag.money_records.some(source=>source.amount===record.amount&&source.currency===record.currency))return false;
  if(!enrollmentClaimsGrounded(answer,rag))return false;
  if(rag.staff_question||rag.profile_question||/преподав|профессор|ректор|lecturer|professor|rector|оқытушы/i.test(answer)){
    const names=personAttributions(answer,rag.staff_question&&!rag.profile_question);
    const known=[...sourceNames(rag.context),...(rag.staff_names||[]),...(rag.profile_records||[]).filter(r=>r.kind==='profile_identity').map(r=>r.university_name)];
    for(const name of names)if(!profileNameMatches(name,known))return false;
  }
  if(rag.derived?.probability!=null&&!/не гарант|не гарантия|not.{0,20}guarante|no guarantee|кепілдік.{0,15}емес|кепилдик/i.test(answer))return false;
  if(/вы точно поступите|ты точно поступишь|you will definitely (?:get|be admitted)|грант гарантирован|грантқа міндетті түрде түсесіз/i.test(answer))return false;
  return true;
}
