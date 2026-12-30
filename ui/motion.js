'use strict'
const systemMotion=matchMedia('(prefers-reduced-motion: reduce)')
let motionMode='auto', motion=true, fadingPage=null, pageAnimations=[]
const positions=new Map()
try{const value=localStorage.getItem('friends.motion');if(['auto','full','off'].includes(value))motionMode=value}catch{}
const gentle='cubic-bezier(.2,.78,.2,1)'
function animateNode(node,frames,duration=210,extra={}){
  if(!motion||!node||document.hidden)return null
  return node.animate(frames,{duration,easing:gentle,...extra})
}
function stopPageMotion(){
  fadingPage?.remove()
  fadingPage=null
  for(const anim of pageAnimations)anim?.cancel()
  pageAnimations=[]
}
function applyMotion(mode){
  if(mode){
    motionMode=mode
    try{localStorage.setItem('friends.motion',mode)}catch{}
  }
  motion=motionMode==='full'||(motionMode==='auto'&&!systemMotion.matches)
  document.documentElement.dataset.motion=motion?'full':'off'
  if(!motion){
    stopPageMotion()
    for(const anim of document.getAnimations()){
      if(anim.effect.getTiming().iterations===Infinity)anim.cancel()
      else anim.finish()
    }
  }
}
systemMotion.addEventListener('change',()=>applyMotion())
applyMotion()

// Preserve live form controls, hover, selection and scroll position on state messages.
const lastMarkup=new WeakMap()
function syncMarkup(host,html){
  if(lastMarkup.get(host)===html)return
  const template=document.createElement('template')
  template.innerHTML=html
  patchChildren(host,template.content)
  lastMarkup.set(host,html)
}
function patchChildren(parent,fresh){
  let old=parent.firstChild
  for(const next of [...fresh.childNodes]){
    if(!old){parent.append(next);continue}
    const after=old.nextSibling
    if(!old.isEqualNode(next)){
      if(old.nodeName!==next.nodeName || old.namespaceURI!==next.namespaceURI){
        old.replaceWith(next)
      }else if(old.nodeType===Node.TEXT_NODE){
        old.data=next.data
      }else if(old.nodeType===Node.ELEMENT_NODE){
        // A failed CDN request has already fired its error event. Keep the fallback
        // visible until a different image is requested for this card.
        const hiddenImage=old instanceof HTMLImageElement&&old.hidden&&old.parentElement?.classList.contains('mr-icon')&&old.getAttribute('src')===next.getAttribute('src')
        for(const a of [...old.attributes])if(!next.hasAttribute(a.name)&&!(hiddenImage&&a.name==='hidden'))old.removeAttribute(a.name)
        for(const a of next.attributes)if(old.getAttribute(a.name)!==a.value)old.setAttribute(a.name,a.value)
        patchChildren(old,next)
      }
    }
    old=after
  }
  while(old){const after=old.nextSibling;old.remove();old=after}
}
function resetMarkup(el){lastMarkup.delete(el)}

function placeMarker(){
  const active=$('aside .nav.active'),panel=$('#navPanel')
  if(!active||!panel)return
  const y=active.offsetTop
  panel.style.transform=`translate3d(0,${y}px,0)`
  panel.style.height=active.offsetHeight+'px'
  panel.style.left=active.offsetLeft+'px'
  panel.style.width=active.offsetWidth+'px'
}
function observeNav(){
  // A window resize can also change the sidebar scrollbar. Let layout settle first.
  let frame=0
  const schedule=()=>{
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;placeMarker()})
  }
  const observer=new ResizeObserver(schedule)
  observer.observe($('aside'))
  observer.observe($('aside .nav'))
  observer.observe($('.brand'))
  document.fonts.ready.then(schedule)
}
function highlightNav(){
  if($('aside .nav.active')?.dataset.act===page)return
  const panel=$('#navPanel')
  for(const button of document.querySelectorAll('aside .nav')){
    const active=button.dataset.act===page
    button.classList.toggle('active',active)
    if(active)button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  }
  placeMarker()
  if(!panel.classList.contains('mounted')){
    requestAnimationFrame(()=>panel.classList.add('mounted'))
  }
}

