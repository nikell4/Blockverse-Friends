'use strict'
// HTTPS client for add-ons. Only trusted metadata can name loader artifacts.
const fs=require('node:fs')
const f=fs.promises
const path=require('node:path')
const crypto=require('node:crypto')
const {setTimeout:delay}=require('node:timers/promises')
const {Transform,Readable}=require('node:stream')
const {pipeline}=require('node:stream/promises')
const {inside}=require('./install.cjs')
const ua='BlockverseFriends/'+require('../package.json').version+' (Minecraft Java launcher; Windows x64)'
const groups={
 api:new Set(['api.modrinth.com']),
 cdn:new Set(['cdn.modrinth.com']),
 pack:new Set(['cdn.modrinth.com','github.com','raw.githubusercontent.com','gitlab.com']),
 loader:new Set(['meta.fabricmc.net','meta.quiltmc.org','maven.fabricmc.net','maven.quiltmc.org','maven.minecraftforge.net','files.minecraftforge.net','maven.neoforged.net','libraries.minecraft.net','repo.maven.apache.org'])
}
const redirects=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com'])
class RemoteError extends Error{
  constructor(message,status=0){super(message);this.status=status}
}
function trusted(url,group,redirect=false){
  if(typeof url!=='string'||url.length>4096)throw Error('Неизвестный источник файла')
  const u=new URL(url)
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
    !(groups[group]?.has(u.hostname)||redirect&&group==='pack'&&redirects.has(u.hostname)))
    throw Error('Недопустимый адрес источника '+u.hostname)
  return u.href
}
async function response(url,group,signal,limit){
  let link=trusted(url,group)
  for(let i=0;i<=4;i++){
    signal.throwIfAborted()
    let r
    try{r=await fetch(link,{redirect:'manual',signal,headers:{'user-agent':ua,accept:group==='api'?'application/json':'*/*'}})}
    catch(e){
      signal.throwIfAborted()
      throw new RemoteError('Нет связи с '+new URL(link).hostname+'. Проверьте подключение и повторите.')
    }
    if([301,302,303,307,308].includes(r.status)){
      await r.body?.cancel()
      const location=r.headers.get('location')
      if(!location)break
      link=trusted(new URL(location,link).href,group,true)
      continue
    }
    if(!r.ok){
      await r.body?.cancel()
      const wait=Number(r.headers.get('x-ratelimit-reset')||r.headers.get('retry-after')||60)
      if(r.status===429)throw new RemoteError('Слишком много запросов. Повторите через '+Math.min(600,Math.max(1,Math.ceil(wait)||60))+' с.',429)
      if(r.status===410&&group==='api')throw new RemoteError('Версия API Modrinth устарела. Обновите лаунчер.',410)
      throw new RemoteError('Сервер '+new URL(link).hostname+' ответил HTTP '+r.status+'.',r.status)
    }
    if(!r.body||Number(r.headers.get('content-length'))>limit){await r.body?.cancel();throw Error('Файл пуст или превышает допустимый размер')}
    return r
  }
  throw Error('Слишком много перенаправлений при загрузке')
}
function timed(signal,ms){return signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms)}
async function bytes(url,group,signal,max=12*1024*1024){
  const timer=timed(signal,30000)
  try{
    const r=await response(url,group,timer,max)
    const pieces=[]
    let count=0
    for await(const chunk of r.body){
      count+=chunk.length
      if(count>max)throw Error('Слишком большой ответ сервера')
      pieces.push(chunk)
    }
    return Buffer.concat(pieces,count)
  }catch(e){
    signal?.throwIfAborted()
    if(timer.aborted)throw new RemoteError('Сервер долго не отвечает. Повторите попытку.')
    throw e
  }
}
async function json(url,group,signal){
  const b=await bytes(url,group,signal)
  try{return JSON.parse(b.toString('utf8'))}catch{throw Error('Источник вернул неверный формат данных')}
}
function checkHash(spec){
  const list=[]
  for(const [name,n] of [['sha512',128],['sha256',64],['sha1',40]]){
    if(spec[name]===undefined)continue
    if(typeof spec[name]!=='string'||spec[name].length!==n||!/^[a-f0-9]+$/i.test(spec[name]))throw Error('Неверная контрольная сумма')
    list.push([name,spec[name].toLowerCase()])
  }
  if(!list.length)throw Error('Нет контрольной суммы файла')
  return list
}
async function digest(file,mode='sha512',signal){
  const h=crypto.createHash(mode)
  for await(const chunk of fs.createReadStream(file,{signal}))h.update(chunk)
  return h.digest('hex')
}
async function valid(file,spec,signal){
  try{
    const stat=await f.lstat(file)
    if(!stat.isFile()||stat.isSymbolicLink()||spec.size&&stat.size!==spec.size)return false
    const [mode,value]=checkHash(spec)[0]
    return await digest(file,mode,signal)===value
  }catch(e){if(e.code==='ENOENT')return false;throw e}
}
async function download(spec,file,signal,progress=()=>{}){
  const group=spec.group||'cdn'
  const max=spec.size||spec.limit||512*1024*1024
  if(!Number.isSafeInteger(max)||max<=0||max>1024**3)throw Error('Недопустимый размер загрузки')
  const checks=checkHash(spec)
  const links=(spec.urls||[spec.url]).slice(0,4)
  if(!links.length)throw Error('Нет адреса файла')
  const temp=file+'.'+crypto.randomUUID()+'.part'
  await f.mkdir(path.dirname(file),{recursive:true})
  for(let i=0;i<Math.max(2,links.length);i++){
    signal.throwIfAborted()
    let count=0
    const timer=timed(signal,600000)
    try{
      const r=await response(links[i%links.length],group,timer,max)
      const hashes=checks.map(([mode,value])=>[crypto.createHash(mode),value])
      const measure=new Transform({transform(chunk,enc,cb){
        count+=chunk.length
        if(count>max)return cb(Error('Превышен размер файла'))
        for(const [h] of hashes)h.update(chunk)
        progress(count)
        cb(null,chunk)
      }})
      await pipeline(Readable.fromWeb(r.body),measure,fs.createWriteStream(temp,{flags:'wx'}),{signal:timer})
      if(!count||spec.size&&count!==spec.size||hashes.some(([h,value])=>h.digest('hex')!==value))throw Error('Не прошла проверка размера или контрольной суммы')
      signal.throwIfAborted()
      await f.rename(temp,file)
      return count
    }catch(e){
      signal.throwIfAborted()
      if(['ENOSPC','EACCES','EPERM'].includes(e.code))throw e
      if(i+1>=Math.max(2,links.length)||e.status===429||e.status===404&&links.length===1)
        throw Error(path.basename(file)+'. '+(timer.aborted?'Истекло время ожидания':e.message))
      await delay(450,{},{signal})
    }finally{await f.rm(temp,{force:true}).catch(()=>{})}
  }
}
async function pool(list,signal,worker,limit=5){
  const stop=new AbortController(),guard=AbortSignal.any([signal,stop.signal])
  let cursor=0,failure
  await Promise.all(Array.from({length:Math.min(limit,list.length)},async()=>{
    while(cursor<list.length&&!failure){
      const i=cursor++
      try{guard.throwIfAborted();await worker(list[i],guard,i)}
      catch(e){if(!failure){failure=e;stop.abort()}}
    }
  }))
  if(failure)throw failure
  signal.throwIfAborted()
}
// Only files in a newly created staging directory are written by this function.
async function batch(list,dir,signal,report,stage,lo,hi){
  if(!list.length)return
  const sizes=list.map(t=>t.size||0)
  const total=sizes.reduce((a,b)=>a+b,0)
  const count=list.length
  const current=new Map()
  let done=0,complete=0,last=0
  function tick(force=false){
    if(!force&&Date.now()-last<90)return
    const transferred=Math.min(total,complete+[...current.values()].reduce((a,b)=>a+b,0))
    const fraction=total ? .84*transferred/total+.16*done/count : done/count
    report({stage,done,count,total,transferred,percent:lo+(hi-lo)*fraction})
    last=Date.now()
  }
  tick(true)
  await pool(list,signal,async(t,guard,i)=>{
    const file=inside(dir,t.rel)
    if(t.write)await t.write(file,guard)
    else await download(t,file,guard,n=>{current.set(i,Math.min(sizes[i],n));tick()})
    current.delete(i);complete+=sizes[i];done++;tick()
  })
  tick(true)
}
module.exports={trusted,bytes,json,valid,digest,checkHash,download,batch,pool,RemoteError}
