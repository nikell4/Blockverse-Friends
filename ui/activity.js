'use strict'
// Keep one activity panel across pages. Only values change on progress messages.
let activity=null,activityFrame=0,activityTimeout=0,activityExit=null,toastExit=null
const mb=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1,minimumFractionDigits:1})
const files=new Intl.NumberFormat('ru-RU')
const jobText=(node,value)=>{if(node.textContent!==value)node.textContent=value}
const floatIn=el=>animateNode(el,[{opacity:0,transform:'translateY(14px) scale(.985)'},{opacity:1,transform:'none'}],240)
function floatOut(el,finish){
  const animation=animateNode(el,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(10px)'}],155,{easing:'ease-in'})
  const hide=()=>{el.hidden=true;finish?.()}
  if(animation)animation.onfinish=hide
  else hide()
  return animation
}
function hideToast(){
  clearTimeout(toastTimer)
  toastExit?.cancel()
  toastExit=floatOut($('#toast'),()=>{toastExit=null})
}
function heading(b){
  if(b.kind==='content')return 'Установка · '+b.title
  if(b.kind==='install')return (b.verified?'Проверка':'Установка')+' · '+b.version+' · '+loaderCaption(b)
  if(b.instance)return 'Запуск · '+b.title
  if(b.kind==='refresh')return 'Обновление каталога'
  if(b.kind==='host')return 'Подготовка сервера '+b.version
  return 'Запуск Minecraft '+b.version
}
function completion(b){
  if(b.kind==='content')return 'Готово · '+b.title
  if(b.kind==='refresh')return 'Каталог версий обновлён'
  if(b.kind==='host')return 'Сервер '+b.version+' запускается'
  if(b.kind==='install')return 'Готово · '+b.version+' · '+loaderCaption(b)
  return 'Minecraft '+b.version+' запускается'
}
function syncActivityInline(){
  const ring=$('.nav-progress')
  if(!ring)return
  const current=!!activity&&!activity.finished&&!['host','refresh','content'].includes(activity.kind)
  const mods=$('aside .mods-progress')
  if(mods)mods.hidden=!activity||activity.finished||activity.kind!=='content'
  ring.hidden=!current
  if(current){
    const text=Math.floor(activity.percent)+'%'
    ring.title='Готово '+text
    const element=main.querySelector('.inline-percent')
    if(element)jobText(element,text)
  }
}
function toggleActivity(compact){
  if(!activity||activity.finished)return
  job.classList.toggle('compact',compact)
  const name=compact?'Развернуть':'Свернуть'
  activity.toggle.title=name
  activity.toggle.setAttribute('aria-label',name)
  activity.toggle.setAttribute('aria-expanded',String(!compact))
  activity.detail.setAttribute('aria-hidden',String(compact))
}
function closeActivity(){
  clearTimeout(activityTimeout)
  if(!activity?.finished)return
  activityExit?.cancel()
  activityExit=floatOut(job,()=>{activity=null;activityExit=null})
}
function startActivity(b){
  activityExit?.cancel()
  activityExit=null
  clearTimeout(activityTimeout)
  const steps=b.kind==='content'?[...(b.quickPack?[['archive','Сборка']]:['fabric','quilt'].includes(b.loader)?[['loader','Загрузчик']]:[]),['content','Файлы'],['apply','Установка']]:
    b.instance?[['java','Java'],['game','Игра'],['assets','Ресурсы'],['loader','Профиль']]:
    b.kind==='host'?[['java','Java'],['server','Сервер'],...(b.fabric?[['loader','Fabric']]:[])]:
    b.kind==='refresh'?[]:[['java','Java'],['game','Игра'],['assets','Ресурсы']]
  job.className=''
  job.innerHTML=`
    <div class="job-head">
      <span class="job-art">${b.kind==='refresh'?ico('refresh-cw',21):art(b.kind==='host'?'nodes':'meadow','sm')}</span>
      <b class="job-name" role="status">${esc(heading(b))}</b>
      <strong class="job-percent"></strong>
      <div class="job-buttons">${ib('toggleJob','Свернуть','chevron-down','','dim')}${ib('cancel','Отменить операцию','x','','dim')}</div>
    </div>
    <div class="progress-track" role="progressbar" aria-label="${esc(heading(b))}" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <div class="job-detail"><div class="job-bottom">
      <div class="stages">${steps.map(([key,name])=>`<span data-stage="${key}"><i>${ico('check',10)}</i><b>${name}</b></span>`).join('')}</div>
      <span class="job-data"></span>
    </div></div>`
  const get=s=>job.querySelector(s)
  activity={kind:b.kind,percent:0,steps,stage:'',latest:b,finished:false,stopping:false,
    track:get('.progress-track'),percentNode:get('.job-percent'),name:get('.job-name'),
    toggle:get('[data-act="toggleJob"]'),cancel:get('[data-act="cancel"]'),
    detail:get('.job-detail'),data:get('.job-data'),badges:[...job.querySelectorAll('[data-stage]')]}
  document.documentElement.style.setProperty('--progress','0')
  job.hidden=false
  toggleActivity(false)
  floatIn(job)
  renderActivity()
}
function setPercent(percent){
  const a=activity
  a.percent=Math.max(a.percent,Math.min(percent,100))
  document.documentElement.style.setProperty('--progress',String(a.percent/100))
  jobText(a.percentNode,Math.floor(a.percent)+'%')
  a.track.setAttribute('aria-valuenow',String(Math.floor(a.percent)))
  syncActivityInline()
}
function renderActivity(){
  activityFrame=0
  if(!activity||activity.finished)return
  const a=activity,b=a.latest
  const waiting=!b.total
  if(a.stage!==b.stage){
    a.stage=b.stage
    job.classList.toggle('starting',waiting&&!b.percent)
    const stage=b.quickPack&&b.stage==='loader'?'archive':b.stage
    const step=a.steps.findIndex(([key])=>key===stage)
    a.badges.forEach((badge,i)=>{
      badge.className=i<step?'complete':i===step?'current':''
      if(badge.dataset.stage==='java'&&b.stage==='java')jobText(badge.querySelector('b'),b.label)
      if(i===step)animateNode(badge,[{opacity:.5,transform:'translateY(3px)'},{opacity:1,transform:'none'}],190)
    })
  }
  if(waiting){
    if(b.percent)setPercent(b.percent)
    else{a.track.removeAttribute('aria-valuenow');jobText(a.percentNode,'')}
    jobText(a.data,b.kind==='refresh'?'Получаем список версий…':b.stage==='prepare'?'Подготовка файлов…':b.label+'…')
    syncActivityInline()
  }else{
    setPercent(b.percent)
    const note=b.count>1?files.format(b.done)+' из '+files.format(b.count)+' файлов　·　':''
    jobText(a.data,note+mb.format(b.transferred/1048576)+' / '+mb.format(b.total/1048576)+' МБ')
  }
}
function progress(b){
  if(!b)return
  if(!activity||activity.finished){startActivity(b);return}
  activity.latest=b
  if(!activityFrame)activityFrame=requestAnimationFrame(renderActivity)
}
function finishActivity(b){
  if(activityFrame)cancelAnimationFrame(activityFrame)
  activityFrame=0
  if(!activity||activity.finished)return
  const a=activity
  a.finished=true
  a.outcome=b.outcome
  syncActivityInline()
  if(b.outcome==='failed'){closeActivity();return}
  const done=b.outcome==='done'
  job.classList.remove('starting')
  job.classList.add('finished','compact',done?'succeeded':'cancelled')
  a.detail.setAttribute('aria-hidden','true')
  if(done)setPercent(100)
  else jobText(a.percentNode,'')
  jobText(a.name,done?completion(b):'Операция отменена')
  const artNode=job.querySelector('.job-art')
  artNode.innerHTML=ico(done?'circle-check':'x',23)
  animateNode(artNode,[{transform:'scale(.65)',opacity:.2},{transform:'scale(1.08)',opacity:1},{transform:'none'}],310)
  job.querySelector('.job-buttons').innerHTML=(done&&b.kind==='content'?btn('library','В библиотеку','folder','mr-see'):'')+ib('closeJob','Закрыть','x','','dim')
  activityTimeout=setTimeout(closeActivity,done?(b.kind==='content'?4400:2300):1750)
}
async function cancelActivity(){
  const a=activity
  if(!a||a.finished||a.stopping)return
  a.stopping=true
  a.cancel.disabled=true
  jobText(a.name,'Отменяем…')
  try{await call('cancel')}catch(err){
    if(a===activity&&!a.finished){
      a.stopping=false
      a.cancel.disabled=false
      jobText(a.name,heading(a.latest))
    }
    throw err
  }
}