// Keep one inert outgoing panel only for the brief crossfade. Navigation never waits for it.
function beginPageChange(direction){
  stopPageMotion()
  const old=main.firstElementChild
  if(!old||!motion||document.hidden)return
  const viewport=main.getBoundingClientRect()
  const content=old.getBoundingClientRect()
  const ghost=document.createElement('div')
  ghost.className='leaving'
  ghost.setAttribute('aria-hidden','true')
  ghost.inert=true
  Object.assign(ghost.style,{top:viewport.top+'px',left:viewport.left+'px',width:viewport.width+'px',height:viewport.height+'px'})
  Object.assign(old.style,{position:'absolute',left:content.left-viewport.left+'px',top:content.top-viewport.top+'px',width:content.width+'px'})
  old.querySelectorAll('[id],[data-act]').forEach(el=>{el.removeAttribute('id');el.removeAttribute('data-act')})
  ghost.append(old)
  document.body.append(ghost)
  fadingPage=ghost
  const anim=animateNode(old,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:`translateY(${-direction*7}px)`}],105,{easing:'ease-out',fill:'forwards'})
  const clear=()=>{ghost.remove();if(fadingPage===ghost)fadingPage=null}
  if(anim){anim.onfinish=clear;anim.oncancel=clear}
  else clear()
}
function enterPage(direction,initial){
  if(!motion||document.hidden)return
  const panel=main.firstElementChild
  const distance=initial?7:direction*12
  const groups=[...panel.children]
  for(const [index,section] of groups.entries()){
    const delay=initial?index*16:22+Math.min(4,index)*13
    const frames=[{opacity:0,transform:`translate3d(0,${distance}px,0)`},{opacity:1,transform:'translate3d(0,0,0)'}]
    pageAnimations.push(animateNode(section,frames,initial?285:215,{delay,fill:'backwards'}))
  }
  if(page==='versions')animateRows()
}
function animateRows(){
  if(!motion)return
  const rows=main.querySelectorAll('#versions .item')
  for(let i=0;i<Math.min(rows.length,8);i++){
    animateNode(rows[i],[{opacity:.52,transform:'translateY(5px)'},{opacity:1,transform:'none'}],185,{delay:i*12,fill:'backwards'})
  }
}
function refreshResults(typing=false){
  const list=main.querySelector('#versions')
  const previous=new Map([...list.querySelectorAll('[data-variant]')].map(row=>[row.dataset.variant,row]))
  const next=document.createElement('template')
  next.innerHTML=versionList()
  const rows=[...next.content.children]
  const firstChanged=previous.keys().next().value!==rows[0]?.dataset.variant
  for(const row of rows){
    const match=previous.get(row.dataset.variant)
    if(match)row.replaceWith(match)
  }
  list.replaceChildren(next.content)
  resetMarkup(main.firstElementChild)
  syncActivityInline()
  if(!typing)animateRows()
  else if(firstChanged){
    list.getAnimations().forEach(animation=>animation.cancel())
    animateNode(list,[{opacity:.72,transform:'translateY(3px)'},{opacity:1,transform:'none'}],140)
  }
  if(!list.querySelector('.item'))animateNode(list.firstElementChild,[{opacity:.25},{opacity:1}],175)
}
function changeFilter(value){
  const bar=main.querySelector('.tabbar')
  bar.querySelectorAll('.tab-track').forEach(track=>track.remove())
  bar.querySelectorAll('.gliding').forEach(node=>node.classList.remove('gliding'))
  const active=bar.querySelector('.on')
  const old=active.getBoundingClientRect()
  filter=value;query=''
  $('#search').value=''
  main.scrollTop=0
  for(const button of bar.children)button.classList.toggle('on',button.dataset.id===filter)
  const selected=bar.querySelector('.on'),target=selected.getBoundingClientRect()
  const track=document.createElement('div')
  track.className='tab-track'
  if(motion&&selected!==active){
    selected.classList.add('gliding')
    Object.assign(track.style,{width:target.width+'px',height:target.height+'px',left:selected.offsetLeft+'px',top:selected.offsetTop+'px'})
    bar.append(track)
    const move=animateNode(track,[{transform:`translateX(${old.x-target.x}px) scaleX(${old.width/target.width})`},{transform:'none'}],195)
    const done=()=>{track.remove();selected.classList.remove('gliding')}
    if(move){move.onfinish=done;move.oncancel=done}else done()
  }
  refreshResults()
}

