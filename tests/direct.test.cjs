'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),net=require('node:net'),path=require('node:path')
const {EventEmitter,once}=require('node:events')
const {PassThrough}=require('node:stream')
const {setTimeout:delay}=require('node:timers/promises')
const {Session}=require('../engine/session.cjs')
const {publicIPv4,route,detect,interfaces}=require('../engine/direct.cjs')
const request={mode:'relay',remote:'mountain.example.org:25001',port:25566}
const hello=Buffer.from([8,0,0x86,6,1,97,99,221,2])
function login(name){
  return Buffer.concat([hello,Buffer.from([18+name.length,0,name.length]),Buffer.from(name),Buffer.alloc(16)])
}
async function listen(server){
  server.listen({port:0,host:'127.0.0.1',exclusive:true})
  await once(server,'listening')
  return server.address().port
}
async function fixture(t,open=true){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'friends-direct-'))
  const child=new EventEmitter()
  for(const p of ['stdout','stderr','stdin'])child[p]=new PassThrough()
  const events=new EventEmitter()
  const s=new Session(root,[],(key,arg)=>events.emit(key,arg),()=>child)
  const incoming=[]
  const java=net.createServer(c=>{incoming.push(c);c.on('error',()=>{});c.pipe(c)})
  const port=await listen(java)
  const id=s.edit('worlds',{name:'Test',bind:'127.0.0.1',friends:'Steve, Alex, Player',version:'1.21.11',port,mode:'survival',difficulty:'normal',accept:true})
  s.startHost(s.config.worlds[0],root,{java:'java.exe',jar:'server.jar'})
  child.stdout.write('[Server thread/INFO]: Done (1.4s)! For help, type "help"\n')
  const tmp=net.createServer(),gateway=await listen(tmp)
  await new Promise(ok=>tmp.close(ok))
  const args={...request,id,port:gateway}
  if(open)await s.direct.start(args)
  const clients=[]
  t.after(async()=>{
    s.direct.stop()
    for(const c of [...clients,...incoming])c.destroy()
    java.close()
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:4})
  })
  const connect=async()=>{
    const sock=net.createConnection({host:'127.0.0.1',port:gateway})
    clients.push(sock)
    await once(sock,'connect')
    return sock
  }
  const ask=async(name='Alex')=>{
    const sock=await connect()
    const pending=once(events,'direct-request')
    sock.write(login(name))
    await pending
    return {sock,id:s.direct.view.requests.find(x=>x.name===name).id}
  }
  return {s,events,child,incoming,gateway,port,args,connect,ask}
}
test('direct route accepts a chosen interface and public IPv4 only, rejects internal and CGNAT addresses',t=>{
  for(const addr of ['0.0.0.0','127.0.0.1','192.168.1.7','10.1.1.1','100.64.0.1','100.127.255.254','172.16.0.2','172.31.255.3','169.254.1.1','::1','1.2.3.4:5','255.255.255.255','192.0.2.1'])assert.equal(publicIPv4(addr),false,addr)
  t.mock.method(os,'networkInterfaces',()=>({LAN:[{family:'IPv4',internal:false,address:'192.168.1.37'},{family:'IPv4',internal:true,address:'127.0.0.1'}]}))
  assert.equal(interfaces().length,1)
  const world={port:25565},form={mode:'ip',ip:'1.1.1.1',bind:'192.168.1.37',port:'25566'}
  assert.deepEqual(route(form,world),{mode:'ip',bind:form.bind,port:25566,share:'1.1.1.1:25566'})
  for(const p of [{bind:'0.0.0.0'},{bind:'192.168.1.100'},{ip:'100.66.1.1'},{port:443},{port:25565},{port:65536}])assert.throws(()=>route({...form,...p},world))
})
test('IP lookup is explicit and validates the service reply without following redirects',async()=>{
  assert.equal(await detect(async(url,opts)=>{
    assert.equal(url,'https://api.ipify.org?format=json')
    assert.equal(opts.redirect,'error')
    return new Response('{"ip":"1.1.1.1"}')
  }),'1.1.1.1')
  await assert.rejects(detect(async()=>new Response('{"ip":"127.0.0.1"}')))
  await assert.rejects(detect(async()=>{throw Error('offline')}))
})
test('relay target is local, has no configurable upstream and cannot reuse the game port',()=>{
  const world={port:25565}
  assert.deepEqual(route({...request,bind:'0.0.0.0',target:'external'},world),{mode:'relay',bind:'127.0.0.1',port:25566,share:request.remote})
  for(const remote of ['localhost','192.168.1.2:25566','https://example.org','host.local','a.example:65540'])assert.throws(()=>route({...request,remote},world))
  assert.throws(()=>route({...request,port:25565},world))
})
test('direct entry stays off until enabled and is limited to the ready world', {timeout:7000},async t=>{
  const {s,args,gateway}=await fixture(t,false)
  assert(!s.direct.view)
  await assert.rejects(s.direct.start({...args,id:'other'}))
  s.host.status='starting'
  await assert.rejects(s.direct.start(args))
  s.host.status='ready'
  const busy=net.createServer()
  busy.listen(gateway,'127.0.0.1');await once(busy,'listening')
  await assert.rejects(s.direct.start(args),/порт/)
  await new Promise(ok=>busy.close(ok))
  assert.equal(await s.direct.start(args),args.remote)
  await assert.rejects(s.direct.start(args))
  assert.equal(s.direct.view.local,'127.0.0.1:'+gateway)
  assert(!fs.readFileSync(s.file,'utf8').includes(args.remote))
  s.direct.stop();assert(!s.direct.view);assert.equal(s.host.status,'ready')
})
test('a split Login Start stays queued until consent, relays bytes, and disconnects on revoke', {timeout:8000},async t=>{
  const {s,incoming,events,connect}=await fixture(t)
  const c=await connect(),request=once(events,'direct-request')
  const data=login('Alex')
  c.write(data.subarray(0,12));await delay(25);assert.equal(s.direct.view.requests.length,0)
  c.write(data.subarray(12));await request
  const {id,name}=s.direct.view.requests[0]
  assert.equal(name,'Alex');assert.equal(incoming.length,0)
  assert.throws(()=>s.direct.decide({id:'fake',allow:true}))
  const reply=once(c,'data')
  s.direct.decide({id,allow:true})
  assert(data.equals((await reply)[0]))
  assert.equal(s.direct.view.players[0].name,'Alex')
  const next=once(c,'data')
  c.write('TCP data')
  assert.equal((await next)[0].toString(),'TCP data')
  const close=once(c,'close');s.direct.decide({id,allow:false});await close
  assert.equal(incoming.length,1)
})
test('unknown names, owner, repeated login and denied requests never reach Java', {timeout:7000},async t=>{
  const {s,incoming,ask,connect}=await fixture(t)
  const r=await ask()
  for(const name of ['Player','alex','Other','Alex']){
    const c=await connect(),read=once(c,'data')
    c.write(login(name))
    assert.match((await read)[0].toString('utf8'),/Вход/)
    c.destroy()
  }
  const closed=once(r.sock,'close');r.sock.resume()
  s.direct.decide({id:r.id,allow:false});await closed
  assert.equal(s.direct.view.requests.length,0)
  assert.equal(incoming.length,0)
})
test('a Java status query needs no login and shutdown revokes pending access', {timeout:7000},async t=>{
  const {s,child,connect,ask}=await fixture(t)
  const c=await connect()
  const status=Buffer.from(hello);status[8]=1
  const reply=once(c,'data');c.write(status)
  assert(status.equals((await reply)[0]));assert.equal(s.direct.view.requests.length,0)
  const r=await ask()
  const closed=once(r.sock,'close')
  s.stop()
  await closed
  assert(!s.direct.view)
  assert.throws(()=>s.direct.decide({id:r.id,allow:true}))
  child.emit('close',0)
})
test('a server crash closes the entry and active guest sockets', {timeout:7000},async t=>{
  const {s,child,ask}=await fixture(t)
  const r=await ask(),reply=once(r.sock,'data')
  s.direct.decide({id:r.id,allow:true})
  await reply
  const closed=once(r.sock,'close')
  child.emit('close',7)
  await closed
  assert(!s.host);assert(!s.direct.view)
})

