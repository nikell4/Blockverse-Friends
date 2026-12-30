'use strict'
// A guest listens only on loopback. A host can reach only its own running world.
// Frames are ordered inside one RTCDataChannel per friend. Credit bounds TCP reads.
const net=require('node:net')
const {randomUUID}=require('node:crypto')
const {nick}=require('./play.cjs')
const OPEN=1,DATA=2,ACK=3,CLOSE=4,CHUNK=16384,CREDIT=512*1024
const bad=()=>Error('Некорректные данные подключения')
function frame(type,num,body){
  const out=Buffer.alloc(3+(body?.length||0))
  out[0]=type;out.writeUInt16BE(num,1)
  if(body)out.set(body,3)
  return out
}
function readInt(data,c){
  let n=0
  for(let b=0;b<5;b++){
    if(c.i===data.length)return null
    const v=data[c.i++]
    n+=(v&127)*2**(b*7)
    if(v<128)return n
  }
  throw bad()
}
// Minecraft Java handshake followed by Login Start. Check the invited player's
// exact name before forwarding any login bytes to an offline server.
function intro(data){
  const c={i:0}
  const length=readInt(data,c)
  if(length===null)return false
  if(length<6||length>2048)throw bad()
  const end=c.i+length
  if(data.length<end)return false
  const hello=data.subarray(0,end)
  if(readInt(hello,c)!==0||!readInt(hello,c))throw bad()
  const host=readInt(hello,c)
  if(!host||host>1024||c.i+host+3>end)throw bad()
  c.i+=host+2
  const intent=readInt(hello,c)
  if(c.i!==end||![1,2].includes(intent))throw bad()
  if(intent===1)return {status:true}
  const len=readInt(data,c)
  if(len===null)return false
  if(len<3||len>2048)throw bad()
  if(data.length<c.i+len)return false
  const login=data.subarray(0,c.i+len)
  if(readInt(login,c)!==0)throw bad()
  const size=readInt(login,c)
  if(!size||size>16||c.i+size>login.length)throw bad()
  return {name:nick(login.subarray(c.i,c.i+size).toString('latin1')),nameOffset:c.i}
}
function admission(data,name){
  const entry=intro(data)
  if(!entry)return false
  if(!entry.status&&entry.name!==name)throw Error('Ник Minecraft не совпадает с приглашением')
  return true
}
class Links{
  constructor(session,emit){
    this.s=session
    this.emit=emit
    this.all=new Map()
  }
  open({role,world,name,version,loaderVersion}){
    const id=randomUUID()
    const link={id,role,name:nick(name),streams:new Map(),next:0}
    if(role==='host'){
      const host=this.s.host,w=this.s.config.worlds.find(w=>w.id===world)
      if(!w||host?.id!==world||host.status!=='ready')throw Error('Сначала запустите этот сервер')
      if(!w.friends.includes(name)||name.toLowerCase()===this.s.config.player.toLowerCase())throw Error('Добавьте ник друга в настройках мира')
      if([...this.all.values()].some(x=>x.role==='host'&&x.name===name))throw Error('Для этого друга уже создано приглашение')
      link.host=host
      link.target={host:w.bind,port:w.port}
    }else if(role==='guest'){
      if([...this.all.values()].some(x=>x.role==='guest'))throw Error('Сначала закройте текущее подключение')
      this.s.installer.entry(version)
      if(loaderVersion&&!/^[0-9][\w.+-]{0,70}$/.test(loaderVersion))throw bad()
      Object.assign(link,{version,loaderVersion})
    }else throw bad()
    this.all.set(id,link)
    link.timer=setTimeout(()=>this.drop(id,'Время приглашения истекло'),600000)
    link.timer.unref()
    return id
  }
  valid(id){
    const l=this.all.get(id)
    if(!l||l.host&&(l.host!==this.s.host||l.host.status!=='ready'))throw Error('Подключение уже закрыто')
    return l
  }
  async activate(id){
    const l=this.valid(id)
    if(l.ready)return l.opening||l.address
    clearTimeout(l.timer)
    l.ready=true
    if(l.role==='host')return
    const srv=l.server=net.createServer(socket=>{
      if(!this.all.has(id)||l.streams.size>=4){socket.destroy();return}
      const n=++l.next
      if(n>65535){socket.destroy();this.drop(id);return}
      const stream=this.create(l,n)
      this.attach(l,stream,socket)
      this.send(l,OPEN,n)
    })
    try{
      l.opening=new Promise((ok,fail)=>{
        srv.once('error',fail)
        srv.listen({host:'127.0.0.1',port:0,exclusive:true},()=>{
          srv.removeListener('error',fail)
          if(!srv.listening||!this.all.has(id))return fail(bad())
          ok('127.0.0.1:'+srv.address().port)
        })
      })
      l.address=await l.opening
      srv.on('error',()=>this.drop(id,'Ошибка локального подключения'))
      if(!this.all.has(id)){srv.close();throw bad()}
      return l.address
    }catch(e){this.drop(id);throw e}
  }
  visit(id){
    const l=this.valid(id)
    if(l.role!=='guest'||!l.address)throw Error('Дождитесь подключения')
    if(l.name!==this.s.config.player)throw Error('Для входа нужен ник '+l.name+'. Измените его в разделе «Профиль и скины».')
    return this.s.run('join',{}, {version:l.version,address:l.address,name:'По приглашению',loaderVersion:l.loaderVersion,
      connected:()=>this.all.get(id)===l})
  }
  send(l,type,num,data){
    if(this.all.has(l.id))this.emit('wire',{id:l.id,bytes:frame(type,num,data)})
  }
  create(l,num){
    const stream={num,pending:Buffer.alloc(0),flight:0,queued:0}
    l.streams.set(num,stream)
    stream.timer=setTimeout(()=>this.close(l,stream),12000)
    stream.timer.unref()
    return stream
  }
  attach(l,stream,socket){
    const {num}=stream
    stream.socket=socket
    clearTimeout(stream.timer)
    socket.setNoDelay(true)
    socket.on('error',()=>this.close(l,stream))
    socket.on('close',()=>this.close(l,stream))
    socket.on('data',buf=>{
      if(!l.streams.has(num))return
      for(let pos=0;pos<buf.length;pos+=CHUNK)this.send(l,DATA,num,buf.subarray(pos,pos+CHUNK))
      stream.flight+=buf.length
      if(stream.flight>=CREDIT)socket.pause()
    })
  }
  close(l,stream,remote=false){
    if(!l.streams.delete(stream.num))return
    clearTimeout(stream.timer)
    if(!remote)this.send(l,CLOSE,stream.num)
    if(stream.socket){
      if(remote&&this.all.has(l.id)){
        stream.socket.end()
        stream.socket.setTimeout(2500,()=>stream.socket.destroy())
      }else stream.socket.destroy()
    }
  }
  receive({id,bytes}){
    const l=this.valid(id)
    if(!l.ready||!(bytes instanceof Uint8Array)||bytes.length<3||bytes.length>CHUNK+3)throw bad()
    const raw=Buffer.from(bytes),type=raw[0],num=raw.readUInt16BE(1)
    const stream=l.streams.get(num)
    if(type===OPEN){
      if(l.role!=='host'||num<=l.next||raw.length!==3||l.streams.size>=4)throw bad()
      l.next=num;this.create(l,num);return
    }
    if(!stream)return
    if(type===CLOSE)return this.close(l,stream,true)
    if(type===ACK){
      if(raw.length!==7)throw bad()
      const ack=raw.readUInt32BE(3)
      if(!ack||ack>stream.flight)throw bad()
      stream.flight-=ack
      if(stream.flight<CREDIT/2)stream.socket?.resume()
      return
    }
    if(type!==DATA||raw.length===3)throw bad()
    let data=raw.subarray(3)
    if(!stream.socket){
      data=Buffer.concat([stream.pending,data])
      try{
        if(!admission(data,l.name)){stream.pending=data;return}
      }catch(e){
        this.send(l,CLOSE,num,Buffer.from([1]))
        this.close(l,stream,true)
        return
      }
      stream.pending=null
      this.attach(l,stream,net.createConnection(l.target))
    }
    stream.queued+=data.length
    if(stream.queued>CREDIT*2)return this.close(l,stream)
    stream.socket.write(data,err=>{
      stream.queued-=data.length
      if(!err&&l.streams.has(num)){
        const b=Buffer.alloc(4);b.writeUInt32BE(data.length)
        this.send(l,ACK,num,b)
      }
    })
  }
  prune(){
    for(const l of this.all.values())if(l.host&&(l.host!==this.s.host||l.host.status!=='ready'))this.drop(l.id,'Сервер остановлен')
  }
  drop(id,reason=''){
    const l=this.all.get(id)
    if(!l)return
    this.all.delete(id);clearTimeout(l.timer)
    l.server?.close()
    for(const s of l.streams.values())this.close(l,s,true)
    if(reason)this.emit('wireEnd',{id,reason})
  }
  reset(){for(const id of this.all.keys())this.drop(id)}
}
module.exports={Links,admission,frame,intro}
