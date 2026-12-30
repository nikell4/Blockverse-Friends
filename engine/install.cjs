'use strict'
const fs = require('node:fs')
const f = fs.promises
const path = require('node:path')
const crypto = require('node:crypto')
const {setTimeout:delay,setImmediate:yieldLoop} = require('node:timers/promises')
const bundled = require('../meta/catalog.json')
const meta = path.join(__dirname, '../meta')
const catalogURL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const javaURL = 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'
const allowed = new Set(['piston-meta.mojang.com','piston-data.mojang.com','libraries.minecraft.net','resources.download.minecraft.net'])
const hash = data => crypto.createHash('sha1').update(data).digest('hex')
// Yield between large chunks so IPC and cancel messages are served during verification.
async function fileHash(data,signal){
  const chunk=1024*1024
  if(data.length<=chunk)return hash(data)
  const digest=crypto.createHash('sha1')
  for(let offset=0;offset<data.length;offset+=chunk){
    signal.throwIfAborted()
    digest.update(data.subarray(offset,offset+chunk))
    if(offset+chunk<data.length)await yieldLoop()
  }
  return digest.digest('hex')
}
const isRelease = v => v?.type === 'release' && /^(?:1\.2[01]|2[6-9]|[3-9]\d)(?:\.\d+){0,2}$/.test(v.id) && /^[a-f0-9]{40}$/.test(v.sha1)
function inside(base, ...parts) {
  const p = path.resolve(base,...parts)
  if(!p.startsWith(path.resolve(base)+path.sep) || parts.some(s=>s.includes(':'))) throw Error('Неверный путь в каталоге')
  return p
}
async function atomic(file, data) {
  await f.mkdir(path.dirname(file),{recursive:true})
  const tmp = file+'.'+crypto.randomUUID()+'.part'
  try {
    await f.writeFile(tmp,data,{flag:'wx'})
    await f.rename(tmp,file)
  } finally {await f.unlink(tmp).catch(()=>{})}
}
function read(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')) }
  catch (e) { if(e.code==='ENOENT' || e instanceof SyntaxError) return fallback; throw e }
}
function rulesOK(rules,features={}) {
  if(!rules) return true
  let allow = false
  for(const {os,action,features:need} of rules){
    if(os?.name && os.name!=='windows') continue
    if(os?.arch && !['x86_64','amd64','x64'].includes(os.arch)) continue
    if(os?.version && !new RegExp(os.version).test(require('os').release())) continue
    if(need && !Object.entries(need).every(([key,v])=>!!features[key]===v)) continue
    allow=action==='allow'
  }
  return allow
}
function libraries(m) {
  return m.libraries.filter(l=>rulesOK(l.rules) && !/natives-windows-(x86|arm64)$/.test(l.name)).map(l=>l.downloads.artifact)
}
async function fetchBytes(url,signal,max=8*1024*1024,onChunk) {
  const u = new URL(url)
  if(u.protocol!=='https:' || !allowed.has(u.hostname) || u.port || u.username || u.password) throw Error('Недопустимый адрес в каталоге')
  const timeout = AbortSignal.timeout(max>10000000?900000:90000)
  const resp=await fetch(url,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,headers:{'User-Agent':'BlockverseFriends/1.2'}})
  if(!resp.ok) {await resp.body?.cancel();throw Error('HTTP '+resp.status)}
  const chunks=[]
  let size=0
  for await(const buf of resp.body){
    size+=buf.length
    if(size>max) throw Error('Размер больше ожидаемого')
    chunks.push(buf)
    onChunk?.(buf.length)
  }
  return Buffer.concat(chunks,size)
}
async function remoteJSON(url,signal){
  try{return JSON.parse(await fetchBytes(url,signal))}
  catch(e){throw Error('Не удалось загрузить каталог Mojang. Проверьте интернет. '+(e.cause?.code||e.message))}
}
class Installer {
  constructor(root,sources=[],progress=()=>{}) {
    this.root=root
    this.sources=sources.filter(p=>p && fs.existsSync(p) && path.resolve(p)!==path.resolve(root))
    this.report=progress
    this.listFile=path.join(root,'catalog.json')
    const cache=read(this.listFile,[])
    this.list=this.merge(Array.isArray(cache)?cache.filter(isRelease):[])
  }
  merge(entries){
    const all=new Map(bundled.map(v=>[v.id,v]))
    for(const entry of entries)all.set(entry.id,entry)
    return [...all.values()].sort((a,b)=>Date.parse(b.releaseTime)-Date.parse(a.releaseTime))
  }
  async refresh(signal){
    const list=(await remoteJSON(catalogURL,signal)).versions.filter(isRelease)
    if(!list.length) throw Error('Пустой список версий')
    await atomic(this.listFile,JSON.stringify(list))
    this.list=this.merge(list)
  }
  entry(id) {
    const item=this.list.find(v=>v.id===id) || bundled.find(v=>v.id===id)
    if(!item) throw Error('Выберите версию из каталога')
    return item
  }
  view() {
    return this.list.map(({id,releaseTime})=>{
      const rel=path.join('versions',id,id+'.jar')
      return {id,releaseTime,installed:fs.existsSync(path.join(this.root,'ready',id+'.json'))&&fs.existsSync(path.join(this.root,rel)),local:this.sources.some(s=>fs.existsSync(path.join(s,rel)))}
    })
  }
  async file(task,signal,fast=false,onChunk) {
    const {rel,url,size,sha1,extra=[]}=task
    if(!/^[a-f0-9]{40}$/.test(sha1)||!(size>0 && size<400000000)) throw Error('Неполные данные файла '+rel)
    const file=inside(this.root,rel)
    signal.throwIfAborted()
    for(const src of [file,...extra,...this.sources.map(s=>inside(s,rel))]){
      let b
      try{
        const stat=await f.stat(src)
        if(stat.size!==size)continue
        if(src===file && fast) return 'cache'
        b=await f.readFile(src)
      } catch(e){if(['ENOENT','ENOTDIR','EPERM','EACCES','EBUSY'].includes(e.code))continue;throw e}
      if(await fileHash(b,signal)!==sha1)continue
      if(src!==file) await atomic(file,b)
      return src===file?'cache':'copied'
    }
    let problem
    for(let i=0;i<4;i++){
      signal.throwIfAborted()
      try{
        const b=await fetchBytes(url,signal,size,onChunk)
        if(b.length!==size || await fileHash(b,signal)!==sha1)throw Error('Файл повреждён или получен не полностью ('+b.length+' из '+size+')')
        await atomic(file,b)
        return 'download'
      }catch(e){
        signal.throwIfAborted()
        if(['EPERM','EACCES','ENOSPC','EBUSY'].includes(e.code))throw e
        problem=e.cause?.code||e.message
        if(i<3) await delay(400*2**i,undefined,{signal})
      }
    }
    throw Error('Не удалось скачать '+path.basename(rel)+' с '+new URL(url).hostname+' ('+problem+'). Проверьте интернет и повторите. Готовые файлы сохранены.')
  }
  async group(tasks,label,lo,hi,signal,fast=false,stage='files') {
    signal.throwIfAborted()
    if(!tasks.length)return
    let next=0,done=0,last=0,downloaded=0,bytes=0,problem
    const partial=new Map()
    const total=tasks.reduce((n,t)=>n+t.size,0)
    const stop=new AbortController()
    const shared=AbortSignal.any([signal,stop.signal])
    const update=()=>{
      const transferred=Math.min(total,bytes+[...partial.values()].reduce((a,b)=>a+b,0))
      const fraction=0.2*done/tasks.length+0.8*transferred/total
      this.report({stage,label,done,count:tasks.length,downloaded,transferred,total,percent:Math.min(99,Math.round((lo+(hi-lo)*fraction)*100)/100)})
    }
    update()
    const worker=async()=>{
      while(next<tasks.length && !problem){
        const task=tasks[next++]
        try{
          await this.file(task,shared,fast,n=>{
            downloaded+=n
            partial.set(task,Math.min(task.size,(partial.get(task)||0)+n))
            if(Date.now()-last>120){last=Date.now();update()}
          })
          partial.delete(task)
          bytes+=task.size
          done++
          if(Date.now()-last>100){last=Date.now();update()}
        } catch(e){if(!problem){problem=e;stop.abort()}}
      }
    }
    await Promise.all(Array.from({length:Math.min(10,tasks.length)},worker))
    if(problem)throw problem
    update()
  }
  async metadata(id,signal){
    const v=this.entry(id)
    const rel='versions/'+id+'/'+id+'.json'
    const file=inside(this.root,rel)
    const base=bundled.find(x=>x.id===id)
    for(const src of [file, path.join(meta,id+'.json')]){
      if(!fs.existsSync(src))continue
      const data=await f.readFile(src)
      if([v.sha1,base?.sha1].includes(hash(data))){
        if(src!==file)await atomic(file,data)
        return JSON.parse(data)
      }
    }
    const b=await fetchBytes(v.url,signal)
    if(hash(b)!==v.sha1) throw Error('Не прошла проверка версии '+id)
    const m=JSON.parse(b)
    if(m.id!==id || m.mainClass!=='net.minecraft.client.main.Main')throw Error('Неподдерживаемый формат версии')
    await atomic(file,b)
    return m
  }
  async runtime(m,signal,top){
    const {component,majorVersion}=m.javaVersion
    if(!/^java-runtime-[a-z]+$/.test(component))throw Error('Неподдерживаемый выпуск Java')
    let manifest=read(path.join(meta,component+'.json'),null)
    if(!manifest){
      const cache='runtime-meta/'+component+'.json'
      manifest=read(inside(this.root,cache),null)
      if(!manifest){
        const rt=(await remoteJSON(javaURL,signal))['windows-x64'][component]?.[0]
        if(!rt)throw Error('Java '+majorVersion+' недоступна для Windows x64')
        await this.file({...rt.manifest,rel:cache},signal)
        manifest=read(inside(this.root,cache),null)
      }
    }
    const fingerprint=hash(fs.existsSync(path.join(meta,component+'.json'))?fs.readFileSync(path.join(meta,component+'.json')):JSON.stringify(manifest))
    const rel=path.join('runtimes',component,fingerprint)
    const tasks=[]
    for(const [name,item] of Object.entries(manifest.files)){
      if(item.type==='directory') {await f.mkdir(inside(this.root,rel,name),{recursive:true});continue}
      if(item.type!=='file')throw Error('Неизвестный тип файла Java')
      tasks.push({...item.downloads.raw,rel:path.join(rel,name)})
    }
    await this.group(tasks,'Java '+majorVersion,1,top,signal,false,'java')
    return inside(this.root,rel,'bin','java.exe')
  }
  async client(id,signal,verify=false){
    const m=await this.metadata(id,signal)
    const java=await this.runtime(m,signal,20)
    const index=m.assetIndex, jar='versions/'+id+'/'+id+'.jar'
    const indexFile='assets/indexes/'+index.id+'.json'
    const libs=libraries(m)
    const dependencies=[{...m.downloads.client,rel:jar},{...index,rel:indexFile},...libs.map(l=>({...l,rel:'libraries/'+l.path}))]
    await this.group(dependencies,'Игра и библиотеки',20,50,signal,false,'game')
    const objects=read(inside(this.root,indexFile),null).objects
    const tasks=new Map()
    for(const {hash:sha1,size} of Object.values(objects)){
      const key=sha1.slice(0,2)+'/'+sha1
      tasks.set(sha1,{sha1,size,rel:'assets/objects/'+key,url:'https://resources.download.minecraft.net/'+key})
    }
    const marker=inside(this.root,'ready',id+'.json')
    await this.group([...tasks.values()],'Ресурсы игры',50,99,signal,!verify && read(marker,{})?.index===index.sha1,'assets')
    signal.throwIfAborted()
    await atomic(marker,JSON.stringify({id,index:index.sha1}))
    const cwd=inside(this.root,'games',id)
    await f.mkdir(path.join(cwd,'natives'),{recursive:true})
    const classpath=[...libs.map(l=>inside(this.root,'libraries',l.path)),inside(this.root,jar)]
    return {m,java,cwd,classpath,root:this.root}
  }
  async server(id,signal){
    const m=await this.metadata(id,signal)
    const java=await this.runtime(m,signal,42)
    const rel='servers/bin/'+id+'/server.jar'
    await this.group([{...m.downloads.server,rel}],'Сервер Minecraft',42,99,signal,false,'server')
    return {java,jar:inside(this.root,rel)}
  }
}
module.exports={Installer,atomic,read,inside,hash,rulesOK,libraries,isRelease}

