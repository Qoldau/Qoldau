import test from 'node:test';
import assert from 'node:assert/strict';
import {programmeChoices,resolveProgrammeChoice,validProgrammeChoice,programmeAlternatives} from '../static/js/components/grant-programmes.js';
import {grantPage,mountGrantUI} from '../static/js/grant-ui.js';
import {getCatalog} from '../static/js/utils/catalog.js';
import {multiGrantPage} from '../static/js/components/catalog-ui.js';

const a={programs:[{code:'6B06101',bbGroup:'B057',name:{ru:'Информатика A',kk:'А информатикасы'}},{code:'6B04101',bbGroup:'B044',name:{ru:'Менеджмент A'}},{code:'6B06101',bbGroup:'B057',name:{ru:'Дубликат'}}]};
const b={programs:[{code:'6B06199',bbGroup:'B057',name:{ru:'Информатика B'}}]};
test('programme options contain only the selected university and deduplicate programme codes',()=>{
  const choices=programmeChoices(a);assert.equal(choices.length,2);assert.ok(choices.every(c=>!c.label.includes('Информатика B')));assert.equal(programmeChoices(a,'kk')[0].label,'6B06101 · А информатикасы');
});
test('switching university rejects a foreign code but accepts its own exact code or group',()=>{
  const choices=programmeChoices(b);assert.equal(resolveProgrammeChoice(choices,'6B06101'),'');assert.equal(resolveProgrammeChoice(choices,'6B06199'),'6B06199');assert.equal(resolveProgrammeChoice(choices,'B057'),'6B06199');
});
test('old datalist values migrate only when their group exists in the selected university',()=>{
  assert.equal(resolveProgrammeChoice(programmeChoices(a),'B057 — Информатика'),'6B06101');assert.equal(resolveProgrammeChoice(programmeChoices(b),'B044 — Менеджмент'),'');assert.equal(resolveProgrammeChoice(programmeChoices(a),'что-нибудь про IT'),'');
});
test('valid submission requires the canonical option value rather than arbitrary text',()=>{
  const choices=programmeChoices(a);assert.equal(validProgrammeChoice(choices,'6B06101'),true);for(const input of ['B057','Информатика A','6B99999','',null])assert.equal(validProgrammeChoice(choices,input),false);
});
test('universal grant form renders a required select instead of free text or a datalist',()=>{
  const html=grantPage('ru',{majorChoices:programmeChoices(a)});assert.match(html,/<select[^>]*id="grant-major"[^>]*required/);assert.doesNotMatch(html,/<input[^>]*name="major"|<datalist/);assert.match(html,/Информатика A/);assert.doesNotMatch(html,/Информатика B/);
});
test('an empty programme catalogue stays empty, disabled and clearly identified',()=>{
  const html=grantPage('kk',{majorChoices:[]});assert.match(html,/id="grant-major"[^>]*disabled/);assert.match(html,/ҰБТ бойынша/);const select=html.match(/<select[^>]*id="grant-major"[\s\S]*?<\/select>/)[0];assert.equal((select.match(/<option/g)||[]).length,1);assert.doesNotMatch(select,/<option value="[^"]+"/);
});
test('programme labels and option values are escaped',()=>{
  const html=grantPage('ru',{majorChoices:[{value:'"><script>x</script>',label:'<img src=x>'}]});assert.doesNotMatch(html,/<script>|<img/);assert.match(html,/&lt;img/);
});

