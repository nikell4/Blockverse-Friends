'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {Installer,read,inside,hash,rulesOK,libraries}=require('../engine/install.cjs')
const {nick,uuid,slot,applySkins,launchArgs}=require('../engine/play.cjs')
const {address,port,hostConfig,prepareServer}=require('../engine/servers.cjs')
const {Session}=require('../engine/session.cjs')
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bvfriends-test-'))
  t.after(()=>fs.promises.rm(dir,{force:true,recursive:true,maxRetries:5,retryDelay:120}))
  return dir
}
const signal=()=>new AbortController().signal
const makeSession=t=>new Session(temp(t),[],()=>{})
const world={name:'Долина',version:'1.21.11',mode:'survival',difficulty:'normal',port:'25565',bind:'127.0.0.1',friends:'Dina, Player2, Dina'}
function fakeChild(){
  const child=new EventEmitter()
  for(const pipe of ['stdout','stderr','stdin'])child[pipe]=new PassThrough()
  return child
}
test('offline names and java-compatible UUIDs',()=>{
  for(const n of ['abc','_ABC123','Max_000000000000'])assert.equal(nick(n),n)
  for(const n of ['','ab','Блок','a-b','a\n','a;b','Bob Smith',123456])assert.throws(()=>nick(n))
  assert.equal(uuid('Player'),'a01e3843-e521-3998-958a-f459800e4d11')
  assert.equal(uuid('Steve'),'5627dd98-e6be-3c21-b8a8-e92344183641')
  assert.equal(slot('Player'),'wide/makena')
  assert.notEqual(uuid('Steve'),uuid('steve'))
})
test('server address parsing keeps custom ports and normalizes domains',()=>{
  assert.equal(address(' PLAY.Example.org:25565 '),'play.example.org:25565')
  assert.equal(address('192.168.1.22'),'192.168.1.22')
  assert.equal(address('::1'),'[::1]')
  assert.equal(address('[::1]:35000'),'[::1]:35000')
  assert.equal(address('пример.рф'),'xn--e1afmkfd.xn--p1ai')
  for(const v of ['abc:0','host:65536','http://host','a:22:33','host --bad','999.1.1.1','/server','-fake','space\nhost','@a',''])assert.throws(()=>address(v),undefined,v)
  for(const n of ['1000\nop A','',0,65536,'1.0'])assert.throws(()=>port(n))
})
test('version selection, identity, server edits and removal persist',t=>{
  const s=makeSession(t)
  s.updateSettings({player:'Nova_18',version:'26.3',ram:2})
  const id=s.edit('servers',{name:'Мир',version:'1.20',address:'example.org'})
  assert.throws(()=>s.edit('servers',{name:'Мир',version:'1.20',address:'example.org'}))
  s.edit('servers',{name:'Мир 2',version:'1.20.6',address:'example.org:25678',id})
  const after=new Session(s.root,[],()=>{})
  assert.equal(after.config.player,'Nova_18')
  assert.equal(after.config.version,'26.3')
  assert.equal(after.config.ram,2)
  assert.deepEqual(after.config.servers,[{id,name:'Мир 2',version:'1.20.6',address:'example.org:25678'}])
  after.remove('servers',id)
  assert.equal(read(s.file,{}).servers.length,0)
  assert.throws(()=>after.updateSettings({version:'../../file'}))
  assert.throws(()=>after.updateSettings({ram:1000}))
})
test('official catalog entries and Windows libraries are internally consistent',async t=>{
  const inst=new Installer(temp(t))
  assert.ok(inst.list.length>=26)
  for(const v of inst.list){
    const m=await inst.metadata(v.id,signal())
    assert.equal(hash(fs.readFileSync(path.join(inst.root,'versions',v.id,v.id+'.json'))),v.sha1)
    assert.equal(m.id,v.id)
    assert.ok(m.downloads.server.sha1)
    const libs=libraries(m)
    assert.ok(libs.length>25)
    assert.ok(!libs.some(l=>/natives-(linux|macos|windows-arm64|windows-x86)/.test(l.path)))
    assert.ok(libs.some(l=>l.path.includes('natives-windows.jar')))
    const info={m,cwd:inst.root,root:inst.root,classpath:libs.map(l=>l.path)}
    const cmd=launchArgs(info,'Player',2,'play.example.org:1234')
    assert.equal(cmd[cmd.indexOf('--quickPlayMultiplayer')+1],'play.example.org:1234')
    assert.equal(cmd.filter(x=>x==='--quickPlayMultiplayer').length,1)
    assert.ok(!cmd.includes('--demo')&&!cmd.join(' ').includes('$'+'{'))
    assert.equal(cmd[cmd.indexOf('--username')+1],'Player')
    assert.ok(!launchArgs(info,'Player',2).includes('--quickPlayMultiplayer'))
  }
  assert.equal(rulesOK([{action:'allow'},{action:'disallow',os:{name:'windows'}}]),false)
  assert.equal(rulesOK([{action:'allow',os:{name:'osx'}}]),false)
})
test('installer repairs corrupt files from a validated source and rejects traversal',async t=>{
  const root=temp(t),local=temp(t)
  const inst=new Installer(root,[local])
  const content=Buffer.from('trusted')
  fs.writeFileSync(path.join(local,'fixture.jar'),content)
  fs.writeFileSync(path.join(root,'fixture.jar'),'corrupt')
  const task={rel:'fixture.jar',size:content.length,sha1:hash(content)}
  assert.equal(await inst.file(task,signal()),'copied')
  assert.equal(await inst.file(task,signal()),'cache')
  assert.throws(()=>inside(root,'../walk'))
  await assert.rejects(inst.file({...task,rel:'../fixture.jar'},signal()))
  assert.equal(fs.readFileSync(path.join(root,'fixture.jar'),'utf8'),'trusted')
  const controller=new AbortController();controller.abort()
  await assert.rejects(inst.file(task,controller.signal),{name:'AbortError'})
})
test('cancelled network work releases the operation and allows retry',async t=>{
  const s=makeSession(t)
  s.installer.client=async (v,sig)=>new Promise((resolve,reject)=>sig.addEventListener('abort',()=>reject(sig.reason)))
  const pending=s.run('install')
  assert.ok(s.busy)
  await assert.rejects(s.run('play'))
  s.operation.abort();await pending
  assert.equal(s.busy,null)
  s.installer.client=async()=>{}
  await s.run('install')
  assert.equal(s.operation,null)
})
test('large file verification yields to the event loop and honors cancellation',async t=>{
  const root=temp(t),cache=temp(t)
  const inst=new Installer(root,[cache])
  const bytes=Buffer.alloc(6*1024*1024+17,0x38)
  const task={rel:'sample.bin',size:bytes.length,sha1:hash(bytes)}
  fs.writeFileSync(path.join(cache,task.rel),bytes)
  const controller=new AbortController()
  let checks=0
  const guard=controller.signal.throwIfAborted.bind(controller.signal)
  controller.signal.throwIfAborted=()=>{
    if(++checks===2)setImmediate(()=>controller.abort())
    guard()
  }
  await assert.rejects(inst.file(task,controller.signal),{name:'AbortError'})
  assert.equal(fs.existsSync(path.join(root,task.rel)),false)
  assert.equal(await inst.file(task,signal()),'copied')
  assert.equal(await inst.file(task,signal()),'cache')
  assert.equal(hash(fs.readFileSync(path.join(root,task.rel))),task.sha1)
})
test('progress reports one stage at a time, with 100 reserved for completion',async t=>{
  const reports=[]
  const inst=new Installer(temp(t),[],entry=>reports.push({...entry}))
  const tasks=[{size:43},{size:71},{size:35}]
  inst.file=async(task,signal,fast,chunk)=>{chunk(task.size)}
  await inst.group(tasks,'Игра и библиотеки',20,50,signal(),false,'game')
  await inst.group(tasks,'Ресурсы игры',50,99,signal(),false,'assets')
  assert.deepEqual([...new Set(reports.map(x=>x.stage))],['game','assets'])
  assert.ok(reports.every((x,i)=>x.percent>=(reports[i-1]?.percent??0)&&x.percent<100))
  assert.ok(reports.some(x=>!Number.isInteger(x.percent)))
  assert.equal(reports.at(-1).done,tasks.length)
  assert.equal(reports.at(-1).percent,99)
  assert.equal(reports.at(-1).transferred,149)
})
test('install, cancel and failure emit one matching end event before unlocking controls',async t=>{
  const events=[]
  const s=new Session(temp(t),[],(name,value)=>events.push([name,structuredClone(value)]))
  s.installer.client=async()=>{}
  await s.run('install')
  s.installer.client=async()=>{s.operation.abort()}
  await s.run('install')
  s.installer.client=async()=>{throw Error('fixture failure')}
  await assert.rejects(s.run('install'),/fixture failure/)
  const endings=events.filter(([event])=>event==='job-end')
  assert.deepEqual(endings.map(([,v])=>v.outcome),['done','cancelled','failed'])
  for(const entry of endings){
    const [type,data]=events[events.indexOf(entry)+1]
    assert.equal(type,'state')
    assert.equal(data.busy,null)
  }
})
test('server defaults to loopback and requires consent, selected names and strict ports',async t=>{
  const s=makeSession(t)
  assert.throws(()=>hostConfig(world,s.installer),/лицензию/)
  assert.throws(()=>hostConfig({...world,accept:true,bind:'0.0.0.0'},s.installer))
  assert.throws(()=>hostConfig({...world,accept:true,friends:'Test\nabc#'},s.installer))
  const w=hostConfig({...world,accept:true},s.installer)
  assert.deepEqual(w.friends,['Dina','Player2'])
  await assert.rejects(prepareServer(s.root,{...w,eula:null},'Owner'))
  // Temporary fixture only. No Minecraft server binary is executed.
  const dir=await prepareServer(s.root,w,'Owner')
  const props=fs.readFileSync(path.join(dir,'server.properties'),'utf8')
  for(const rule of ['server-ip=127.0.0.1','online-mode=false','white-list=true','enforce-secure-profile=false','enable-rcon=false','server-port=25565'])assert.ok(props.includes(rule+'\n'),rule)
  assert.deepEqual(read(path.join(dir,'whitelist.json'),[]).map(x=>x.name),['Owner','Dina','Player2'])
  assert.equal(hostConfig({...world,version:'26.3'},s.installer,w).version,w.version)
})
test('server lifecycle streams logs, waits for Done, and writes stop before exit',async t=>{
  const child=fakeChild()
  let launch
  const session=new Session(temp(t),[],()=>{},(...args)=>{launch=args;return child})
  session.startHost({id:'test-world'},session.root,{java:'java.exe',jar:'server.jar'})
  assert.equal(launch[0],'java.exe');assert.equal(launch[1].at(-1),'nogui')
  assert.equal(session.host.status,'starting')
  child.stdout.write('[Server thread/INFO]: Do')
  child.stdout.write('ne (3.110s)! For help, type "help"\n')
  assert.equal(session.host.status,'ready')
  session.stop()
  assert.equal(child.stdin.read().toString(),'stop\n')
  assert.equal(session.host.status,'stopping')
  child.emit('close',0)
  assert.equal(session.host,null)
})
test('quick join selects saved version, isolates arguments, records exit and prevents duplicates',async t=>{
  const s=makeSession(t),child=fakeChild()
  const id=s.edit('servers',{name:'Локальный',version:'26.3',address:'127.0.0.1:25569'})
  const m=await s.installer.metadata('26.3',signal())
  fs.writeFileSync(path.join(s.root,'options.txt'),'lang:ru_ru\n')
  s.installer.client=async v=>{assert.equal(v,'26.3');return {m,root:s.root,java:'java.exe',cwd:s.root,classpath:['client.jar']}}
  let cmd
  s.launch=(_,args)=>{cmd=args;return child}
  await s.run('join',{id})
  child.emit('spawn')
  assert.equal(cmd[cmd.indexOf('--quickPlayMultiplayer')+1],'127.0.0.1:25569')
  assert.equal(s.game.version,'26.3')
  assert.equal(s.config.last.address,'127.0.0.1:25569')
  await assert.rejects(s.run('join',{id}),/уже запущена/)
  child.emit('close',0);assert.equal(s.game,null)
})
test('skin association follows rename, detects collisions and preserves unrelated packs',async t=>{
  const s=makeSession(t)
  s.setSkin('Player','YWJj')
  let collision
  for(let i=0;i<500;i++)if(slot('Friend'+i)===slot('Player')){collision='Friend'+i;break}
  assert.throws(()=>s.setSkin(collision,'YWJj'))
  s.updateSettings({player:'Dorian'})
  assert.equal(s.config.skins.Dorian,'YWJj')
  const opts=path.join(s.root,'options.txt')
  fs.writeFileSync(opts,'lang:en_us\nresourcePacks:["file/custom","file/BlockverseFriends-local"]\nrenderDistance:9\n')
  await applySkins({cwd:s.root},{})
  assert.equal(fs.readFileSync(opts,'utf8'),'lang:en_us\nresourcePacks:["file/custom"]\nrenderDistance:9\n')
})


