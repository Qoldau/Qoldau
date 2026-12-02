import {esc} from './catalog.js';

// A source belongs to the fact itself; unsafe/missing URLs keep readable text.
export function sourceLink(label,url,{title='',className=''}={}){
  const text=esc(label);
  let address;
  try{address=new URL(String(url||''));if(!['http:','https:'].includes(address.protocol)||address.username||address.password)return text;}
  catch{return text;}
  const classes=['source-linked',className].filter(Boolean).join(' ');
  return `<a class="${esc(classes)}" href="${esc(address.href)}" target="_blank" rel="noopener noreferrer"${title?` title="${esc(title)}"`:''}>${text}</a>`;
}