async function permanent(t,extra=[]){
  const f=await fixture(t,false)
  const {s,events,args}=f
  const world=s.config.worlds[0]
  world.provider='minekube'
  world.friends.push(...extra)
  let port
  s.direct.openPermanent=async(root,server)=>{
    port=server.address().port
    return {share:'test.play.minekube.net',offline:'/browser join test'}
  }
  await s.direct.start({id:args.id},true)
  async function send(name,expected=true){
    const c=net.createConnection(port,'127.0.0.1')
    t.after(()=>c.destroy())
    await once(c,'connect')
    const response=expected?once(events,'direct-request'):once(c,'data')
    const packet=login(name)
    // Minecraft Java 1.21.1 protocol 767, a fragmented Login Start and trailing bytes.
    packet[2]=0xff;packet[3]=0x05
    c.write(packet.subarray(0,13))
    await delay(5)
    c.write(Buffer.concat([packet.subarray(13),Buffer.from([1,3])]))
    const [data]=await response
    return {c,data,packet}
  }
  return {...f,send}
}
test('Minekube manual owner login needs its own explicit decision before any byte reaches Java',{timeout:6000},async t=>{
  const {s,send,incoming}=await permanent(t)
  const {c,data,packet}=await send('Player')
  assert.equal(data.owner,true)
  assert.equal(s.direct.view.requests[0].owner,true)
  assert.equal(incoming.length,0)
  assert.throws(()=>s.direct.decide({id:data.id,allow:true}),/Это я/)
  assert.equal(incoming.length,0)
  const reply=once(c,'data')
  s.direct.decide({id:data.id,allow:true,owner:true})
  assert.deepEqual((await reply)[0],Buffer.concat([packet,Buffer.from([1,3])]))
  assert.equal(s.direct.view.players[0].name,'Player')
  assert.match((await send('Player',false)).data.toString(),/уже/)
  assert.equal(incoming.length,1)
})
test('Minekube will not open the owner profile on a denial, stale approval or owner case variant',{timeout:6000},async t=>{
  const {s,send,incoming}=await permanent(t)
  const {c,data}=await send('Player')
  const denied=once(c,'data')
  s.direct.decide({id:data.id,allow:false})
  assert.match((await denied)[0].toString(),/отклонил/)
  assert.throws(()=>s.direct.decide({id:data.id,allow:true,owner:true}))
  assert.match((await send('player',false)).data.toString(),/не разрешён/)
  assert.equal(incoming.length,0)
})
test('Minekube matches a unique friend case variant and preserves the rest of the login stream',{timeout:6000},async t=>{
  const {s,send,incoming}=await permanent(t)
  const {c,data,packet}=await send('aLeX')
  assert.equal(data.owner,false)
  assert.equal(data.name,'Alex')
  assert.equal(data.received,'aLeX')
  assert.equal(incoming.length,0)
  assert.match((await send('Alex',false)).data.toString(),/уже/)
  assert.throws(()=>s.direct.decide({id:data.id,allow:true,owner:true}))
  const reply=once(c,'data')
  s.direct.decide({id:data.id,allow:true})
  const expected=Buffer.from(packet)
  expected.write('Alex',12,4,'ascii')
  assert.deepEqual((await reply)[0],Buffer.concat([expected,Buffer.from([1,3])]))
  assert.equal(incoming.length,1)
})
test('Minekube rejects unknown and ambiguous names without disclosing the list',{timeout:6000},async t=>{
  const {s,send,incoming}=await permanent(t,['ALEX'])
  for(const name of ['Unlisted','alex']){
    const {data}=await send(name,false)
    assert(data.toString().includes(name))
    assert.doesNotMatch(data.toString(),/Player|Alex|Steve/)
    assert.equal(s.direct.view.lastDenied.name,name)
    assert.equal(s.direct.view.requests.length,0)
    s.direct.active.lastDenied.at-=2000
  }
  assert.equal(incoming.length,0)
})
