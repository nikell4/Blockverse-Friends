'use strict'
const net=require('node:net')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
const {port,address}=require('./servers.cjs')
const {intro}=require('./links.cjs')
const {openGameAddress}=require('./auto-address.cjs')
const {openPermanent}=require('./permanent-address.cjs')

function publicIPv4(ip){
  if(typeof ip!=='string'||!net.isIPv4(ip))return false
  const [a,b,c]=ip.split('.').map(Number)
  return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||
    a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)
}
function interfaces(){
  return Object.entries(os.networkInterfaces()).flatMap(([name,items])=>
    (items||[]).filter(i=>i.family==='IPv4'&&!i.internal&&net.isIPv4(i.address)&&!/^127\.|^0\.|^169\.254\./.test(i.address))
      .map(i=>({ip:i.address,label:name+' · '+i.address})))
}
async function detect(request=fetch){
  try{
    const r=await request('https://api.ipify.org?format=json',{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(7500)})
    if(!r.ok||Number(r.headers.get('content-length'))>512)throw Error()
    const {ip}=await r.json()
    if(publicIPv4(ip))return ip
  }catch{}
  throw Error('Не удалось получить внешний IPv4. Введите его вручную или выберите туннель.')
}
function route(input,world){
  const local=port(input.port)
  if(local<1024||local===world.port)throw Error('Выберите свободный порт от 1024 до 65535, отличный от порта Minecraft')
  if(input.mode==='ip'){
    if(!interfaces().some(i=>i.ip===input.bind))throw Error('Выберите сетевой адаптер этого ПК')
    const ip=String(input.ip||'').trim()
    if(!publicIPv4(ip))throw Error('Нужен публичный IPv4. Если у вас серый IP, выберите туннель.')
    return {mode:'ip',bind:input.bind,port:local,share:ip+':'+local}
  }
  if(input.mode!=='relay')throw Error('Выберите способ подключения')
  const share=address(input.remote)
  const host=share.split(':')[0]
  if(!host.includes('.')||host.endsWith('.local')||host.endsWith('.localhost')||net.isIPv4(host)&&!publicIPv4(host))
    throw Error('Введите публичный адрес, который выдал сервис туннеля')
  return {mode:'relay',bind:'127.0.0.1',port:local,share}
}
function varint(n){
  const bytes=[]
  do{bytes.push(n>127?(n&127)|128:n);n>>>=7}while(n)
  return Buffer.from(bytes)
}
function reject(socket,text){
  if(socket.destroyed)return
  const reason=Buffer.from(JSON.stringify({text}),'utf8')
  const packet=Buffer.concat([Buffer.from([0]),varint(reason.length),reason])
  socket.end(Buffer.concat([varint(packet.length),packet]))
  socket.setTimeout(1200,()=>socket.destroy())
}
// The destination comes only from the current host session. Neither an
// incoming handshake nor a public address can choose the upstream server.
class DirectAccess{
  constructor(session,openAddress=openGameAddress){
    this.s=session
    this.openAddress=openAddress
    this.openPermanent=openPermanent
    this.active=null
  }
  get view(){
    const a=this.active
    if(!a?.ready)return a?.mode==='auto'?{world:a.host.id,mode:'auto',provider:a.provider,phase:a.phase,connecting:true,requests:[],players:[]}:null
    const requests=[],players=[]
    for(const c of a.clients){
      if(!c.name)continue
      const entry={id:c.id,name:c.name,source:a.mode==='ip'?c.socket.remoteAddress:'',owner:c.owner,received:c.received}
      if(c.waiting)requests.push(entry)
      else if(c.upstream)players.push(entry)
    }
    return {world:a.host.id,mode:a.mode,provider:a.provider,phase:a.phase,offline:a.offline,share:a.share,local:a.mode==='auto'?null:a.bind+':'+a.port,until:a.until,requests,players,lastDenied:a.lastDenied}
  }
  async automatic(id){
    const host=this.s.host
    if(host?.id!==id||host.status!=='ready'||this.active)return
    host.addressError=''
    try{
      await this.start({id},true)
      if(this.s.host===host&&this.active?.ready)this.s.toast('Адрес готов. Скопируйте его в разделе «Мой сервер».')
    }catch(error){
      if(this.s.host===host&&host.status==='ready'&&!this.active&&error.name!=='AbortError'){
        host.addressError=error.message
        this.s.changed()
        this.s.toast(error.message,true)
      }
    }
  }
  async start(input,automatic=false){
    const host=this.s.host
    const world=this.s.config.worlds.find(w=>w.id===input.id)
    if(!world||host?.status!=='ready'||host.id!==world.id)throw Error('Сначала запустите этот мир')
    if(this.active)throw Error('Вход по IP уже запускается или включён')
    const names=new Set(world.friends.filter(n=>n.toLowerCase()!==this.s.config.player.toLowerCase()))
    if(!names.size)throw Error('Сначала добавьте ники друзей в настройках мира')
    const provider=world.provider??'pinggy'
    if(automatic&&!['pinggy','minekube'].includes(provider))throw Error('Неизвестный способ подключения')
    const settings=automatic?{mode:'auto',provider,bind:'127.0.0.1',port:0,controller:new AbortController()}:route(input,world)
    const a={...settings,host,names,clients:new Set(),target:{host:world.bind,port:world.port},attempts:new Map(),recent:[]}
    // Only the permanent endpoint accepts a separate, explicit owner request.
    // A local tunnel socket does not identify the person using the owner's name.
    if(a.provider==='minekube')a.ownerName=this.s.config.player
    this.active=a
    host.addressError=''
    const server=a.server=net.createServer(socket=>this.accept(a,socket))
    server.maxConnections=48
    if(automatic)this.s.changed()
    try{
      await new Promise((ok,fail)=>{
        const error=()=>fail(Error('Не удалось открыть порт входа. Проверьте сетевой адаптер и выберите другой свободный порт.'))
        server.once('error',error)
        server.once('close',()=>fail(Error('Вход по IP отменён')))
        server.listen({host:a.bind,port:a.port,exclusive:true},()=>{server.off('error',error);ok()})
      })
      server.on('error',()=>{
        if(this.active===a){this.stop();this.s.toast('Вход по IP отключён из-за сетевой ошибки',true)}
      })
      if(!this.current(a)){server.close();throw Error('Сервер уже остановлен')}
      if(automatic){
        const closed=message=>{
          if(!this.current(a))return
          host.addressError=message
          this.stop()
          this.s.toast(message,true)
        }
        const progress=phase=>{
          if(this.current(a)){a.phase=phase;this.s.changed()}
        }
        const info=provider==='minekube'?
          await this.openPermanent(this.s.root,server,a.controller.signal,closed,world.id,progress):
          await this.openAddress(this.s.root,server,a.controller.signal,closed)
        if(!this.current(a))return
        a.phase=''
        a.offline=info.offline
        a.share=info.share
        a.until=info.until
      }
      a.ready=true
      this.s.changed()
      return a.share
    }catch(e){
      if(this.active!==a&&automatic)return
      if(this.active===a)this.stop()
      throw e
    }
  }
  current(a){return this.active===a&&a.host===this.s.host&&a.host.status==='ready'}
  accept(a,socket){
    socket.on('error',()=>socket.destroy())
    if(!a.ready||!this.current(a)||a.clients.size>=48)return socket.destroy()
    const now=Date.now()
    a.recent=a.recent.filter(t=>t>now-10000)
    if(a.recent.length>=100)return socket.destroy()
    a.recent.push(now)
    const c={id:randomUUID(),socket,data:Buffer.alloc(0)}
    a.clients.add(c)
    socket.setNoDelay(true)
    socket.setTimeout(7000,()=>socket.destroy())
    socket.on('close',()=>{
      clearTimeout(c.timer)
      c.upstream?.destroy()
      if(a.clients.delete(c)&&c.name&&this.active===a)this.s.changed()
    })
    const inspect=part=>{
      if(!this.current(a)||c.data.length+part.length>65536)return socket.destroy()
      c.data=Buffer.concat([c.data,part])
      let login
      try{login=intro(c.data)}catch{return socket.destroy()}
      if(!login)return
      socket.pause()
      socket.off('data',inspect)
      if(login.status)return this.connect(a,c)
      const received=login.name
      const owner=received===a.ownerName
      let name=received
      if(!owner&&!a.names.has(name)){
        if(!a.ownerName)return reject(socket,'Вход не разрешён. Проверьте ник у хозяина сервера.')
        const matches=[...a.names].filter(n=>n.toLowerCase()===received.toLowerCase())
        if(matches.length!==1){
          // Never reveal the owner's name or the whitelist to an unknown client.
          if(!a.lastDenied||Date.now()-a.lastDenied.at>=1500){
            a.lastDenied={name:received,at:Date.now()}
            this.s.changed()
          }
          return reject(socket,'Вход не разрешён. Сервер получил ник «'+received+'». Проверьте написание и список ников у хозяина.')
        }
        // Validated ASCII names differ only in case. Use the exact whitelisted
        // spelling for the offline profile, preserving frame lengths and all other bytes.
        name=matches[0]
        c.data.write(name,login.nameOffset,name.length,'ascii')
      }
      if([...a.clients].some(other=>other.name===name))return reject(socket,'Вход с этим ником уже запрошен или выполнен.')
      if((a.attempts.get(name)||0)>Date.now()-5000)return reject(socket,'Подождите несколько секунд и попробуйте снова.')
      a.attempts.set(name,Date.now())
      c.name=name;c.waiting=true;c.owner=owner;c.received=received
      if(a.lastDenied?.name===received)a.lastDenied=null
      socket.setTimeout(0)
      c.timer=setTimeout(()=>this.deny(c,'Хозяин не успел подтвердить вход. Попробуйте ещё раз.'),20000)
      this.s.changed()
      this.s.notify('direct-request',{name,owner,received,id:c.id})
    }
    socket.on('data',inspect)
  }
  deny(c,reason){
    clearTimeout(c.timer)
    c.waiting=false
    c.name=null
    reject(c.socket,reason)
    this.s.changed()
  }
  decide({id,allow,owner=false}){
    const a=this.active
    if(!a||!this.current(a))throw Error('Вход по IP отключён')
    const c=[...a.clients].find(item=>item.id===id&&item.name)
    if(!c||c.socket.destroyed)throw Error('Запрос уже закрыт. Попросите друга войти снова.')
    if(allow===true&&c.waiting){
      if(c.owner!==(owner===true))throw Error('Для входа владельца используйте кнопку «Это я» в своём запросе.')
      this.connect(a,c)
      this.s.changed()
    }else if(allow===false){
      if(c.waiting)this.deny(c,'Хозяин отклонил вход.')
      else c.socket.destroy()
    }
  }
  connect(a,c){
    clearTimeout(c.timer)
    c.waiting=false
    const socket=c.socket
    if(!this.current(a)||socket.destroyed)return socket.destroy()
    const upstream=c.upstream=net.createConnection(a.target)
    upstream.on('error',()=>socket.destroy())
    upstream.on('close',()=>{
      if(!socket.destroyed){socket.end();socket.setTimeout(2500)}
    })
    upstream.setTimeout(8000,()=>upstream.destroy())
    upstream.once('connect',()=>{
      if(!this.current(a)||socket.destroyed)return upstream.destroy()
      const idle=c.name?0:8000
      socket.setTimeout(idle)
      upstream.setTimeout(idle)
      upstream.setNoDelay(true)
      upstream.write(c.data)
      c.data=null
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
  }
  stop(silent=false){
    const a=this.active
    if(!a)return
    this.active=null
    a.controller?.abort()
    a.server.close()
    for(const c of a.clients){
      clearTimeout(c.timer)
      c.upstream?.destroy()
      c.socket.destroy()
    }
    a.clients.clear()
    if(!silent)this.s.changed()
  }
}
module.exports={DirectAccess,detect,publicIPv4,route,interfaces}
