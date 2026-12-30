'use strict'
const {app,BrowserWindow,dialog,ipcMain,shell,clipboard,nativeImage,Menu,screen,Notification}=require('electron')
const path=require('node:path')
const fs=require('node:fs')
const {Session,byId,message}=require('./engine/session.cjs')
const {Links}=require('./engine/links.cjs')
const {modList}=require('./engine/server-mods.cjs')
const {LauncherWindow}=require('./engine/game-window.cjs')
const {inside}=require('./engine/install.cjs')
const {nick}=require('./engine/play.cjs')
const {adapters}=require('./engine/servers.cjs')
const {interfaces,detect}=require('./engine/direct.cjs')
const {importAddresses}=require('./engine/import.cjs')
const {instanceDir,getInstance,ensureTree}=require('./engine/addons.cjs')
const {id}=require('./engine/catalog.cjs')
app.setName('Blockverse Friends')
app.setAppUserModelId('studio.blockverse.friends')
let win,launcher,session,links,quitting=false
const emit=(type,data)=>{
  if(!win||win.isDestroyed())return
  if(type==='state'){
    links?.prune()
    if(!data.direct?.requests?.length)launcher?.finishLogin()
  }
  if(type==='direct-request'&&session?.direct.view?.provider==='minekube'){
    if(!win.isVisible()||win.isMinimized())launcher.promptLogin()
    win.webContents.send('update','direct-focus')
  }
  if(type==='direct-request'&&(!win.isVisible()||win.isMinimized()||!win.isFocused())&&Notification?.isSupported()){
    const alert=new Notification({title:'Запрос на вход в Minecraft',body:data.owner?'Вход под вашим ником. Подтвердите только собственную попытку.':data.name+' хочет войти. Подтвердите запрос в «Мой сервер» в течение 20 секунд.'})
    alert.on('click',()=>{
      if(win.isDestroyed()||!session.direct.view?.requests.some(r=>r.id===data.id))return
      launcher.show()
      win.webContents.send('update','direct-focus')
    })
    alert.show()
  }
  if(type==='game-ready'){
    const direct=session.direct.view
    return launcher.gameReady(direct?.provider==='minekube'&&direct.requests.length>0)
  }
  if(type==='game-ended')return launcher.gameEnded()
  if(type==='progress')win.setProgressBar(data.percent/100)
  if(type==='job-end')win.setProgressBar(-1)
  win.webContents.send('update',type,data)
}
async function openDirectory(dir){
  await fs.promises.mkdir(dir,{recursive:true})
  const err=await shell.openPath(dir)
  if(err)throw Error(err)
}
async function action(name,p={}){
  const s=session,c=s.config
  switch(name){
    case 'get':return s.state
    case 'loaderReleases':return s.loaderReleases(p)
    case 'directInterfaces':return interfaces()
    case 'directDetect':return detect()
    case 'autoShare':return s.setAutoShare(p.id,p.enabled,p.provider)
    case 'directOpen':return s.direct.start(p)
    case 'directClose':return s.direct.stop()
    case 'directDecide':return s.direct.decide(p)
    case 'directCopy':{
      const active=s.direct.view
      if(!active?.share||active.phase||p.local&&!active.local)throw Error('Дождитесь получения адреса')
      if(p.offline){
        if(active.provider!=='minekube'||!active.offline)throw Error('Сначала включите постоянный адрес')
        const world=byId(c.worlds,active.world)
        clipboard.writeText('Minecraft Java '+world.version+(world.fabric?' · Fabric':'')+' · Offline\n1. Запусти игру под своим ником из списка друзей.\n2. Открой «Сетевая игра» → «Прямое подключение» и введи cracked.minekube.net\n3. В лобби введи в чат команду\n'+active.offline+'\n4. Попроси хозяина подтвердить вход в течение 20 секунд.')
        s.toast('Инструкция для Offline скопирована')
        return
      }
      clipboard.writeText(p.local?active.local:active.share)
      s.toast(p.local?'Локальный адрес скопирован':'Адрес для друзей скопирован')
      return
    }
    case 'directService':return shell.openExternal('https://playit.gg/')
    case 'linkOpen':return links.open(p)
    case 'linkUp':return links.activate(p.id)
    case 'linkSend':return links.receive(p)
    case 'linkDrop':return links.drop(p.id)
    case 'linkJoin':return links.visit(p.id)
    case 'linkCopy':
      if(typeof p.text!=='string'||p.text.length>24576||!/^(?:BV1-[a-zA-Z0-9_-]+|127\.0\.0\.1:\d{1,5})$/.test(p.text))throw Error('Неверный код')
      clipboard.writeText(p.text);return
    case 'copyMods':clipboard.writeText(modList(c,byId(c.worlds,p.id)));s.toast('Список модов и версий скопирован');return
    case 'discover':return s.addons.lookup('search',p,c)
    case 'releases':return s.addons.lookup('releases',p,c)
    case 'selectPack':return s.addons.selectPack(p)
    case 'analyzePack':return s.addons.analyzePack(p.token,c)
    case 'previewAddon':return s.addons.lookup('plan',p,c)
    case 'discardPreview':
      s.addons.abort('plan');s.addons.abort('releases');s.addons.abort('packLocal');return
    case 'importPack':{
      const picked=await dialog.showOpenDialog(win,{title:'Импорт сборки Modrinth',properties:['openFile'],filters:[{name:'Сборка Modrinth',extensions:['mrpack']}]})
      if(picked.canceled)return null
      return s.addons.selectPack(null,picked.filePaths[0])
    }
    case 'modPage':{
      const kind=['mod','modpack','resourcepack','shader'].includes(p.kind)?p.kind:'mod'
      await shell.openExternal('https://modrinth.com/'+kind+'/'+id(p.project))
      return
    }
    case 'chooseInstance':return s.choose(p.instance)
    case 'manageAddon':return s.manage(p)
    case 'interfaces':return adapters()
    case 'settings':s.updateSettings(p);return
    case 'saveServer':return s.edit('servers',p)
    case 'importServers':{
      const pick=await dialog.showOpenDialog(win,{title:'Импорт серверов Minecraft Java',defaultPath:path.join(app.getPath('appData'),'.minecraft','servers.dat'),properties:['openFile'],filters:[{name:'Серверы Minecraft',extensions:['dat']}]})
      if(pick.canceled)return
      if((await fs.promises.stat(pick.filePaths[0])).size>16*1024*1024)throw Error('Список серверов слишком большой. Максимум 16 МБ.')
      const {rows,invalid}=importAddresses(await fs.promises.readFile(pick.filePaths[0]))
      const count=s.importServers(rows)
      s.toast('Добавлено серверов — '+count+'. Пропущено — '+(invalid+rows.length-count)+'. Версия игры — '+s.config.version+'.')
      return
    }
    case 'saveWorld':return s.edit('worlds',p)
    case 'remove':s.remove(p.type,p.id);return
    case 'stop':s.stop();return
    case 'cancel':s.operation?.abort();return
    case 'play':case 'join':case 'enter':case 'install':case 'host':case 'refresh':case 'content':
      await s.run(name,p);return
    case 'copy':{
      const entry=byId(p.world?c.worlds:c.servers,p.id)
      clipboard.writeText(p.world?entry.bind+':'+entry.port:entry.address)
      s.toast('Адрес скопирован')
      return
    }
    case 'skin':{
      const player=nick(p.name)
      const pick=await dialog.showOpenDialog(win,{title:'Скин для '+player,properties:['openFile'],filters:[{name:'Скин Minecraft 64 × 64',extensions:['png']}]})
      if(pick.canceled)return false
      const file=pick.filePaths[0]
      const invalid='Выберите PNG-скин 64 × 64 пикселя до 1 МБ'
      if((await fs.promises.stat(file)).size>1048576)throw Error(invalid)
      const b=await fs.promises.readFile(file)
      if(b.length<33||b.toString('hex',0,8)!=='89504e470d0a1a0a'||b.readUInt32BE(16)!==64||b.readUInt32BE(20)!==64)throw Error(invalid)
      const image=nativeImage.createFromBuffer(b)
      if(image.isEmpty()||image.getSize().width!==64||image.getSize().height!==64)throw Error(invalid)
      s.setSkin(player,image.toPNG().toString('base64'))
      s.toast('Скин для '+player+' появится при следующем запуске')
      return true
    }
    case 'resetSkin':s.setSkin(p.name,null);return
    case 'exportSkin':{
      const n=nick(p.name)
      if(!Object.hasOwn(c.skins,n))throw Error('Сначала добавьте скин')
      const out=await dialog.showSaveDialog(win,{title:'Сохранить скин',defaultPath:n+'.png',filters:[{name:'PNG',extensions:['png']}]})
      if(!out.canceled){
        if(!/\.png$/i.test(out.filePath))throw Error('Выберите файл с расширением .png')
        await fs.promises.writeFile(out.filePath,Buffer.from(c.skins[n],'base64'))
        s.toast('Скин сохранён')
      }
      return
    }
    case 'folder':{
      let dir=s.root
      if(p.type==='world')dir=inside(s.root,'servers','worlds',byId(c.worlds,p.id).id)
      if(p.type==='serverMods'){
        const world=byId(c.worlds,p.id)
        if(world.fabric!=='manual')throw Error('Выберите режим «Fabric · папка mods»')
        dir=inside(s.root,'servers','worlds',world.id,'mods')
        await ensureTree(s.root,dir,true)
      }
      if(p.type==='instance'||p.type==='game'&&c.activeInstance){
        dir=instanceDir(s.root,getInstance(c,p.type==='instance'?p.instance:c.activeInstance))
        await ensureTree(s.root,dir)
      }else if(p.type==='game')dir=inside(s.root,'games',s.installer.entry(p.version||c.version).id)
      if(p.type==='log'){
        const file=c.last?.instance&&/^[a-f0-9]{16}$/.test(c.last.instance)?
          inside(s.root,'instances',c.last.instance,'launcher.log'):inside(s.root,'games',s.installer.entry(c.last?.version||c.version).id,'launcher.log')
        if(!fs.existsSync(file))throw Error('Журнал появится после запуска Minecraft')
        shell.showItemInFolder(file);return
      }
      await openDirectory(dir);return
    }
    case 'eula':await shell.openExternal('https://www.minecraft.net/ru-ru/eula');return
    case 'min':win.minimize();return
    case 'max':if(win.isMaximized())win.unmaximize();else win.maximize();return
    case 'close':win.close();return
    default:throw Error('Неизвестная команда')
  }
}
function createWindow(){
  Menu.setApplicationMenu(null)
  const base=app.getPath('appData')
  const root=path.join(app.getPath('userData'),'Minecraft')
  session=new Session(root,[path.join(base,'.minecraft'),path.join(base,'BLOCKVERSE LAUNCHER','minecraft')],emit)
  links=new Links(session,emit)
  const {width,height}=screen.getPrimaryDisplay().workAreaSize
  win=new BrowserWindow({width:Math.min(1340,width),height:Math.min(815,height),
    minWidth:Math.min(940,width),minHeight:Math.min(600,height),show:false,frame:false,
    title:'Blockverse Friends',backgroundColor:'#101216',icon:path.join(__dirname,'ui/assets/icon.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,webviewTag:false}})
  launcher=new LauncherWindow(win)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  const resetConnections=()=>{links.reset();session.direct.stop(true)}
  win.webContents.on('render-process-gone',resetConnections)
  win.webContents.on('did-start-loading',resetConnections)
  win.on('closed',resetConnections)
  win.webContents.session.setPermissionRequestHandler((wc,permission,cb)=>cb(false))
  win.webContents.session.setPermissionCheckHandler(()=>false)
  win.once('ready-to-show',()=>{if(!launcher.hiddenForGame)win.show()})
  win.on('close',e=>{
    if(session.host||session.busy||session.game){
      e.preventDefault()
      if(quitting)return
      if(session.game){
        launcher.hideForGame()
        return
      }
      if(dialog.showMessageBoxSync(win,{type:'question',title:'Выход',message:session.host?'Остановить сервер, сохранить мир и выйти?':'Прервать загрузку и выйти?',buttons:['Остаться','Выйти'],defaultId:0,cancelId:0})!==1)return
      quitting=true
      session.operation?.abort()
      session.stop()
      const timer=setInterval(()=>{
        if(!session.host&&!session.busy){
          clearInterval(timer);quitting=false;win.close()
        }
      },300)
    }
  })
  ipcMain.handle('action',async(event,name,p)=>{
    if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)return {error:'Доступ ограничен'}
    try{return {value:await action(name,p)}}
    catch(e){return {error:message(e)}}
  })
  win.loadFile(path.join(__dirname,'ui/index.html'))
}
if(!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',()=>launcher?.show())
  app.whenReady().then(createWindow).catch(e=>{dialog.showErrorBox('Ошибка запуска',message(e));app.quit()})
  app.on('window-all-closed',()=>app.quit())
}

