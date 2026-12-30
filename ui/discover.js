'use strict'
icons.sparkle='<path d="m10 3 2.3 6.7L19 12l-6.7 2.3L10 21l-2.3-6.7L1 12l6.7-2.3Z M19 2v6 M16 5h6 M20 17v4 M18 19h4"/>'
icons.puzzle='<path d="M4 4h4a3 3 0 0 1 6 0h4v5a3 3 0 1 1 0 6v5h-5a3 3 0 1 0-6 0H3v-6a3 3 0 0 0 0-6V4Z"/>'
const loaderTitle={fabric:'Fabric',quilt:'Quilt',forge:'Forge',neoforge:'NeoForge',vanilla:'Vanilla'}
const projectTypes={mod:['Моды','puzzle','Мод'],modpack:['Сборки','layers','Сборка'],shader:['Шейдеры','sparkle','Шейдер'],resourcepack:['Ресурспаки','images','Ресурспак']}
const activeProfile=()=>state?.instances?.find(i=>i.id===state.activeInstance)
const profileList=()=>state.instances||[]
const byInstance=id=>profileList().find(i=>i.id===id)
const selectedProfile=()=>byInstance(store.profile)||activeProfile()||profileList()[0]
const store={section:'browse',kind:'mod',query:'',loader:'fabric',version:'',target:'',sort:'downloads',offset:0,
  results:null,error:'',busy:false,last:'',request:0,profile:'',libFilter:'all',libraryQuery:''}
