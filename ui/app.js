'use strict'
const $=s=>document.querySelector(s)
const main=$('main'),modal=$('dialog'),job=$('#job')
const pages={
  home:['Главная','house'],versions:['Версии игры','layers'],discover:['Modrinth','package-open'],servers:['Серверы','server'],worlds:['Мой сервер','users'],
  profile:['Профиль и скины','shirt'],settings:['Настройки','settings-2'],about:['О лаунчере','info']
}
let state,page='home',filter='all',query='',toastTimer
const escapeMap={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>escapeMap[x])
const ico=(name,size=17)=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="--is:${size}px">${icons[name]||''}</svg>`
const mark=`<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path fill="#78f398" d="M32 3 60 18 32 33 4 18Z"/><path fill="#42e66c" d="M4 21 30 35v27L4 47Z"/><path fill="#21a654" d="m34 35 26-14v10L43 40v5l14-8v10L34 60Z"/></svg>`
const art=(id,style='')=>`<span class="art ${id} ${style}"><img src="assets/${id}.png" alt=""></span>`
const avatar=(name=state.player)=>{
  const skin=state.skins.find(x=>x.name===name)
  return skin?`<span class="avatar"><img src="${skin.src}" alt=""><img src="${skin.src}" alt=""></span>`:'<img class="avatar" src="assets/explorer.png" alt="">'
}
const btn=(act,label,icon='',cls='',id='',off=false)=>`<button type="button" class="btn ${cls}" data-act="${act}" data-id="${esc(id)}" ${off?'disabled':''}>${icon?ico(icon):''}${esc(label)}</button>`
const ib=(act,label,icon,id='',style='iconbtn',off=false)=>`<button type="button" title="${esc(label)}" aria-label="${esc(label)}" data-act="${act}" data-id="${esc(id)}" class="${style}" ${off?'disabled':''}>${ico(icon,16)}</button>`
const arrow=`<span class="arrow">${ico('arrow-up-right',15)}</span>`
const shortDate=d=>new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month:'short'})
const date=d=>new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'}).replace(/\s*г\.$/,'')
const hint=(text,warn=false)=>`<div class="hint ${warn?'warn':''}">${ico(warn?'triangle-alert':'info',18)}<span>${text}</span></div>`
const section=s=>`<h2 class="section">${s}</h2>`
const tag=(s,cls='')=>`<span class="tag ${cls}">${esc(s)}</span>`
const tagOffline=tag('Offline','mono')
const link=(act,label,icon='chevron-right')=>`<button type="button" class="link" data-act="${act}">${label}${ico(icon,14)}</button>`
const title=(right='')=>`<div class="title"><h1>${pages[page][0]}</h1>${right}</div>`
const locked=()=>!!state.game||!!state.busy
const pick=(type,id)=>state[type].find(x=>x.id===id)
const readyText={starting:'Запуск…',ready:'Работает',stopping:'Сохранение…'}
const modeText={survival:'Выживание',creative:'Творчество',adventure:'Приключение'}
const diffText={peaceful:'Мирная',easy:'Лёгкая',normal:'Нормальная',hard:'Сложная'}
const opts=(choices,selected)=>Object.entries(choices).map(([v,t])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(t)}</option>`).join('')
const versions=(v=state.version)=>opts(Object.fromEntries(state.versions.map(x=>[x.id,x.id+(x.installed?'  •  установлена':'')])),v)
const nav=k=>`<button class="nav" data-act="${k}">${ico(pages[k][1])}${pages[k][0]}${k==='worlds'?'<span id="onlineDot" class="dot end" hidden></span>':''}${k==='versions'?'<span class="nav-progress end" hidden></span>':''}${k==='discover'?'<span class="mods-progress end" hidden></span>':''}</button>`
function chromeUI(){
  if(!$('#navPanel')){
    $('#top').innerHTML=`${mark} Blockverse Friends <div class="win">${ib('min','Свернуть','minus','','')}${ib('max','Развернуть или восстановить','square','','')}${ib('close','Закрыть','x','','')}</div>`
    $('aside').innerHTML=`<div id="navPanel" aria-hidden="true"></div><button class="brand" data-act="home">${mark}<div><b>BLOCKVERSE</b><span>FRIENDS</span></div></button>
    <div class="eyebrow">Навигация</div>${['home','versions','discover','servers','worlds'].map(nav).join('')}
    <hr><div class="eyebrow">Система</div>${['profile','settings','about'].map(nav).join('')}
    <button class="account" data-act="profile"></button>`
    observeNav()
  }
  $('#onlineDot').hidden=!state.host
  highlightNav()
  syncMarkup($('.account'),`${avatar()}<span class="stack grow"><b>${esc(state.player)}</b><small>Offline</small></span>${ico('chevron-right',15)}`)
  syncMarkup($('footer'),`<span class="row"><i class="dot"></i>${state.gameStarting?'Запуск Minecraft · '+state.game:state.game?'Игра запущена · '+state.game:'Offline'}</span>
    ${state.host?`<button data-act="worlds">${ico('server',13)} Сервер · ${readyText[state.host.status]}</button>`:''}
    <span class="end row">${ico('monitor',14)} Windows x64</span><span class="row">${ico('cpu',14)} Friends v1.8.1</span>`)
}
function tile(act,image,name,desc,eyebrow='',extra='',id=''){
  return `<button class="tile card ${extra}" data-act="${act}" data-id="${esc(id)}">${art(image,eyebrow?'sm':'')}<span class="stack grow">${eyebrow?`<span class="label">${esc(eyebrow)}</span>`:''}<strong>${esc(name)}</strong><small>${esc(desc)}</small></span>${arrow}</button>`
}
function home(){
  const v=pick('versions',state.version)
  const active=activeProfile()
  const waiting=state.gameStarting||state.busy&&!state.game
  const playIcon=waiting?'loader-circle':state.game?'gamepad-2':'play'
  const server=state.servers[0],world=pick('worlds',state.host?.id)||state.worlds[0]
  const stateText=v.installed?'Установлена':v.local?'Есть на ПК':'Релиз'
  const busyLabel=['content','install'].includes(state.busy?.kind)?(state.busy.kind==='install'&&state.busy.verified?'ПРОВЕРКА':'УСТАНОВКА'):
    state.busy?.kind==='refresh'?'ОБНОВЛЕНИЕ':'ПОДГОТОВКА'
  return title(`<span class="row date">${ico('calendar-days',16)}${date(Date.now())}</span>`)+`
  <div class="dashboard">
    <div class="hero-block">
      <section class="hero">
        <span class="hero-tag">${ico(active?'package-open':'box',13)} ${esc(loaderCaption(active))}</span>
        <div><div class="hero-word">MINECRAFT</div><div class="edition">JAVA EDITION</div></div>
        <button class="btn play ${waiting?'waiting':''}" data-act="${active?'playProfile':'play'}" data-id="${active?.id||''}" ${locked()?'disabled':''}>${ico(playIcon,20)}<span>${state.gameStarting?'ЗАПУСК':state.game?'В ИГРЕ':state.busy?busyLabel:'ИГРАТЬ'}</span></button>
        <div class="row location">${ico('earth',13)} ГОРНАЯ ДОЛИНА</div>
      </section>
      <div class="choice">${art(active?'crate':'meadow')}<div class="stack grow"><span class="label">${active?'Профиль игры':'Выбранная версия'}</span>
        <div class="row"><h2 class="choice-name">${active?esc(active.title):'Minecraft '+v.id}</h2>${tag(active?(isInstalled(v,active)?'Установлена':'Профиль'):stateText)}</div>
        <small>${active?'Minecraft '+v.id+'　·　'+loaderTitle[active.loader]+' '+esc(active.loaderVersion):'Java Edition　·　Vanilla'}</small></div>
        ${active?btn('library','Библиотека','package-open','',active.id):btn('versions','Сменить версию','sliders-horizontal')}</div>
    </div>
    <div class="rail">
      <button class="stat" data-act="profile">${avatar()}<span class="stack grow"><b>${esc(state.player)}</b><small>Локальный профиль</small></span>${tagOffline}${ico('chevron-right',14)}</button>
      <button class="stat amber" data-act="${state.host?'worlds':'settings'}">
        <span class="stat-icon">${ico(state.host?'radio':'memory-stick',19)}</span>
        <span class="stack grow"><span class="label">${state.host?'Мой сервер':'Параметры игры'}</span>
        <b>${state.host?readyText[state.host.status]:state.ram+' ГБ памяти'}</b>
        <small>${state.host?esc(world?.name):'Автоустановка Java'}</small></span>${ico('chevron-right',14)}
      </button>
      <div class="card recent"><div class="between"><h3><span class="blue">${ico('layers',16)}</span>Последние версии</h3>${ib('refresh','Обновить каталог','refresh-cw','','dim',!!state.busy)}</div>
        ${state.versions.slice(0,3).map((entry,i)=>`<button class="flat" data-act="select" data-id="${entry.id}" title="Выбрать Minecraft ${entry.id}">${ico('box',15)}<b>${entry.id}</b>${!i?tag('Последняя'):''}<small class="end">${shortDate(entry.releaseTime)}</small></button>`).join('')}
        <div class="between base"><span>${state.versions.length} релизов</span>${link('versions','Все версии')}</div>
      </div>
    </div>
  </div>
  ${section('Игра с друзьями')}
  <div class="pair">
    ${server?tile('join','nodes',server.name,server.address,'Войти · '+server.version,'t-1',server.id):tile('editServer','nodes','Добавить сервер','Сохраните адрес для быстрого входа','Избранное','t-1')}
    ${world?tile('worlds','crate',world.name,world.bind+':'+world.port,'Мой сервер · '+world.version,'t-2'):tile('editWorld','crate','Создать сервер','Пригласите друзей в свой мир','Интернет или LAN','t-2')}
  </div>
  ${section('Быстрый доступ')}
  <div class="quick">${tile('profile','crystals','Скины','Ник и внешний вид') + tile('versions','meadow','Установка','Версии Minecraft') + tile('discover','crate','Modrinth','Моды, сборки и шейдеры')}</div>`
}
function versionsPage(){
  return title('<div class="row">'+ib('refresh','Обновить каталог','refresh-cw','','iconbtn',!!state.busy)+btn('install','Установить версию','plus','primary',state.version,locked())+'</div>')+`
  <div class="toolbar">
    <div class="tabbar">${[['all','Все версии'],['ready','Установлены'],['local','Есть на ПК']].map(([key,t])=>`<button data-act="filter" data-id="${key}" class="${key===filter?'on':''}">${t}</button>`).join('')}</div>
    <label class="search">${ico('search')}<input type="search" id="search" placeholder="Версия или загрузчик" aria-label="Версия или загрузчик" value="${esc(query)}"></label>
  </div>
  <div class="list" id="versions">${versionList()}</div>`
}
function serversPage(){
  return title('<div class="row">'+btn('importServers','Импорт servers.dat','download')+btn('editServer','Добавить сервер','plus','primary')+'</div>')+`<div class="column">
    ${guestPanel()}
    ${state.servers.length?`<div class="list">${state.servers.map(s=>`<div class="item">${art('nodes','sm')}
      <div class="stack grow"><h3>${esc(s.name)}</h3><span class="sub">${esc(s.address)}　·　${s.version}${activeProfile()?.version===s.version?'　·　'+esc(activeProfile().title):'　·　Vanilla'}</span></div>
      <div class="row actions">${ib('copy','Копировать адрес','copy',s.id)}${ib('editServer','Изменить','pencil',s.id)}${ib('removeServer','Удалить','trash-2',s.id,'iconbtn danger')}
      ${btn('join','Войти','play','primary filled',s.id,locked())}</div></div>`).join('')}</div>`:
    `<div class="card empty">${art('nodes','lg')}<h2>Ваши серверы</h2><p>Добавьте адрес и версию игры. Кнопка «Войти» установит нужные файлы и запустит Minecraft сразу с этим адресом.</p>${btn('editServer','Добавить первый адрес','plus')}</div>`}
    ${hint('Офлайн-профиль подходит для серверов, которые разрешают вход без проверки Microsoft. Для входа используйте тот же ник и ту же версию, что указал хозяин мира.')}
    ${tile('worlds','crate','Мой сервер','Создайте мир или запустите сохранённый сервер')}
  </div>`
}
function worldsPage(){
  const active=state.host
  return title(btn('editWorld','Создать сервер','plus','primary'))+`<div class="column">
    ${state.worlds.length?state.worlds.map(w=>{
      const running=active?.id===w.id,addr=w.bind+':'+w.port
      return `<div class="card column">
        <div class="row">${art('crate')}<div class="stack grow"><div class="row"><h2 class="wrap">${esc(w.name)}</h2>${running?tag(readyText[active.status]):tag('Остановлен','grey')}</div>
        <span class="sub">Minecraft ${w.version} · ${w.fabric?'Fabric':'Vanilla'} · ${modeText[w.mode]} · ${diffText[w.difficulty]}</span></div>
        <div class="row">${ib('worldFolder','Открыть папку мира','folder-open',w.id)}${ib('editWorld','Настроить','pencil',w.id,'iconbtn',running)}${ib('removeWorld','Убрать из списка','trash-2',w.id,'iconbtn danger',running)}</div></div>
        <div class="row"><div class="stack grow"><span class="label">${w.bind==='127.0.0.1'?'Для входа с этого ПК':'Адрес в частной сети'}</span><span class="row"><b class="sub" style="font:15px var(--mono);color:var(--blue)">${esc(addr)}</b>${ib('copyWorld','Копировать адрес для ручного входа','copy',w.id,'dim')}</span></div>
        <div class="row actions">${running?btn('stop','Остановить','square','danger',w.id,active.status==='stopping')+btn('enter','Войти','play','primary filled',w.id,active.status!=='ready'||locked()):btn('host','Запустить сервер','power','primary',w.id,!!active||!!state.busy)}</div></div>
        ${hostPanel(w,running&&active.status==='ready')}
        <p class="sub wrap">Разрешены ники　·　${esc([...new Set([state.player,...w.friends])].join(', '))}</p></div>`
    }).join(''):`<div class="card empty">${art('crate','lg')}<h2>Мир для своей компании</h2><p>Выберите версию и режим, добавьте ники друзей. Сервер будет работать на вашем компьютере, пока лаунчер открыт.</p>${btn('editWorld','Настроить первый мир','plus')}</div>`}
    ${active||state.logs.length?`<h3>Журнал сервера</h3><pre class="log">${esc(state.logs.join('\n'))}</pre>`:''}
    ${hint('Для одного адреса на все запуски включите Minekube. Друзья могут сохранить его в списке серверов Minecraft Java. В Offline ник можно подменить. Подтверждайте только те подключения, которых ждёте.')}
    ${hint('Для игры с модами установите их в профиль Fabric в Modrinth и выберите его в настройках мира. Перед сменой модов сохраните копию мира.')}
  </div>`
}


