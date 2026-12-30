'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const crypto=require('node:crypto')
const {crc32,deflateRawSync}=require('node:zlib')
const {Session}=require('../engine/session.cjs')
const {Catalog,fileTask}=require('../engine/catalog.cjs')
const {parsePack,safeRelative}=require('../engine/mrpack.cjs')
const {instanceDir,applyPending}=require('../engine/addons.cjs')
const {trusted,download}=require('../engine/transfer.cjs')
const {combine,checkVersion,mavenName,neoPrefix}=require('../engine/loaders.cjs')
const {launchArgs}=require('../engine/play.cjs')
const signal=()=>new AbortController().signal
const hashes=b=>Object.fromEntries(['sha512','sha1'].map(type=>[type,crypto.createHash(type).update(b).digest('hex')]))
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'friends-addons-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:4}))
  return dir
}
function zip(entries){
  const local=[],central=[]
  let offset=0
  for(const [name,value] of entries){
    const data=Buffer.from(value),body=deflateRawSync(data),key=Buffer.from(name)
    const a=Buffer.alloc(30),b=Buffer.alloc(46)
    a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt16LE(8,8)
    a.writeUInt32LE(crc32(data),14);a.writeUInt32LE(body.length,18);a.writeUInt32LE(data.length,22)
    a.writeUInt16LE(key.length,26);b.writeUInt32LE(0x02014b50)
    a.copy(b,6,4,30);b.writeUInt32LE(offset,42)
    local.push(a,key,body);central.push(b,key)
    offset+=a.length+key.length+body.length
  }
  const end=Buffer.alloc(22),toc=Buffer.concat(central)
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10)
  end.writeUInt32LE(toc.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,toc,end])
}
const index={formatVersion:1,game:'minecraft',name:'Demo',versionId:'1',dependencies:{minecraft:'1.21.11'},files:[]}
const mr=(m,extras=[])=>zip([['modrinth.index.json',JSON.stringify(m)],...extras])
const sid='V1234567'
const game='1.21.11'
function fixture(project,kind='mod',deps=[],body=Buffer.from('mock data'),release=sid){
  const ext={mod:'jar',resourcepack:'zip',shader:'zip',modpack:'mrpack'}[kind]
  const name=project+'.'+ext
  return {id:release,project_id:project,game_versions:[game],loaders:kind==='mod'?['fabric']:kind==='shader'?['iris']:['minecraft'],
    version_number:'1.0',version_type:'release',date_published:'2026-01-01T00:00:00Z',dependencies:deps,files:[
      {filename:name,url:'https://cdn.modrinth.com/data/'+project+'/versions/'+release+'/'+name,size:body.length,primary:true,hashes:hashes(body)}]}
}
function mockCatalog(items){
  return new Catalog(async url=>{
    const parts=new URL(url).pathname.split('/').slice(2)
    if(parts[0]==='version')return Object.values(items).find(o=>o.v.id===parts[1]).v
    const {v,type}=items[parts[1]]
    if(parts[2])return [v]
    return {id:v.project_id,title:v.project_id,project_type:type||'mod'}
  })
}
test('search uses typed Modrinth facets, query encoding, pagination and cache',async()=>{
  let hit=0
  const c=new Catalog(async url=>{
    hit++
    const u=new URL(url)
    assert.equal(u.host,'api.modrinth.com')
    assert.equal(u.searchParams.get('offset'),'12')
    assert.equal(u.searchParams.get('query'),'a&b #4')
    assert.deepEqual(JSON.parse(u.searchParams.get('facets')),[['project_type:mod'],['versions:1.21.11'],['categories:fabric'],['client_side!=unsupported']])
    return {hits:[{project_id:'ADDON001',project_type:'mod',title:'Sample',icon_url:'https://example.org/icon.png'}],total_hits:19}
  })
  const p={kind:'mod',loader:'fabric',version:game,offset:12,query:'a&b #4'}
  assert.equal((await c.search(p,signal())).hits[0].icon,'')
  await c.search(p,signal());assert.equal(hit,1)
  await assert.rejects(c.search({...p,loader:'vanilla'},signal()))
})
test('resolved shader installs matching Iris and its pinned Sodium dependency only',async()=>{
  const sodium=fixture('AANobbMI','mod',[],undefined,'pin')
  const items={glow:{type:'shader',v:fixture('glow','shader')},YL57xq9U:{v:fixture('YL57xq9U','mod',[
    {project_id:'AANobbMI',version_id:'pin',dependency_type:'required'},
    {project_id:'other',dependency_type:'optional'}])},AANobbMI:{v:sodium}}
  const c=mockCatalog(items)
  const tasks=await c.resolve({project:'glow',kind:'shader',version:game,loader:'fabric'},[],signal())
  assert.deepEqual(tasks.map(t=>t.rel),['shaderpacks/glow.zip','mods/YL57xq9U.jar','mods/AANobbMI.jar'])
  assert.equal(tasks[2].record.release,'pin')
  assert.deepEqual(tasks[0].record.required,[{project:'YL57xq9U',release:null}])
  sodium.game_versions=['1.20.1']
  await assert.rejects(mockCatalog(items).resolve({project:'glow',kind:'shader',version:game,loader:'fabric'},[],signal()),/совместимой/)
})
test('duplicate dependencies, cycles and incompatible declarations are handled',async()=>{
  const dep=project_id=>({dependency_type:'required',project_id})
  const items={left:{v:fixture('left','mod',[dep('right'),dep('right')])},right:{v:fixture('right','mod',[dep('left')])}}
  const params={project:'left',kind:'mod',version:game,loader:'fabric'}
  const plan=await mockCatalog(items).resolve(params,[],signal())
  assert.equal(plan.length,2)
  items.left.v.dependencies.push({dependency_type:'incompatible',project_id:'right'})
  await assert.rejects(mockCatalog(items).resolve(params,[],signal()),/Несовместимые/)
})
test('files require safe relative paths, appropriate extensions and HTTPS hosts',()=>{
  for(const path of ['../mod.jar','C:/config/x','folder//x','mods\\abc','my/./jar','NUL.png','foo.cmd','/a','data:foo','data/.. ','main.exe'])assert.throws(()=>safeRelative(path))
  for(const url of ['http://cdn.modrinth.com/data/x','https://cdn.modrinth.com.example.org/x','https://localhost/a','https://127.0.0.1/','https://user@cdn.modrinth.com/','file:///C:/file'])assert.throws(()=>trusted(url,'pack'))
  assert.equal(safeRelative('shaderpacks/Тест №1.zip'),'shaderpacks/Тест №1.zip')
  const v=fixture('project')
  assert.throws(()=>fileTask(v,'resourcepack'))
  v.files[0].filename='../bad.jar'
  assert.throws(()=>fileTask(v,'mod'))
  assert.throws(()=>checkVersion('forge',game,'../x'))
  assert.equal(mavenName('org.example:lib:1.2.3'),'org/example/lib/1.2.3/lib-1.2.3.jar')
  assert.equal(neoPrefix('1.21.1'),'21.1.')
  assert.equal(neoPrefix('26.1'),'26.1.0.')
  assert.equal(neoPrefix('26.4.1'),'26.4.1.')
})
test('invalid CRC, conflicting paths, incomplete digests and unsupported archives fail',async()=>{
  const data=mr(index)
  data.writeUInt32LE(0,data.lastIndexOf(Buffer.from('504b0102','hex'))+16)
  await assert.rejects(parsePack(data))
  await assert.rejects(parsePack(mr(index,[['overrides/../bad','data']])))
  await assert.rejects(parsePack(mr(index,[['overrides/config/x','a'],['overrides/config/X','b']])))
  await assert.rejects(parsePack(mr({...index,formatVersion:2})))
  await assert.rejects(parsePack(mr({...index,dependencies:{...index.dependencies,unknown:'1'}})))
  await assert.rejects(parsePack(mr({...index,files:[{path:'resourcepacks/x.zip',downloads:['https://cdn.modrinth.com/file'],fileSize:10,hashes:{}}]})))
})
test('local mrpack respects client overrides, optional and server-only files, and preserves Vanilla',async t=>{
  const root=temp(t),s=new Session(root,[],()=>{})
  const file=path.join(root,'sample.mrpack')
  const m={...index,files:[
    {path:'mods/server.jar',env:{client:'unsupported'}},
    {path:'resourcepacks/more.zip',env:{client:'optional'},fileSize:1,downloads:['https://cdn.modrinth.com/f'],hashes:hashes('x')}]}
  fs.writeFileSync(file,mr(m,[['overrides/config/example.txt','base'],['client-overrides/config/example.txt','client'],['server-overrides/config/example.txt','server'],['overrides/resourcepacks/demo.zip','fixture']]))
  const old=path.join(root,'games',game)
  fs.mkdirSync(old,{recursive:true});fs.writeFileSync(path.join(old,'options.txt'),'old')
  await assert.rejects(s.addons.lookup('plan',{local:file},s.config))
  const p=await s.addons.lookup('packLocal',{local:file},s.config)
  assert.equal(p.optional,1);assert.equal(p.count,2)
  assert.equal(p.manifest.length,3)
  assert.deepEqual(p.manifest.find(i=>i.optional),{path:'resourcepacks/more.zip',size:1,kind:'resourcepack',optional:true})
  assert.equal(p.manifest.some(i=>i.path.includes('server.jar')),false)
  await s.run('content',{token:p.token,optional:false})
  const instance=s.config.instances[0],dest=instanceDir(root,instance)
  assert.equal(fs.readFileSync(path.join(dest,'config/example.txt'),'utf8'),'client')
  assert.equal(fs.readdirSync(path.join(dest,'resourcepacks')).length,1)
  assert(!fs.existsSync(path.join(dest,'mods/server.jar')))
  assert.equal(fs.readFileSync(path.join(old,'options.txt'),'utf8'),'old')
  assert.equal(new Session(root,[],()=>{}).config.activeInstance,instance.id)
  await s.manage({action:'forget',instance:instance.id})
  assert(fs.existsSync(dest))
  assert.equal(s.config.activeInstance,null)
})
test('mrpack preview counts only chosen client files and exposes no download URLs or internal paths',async t=>{
  const root=temp(t),s=new Session(root,[],()=>{})
  const file=path.join(root,'modpack.mrpack')
  t.mock.method(require('../engine/loaders.cjs'),'prepare',async()=>null)
  const payload=Buffer.from('optional mock file')
  t.mock.method(globalThis,'fetch',async()=>new Response(payload))
  fs.writeFileSync(file,mr({...index,dependencies:{minecraft:game,'fabric-loader':'0.20.1'},files:[
    {path:'mods/extra.jar',fileSize:payload.length,env:{client:'optional'},downloads:['https://cdn.modrinth.com/test.jar'],hashes:hashes(payload)},
    {path:'mods/hidden.jar',env:{client:'unsupported'}}
  ]},[['overrides/config/client.ini','x'],['overrides/mods/base.jar','required'],['overrides/shaderpacks/glow.zip','shader']]))
  const preview=await s.addons.lookup('packLocal',{local:file},s.config)
  assert.deepEqual(preview.manifest.map(i=>i.kind),['mod','mod','shader','other'])
  assert.deepEqual([preview.mods,preview.optionalMods,preview.count,preview.optional],[1,1,3,1])
  assert(!JSON.stringify(preview).includes('cdn.modrinth.com'))
  assert(!JSON.stringify(preview).includes('friends-addons-'))
  await s.run('content',{token:preview.token,optional:true})
  const instance=s.config.instances[0]
  assert.equal(instance.items.filter(i=>i.kind==='mod').length,preview.mods+preview.optionalMods)
  assert.deepEqual(fs.readFileSync(path.join(instanceDir(root,instance),'mods','extra.jar')),payload)
})
const packQuery={project:'Pack1',kind:'modpack',version:game,loader:'any',release:sid}
function packFixture(t){
  const root=temp(t),stages=[],s=new Session(root,[],(key,v)=>{
    if(key==='progress')stages.push(v.stage)
    if(key==='job-end')stages.push(v.outcome)
  })
  const extra=Buffer.from('extra'),required=Buffer.from('required')
  const file=(name,data,client)=>({path:'mods/'+name+'.jar',env:{client},fileSize:data.length,hashes:hashes(data),
    downloads:['https://cdn.modrinth.com/data/'+name+'/versions/A/'+name+'.jar']})
  const archive=mr({...index,dependencies:{minecraft:game,'fabric-loader':'0.20.1'},files:[
    file('base',required,'required'),file('extra',extra,'optional'),file('server',extra,'unsupported')
  ]},[['overrides/config/demo.txt','cfg']])
  const local=path.join(root,'demo.mrpack')
  fs.writeFileSync(local,archive)
  s.addons.catalog=mockCatalog({Pack1:{type:'modpack',v:fixture('Pack1','modpack',[],archive)}})
  t.mock.method(require('../engine/loaders.cjs'),'prepare',async()=>null)
  const requests=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const name=path.basename(url)
    requests.push(name)
    return new Response({'Pack1.mrpack':archive,'base.jar':required,'extra.jar':extra}[name]||null)
  })
  return {root,s,local,requests,stages,archive}
}
test('quick catalogue choice defers the archive and skips the manifest, extras and server files',async t=>{
  const {s,root,requests,stages}=packFixture(t)
  const choice=s.addons.selectPack(packQuery)
  assert.deepEqual(requests,[])
  assert.equal(s.addons.catalog.cache.size,0)
  assert.equal(choice.manifest,undefined)
  assert.equal(s.addons.pending.tasks,undefined)
  await s.run('content',{token:choice.token})
  assert.deepEqual(requests,['Pack1.mrpack','base.jar'])
  const item=s.config.instances[0]
  assert.deepEqual(item.items.map(i=>i.rel),['mods/base.jar'])
  assert.equal(item.pack.release,sid)
  assert.equal(item.loader,'fabric')
  assert.equal(fs.readFileSync(path.join(instanceDir(root,item),'config/demo.txt'),'utf8'),'cfg')
  assert.equal(stages[0],'archive')
  assert.equal(stages.at(-1),'done')
  assert.deepEqual(fs.readdirSync(path.join(root,'cache')),[])
  await assert.rejects(s.run('content',{token:choice.token}),/заново/)
})
test('on-demand analysis counts mods, reuses the archive and supports optional files',async t=>{
  const {s,requests}=packFixture(t)
  const choice=s.addons.selectPack(packQuery)
  const plan=await s.addons.analyzePack(choice.token,s.config)
  assert.deepEqual(requests,['Pack1.mrpack'])
  assert.deepEqual([plan.mods,plan.optionalMods,plan.count,plan.manifest.length],[1,1,2,3])
  await assert.rejects(s.run('content',{token:choice.token}),/заново/)
  await s.run('content',{token:plan.token,optional:true})
  assert.deepEqual(requests.sort(),['Pack1.mrpack','base.jar','extra.jar'])
  assert.equal(s.config.instances[0].items.length,2)
})
test('local quick choice and analyzed import use isolated profiles without exposing paths',async t=>{
  const {s,local,requests}=packFixture(t)
  const choice=s.addons.selectPack(null,local)
  assert.equal(choice.title,'demo.mrpack')
  assert(!JSON.stringify(choice).includes('friends-addons-'))
  await s.run('content',{token:choice.token})
  const another=s.addons.selectPack(null,local)
  const plan=await s.addons.analyzePack(another.token,s.config)
  assert.equal(plan.optionalMods,1)
  await s.run('content',{token:plan.token,optional:true})
  assert.deepEqual(s.config.instances.map(i=>i.items.length),[2,1])
  assert.notEqual(s.config.instances[0].id,s.config.instances[1].id)
  assert.equal(requests.filter(x=>x.endsWith('.mrpack')).length,0)
})
test('local imports defer opening the archive and reject bad paths or unsupported versions before writing',async t=>{
  const {s,local,requests}=packFixture(t)
  for(const data of [Buffer.from('invalid'),mr(index,[['overrides/../bad','x']]),mr({...index,dependencies:{minecraft:'999.0'}})]){
    fs.writeFileSync(local,data)
    const choice=s.addons.selectPack(null,local)
    await assert.rejects(s.run('content',{token:choice.token}),/архив|путь|каталога/i)
    assert.equal(s.busy,null)
  }
  assert.deepEqual(requests,[])
  assert.equal(s.config.instances.length,0)
})
test('selection rejects arbitrary paths, mismatched types, stale and dismissed choices',async t=>{
  const {s,local,requests}=packFixture(t)
  assert.throws(()=>s.addons.selectPack({...packQuery,local}))
  assert.throws(()=>s.addons.selectPack({...packQuery,kind:'mod'}))
  assert.throws(()=>s.addons.selectPack({...packQuery,release:'../x'}))
  const old=s.addons.selectPack(packQuery)
  const next=s.addons.selectPack({...packQuery,release:'another'})
  await assert.rejects(s.addons.analyzePack(old.token,s.config))
  s.addons.abort('plan')
  await assert.rejects(s.run('content',{token:next.token}))
  assert.deepEqual(requests,[])
})
test('cancelling quick archive download never publishes a profile or leaves a cached file',async t=>{
  const {s,root,stages}=packFixture(t)
  globalThis.fetch.mock.mockImplementation(async()=>{s.operation.abort();throw Error('cancel')})
  const choice=s.addons.selectPack(packQuery)
  await s.run('content',{token:choice.token})
  assert.equal(stages.at(-1),'cancelled')
  assert.equal(s.config.activeInstance,null)
  assert.deepEqual(fs.readdirSync(path.join(root,'cache')),[])
  assert.equal(s.busy,null)
})
test('quick mode enforces archive and mod checksums, leaves previous selection intact',async t=>{
  const {s,root,local,archive}=packFixture(t)
  const first=s.addons.selectPack(null,local)
  await s.run('content',{token:first.token})
  const active=s.config.activeInstance
  const bad=Buffer.from(archive)
  bad[0]^=1
  globalThis.fetch.mock.mockImplementation(async url=>new Response(url.endsWith('.mrpack')?bad:Buffer.from('tampered')))
  for(const choice of [()=>s.addons.selectPack(packQuery),()=>s.addons.selectPack(null,local)]){
    await assert.rejects(s.run('content',{token:choice().token}),/контрольной суммы/)
    assert.equal(s.config.activeInstance,active)
    assert.deepEqual(fs.readdirSync(path.join(root,'instances')),[active])
  }
})
test('switching release during analysis cancels it and preserves the new selection',async t=>{
  const {s,local}=packFixture(t)
  const old=s.addons.selectPack(packQuery)
  let next
  globalThis.fetch.mock.mockImplementationOnce(async()=>{
    next=s.addons.selectPack(null,local)
    throw Error('cancel')
  })
  await assert.rejects(s.addons.analyzePack(old.token,s.config),{name:'AbortError'})
  await s.run('content',{token:next.token})
  assert.equal(s.config.instances[0].title,'Demo')
})
test('bad checksum or cancellation leaves no final or partial file',async t=>{
  const dir=temp(t),file=path.join(dir,'test.jar')
  const task=fileTask(fixture('demo'),'mod')
  t.mock.method(globalThis,'fetch',async()=>new Response(Buffer.from('wrongdata')))
  await assert.rejects(download(task,file,signal()),/контрольной суммы/)
  const c=new AbortController();c.abort()
  await assert.rejects(download(task,file,c.signal),{name:'AbortError'})
  assert.deepEqual(fs.readdirSync(dir),[])
})
test('resource pack choice persists, preserves skins and does not overwrite a manual replacement',async t=>{
  const root=temp(t),s=new Session(root,[],()=>{})
  const bytes=Buffer.from('test resource archive')
  const p={project:'Glow',kind:'resourcepack',version:game,loader:'vanilla'}
  s.addons.catalog=mockCatalog({Glow:{type:p.kind,v:fixture(p.project,p.kind,[],bytes)}})
  t.mock.method(globalThis,'fetch',async()=>new Response(bytes))
  const preview=await s.addons.lookup('plan',p,s.config)
  await s.run('content',{token:preview.token,activate:true})
  await assert.rejects(s.run('content',{token:preview.token}),/заново/)
  const instance=s.config.instances[0],id=instance.id,dir=instanceDir(root,instance)
  const file=path.join(dir,'resourcepacks','Glow.zip'),options=path.join(dir,'options.txt')
  fs.writeFileSync(options,'lang:ru_ru\nresourcePacks:["vanilla","file/manual.zip","file/BlockverseFriends-local"]\n')
  await applyPending(root,instance)
  await applyPending(root,instance)
  assert.equal(fs.readFileSync(options,'utf8'),'lang:ru_ru\nresourcePacks:["vanilla","file/manual.zip","file/Glow.zip","file/BlockverseFriends-local"]\n')
  const update=await s.addons.lookup('plan',{...p,instance:id},s.config)
  await s.run('content',{token:update.token,activate:false})
  const reopened=new Session(root,[],()=>{})
  await applyPending(root,reopened.config.instances[0])
  assert(!fs.readFileSync(options,'utf8').includes('Glow'))
  assert.equal(reopened.config.instances[0].items.length,1)
  assert.equal(reopened.config.instances[0].items[0].applied,false)
  const next=await s.addons.lookup('plan',{...p,instance:id},s.config)
  fs.writeFileSync(file,'manual')
  await assert.rejects(s.run('content',{token:next.token}),/вручную/)
  assert.equal(fs.readFileSync(file,'utf8'),'manual')
  assert.deepEqual(fs.readdirSync(path.join(root,'instances')),[id])
  assert.equal(s.config.activeInstance,id)
})
test('changes roll back on a failed profile save and stale previews cannot overwrite edits',async t=>{
  const root=temp(t),s=new Session(root,[],()=>{})
  const project='Texture',kind='resourcepack',p={project,kind,version:game,loader:'vanilla'}
  let payload=Buffer.from('original')
  s.addons.catalog=mockCatalog({Texture:{type:kind,v:fixture(project,kind,[],payload)}})
  t.mock.method(globalThis,'fetch',async()=>new Response(payload))
  const first=await s.addons.lookup('plan',p,s.config)
  await s.run('content',{token:first.token})
  const instance=s.config.instances[0],dir=instanceDir(root,instance)
  p.instance=instance.id
  payload=Buffer.from('replacement')
  s.addons.catalog=mockCatalog({Texture:{type:kind,v:fixture(project,kind,[],payload,'V2')}})
  const second=await s.addons.lookup('plan',p,s.config)
  await assert.rejects(s.addons.install(second,s.config,signal(),()=>{},()=>{throw Error('disk full')}),/disk full/)
  assert.equal(fs.readFileSync(path.join(dir,'resourcepacks/Texture.zip'),'utf8'),'original')
  const stale=await s.addons.lookup('plan',p,s.config)
  await s.manage({action:'rename',instance:p.instance,name:'My Packs'})
  await assert.rejects(s.run('content',{token:stale.token}),/изменился/)
  const update=await s.addons.lookup('plan',p,s.config)
  await s.run('content',{token:update.token})
  assert.equal(fs.readFileSync(path.join(dir,'resourcepacks/Texture.zip'),'utf8'),'replacement')
  await s.manage({action:'remove',instance:p.instance,item:instance.items[0].id})
  assert.equal(s.config.instances[0].items.length,0)
  const bin=path.join(root,'removed',p.instance)
  assert.equal(fs.readFileSync(path.join(bin,fs.readdirSync(bin)[0]),'utf8'),'replacement')
})
test('bundled mods can be disabled and restored without replacing the pack',async t=>{
  const root=temp(t),s=new Session(root,[],()=>{})
  const file=path.join(root,'demo.mrpack')
  t.mock.method(require('../engine/loaders.cjs'),'prepare',async()=>null)
  fs.writeFileSync(file,mr({...index,dependencies:{minecraft:game,'fabric-loader':'0.20.1'}},[['overrides/mods/demo.jar','client']]))
  const plan=await s.addons.lookup('packLocal',{local:file},s.config)
  await s.run('content',{token:plan.token})
  const instance=s.config.instances[0],dir=instanceDir(root,instance)
  const params={instance:instance.id,item:instance.items[0].id,action:'toggle'}
  await s.manage(params)
  const reopened=new Session(root,[],()=>{})
  assert.equal(reopened.config.instances[0].items[0].disabled,true)
  assert.equal(fs.readFileSync(path.join(dir,'mods/demo.jar.disabled'),'utf8'),'client')
  await reopened.manage(params)
  assert.equal(fs.readFileSync(path.join(dir,'mods/demo.jar'),'utf8'),'client')
  await assert.rejects(reopened.manage({...params,action:'remove'}),/сборку/)
  assert.equal(reopened.config.instances[0].items.length,1)
})
test('cancelling an ongoing installation drops staging and preserves the selected profile',async t=>{
  const root=temp(t),events=[],s=new Session(root,[],(key,v)=>{if(key==='job-end')events.push(v.outcome)})
  const p={project:'Texture',kind:'resourcepack',version:game,loader:'vanilla'}
  s.addons.catalog=mockCatalog({Texture:{type:p.kind,v:fixture('Texture',p.kind)}})
  t.mock.method(globalThis,'fetch',async()=>{s.operation.abort();throw Error('aborted')})
  const plan=await s.addons.lookup('plan',p,s.config)
  await s.run('content',{token:plan.token})
  assert.deepEqual(events,['cancelled'])
  assert.equal(s.config.activeInstance,null)
  assert.deepEqual(s.config.instances,[])
  assert.deepEqual(fs.readdirSync(path.join(root,'instances')),[])
  assert.equal(s.busy,null)
})
test('loader libraries, game folder, quick play and vanilla client jar are combined correctly',t=>{
  const root=temp(t),cwd=path.join(root,'instance')
  const instance={id:'1234567887654321',version:game,loader:'fabric',loaderVersion:'0.20.1'}
  const m={id:game,assetIndex:{id:'x'},arguments:{game:['--gameDir','${game_directory}','--quickPlayMultiplayer','${quickPlayMultiplayer}'],jvm:['-cp','${classpath}']},
    libraries:[{name:'org.example:lib:1',downloads:{artifact:{path:'org/example/lib/1/lib-1.jar'}}}]}
  const profile={mainClass:'net.fabricmc.loader.impl.launch.knot.KnotClient',inheritsFrom:game,
    libs:[{name:'org.example:lib:2',rel:'org/example/lib/2/lib-2.jar'}],arguments:{jvm:['-Dlib=${library_directory}'],game:[]}}
  const info=combine({root,m,cwd:root,classpath:['old.jar','client.jar']},instance,profile,cwd)
  const args=launchArgs(info,'Demo',4,'127.0.0.1:25565')
  assert.equal(info.classpath.length,2)
  assert.equal(info.classpath.at(-1),'client.jar')
  assert.equal(args[args.indexOf('-cp')+1],info.classpath.join(';'))
  assert.equal(args[args.indexOf('--gameDir')+1],cwd)
  assert(args.includes(profile.mainClass))
  assert(args.includes('127.0.0.1:25565'))
  assert(!args.join().includes('old.jar'))
})
