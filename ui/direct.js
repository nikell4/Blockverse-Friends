'use strict'
function directPanel(w,ready,friends){
  const current=state.direct
  if(!current||current.world!==w.id){
    const error=ready&&state.host?.id===w.id?state.host.addressError:''
    const enabled=w.autoShare===true
    const fixed=enabled&&w.provider==='minekube'
    const title=error?'Адрес недоступен':fixed?'Постоянный адрес включён':enabled?'Временный адрес · Pinggy':'Постоянный адрес · Minekube'
    const note=!friends.length?'Добавьте ники друзей в настройках мира.':enabled?
      (fixed?'При запуске мир откроется по тому же адресу Minekube. Часового лимита нет.':'При запуске Pinggy выдаст новый адрес на 60 минут. Для постоянного адреса отключите этот режим.'):
      'Бесплатно, без часового лимита. Лаунчер загрузит Gate (26 МБ). Трафик пройдёт через Minekube, мир может появиться в публичном списке.'
    const buttons=enabled?
      ((ready?btn(fixed?'ip-permanent':'ip-auto-on',fixed?'Повторить':error?'Новый адрес':'Получить адрес','globe','primary',w.id,!friends.length):'')+
        btn('ip-auto-off','Отключить','','',w.id)):
      (btn('ip-permanent','Включить','globe','primary',w.id,!friends.length)+
        btn('ip-auto-on','Pinggy · 60 мин','','',w.id,!friends.length)+
        btn('ip-setup','Вход по IP','settings-2','',w.id,!ready||!friends.length))
    return netBox(title,error?esc(error):note,buttons,enabled&&!error)
  }
  const fixed=current.provider==='minekube'
  if(current.connecting)return netBox(fixed?'Постоянный адрес':'Получаем адрес…',esc(current.phase||(fixed?'Готовим подключение к Minekube…':'Сервер запущен. Подключаемся к Pinggy.')),btn('ip-auto-off','Отмена','','',w.id))
  const auto=current.mode==='auto'
  const relay=current.mode==='relay'
  const until=auto&&!fixed?new Date(current.until).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):''
  const route=relay?'Цель туннеля':'Адрес для переадресации TCP'
  const rows=current.requests.map(r=>`<div class="ip-request row">
    <div class="stack grow"><h3>${r.owner?'Вход под вашим ником · '+esc(r.name):esc(r.name)+' просит войти'} · 20 с на ответ</h3>
    <span class="sub wrap">${r.owner?'Подтвердите, только если сами сейчас подключаетесь. В Offline другой игрок может указать ваш ник.':
      (r.received&&r.received!==r.name?'В игре «'+esc(r.received)+'», в списке «'+esc(r.name)+'». ':esc(r.source||(fixed?'Minekube':'Через туннель'))+' · ')+'Сверьте запрос с другом.'}</span></div>
    <div class="row">${btn('ip-no','Отклонить','','',r.id)}${r.owner?btn('ip-owner','Это я','shield-check','primary',r.id):btn('ip-yes','Впустить','check','primary',r.id)}</div>
  </div>`).join('')
  const connected=current.players.map(r=>`<div class="row ip-player"><span class="dot"></span><b class="grow">${esc(r.name)}</b>${btn('ip-no','Отключить','','',r.id)}</div>`).join('')
  return `<section class="ip-session column">
    <div class="row">${ico('shield-check',21)}
      <div class="stack grow"><span class="label">${fixed?'Постоянный адрес · Minekube':'Адрес для друзей · '+(auto?'Pinggy':relay?'Туннель':'Прямой вход')}</span>
        <b class="ip-address wrap">${esc(current.share)}</b></div>
      ${btn('ip-copy','Скопировать','copy','','',!!current.phase)}
      ${btn(auto?'ip-auto-off':'ip-stop',auto?'Отключить':'Закрыть вход','square','danger',w.id)}
    </div>
    ${rows}
    ${fixed?`<div class="sub ip-deadline">${esc(current.phase||'Адрес для Minecraft Java '+w.version+'. Для входа под своим ником через Minekube подтвердите запрос «Это я».')}</div>
      <details class="offline-entry"><summary>Друг играет в Offline или попал в лобби Minekube?</summary>
      <div class="row"><div class="stack grow sub wrap">
        <span>Вход через <strong>cracked.minekube.net</strong>. Если вы уже в лобби, введите в чат</span>
        <code>${esc(current.offline)}</code></div>
        ${btn('ip-offline','Скопировать шаги','copy','','',!!current.phase)}</div></details>`:
      auto?`<div class="sub ip-deadline">Примерно до ${esc(until)} по вашему времени. Для постоянного адреса отключите Pinggy и включите Minekube.</div>`:
      `<div class="sub row ip-target">${route} · ${esc(current.local)}${ib('ip-local','Скопировать локальный адрес','copy','','dim')}</div>`}
    ${!rows&&current.lastDenied?`<span class="sub wrap ip-denied">Последний отказ · ${esc(current.lastDenied.name)}. Сверьте ник в игре со списком для этого мира. Для изменения списка остановите сервер.</span>`:''}
    ${!rows?`<span class="sub">Впускайте только знакомых друзей. На подтверждение каждого входа есть 20 секунд.</span>`:''}
    ${connected}
  </section>`
}
function focusRequest(){
  requestAnimationFrame(()=>main.querySelector('.ip-request')?.scrollIntoView({block:'nearest'}))
}
function showDirectMode(){
  const form=modal.querySelector('form[data-kind="ip-open"]')
  if(!form)return
  const relay=form.elements.mode.value==='relay'
  for(const box of form.querySelectorAll('[data-route]')){
    box.hidden=box.dataset.route!==form.elements.mode.value
    for(const el of box.querySelectorAll('input,select,button'))el.disabled=box.hidden
  }
  const dest=relay?'127.0.0.1':form.elements.bind.value
  form.querySelector('.target-preview').textContent=dest?dest+':'+(form.elements.port.value||'…'):'Выберите сеть'
  form.querySelector('.target-label').textContent=relay?'Локальная цель туннеля':'Куда направить TCP на роутере'
}
async function directDialog(id){
  const world=pick('worlds',id),adapters=await call('directInterfaces')
  const choices=Object.fromEntries(adapters.map(x=>[x.ip,x.label]))
  const first=Object.hasOwn(choices,world.bind)?world.bind:adapters[0]?.ip
  const port=world.port===25566?25567:25566
  openDialog('ip-open','Вход по IP',`<div class="formgrid">
    <label>Способ подключения<select name="mode">
      <option value="ip" ${adapters.length?'':'disabled'}>Прямой · публичный IPv4</option>
      <option value="relay" ${adapters.length?'':'selected'}>Туннель · серый IP</option>
    </select></label>
    <label>Порт входа TCP<input name="port" type="number" min="1024" max="65535" required value="${port}"></label>
  </div>
  <div class="column" data-route="ip">
    <label>Сеть этого компьютера<select required name="bind">${opts(choices,first)}</select></label>
    <label>Внешний IPv4<div class="row"><input class="grow" name="ip" autocomplete="off" maxlength="15" placeholder="Публичный IP от провайдера" required>
      ${btn('ip-detect','Узнать IP','globe')}</div>
      <small>Кнопка обращается к ipify.org. Сравните результат с WAN IPv4 роутера. При сером IP выберите туннель.</small>
    </label>
    <p>На роутере направьте внешний TCP-порт входа на такой же порт этого ПК. Разрешите его в брандмауэре Windows для Blockverse. Лаунчер сам эти настройки не меняет.</p>
  </div>
  <div class="column" data-route="relay" hidden>
    <p>Только хозяин запускает клиент TCP-туннеля, например ${link('ip-service','playit.gg','external-link')}. Создайте туннель Minecraft Java на цель ниже. Если есть настройка PROXY protocol, оставьте её выключенной.</p>
    <label>Адрес от сервиса для друзей<input required name="remote" autocomplete="off" placeholder="Домен или IP с портом" maxlength="260"></label>
    <small>Используйте TCP-туннель без изменения пакетов. Оставьте его клиент запущенным. Сервис может потребовать учётную запись хозяина.</small>
  </div>
  <div class="ip-preview stack"><span class="label target-label"></span><b class="target-preview"></b></div>
  ${hint('Не открывайте основной порт Java '+world.port+'. У разрешённых ников нет проверки аккаунта. Впускайте только тех, кого ждёте. Для каждого входа нужно ваше подтверждение.',true)}`,'Включить вход',id,true)
  const form=modal.querySelector('form')
  form.addEventListener('input',showDirectMode)
  form.addEventListener('change',showDirectMode)
  showDirectMode()
}
async function directAction(act,id){
  if(act==='ip-auto-on'||act==='ip-auto-off'||act==='ip-permanent'){
    const enabled=act!=='ip-auto-off'
    const provider=act==='ip-permanent'?'minekube':enabled?'pinggy':undefined
    await call('autoShare',{id,enabled,provider})
    if(!enabled)notify('Автоадрес отключён для этого мира')
    else if(state.host?.id!==id)notify('При запуске сервера адрес появится автоматически')
    return
  }
  if(act==='ip-setup')return directDialog(id)
  if(act==='ip-service')return call('directService')
  if(act==='ip-detect'){
    const field=modal.querySelector('input[name="ip"]')
    const button=modal.querySelector('[data-act="ip-detect"]')
    button.disabled=true
    try{
      const ip=await call('directDetect')
      if(field.isConnected&&!field.disabled){field.value=ip;modal.querySelector('.error').hidden=true}
    }finally{button.disabled=false}
    return
  }
  if(act==='ip-copy'||act==='ip-local')return call('directCopy',{local:act==='ip-local'})
  if(act==='ip-offline')return call('directCopy',{offline:true})
  if(['ip-yes','ip-owner','ip-no'].includes(act))return call('directDecide',{id,allow:act!=='ip-no',owner:act==='ip-owner'})
  if(act==='ip-stop'){
    await call('directClose')
    notify('Вход по IP закрыт. Сам сервер продолжает работать.')
  }
}
