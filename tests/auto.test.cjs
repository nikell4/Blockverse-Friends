'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {setTimeout:delay}=require('node:timers/promises')
const {Session}=require('../engine/session.cjs')
const {duration,endpoint}=require('../engine/auto-address.cjs')

async function until(check){
  for(let n=0;n<250;n++){if(check())return;await delay(10)}
  assert.fail('state change timed out')
}
function fixture(t,friends='Alex, Steve'){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bv-auto-test-'))
  const child=new EventEmitter()
  for(const p of ['stdin','stdout','stderr'])child[p]=new PassThrough()
  const s=new Session(root,[],()=>{},()=>child)
  const world={name:'Test',bind:'127.0.0.1',friends,version:'1.21.11',port:25565,mode:'survival',difficulty:'normal',accept:true}
  const id=s.edit('worlds',world)
  const opened=[]
  s.direct.openAddress=async(base,gate,signal,close)=>{
    const info={share:'test'+opened.length+'.a.pinggy-free.link:4567',until:Date.now()+duration}
    opened.push({base,gate,signal,close,info})
    return info
  }
  const start=()=>s.startHost(s.config.worlds.find(w=>w.id===id),root,{java:'java.exe',jar:'server.jar'})
  const ready=()=>child.stdout.write('[Server thread/INFO]: Done (1.4s)! For help, type "help"\n')
  t.after(async()=>{
    s.direct.stop()
    child.emit('close',0)
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:4})
  })
  return {s,id,child,opened,root,world,start,ready}
}
test('Pinggy TCP output is parsed only after a complete address and port',()=>{
  assert.equal(duration,3600000)
  assert.equal(endpoint('\x1b[32mtcp://TEST.a.pinggy-free.link:65432\x1b[0m\r\n'),'test.a.pinggy-free.link:65432')
  for(const suffix of ['pinggy.link','pinggy.io','pinggy.online']){
    assert.equal(endpoint('tcp://a.'+suffix+':25566/'),'a.'+suffix+':25566')
  }
  for(const url of ['tcp://a.pinggy.link:55','tcp://a.pinggy.link:0 ','tcp://a.pinggy.link:70000 ',
    'tcp://a.pinggy.link.example:1234 ','tcp://x.invalid:8080 ','https://a.pinggy.link:443 ',
    'tcp://a.pinggy.link:4567@else ','tcp://127.0.0.1:25565 '])assert.equal(endpoint(url),null,url)
})
test('opening an existing world never publishes it without opt-in',async t=>{
  const {s,start,ready,opened}=fixture(t)
  start();ready()
  await delay(25)
  assert.equal(s.host.status,'ready')
  assert.equal(opened.length,0)
  assert.equal(s.direct.view,null)
})
test('only a world with another invited nickname can opt in',t=>{
  const {s,id,world}=fixture(t,'Player')
  assert.throws(()=>s.setAutoShare(id,true),/ник друга/)
  assert.throws(()=>s.setAutoShare(id,'true'),/настройка/)
  assert.throws(()=>s.edit('worlds',{...world,id,autoShare:true}),/ник друга/)
  assert(!s.config.worlds[0].autoShare)
})
test('per-world opt-in survives restart, opens one local gate after readiness, and stops with the host',async t=>{
  const {s,id,world,opened,root,start,ready}=fixture(t)
  const other=s.edit('worlds',{...world,name:'Other',port:25567})
  s.setAutoShare(id,true)
  const restored=new Session(root,[],()=>{})
  assert.equal(restored.config.worlds.find(w=>w.id===id).autoShare,true)
  assert(!restored.config.worlds.find(w=>w.id===other).autoShare)
  start()
  assert.equal(s.direct.view,null)
  ready();ready()
  assert.equal(s.direct.view.connecting,true)
  await until(()=>s.direct.view?.share)
  const a=opened[0]
  assert.equal(a.base,root)
  assert.equal(a.gate.address().address,'127.0.0.1')
  assert.equal(s.direct.view.share,a.info.share)
  assert.equal(s.direct.view.until,a.info.until)
  assert.equal(s.direct.view.local,null)
  assert(!fs.readFileSync(s.file,'utf8').includes(a.info.share))
  s.setAutoShare(id,true)
  assert.equal(opened.length,1)
  s.stop()
  assert(a.signal.aborted)
  assert(!a.gate.listening)
  assert.equal(s.direct.view,null)
})
test('expiry releases the old connection and a new address can be requested on the same world',async t=>{
  const {s,id,opened,start,ready}=fixture(t)
  start();ready();s.setAutoShare(id,true)
  await until(()=>s.direct.view?.share)
  opened[0].close('Истёк срок')
  assert.equal(s.host.status,'ready')
  assert.equal(s.host.addressError,'Истёк срок')
  assert.equal(s.direct.view,null)
  assert(s.config.worlds[0].autoShare)
  s.setAutoShare(id,true)
  await until(()=>s.direct.view?.share)
  opened[0].close('Late event')
  assert.equal(s.host.addressError,'')
  assert.equal(s.direct.view.share,opened[1].info.share)
  s.setAutoShare(id,false)
  assert(opened[1].signal.aborted)
  assert.equal(s.direct.view,null)
  assert.equal(s.config.worlds[0].autoShare,false)
})
test('connection failure leaves Java available for local play and retry',async t=>{
  const {s,id,opened,start,ready,child}=fixture(t)
  const ok=s.direct.openAddress
  s.direct.openAddress=async()=>{throw Error('Нет связи')}
  start();ready();s.setAutoShare(id,true)
  await until(()=>s.host.addressError)
  assert.equal(s.host.status,'ready')
  assert.equal(s.direct.view,null)
  assert.equal(s.host.addressError,'Нет связи')
  s.direct.openAddress=ok
  s.setAutoShare(id,true)
  await until(()=>s.direct.view?.share)
  child.emit('close',1)
  assert(opened[0].signal.aborted)
  assert.equal(s.host,null)
  assert.equal(s.direct.view,null)
})
test('stopping Java during a pending connection prevents late publication',async t=>{
  const {s,id,start,ready}=fixture(t)
  let signal,finish
  s.direct.openAddress=(base,gate,cancel)=>new Promise(resolve=>{signal=cancel;finish=resolve})
  start();ready()
  const pending=s.direct.automatic(id)
  await until(()=>finish)
  s.stop()
  assert(signal.aborted)
  finish({share:'late.a.pinggy.link:4567',until:Date.now()+duration})
  await pending
  assert.equal(s.direct.view,null)
  assert.equal(s.host.status,'stopping')
})