let searchDelay
const compactNumber=n=>new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:1}).format(n)
const fileSize=n=>n<1048576?Math.ceil(n/1024)+' КБ':n>2**30?(n/2**30).toFixed(2).replace('.',',')+' ГБ':mb.format(n/1048576)+' МБ'
function loaderOptions(kind=store.kind){
  if(kind==='modpack')return {any:'Все загрузчики',fabric:'Fabric',neoforge:'NeoForge',forge:'Forge',quilt:'Quilt'}
  if(kind==='shader')return {fabric:'Fabric',neoforge:'NeoForge'}
  return Object.fromEntries(Object.entries(loaderTitle).filter(([k])=>kind==='resourcepack'||k!=='vanilla'))
}
function matchingProfiles(){
  return profileList().filter(i=>i.version===store.version&&i.loader===store.loader)
}
function targetId(){
  const list=matchingProfiles()
  return list.find(i=>i.id===store.target)?.id||list.find(i=>i.id===state.activeInstance)?.id||list.find(i=>!i.pack)?.id||''
}
function syncTarget(force=false){
  const active=activeProfile()
  if(force||!store.version){
    store.version=state.version
    if(store.kind!=='modpack')store.loader=active?.loader||'fabric'
    store.target=active?.id||''
  }
  if(!Object.hasOwn(loaderOptions(),store.loader))store.loader=Object.keys(loaderOptions())[0]
}
function enterDiscover(){
  syncTarget(store.wasVersion!==state.version||store.wasProfile!==state.activeInstance)
  store.wasVersion=state.version
  store.wasProfile=state.activeInstance
  if(store.section==='browse'&&(!store.results||Date.now()-store.loaded>180000||store.last!==searchKey()))loadCatalog()
}
function contentStateChanged(old){
  if(detail?.plan&&modal.open){
    const submit=modal.querySelector('.mr-commit')
    const hint=modal.querySelector('.mr-lock-hint')
    if(submit)submit.disabled=locked()
    if(hint)hint.hidden=!locked()
    if(old?.busy?.kind==='content'&&!state.busy&&!detail.plan.pack)previewChoice(detail).catch(fail)
  }
  if(old?.busy?.kind==='content'&&!state.busy&&activity?.outcome==='done'){
    store.profile=state.activeInstance
    store.libFilter='all';store.libraryQuery=''
    store.target=store.profile
    if(page==='discover'&&store.section==='library')main.scrollTop=0
    if(page==='discover'&&store.section==='browse'){
      store.wasVersion=state.version
      store.wasProfile=state.activeInstance
    }
  }
}
function searchParams(){
  return {kind:store.kind,version:store.version,loader:store.loader,query:store.query.trim(),sort:store.sort,offset:store.offset}
}
function syncCatalogControls(){
  if(page!=='discover'||store.section!=='browse')return
  for(const [id,value] of [['mrSort',store.sort],['mrVersion',store.version],['mrLoader',store.loader]]){
    const node=main.querySelector('#'+id)
    if(node&&node.value!==value)node.value=value
  }
}
const searchKey=()=>JSON.stringify(searchParams())
async function loadCatalog(){
  clearTimeout(searchDelay)
  const sequence=++store.request,params=searchParams()
  store.last=searchKey()
  store.busy=true;store.error=''
  const visible=()=>page==='discover'&&store.section==='browse'
  if(visible()&&main.querySelector('.mr-store'))draw()
  try{
    const data=await call('discover',params)
    if(sequence!==store.request)return
    store.results=data;store.loaded=Date.now()
  }catch(e){
    if(sequence!==store.request)return
    store.error=e.message
    store.results=null
  }
  if(sequence!==store.request)return
  store.busy=false
  if(visible()){
    draw()
    if(motion)main.querySelectorAll('.mr-card').forEach((node,i)=>{
      if(i<8)animateNode(node,[{opacity:.48,transform:'translateY(6px)'},{opacity:1,transform:'none'}],205,{delay:i*16,fill:'backwards'})
    })
  }
}
function newSearch(offset=0){
  store.offset=offset
  main.scrollTop=0
  loadCatalog().catch(fail)
}
function projectIcon(item){
  const type=projectTypes[item.kind]||projectTypes.modpack
  const url=String(item.icon||'')
  const image=url.startsWith('https://cdn.modrinth.com/data/')?`<img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(url)}">`:''
  return `<span class="mr-icon ${type[1]}">${ico(type[1],24)}${image}</span>`
}
document.addEventListener('error',event=>{
  const el=event.target
  if(el instanceof HTMLImageElement&&el.parentElement?.classList.contains('mr-icon'))el.hidden=true
},true)
function discoverPage(){
  const sectionButton=(value,name,icon)=>`<button data-act="mr-section" data-id="${value}" class="${store.section===value?'on':''}" aria-pressed="${store.section===value}">${ico(icon,15)}${name}</button>`
  const right=`<div class="row mr-head"><div class="mr-select">${sectionButton('browse','Каталог','panels-top-left')}${sectionButton('library','Библиотека','folder')}</div>
    ${btn('mr-import','Импорт .mrpack','upload','mr-import','',locked())}</div>`
  return title(right)+(store.section==='library'?libraryView():browseView())
}
function browseView(){
  const category=Object.entries(projectTypes).map(([k,[name,icon]])=>`<button data-act="mr-kind" data-id="${k}" aria-pressed="${store.kind===k}" class="${store.kind===k?'selected':''}">${ico(icon,17)}${name}</button>`).join('')
  const games=state.versions.map(v=>`<option value="${esc(v.id)}" ${v.id===store.version?'selected':''}>${esc(v.id)}</option>`).join('')
  const letter=projectTypes[store.kind][0].toLowerCase()
  return `<div class="mr-store">
    <div class="mr-categories">${category}</div>
    <div class="mr-tools">
      <label class="search">${ico('search')}<input type="search" id="mrQuery" aria-label="Поиск на Modrinth" placeholder="Искать ${letter}…" value="${esc(store.query)}" maxlength="96"></label>
      <label class="mr-pick">${ico('box',16)}<select id="mrVersion" title="Версия Minecraft" aria-label="Версия Minecraft">${games}</select></label>
      <label class="mr-pick">${ico('layers',16)}<select id="mrLoader" aria-label="Загрузчик" title="Загрузчик">${opts(loaderOptions(),store.loader)}</select></label>
      <label class="mr-pick">${ico('list-filter',16)}<select id="mrSort" title="Сортировка" aria-label="Сортировка">${opts({downloads:'Популярные',...(store.query.trim()?{relevance:'По запросу'}:{}),updated:'Обновлённые',newest:'Новые',follows:'Подписчики'},store.sort)}</select></label>
    </div>
    ${catalogResults()}
    </div>`
}
function catalogResults(){
  if(store.busy||!store.results&&!store.error)return `<div class="mr-summary sub" role="status">${ico('loader-circle',15)} Ищем на Modrinth…</div>
    <div class="mr-grid" aria-hidden="true">${Array.from({length:6},()=>'<div class="card mr-placeholder"><i></i><i></i><i></i></div>').join('')}</div>`
  if(store.error)return `<div class="card empty mr-empty">${ico('wifi',31)}<h2>Не удалось загрузить каталог</h2><p>${esc(store.error)}</p><div class="row">${btn('mr-retry','Повторить','refresh-cw','primary')+btn('library','Библиотека','folder')}</div></div>`
  const data=store.results
  const count=Math.min(9900,data.total)
  const end=data.offset+data.pageSize
  const pager=`<div class="mr-pager">${ib('mr-page','Назад','chevron-left',String(Math.max(0,data.offset-data.pageSize)),'dim',data.offset===0)}<span>${Math.floor(data.offset/data.pageSize)+1} / ${Math.max(1,Math.ceil(count/data.pageSize))}</span>${ib('mr-page','Далее','chevron-right',String(end),'dim',end>=count)}</div>`
  const hintLine=store.kind==='shader'?'Iris и его зависимости добавятся автоматически':store.kind==='modpack'?'Для каждой сборки создаётся отдельный профиль':'Minecraft '+store.version+'　·　'+loaderTitle[store.loader]
  const section=`<div class="mr-summary"><span>${files.format(data.total)} ${plural(data.total,'проект','проекта','проектов')}</span><span class="mr-context">${esc(hintLine)}</span>${pager}</div>`
  if(!data.hits.length)return `<div class="card empty mr-empty">${ico('search',28)}<h2>Ничего не найдено</h2><p>Попробуйте другое название, версию Minecraft или загрузчик.</p>${btn('mr-reset','Сбросить фильтры','rotate-ccw')}</div>`
  return section+`<div class="mr-grid">${data.hits.map(projectCard).join('')}</div><div class="mr-end">${pager}</div>`
}
function plural(n,one,few,many){
  if(n%100>=11&&n%100<=19)return many
  if(n%10===1)return one
  return n%10>=2&&n%10<=4?few:many
}
function projectCard(item){
  const installed=item.kind==='modpack'?profileList().find(i=>i.pack?.project===item.project&&i.version===store.version):
    byInstance(targetId())?.items.find(i=>i.project===item.project)
  const running=state.busy?.kind==='content'&&state.busy.project===item.project
  const value=running?'Установка':installed?'Установлено':'Установить'
  const linked=installed?ico('circle-check',15):ico(running?'loader-circle':'plus',16)
  return `<article class="card mr-card">
    <button class="mr-overview" data-act="mr-detail" data-id="${esc(item.project)}" title="${esc(item.title)}">
      ${projectIcon(item)}
      <span class="stack"><strong>${esc(item.title)}</strong><small>${esc(item.author||'Modrinth')}</small></span>
    </button>
    <p class="mr-desc" lang="en">${esc(item.description)}</p>
    <div class="between mr-meta"><span class="mr-amount" title="${files.format(item.downloads)} скачиваний">${ico('download',14)}${compactNumber(item.downloads)}</span>
    <button class="mr-get ${installed?'done':''} ${running?'running':''}" data-act="${running?'expandJob':'mr-detail'}" data-id="${esc(item.project)}">${linked}${value}</button></div></article>`
}
function libraryView(){
  const current=selectedProfile()
  if(!current)return `<div class="card empty mr-empty">${art('crate','lg')}<h2>В библиотеке пока ничего нет</h2><p>Выберите мод или готовую сборку. Лаунчер создаст отдельный профиль с собственными мирами и настройками.</p>${btn('mr-section','Открыть каталог','package-open','primary','browse')}</div>`
  const active=state.activeInstance===current.id
  const count=current.items.length
  const choices=Object.fromEntries(profileList().map(i=>[i.id,i.title.includes(i.version)?i.title:i.title+'  ·  '+i.version]))
  const modLink=current.pack?.project?ib('mr-open','Страница сборки на Modrinth','external-link',current.pack.project,'dim'):''
  return `<div class="mr-library column">
    <div class="mr-profilebar"><label class="mr-pick grow">${ico('layers',16)}<select id="mrProfile" aria-label="Профиль игры">${opts(choices,current.id)}</select></label>
      ${ib('mr-rename','Переименовать профиль','pencil',current.id)+ib('mr-folder','Открыть папку профиля','folder-open',current.id)}
      ${btn('mr-vanilla','Вернуться к Vanilla','box','','',!state.activeInstance||!!state.busy)}
      ${ib('mr-forget','Убрать профиль из библиотеки','trash-2',current.id,'iconbtn danger',locked())}
    </div>
    <div class="mr-profile-card card">
      <div class="stack grow"><div class="row">${tag(active?'Выбран на главной':current.pack?'Сборка':'Профиль игры')}${modLink}</div>
        <h2 title="${esc(current.title)}">${esc(current.title)}</h2>
        <small>Minecraft ${esc(current.version)}　·　${loaderTitle[current.loader]} ${esc(current.loaderVersion)}　·　${count} ${plural(count,'файл','файла','файлов')}</small>
      </div>
      <div class="row">${active?'':btn('mr-choose','Выбрать','check','',current.id,!!state.busy)}
        ${btn('playProfile','Играть','play','primary filled',current.id,locked())}</div>
    </div>
    <div class="mr-libtools">
      <label class="search grow">${ico('search')}<input id="mrLibraryQuery" type="search" aria-label="Найти в профиле" placeholder="Найти в профиле…" value="${esc(store.libraryQuery)}"></label>
      <select id="mrFilter" aria-label="Тип дополнения">${opts({all:'Все дополнения',mod:'Моды',shader:'Шейдеры',resourcepack:'Ресурспаки'},store.libFilter)}</select>
      ${btn('mr-more','Добавить','plus','',current.id)}
    </div>
    <div class="list" id="mrItems">${libraryRows(current)}</div>
  </div>`
}
function libraryRows(current){
  const term=store.libraryQuery.trim().toLowerCase()
  return current.items.filter(i=>(store.libFilter==='all'||i.kind===store.libFilter)&&(i.title+' '+i.rel).toLowerCase().includes(term))
    .map(item=>{
      const id=item.id
      const toggle=item.kind==='mod'?btn('mr-toggle',item.disabled?'Включить':'Отключить',item.disabled?'power':'minus','',id,locked()):
        btn('mr-use',item.applied?'Отключить':'Применить',item.applied?'check':'plus',item.applied?'green':'',id,locked())
      const details=item.bundled?tag('В сборке','mono'):item.reason?tag('Зависимость','blue'):''
      return `<div class="item mr-file ${item.disabled?'disabled':''}">
        ${projectIcon(item)}<div class="stack grow"><div class="row"><h3 title="${esc(item.rel)}">${esc(item.title)}</h3>${details}</div>
        <small>${[projectTypes[item.kind][2],item.number,fileSize(item.size),item.disabled?'Отключён':''].filter(Boolean).map(esc).join('　·　')}</small></div>
        <div class="row">${item.project?ib('mr-open','Открыть на Modrinth','external-link',item.project,'dim'):''}
        ${toggle}${item.bundled?'':ib('mr-update','Проверить обновления и выбрать выпуск','refresh-cw',id,'iconbtn',locked())+ib('mr-remove','Убрать из профиля','trash-2',id,'iconbtn danger',locked())}</div></div>`
    }).join('')||'<div class="card empty"><p>В этом профиле нет подходящих дополнений.</p></div>'
}
