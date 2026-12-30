'use strict'
const f=require('node:fs/promises')
const fs=require('node:fs')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const {atomic,inside,read,rulesOK,libraries}=require('./install.cjs')
const {safeRelative}=require('./mrpack.cjs')
const net=require('./transfer.cjs')
const {loaderNames}=require('./catalog.cjs')
const base={fabric:'https://meta.fabricmc.net/v2/versions/loader/',quilt:'https://meta.quiltmc.org/v3/versions/loader/'}
const mainClasses={
  fabric:['net.fabricmc.loader.impl.launch.knot.KnotClient','net.fabricmc.loader.launch.knot.KnotClient'],
  quilt:['org.quiltmc.loader.impl.launch.knot.KnotClient'],
  forge:['cpw.mods.bootstraplauncher.BootstrapLauncher','net.minecraftforge.bootstrap.ForgeBootstrap','net.minecraftforge.bootstrap.ForgeBootstrapClient'],
  neoforge:['cpw.mods.bootstraplauncher.BootstrapLauncher','net.neoforged.fml.startup.Client','net.neoforged.fml.startup.ClientMain']
}
function checkVersion(loader,game,v){
  if(typeof loader!=='string'||!Object.hasOwn(loaderNames,loader)||typeof game!=='string'||!/^\d+(?:\.\d+){0,2}$/.test(game))throw Error('Неподдерживаемая версия Minecraft')
  if(loader==='vanilla')return ''
  if(typeof v!=='string'||!/^\d+[a-z0-9+._-]{0,70}$/i.test(v)||v.includes('..')||v.endsWith('.'))throw Error('Неверная версия загрузчика')
  return v
}
const cmp=(a,b)=>b.localeCompare(a,'en',{numeric:true})
function neoPrefix(game){
  const [major,minor,patch]=game.split('.')
  if(major==='1'){
    if(minor==='20'&&Number(patch||0)<2)throw Error('Для Minecraft '+game+' используйте Forge или Fabric.')
    return minor+'.'+(patch||'0')+'.'
  }
  return major+'.'+(minor||'0')+'.'+(patch||'0')+'.'
}
async function releases(loader,game,signal){
  checkVersion(loader,game,'0')
  if(loader==='vanilla')return []
  const stable=/^\d+(?:\.\d+)+$/
  let versions=[]
  if(base[loader]){
    const list=await net.json(base[loader]+game,'loader',signal)
    const releases=list.map(x=>x.loader).filter(l=>l&&stable.test(l.version))
    versions=releases.filter(l=>l.stable!==false).map(l=>l.version).sort(cmp)
    if(loader==='fabric')versions.push(...releases.filter(l=>l.stable===false).map(l=>l.version).sort(cmp))
  }else if(loader==='forge'){
    const url='https://files.minecraftforge.net/net/minecraftforge/forge/'
    const [promos,all]=await Promise.allSettled(['promotions_slim.json','maven-metadata.json'].map(file=>net.json(url+file,'loader',signal)))
    signal.throwIfAborted()
    if(promos.status==='rejected'&&all.status==='rejected')throw promos.reason
    const known=promos.value?.promos||{}
    const full=(all.value?.[game]||[]).filter(x=>x.startsWith(game+'-')).map(x=>x.slice(game.length+1)).sort(cmp)
    versions=[known[game+'-latest'],known[game+'-recommended'],...full].filter(x=>stable.test(x))
  }else if(loader==='neoforge'){
    const prefix=neoPrefix(game)
    const data=await net.json('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge?filter='+prefix,'loader',signal)
    const all=data.versions.filter(x=>x.startsWith(prefix)&&/^\d+(\.\d+)+(-beta(?:\.\d+)?)?$/.test(x)).sort(cmp)
    versions=[...all.filter(x=>stable.test(x)),...all.filter(x=>!stable.test(x))]
  }
  if(!versions.length)throw Error('Для Minecraft '+game+' нет подходящего выпуска '+loaderNames[loader]+'.')
  return [...new Set(versions)].map(v=>checkVersion(loader,game,v))
}
async function latest(loader,game,signal){
  return (await releases(loader,game,signal))[0]||''
}
function mavenName(coordinate){
  if(typeof coordinate!=='string'||!/^[\w.+-]+(:[\w.+-]+){2,3}$/.test(coordinate))throw Error('Некорректное имя библиотеки загрузчика')
  const [group,name,v,extra]=coordinate.split(':')
  return safeRelative([group.replaceAll('.','/'),name,v,name+'-'+v+(extra?'-'+extra:'')+'.jar'].join('/'))
}
async function checks(url,signal){
  for(const mode of ['sha256','sha1']){
    try{
      const raw=await net.bytes(url+'.'+mode,'loader',signal,4096)
      const hash=raw.toString('utf8').trim().split(/\s+/)[0]
      if(new RegExp('^[a-fA-F0-9]{'+(mode==='sha1'?40:64)+'}$').test(hash))return {[mode]:hash.toLowerCase()}
    }catch(e){if(e.status!==404&&e.status!==403)throw e}
  }
  throw Error('Не найдена контрольная сумма загрузчика')
}
function pending(stage,percent,label){return {stage,percent,label,total:0,count:0,transferred:0,done:0}}
function requireProfile(profile,instance){
  const {version,loader}=instance
  const classes=instance.dedicated?['net.fabricmc.loader.impl.launch.knot.KnotServer','net.fabricmc.loader.launch.knot.KnotServer']:mainClasses[loader]
  if(!profile||profile.inheritsFrom!==version||!classes?.includes(profile.mainClass)||!Array.isArray(profile.libs)||!profile.libs.length)
    throw Error('Загрузчик несовместим с Minecraft '+version)
  return profile
}
function loaderPaths(root,instance){
  const {version,loader,loaderVersion}=instance
  checkVersion(loader,version,loaderVersion)
  if(instance.dedicated&&loader!=='fabric')throw Error('Загрузчик сервера должен быть Fabric')
  const dir=inside(root,'loaders',instance.dedicated?'fabric-server':loader,version,loaderVersion)
  return {dir,index:path.join(dir,'blockverse.json'),libraries:path.join(dir,'libraries')}
}
async function cached(root,instance,signal){
  const {index,libraries}=loaderPaths(root,instance)
  const profile=read(index,null)
  if(!profile)return null
  try{
    requireProfile(profile,instance)
    await net.pool(profile.libs,signal,async(spec,guard)=>{
      if(!await net.valid(inside(libraries,safeRelative(spec.rel)),spec,guard))throw Error('Повреждена библиотека загрузчика')
    },4)
    return profile
  }catch(e){signal.throwIfAborted();return null}
}
async function lightLoader(instance,signal,report,dir){
  const {loader,version,loaderVersion}=instance
  const profile=await net.json(base[loader]+version+'/'+loaderVersion+(instance.dedicated?'/server/json':'/profile/json'),'loader',signal)
  const libs=[]
  const source=profile.libraries
  if(!Array.isArray(source)||source.length>150||!source.length)throw Error('Неверный список библиотек загрузчика')
  await net.pool(source,signal,async(lib,guard,i)=>{
    const rel=mavenName(lib.name)
    const url=net.trusted(new URL(rel,lib.url).href,'loader')
    const hash=lib.sha512?{sha512:lib.sha512}:lib.sha256?{sha256:lib.sha256}:lib.sha1?{sha1:lib.sha1}:await checks(url,guard)
    libs[i]={rel,name:lib.name,url,group:'loader',...hash,...(lib.size?{size:lib.size}:{})}
  })
  const result=requireProfile({mainClass:profile.mainClass,inheritsFrom:profile.inheritsFrom,arguments:profile.arguments,libs},instance)
  await net.batch(libs,dir,signal,report,'loader',0,99)
  return result
}
const forgeURL=({loader,version,loaderVersion})=>{
  const v=loader==='forge'?version+'-'+loaderVersion:loaderVersion
  return loader==='forge'?'https://maven.minecraftforge.net/net/minecraftforge/forge/'+v+'/forge-'+v+'-installer.jar':
    'https://maven.neoforged.net/releases/net/neoforged/neoforge/'+v+'/neoforge-'+v+'-installer.jar'
}
async function clientSetup(java,dir,jar,signal,name){
  const log=path.join(dir,'install.log')
  await new Promise((resolve,reject)=>{
    const out=fs.openSync(log,'w')
    let child
    try{
      child=spawn(java,['-Djava.awt.headless=true','-Djava.io.tmpdir='+path.join(dir,'temp'),'-jar',jar,'--installClient',dir],{
        cwd:dir,windowsHide:true,shell:false,stdio:['ignore',out,out],signal,timeout:900000})
    }finally{fs.closeSync(out)}
    child.once('error',reject)
    child.once('close',code=>code===0?resolve():reject(Error('Установщик '+name+' завершился с кодом '+code+'. См. журнал установки.')))
  })
}
async function forgeLoader(instance,signal,report,paths,info,root){
  const {loader,version}=instance
  const name=loaderNames[loader]
  const {dir,libraries:libDir}=paths
  const jar=path.join(dir,'installer.jar'),url=forgeURL(instance)
  const hash=await checks(url,signal)
  if(!await net.valid(jar,hash,signal))await net.download({group:'loader',url,...hash,limit:96*1024**2},jar,signal)
  const client=path.join(dir,'versions',version)
  await f.mkdir(client,{recursive:true})
  await f.mkdir(path.join(dir,'temp'),{recursive:true})
  await atomic(path.join(dir,'launcher_profiles.json'),JSON.stringify({profiles:{},version:3}))
  await atomic(path.join(client,version+'.json'),JSON.stringify(info.m))
  await f.copyFile(info.classpath.at(-1),path.join(client,version+'.jar'))
  report(pending('loader',25,'Установка '+name))
  try{
    await clientSetup(info.java,dir,jar,signal,name)
  }catch(e){
    signal.throwIfAborted()
    const dest=inside(root,'loader-'+loader+'-install.log')
    await f.copyFile(path.join(dir,'install.log'),dest).catch(()=>{})
    throw Error(e.message+' Журнал — '+dest)
  }
  signal.throwIfAborted()
  const matches=(await f.readdir(path.join(dir,'versions'))).filter(v=>v!==version&&v.toLowerCase().includes('forge')&&/^[\w.+-]+$/.test(v))
  if(matches.length!==1)throw Error('Установщик не создал профиль '+name)
  const profile=read(inside(dir,'versions',matches[0],matches[0]+'.json'),null)
  if(!Array.isArray(profile?.libraries))throw Error('Установщик не создал библиотеки '+name)
  const source=profile.libraries.filter(l=>rulesOK(l.rules))
  const libs=[]
  await net.pool(source,signal,async(l,guard,i)=>{
    const data=l.downloads?.artifact
    const rel=safeRelative(data?.path||mavenName(l.name))
    const file=inside(libDir,rel)
    if(!fs.existsSync(file)&&data?.sha1){
      const original=inside(root,'libraries',rel)
      if(await net.valid(original,data,guard)){
        await f.mkdir(path.dirname(file),{recursive:true})
        await f.copyFile(original,file)
      }else if(data.url){
        await net.download({group:'loader',url:data.url,size:data.size,sha1:data.sha1},file,guard)
      }
    }
    if(!fs.existsSync(file))throw Error('Не установлена библиотека '+l.name)
    if(data?.sha1&&data.url&&!await net.valid(file,data,guard))throw Error('Не прошла проверку библиотека '+l.name)
    libs[i]={rel,name:l.name,sha256:await net.digest(file,'sha256',guard)}
  })
  await f.rm(path.join(client,version+'.jar'),{force:true})
  return requireProfile({mainClass:profile.mainClass,inheritsFrom:profile.inheritsFrom,arguments:profile.arguments,libs},instance)
}
// Forge and NeoForge use their own Java installer during explicit setup or launch,
// in a directory that never contains mod files, worlds or the user's Minecraft profile.
async function prepare(root,instance,signal,report,info){
  const {loader}=instance
  if(loader==='vanilla')return null
  const paths=loaderPaths(root,instance)
  const previous=await cached(root,instance,signal)
  if(previous)return previous
  report(pending('loader',0,'Подготовка '+loaderNames[loader]))
  const tmp=paths.dir+'-'+randomUUID()+'.tmp'
  const dir=path.join(tmp,'libraries')
  await f.mkdir(dir,{recursive:true})
  try{
    const profile=base[loader]?await lightLoader(instance,signal,report,dir):
      await forgeLoader(instance,signal,report,{dir:tmp,libraries:dir},info,root)
    await atomic(path.join(tmp,'blockverse.json'),JSON.stringify(profile))
    signal.throwIfAborted()
    if(fs.existsSync(paths.dir))await f.rename(paths.dir,paths.dir+'.previous-'+randomUUID())
    await f.rename(tmp,paths.dir)
    return profile
  }finally{await f.rm(tmp,{recursive:true,force:true,maxRetries:2}).catch(()=>{})}
}
function combine(info,instance,profile,dir){
  const cwd=dir
  if(!profile)return {...info,cwd,instance:instance.id}
  requireProfile(profile,instance)
  const libDir=loaderPaths(info.root,instance).libraries
  const names=new Set(profile.libs.map(x=>x.name.split(':').slice(0,2).join(':')))
  const added=profile.libs.map(x=>inside(libDir,safeRelative(x.rel)))
  const baseLibs=libraries(info.m)
  const vanilla=info.classpath.slice(0,-1).filter((_,i)=>{
    const parts=baseLibs[i].path.split('/')
    const name=parts.slice(0,-3).join('.')+':'+parts.at(-3)
    return !names.has(name)||parts.at(-1).includes('natives-')
  })
  const args={}
  for(const kind of ['jvm','game'])args[kind]=[...info.m.arguments[kind],...(profile.arguments?.[kind]||[])]
  const m={...info.m,arguments:args,mainClass:profile.mainClass}
  return {...info,m,cwd,libDir,instance:instance.id,classpath:[...added,...vanilla,info.classpath.at(-1)]}
}
function present(root,instance){
  try{
    if(instance.loader==='vanilla')return true
    const {index,libraries}=loaderPaths(root,instance)
    const profile=requireProfile(read(index,null),instance)
    return profile.libs.every(l=>fs.existsSync(inside(libraries,safeRelative(l.rel))))
  }catch{return false}
}
module.exports={latest,releases,present,prepare,combine,loaderPaths,mavenName,checkVersion,forgeURL,neoPrefix}
