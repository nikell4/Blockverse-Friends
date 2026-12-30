'use strict'
const f=require('node:fs/promises')
const path=require('node:path')
const {promisify}=require('node:util')
const {inflateRaw,crc32}=require('node:zlib')
const {trusted,checkHash}=require('./transfer.cjs')
const inflate=promisify(inflateRaw)
const maxPack=192*1024*1024
const text=new TextDecoder('utf-8',{fatal:true})
const loaders={'fabric-loader':'fabric','quilt-loader':'quilt',forge:'forge',neoforge:'neoforge'}
function safeRelative(rel){
  if(typeof rel!=='string'||!rel||rel.length>460||/[\\:*?"<>|\u0000-\u001F\u007F]/.test(rel))throw Error('Недопустимое имя файла в сборке')
  const parts=rel.split('/')
  if(parts.length>34||parts.some(p=>!p||/[. ]$/.test(p)||p.length>235||/^(con|aux|prn|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(p)))
    throw Error('Недопустимый путь в сборке')
  if(/\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|wsf|wsh|hta|cpl|msc|msp|msi|scr|reg|lnk|url|dll|sys|scf|jse|pif|chm)$/i.test(rel))
    throw Error('В сборке обнаружен неподдерживаемый исполняемый файл Windows')
  return rel
}
const keyOf=key=>key.normalize('NFC').toLowerCase()
function zipEntries(buf){
  const broken=()=>{throw Error('Архив .mrpack повреждён или использует неподдерживаемый формат ZIP')}
  if(buf.length<22||buf.length>maxPack)broken()
  let end=buf.length-22
  while(end>=Math.max(0,buf.length-65557)){
    if(buf.readUInt32LE(end)===0x06054b50&&end+22+buf.readUInt16LE(end+20)===buf.length)break
    end--
  }
  if(end<Math.max(0,buf.length-65557)||buf.readUInt32LE(end+4)!==0)broken()
  const count=buf.readUInt16LE(end+10)
  let at=buf.readUInt32LE(end+16),expanded=0
  const upper=at
  if(count!==buf.readUInt16LE(end+8)||count>14000||at+buf.readUInt32LE(end+12)!==end)broken()
  const result=new Map()
  for(let i=0;i<count;i++){
    if(at+46>end||buf.readUInt32LE(at)!==0x02014b50)broken()
    const flags=buf.readUInt16LE(at+8),method=buf.readUInt16LE(at+10)
    const checksum=buf.readUInt32LE(at+16),compressed=buf.readUInt32LE(at+20),size=buf.readUInt32LE(at+24)
    const n=buf.readUInt16LE(at+28),entry=buf.subarray(at+46,at+46+n)
    const name=text.decode(entry),offset=buf.readUInt32LE(at+42)
    const type=buf.readUInt16LE(at+40)&0xf000
    if((flags&1)||![0,8].includes(method)||type===0xa000||size>128*1024*1024||offset+30>upper)broken()
    if((expanded+=size)>768*1024*1024)throw Error('Слишком большой объём данных внутри .mrpack')
    if(buf.readUInt32LE(offset)!==0x04034b50||buf.readUInt16LE(offset+8)!==method||buf.readUInt16LE(offset+26)!==n||
       !entry.equals(buf.subarray(offset+30,offset+30+n)))broken()
    const begin=offset+30+n+buf.readUInt16LE(offset+28)
    if(begin+compressed>upper)broken()
    at+=46+n+buf.readUInt16LE(at+30)+buf.readUInt16LE(at+32)
    if(name.endsWith('/'))continue
    safeRelative(name)
    if(result.has(name))throw Error('В .mrpack повторяются имена файлов')
    result.set(name,{size,async contents(){
      const data=buf.subarray(begin,begin+compressed)
      const bytes=method===8?await inflate(data,{maxOutputLength:Math.max(1,size)}):data
      if(bytes.length!==size||crc32(bytes)!==checksum)broken()
      return bytes
    }})
  }
  if(at!==end)broken()
  return result
}
function itemFromPath(rel){
  if(/^mods\/[^/]+\.jar$/i.test(rel))return 'mod'
  if(/^resourcepacks\/[^/]+\.zip$/i.test(rel))return 'resourcepack'
  if(/^shaderpacks\/[^/]+\.zip$/i.test(rel))return 'shader'
  return ''
}
function projectFrom(urls){
  for(const url of urls){
    const hit=/^https:\/\/cdn\.modrinth\.com\/data\/([a-zA-Z0-9]+)\/versions\/([a-zA-Z0-9]+)\//.exec(url)
    if(hit)return {project:hit[1],release:hit[2]}
  }
  return {}
}
async function parsePack(buf){
  const entries=zipEntries(buf),idx=entries.get('modrinth.index.json')
  if(!idx||idx.size>6*1024*1024)throw Error('В .mrpack нет корректного modrinth.index.json')
  let m
  try{m=JSON.parse(text.decode(await idx.contents()))}catch{throw Error('Не удалось прочитать modrinth.index.json')}
  if(m?.formatVersion!==1||m.game!=='minecraft'||!Array.isArray(m.files)||!m.dependencies?.minecraft||
    typeof m.name!=='string'||m.name.length>256||m.files.length>3500)throw Error('Неподдерживаемая сборка Modrinth')
  const types=Object.keys(m.dependencies).filter(k=>k!=='minecraft')
  if(types.length>1||types.some(t=>!Object.hasOwn(loaders,t)))throw Error('Сборка требует неподдерживаемый загрузчик')
  const loader=loaders[types[0]]||'vanilla'
  const loaderVersion=types.length?m.dependencies[types[0]]:''
  if(typeof loaderVersion!=='string'||types.length&&!/^[0-9][0-9a-zA-Z.+_-]{0,70}$/.test(loaderVersion))throw Error('Некорректная версия загрузчика')
  const byPath=new Map()
  for(const entry of m.files){
    if(entry?.env?.client==='unsupported')continue
    const rel=safeRelative(entry?.path),key=keyOf(rel)
    if(byPath.has(key))throw Error('Повтор файла в сборке — '+rel)
    if(!Array.isArray(entry.downloads)||!entry.downloads.length||entry.downloads.length>12)throw Error('Нет источника файла '+rel)
    const urls=entry.downloads.map(u=>trusted(u,'pack'))
    const size=entry.fileSize
    if(!Number.isSafeInteger(size)||size<=0||size>1024**3)throw Error('Некорректный размер файла '+rel)
    const task={...projectFrom(urls),group:'pack',rel,urls,size,sha1:entry.hashes?.sha1,sha512:entry.hashes?.sha512,optional:entry.env?.client==='optional'}
    if(checkHash(task).length!==2)throw Error('Неполные контрольные суммы '+rel)
    task.serverSide=entry.env?.server
    byPath.set(key,task)
  }
  for(const layer of ['overrides/','client-overrides/']){
    const seen=new Set()
    for(const [name,entry] of entries){
      if(!name.startsWith(layer))continue
      const rel=safeRelative(name.slice(layer.length)),key=keyOf(rel)
      if(seen.has(key))throw Error('Конфликт файлов в сборке')
      seen.add(key)
      byPath.set(key,{rel,size:entry.size,serverSide:layer==='client-overrides/'?'unsupported':undefined,async write(file,signal){
        const data=await entry.contents()
        signal.throwIfAborted()
        await f.mkdir(path.dirname(file),{recursive:true})
        await f.writeFile(file,data,{flag:'wx',signal})
      }})
    }
  }
  const tasks=[...byPath.values()]
  if(tasks.reduce((n,t)=>n+t.size,0)>12*1024**3)throw Error('Сборка превышает 12 ГБ')
  if(loader==='vanilla'&&tasks.some(t=>itemFromPath(t.rel)==='mod'))throw Error('Сборка с модами не указывает загрузчик')
  return {title:m.name.trim()||'Моя сборка',number:String(m.versionId||'').slice(0,90),description:String(m.summary||'').slice(0,450),version:m.dependencies.minecraft,loader,loaderVersion,tasks}
}
module.exports={parsePack,itemFromPath,safeRelative,keyOf,maxPack}
