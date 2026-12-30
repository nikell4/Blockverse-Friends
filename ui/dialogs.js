'use strict'
function profilePage(){
  const me=state.skins.find(s=>s.name===state.player), friends=state.skins.filter(s=>s!==me)
  return title(tagOffline)+`<div class="split">
    <div class="card column">
      <div class="profile-art">${me?'<canvas width="16" height="32" class="figure" aria-label="Предпросмотр скина"></canvas>':avatar()}</div>
      <div class="between"><h2>${esc(state.player)}</h2>${tag('Локальный профиль')}</div>
      <form class="column" id="nickname"><label>Ник в игре<input name="player" maxlength="16" minlength="3" required pattern="[A-Za-z0-9_]{3,16}" autocomplete="off" value="${esc(state.player)}"></label>
      <small>От 3 до 16 символов. Латинские буквы, цифры и знак _. Другой ник создаёт новую личность на офлайн-сервере. Инвентарь связан с прежним ником.</small>
      <button class="btn primary" ${locked()||state.host?'disabled':''}>${ico('save')}Сохранить ник</button></form>
      ${locked()||state.host?'<small>Изменение ника доступно после выхода из игры и остановки сервера.</small>':''}
    </div>
    <div class="column">
      <div class="card column">
        <div class="row"><span class="green">${ico('shirt',22)}</span><h2>Мой скин</h2></div>
        <p>Выберите PNG размером 64 × 64. Скин применится при следующем запуске игры.</p>
        <div class="row actions">${btn('skin',me?'Заменить PNG':'Выбрать PNG','upload','primary',state.player)}
        ${me?ib('exportSkin','Сохранить PNG','download',state.player)+btn('resetSkin','Сбросить','rotate-ccw','',state.player):''}</div>
        ${me?`<small>Базовая модель · ${me.slot.startsWith('slim')?'узкие руки':'обычные руки'}</small>`:''}
      </div>
      <div class="card column"><h2>Скины друзей</h2>
        <p>Обменяйтесь PNG и добавьте каждый файл под точным ником владельца. Это нужно сделать на каждом компьютере.</p>
        ${friends.map(s=>`<div class="row">${avatar(s.name)}<b class="grow">${esc(s.name)}</b>${ib('skin','Заменить','upload',s.name)}${ib('resetSkin','Убрать','trash-2',s.name)}</div>`).join('')}
        <div class="row">${btn('friend','Добавить скин друга','user-round-plus')}</div>
      </div>
      ${hint('Набор ресурсов действует только на этом ПК. Игра выбирает одну из 18 базовых моделей по нику. У игроков с одной моделью скин совпадёт. Скины с сервера могут иметь приоритет.')}
    </div></div>`
}
function drawSkin(){
  const canvas=main.querySelector('.figure')
  if(!canvas)return
  const me=state.skins.find(s=>s.name===state.player)
  if(!me||canvas.skin===me.src)return
  canvas.skin=me.src
  const image=new Image()
  image.onload=()=>{
    const ctx=canvas.getContext('2d')
    ctx.imageSmoothingEnabled=false
    const paint=(u,v,w,h,x,y)=>ctx.drawImage(image,u,v,w,h,x,y,w,h)
    const arm=me.slot.startsWith('slim')?3:4
    paint(8,8,8,8,4,0);paint(40,8,8,8,4,0)
    paint(20,20,8,12,4,8);paint(20,36,8,12,4,8)
    paint(44,20,arm,12,4-arm,8);paint(44,36,arm,12,4-arm,8)
    paint(36,52,arm,12,12,8);paint(52,52,arm,12,12,8)
    paint(4,20,4,12,4,20);paint(4,36,4,12,4,20)
    paint(20,52,4,12,8,20);paint(4,52,4,12,8,20)
  }
  image.src=me.src
}
function settingsPage(){
  return title()+`<div class="column">
    <div class="card column"><div class="row"><span class="green">${ico('memory-stick',23)}</span><h2>Память для Minecraft</h2><b class="end green" id="ramValue">${state.ram} ГБ</b></div>
      <div><input type="range" id="ram" min="2" max="${state.maxRam}" value="${state.ram}" step="1" aria-label="Память для игры в гигабайтах"><div class="between sub"><span>2 ГБ</span><span>${state.maxRam} ГБ</span></div></div>
      <p>Для обычной игры достаточно 4 ГБ. Серверу дополнительно выделяется до 2 ГБ. Параметр применяется при следующем запуске.</p>
      <div class="row">${btn('saveRam','Сохранить','save','primary')}</div>
    </div>
    <div class="card between motion-setting"><div class="stack grow"><h2>Анимации интерфейса</h2><p class="sub">Переходы между разделами, окна и индикаторы загрузки.</p></div>
      <select aria-label="Анимации интерфейса" id="motionMode">${opts({auto:'Как в Windows',full:'Плавные',off:'Без анимации'},motionMode)}</select></div>
    <div class="card column"><h2>Файлы игры</h2><p>У каждой версии своя папка с мирами, настройками и наборами ресурсов. Установки других лаунчеров остаются без изменений.</p>
      <div class="path">${esc(state.root)}</div>
      <div class="row actions">${btn('openRoot','Все файлы','folder-open')+btn('openGame','Папка '+state.version,'folder')+btn('openLog','Журнал игры','file-text')}</div></div>
    ${hint('Java устанавливается автоматически. Для повторной проверки файлов нажмите «Проверить» рядом с версией в разделе «Версии игры».')}
  </div>`
}
function aboutPage(){
  return title()+`<div class="column"><div class="card column"><div class="row">${mark}<div class="stack"><h2>Blockverse Friends</h2><small>Версия 1.8.1 · Windows x64</small></div></div>
  <p>Независимый лаунчер Minecraft Java Edition для локального профиля и игры с друзьями. Оформление основано на проекте BLOCKVERSE LAUNCHER. Лаунчер не связан с Mojang или Microsoft и не одобрен ими.</p>
  <p>Используйте свою лицензионную копию игры. Игра, Java и сервер загружаются из официальных источников Mojang. Встроенный каталог использует API Modrinth. Это независимая интеграция. За содержимое дополнений отвечают их авторы.</p>
  <div class="row">${link('eula','Лицензионное соглашение Minecraft','external-link')}</div></div>
  <div class="card column"><h2>Как начать</h2>
    <p><b>1. Профиль.</b> Укажите ник и при желании выберите PNG-скин.</p>
    <p><b>2. Игра.</b> Выберите нужный релиз. «Играть» автоматически подготовит недостающие файлы. Для установки без запуска нажмите «Установить».</p>
    <p><b>3. Сервер.</b> В «Мой сервер» укажите ники друзей и включите постоянный адрес Minekube. Запустите мир и отправьте адрес друзьям. Они сохранят его в Minecraft Java через «Сетевая игра» → «Добавить сервер». После запроса нажмите «Впустить» в течение 20 секунд.</p>
    <p><b>4. Выход.</b> Выйдите из Minecraft, затем остановите сервер и дождитесь сохранения мира.</p>
  </div>
  ${hint('Offline не заменяет учётную запись Microsoft для Realms и серверов с обязательной авторизацией.')}
  <p class="sub">Electron · Golos Text · Russo One · Lucide. Лицензии шрифтов и иконок находятся в папке licenses приложения.</p></div>`
}
function openDialog(kind,heading,contents,submit,id='',wide=false){
  modal.className=wide?'wide':''
  modal.innerHTML=`<div class="dialog-title"><h2>${esc(heading)}</h2>${ib('dismiss','Закрыть','x','','')}</div>
    <form class="column" data-kind="${kind}" data-id="${esc(id)}">${contents}
      <div class="error" hidden role="alert"></div>
      <div class="right">${btn('dismiss','Отмена')}<button class="btn ${kind.startsWith('remove')?'danger':'primary'}">${esc(submit)}</button></div>
    </form>`
  modal.showModal()
  modal.querySelector('input:not([type=checkbox]),select')?.focus()
}
function serverDialog(id){
  const s=pick('servers',id)
  openDialog('saveServer',s?'Изменить сервер':'Добавить сервер',`
    <label>Название<input name="name" placeholder="Мир друзей" required maxlength="48" value="${esc(s?.name)}"></label>
    <label>Адрес сервера<input name="address" placeholder="192.168.1.25:25565" required maxlength="260" value="${esc(s?.address)}"><small>Домен или IP. Стандартный порт 25565 можно не указывать.</small></label>
    <label>Версия игры<select name="version">${versions(s?.version)}</select></label>
    ${hint('После сохранения нажмите «Войти». Сервер должен разрешать вход с офлайн-профилем.') }`,'Сохранить',id)
}
function worldProfiles(version,selected=''){
  const profiles=state.instances.filter(i=>i.loader==='fabric'&&i.version===version)
  const choices={'':'Vanilla · без модов',...Object.fromEntries(profiles.map(i=>[i.id,'Modrinth · '+i.title+' · Fabric '+i.loaderVersion])),manual:'Fabric · папка mods'}
  const el=modal.querySelector('[name="fabric"]')
  el.innerHTML=opts(choices,selected)
}
async function worldDialog(id){
  const w=pick('worlds',id),interfaces=await call('interfaces')
  const choices=Object.fromEntries(interfaces.map(x=>[x.address,x.label]))
  openDialog('saveWorld',w?'Настроить сервер':'Создать сервер',`
    <div class="formgrid"><label>Название мира<input name="name" required maxlength="48" placeholder="Наша долина" value="${esc(w?.name)}"></label>
      <label>Версия игры<select name="version" ${w?'disabled':''}>${versions(w?.version)}</select></label>
      <label>Режим игры<select name="mode">${opts(modeText,w?.mode||'survival')}</select></label>
      <label>Сложность<select name="difficulty">${opts(diffText,w?.difficulty||'normal')}</select></label>
    </div>
    <label>Моды сервера<select name="fabric"></select><small>Выберите профиль Fabric из Modrinth для этой версии или ручной режим для серверных JAR. Моды выполняют код на вашем ПК. Используйте проверенные источники.</small></label>
    <div class="formgrid" style="grid-template-columns:2fr 1fr"><label>Сеть<select name="bind">${opts(choices,w?.bind||'127.0.0.1')}</select></label>
      <label>Порт<input type="number" name="port" required min="1" max="65535" value="${w?.port||25565}"></label>
    </div>
    <label>Ники друзей<input name="friends" placeholder="Alex_01, Nova_18" value="${esc(w?.friends.join(', '))}" maxlength="340"><small>Укажите ники из игры. Ваш ник ${esc(state.player)} добавится автоматически. Через Minekube подтверждайте свой вход кнопкой «Это я».</small></label>
    <label class="auto-opt">Адрес для друзей
      <select name="addressMode">${opts({off:'Выключен',minekube:'Постоянный · Minekube',pinggy:'Временный · Pinggy, до 60 минут'},w?.autoShare?(w.provider||'pinggy'):'off')}</select>
      <small>Вход через выбранный сервис открывается при запуске. Minekube сохраняет адрес без часового лимита, загружает Gate (26 МБ) и может показать мир в общем списке. Для Offline есть вход через лобби. Вход друзей подтверждаете вы.</small>
    </label>
    ${w?hint('До смены модов сделайте копию мира. Запуск без нужных модов может повредить сохранение.',true):''}
    ${w?'':`<label class="check"><input name="accept" type="checkbox" required><span>Я принимаю ${link('eula','лицензионное соглашение Minecraft','external-link')}</span></label>`}`,w?'Сохранить':'Создать сервер',id,true)
  worldProfiles(w?.version||state.version,w?.fabric)
}
function removeDialog(id,world){
  const s=pick(world?'worlds':'servers',id)
  openDialog(world?'removeWorld':'removeServer','Убрать из списка?',`<p class="wrap">${esc(s.name)}</p><p>${world?'Запись будет удалена, а папка мира останется в servers/worlds/'+esc(s.id)+'.':'Адрес исчезнет из избранного.'}</p>`,'Убрать',id)
}
function friendDialog(){
  openDialog('friend','Скин друга',`<label>Точный ник друга<input name="name" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]{3,16}" placeholder="Nova_18"></label><p>Выберите PNG 64 × 64, который друг передал вам.</p>`,'Выбрать PNG')
}


