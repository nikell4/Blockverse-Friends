'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {spawn,execFile}=require('node:child_process')
const {promisify,stripVTControlCharacters}=require('node:util')
const {ensureTree}=require('./addons.cjs')
const {inside}=require('./install.cjs')
const run=promisify(execFile)
const duration=60*60*1000
const missing='Не найден клиент OpenSSH. Включите «Клиент OpenSSH» в дополнительных компонентах Windows.'
const unreachable='Pinggy не выдал адрес. Проверьте интернет и повторите попытку. Мир продолжает работать.'
function endpoint(text){
  const raw=stripVTControlCharacters(text)
  const match=raw.match(/tcp:\/\/((?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:pinggy-free\.link|pinggy\.(?:link|io|online))):(\d{1,5})(?=[\s/])/i)
  if(!match||match[1].length>253||+match[2]<1||+match[2]>65535)return null
  return match[1].toLowerCase()+':'+Number(match[2])
}
function failure(text){
  if(/host key verification failed|remote host identification has changed/i.test(text))
    return 'Ключ Pinggy изменился. Подключение остановлено. Проверьте сведения у сервиса.'
  if(/permission denied|bad permissions|invalid format/i.test(text))
    return 'Не удалось подключиться к Pinggy через OpenSSH. Проверьте доступ к временной папке и повторите попытку.'
  return unreachable
}
// Only a live, launcher-owned Minecraft admission gate on loopback is eligible.
// The caller cannot provide an SSH endpoint, command or destination port.
async function openGameAddress(root,server,signal,onClosed){
  const bin=path.join(process.env.SystemRoot||'C:\\Windows','System32','OpenSSH')
  const ssh=path.join(bin,'ssh.exe'),keygen=path.join(bin,'ssh-keygen.exe')
  try{await Promise.all([fs.access(ssh),fs.access(keygen)])}catch{throw Error(missing)}
  const cwd=inside(root,'internet')
  await ensureTree(root,cwd,true)
  const known=path.join(cwd,'pinggy_hosts')
  const file=await fs.lstat(known).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(file&&(!file.isFile()||file.isSymbolicLink()))throw Error('Недопустимый файл сведений о Pinggy.')
  signal.throwIfAborted()
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bv-minecraft-'))
  const identity=path.join(dir,'session')
  let erased=false
  const clean=async()=>{
    if(erased)return
    try{
      await Promise.all([identity,identity+'.pub'].map(file=>fs.rm(file,{force:true})))
      await fs.rmdir(dir)
      erased=true
    }catch{}
  }
  const options={windowsHide:true,shell:false,cwd}
  try{
    await run(keygen,['-q','-t','ed25519','-N','','-C','Blockverse','-f',identity],{...options,signal,timeout:12000})
  }catch{
    await clean()
    signal.throwIfAborted()
    throw Error('OpenSSH не создал временный ключ. Проверьте доступ к временной папке Windows.')
  }
  return new Promise((resolve,reject)=>{
    let child,done=false,live=false,output='',timer,expires
    function finish(error){
      if(done)return
      done=true
      clearTimeout(timer);clearTimeout(expires)
      signal.removeEventListener('abort',cancel)
      if(child&&child.exitCode===null&&!child.killed)child.kill()
      clean()
      if(!live)reject(error)
      else if(!signal.aborted)onClosed(error.message)
    }
    const cancel=()=>finish(Error('Получение адреса отменено'))
    if(signal.aborted)return cancel()
    const gate=server.address()
    if(!server.listening||gate?.address!=='127.0.0.1'||!Number.isInteger(gate.port)||gate.port<1024||gate.port>65535)
      return finish(Error('Вход Minecraft закрыт'))
    const args=['-F','none','-T','-p','443','-o','BatchMode=yes','-o','IdentityAgent=none',
      '-o','IdentitiesOnly=yes','-o','ForwardAgent=no','-o','ForwardX11=no','-o','PermitLocalCommand=no',
      '-o','StrictHostKeyChecking=accept-new','-o','UserKnownHostsFile=pinggy_hosts','-o','UpdateHostKeys=no',
      '-o','ServerAliveInterval=20','-o','ServerAliveCountMax=2','-o','ConnectTimeout=12',
      '-o','ExitOnForwardFailure=yes','-i',identity,'-R','0:127.0.0.1:'+gate.port,'tcp@free.pinggy.io']
    try{child=spawn(ssh,args,{...options,stdio:['pipe','pipe','pipe']})}
    catch{return finish(Error(missing))}
    signal.addEventListener('abort',cancel,{once:true})
    timer=setTimeout(()=>finish(Error(failure(output))),26000)
    child.on('error',()=>finish(Error(unreachable)))
    child.once('close',()=>finish(Error(live?'Соединение с Pinggy завершено. Получите новый адрес.':failure(output))))
    child.stdin.on('error',()=>{})
    for(const stream of [child.stdout,child.stderr]){
      stream.setEncoding('utf8')
      stream.on('error',()=>finish(Error(unreachable)))
      stream.on('data',chunk=>{
        if(done||live)return
        output=(output+chunk).slice(-8192)
        const share=endpoint(output)
        if(!share)return
        live=true
        clearTimeout(timer)
        clean()
        const until=Date.now()+duration
        expires=setTimeout(()=>finish(Error('Срок адреса Pinggy истёк. Получите новый адрес.')),duration)
        resolve({share,until})
      })
    }
  })
}
module.exports={openGameAddress,endpoint,duration}
