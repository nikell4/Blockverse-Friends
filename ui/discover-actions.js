'use strict'
let detail=null
const itemInLibrary=id=>selectedProfile()?.items.find(i=>i.id===id)
const scopeOf=(item,instance)=>({project:item.project,kind:item.kind,loader:instance?.loader||store.loader,version:instance?.version||store.version})
function switchSection(section){
  if(page!=='discover'){
    store.section=section
    return go('discover')
  }
  store.section=section
  main.scrollTop=0
  if(section==='browse'){
    syncTarget()
    if(!store.results||searchKey()!==store.last||Date.now()-store.loaded>180000)loadCatalog()
  }
  draw(true)
  enterPage(section==='browse'?-1:1,false)
}
function showLibrary(id){
  store.profile=id||state.activeInstance||store.profile
  store.libFilter='all';store.libraryQuery=''
  switchSection('library')
}
function clearQuery(){
  const field=main.querySelector('#mrQuery')
  if(field)field.value=''
  store.query=''
  if(store.sort==='relevance')store.sort='downloads'
}
function changeKind(kind){
  if(store.kind===kind)return
  store.kind=kind
  clearQuery()
  const allowed=loaderOptions()
  const active=byInstance(store.target)||activeProfile()
  store.loader=kind==='modpack'?'any':Object.hasOwn(allowed,active?.loader)?active.loader:
    Object.hasOwn(allowed,store.loader)?store.loader:Object.keys(allowed)[0]
  newSearch()
}
function messagePanel(message='Подбираем совместимые выпуски…'){
  return `<div class="mr-busy" role="status">${ico('loader-circle',17)}${esc(message)}</div>`
}
function dialogError(error){
  const node=modal.querySelector('.mr-body')
  if(!node)return
  modal.querySelector('.mr-commit').disabled=true
  node.innerHTML=`<div class="mr-problem">${ico('circle-alert',18)}<span>${esc(error.message||error)}</span></div>`
}
function installDialog(item,instance,local=false){
  const ctx=detail={item,local,scope:local?null:scopeOf(item,instance),instance,request:0,plan:null}
  const {kind,project}=item
  modal.className='mr-install'
  modal.innerHTML=`<div class="dialog-title"><h2>${local?'Импорт сборки':'Установка из Modrinth'}</h2>${ib('dismiss','Закрыть','x','','dim')}</div>
    <div class="mr-dialog-item">
      ${projectIcon(item)}
      <div class="stack grow"><h3>${esc(item.title)}</h3><small>${esc([projectTypes[kind][2],item.author,item.downloads?compactNumber(item.downloads)+' скачиваний':''].filter(Boolean).join(' · '))}</small></div>
      ${local?'':ib('mr-open','Страница проекта на Modrinth','external-link',project,'iconbtn')}
    </div>
    ${item.description?`<p class="mr-about">${esc(item.description)}</p>`:''}
    <div class="mr-controls"></div>
    <div class="mr-body">${messagePanel(local?'Выберите файл .mrpack…':undefined)}</div>
    <div class="error" role="alert" hidden></div>
    <div class="mr-trust">${ico('info',15)}<span>Моды выполняют код при запуске игры. Устанавливайте дополнения от авторов, которым доверяете.</span></div>
    <div class="right">${btn('dismiss','Отмена')}${btn('mr-install','Установить','download','primary mr-commit','',true)}</div>`
  modal.showModal()
  return ctx
}
async function showDetails(item,instance=null){
  if(!item)return
  const ctx=installDialog(item,instance)
  try{
    const choices=await call('releases',ctx.scope)
    if(detail!==ctx||!modal.open)return
    if(!choices.length)throw Error('Для Minecraft '+ctx.scope.version+' нет подходящего выпуска с этим загрузчиком. Попробуйте другой фильтр.')
    const {kind,version,loader}=ctx.scope
    const targets=profileList().filter(i=>i.version===version&&i.loader===loader)
    const current=instance?.id||targetId()
    const releases=choices.map(v=>{
      const type=v.type==='release'?'':v.type==='beta'?' · Бета':' · Альфа'
      const marker=v.release===item.release?' · Установлен':''
      const names=kind==='modpack'?v.loaders.map(key=>loaderTitle[key]).filter(Boolean).join(' / '):''
      return `<option value="${esc(v.release)}">${esc(v.number)}${type}${names?' · '+esc(names):''} · ${shortDate(v.date)}${marker}</option>`
    }).join('')
    const names={'':'+ Новый профиль',...Object.fromEntries(targets.map(i=>[i.id,i.title]))}
    modal.querySelector('.mr-controls').innerHTML=`<label>Выпуск для ${version}<select id="mrRelease">${releases}</select></label>
      ${kind==='modpack'?'<div class="mr-isolated">'+ico('layers')+'Отдельный профиль</div>':
      `<label>Куда установить<select id="mrTarget" ${instance?'disabled':''}>${opts(names,current)}</select></label>`}`
    await previewChoice(ctx)
  }catch(e){if(detail===ctx&&modal.open)dialogError(e)}
}
async function previewChoice(ctx){
  const request=++ctx.request
  ctx.plan=null
  modal.querySelector('.mr-commit').disabled=true
  const target=modal.querySelector('#mrTarget')?.value||''
  const release=modal.querySelector('#mrRelease').value
  const pack=ctx.item.kind==='modpack'
  modal.querySelector('.mr-body').innerHTML=messagePanel(pack?'Выбираем выпуск…':'Проверяем зависимости и совместимость…')
  try{
    const plan=pack?await call('selectPack',{...ctx.scope,release,title:ctx.item.title}):
      await call('previewAddon',{...ctx.scope,release,instance:target})
    if(detail!==ctx||ctx.request!==request||!modal.open)return
    ctx.target=target;ctx.release=release
    if(pack)renderPackChoice(ctx,plan)
    else renderPlan(ctx,plan)
  }catch(e){if(detail===ctx&&ctx.request===request&&modal.open)dialogError(e)}
}
function renderPackChoice(ctx,choice){
  ctx.plan=choice
  const body=modal.querySelector('.mr-body')
  body.innerHTML=`<div class="mr-details mr-quick">
    <div><b>Быстрая установка</b><small>Установятся только обязательные файлы. Чтобы посмотреть состав и выбрать дополнительные файлы, откройте полный анализ.</small></div>
    ${btn('mr-analyze','Полный анализ','search')}</div>
    <p class="sub mr-lock-hint" ${locked()?'':'hidden'}>Закройте игру или дождитесь завершения текущей операции.</p>`
  const submit=modal.querySelector('.mr-commit')
  submit.innerHTML=ico('download')+'Установить сразу'
  submit.disabled=locked()
}
async function analyzePack(ctx){
  if(!ctx?.plan?.quick)return
  const request=++ctx.request,{token}=ctx.plan
  ctx.plan=null
  modal.querySelector('.mr-commit').disabled=true
  modal.querySelector('.mr-body').innerHTML=messagePanel('Проверяем состав сборки…')
  try{
    const plan=await call('analyzePack',{token})
    if(detail!==ctx||ctx.request!==request||!modal.open)return
    if(ctx.local){
      modal.querySelector('.mr-dialog-item h3').textContent=plan.title
      modal.querySelector('.mr-dialog-item small').textContent=[plan.number,'Отдельный профиль'].filter(Boolean).join(' · ')
    }
    renderPlan(ctx,plan)
  }catch(e){if(detail===ctx&&ctx.request===request&&modal.open)dialogError(e)}
}
function packTotals(plan,extras){
  const mods=plan.mods+(extras?plan.optionalMods:0)
  const files=plan.count+(extras?plan.optional:0)
  return `${mods} ${plural(mods,'мод','мода','модов')} · ${files} ${plural(files,'файл','файла','файлов')} с учётом настроек`
}
function manifestMarkup(plan){
  if(!plan.manifest.length)return '<div class="mr-pack-stats">Сборка без клиентских файлов</div>'
  return `<details class="mr-manifest" open>
    <summary class="mr-pack-stats">${ico('package-open',16)}<span id="mrPackCount">${packTotals(plan,false)}</span><b>Состав ${ico('chevron-down',15)}</b></summary>
    <div class="mr-file-search row"><label class="search">${ico('search',15)}<input type="search" id="mrPackQuery" aria-label="Поиск по составу сборки" placeholder="Найти мод или файл…" maxlength="96"></label>
    <span class="sub" id="mrFound" aria-live="polite"></span></div>
    <div id="mrContents" tabindex="0" role="region" aria-label="Клиентские файлы сборки"></div>
  </details>`
}
function drawManifest(keep=false){
  const list=modal.querySelector('#mrContents'),plan=detail?.plan
  if(!list||!plan?.pack)return
  const field=modal.querySelector('#mrPackQuery'),term=field.value.trim().toLowerCase()
  const extra=!!modal.querySelector('#mrOptional')?.checked
  const matches=term?plan.manifest.filter(f=>f.path.toLowerCase().includes(term)):plan.manifest
  if(!keep){detail.limit=40;list.scrollTop=0}
  const count=Math.min(detail.limit,matches.length)
  modal.querySelector('#mrFound').textContent=matches.length+' из '+plan.manifest.length
  list.innerHTML=matches.slice(0,count).map(f=>{
    const type=projectTypes[f.kind]
    const icon=type?type[1]:'folder'
    const label=f.kind==='other'?f.path:f.path.slice(f.path.indexOf('/')+1)
    const note=f.optional?`<em>${extra?'Доп.':'Пропуск'}</em>`:''
    return `<div class="row mr-listed${f.optional&&!extra?' skipped':''}" title="${esc(f.path)}">${ico(icon,14)}<span>${esc(label)}</span>${note}<small>${fileSize(f.size)}</small></div>`
  }).join('')||'<span class="sub">Совпадений нет</span>'
  if(count<matches.length)list.insertAdjacentHTML('beforeend',btn('mr-show-files','Показать ещё ('+(matches.length-count)+')','chevron-down','mr-show-files'))
}
function renderPlan(ctx,plan){
  ctx.plan=plan
  const body=modal.querySelector('.mr-body')
  const label=loaderTitle[plan.loader]+(plan.loaderVersion?' '+plan.loaderVersion:'')
  const status=plan.pack?manifestMarkup(plan):
    `<div class="mr-changes">${plan.changes.map((change,i)=>`<div class="row" title="${esc(change.name+' '+change.number)}">${ico(i?'link-2':'box',15)}
      <b>${esc(change.name)}</b>${i?'<small>зависимость</small>':''}
      <span class="end">${esc(change.from&&change.from!==change.number?change.from+' → ':'')}${esc(change.number)}</span></div>`).join('')}</div>`
  const optional=plan.optional?`<label class="check"><input id="mrOptional" type="checkbox">Включить необязательные файлы (${plan.optional}, ${fileSize(plan.optionalSize)})</label>`:''
  const canApply=['shader','resourcepack'].includes(plan.kind)
  const same=!plan.pack&&ctx.target&&byInstance(ctx.target)?.items.find(i=>i.project===ctx.item.project&&i.release===ctx.release)
  const changes=plan.changes.some(c=>c.from&&c.from!==c.number)
  const caption=plan.pack?'Установить сборку':same?'Переустановить':changes?'Применить изменения':'Установить'
  body.innerHTML=`<div class="mr-details">
    <div class="between"><b>${esc(plan.target)}</b><b class="green" id="mrTotal">${fileSize(plan.size)}</b></div>
    <small>Minecraft ${esc(plan.version)} · ${esc(label)}</small>${status}</div>${optional}
    ${canApply?`<label class="check"><input type="checkbox" id="mrApply" ${plan.kind==='resourcepack'||same?.applied?'checked':''}>Применить ${plan.kind==='shader'?'шейдер':'ресурспак'} при следующем запуске</label>`:''}
    ${['forge','neoforge'].includes(plan.loader)?`<p class="sub">При первом запуске будет выполнен официальный установщик ${loaderTitle[plan.loader]} в отдельной папке.</p>`:''}
    <p class="sub mr-lock-hint" ${locked()?'':'hidden'}>Закройте игру или дождитесь завершения текущей операции.</p>`
  const submit=modal.querySelector('.mr-commit')
  if(plan.pack)drawManifest()
  submit.innerHTML=ico('download')+caption
  submit.disabled=locked()
  animateNode(body,[{opacity:.5,transform:'translateY(4px)'},{opacity:1,transform:'none'}],175)
}
async function localPack(){
  if(locked())return
  const ctx=installDialog({kind:'modpack',title:'Сборка из файла'},null,true)
  try{
    const plan=await call('importPack')
    if(!modal.open||ctx!==detail)return
    if(!plan){modal.close();return}
    modal.querySelector('.mr-dialog-item h3').textContent=plan.title
    modal.querySelector('.mr-dialog-item small').textContent='Отдельный профиль'
    renderPackChoice(ctx,plan)
  }catch(e){if(ctx===detail&&modal.open)dialogError(e)}
}
function startContent(){
  if(!detail?.plan||locked())return
  const p={token:detail.plan.token,optional:!!$('#mrOptional')?.checked,activate:!!$('#mrApply')?.checked}
  // The backend consumes the plan synchronously when the job starts.
  detail=null
  modal.close()
  return call('content',p)
}
modal.addEventListener('close',()=>{
  if(!modal.open&&detail){
    detail=null
    call('discardPreview').catch(()=>{})
  }
})
function projectKind(project){
  return detail?.item?.kind||store.results?.hits.find(i=>i.project===project)?.kind||
    selectedProfile()?.items.find(i=>i.project===project)?.kind||'modpack'
}
async function discoverAction(act,id){
  const current=selectedProfile()
  switch(act){
    case 'library':if(activity?.finished)closeActivity();return showLibrary(id)
    case 'playProfile':return call('play',{instance:id})
    case 'mr-section':return switchSection(id)
    case 'mr-kind':return changeKind(id)
    case 'mr-page':return newSearch(Number(id))
    case 'mr-retry':return newSearch(store.offset)
    case 'mr-reset':clearQuery();store.kind='mod';store.sort='downloads';syncTarget(true);return newSearch()
    case 'mr-detail':return showDetails(store.results?.hits.find(i=>i.project===id))
    case 'mr-install':return startContent()
    case 'mr-analyze':return analyzePack(detail)
    case 'mr-show-files':
      if(detail?.plan?.pack){detail.limit+=40;drawManifest(true)}
      return
    case 'mr-import':return localPack()
    case 'mr-open':return call('modPage',{kind:projectKind(id),project:id})
    case 'mr-folder':return call('folder',{type:'instance',instance:id})
    case 'mr-choose':await call('chooseInstance',{instance:id});notify('Профиль выбран на главной');return
    case 'mr-vanilla':await call('chooseInstance',{instance:null});go('home');notify('Выбрана обычная Minecraft');return
    case 'mr-more':
      store.version=current.version;store.loader=current.loader;store.target=id
      store.kind=current.loader==='vanilla'?'resourcepack':'mod';store.offset=0;clearQuery()
      return switchSection('browse')
    case 'mr-update':return showDetails(itemInLibrary(id),current)
    case 'mr-use':case 'mr-toggle':
      if(act==='mr-toggle'&&itemInLibrary(id).bundled&&!itemInLibrary(id).disabled)
        return openDialog('mr-toggle','Отключить мод из сборки?',`<p class="wrap">${esc(itemInLibrary(id).title)}</p><p>Другие моды сборки могут зависеть от него. Если игра перестанет запускаться, включите его обратно в библиотеке.</p>`,'Отключить',id)
      await call('manageAddon',{action:act==='mr-use'?'use':'toggle',instance:current.id,item:id})
      notify('Изменения применятся при следующем запуске игры');return
    case 'mr-rename':
      return openDialog(act,'Название профиля',`<label>Название<input required maxlength="60" name="name" value="${esc(current.title)}"></label>`,'Сохранить',id)
    case 'mr-forget':
      return openDialog(act,'Убрать профиль из библиотеки?',`<p>${esc(current.title)}</p><p>Папка профиля с файлами и мирами останется в <b>instances/${esc(id)}</b>. Её можно открыть через «Настройки» → «Все файлы».</p>`,'Убрать',id)
    case 'mr-remove':
      return openDialog(act,'Убрать дополнение?',`<p class="wrap">${esc(itemInLibrary(id).title)}</p><p>Лаунчер перенесёт файл в папку removed. Общие зависимости сохранятся.</p>`,'Убрать',id)
  }
}
async function submitDiscover(kind,id,data){
  const action={'mr-rename':'rename','mr-forget':'forget','mr-remove':'remove','mr-toggle':'toggle'}[kind]
  await call('manageAddon',{action,instance:['remove','toggle'].includes(action)?selectedProfile().id:id,item:id,name:data.name})
  modal.close()
  if(action==='forget')showLibrary('')
  notify({rename:'Профиль переименован',remove:'Дополнение убрано',toggle:'Мод отключён',forget:'Профиль убран из библиотеки'}[action])
}
document.addEventListener('input',e=>{
  if(e.target.id==='mrPackQuery')drawManifest()
  if(e.target.id==='mrQuery'){
    if(!store.query.trim()&&e.target.value.trim()&&store.sort==='downloads')store.sort='relevance'
    if(!e.target.value.trim()&&store.sort==='relevance')store.sort='downloads'
    store.query=e.target.value
    store.offset=0
    store.request++
    clearTimeout(searchDelay)
    searchDelay=setTimeout(()=>loadCatalog().catch(fail),335)
  }
  if(e.target.id==='mrLibraryQuery'){
    store.libraryQuery=e.target.value
    resetMarkup(main.firstElementChild)
    $('#mrItems').innerHTML=libraryRows(selectedProfile())
  }
})
document.addEventListener('keydown',e=>{
  if(e.target.id==='mrQuery'&&e.key==='Enter'){
    e.preventDefault()
    newSearch()
  }
})
document.addEventListener('change',e=>{
  const {id,value}=e.target
  if(['mrVersion','mrLoader','mrSort'].includes(id)){
    const field={mrVersion:'version',mrLoader:'loader',mrSort:'sort'}[id]
    store[field]=value
    if(field!=='sort')store.target=''
    newSearch()
  }
  if(id==='mrProfile')showLibrary(value)
  if(id==='mrFilter'){store.libFilter=value;draw()}
  if(['mrRelease','mrTarget'].includes(id)&&detail)previewChoice(detail).catch(fail)
  if(id==='mrOptional'&&detail?.plan){
    const extras=e.target.checked
    $('#mrTotal').textContent=fileSize(detail.plan.size+(extras?detail.plan.optionalSize:0))
    if($('#mrPackCount'))$('#mrPackCount').textContent=packTotals(detail.plan,extras)
    drawManifest(true)
  }
})
