'use strict'
const os=require('node:os')
const net=require('node:net')
const path=require('node:path')
const {domainToASCII}=require('node:url')
const {randomUUID}=require('node:crypto')
const {atomic,inside}=require('./install.cjs')
const {nick,uuid}=require('./play.cjs')

function port(value) {
  if(!/^\d{1,5}$/.test(value)||+value<1||+value>65535)throw Error('Порт должен быть от 1 до 65535')
  return +value
}
function address(value){
  const s=String(value??'').trim()
  if(!s || s.length>260 || /[\s\\/?#@%]/.test(s)) throw Error('Введите домен или IP, например play.example.org:25565')
  if(net.isIPv6(s))return '['+s.toLowerCase()+']'
  const parts=s.match(/^(\[[\da-f:.\]]+\]|[^:]+)(?::([0-9]+))?$/i)
  if(!parts)throw Error('Неверный адрес. Для IPv6 с портом используйте [адрес]:порт')
  let host=parts[1].toLowerCase()
  if(host.startsWith('[')){
    if(!net.isIPv6(host.slice(1,-1)))throw Error('Проверьте IPv6')
  }else{
    if(/^[\d.]+$/.test(host)&&!net.isIPv4(host))throw Error('Проверьте IP-адрес')
    host=domainToASCII(host)
    if(!host || host.length>253 || host.split('.').some(p=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p)))throw Error('Проверьте имя сервера')
  }
  return host+(parts[2]?':'+port(parts[2]):'')
}
function adapters(){
  const result=[{address:'127.0.0.1',label:'Этот ПК · вход по IP или приглашению'}]
  for(const [name,ips] of Object.entries(os.networkInterfaces())){
    for(const {address,family,internal} of ips||[]){
      if(!internal && family==='IPv4' && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address)){
        result.push({address,label:name+' · '+address})
      }
    }
  }
  return result
}
function title(s){
  const v=String(s??'').trim()
  if(!v || v.length>48 || /[\x00-\x1f]/.test(v))throw Error('Введите название до 48 символов')
  return v
}
function saved(input,installer,prev){
  const id=prev?.id||randomUUID()
  return {id,name:title(input.name),address:address(input.address),version:installer.entry(input.version).id}
}
function hostConfig(input,installer,prev){
  const id=prev?.id||randomUUID()
  if(!['survival','creative','adventure'].includes(input.mode)||!['peaceful','easy','normal','hard'].includes(input.difficulty))throw Error('Выберите режим и сложность')
  if(!adapters().some(x=>x.address===input.bind))throw Error('Выберите доступную сеть')
  if(!prev && input.accept!==true)throw Error('Для запуска сервера нужно лично принять лицензию Minecraft')
  const friends=[...new Set(String(input.friends||'').split(/[\s,;]+/).filter(Boolean).map(nick))]
  if(friends.length>19)throw Error('Можно добавить до 19 друзей')
  if(input.bind!=='127.0.0.1' && !friends.length)throw Error('Добавьте ник хотя бы одного друга для игры по сети')
  const fabric=input.fabric??prev?.fabric??''
  if(typeof fabric!=='string'||fabric&&fabric!=='manual'&&!/^[a-f0-9]{16}$/.test(fabric))throw Error('Выберите профиль Fabric')
  const autoShare=(input.autoShare??prev?.autoShare)===true
  const provider=input.provider??prev?.provider??'pinggy'
  if(!['pinggy','minekube'].includes(provider))throw Error('Неизвестный способ подключения')
  return {id,name:title(input.name),version:prev?.version||installer.entry(input.version).id,bind:input.bind,port:port(input.port),mode:input.mode,difficulty:input.difficulty,friends,eula:prev?.eula||new Date().toISOString(),fabric,autoShare,provider}
}
async function prepareServer(root,config,owner){
  if(!config.eula)throw Error('Сначала примите лицензию Minecraft')
  if(!adapters().some(x=>x.address===config.bind))throw Error('Сеть недоступна. Выберите новый IP в настройках сервера.')
  const cwd=inside(root,'servers','worlds',config.id)
  const players=[...new Set([nick(owner),...config.friends.map(nick)])]
  const props={
    'server-ip':config.bind,'server-port':port(config.port),'level-name':'world',
    'gamemode':config.mode,'force-gamemode':true,'difficulty':config.difficulty,'online-mode':false,
    'enforce-secure-profile':false,'white-list':true,'enforce-whitelist':true,
    'enable-rcon':false,'enable-query':false,'enable-status':true,'hide-online-players':true,
    'management-server-enabled':false,'enable-command-block':false,
    'view-distance':8,'simulation-distance':5,'max-players':20,
    'motd':'Blockverse Friends','spawn-protection':0,'pause-when-empty-seconds':60
  }
  await atomic(path.join(cwd,'server.properties'),Object.entries(props).map(([k,v])=>k+'='+v+'\n').join(''))
  await atomic(path.join(cwd,'whitelist.json'),JSON.stringify(players.map(name=>({name,uuid:uuid(name)})),null,2))
  await atomic(path.join(cwd,'eula.txt'),'# Accepted by host '+config.eula+'\neula=true\n')
  return cwd
}
function checkPort(config){
  return new Promise((resolve,reject)=>{
    const test=net.createServer()
    test.once('error',e=>reject(Error(e.code==='EADDRINUSE'?'Порт занят. Выберите другой порт.':'Проверьте IP и порт сервера. '+e.code)))
    test.listen({host:config.bind,port:port(config.port),exclusive:true},()=>test.close(resolve))
  })
}
module.exports={port,address,adapters,saved,hostConfig,prepareServer,checkPort}

