'use strict'
// No public room directory. Exchange the WebRTC offer and answer privately.
// Credentials for an optional TURN server are local to this RTCPeerConnection.
const peers=new Map()
const netError='Соединение не установлено. Попробуйте новое приглашение, свой TURN или общую частную VPN.'
const netGuest=()=>[...peers.values()].find(l=>l.role==='guest')
const netDraw=()=>{if(['worlds','servers'].includes(page))draw()}
const connectionTitle=l=>'Minecraft '+esc(l.version)+(l.loaderVersion?' · Fabric '+esc(l.loaderVersion):' · Vanilla')
function netBox(head,desc,buttons,ready=false){
  return `<div class="friend-box ${ready?'online':''}"><div class="net-sign">${ico(ready?'link-2':'globe',21)}</div><div class="grow stack"><h3>${head}</h3><span class="sub wrap">${desc}</span></div><div class="row net-buttons">${buttons}</div></div>`
}
function peerRow(l){
  const host=l.role==='host'
  const close=ib('net-drop','Отключить','x',l.id,'iconbtn danger')
  const name=esc(l.name)
  if(l.ready){
    if(host)return netBox(name+' · подключён','Доступ к этому миру открыт до отключения',close,true)
    return netBox('Связь установлена · '+name,connectionTitle(l)+'<br>Другой лаунчер → Сетевая игра → <b class="local-ip">'+esc(l.address)+'</b>',
      ib('net-address','Копировать адрес','copy',l.id)+btn('net-play','Войти','play','primary',l.id,locked())+close,true)
  }
  const text=!l.code?'Поиск сетевого маршрута…':l.accepted?'Устанавливаем связь…':host?'Отправьте код другу и вставьте его ответ':'Отправьте ответ хозяину и дождитесь подключения'
  const buttons=l.code&&!l.accepted?btn('net-copy',host?'Код':'Ответ','copy','',l.id)+(host?btn('net-answer','Вставить ответ','','primary',l.id):''):''
  return netBox(name+' · '+connectionTitle(l),text,buttons+close)
}
function guestPanel(){
  const l=netGuest()
  if(!l)return netBox('Игра через интернет','Получили код от друга? Подключитесь здесь и запустите Minecraft Java в любом лаунчере.',btn('net-join','По приглашению','link'))
  return peerRow(l)+(l.ready?hint('Не закрывайте Blockverse. Для другого лаунчера скопируйте адрес выше. Нужны ник '+esc(l.name)+', та же версия игры и совместимые моды.'):'')
}
function hostPanel(w,ready){
  const friends=w.friends.filter(n=>n.toLowerCase()!==state.player.toLowerCase())
  const list=[...peers.values()].filter(l=>l.world===w.id)
  const profile=state.instances.find(i=>i.id===w.fabric)
  const note=!friends.length?'Укажите ники друзей в настройках мира':!ready?'Запустите сервер, чтобы выдать личный код':'По одному приглашению на каждого друга'
  let view=directPanel(w,ready,friends)
  view+=netBox('По приглашению в Blockverse',note,btn('net-invite','Пригласить','link','',w.id,!ready||list.length>=friends.length))
  view+=list.map(peerRow).join('')
  if(w.fabric){
    const manual=w.fabric==='manual'
    const host=state.host?.id===w.id?state.host:null
    const count=host?.count??profile?.items.filter(i=>!i.disabled&&i.kind==='mod'&&i.serverSide!=='unsupported').length
    const loader=host?.loaderVersion||profile?.loaderVersion
    view+=`<div class="net-mods row">${ico('package-open',19)}<span class="grow sub wrap">Fabric${loader?' '+esc(loader):''} · ${manual?'Моды из папки мира':esc(profile?.title||'Профиль не найден')+' · модов '+(count??0)}</span>
      ${manual?btn('serverMods','Папка mods','folder-open','',w.id):btn('copyMods','Список модов','copy','',w.id)}</div>`
  }
  return view
}
const turnFields=`<details class="net-turn"><summary>Дополнительно · свой TURN</summary><div class="column">
  <small>Если прямое соединение не проходит, укажите свой ретранслятор. Данные не сохраняются и не включаются в код.</small>
  <label>Адрес TURN<input autocomplete="off" name="turn" placeholder="turns:relay.example.com:5349?transport=tcp" maxlength="320"></label>
  <div class="formgrid"><label>Логин<input name="user" autocomplete="off" maxlength="512"></label>
  <label>Пароль<input type="password" name="pass" autocomplete="new-password" maxlength="1024"></label></div>
  <label class="check"><input type="checkbox" name="relay">Только через TURN</label>
</div></details>`
const privacyNote=hint('Используется WebRTC и STUN Cloudflare. Код содержит сетевые адреса. Передавайте его лично доверенному другу. При строгих ограничениях сети может понадобиться TURN или частная VPN.')
const pasteField=label=>`<label>${label}<textarea class="invite-input" name="code" spellcheck="false" autocomplete="off" placeholder="BV1-…" required maxlength="24576"></textarea></label>`
async function friendAction(act,id){
  const l=peers.get(id)
  if(act==='net-invite'){
    const w=pick('worlds',id)
    const names=w.friends.filter(n=>n.toLowerCase()!==state.player.toLowerCase()&&![...peers.values()].some(l=>l.role==='host'&&l.name===n))
    if(!names.length)throw Error('Для всех друзей уже созданы приглашения')
    return openDialog(act,'Пригласить в «'+w.name+'»',`<label>Ник друга<select name="name">${opts(Object.fromEntries(names.map(n=>[n,n])))}</select></label>
      <p>Нажмите «Код» рядом с ником и отправьте его другу. Он откроет «Серверы» → «По приглашению» и пришлёт ответ. Вставьте его рядом с ником друга. Завершите обмен сразу, пока код действует (до 10 минут).</p>${turnFields}${privacyNote}`,'Создать код',id,true)
  }
  if(act==='net-join')return openDialog(act,'Подключиться к другу',pasteField('Приглашение от хозяина')+'<p>Пришлите хозяину код ответа. После подключения здесь появится адрес для любого лаунчера Minecraft Java.</p>'+turnFields+privacyNote,'Создать ответ','',true)
  if(!l)return
  if(act==='net-answer')return openDialog(act,'Ответ от '+l.name,pasteField('Код ответа друга')+'<p>Принимайте ответ только от приглашённого друга.</p>','Подключить',id)
  if(act==='net-drop')return endPeer(l)
  if(act==='net-play')return call('linkJoin',{id})
  if(act==='net-copy'||act==='net-address'){
    await call('linkCopy',{text:act==='net-copy'?l.code:l.address})
    notify(act==='net-address'?'Адрес скопирован':l.role==='host'?'Приглашение скопировано. Отправьте его другу.':'Ответ скопирован. Отправьте его хозяину.')
  }
}
function iceSettings(d){
  const iceServers=[{urls:'stun:stun.cloudflare.com:3478'}]
  const url=d.turn?.trim()
  if(url||d.relay||d.user||d.pass){
    const match=/^turns?:[a-z0-9.-]+:(\d{1,5})(?:\?transport=(?:udp|tcp))?$/i.exec(url)
    if(!match||!+match[1]||+match[1]>65535||!d.user||!d.pass)throw Error('Проверьте адрес, порт, логин и пароль TURN')
    iceServers.push({urls:url,username:d.user,credential:d.pass})
  }
  return {iceServers,iceTransportPolicy:d.relay?'relay':'all'}
}
async function inviteCode(value){
  const input=new TextEncoder().encode(JSON.stringify(value))
  const compressed=new Uint8Array(await new Response(new Blob([input]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  if(input.length>49152||compressed.length>16000)throw Error('Слишком большой код. Отключите лишние сетевые адаптеры.')
  return 'BV1-'+btoa(String.fromCharCode(...compressed)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
async function parseInvite(code,type){
  try{
    code=code.trim()
    if(!/^BV1-[\w-]{30,22000}$/.test(code))throw Error()
    const bytes=Uint8Array.from(atob(code.slice(4).replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
    const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
    let total=0,parts=[]
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      if((total+=value.length)>49152){await reader.cancel();throw Error()}
      parts.push(value)
    }
    const o=JSON.parse(await new Blob(parts).text())
    if(o.type!==type||typeof o.sdp!=='string'||!/^v=0\r\n/.test(o.sdp)||
       (o.sdp.match(/^m=/gm)||[]).length!==1||!/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\r?$/m.test(o.sdp)||
       !/^a=fingerprint:sha-256 /m.test(o.sdp)||(o.sdp.match(/^a=candidate:/gm)||[]).length>128||
       typeof o.ticket!=='string'||!/^[0-9a-f-]{36}$/.test(o.ticket)||!Number.isSafeInteger(o.until)||
       typeof o.name!=='string'||!/^[A-Za-z0-9_]{3,16}$/.test(o.name)||typeof o.version!=='string'||!/^\d+(\.\d+){0,2}$/.test(o.version)||
       typeof o.loaderVersion!=='string'||!/^[\w.+-]{0,70}$/.test(o.loaderVersion))throw Error()
    if(o.until<Date.now()-30000||o.until>Date.now()+720000)throw Error()
    return o
  }catch{throw Error('Проверьте код и время на ПК. Нужен свежий код '+(type==='offer'?'приглашения':'ответа')+' целиком.')}
}
async function gather(pc,description){
  await pc.setLocalDescription(description)
  if(pc.iceGatheringState!=='complete')await new Promise(ok=>{
    const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);ok()}
    const check=()=>{if(pc.iceGatheringState==='complete')finish()}
    const timer=setTimeout(finish,9500)
    pc.addEventListener('icegatheringstatechange',check)
    check()
  })
  const sdp=pc.localDescription?.sdp
  if(!sdp?.includes('a=candidate:'))throw Error('Сетевые адреса не найдены. Проверьте интернет и параметры TURN.')
  return sdp
}
function endPeer(l,reason){
  if(!peers.delete(l.id))return
  clearTimeout(l.watch)
  clearTimeout(l.lost)
  l.pc.close()
  call('linkDrop',{id:l.id}).catch(()=>{})
  netDraw()
  if(reason)notify(reason,true)
}
function bindChannel(l,ch){
  if(ch.label!=='minecraft-java'||l.ch||!ch.ordered||ch.maxRetransmits!==null||ch.maxPacketLifeTime!==null){ch.close();return}
  l.ch=ch
  ch.binaryType='arraybuffer'
  const activate=async()=>{
    if(l.activating||!peers.has(l.id))return
    l.activating=true
    try{
      l.address=await call('linkUp',{id:l.id})
      if(!peers.has(l.id))return
      l.code='';l.ready=true
      clearTimeout(l.watch)
      netDraw();notify('Соединение установлено · '+l.name)
    }catch(e){endPeer(l,e.message)}
  }
  ch.onmessage=e=>{
    if(!(e.data instanceof ArrayBuffer)||e.data.byteLength>16387)return endPeer(l,'Ошибка сетевых данных')
    const bytes=new Uint8Array(e.data)
    if(l.role==='guest'&&bytes[0]===4&&bytes[3]===1)notify('Проверьте версию Minecraft Java и ник '+l.name,true)
    call('linkSend',{id:l.id,bytes}).catch(e=>endPeer(l,e.message))
  }
  ch.onclose=()=>endPeer(l,'Друг отключился')
  ch.onerror=()=>endPeer(l,netError)
  ch.onopen=activate
  if(ch.readyState==='open')activate()
}
function friendEvent(type,data){
  const l=peers.get(data.id)
  if(!l)return
  if(type==='wireEnd')return endPeer(l,data.reason)
  try{
    if(!l.ch||l.ch.bufferedAmount>8388608)throw Error()
    l.ch.send(new Uint8Array(data.bytes))
  }catch{endPeer(l,netError)}
}
async function friendSubmit(kind,id,data,form){
  if(kind==='net-answer'){
    const answer=await parseInvite(data.code,'answer'),l=peers.get(id)
    if(!l||l.ticket!==answer.ticket||l.name!==answer.name||l.role!=='host'||l.accepted)throw Error('Этот ответ не подходит к приглашению')
    if(!form.isConnected||!modal.open)return
    await l.pc.setRemoteDescription({type:'answer',sdp:answer.sdp})
    l.accepted=true
    if(!l.ready)l.watch=setTimeout(()=>endPeer(l,netError),50000)
    modal.close();netDraw();return
  }
  const host=kind==='net-invite'
  const w=host?pick('worlds',id):null
  const offer=host?null:await parseInvite(data.code,'offer')
  const spec=host?{ticket:crypto.randomUUID(),until:Date.now()+600000,name:data.name,version:w.version,loaderVersion:state.host?.loaderVersion||''}:
    {ticket:offer.ticket,until:offer.until,name:offer.name,version:offer.version,loaderVersion:offer.loaderVersion}
  const options=iceSettings(data)
  if(!form.isConnected||!modal.open)return
  const role=host?'host':'guest'
  const pc=new RTCPeerConnection(options)
  const l={...spec,world:id,role,pc}
  try{
    l.id=await call('linkOpen',{role,world:id,...spec})
    peers.set(l.id,l)
    if(!form.isConnected||!modal.open){endPeer(l);return}
    modal.close();netDraw()
    pc.onconnectionstatechange=()=>{
      clearTimeout(l.lost)
      if(pc.connectionState==='failed')endPeer(l,netError)
      if(pc.connectionState==='disconnected')l.lost=setTimeout(()=>endPeer(l,netError),17000)
    }
    if(host)bindChannel(l,pc.createDataChannel('minecraft-java',{ordered:true}))
    else{
      pc.ondatachannel=e=>bindChannel(l,e.channel)
      await pc.setRemoteDescription({type:'offer',sdp:offer.sdp})
    }
    const sdp=await gather(pc,host?await pc.createOffer():await pc.createAnswer())
    if(!peers.has(l.id))return
    l.code=await inviteCode({...spec,type:host?'offer':'answer',sdp})
    if(!peers.has(l.id))return
    netDraw()
    notify(host?'Нажмите «Код» и отправьте приглашение другу.':'Нажмите «Ответ» и отправьте код хозяину.')
  }catch(e){
    if(l.id)endPeer(l)
    else pc.close()
    throw e
  }
}
