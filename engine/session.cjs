'use strict'
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {Installer,read,inside}=require('./install.cjs')
const {nick,slot,applySkins,launchArgs}=require('./play.cjs')
const {saved,hostConfig,adapters,prepareServer,checkPort}=require('./servers.cjs')
const {Addons,getInstance,instanceDir,applyPending,ensureTree,newId,uniqueTitle}=require('./addons.cjs')
const {loaderNames}=require('./catalog.cjs')
const loaders=require('./loaders.cjs')
const {waitForGameWindow}=require('./game-window.cjs')
const {worldProfile,prepareFabric}=require('./server-mods.cjs')
const {DirectAccess}=require('./direct.cjs')

const maxRam=Math.max(2,Math.min(16,Math.floor(os.totalmem()/2**30)-3))
const initial={player:'Player',version:'1.21.11',ram:Math.min(maxRam,4),skins:{},servers:[],worlds:[],last:null,instances:[],activeInstance:null}
const byId=(items,id)=>{
  const item=items.find(x=>x.id===id)
  if(!item)throw Error('Запись не найдена')
  return item
}
function message(e){
  return ({ENOSPC:'На диске недостаточно места',EACCES:'Нет доступа к папке',EPERM:'Windows не даёт изменить файл. Закройте игру и повторите.',EBUSY:'Файл используется другой программой'})[e.code]||e.message
}
class Session{
  constructor(root,sources,notify,launch=spawn){
    this.root=root
    this.notify=notify
    this.launch=launch
    this.waitForGameWindow=waitForGameWindow
    this.file=path.join(root,'profile.json')
    fs.mkdirSync(root,{recursive:true})
    this.config={...structuredClone(initial),...read(this.file,{})}
    this.installer=new Installer(root,sources,progress=>{
      if(this.busy?.fabric)progress={...progress,percent:progress.percent*.85}
      else if(this.busy?.instance)progress={...progress,percent:progress.percent*.88}
      this.report(progress)
    })
    this.addons=new Addons(root,this.installer)
    this.builds=new Map()
    this.editing=false
    this.logs=[]
    this.busy=this.game=this.host=null
    this.direct=new DirectAccess(this)
    this.operation=null
    this.versions=this.installer.view()
    if(!this.versions.some(x=>x.id===this.config.version))this.config.version=initial.version
    if(!this.config.instances.some(x=>x.id===this.config.activeInstance&&x.version===this.config.version))this.config.activeInstance=null
    if(!Number.isInteger(this.config.ram)||this.config.ram>maxRam||this.config.ram<2)this.config.ram=initial.ram
  }
  get state(){
    const {skins,...rest}=this.config
    if(this.library?.source!==rest.instances||this.library.versions!==this.versions){
      const ready=new Set(this.versions.filter(v=>v.installed).map(v=>v.id))
      const installed=rest.instances.filter(i=>ready.has(i.version)&&this.profileReady(i)).map(i=>i.id)
      this.library={source:rest.instances,versions:this.versions,installed}
    }
    return {...rest,skins:Object.entries(skins).map(([name,data])=>({name,slot:slot(name),src:'data:image/png;base64,'+data})),
      versions:this.versions,installedProfiles:this.library.installed,maxRam,root:this.root,interfaces:adapters(),busy:this.busy,
      game:this.game?.version||null,gameStarting:!!this.game?.starting,host:this.host?{id:this.host.id,status:this.host.status,loaderVersion:this.host.loaderVersion,count:this.host.count,addressError:this.host.addressError}:null,
      direct:this.direct.view,logs:this.logs}
  }
  changed(){this.notify('state',this.state)}
  profileReady(profile){
    try{return fs.statSync(instanceDir(this.root,profile)).isDirectory()&&loaders.present(this.root,profile)}
    catch{return false}
  }
  async loaderReleases({version,loader}){
    this.installer.entry(version)
    loaders.checkVersion(loader,version,'0')
    const key=loader+'/'+version
    if(!this.builds.has(key)){
      const versions=await loaders.releases(loader,version,AbortSignal.timeout(25000))
      this.builds.set(key,versions)
    }
    return this.builds.get(key)
  }
  installProfile(version,{instance,loader='vanilla',loaderVersion=''}){
    if(instance){
      const profile=getInstance(this.config,instance)
      if(profile.version!==version)throw Error('Профиль не подходит для выбранной версии')
      return profile
    }
    loaders.checkVersion(loader,version,loaderVersion)
    if(loader==='vanilla')return null
    const profiles=this.config.instances
    const existing=profiles.find(i=>i.origin==='versions'&&i.version===version&&i.loader===loader&&i.loaderVersion===loaderVersion)
    if(existing)return existing
    if(!this.builds.get(loader+'/'+version)?.includes(loaderVersion))
      throw Error('Выберите выпуск загрузчика из списка для Minecraft '+version)
    return {id:newId(),origin:'versions',title:uniqueTitle(loaderNames[loader]+' • '+version,profiles),
      version,loader,loaderVersion,items:[]}
  }
  report(progress){
    if(this.busy){Object.assign(this.busy,progress);this.notify('progress',this.busy)}
  }
  toast(text,error=false){this.notify('toast',{text,error})}
  save(update){
    const next={...this.config,...update}
    fs.writeFileSync(this.file+'.tmp',JSON.stringify(next,null,2))
    fs.renameSync(this.file+'.tmp',this.file)
    this.config=next
    this.changed()
  }
  updateSettings({player,version,ram}){
    if(player!==undefined){
      nick(player)
      if(player!==this.config.player&&(this.game||this.host||this.busy))throw Error('Сначала закройте игру и остановите сервер')
    }
    if(version!==undefined)this.installer.entry(version)
    if(ram!==undefined&&(!Number.isInteger(ram)||ram<2||ram>maxRam))throw Error('Недопустимый объём памяти')
    const old=this.config.player,skins={...this.config.skins}
    if(player&&player!==old&&Object.hasOwn(skins,old)){
      if(Object.hasOwn(skins,player))throw Error('У этого ника уже есть скин. Сначала удалите его.')
      skins[player]=skins[old]
      delete skins[old]
      this.validateSlot(skins,player)
    }
    this.save({player:player??old,version:version??this.config.version,ram:ram??this.config.ram,skins,
      activeInstance:version===undefined?this.config.activeInstance:null})
  }
  choose(id){
    if(this.busy||this.editing)throw Error('Дождитесь завершения операции')
    const profile=id?getInstance(this.config,id):null
    this.save({activeInstance:profile?.id||null,version:profile?.version||this.config.version})
  }
  storeInstance(instance,select=false){
    const items=this.config.instances
    const instances=items.some(i=>i.id===instance.id)?items.map(i=>i.id===instance.id?instance:i):[instance,...items]
    this.save({instances,...(select?{activeInstance:instance.id,version:instance.version}:{})})
  }
  async manage(p){
    if(this.game||this.busy||this.editing)throw Error('Завершите игру и дождитесь окончания загрузки')
    if(this.host&&this.config.worlds.some(w=>w.id===this.host.id&&w.fabric===p.instance))throw Error('Перед изменением модов остановите этот сервер')
    this.editing=true
    try{
      if(p.action==='forget'){
        const item=getInstance(this.config,p.instance)
        if(this.config.worlds.some(w=>w.fabric===item.id))throw Error('Этот профиль используется сервером. Сначала измените настройки мира.')
        this.save({instances:this.config.instances.filter(x=>x.id!==item.id),activeInstance:this.config.activeInstance===item.id?null:this.config.activeInstance})
        return
      }
      await this.addons.edit(this.config,p,i=>this.storeInstance(i))
    }finally{this.editing=false}
  }
  validateSlot(skins,name){
    const other=Object.keys(skins).find(n=>n!==name&&slot(n)===slot(name))
    if(other)throw Error('У этого ника и '+other+' совпадает базовый скин. Смените ник или удалите второй скин.')
  }
  setSkin(name,data){
    nick(name)
    const skins={...this.config.skins}
    if(data){
      if(Object.keys(skins).length>=18&&!Object.hasOwn(skins,name))throw Error('Все 18 базовых скинов заняты')
      this.validateSlot(skins,name)
      skins[name]=data
    }else delete skins[name]
    this.save({skins})
  }
  importServers(rows){
    const {servers,version}=this.config
    const seen=new Set(servers.map(x=>x.address))
    const additions=[]
    for(const row of rows){
      const entry=saved({...row,version},this.installer)
      if(seen.has(entry.address))continue
      additions.push(entry)
      seen.add(entry.address)
    }
    if(additions.length)this.save({servers:servers.concat(additions)})
    return additions.length
  }
  edit(type,input){
    const list=this.config[type]
    const prev=input.id?byId(list,input.id):null
    if(type==='worlds' && prev && (prev.id===this.host?.id||prev.id===this.busy?.world))throw Error('Сначала остановите сервер')
    const item=(type==='worlds'?hostConfig:saved)(input,this.installer,prev)
    if(item.autoShare)this.validateFriends(item)
    if(type==='worlds')worldProfile(this.config,item)
    if(type==='servers'&&list.some(x=>x.id!==item.id&&x.address===item.address&&x.version===item.version))throw Error('Этот сервер с такой версией уже сохранён')
    this.save({[type]:prev?list.map(x=>x.id===prev.id?item:x):[item,...list]})
    return item.id
  }
  validateFriends(world){
    if(!world.friends.some(n=>n.toLowerCase()!==this.config.player.toLowerCase()))
      throw Error('Укажите хотя бы один ник друга для входа через интернет')
  }
  setAutoShare(id,enabled,provider){
    const world=byId(this.config.worlds,id)
    provider??=world.provider??'pinggy'
    if(!['minekube','pinggy'].includes(provider))throw Error('Неизвестный способ подключения')
    if(typeof enabled!=='boolean')throw Error('Некорректная настройка доступа')
    if(enabled)this.validateFriends(world)
    const host=this.host?.id===id?this.host:null
    if(host&&enabled&&this.direct.active&&this.direct.active.mode!=='auto')throw Error('Сначала закройте ручной вход по IP')
    if(host&&enabled&&this.direct.active&&this.direct.active.provider!==provider)throw Error('Сначала отключите текущий адрес')
    this.save({worlds:this.config.worlds.map(w=>w.id===id?{...w,autoShare:enabled,provider}:w)})
    if(!host)return
    if(!enabled){
      host.addressError=''
      if(this.direct.active?.mode==='auto')this.direct.stop()
      else this.changed()
    }else if(host.status==='ready')this.direct.automatic(id)
  }
  remove(type,id){
    if(!['worlds','servers'].includes(type))throw Error('Неизвестная запись')
    byId(this.config[type],id)
    if(id===this.host?.id||id===this.busy?.world)throw Error('Сначала остановите сервер')
    this.save({[type]:this.config[type].filter(x=>x.id!==id)})
  }
  async run(kind,params={},visit=null){
    if(this.busy||this.editing)throw Error('Уже идёт подготовка. Дождитесь завершения.')
    if(kind==='content'&&this.game)throw Error('Закройте Minecraft перед установкой дополнений')
    const plan=kind==='content'?this.addons.plan(params.token,this.config):null
    if(plan?.instance&&this.host&&this.config.worlds.some(w=>w.id===this.host.id&&w.fabric===plan.instance.id))throw Error('Перед установкой модов в этот профиль остановите сервер')
    let {version=this.config.version}=params
    if(plan)version=plan.version
    let target,world
    if(kind==='join'){
      target=visit||byId(this.config.servers,params.id)
      version=target.version
    }else if(kind==='host'||kind==='enter'){
      world=byId(this.config.worlds,params.id)
      version=world.version
      if(kind==='enter'){
        if(this.host?.status!=='ready'||this.host.id!==world.id)throw Error('Дождитесь готовности сервера')
        target={name:world.name,address:world.bind+':'+world.port}
      }
    }
    const play=['play','join','enter'].includes(kind)
    const preferred=kind==='play'?params.instance:kind==='enter'&&world.fabric&&world.fabric!=='manual'?world.fabric:['join','enter'].includes(kind)?this.config.activeInstance:null
    let instance=preferred?getInstance(this.config,preferred):null
    if(kind==='install'){
      if(this.game)throw Error('Перед установкой закройте игру')
      this.installer.entry(version)
      instance=this.installProfile(version,params)
      if(instance&&this.config.worlds.some(w=>w.id===this.host?.id&&w.fabric===instance.id))
        throw Error('Перед проверкой профиля остановите связанный сервер')
    }
    if(kind==='play'&&instance)version=instance.version
    if(instance?.version!==version)instance=null
    if(visit?.loaderVersion&&instance&&instance.loader!=='fabric')
      throw Error('Выберите профиль Fabric для '+version+' или обычную игру для серверных модов.')
    if(play&&this.game)throw Error('Игра уже запущена. Закройте её перед новым входом.')
    if(kind==='host'&&this.host)throw Error('Остановите запущенный сервер')
    if(kind==='host')worldProfile(this.config,world)
    // Local quick imports learn and validate the game version from the archive inside the job.
    if(!plan?.choice?.local)this.installer.entry(version)
    const controller=new AbortController(),signal=controller.signal
    this.operation=controller
    this.busy={label:'Подготовка',stage:'prepare',percent:0,kind,version,world:world?.id,instance:instance?.id,fabric:kind==='host'&&!!world.fabric,
      title:plan?.title||instance?.title,project:plan?.pack?.project||plan?.tasks?.[0]?.record?.project,loader:plan?.loader||instance?.loader,
      quickPack:!!plan?.choice,
      loaderVersion:instance?.loaderVersion,
      verified:this.versions.some(v=>v.id===version&&v.installed)&&(!instance||this.profileReady(instance))}
    let outcome='done'
    this.changed()
    try{
      if(kind==='content'){
        await this.addons.install(params,this.config,signal,p=>this.report(p),item=>this.storeInstance(item,true))
      }else if(kind==='refresh'){
        await this.installer.refresh(signal)
        this.builds.clear()
        signal.throwIfAborted()
      }else if(kind==='host'){
        await checkPort(world)
        let info=await this.installer.server(version,signal)
        await ensureTree(this.root,inside(this.root,'servers','worlds',world.id),true)
        const cwd=await prepareServer(this.root,world,this.config.player)
        if(world.fabric){
          const step=p=>this.report({stage:'loader',label:'Сервер Fabric',total:0,...p,percent:85+.14*p.percent})
          step({percent:0})
          info=await prepareFabric(this.root,world,this.config,cwd,info,signal,step)
        }
        try{
          signal.throwIfAborted()
          this.startHost(world,cwd,info)
        }catch(e){await info.cleanup?.();throw e}
      }else if(kind==='install'||play){
        let info=await this.installer.client(version,signal,kind==='install')
        signal.throwIfAborted()
        if(instance){
          const dir=instanceDir(this.root,instance)
          this.report({stage:'loader',label:'Подготовка профиля',percent:88,total:0,transferred:0,done:0,count:0})
          const profile=await loaders.prepare(this.root,instance,signal,p=>this.report({...p,percent:88+.1*p.percent}),info)
          signal.throwIfAborted()
          info=loaders.combine(info,instance,profile,dir)
          await ensureTree(this.root,dir,kind==='install')
          await ensureTree(this.root,path.join(dir,'natives'),true)
          if(kind==='install'&&instance.loader!=='vanilla')await ensureTree(this.root,path.join(dir,'mods'),true)
          signal.throwIfAborted()
        }
        if(kind==='install'){
          if(instance)this.storeInstance(instance,true)
          else this.save({version,activeInstance:null})
        }else if(play){
          await applySkins(info,this.config.skins,!!target)
          if(instance?.pending?.length){
            await applyPending(this.root,instance)
            this.storeInstance({...instance,pending:[]})
          }
          signal.throwIfAborted()
          if(kind==='enter'&&this.host?.status!=='ready')throw Error('Сервер уже остановлен')
          if(visit&&!visit.connected())throw Error('Соединение с другом закрыто')
          this.startGame(info,target)
        }
      }else throw Error('Неизвестное действие')
    }catch(e){
      outcome=signal.aborted?'cancelled':'failed'
      if(!signal.aborted)throw e
    }finally{
      const result={...this.busy,outcome}
      this.operation=null;this.busy=null
      this.versions=this.installer.view()
      this.notify('job-end',result)
      this.changed()
    }
  }
  startGame(info,target){
    const {player,ram}=this.config
    const args=launchArgs(info,player,ram,target?.address)
    const file=path.join(info.cwd,'launcher.log')
    const fd=fs.openSync(file,'w')
    let child
    try{
      child=this.launch(info.java,args,{cwd:info.cwd,windowsHide:true,stdio:['ignore',fd,fd]})
    }finally{fs.closeSync(fd)}
    const version=info.m.id
    const watch=new AbortController()
    const game=this.game={child,version,instance:info.instance||null,starting:true}
    child.once('spawn',()=>{
      if(this.game!==game)return
      this.waitForGameWindow(child.pid,file,watch.signal).then(ready=>{
        if(watch.signal.aborted||this.game!==game)return
        game.starting=false
        this.changed()
        if(ready)this.notify('game-ready')
      })
      try{this.save({version,activeInstance:info.instance||null,last:{version,instance:info.instance||null,address:target?.address||'',name:target?.name||'',at:Date.now()}})}
      catch(e){this.toast('Игра запущена, но сохранить историю не удалось. '+message(e),true);return}
    })
    const finish=(failure)=>{
      if(this.game!==game)return
      this.game=null
      watch.abort()
      this.notify('game-ended')
      if(failure)this.toast(failure+' Откройте журнал в настройках.',true)
      else this.toast('Игра закрыта')
      this.changed()
    }
    child.once('error',e=>finish('Ошибка Java. '+message(e)))
    child.once('close',(code,signal)=>finish(signal?'Процесс Minecraft был прерван.':code?'Minecraft завершилась с кодом '+code+'.':''))
  }
  startHost(world,cwd,{java,jar,args,loaderVersion,count,cleanup}){
    const child=this.launch(java,['-Xms512M','-Xmx2G',...(args||['-jar',jar]),'nogui'],{cwd,windowsHide:true,stdio:['pipe','pipe','pipe']})
    this.host={child,id:world.id,status:'starting',loaderVersion,count}
    this.logs=[]
    const add=line=>{
      if(!line||this.host?.child!==child)return
      this.logs.push(line.slice(-600))
      if(this.logs.length>100)this.logs.shift()
      this.notify('line',this.logs.at(-1))
      if(this.host.status==='starting'&&/\bDone \([^)]+\)!/.test(line)){
        this.host.status='ready';this.changed();this.toast('Сервер готов. Можно входить!')
        if(this.config.worlds.find(w=>w.id===world.id)?.autoShare===true)this.direct.automatic(world.id)
      }
    }
    for(const stream of [child.stdout,child.stderr]){
      require('node:readline').createInterface({input:stream}).on('line',add)
    }
    child.stdin.on('error',e=>add(message(e)))
    const finish=(reason)=>{
      if(this.host?.child!==child)return
      const expected=this.host.status==='stopping'
      this.direct.stop(true)
      this.host=null
      cleanup?.()
      this.changed()
      this.toast(expected&&!reason?'Сервер остановлен. Мир сохранён.':(reason||'Сервер завершил работу.')+' Проверьте журнал.',!expected||!!reason)
    }
    child.once('error',e=>finish('Ошибка Java. '+message(e)))
    child.once('close',code=>finish(code?'Код сервера '+code+'.':''))
  }
  stop(){
    if(!this.host||this.host.status==='stopping')return
    this.host.status='stopping'
    this.direct.stop(true)
    this.host.child.stdin.write('stop\n')
    this.changed()
  }
}
module.exports={Session,byId,message}

