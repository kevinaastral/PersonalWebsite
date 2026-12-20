const translatable = [...document.querySelectorAll('[data-zh]')].map((el) => ({el, en: el.textContent, zh: el.dataset.zh}));
const labels = [...document.querySelectorAll('[data-zh-label]')].map((el) => ({el, en: el.getAttribute('aria-label'), zh: el.dataset.zhLabel}));
const langButton = document.querySelector('[data-language]');
let language = 'en';
try { if (localStorage.getItem('kevin-astral-language') === 'zh') language = 'zh'; } catch {}
function applyLanguage() {
  const en = language === 'en';
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  translatable.forEach(({el, en: original, zh}) => { el.textContent = en ? original : zh; });
  labels.forEach(({el, en: original, zh}) => el.setAttribute('aria-label', en ? original : zh));
  langButton.textContent = en ? '中文' : 'EN';
  langButton.setAttribute('aria-label', en ? '切换到中文' : 'Switch to English');
}
langButton.addEventListener('click', () => {
  language = language === 'en' ? 'zh' : 'en';
  try { localStorage.setItem('kevin-astral-language', language); } catch {}
  applyLanguage();
});
const hero = document.querySelector('.hero');
const header = document.querySelector('.site-header');
const modes = [...hero.querySelectorAll('[data-mode]')];
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const motion = {scroll:0, reduced:motionQuery.matches};
const descriptions = {
  formation:['Formation study','阵型行军'],
  routes:['Pathfinding','寻路轨迹'],
  grid:['Neighborhood query','邻域查询']
};
function updateCaption(){
  document.querySelector('#scene-caption').textContent = descriptions[hero.dataset.view][language==='zh'?1:0];
}
function selectView(view) {
  hero.dataset.view = view;
  for(const button of modes){
    const active = button.dataset.mode === view;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-active',active);
  }
  updateCaption();
  hero.dispatchEvent(new Event('viewchange'));
}
applyLanguage();
selectView('formation');
langButton.addEventListener('click',updateCaption);
modes.forEach(button=>button.addEventListener('click',()=>selectView(button.dataset.mode)));
motionQuery.addEventListener('change', e=>{
  motion.reduced=e.matches;
  hero.dispatchEvent(new Event('viewchange'));
});
function onScroll(){header.classList.toggle('is-scrolled',scrollY>24);}
addEventListener('scroll',onScroll,{passive:true});
onScroll();

for(const card of document.querySelectorAll('.gallery-project,.project-art')){
  card.addEventListener('pointermove',e=>{
    if(motion.reduced || e.pointerType!=='mouse')return;
    const box=card.getBoundingClientRect();
    card.style.setProperty('--rx', (0.5-(e.clientY-box.top)/box.height)*5+'deg');
    card.style.setProperty('--ry', ((e.clientX-box.left)/box.width-0.5)*5+'deg');
  });
  card.addEventListener('pointerleave',()=>{card.style.removeProperty('--rx');card.style.removeProperty('--ry');});
}

async function animate(){
  const {gsap, ScrollTrigger}=await import('./assets/scene-runtime.js');
  gsap.registerPlugin(ScrollTrigger);
  gsap.to(motion,{scroll:1,ease:'none',scrollTrigger:{trigger:hero,start:'top top',end:'bottom top',scrub:.45}});
  if(!motion.reduced){
    for(const el of document.querySelectorAll('.battle-scale,.featured-project,.experience-row,.section-about,.resume-panel')){
      ScrollTrigger.create({trigger:el,start:'top 98%',once:true,onEnter:()=>{
        gsap.from(el,{y:24,opacity:.2,duration:.68,ease:'power2.out',clearProps:'transform,opacity'});
      }});
    }
    document.querySelectorAll('details').forEach(el=>el.addEventListener('toggle',()=>ScrollTrigger.refresh()));
    for(const el of document.querySelectorAll('[data-count]')){
      const value = +el.dataset.count;
      if(!value)continue;
      const digits = +el.dataset.decimals||0;
      const number = new Intl.NumberFormat('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits});
      const suffix = el.textContent.slice(number.format(value).length);
      const counter={n:0};
      gsap.to(counter,{n:value,duration:1.25,ease:'power3.out',
        scrollTrigger:{trigger:el,start:'top 94%',once:true},
        onUpdate(){el.textContent=number.format(counter.n)+suffix;}
      });
    }
  }
  const {startBattlefield}=await import('./battlefield.js?v=5');
  await startBattlefield(hero,motion);
}
animate().catch(error=>{
  hero.classList.add('static-view');
  console.warn('Using the lightweight battlefield view.',error);
});
