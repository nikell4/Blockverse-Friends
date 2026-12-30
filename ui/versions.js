'use strict'
const editionTypes=['vanilla','fabric','forge','neoforge','quilt']
const editionNotes={
  vanilla:'Обычная Minecraft Java без загрузчика модов.',
  fabric:'Для модов Fabric. Fabric API можно добавить отдельно через Modrinth.',
  forge:'Для модов Forge. Лаунчер запустит официальный установщик Forge.',
  neoforge:'Для модов NeoForge. Лаунчер запустит официальный установщик NeoForge.',
  quilt:'Для модов Quilt. Дополнения можно выбрать в разделе Modrinth.'
}
const editionPaths={
  vanilla:'M3 7 12 2l9 5-9 5z M3 7v10l9 5 9-5V7M12 12v10',
  fabric:'M8 3h10l3 3-3 3v10l-3 2H5L2 18 8 9 5 6z M8 9h10M7 11l11 5M5 14l11 5M4 17l8 4',
  forge:'M2 5h20v5l-6 3v3l4 2v2H6v-2l4-2v-3L5 11z M3 7h17 M10 13h6',
  neoforge:'M3 3l6 4h6l6-4-2 9 2 3-9 6-9-6 2-3z M7 12l2 2m8-2-2 2m-4 3h2',
  quilt:'M3 3h18v18H3z M3 12l9-9 9 9-9 9z M3 3l18 18M3 21 21 3'
}
function editionIcon(loader,size=18){
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8" aria-hidden="true"><path d="${editionPaths[loader]}"/></svg>`
}
function loaderCaption(profile){
  return profile?.loader&&profile.loader!=='vanilla'?loaderTitle[profile.loader]+' '+(profile.loaderVersion||''):'Vanilla'
}
function isInstalled(v,profile){
  return profile?state.installedProfiles?.includes(profile.id):v.installed
}
function profileDescription(profile){
  const count=profile.items.filter(item=>item.kind==='mod'&&!item.disabled).length
  const mods=count?count+' '+plural(count,'мод','мода','модов'):'Без модов'
  const generated=profile.origin==='versions'&&profile.title===loaderTitle[profile.loader]+' • '+profile.version
  return generated?mods:profile.title+' · '+mods
}
function versionList(){
  const rows=[]
  const match=query.trim().toLowerCase().split(/\s+/)
  for(const v of state.versions){
    const profiles=profileList().filter(p=>p.version===v.id)
    for(const profile of [...profiles,null]){
      const loader=profile?.loader||'vanilla',label=loaderCaption(profile)
      const installed=isInstalled(v,profile)
      if(filter==='ready'&&!installed||filter==='local'&&(!v.local||profile))continue
      const terms=(v.id+' '+label+' '+(profile?.title||'')).toLowerCase()
      if(!match.every(term=>terms.includes(term)))continue
      const current=profile?state.activeInstance===profile.id:v.id===state.version&&!state.activeInstance
      const key=profile?.id||v.id,b=state.busy
      const active=b?.version===v.id&&['install','play','join','enter'].includes(b.kind)&&
        (profile?b.instance===key:!b.instance||!profiles.some(p=>p.id===b.instance))
      const description=profile?profileDescription(profile):date(v.releaseTime)
      const status=installed?'Установлена':profile?'Нужна установка':v.local?'Есть на ПК':''
      const action=profile?
        btn('checkProfile',installed?'Проверить':'Установить',installed?'shield-check':'download','',key,locked()):
        btn('install',installed?'Загрузчик':'Установить',installed?'sliders-horizontal':'download','',v.id,locked())
      rows.push(`<div class="item version-row ${current?'selected':''} ${active?'working':''}" data-version="${v.id}" data-variant="${esc(key)}">
        ${art(profile?'crate':'meadow','sm')}<div class="stack grow">
          <div class="row version-meta"><h3>${v.id}</h3><span class="loader-label ed-${loader}">${editionIcon(loader,14)}${esc(label)}</span></div>
          <small title="${esc(description)}">${status?`<b class="${installed?'ready-text':''}">${status}</b> · `:''}${esc(description)}</small>
        </div>
        <div class="row actions">${btn(profile?'selectProfile':'select',current?'Выбрана':'Выбрать',current?'check':'',current?'green':'',key,current||!!state.busy)}
          ${active?`<button type="button" data-act="expandJob" class="btn working-btn" title="Показать ход операции" aria-controls="job">${ico('loader-circle')}<span class="inline-percent">${Math.floor(b.percent)}%</span></button>`:action}
          ${btn(profile?'playProfile':'play','Играть','play','primary filled',key,locked())}</div>
        ${active?'<div class="row-progress" aria-hidden="true"><i></i></div>':''}</div>`)
    }
  }
  return rows.join('')||`<div class="card empty">${art('meadow')}<h2>Нет подходящих версий</h2>${btn('filter','Показать все','layers','','all')}</div>`
}
function installParams(form){
  if(form.dataset.loaded!=='yes')return null
  const {game,loader,build}=form.elements
  return {version:game.value,loader:loader.value,loaderVersion:build.value}
}
function versionDialog(selected){
  openDialog('version-install','Установка Minecraft',`
    <label>Версия игры<select name="game">${opts(Object.fromEntries(state.versions.map(v=>[v.id,'Minecraft '+v.id])),selected)}</select></label>
    <fieldset class="loader-pick"><legend>Загрузчик</legend>
      ${editionTypes.map(type=>`<label class="ed-${type}"><input type="radio" name="loader" value="${type}" ${type==='vanilla'?'checked':''}>
        <span>${editionIcon(type,24)}${loaderTitle[type]}</span><i hidden>${ico('check',12)}</i></label>`).join('')}
    </fieldset>
    <div class="loader-description sub"></div>
    <label class="build-pick" hidden>Версия загрузчика<select name="build"></select></label>
    <div class="build-summary" role="status" aria-live="polite"></div>
    <small>Миры и моды разных профилей хранятся отдельно. После установки профиль будет выбран на главной.</small>
    `,'Установить','',true)
  const form=modal.querySelector('form')
  const {game,loader,build}=form.elements
  const submit=form.querySelector('.right button:not([type])')
  const summary=form.querySelector('.build-summary')
  const buildField=form.querySelector('.build-pick')
  const error=form.querySelector('.error')
  let serial=0
  function preview(){
    const type=loader.value,version=game.value
    const vanilla=type==='vanilla'
    const existing=vanilla?null:profileList().find(i=>i.origin==='versions'&&i.loader===type&&i.version===version&&i.loaderVersion===build.value)
    const ready=vanilla?pick('versions',version).installed:!!existing&&isInstalled(null,existing)
    const text=vanilla?'Vanilla':loaderTitle[type]+' '+build.value
    form.dataset.loaded='yes'
    submit.disabled=locked()
    submit.textContent=ready?'Проверить и выбрать':'Установить'
    summary.innerHTML=`<span class="stack grow"><b>Minecraft ${esc(version)}</b><small>${esc(text)}</small></span>${ready?tag('Установлена'):tag('Новая установка','blue')}`
  }
  async function update(){
    const token=++serial,version=game.value,type=loader.value
    for(const option of loader){
      const cached=profileList().filter(p=>p.version===version&&p.loader===option.value&&isInstalled(null,p))
      const captions=cached.map(loaderCaption)
      if(option.value==='vanilla'&&pick('versions',version).installed)captions.push('Vanilla')
      const label=option.closest('label')
      label.querySelector('i').hidden=!captions.length
      label.title=captions.length?'Уже установлено · '+[...new Set(captions)].join(', '):loaderTitle[option.value]
      option.setAttribute('aria-label',label.title)
    }
    error.hidden=true
    form.dataset.loaded='no'
    form.querySelector('.loader-description').textContent=editionNotes[type]
    buildField.hidden=type==='vanilla'
    build.disabled=true
    build.replaceChildren()
    if(type==='vanilla')return preview()
    submit.disabled=true
    submit.textContent='Установить'
    build.innerHTML='<option>Загрузка…</option>'
    summary.innerHTML=ico('loader-circle',18)+'<span>Ищем выпуски '+loaderTitle[type]+' для '+esc(version)+'…</span>'
    try{
      const releases=await call('loaderReleases',{version,loader:type})
      if(!form.isConnected||token!==serial)return
      const known=profileList().filter(i=>i.version===version&&i.loader===type&&i.origin==='versions'&&isInstalled(null,i))
      const builds=releases.map((v,i)=>new Option(v+(i===0?'  ·  по умолчанию':'')+(known.some(p=>p.loaderVersion===v)?'  ·  установлена':''),v))
      build.replaceChildren(...builds)
      build.disabled=false
      preview()
    }catch(e){
      if(!form.isConnected||token!==serial)return
      build.innerHTML='<option>Нет доступных выпусков</option>'
      summary.innerHTML='<span class="grow">Выберите другой загрузчик или версию игры.</span>'+btn('retry-loader','Повторить','refresh-cw')
      error.hidden=false
      error.textContent=e.message
    }
  }
  form.addEventListener('change',e=>e.target===build?preview():update())
  summary.addEventListener('click',e=>{if(e.target.closest('[data-act="retry-loader"]'))update()})
  update()
}
