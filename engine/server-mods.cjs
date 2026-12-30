'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const {inside,read,atomic}=require('./install.cjs')
const {getInstance,instanceDir,ensureTree}=require('./addons.cjs')
const {safeRelative,itemFromPath,keyOf}=require('./mrpack.cjs')
const transfer=require('./transfer.cjs')
const loaders=require('./loaders.cjs')

function worldProfile(config,world){
  if(!world.fabric||world.fabric==='manual')return null
  const profile=getInstance(config,world.fabric)
  if(profile.loader!=='fabric'||profile.version!==world.version)
    throw Error('Для сервера нужен профиль Fabric той же версии Minecraft')
  loaders.checkVersion('fabric',world.version,profile.loaderVersion)
  return profile
}
function serverItems(profile){
  return profile.items.filter(i=>i.kind==='mod'&&!i.disabled&&i.serverSide!=='unsupported')
}
function modList(config,world){
  const profile=worldProfile(config,world)
  if(!profile)throw Error('Выберите профиль Fabric из Modrinth')
  const lines=['Minecraft Java '+profile.version+' · Fabric Loader '+profile.loaderVersion]
  if(profile.pack)lines.push('Сборка '+profile.title+' '+profile.pack.number)
  for(const i of serverItems(profile)){
    const url=/^[\w-]+$/.test(i.project)&&/^[\w-]+$/.test(i.release)?' https://modrinth.com/mod/'+i.project+'/version/'+i.release:''
    lines.push(path.basename(i.rel)+url)
  }
  return lines.join('\r\n')
}
// Freeze a verified copy for each run. Never overwrite the user's mods folder.
async function snapshot(root,profile,signal){
  const cache=inside(root,'cache')
  await ensureTree(root,cache,true)
  const dir=await fs.mkdtemp(path.join(cache,'server-mods-'))
  const cleanup=()=>fs.rm(dir,{force:true,recursive:true,maxRetries:3}).catch(()=>{})
  try{
    const items=serverItems(profile)
    const seen=new Set()
    for(const i of items){
      if(itemFromPath(safeRelative(i.rel))!=='mod'||seen.has(keyOf(i.rel))||!/^[a-f0-9]{128}$/i.test(i.sha512))
        throw Error('Проверьте файлы профиля Fabric')
      seen.add(keyOf(i.rel))
    }
    await transfer.pool(items,signal,async(item,guard)=>{
      const from=inside(instanceDir(root,profile),item.rel)
      const to=inside(dir,path.basename(item.rel))
      await ensureTree(root,path.dirname(from))
      const stat=await fs.lstat(from)
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==item.size)throw Error('Проверьте мод «'+item.title+'»')
      await fs.copyFile(from,to,fs.constants.COPYFILE_EXCL)
      if(!await transfer.valid(to,item,guard))throw Error('Мод «'+item.title+'» изменён. Переустановите его в Modrinth.')
    },3)
    signal.throwIfAborted()
    return {dir,cleanup,count:items.length}
  }catch(e){await cleanup();throw e}
}
async function prepareFabric(root,world,config,cwd,info,signal,report){
  const profile=worldProfile(config,world)
  const pin=path.join(cwd,'blockverse-fabric.json')
  const previous=read(pin,null)
  const loaderVersion=profile?.loaderVersion||(previous?.version===world.version&&previous.loaderVersion)||await loaders.latest('fabric',world.version,signal)
  const server={version:world.version,loader:'fabric',loaderVersion,dedicated:true}
  const meta=await loaders.prepare(root,server,signal,report)
  const base=loaders.loaderPaths(root,server).libraries
  const cp=meta.libs.map(l=>inside(base,safeRelative(l.rel)))
  if(cp.some(file=>file.includes(path.delimiter)))throw Error('Уберите разделитель путей из имени папки лаунчера')
  const manual=path.join(cwd,'mods')
  if(!profile){
    await ensureTree(root,manual,true)
    await atomic(pin,JSON.stringify({version:world.version,loaderVersion}))
  }
  const files=profile?await snapshot(root,profile,signal):{dir:manual}
  return {...info,loaderVersion,cleanup:files.cleanup,count:files.count,
    args:['-Dfabric.gameJarPath='+info.jar,'-Dfabric.modsFolder='+files.dir,'-cp',cp.join(path.delimiter),meta.mainClass]}
}
module.exports={worldProfile,serverItems,modList,snapshot,prepareFabric}
