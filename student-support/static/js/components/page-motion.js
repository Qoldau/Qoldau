let cleanup;
export function mountPageMotion(root){
  cleanup?.();if(!root)return;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const frames=new Set(),seen=new WeakSet();
  const finishCounters=()=>root.querySelectorAll('[data-count-target]').forEach(el=>{el.textContent=el.dataset.countTarget;});
  if(reduced.matches||!('IntersectionObserver'in window)){finishCounters();return;}
  document.documentElement.classList.add('motion-ready');
  const selector='main>section,.city-card,.university-card,.step-card,.catalog-section';
  const reveal=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('is-visible');reveal.unobserve(e.target);}}),{threshold:0,rootMargin:'0px 0px -18px 0px'});
  const counts=new IntersectionObserver(entries=>entries.forEach(e=>{
    if(!e.isIntersecting)return;counts.unobserve(e.target);
    const el=e.target,target=Number(el.dataset.countTarget),start=performance.now();
    const tick=now=>{if(!el.isConnected)return;const progress=Math.min(1,(now-start)/850);el.textContent=String(Math.round(target*(1-Math.pow(1-progress,3))));if(progress<1){const id=requestAnimationFrame(t=>{frames.delete(id);tick(t);});frames.add(id);}else el.textContent=String(target);};tick(start);
  }),{threshold:.5});
  const mark=node=>{
    if(node.nodeType!==1)return;
    const nodes=[...(node.matches?.(selector)?[node]:[]),...node.querySelectorAll(selector)];
    for(const el of nodes)if(!seen.has(el)){seen.add(el);el.classList.add('reveal');reveal.observe(el);}
    for(const el of node.querySelectorAll('[data-count-target]'))if(!seen.has(el)){seen.add(el);counts.observe(el);}
  };
  mark(root);
  const changes=new MutationObserver(records=>records.forEach(r=>r.addedNodes.forEach(mark)));changes.observe(root,{childList:true,subtree:true});
  const stop=()=>{reveal.disconnect();counts.disconnect();changes.disconnect();for(const id of frames)cancelAnimationFrame(id);frames.clear();root.querySelectorAll('.reveal').forEach(el=>el.classList.add('is-visible'));finishCounters();};
  const onPreference=()=>{if(reduced.matches)stop();};reduced.addEventListener('change',onPreference);
  cleanup=()=>{stop();reduced.removeEventListener('change',onPreference);};
}
