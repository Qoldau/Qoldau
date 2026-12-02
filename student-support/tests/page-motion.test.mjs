import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPageMotion} from '../static/js/components/page-motion.js';

test('reduced motion preserves final statistics without starting observers or animation',()=>{
  const old=globalThis.matchMedia;
  globalThis.matchMedia=()=>({matches:true});
  const count={dataset:{countTarget:'24'},textContent:'0'};
  const root={querySelectorAll(selector){assert.equal(selector,'[data-count-target]');return[count];}};
  try{mountPageMotion(root);assert.equal(count.textContent,'24');}finally{if(old)globalThis.matchMedia=old;else delete globalThis.matchMedia;}
});
