'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const {createInterface}=require('node:readline')
const {stripVTControlCharacters}=require('node:util')
const {ensureTree}=require('./addons.cjs')
const {inside,atomic}=require('./install.cjs')
const transfer=require('./transfer.cjs')

// One Minecraft-only connector version. A renderer cannot choose a binary,
// download URL, configuration file, endpoint name or destination socket.
const gate=Object.freeze({
  group:'pack',
  url:'https://github.com/minekube/gate/releases/download/v0.85.0/gate_0.85.0_windows_amd64.exe',
  size:27399680,
  sha256:'c9128b847d4496d94213cc1f189798bfd2b7148ba8e1a8e88990acd52b11baad'
})
const failed='Нет связи с Minekube. Мир работает локально. Проверьте интернет и повторите подключение.'
const lost='Minekube не подтвердил адрес. Проверьте ключ мира connect.json в резервной копии лаунчера.'
function endpoint(id){
  if(typeof id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))throw Error('Не удалось определить мир')
  return 'bv-'+createHash('sha256').update('Blockverse/world/'+id).digest('hex').slice(0,12)
}
function configuration(server,id){
  const a=server.address()
  if(!server.listening||a?.address!=='127.0.0.1'||!Number.isInteger(a.port)||a.port<1024||a.port>65535)
    throw Error('Вход Minecraft закрыт')
  return {
    config:{bind:'127.0.0.1:0',lite:{enabled:true,routes:[{host:'*',backend:'127.0.0.1:'+a.port}]}},
    connect:{enabled:true,name:endpoint(id),allowOfflineModePlayers:true},
    api:{enabled:false}
  }
}
async function privateFile(file){
  const stat=await fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))
    throw Error('Недопустимый файл в папке Minekube')
  return stat
}
async function hasKey(dir){
  const file=path.join(dir,'connect.json')
  const stat=await privateFile(file)
  if(!stat)return false
  if(stat.size<=8192){
    try{
      const data=JSON.parse(await fs.readFile(file,'utf8'))
      if(typeof data.token==='string'&&data.token.trim())return true
    }catch{}
  }
  throw Error(lost)
}
async function executable(base,signal,progress){
  const file=path.join(base,'gate-0.85.0.exe')
  const present=await privateFile(file)
  if(!present){
    let last=-1
    try{
      await transfer.download(gate,file,signal,count=>{
        const percent=Math.floor(count*100/gate.size)
        if(percent>=last+5||percent===100){last=percent;progress('Загружаем Gate · '+percent+' %')}
      })
    }catch{
      signal.throwIfAborted()
      throw Error('Не удалось загрузить проверенный Gate с GitHub. Проверьте интернет и повторите попытку.')
    }
  }
  if(!(await transfer.valid(file,gate,signal)))
    throw Error('Проверка Gate не пройдена. Удалите повреждённый gate-0.85.0.exe из папки internet/minekube и повторите.')
  return file
}
// Watch the connector's own events. Never send its output or access token
// to the renderer. Data sessions and a local listening socket are not proof
// of a successful connection to the public network.
function runGate(exe,dir,name,signal,onClosed,progress,launch=spawn){
  return new Promise((resolve,reject)=>{
    const env={NO_COLOR:'1'}
    for(const k of ['SystemRoot','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA']){
      if(process.env[k])env[k]=process.env[k]
    }
    signal.throwIfAborted()
    const child=launch(exe,['--no-auto-reload','-c','config.json'],{
      cwd:dir,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env
    })
    let live=false,done=false,serial=0
    let timer=setTimeout(()=>finish(failed),45000)
    function finish(reason){
      if(done)return
      done=true
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      if(child.exitCode===null&&!child.killed)child.kill()
      if(!live)reject(signal.aborted?signal.reason:Error(reason))
      else if(!signal.aborted)onClosed(reason)
    }
    const cancel=()=>finish('Получение адреса отменено')
    signal.addEventListener('abort',cancel,{once:true})
    child.once('error',()=>finish('Не удалось запустить Gate. Проверьте доступ к файлу.'))
    child.once('close',()=>finish(failed))
    for(const stream of [child.stdout,child.stderr]){
      stream.on('error',()=>finish(failed))
      const lines=createInterface({input:stream,crlfDelay:Infinity})
      lines.on('error',()=>finish(failed))
      lines.on('line',async line=>{
        line=stripVTControlCharacters(line)
        if(done||!/\tconnect\.watch\.proposal(?:\.retry)?\t/.test(line))return
        if(/unauthenticated|unauthorized|invalid token|authentication failed|permission denied|already taken/i.test(line))
          return finish(lost)
        if(/\tconnect\.watch\.proposal\.retry\t/.test(line)){
          serial++
          if(live){
            progress('Восстанавливаем соединение с Minekube…')
            timer??=setTimeout(()=>finish(failed),45000)
          }
          return
        }
        if(!/\tINFO\tconnect\.watch\.proposal\t[^\t]+\tconnected(?:\t|$)/.test(line))return
        const attempt=++serial
        try{
          if(!await hasKey(dir))return finish(lost)
        }catch{return finish(lost)}
        if(done||attempt!==serial)return
        clearTimeout(timer);timer=null
        if(live){progress('');return}
        live=true
        resolve({share:name+'.play.minekube.net',offline:'/browser join '+name})
      })
    }
  })
}
async function openPermanent(root,server,signal,onClosed,id,progress){
  signal.throwIfAborted()
  const cfg=configuration(server,id)
  const base=inside(root,'internet','minekube'),dir=inside(base,id)
  await ensureTree(root,dir,true)
  await hasKey(dir)
  progress('Проверяем Gate…')
  const exe=await executable(base,signal,progress)
  signal.throwIfAborted()
  const file=path.join(dir,'config.json')
  await privateFile(file)
  await atomic(file,JSON.stringify(cfg))
  signal.throwIfAborted()
  configuration(server,id)
  progress('Подключаемся к Minekube…')
  return runGate(exe,dir,cfg.connect.name,signal,onClosed,progress)
}
module.exports={openPermanent,endpoint,configuration,runGate,hasKey,gate}
