'use strict'
const path=require('node:path')
const fs=require('node:fs')
const f=fs.promises
const {randomBytes,randomUUID}=require('node:crypto')
const {inside,atomic}=require('./install.cjs')
const net=require('./transfer.cjs')
const loaders=require('./loaders.cjs')
const {Catalog,loaderNames,checkScope,id,label,fileTask}=require('./catalog.cjs')
const {parsePack,maxPack,safeRelative,itemFromPath,keyOf}=require('./mrpack.cjs')
function getInstance(config,id){
  const instance=config.instances.find(x=>x.id===id)
  if(!instance||!/^[a-f0-9]{16}$/.test(instance.id))throw Error('Профиль игры не найден')
  return instance
}
function newId(){return randomBytes(8).toString('hex')}
const onDisk=item=>item.rel+(item.disabled?'.disabled':'')
function uniqueTitle(title,existing){
  let value=title
  for(let n=2;existing.some(x=>keyOf(x.title)===keyOf(value));n++)value=title+' ('+n+')'
  return value
}
function instanceDir(root,instance){
  if(!/^[a-f0-9]{16}$/.test(instance.id))throw Error('Некорректный путь профиля')
  return inside(root,'instances',instance.id)
}
async function ensureTree(root,target,create=false){
  const rel=path.relative(root,target)
  let current=root
  for(const name of rel.split(path.sep)){
    current=inside(root,path.relative(root,current),name)
    if(create)await f.mkdir(current).catch(e=>{if(e.code!=='EEXIST')throw e})
    const stat=await f.lstat(current)
    if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Нельзя использовать ссылку вместо папки профиля')
  }
}
async function actualFile(root,instance,item){
  const file=inside(instanceDir(root,instance),safeRelative(onDisk(item)))
  await ensureTree(root,path.dirname(file))
  if(!await net.valid(file,item))throw Error('Файл «'+item.title+'» отсутствует или был изменён вручную. Проверьте папку профиля.')
  return file
}
function checkTargets(instance,tasks){
  const seen=new Set()
  for(const task of tasks){
    const key=keyOf(safeRelative(task.rel))
    if(seen.has(key))throw Error('В установке повторяется имя '+task.rel)
    seen.add(key)
    if(instance?.items.some(i=>i.id!==task.old?.id&&keyOf(i.rel)===key))throw Error('В профиле уже есть файл '+task.rel)
  }
}
function schedule(instance,item,enabled){
  if(!['resourcepack','shader'].includes(item.kind))return
  const file=path.basename(item.rel)
  const list=instance.pending||[]
  instance.pending=list.filter(x=>x.kind!==item.kind||item.kind==='resourcepack'&&x.file!==file)
  instance.pending.push({kind:item.kind,file,enabled})
}
function propertyEscape(s){
  return s.replace(/[^\x20-\x7e]|[\\:=#!]/g,x=>x.charCodeAt(0)>126?'\\u'+x.charCodeAt(0).toString(16).padStart(4,'0'):'\\'+x)
}
async function applyPending(root,instance){
  const cwd=instanceDir(root,instance)
  if(!instance.pending?.length)return
  for(const change of instance.pending){
    const name=safeRelative(change.file)
    if(name.includes('/'))throw Error('Некорректное имя пакета')
    if(change.kind==='resourcepack'){
      const file=path.join(cwd,'options.txt')
      const text=await f.readFile(file,'utf8')
      const re=/^resourcePacks:(.*)$/m,match=text.match(re)
      let packs
      try{packs=match?JSON.parse(match[1]):['vanilla'];if(!Array.isArray(packs))throw Error()}catch{throw Error('Не удалось прочитать список ресурспаков. Проверьте options.txt.')}
      packs=packs.filter(x=>x!=='file/'+name)
      if(change.enabled){
        const skin=packs.indexOf('file/BlockverseFriends-local')
        packs.splice(skin<0?packs.length:skin,0,'file/'+name)
      }
      const line='resourcePacks:'+JSON.stringify(packs)
      await atomic(file,match?text.replace(re,()=>line):text.trimEnd()+'\n'+line+'\n')
    }else if(change.kind==='shader'){
      const file=path.join(cwd,'config','iris.properties')
      await ensureTree(root,path.dirname(file),true)
      let text=await f.readFile(file,'latin1').catch(e=>{if(e.code==='ENOENT')return '';throw e})
      text=text.split(/\r?\n/).filter(line=>!/^\s*(shaderPack|enableShaders)\s*[:=]/.test(line)).join('\n').trimEnd()
      text+='\nshaderPack='+(change.enabled?propertyEscape(name):'')+'\nenableShaders='+change.enabled+'\n'
      await atomic(file,Buffer.from(text,'latin1'))
    }
  }
}
function briefPlan(plan){
  const {token,loader,loaderVersion,title,version,pack,instance,tasks}=plan
  const base=tasks.filter(x=>!x.optional)
  const optional=tasks.filter(x=>x.optional)
  const sum=list=>list.reduce((n,t)=>n+t.size,0)
  const modCount=list=>list.filter(t=>itemFromPath(t.rel)==='mod').length
  const order={mod:0,shader:1,resourcepack:2,other:3}
  const manifest=pack?tasks.map(t=>({path:t.rel,kind:itemFromPath(t.rel)||'other',size:t.size,optional:!!t.optional}))
    .sort((a,b)=>order[a.kind]-order[b.kind]||a.path.localeCompare(b.path,'ru')):[]
  return {token,title,version,loader,loaderVersion,pack:!!pack,target:instance?.title||plan.newTitle,
    number:pack?pack.number:tasks[0].record.number,kind:pack?'modpack':tasks[0].record.kind,
    count:base.length,optional:optional.length,size:sum(base),optionalSize:sum(optional),
    changes:pack?[]:tasks.map(t=>({name:t.record.title,number:t.record.number,from:t.old?.number||'',reason:t.record.reason})),
    manifest,mods:pack?modCount(base):0,optionalMods:pack?modCount(optional):0}
}
class Addons{
  constructor(root,installer,catalog=new Catalog()){
    this.root=root
    this.installer=installer
    this.catalog=catalog
    this.pending=null
    this.lookups=new Map()
  }
  // Only the native file picker supplies local. Keep the path in the main process.
  selectPack(p,local){
    this.abort('plan')
    this.abort('packLocal')
    let choice,title
    if(local){
      if(!local.toLowerCase().endsWith('.mrpack'))throw Error('Выберите файл .mrpack')
      choice={local}
      title=path.basename(local)
    }else{
      if(p?.local!==undefined||p?.kind!=='modpack')throw Error('Выберите сборку Modrinth')
      const {version,loader}=p
      checkScope(version,loader,'modpack')
      this.installer.entry(version)
      choice={kind:'modpack',project:id(p.project),release:id(p.release),version,loader}
      title=label(p.title,85)||choice.project
    }
    const token=randomUUID()
    this.pending={token,created:Date.now(),choice,title,version:choice.version,loader:choice.loader,pack:{project:choice.project}}
    return {token,title,quick:true,pack:true}
  }
  async analyzePack(token,config){
    const {choice}=this.plan(token,config)
    if(!choice)throw Error('Заново выберите сборку')
    return this.lookup(choice.local?'packLocal':'plan',choice,config)
  }
  async lookup(kind,p,config){
    if(kind!=='packLocal'&&p?.local!==undefined)throw Error('Локальный файл можно открыть только через окно выбора')
    if(kind==='plan'||kind==='packLocal')this.abort(kind==='plan'?'packLocal':'plan')
    this.abort(kind)
    const controller=new AbortController()
    this.lookups.set(kind,controller)
    const signal=controller.signal
    try{
      if(kind!=='packLocal'){
        this.installer.entry(p.version)
        checkScope(p.version,p.loader,p.kind)
      }
      if(kind==='search')return await this.catalog.search(p,signal)
      if(kind==='releases')return await this.catalog.releases(p,signal)
      if(!['plan','packLocal'].includes(kind))throw Error('Неизвестная команда каталога')
      this.pending=null
      const plan=await this.makePlan(p,config,signal)
      signal.throwIfAborted()
      this.pending=plan
      return briefPlan(plan)
    }finally{if(this.lookups.get(kind)===controller)this.lookups.delete(kind)}
  }
  abort(kind){
    this.lookups.get(kind)?.abort()
    if(kind==='plan'||kind==='packLocal')this.pending=null
  }
  async makePlan(p,config,signal,report){
    const token=randomUUID()
    const result={token,created:Date.now()}
    if(p.local||p.kind==='modpack'){
      let buf,source={}
      if(p.local){
        const stat=await f.stat(p.local)
        if(!stat.isFile()||stat.size>maxPack||!p.local.toLowerCase().endsWith('.mrpack'))throw Error('Выберите файл .mrpack до 192 МБ')
        buf=await f.readFile(p.local,{signal})
      }else{
        const info=await this.catalog.project(id(p.project),signal)
        if(info.kind!=='modpack'||info.project!==p.project)throw Error('Выберите сборку Modrinth')
        const versions=await this.catalog.versions(info.project,p.version,p.loader,'modpack',signal)
        const release=versions.find(x=>x.id===p.release)
        if(!release)throw Error('Этот выпуск сборки больше недоступен')
        const file=fileTask(release,'modpack')
        if(file.size>maxPack)throw Error('Архив сборки больше 192 МБ')
        const tmp=inside(this.root,'cache','pack-'+token+'.mrpack')
        try{
          let last=0
          await net.download(file,tmp,signal,transferred=>{
            if(!report||Date.now()-last<100)return
            last=Date.now()
            report({stage:'archive',total:file.size,transferred,percent:transferred/file.size})
          })
          buf=await f.readFile(tmp,{signal})
        }finally{await f.rm(tmp,{force:true}).catch(()=>{})}
        source={project:info.project,release:release.id,icon:info.icon,title:info.title}
      }
      signal.throwIfAborted()
      report?.({stage:'archive',label:'Чтение сборки',total:0,percent:1})
      const index=await parsePack(buf)
      const {version,loader,loaderVersion,tasks}=index
      this.installer.entry(version)
      loaders.checkVersion(loader,version,loaderVersion)
      if(!p.local&&(version!==p.version||p.loader!=='any'&&loader!==p.loader))throw Error('Версия или загрузчик внутри архива отличается от выбранного')
      const title=label(source.title||index.title,85)
      const pack={...source,title,number:label(index.number,90)}
      checkTargets(null,tasks)
      return {...result,pack,version,loader,loaderVersion,tasks,title,newTitle:uniqueTitle(title,config.instances)}
    }
    const {version,loader}=p
    const instance=p.instance?getInstance(config,p.instance):null
    if(instance&&(instance.version!==version||instance.loader!==loader))throw Error('Профиль не совпадает с фильтрами')
    const tasks=await this.catalog.resolve(p,instance?.items||[],signal)
    checkTargets(instance,tasks)
    const loaderVersion=instance?.loaderVersion??await loaders.latest(loader,version,signal)
    const title=tasks[0].record.title
    const newTitle=uniqueTitle(loaderNames[loader]+' • '+version,config.instances)
    return {...result,title,version,loader,loaderVersion,tasks,newTitle,instance}
  }
  plan(token,config){
    const plan=this.pending
    if(!plan||token!==plan.token||Date.now()-plan.created>900000)throw Error('Откройте окно установки заново')
    if(plan.instance&&plan.instance!==getInstance(config,plan.instance.id))throw Error('Состав профиля изменился. Обновите список и повторите.')
    return plan
  }
  async install(params,config,signal,report,save){
    let plan=this.plan(params.token,config)
    this.pending=null
    if(plan.choice){
      report({stage:'archive',label:plan.choice.local?'Открываем сборку':'Загрузка сборки',total:0,percent:0})
      plan=await this.makePlan(plan.choice,config,signal,report)
      signal.throwIfAborted()
      report({title:plan.title,version:plan.version,loader:plan.loader,loaderVersion:plan.loaderVersion,label:'Подготовка файлов'})
    }
    const {version,loader,loaderVersion,pack}=plan
    const instance=plan.instance?structuredClone(plan.instance):{id:newId(),title:uniqueTitle(plan.newTitle,config.instances),version,loader,loaderVersion,items:[],pack}
    const dest=instanceDir(this.root,instance)
    const parent=inside(this.root,'instances')
    await ensureTree(this.root,parent,true)
    const tmp=await f.mkdtemp(path.join(parent,'.install-'))
    const staged=path.join(tmp,'game')
    const tasks=plan.tasks.filter(x=>!x.optional||params.optional===true)
    const added=[],previous=[]
    let committed=false,moved=false,keepBackup=false
    try{
      await f.mkdir(staged)
      const lightweight=['fabric','quilt'].includes(loader)
      if(lightweight){
        report({stage:'loader',percent:1,total:0,label:'Загрузчик '+loaderNames[loader]})
        await loaders.prepare(this.root,instance,signal,p=>report({...p,total:0,percent:1+p.percent*.12,label:'Загрузчик '+loaderNames[loader]}))
      }
      await net.batch(tasks,staged,signal,report,'content',lightweight?14:2,94)
      report({stage:'apply',percent:96,total:0,label:'Сохранение профиля'})
      for(const task of tasks){
        signal.throwIfAborted()
        let record
        if(pack){
          const kind=itemFromPath(task.rel)
          if(!kind)continue
          record={kind,project:task.project||'',release:task.release||'',title:path.basename(task.rel).replace(/\.(jar|zip)$/i,''),rel:task.rel,number:'',size:task.size,
            sha512:task.sha512||await net.digest(inside(staged,task.rel),'sha512',signal),bundled:true,serverSide:task.serverSide}
        }else{
          record={...task.record}
          if(task.old){
            instance.items=instance.items.filter(i=>i.id!==task.old.id)
            if(task.old.applied&&task.old.rel!==record.rel)schedule(instance,task.old,false)
          }
          if(['shader','resourcepack'].includes(record.kind)){
            const enabled=task===tasks[0]?params.activate===true:!!task.old?.applied
            if(enabled&&record.kind==='shader')for(const item of instance.items)if(item.kind==='shader')item.applied=false
            record.applied=enabled
            if(enabled||task.old?.applied)schedule(instance,record,enabled)
          }
        }
        record.id=task.old?.id||newId()
        instance.items.push(record)
      }
      await f.mkdir(path.join(staged,'natives'),{recursive:true})
      signal.throwIfAborted()
      if(plan.instance){
        await ensureTree(this.root,dest)
        for(const task of tasks){
          const target=inside(dest,task.rel)
          await ensureTree(this.root,path.dirname(target),true)
          if(task.old){
            const old=await actualFile(this.root,plan.instance,task.old)
            const backup=inside(tmp,'old-'+newId())
            await f.rename(old,backup)
            previous.push({old,backup})
          }
          // Exclusive copy never overwrites a manually added mod.
          await f.copyFile(inside(staged,task.rel),target,fs.constants.COPYFILE_EXCL).catch(e=>{
            if(e.code==='EEXIST')throw Error('В папке уже есть '+task.rel+'. Ручной файл оставлен на месте.')
            throw e
          })
          added.push(target)
        }
      }else{
        if(fs.existsSync(dest))throw Error('Не удалось выбрать свободную папку')
        await f.rename(staged,dest);moved=true
      }
      signal.throwIfAborted()
      save(instance)
      committed=true
    }finally{
      if(!committed){
        if(moved)await f.rename(dest,staged).catch(()=>{keepBackup=true})
        for(const file of added)await f.rm(file,{force:true}).catch(()=>{keepBackup=true})
        for(const {backup,old} of previous)await f.rename(backup,old).catch(()=>{keepBackup=true})
      }
      if(!keepBackup)await f.rm(tmp,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
    }
    return instance
  }
  async edit(config,{instance:id,item:uid,action,name},save){
    const previous=getInstance(config,id)
    const instance=structuredClone(previous)
    if(action==='rename'){
      const title=label(name,60)
      if(!title)throw Error('Укажите имя профиля')
      if(config.instances.some(p=>p.id!==id&&keyOf(p.title)===keyOf(title)))throw Error('Такой профиль уже есть')
      instance.title=title
      return save(instance)
    }
    const item=instance.items.find(i=>i.id===uid)
    if(!item)throw Error('Дополнение не найдено')
    if(action==='use'&&['shader','resourcepack'].includes(item.kind)){
      await actualFile(this.root,instance,item)
      const enable=!item.applied
      if(item.kind==='shader')for(const i of instance.items)if(i.kind==='shader')i.applied=false
      item.applied=enable
      schedule(instance,item,enable)
      return save(instance)
    }
    if(item.bundled&&action!=='toggle')throw Error('Этот файл входит в сборку и управляется её автором')
    if(!['toggle','remove'].includes(action)||action==='toggle'&&item.kind!=='mod')throw Error('Действие недоступно')
    if(action==='remove'||!item.disabled){
      const dependent=instance.items.find(other=>other.id!==uid&&!other.disabled&&other.required?.some(r=>r.project===item.project))
      if(dependent)throw Error('Это дополнение требуется для «'+dependent.title+'». Сначала отключите или уберите его.')
    }else{
      const enabled=instance.items.filter(i=>!i.disabled)
      if(item.required?.some(r=>!enabled.some(i=>i.project===r.project&&(!r.release||r.release===i.release))))
        throw Error('Сначала включите или переустановите зависимости «'+item.title+'»')
      const conflicts=(x,y)=>x.conflicts?.some(c=>(c.project===y.project||!c.project)&&(!c.release||c.release===y.release))
      const other=enabled.find(i=>conflicts(item,i)||conflicts(i,item))
      if(other)throw Error('Конфликт с дополнением «'+other.title+'»')
    }
    const src=await actualFile(this.root,instance,item)
    let dest
    if(action==='toggle'){
      item.disabled=!item.disabled
      dest=inside(instanceDir(this.root,instance),safeRelative(onDisk(item)))
    }else{
      if(item.applied)schedule(instance,item,false)
      instance.items=instance.items.filter(i=>i.id!==uid)
      const bin=inside(this.root,'removed',id)
      await ensureTree(this.root,bin,true)
      dest=inside(bin,newId()+'-'+path.basename(item.rel))
    }
    if(fs.existsSync(dest))throw Error('В папке уже есть файл с таким именем')
    await f.rename(src,dest)
    try{return save(instance)}
    catch(e){await f.rename(dest,src);throw e}
  }
}
module.exports={Addons,getInstance,instanceDir,applyPending,ensureTree,briefPlan,newId,uniqueTitle}
