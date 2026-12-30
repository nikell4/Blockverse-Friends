'use strict'
const net=require('./transfer.cjs')
const {safeRelative}=require('./mrpack.cjs')
const kinds=['mod','shader','resourcepack','modpack']
const loaderNames={fabric:'Fabric',neoforge:'NeoForge',forge:'Forge',quilt:'Quilt',vanilla:'Vanilla'}
const folders={mod:'mods',shader:'shaderpacks',resourcepack:'resourcepacks'}
const api='https://api.modrinth.com/v2/'
const pageSize=12
const id=value=>{
  if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(value))throw Error('Неверный идентификатор Modrinth')
  return value
}
function label(value,len=140){return String(value??'').replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]+/g,' ').trim().slice(0,len)}
function icon(value){
  try{
    const link=new URL(net.trusted(value,'cdn'))
    if(link.pathname.startsWith('/data/')&&/\.(png|jpe?g|webp|gif|avif)$/i.test(link.pathname))return link.href
  }catch{}
  return ''
}
function summary(row){
  return {project:id(row.project_id||row.id),title:label(row.title),kind:row.project_type,description:label(row.description,480),icon:icon(row.icon_url),author:label(row.author,80),serverSide:row.server_side,
    downloads:Math.max(0,Number(row.downloads)||0),loaders:(row.categories||row.loaders||[]).filter(v=>Object.hasOwn(loaderNames,v)),
    tags:(row.display_categories||row.categories||[]).filter(v=>typeof v==='string'&&!Object.hasOwn(loaderNames,v)).slice(0,4).map(v=>label(v,40))}
}
function filters(kind,loader){
  if(kind==='mod')return [loader]
  if(kind==='modpack'&&loader!=='any')return [loader]
  if(kind==='shader')return ['iris']
  return []
}
function compatible(version,kind,game,loader){
  const expected=filters(kind,loader)
  return version?.game_versions?.includes(game)&&(!expected.length||expected.some(x=>version.loaders?.includes(x)))
}
function primary(v,kind){
  const extension={mod:'.jar',resourcepack:'.zip',shader:'.zip',modpack:'.mrpack'}[kind]
  const files=v.files?.filter(x=>typeof x.filename==='string'&&x.filename.toLowerCase().endsWith(extension)&&!x.filename.includes('/'))
  return files?.find(x=>x.primary)||files?.[0]
}
function fileTask(v,kind){
  const file=primary(v,kind)
  if(!file)throw Error('У проекта нет файла нужного формата')
  const name=safeRelative(file.filename)
  const size=file.size
  if(!Number.isSafeInteger(size)||size<=0||size>1024**3)throw Error('Недопустимый размер файла '+name)
  const url=net.trusted(file.url,'cdn')
  if(!new URL(url).pathname.startsWith('/data/'+id(v.project_id)+'/'))throw Error('Ссылка не принадлежит выбранному проекту')
  const task={rel:kind==='modpack'?name:folders[kind]+'/'+name,size,url,sha512:file.hashes?.sha512,sha1:file.hashes?.sha1}
  if(net.checkHash(task).length!==2)throw Error('Modrinth не сообщил обе контрольные суммы')
  return task
}
function versionInfo(v,kind){
  return {release:id(v.id),number:label(v.version_number,90),name:label(v.name,120),type:v.version_type,
    date:v.date_published,size:primary(v,kind)?.size||0,loaders:v.loaders?.filter(x=>Object.hasOwn(loaderNames,x))||[]}
}
function checkScope(game,loader,kind){
  if(typeof game!=='string'||!/^\d+(\.\d+){0,2}$/.test(game)||!kinds.includes(kind))throw Error('Проверьте тип проекта и версию игры')
  if(!(kind==='modpack'&&loader==='any')&&!Object.hasOwn(loaderNames,loader))throw Error('Неизвестный загрузчик')
  if(kind==='mod'&&loader==='vanilla')throw Error('Для модов выберите загрузчик')
  if(kind==='shader'&&!['fabric','neoforge'].includes(loader))throw Error('Для шейдеров Iris выберите Fabric или NeoForge')
}
class Catalog{
  constructor(request=net.json){
    this.request=request
    this.cache=new Map()
  }
  async get(endpoint,params,signal){
    const url=api+endpoint+(params?'?'+new URLSearchParams(params):'')
    const hit=this.cache.get(url)
    signal?.throwIfAborted()
    if(hit&&hit.until>Date.now())return hit.value
    const value=await this.request(url,'api',signal)
    if(this.cache.size>=72)this.cache.delete(this.cache.keys().next().value)
    this.cache.set(url,{value,until:Date.now()+180000})
    return value
  }
  async search({version,loader,kind,query,sort,offset},signal){
    checkScope(version,loader,kind)
    const facets=[['project_type:'+kind],['versions:'+version]]
    for(const l of filters(kind,loader))facets.push(['categories:'+l])
    if(kind==='mod'||kind==='modpack')facets.push(['client_side!=unsupported'])
    const start=Number.isSafeInteger(offset)?Math.min(Math.max(0,offset),9900):0
    const index=['downloads','newest','updated','follows','relevance'].includes(sort)?sort:'relevance'
    const data=await this.get('search',{query:label(query,96),facets:JSON.stringify(facets),offset:start,limit:pageSize,index},signal)
    if(!Array.isArray(data.hits))throw Error('Не удалось прочитать результаты Modrinth')
    return {hits:data.hits.filter(x=>x.project_type===kind&&x.client_side!=='unsupported').map(summary),total:Math.max(0,Number(data.total_hits)||0),offset:start,pageSize}
  }
  async project(project,signal){
    const p=await this.get('project/'+id(project),null,signal)
    if(!p?.id||!kinds.includes(p.project_type)||p.client_side==='unsupported')throw Error('Проект недоступен для клиентской установки')
    return summary(p)
  }
  async versions(project,version,loader,kind,signal){
    checkScope(version,loader,kind)
    const l=filters(kind,loader),params={game_versions:JSON.stringify([version])}
    if(l.length)params.loaders=JSON.stringify(l)
    const data=await this.get('project/'+id(project)+'/version',params,signal)
    if(!Array.isArray(data))throw Error('Не удалось прочитать версии проекта')
    return data.filter(v=>v.project_id===project&&compatible(v,kind,version,loader)&&primary(v,kind)&&!['unlisted','archived','draft'].includes(v.status))
      .sort((a,b)=>Number(b.version_type==='release')-Number(a.version_type==='release')||Date.parse(b.date_published)-Date.parse(a.date_published))
  }
  async releases({project,version,loader,kind},signal){
    return (await this.versions(project,version,loader,kind,signal)).map(x=>versionInfo(x,kind))
  }
  async resolve({project,version,loader,kind,release},installed,signal){
    checkScope(version,loader,kind)
    const tasks=[],planned=new Map(),existing=new Map(installed.filter(i=>i.project).map(i=>[i.project,i]))
    const ensure=async (projectId,requiredVersion,expectedKind,reason,depth)=>{
      if(depth>14||planned.size>=80)throw Error('Слишком много связанных проектов')
      signal.throwIfAborted()
      let selected
      if(!projectId&&requiredVersion){
        selected=await this.get('version/'+id(requiredVersion),null,signal)
        projectId=selected.project_id
      }
      if(!projectId)throw Error('Проект требует внешнюю зависимость. Откройте страницу автора для подробностей.')
      const prior=planned.get(projectId)
      if(prior){
        if(requiredVersion&&prior.release!==requiredVersion)throw Error('Два мода требуют разные версии '+prior.title)
        return prior
      }
      const current=existing.get(projectId)
      if(current&&depth&&(!requiredVersion||current.release===requiredVersion)){
        if(current.disabled)throw Error('Включите зависимость «'+current.title+'» в библиотеке')
        return current
      }
      const info=await this.project(projectId,signal)
      if(info.project!==projectId||expectedKind&&info.kind!==expectedKind||info.kind==='modpack')throw Error('Неверный тип проекта')
      if(current?.bundled)throw Error('Файл «'+info.title+'» входит в сборку. Для другой версии создайте отдельный профиль.')
      if(requiredVersion)selected=selected||await this.get('version/'+id(requiredVersion),null,signal)
      else selected=(await this.versions(projectId,version,loader,info.kind,signal))[0]
      if(!selected||requiredVersion&&selected.id!==requiredVersion||selected.project_id!==projectId||!compatible(selected,info.kind,version,loader))
        throw Error('Нет совместимой версии «'+info.title+'» для '+version+' и '+loaderNames[loader]+'.')
      const task=fileTask(selected,info.kind)
      const record={project:projectId,release:id(selected.id),kind:info.kind,title:info.title,icon:info.icon,number:label(selected.version_number,96),
        rel:task.rel,sha512:task.sha512,size:task.size,required:[],conflicts:[],disabled:false,reason,serverSide:info.serverSide}
      planned.set(projectId,record)
      tasks.push({...task,record,old:current})
      for(const dep of selected.dependencies||[]){
        if(dep.dependency_type==='incompatible'){
          if(dep.project_id||dep.version_id)record.conflicts.push({project:dep.project_id,release:dep.version_id})
          continue
        }
        if(dep.dependency_type!=='required')continue
        const item=await ensure(dep.project_id,dep.version_id,null,info.title,depth+1)
        record.required.push({project:item.project,release:dep.version_id||null})
      }
      // Shader packs contain graphics only. Include the runtime and its declared dependencies.
      if(info.kind==='shader'&&!record.required.some(x=>x.project==='YL57xq9U')){
        const iris=await ensure('YL57xq9U',null,'mod',info.title,depth+1)
        record.required.push({project:iris.project,release:null})
      }
      return record
    }
    await ensure(id(project),release,kind,'',0)
    const all=new Map([...existing,...planned])
    for(const item of all.values()){
      if(item.disabled)continue
      for(const dep of item.required||[]){
        const actual=all.get(dep.project)
        if(!actual||actual.disabled||dep.release&&actual.release!==dep.release)
          throw Error('Установка нарушит зависимость «'+item.title+'». Выберите другой выпуск либо отдельный профиль.')
      }
      for(const bad of item.conflicts||[]){
        const other=bad.project?all.get(bad.project):[...all.values()].find(x=>x.release===bad.release)
        if(other&&!other.disabled&&(!bad.release||bad.release===other.release))throw Error('Несовместимые дополнения — '+item.title+' и '+other.title+'.')
      }
    }
    return tasks
  }
}
module.exports={Catalog,loaderNames,kinds,checkScope,primary,fileTask,versionInfo,id,label,icon,folders}