test('server import handles plain and gzipped NBT without duplicating existing entries',t=>{
  const s=makeSession(t)
  const {importAddresses}=require('../engine/import.cjs')
  const string=x=>{
    const b=Buffer.from(x)
    return Buffer.concat([Buffer.from([b.length>>8,b.length&255]),b])
  }
  const entry=(name,ip)=>Buffer.concat([Buffer.of(8),string('name'),string(name),Buffer.of(8),string('ip'),string(ip),Buffer.of(8),string('icon'),string('ignored'),Buffer.of(1),string('acceptTextures'),Buffer.of(1,0)])
  const b=Buffer.concat([Buffer.of(10,0,0,9),string('servers'),Buffer.of(10,0,0,0,3),entry('§bМир','localhost'),entry('Копия','localhost'),entry('Ошибка','http://domain'),Buffer.of(0)])
  const data=importAddresses(b)
  assert.equal(data.rows[0].name,'Мир')
  assert.equal(data.invalid,1)
  assert.deepEqual(data,importAddresses(require('node:zlib').gzipSync(b)))
  assert.equal(s.importServers(data.rows),1)
  assert.equal(s.importServers(data.rows),0)
  assert.equal(s.config.servers.length,1)
  assert.throws(()=>importAddresses(b.subarray(0,15)))
  assert.throws(()=>importAddresses(Buffer.from('invalid')))
})

