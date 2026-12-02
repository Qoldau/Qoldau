import {loc,norm} from '../utils/catalog.js';

// Values belong to one catalogue record; labels never expand the available programme set.
export function programmeChoices(university,lang='ru'){
  const seen=new Set();
  return (university?.programs||[]).flatMap(p=>{
    // ҰБТ is an undergraduate admission route; explicit graduate/residency codes stay out.
    if(/^[78][A-ZА-Я]/i.test(String(p.code||'').trim())||/^[MDR]\d/i.test(String(p.bbGroup||'')))return[];
    const value=String(p.code||p.bbGroup||loc(p.name,'ru')||loc(p.name,lang)).trim();
    if(!value||seen.has(value))return[];
    seen.add(value);
    const code=String(p.code||''),group=String(p.bbGroup||''),name=loc(p.name,lang);
    return [{value,code,group,label:[code||group,name].filter(Boolean).join(' · '),aliases:[value,code,group,...Object.values(p.name&&typeof p.name==='object'?p.name:{name:p.name}),name].filter(Boolean)}];
  });
}

export function resolveProgrammeChoice(choices,value){
  if(typeof value!=='string'||!value.trim())return '';
  const exact=choices.find(c=>c.value===value.trim());
  if(exact)return exact.value;
  const text=norm(value),legacyGroup=value.trim().match(/^(BM?\d{3})\s*[—–-]\s+/i)?.[1];
  const match=choices.find(c=>c.aliases.some(a=>norm(a)===text)||legacyGroup&&c.group.toUpperCase()===legacyGroup.toUpperCase());
  return match?.value||'';
}

export function validProgrammeChoice(choices,value){
  return typeof value==='string'&&choices.some(c=>c.value===value);
}

export function programmeAlternatives(choices,alternatives){
  return (alternatives||[]).filter(a=>resolveProgrammeChoice(choices,String(a.bb_group||a.code||'')));
}
