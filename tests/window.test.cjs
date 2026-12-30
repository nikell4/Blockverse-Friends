'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {EventEmitter}=require('node:events')
const {setImmediate:tick}=require('node:timers/promises')
const {Session}=require('../engine/session.cjs')
const {waitForGameWindow,LauncherWindow}=require('../engine/game-window.cjs')

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'friends-window-'))
  t.after(()=>fs.promises.rm(root,{recursive:true,force:true,maxRetries:4}))
  const events=[],jobs=[],messages=[]
  const win={
    visible:true,minimized:false,destroyed:false,
    isDestroyed(){return this.destroyed},isMinimized(){return this.minimized},isVisible(){return this.visible},
    hide(){events.push('hide');this.visible=false},show(){events.push('show');this.visible=true},
    focus(){events.push('focus')},restore(){events.push('restore');this.minimized=false}
  }
  const window=new LauncherWindow(win)
  const s=new Session(root,[],(name,data)=>{
    if(name==='game-ready')window.gameReady()
    if(name==='game-ended')window.gameEnded()
    if(name==='toast')messages.push(data)
  },()=>Object.assign(new EventEmitter(),{pid:4100+jobs.length}))
  s.waitForGameWindow=(pid,log,signal)=>new Promise(resolve=>jobs.push({pid,log,signal,resolve}))
  const m=require('../meta/1.21.11.json')
  const info={root,cwd:root,java:'java.exe',classpath:['test.jar'],m}
  fs.writeFileSync(path.join(root,'options.txt'),'lang:ru_ru\n')
  s.installer.client=async()=>info
  return {s,window,win,events,jobs,messages,info}
}
test('launch keeps the UI visible until the game window appears, then returns on normal exit',async t=>{
  const {s,win,jobs,events,messages}=fixture(t)
  await s.run('play')
  assert.equal(s.state.gameStarting,true)
  const {child}=s.game
  assert.equal(jobs.length,0)
  child.emit('spawn')
  assert.equal(jobs[0].pid,child.pid)
  assert.equal(jobs[0].log,path.join(s.root,'launcher.log'))
  assert.equal(win.visible,true)
  jobs[0].resolve(true)
  await tick()
  assert.equal(s.state.gameStarting,false)
  assert.deepEqual(events,['hide'])
  child.emit('close',0)
  assert.deepEqual(events,['hide','show','focus'])
  assert.equal(s.game,null)
  assert.equal(messages.at(-1).error,false)
})
test('a hidden launcher opens for admission and hides again only after resolving requests',t=>{
  const {window,win}=fixture(t)
  window.gameReady()
  assert(!win.visible)
  window.promptLogin()
  assert(win.visible)
  window.finishLogin()
  assert(!win.visible)
  window.promptLogin()
  window.show()
  window.finishLogin()
  assert(win.visible)
  window.gameEnded()
  assert(win.visible)
})
test('a pending login survives game startup, exit cancels the automatic return to hidden mode',t=>{
  const {window,win}=fixture(t)
  window.gameReady(true)
  assert(win.visible)
  window.finishLogin()
  assert(!win.visible)
  window.promptLogin()
  window.gameEnded()
  window.finishLogin()
  assert(win.visible)
})
test('failed startup never hides the launcher, including stale detections after retry',async t=>{
  const {s,win,jobs,events,messages}=fixture(t)
  await s.run('play')
  const first=s.game.child
  first.emit('spawn')
  first.emit('close',7)
  assert(jobs[0].signal.aborted)
  assert.match(messages.at(-1).text,/кодом 7/)
  await s.run('play')
  const second=s.game.child
  second.emit('spawn')
  jobs[0].resolve(true)
  await tick()
  assert(win.visible)
  assert.equal(s.state.gameStarting,true)
  jobs[1].resolve(false)
  await tick()
  assert(win.visible)
  assert.equal(s.state.gameStarting,false)
  second.emit('close',0)
  assert.deepEqual(events,[])
})
test('crash on Quick Play restores a minimized launcher once and preserves the server',async t=>{
  const {s,win,jobs,events,messages}=fixture(t)
  const host=s.host={id:'local',status:'ready',child:new EventEmitter()}
  const id=s.edit('servers',{name:'Test',address:'127.0.0.1',version:'1.21.11'})
  await s.run('join',{id})
  const child=s.game.child
  child.emit('spawn')
  win.minimized=true
  jobs[0].resolve(true)
  await tick()
  child.emit('error',new Error('Test failure'))
  child.emit('close',1)
  assert.deepEqual(events,['hide','restore','show','focus'])
  assert.equal(messages.length,1)
  assert.equal(messages[0].error,true)
  assert.equal(s.host,host)
  assert.equal(s.host.status,'ready')
})
test('manual reopening overrides a pending hide only for the current client',async t=>{
  const {s,window,win,events,jobs}=fixture(t)
  await s.run('play')
  s.game.child.emit('spawn')
  window.hideForGame()
  window.show()
  jobs[0].resolve(true)
  await tick()
  assert(win.visible)
  s.game.child.emit('close',0)
  assert.deepEqual(events,['hide','show','focus'])
  await s.run('play')
  s.game.child.emit('spawn')
  jobs[1].resolve(true)
  await tick()
  assert(!win.visible)
  window.show()
  window.hideForGame()
  s.game.child.emit('close',null,'SIGTERM')
  assert(win.visible)
})
test('private server join and separate client profile use the same window lifecycle',async t=>{
  const {s,events,jobs}=fixture(t)
  s.config.worlds=[{id:'one',name:'Test',version:'1.21.11',bind:'127.0.0.1',port:25565}]
  s.host={id:'one',status:'ready'}
  const id='0123456789abcdef'
  const dir=path.join(s.root,'instances',id)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'options.txt'),'lang:ru_ru\n')
  s.config.instances=[{id,title:'Demo',version:'1.21.11',loader:'vanilla',loaderVersion:'',items:[]}]
  s.choose(id)
  for(const [kind,params] of [['enter',{id:'one'}],['play',{instance:id}]]){
    await s.run(kind,params)
    assert.equal(s.game.instance,id)
    s.game.child.emit('spawn')
    assert.equal(jobs.at(-1).log,path.join(dir,'launcher.log'))
    jobs.at(-1).resolve(true)
    await tick()
    s.game.child.emit('close',0)
  }
  assert.deepEqual(events,['hide','show','focus','hide','show','focus'])
  assert.equal(s.host.status,'ready')
})
test('normal downloads, cancellation and prepare errors do not start the observer',async t=>{
  const {s,jobs,events}=fixture(t)
  await s.run('install')
  s.installer.client=async()=>{s.operation.abort()}
  await s.run('play')
  s.installer.client=async()=>{throw Error('no connection')}
  await assert.rejects(s.run('play'),/no connection/)
  assert.equal(jobs.length,0)
  assert.deepEqual(events,[])
})
test('an unavailable Windows observer uses renderer output only from the current run',async t=>{
  const {s}=fixture(t)
  const log=path.join(s.root,'launcher.log')
  const c=new AbortController()
  const blocked=async()=>{throw Error('Unavailable')}
  fs.writeFileSync(log,'[12:00:00] [Render thread/INFO]: Sound engine started\n')
  assert(await waitForGameWindow(122,log,c.signal,blocked))
  fs.writeFileSync(log,'[12:00:00] [Server thread/INFO]: Sound engine started\n')
  const pending=waitForGameWindow(122,log,c.signal,blocked)
  c.abort()
  assert.equal(await pending,false)
  assert.equal(await waitForGameWindow(0,log,new AbortController().signal,blocked),false)
})
test('only the expected client PID is passed to the fixed observer command',async()=>{
  const c=new AbortController()
  const check=async(file,args,options)=>{
    assert.match(file,/powershell\.exe$/i)
    assert.equal(options.env.BLOCKVERSE_CLIENT_PID,'7777')
    assert.equal(options.windowsHide,true)
    assert(!args.join(' ').includes('7777'))
    assert.equal(options.signal,c.signal)
    return {stdout:'visible\r\n'}
  }
  assert(await waitForGameWindow(7777,'',c.signal,check))
  assert(!await waitForGameWindow('7777','',c.signal,check))
})
