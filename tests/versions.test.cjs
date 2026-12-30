'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {Session}=require('../engine/session.cjs')
const loaders=require('../engine/loaders.cjs')
const net=require('../engine/transfer.cjs')
const version='1.21.11'
const fabric={version,loader:'fabric',loaderVersion:'0.20.1'}
const forge={version,loader:'forge',loaderVersion:'61.2.6'}
const signal=()=>new AbortController().signal

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bv-loader-tests-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const events=[]
  const s=new Session(root,[],(event,data)=>{if(event==='job-end')events.push(data)},()=>assert.fail('installation must not launch Minecraft'))
  s.installer.client=async(id,guard,verify)=>{
    guard.throwIfAborted()
    assert(verify)
    fs.mkdirSync(path.join(root,'ready'),{recursive:true})
    fs.mkdirSync(path.join(root,'versions',id),{recursive:true})
    fs.writeFileSync(path.join(root,'versions',id,id+'.jar'),'test')
    fs.writeFileSync(path.join(root,'ready',id+'.json'),'{}')
    return {root,m:{id,libraries:[],arguments:{game:[],jvm:[]}},classpath:['game.jar']}
  }
  s.builds.set('fabric/'+version,[fabric.loaderVersion,'0.19.2'])
  s.builds.set('forge/'+version,[forge.loaderVersion])
  t.mock.method(loaders,'prepare',async(root,profile,guard,report,info)=>{
    assert.equal(info.m.id,profile.version)
    const {index,libraries}=loaders.loaderPaths(root,profile)
    fs.mkdirSync(libraries,{recursive:true})
    const data={inheritsFrom:version,libs:[{name:'test:test:1',rel:'test.jar'}],
      mainClass:profile.loader==='forge'?'net.minecraftforge.bootstrap.ForgeBootstrap':'net.fabricmc.loader.impl.launch.knot.KnotClient'}
    fs.writeFileSync(path.join(libraries,'test.jar'),'verified')
    fs.writeFileSync(index,JSON.stringify(data))
    return data
  })
  return {root,s,events}
}
test('Forge releases use the exact Minecraft version, with promoted builds first',async t=>{
  t.mock.method(net,'json',async url=>url.endsWith('slim.json')?
    {promos:{'1.21.11-latest':'61.2.6','1.21.11-recommended':'61.2.1'}}:
    {[version]:['1.21.11-61.2.1','1.21.11-61.1.10','1.21.11-61.1.2','1.21.1-52.5.8','1.21.11-../../x']})
  assert.deepEqual(await loaders.releases('forge',version,signal()),['61.2.6','61.2.1','61.1.10','61.1.2'])
})
test('Fabric and Quilt releases put stable versions first and exclude malformed options',async t=>{
  t.mock.method(net,'json',async()=>['0.19.2','0.20.1','0.20.1','0.20.9-beta','0.18.8','../foo'].map(version=>({loader:{version,stable:version!=='0.18.8'}})))
  assert.deepEqual(await loaders.releases('fabric',version,signal()),['0.20.1','0.19.2','0.18.8'])
  assert.deepEqual(await loaders.releases('quilt',version,signal()),['0.20.1','0.19.2'])
})
test('NeoForge filters incompatible builds and supports releases with only prereleases',async t=>{
  t.mock.method(net,'json',async()=>({versions:['21.11.50-beta','21.11.4','21.11.48','21.1.3','26.4.1.7-beta']}))
  assert.deepEqual(await loaders.releases('neoforge',version,signal()),['21.11.48','21.11.4','21.11.50-beta'])
  assert.equal(await loaders.latest('neoforge','26.4.1',signal()),'26.4.1.7-beta')
  await assert.rejects(loaders.releases('neoforge','1.20.1',signal()))
})
test('Vanilla makes no loader requests, release lists are cached by loader and game',async t=>{
  const {s}=fixture(t)
  let requests=0
  t.mock.method(net,'json',async()=>{requests++;return [{loader:{version:'0.30.2'}}]})
  assert.deepEqual(await s.loaderReleases({version,loader:'vanilla'}),[])
  for(const v of [version,version,'1.21.1'])assert.deepEqual(await s.loaderReleases({version:v,loader:'quilt'}),['0.30.2'])
  assert.equal(requests,2)
  await assert.rejects(s.loaderReleases({version:'../a',loader:'forge'}))
  await assert.rejects(s.loaderReleases({version,loader:['forge']}))
})
test('unlisted and malformed builds cannot reach installation',async t=>{
  const {s}=fixture(t)
  for(const input of [{...fabric,loaderVersion:'9.9.9'},{...forge,loaderVersion:'../bad'},{...forge,loader:'other'},{...forge,version:'1.21.1'},{...forge,instance:'missing'}])
    await assert.rejects(s.run('install',input))
  assert.equal(s.config.instances.length,0)
  assert.equal(s.busy,null)
  assert.equal(loaders.prepare.mock.callCount(),0)
})
test('install creates independent ready profiles and persists selection without starting a client',async t=>{
  const {root,s,events}=fixture(t)
  for(const choice of [fabric,forge,{...fabric,loaderVersion:'0.19.2'}]){
    await s.run('install',choice)
    assert.equal(s.config.instances[0].loaderVersion,choice.loaderVersion)
    assert.equal(s.config.instances[0].loader,choice.loader)
    assert.equal(s.config.activeInstance,s.config.instances[0].id)
    assert.equal(events.at(-1).outcome,'done')
    assert.equal(events.at(-1).verified,false)
    assert.equal(events.at(-1).loader,choice.loader)
    assert.equal(s.game,null)
  }
  const restored=new Session(root,[],()=>{})
  assert.equal(restored.state.installedProfiles.length,3)
  assert.equal(restored.config.activeInstance,s.config.activeInstance)
  assert.equal(new Set(restored.state.installedProfiles).size,3)
  for(const id of restored.state.installedProfiles)assert(fs.statSync(path.join(root,'instances',id,'mods')).isDirectory())
})
test('verification preserves user data and never merges a pre-existing Modrinth profile',async t=>{
  const {s,root,events}=fixture(t)
  const old={id:'0123456789abcdef',...fabric,title:'Fabric • '+version,items:[],pack:{title:'Pack'}}
  s.storeInstance(old)
  await s.run('install',fabric)
  const id=s.config.activeInstance
  assert.notEqual(id,old.id)
  const file=path.join(root,'instances',id,'mods','user-mod.jar')
  fs.writeFileSync(file,'USER')
  await s.run('install',fabric)
  assert.equal(events.at(-1).verified,true)
  assert.equal(s.config.activeInstance,id)
  assert.equal(s.config.instances.length,2)
  assert.equal(fs.readFileSync(file,'utf8'),'USER')
  assert.deepEqual(s.config.instances.at(-1),old)
  await s.run('install',{version,loader:'vanilla'})
  assert.equal(s.config.activeInstance,null)
  assert.equal(s.state.installedProfiles.length,1)
  assert(s.state.versions.find(v=>v.id===version).installed)
})
test('failed loader installation keeps the active profile and reports only the completed base',async t=>{
  const {s,events}=fixture(t)
  await s.run('install',fabric)
  const selected=s.config.activeInstance
  loaders.prepare.mock.mockImplementation(async()=>{throw Error('loader failed')})
  await assert.rejects(s.run('install',forge),/loader failed/)
  assert.equal(s.config.activeInstance,selected)
  assert.equal(s.config.instances.length,1)
  assert.equal(events.at(-1).outcome,'failed')
  assert(!s.busy)
})
test('a cancelled install never creates a ready modded profile',async t=>{
  const {s,events}=fixture(t)
  loaders.prepare.mock.mockImplementation(async()=>{s.operation.abort();throw Error('cancel')})
  await s.run('install',forge)
  assert.equal(events.at(-1).outcome,'cancelled')
  assert.equal(s.config.activeInstance,null)
  assert.deepEqual(s.state.installedProfiles,[])
  assert.equal(s.config.instances.length,0)
})
test('existing profiles with missing files need setup and can be repaired in place',async t=>{
  const {s,root}=fixture(t)
  await s.run('install',forge)
  const current=s.config.instances[0],id=current.id
  fs.unlinkSync(path.join(loaders.loaderPaths(root,current).libraries,'test.jar'))
  assert.deepEqual(new Session(root,[],()=>{}).state.installedProfiles,[])
  await assert.rejects(s.run('install',{version:'1.21.1',instance:id}))
  await s.run('install',{version,instance:id})
  assert.deepEqual(s.state.installedProfiles,[id])
})
