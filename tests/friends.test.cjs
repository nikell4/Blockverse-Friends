'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),os=require('node:os'),fs=require('node:fs')
const net=require('node:net'),crypto=require('node:crypto')
const {EventEmitter,once}=require('node:events')
const {PassThrough}=require('node:stream')
const {Links,frame,admission}=require('../engine/links.cjs')
const {Session}=require('../engine/session.cjs')
const {prepareFabric,serverItems,modList,snapshot}=require('../engine/server-mods.cjs')
const {loaderPaths}=require('../engine/loaders.cjs')

const game='1.21.11'
const hello=Buffer.from([8,0,0x86,6,1,97,99,221,2])
const packet=(name)=>Buffer.concat([hello,Buffer.from([name.length+2,0,name.length]),Buffer.from(name)])
const world={name:'Долина',version:game,port:25565,mode:'survival',difficulty:'normal',bind:'127.0.0.1',friends:'Alex,Steve',accept:true}
const signal=()=>new AbortController().signal
const sha512=b=>crypto.createHash('sha512').update(b).digest('hex')
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bv-qa-'))
 t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:5}))
 const s=new Session(dir,[],()=>{})
 const id=s.edit('worlds',world)
 s.host={id,status:'ready'}
 const links=new Links(s,()=>{})
 t.after(()=>links.reset())
 return {s,dir,id,links}
}
test('offline login gate waits for fragmented handshake and enforces exact invited name',()=>{
 const msg=packet('Alex')
 for(let pos=0;pos<msg.length;pos++)assert(!admission(msg.subarray(0,pos),'Alex'))
 assert(admission(msg,'Alex'))
 assert(admission(Buffer.concat([msg,Buffer.alloc(80)]),'Alex'))
 assert.throws(()=>admission(msg,'alex'))
 assert.throws(()=>admission(packet('Steve'),'Alex'))
 const status=Buffer.from(hello);status[8]=1
 assert(admission(status,'Alex'))
 status[8]=3
 assert.throws(()=>admission(status,'Alex'))
 assert.throws(()=>admission(Buffer.alloc(6,255),'Alex'))
})
test('invitation is tied to a ready world and cannot be used for a different server',async t=>{
 const {s,id,links}=fixture(t)
 const input={role:'host',world:id,name:'Alex',address:'example.org',port:1000}
 assert.throws(()=>links.open({...input,name:'Unknown'}))
 assert.throws(()=>links.open({...input,world:'other'}))
 const link=links.open(input)
 assert.deepEqual(links.valid(link).target,{host:'127.0.0.1',port:25565})
 assert.throws(()=>links.open(input))
 await links.activate(link)
 assert.throws(()=>links.receive({id:link,bytes:Buffer.alloc(17000)}))
 assert.throws(()=>links.receive({id:link,bytes:Buffer.alloc(1)}))
 s.host={id,status:'ready'}
 links.prune()
 assert.equal(links.all.size,0)
 assert.throws(()=>links.valid(link))
 s.host.status='stopping'
 assert.throws(()=>links.open(input))
})
test('guest bridge only listens locally and passes a transient address to Quick Play',async t=>{
 const {s,links}=fixture(t)
 const guest=links.open({role:'guest',version:game,name:'Alex'})
 const [a,b]=await Promise.all([links.activate(guest),links.activate(guest)])
 assert.match(a,/^127\.0\.0\.1:\d+$/)
 assert.equal(a,b)
 assert.throws(()=>links.visit(guest),/ник/)
 s.config.player='Alex'
 s.run=(kind,p,target)=>{assert.equal(kind,'join');assert.equal(target.version,game);assert.equal(target.address,a);return target.connected}
 const check=links.visit(guest)
 assert(check())
 assert.equal(s.config.servers.length,0)
 assert.throws(()=>links.receive({id:guest,bytes:frame(1,1)}))
 links.drop(guest)
 assert(!check())
 assert.throws(()=>links.visit(guest))
})
test('both TCP endpoints preserve a multi-frame stream and reject a different nickname', {timeout:10000},async t=>{
 const {s,id}=fixture(t)
 let count=0
 const server=net.createServer(c=>{count++;c.on('error',()=>{});c.pipe(c)})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 s.config.worlds[0].port=server.address().port
 const forward=(dest,key)=> (type,p)=>{if(type==='wire')setImmediate(()=>{if(dest().all.has(key()))dest().receive({id:key(),bytes:p.bytes})})}
 const a=new Links(s,forward(()=>b,()=>guest)),b=new Links(s,forward(()=>a,()=>host))
 const host=a.open({role:'host',world:id,name:'Alex'})
 const guest=b.open({role:'guest',version:game,name:'Alex'})
 t.after(()=>{b.reset();a.reset()})
 await a.activate(host)
 const addr=await b.activate(guest)
 const connect=()=>net.createConnection(+addr.split(':')[1],'127.0.0.1')
 const wrong=connect()
 wrong.write(packet('alex'));await once(wrong,'close')
 assert.equal(count,0)
 const sock=connect()
 t.after(()=>sock.destroy())
 const bytes=Buffer.concat([packet('Alex'),Buffer.alloc(1350000,22)])
 let received=0
 sock.on('data',data=>{
   assert(data.equals(bytes.subarray(received,received+data.length)))
   received+=data.length
   if(received===bytes.length)sock.end()
 })
 sock.write(bytes)
 await once(sock,'close')
 assert.equal(count,1);assert.equal(received,bytes.length)
})
function modFixture(t){
 const {s,dir,id}=fixture(t)
 s.host=null
 const p={id:'aabbccdd11223344',version:game,loader:'fabric',loaderVersion:'0.20.1',title:'Modrinth',items:[]}
 s.config.instances.push(p)
 const base=path.join(dir,'instances',p.id,'mods')
 fs.mkdirSync(base,{recursive:true})
 const file=path.join(base,'a.jar'),data=Buffer.from('sample')
 fs.writeFileSync(file,data)
 p.items.push({title:'Test',kind:'mod',rel:'mods/a.jar',size:data.length,sha512:sha512(data),project:'a1',release:'v1'},
   {kind:'mod',rel:'mods/off.jar',disabled:true},{kind:'mod',rel:'mods/client.jar',serverSide:'unsupported'},{kind:'shader',rel:'shaderpacks/b.zip'})
 s.edit('worlds',{...world,id,fabric:p.id})
 return {s,dir,p,w:s.config.worlds[0],file}
}
test('world accepts only Fabric profile of the correct release and protects linked profiles',async t=>{
 const {s,p,w}=modFixture(t)
 assert.equal(s.config.worlds[0].fabric,p.id)
 await assert.rejects(s.manage({action:'forget',instance:p.id}),/используется/)
 assert.throws(()=>s.edit('worlds',{...world,fabric:'../bad'}))
 p.loader='forge'
 assert.throws(()=>s.edit('worlds',{...world,fabric:p.id}),/Fabric/)
 p.loader='fabric';p.version='1.20.1'
 assert.throws(()=>s.edit('worlds',{...world,fabric:p.id}),/Fabric/)
 s.edit('worlds',{...world,id:w.id,fabric:''})
 await s.manage({action:'forget',instance:p.id})
})
test('server snapshot includes verified enabled mods only and keeps the original intact',async t=>{
 const {s,dir,p,w,file}=modFixture(t)
 assert.equal(serverItems(p).length,1)
 assert.match(modList(s.config,w),/modrinth.com\/mod\/a1\/version\/v1/)
 const frozen=await snapshot(dir,p,signal())
 assert.deepEqual(fs.readdirSync(frozen.dir),['a.jar'])
 await frozen.cleanup()
 assert(fs.existsSync(file))
 fs.writeFileSync(file,'change')
 await assert.rejects(snapshot(dir,p,signal()),/изменён/)
 assert.deepEqual(fs.readdirSync(path.join(dir,'cache')),[])
 p.items[0].rel='mods/../test.jar'
 await assert.rejects(snapshot(dir,p,signal()))
})
test('dedicated Fabric uses separate verified classpath and an isolated mod folder',async t=>{
 const {s,dir,p,w}=modFixture(t)
 const server={...p,dedicated:true}
 const {libraries,index}=loaderPaths(dir,server)
 assert.notEqual(libraries,loaderPaths(dir,p).libraries)
 fs.mkdirSync(libraries,{recursive:true})
 fs.writeFileSync(path.join(libraries,'test.jar'),'test')
 const mainClass='net.fabricmc.loader.impl.launch.knot.KnotServer'
 fs.writeFileSync(index,JSON.stringify({mainClass,inheritsFrom:game,libs:[{rel:'test.jar',sha512:sha512('test')}]}))
 const cwd=path.join(dir,'world');fs.mkdirSync(cwd)
 const info=await prepareFabric(dir,w,s.config,cwd,{jar:'server.jar',java:'java.exe'},signal(),()=>{})
 assert.equal(info.count,1)
 const child=new EventEmitter()
 for(const key of ['stdin','stdout','stderr'])child[key]=new PassThrough()
 let args
 s.launch=(java,cmd)=>{args=cmd;return child}
 s.startHost(w,cwd,info)
 assert.equal(args.at(-1),'nogui')
 assert.equal(args.at(-2),mainClass)
 assert(args.includes('-Dfabric.gameJarPath=server.jar'))
 assert(!args.includes('-jar'))
 child.stdout.write('[Server thread/INFO]: Done (2.23s)! For help, type "help"\n')
 assert.equal(s.host.status,'ready')
 await assert.rejects(s.manage({action:'toggle',instance:p.id}),/остановите/)
 s.stop();child.emit('close',0)
 assert.equal(s.host,null)
})
