'use strict'
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {inflateRawSync}=require('node:zlib')
const {atomic,rulesOK,inside}=require('./install.cjs')

function nick(name){
  if(typeof name!=='string'||!/^[A-Za-z0-9_]{3,16}$/.test(name))throw Error('Ник должен содержать от 3 до 16 латинских букв, цифр или знаков _')
  return name
}
function uuid(name){
  const b=crypto.createHash('md5').update('OfflinePlayer:'+nick(name),'utf8').digest()
  b[6]=(b[6]&15)|48
  b[8]=(b[8]&63)|128
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
}
function slot(name){
  const b=Buffer.from(uuid(name).replaceAll('-',''),'hex')
  const code=b.readInt32BE(0)^b.readInt32BE(4)^b.readInt32BE(8)^b.readInt32BE(12)
  const i=((code%18)+18)%18
  return (i<9?'slim/':'wide/')+['alex','ari','efe','kai','makena','noor','steve','sunny','zuri'][i%9]
}
// Only version.json is read. Nothing from the game archive is distributed or extracted.
function packVersion(jar){
  const b=fs.readFileSync(jar)
  const end=b.lastIndexOf(Buffer.from('504b0506','hex'))
  if(end<0)throw Error('Архив игры повреждён')
  let p=b.readUInt32LE(end+16)
  while(p<end && b.readUInt32LE(p)===0x02014b50){
    const n=b.readUInt16LE(p+28)
    if(b.toString('utf8',p+46,p+46+n)==='version.json'){
      const local=b.readUInt32LE(p+42)
      const start=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28)
      const bytes=b.subarray(start,start+b.readUInt32LE(p+20))
      const v=JSON.parse((b.readUInt16LE(p+10)===8?inflateRawSync(bytes,{maxOutputLength:65536}):bytes).toString('utf8'))
      const pv=v.pack_version
      const major=pv.resource_major??pv.resource
      if(!Number.isInteger(major))break
      return {major,minor:pv.resource_minor??0,world:v.world_version}
    }
    p+=46+n+b.readUInt16LE(p+30)+b.readUInt16LE(p+32)
  }
  throw Error('Игра не сообщает формат для скина. Отключите локальные скины.')
}
async function applySkins(info,skins,quickPlay=false){
  const {cwd,classpath}=info
  const f=fs.promises,opts=path.join(cwd,'options.txt')
  const name='BlockverseFriends-local',identifier='file/'+name
  const folder=inside(cwd,'resourcepacks',name)
  const textures=path.join(folder,'assets','minecraft','textures','entity','player')
  const players=Object.keys(skins)
  const existing=fs.existsSync(opts)
  const pv=players.length||!existing?packVersion(classpath.at(-1)):null
  let text=existing?await f.readFile(opts,'utf8'):'version:'+pv.world+'\nlang:ru_ru\n'+(quickPlay?'onboardAccessibility:false\n':'')
  const line=/^resourcePacks:(.*)$/m
  const match=text.match(line)
  if(!players.length && !match?.[1].includes(identifier)){
    if(!existing)await atomic(opts,text)
    return
  }
  let packs
  try{packs=match?JSON.parse(match[1]):['vanilla'];if(!Array.isArray(packs))throw Error()}
  catch{throw Error('Невозможно прочитать resourcePacks в options.txt. Список оставлен без изменений.')}
  packs=packs.filter(x=>x!==identifier)
  if(players.length){
    const pack={description:'Blockverse Friends • Локальные скины'}
    if(pv.major>=65){
      pack.min_format=[pv.major,pv.minor]
      pack.max_format=[pv.major,pv.minor]
    }else pack.pack_format=pv.major
    await atomic(path.join(folder,'pack.mcmeta'),JSON.stringify({pack}))
    const keep=new Set()
    for(const player of players){
      const key=slot(player)
      if(keep.has(key))throw Error('У двух ников совпадает стандартный скин')
      keep.add(key)
      await atomic(inside(textures,key+'.png'),Buffer.from(skins[player],'base64'))
    }
    for(const model of ['slim','wide']){
      for(const id of ['alex','ari','efe','kai','makena','noor','steve','sunny','zuri']){
        const key=model+'/'+id
        if(!keep.has(key))await f.unlink(inside(textures,key+'.png')).catch(e=>{if(e.code!=='ENOENT')throw e})
      }
    }
    packs.push(identifier)
  }
  const newLine='resourcePacks:'+JSON.stringify(packs)
  const updated=match?text.replace(line,()=>newLine):text.trimEnd()+'\n'+newLine+'\n'
  if(updated!==text)await atomic(opts,updated)
}
function launchArgs(info,name,ram,address){
  const {m,classpath,cwd,root}=info
  const features={is_quick_play_multiplayer:!!address}
  const vars={
    auth_player_name:nick(name),auth_uuid:uuid(name).replaceAll('-',''),auth_access_token:'0',
    clientid:'',auth_xuid:'',user_type:'legacy',version_type:'release',version_name:m.id,
    game_directory:cwd,assets_root:path.join(root,'assets'),assets_index_name:m.assetIndex.id,
    launcher_name:'BlockverseFriends',launcher_version:'1.8.1',natives_directory:path.join(cwd,'natives'),
    library_directory:info.libDir||path.join(root,'libraries'),classpath_separator:';',
    quickPlayMultiplayer:address,classpath:classpath.join(';')
  }
  function args(list){
    return list.flatMap(x=>typeof x==='string'?[x]:rulesOK(x.rules,features)?[x.value].flat():[])
      .map(x=>x.replace(/\$\{(\w+)\}/g,(_,key)=>{
        if(vars[key]===undefined)throw Error('Неизвестный параметр Minecraft '+key)
        return vars[key]
      }))
  }
  if(!Number.isInteger(ram)||ram<2||ram>16)throw Error('Проверьте объём памяти')
  const cmd=['-Xms512M','-Xmx'+ram+'G','-XX:+UseG1GC',...args(m.arguments.jvm),m.mainClass,...args(m.arguments.game)]
  if(address&&!cmd.includes('--quickPlayMultiplayer'))throw Error('В этой версии нет Quick Play')
  if(cmd.join(' ').length>31000)throw Error('Слишком длинный путь для запуска игры в Windows')
  return cmd
}
module.exports={nick,uuid,slot,packVersion,applySkins,launchArgs}