function fakeForm(){
  const fields={score:{value:'102',max:'140'},major:{value:''},quota:{value:'general'},lang:{value:'ru'}};
  const error={textContent:''},button={disabled:false,textContent:'Submit',isConnected:true},result={innerHTML:''};
  const layout={querySelector:s=>s==='#grant-result'?result:null};
  const form={elements:fields,isConnected:true,closest:()=>layout,querySelector:s=>s==='#grant-score'?fields.score:s==='#grant-error'?error:s==='button[type=submit]'?button:null};
  return{form,fields,error,button,result};
}
async function environment(saved,callback){
  const old={document:globalThis.document,sessionStorage:globalThis.sessionStorage,FormData:globalThis.FormData};
  const state=fakeForm();
  globalThis.document={querySelector:s=>s==='#grant-form'?state.form:s==='#grant-result'?state.result:null};
  globalThis.sessionStorage={getItem:()=>JSON.stringify(saved),setItem(){}};
  globalThis.FormData=class{constructor(form){this.form=form;}*[Symbol.iterator](){for(const[k,v]of Object.entries(this.form.elements))yield[k,v.value];}};
  try{await callback(state);}finally{for(const[k,v]of Object.entries(old))if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
}
test('stale stored programme is cleared and never submitted to the predictor',async()=>environment({major:'6B06101',score:110},async state=>{
  const paths=[];await mountGrantUI('ru',async path=>{paths.push(path);return{groups:[],max_score:140};},{majorChoices:programmeChoices(b)});
  assert.equal(state.fields.major.value,'');await state.form.onsubmit({preventDefault(){}});assert.deepEqual(paths,['/api/grant/groups']);assert.match(state.error.textContent,/Выберите программу/);
}));
test('a saved compatible legacy group is restored as the selected university programme code',async()=>environment({major:'B057 — Информатика'},async state=>{
  await mountGrantUI('ru',async()=>({groups:[],max_score:140}),{majorChoices:programmeChoices(b)});assert.equal(state.fields.major.value,'6B06199');assert.equal(state.button.disabled,false);
}));
test('late programme metadata never writes into a newly selected university form',async()=>environment(null,async state=>{
  let finish;const pending=mountGrantUI('ru',()=>new Promise(resolve=>{finish=resolve;}),{majorChoices:programmeChoices(a)});
  const next=fakeForm();state.form.isConnected=false;globalThis.document.querySelector=s=>s==='#grant-form'?next.form:null;
  finish({groups:[],max_score:999});await pending;assert.equal(next.fields.score.max,'140');assert.equal(next.fields.major.value,'');
}));
test('the live multi-university route builds specialty choices from its selected university only',async()=>{
  const oldFetch=globalThis.fetch,oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const data={cities:[{id:'city',name:{ru:'Город'}}],universities:[{...a,id:'alpha',cityId:'city',shortName:'ALPHA',name:{ru:'Альфа'}},{...b,id:'beta',cityId:'city',shortName:'BETA',name:{ru:'Бета'}}]};
  globalThis.fetch=async()=>({ok:true,json:async()=>data});Object.defineProperty(globalThis,'localStorage',{configurable:true,writable:true,value:{getItem:key=>key==='qoldau-context'?JSON.stringify({university_id:'beta'}):null}});
  try{await getCatalog();const html=multiGrantPage('ru');const select=html.match(/<select[^>]*id="grant-major"[\s\S]*?<\/select>/)[0];assert.match(select,/6B06199/);assert.doesNotMatch(select,/6B06101|6B04101|Информатика A/);}
  finally{globalThis.fetch=oldFetch;if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;}
});
test('ҰБТ programme choices exclude explicit masters, doctoral and residency programmes',()=>{
  const choices=programmeChoices({programs:[...a.programs,{code:'7M06101',bbGroup:'M094',name:{ru:'Магистратура'}},{code:'8D01101',name:{ru:'PhD'}},{code:'7R01101',name:{ru:'Резидентура'}},{code:null,bbGroup:'BM086',name:{ru:'Медицина'}}]});
  assert.ok(choices.some(c=>c.group==='BM086'));assert.ok(!choices.some(c=>/^[78]/.test(c.value)||/^M\d/.test(c.group)));assert.equal(choices.length,3);
});
test('recommendation buttons cannot reference a group absent from the university programme choices',()=>{
  const alts=[{bb_group:'B057',probability:.8},{bb_group:'B051',probability:.9}];assert.deepEqual(programmeAlternatives(programmeChoices(a),alts),[alts[0]]);assert.deepEqual(programmeAlternatives([],alts),[]);
});
