'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const {randomUUID}=require('node:crypto')
const {setTimeout:delay}=require('node:timers/promises')
const {Session}=require('../engine/session.cjs')
const {endpoint,configuration,hasKey,runGate,openPermanent,gate}=require('../engine/permanent-address.cjs')
const defaults={name:'Valley',bind:'127.0.0.1',port:25565,mode:'survival',difficulty:'normal',friends:'Alex, Steve',version:'1.21.11',accept:true}
const server={listening:true,address:()=>({address:'127.0.0.1',port:50892})}
const connected='2026-12-01T12:00:00\t\x1b[34mINFO\x1b[0m\tconnect.watch.proposal\tconfig/setup_client.go:110\tconnected\t{"took":"1s"}\n'
const retry='2026-12-01T12:00:01\tINFO\tconnect.watch.proposal.retry\tconfig/setup.go:92\tError while running process, retrying...\n'
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'blockverse-address-'))
  const s=new Session(root,[],()=>{})
  const close=new AbortController()
  t.after(async()=>{
    close.abort()
    s.direct.stop()
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:4})
  })
  return {root,s,close}
}
async function until(check){
  for(let n=0;n<150;n++){if(check())return;await delay(10)}
  assert.fail('timed out')
}
function child(){
  const proc=new EventEmitter()
  return Object.assign(proc,{stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.killed=true},exitCode:null})
}
test('name depends only on the private world ID and is DNS-safe',()=>{
  const id=randomUUID()
  assert.match(endpoint(id),/^bv-[a-f0-9]{12}$/)
  assert.equal(endpoint(id),endpoint(id))
  assert.notEqual(endpoint(id),endpoint(randomUUID()))
  for(const value of ['world','../foreign',null,{},id+'!'])assert.throws(()=>endpoint(value))
})
test('Gate Lite accepts only a live loopback admission port and has no management listener',()=>{
  const id=randomUUID()
  const cfg=configuration(server,id)
  assert.equal(cfg.config.bind,'127.0.0.1:0')
  assert.deepEqual(cfg.config.lite,{enabled:true,routes:[{host:'*',backend:'127.0.0.1:50892'}]})
  assert.equal(cfg.api.enabled,false)
  assert.deepEqual(cfg.connect,{enabled:true,allowOfflineModePlayers:true,name:endpoint(id)})
  for(const invalid of [{...server,listening:false},{listening:true,address:()=>null},
     ...[0,23,65536,'50892'].map(port=>({listening:true,address:()=>({address:'127.0.0.1',port})})),
     {listening:true,address:()=>({address:'192.168.1.1',port:50892})}]){
     assert.throws(()=>configuration(invalid,id),/закрыт/)
  }
})
test('server opt-in and name persist across process restarts and world edits',t=>{
  const {s,root}=fixture(t)
  const id=s.edit('worlds',{...defaults,provider:'minekube',autoShare:true})
  const other=s.edit('worlds',{...defaults,port:25568,name:'Other'})
  const next=new Session(root,[],()=>{})
  next.edit('worlds',{...defaults,id,name:'Renamed'})
  const saved=next.config.worlds.find(w=>w.id===id)
  assert.equal(saved.provider,'minekube')
  assert.equal(saved.autoShare,true)
  assert.equal(endpoint(id),endpoint(saved.id))
  assert(!next.config.worlds.find(w=>w.id===other).autoShare)
  assert(!fs.readFileSync(next.file,'utf8').includes('token'))
  assert.throws(()=>next.setAutoShare(id,true,'unknown'))
  assert.throws(()=>next.edit('worlds',{...defaults,id,provider:'other'}))
})
test('legacy opt-in remains Pinggy until switched explicitly',async t=>{
  const {s}=fixture(t)
  const id=s.edit('worlds',{...defaults,autoShare:true})
  delete s.config.worlds[0].provider
  s.host={id,status:'ready'}
  s.direct.openAddress=async()=>({share:'legacy.pinggy.link:4432',until:1234})
  await s.direct.automatic(id)
  assert.equal(s.direct.view.provider,'pinggy')
  assert.throws(()=>s.setAutoShare(id,true,'minekube'),/отключите/)
  s.setAutoShare(id,false)
  assert.equal(s.direct.view,null)
})
test('permanent mode has no countdown, reports reconnect and aborts on disable',async t=>{
  const {s}=fixture(t)
  const id=s.edit('worlds',defaults)
  s.host={id,status:'ready'}
  let cancel,report,finish
  s.direct.openPermanent=async(base,socket,signal,stop,w,progress)=>{
    cancel=signal;report=progress;finish=stop
    assert.equal(w,id)
    assert.equal(socket.address().address,'127.0.0.1')
    progress('starting')
    return {share:endpoint(w)+'.play.minekube.net',offline:'/browser join '+endpoint(w)}
  }
  s.direct.openAddress=()=>assert.fail('Unexpected fallback')
  s.setAutoShare(id,true,'minekube')
  await until(()=>s.direct.view?.share)
  assert.equal(s.direct.view.until,undefined)
  assert.equal(s.direct.view.local,null)
  assert.equal(s.direct.view.offline,'/browser join '+endpoint(id))
  report('retry')
  assert.equal(s.direct.view.phase,'retry')
  report('')
  assert.equal(s.direct.view.phase,'')
  s.setAutoShare(id,false)
  assert.equal(cancel.aborted,true)
  finish('late')
  assert.equal(s.direct.view,null)
  assert.equal(s.host.status,'ready')
  assert(!s.host.addressError)
})
test('Gate is pinned, an altered binary is never started, invalid credentials stop startup',async t=>{
  const {root,close}=fixture(t)
  assert.match(gate.url,/^https:\/\/github\.com\/minekube\/gate\/releases\/download\//)
  assert.match(gate.sha256,/^[0-9a-f]{64}$/)
  assert(Object.isFrozen(gate))
  const base=path.join(root,'internet','minekube')
  const id=randomUUID(),dir=path.join(base,id)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(base,'gate-0.85.0.exe'),'invalid')
  const start=()=>openPermanent(root,server,close.signal,()=>{},id,()=>{})
  await assert.rejects(start(),/Проверка Gate/)
  assert(!fs.existsSync(path.join(dir,'config.json')))
  const key=path.join(dir,'connect.json')
  assert.equal(await hasKey(dir),false)
  fs.writeFileSync(key,'{"token":""}')
  await assert.rejects(start(),/connect\.json/)
  fs.writeFileSync(key,'{"token":"example-test-value"}')
  assert.equal(await hasKey(dir),true)
})
test('Gate reports ready only with a key and watch membership, reconnects without renewing',async t=>{
  const {root,close}=fixture(t)
  const proc=child(),events=[],closed=[]
  const name=endpoint(randomUUID())
  fs.writeFileSync(path.join(root,'connect.json'),'{"token":"test-only"}')
  const promise=runGate('gate.exe',root,name,close.signal,e=>closed.push(e),e=>events.push(e),(bin,args,opts)=>{
    assert.deepEqual(args,['--no-auto-reload','-c','config.json'])
    assert.equal(opts.env.CONNECT_TOKEN,undefined)
    assert.equal(opts.env.GATE_CONFIG,undefined)
    assert.equal(opts.shell,false)
    assert.equal(opts.cwd,root)
    return proc
  })
  proc.stdout.write(connected.replace('proposal','proposal.session'))
  proc.stderr.write(connected.slice(0,16));proc.stderr.write(connected.slice(16))
  const value=await promise
  assert.deepEqual(value,{share:name+'.play.minekube.net',offline:'/browser join '+name})
  proc.stderr.write(retry)
  assert.match(events[0],/Восстанавливаем/)
  proc.stderr.write(connected)
  await until(()=>events.length===2)
  assert.equal(events[1],'')
  close.abort()
  assert(proc.killed)
  proc.emit('close',1)
  assert.deepEqual(closed,[])
})
test('a missing key or rejected endpoint never produces a shareable address or reveals logs',async t=>{
  const {root,close}=fixture(t)
  for(const event of [connected,retry.replace('Error','unauthenticated PRIVATE_TOKEN')]){
    const proc=child()
    const promise=runGate('gate.exe',root,'test',close.signal,()=>assert.fail(),()=>{},()=>proc)
    proc.stderr.write(event)
    await assert.rejects(promise,e=>e.message.includes('connect.json')&&!e.message.includes('PRIVATE_TOKEN'))
    assert(proc.killed)
  }
})
test('shutdown while waiting for Gate cancels publication and ignores late connection messages',async t=>{
  const {root,close}=fixture(t)
  const proc=child()
  const promise=runGate('gate.exe',root,'test',close.signal,()=>assert.fail(),()=>{},()=>proc)
  close.abort()
  proc.stderr.write(connected)
  await assert.rejects(promise,{name:'AbortError'})
  assert(proc.killed)
})
