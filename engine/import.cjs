'use strict'
const {gunzipSync}=require('node:zlib')
const {address}=require('./servers.cjs')
const MAX=16*1024*1024
// Read only the top-level servers list. Icons, policy flags and any other NBT fields are skipped.
function importAddresses(buffer){
  if(!Buffer.isBuffer(buffer)||buffer.length>MAX)throw Error('Выберите servers.dat размером до 16 МБ')
  const rows=[]
  let invalid=0
  try {
    const b=buffer[0]===31&&buffer[1]===139?gunzipSync(buffer,{maxOutputLength:MAX}):buffer
    let at=0,budget=250000
    const fail=()=>{throw Error()}
    function take(size){
      if(size<0||at+size>b.length)fail()
      const start=at
      at+=size
      return start
    }
    const byte=()=>b[take(1)]
    const int=()=>b.readInt32BE(take(4))
    function string(){
      const len=b.readUInt16BE(take(2))
      const pos=take(len)
      return b.toString('utf8',pos,pos+len)
    }
    function skip(tag,depth){
      if(depth>32||--budget<0)fail()
      if(tag>=1&&tag<=6){take([0,1,2,4,8,4,8][tag]);return}
      if(tag===8){take(b.readUInt16BE(take(2)));return}
      if([7,11,12].includes(tag)){take(int()*(tag===7?1:tag===11?4:8));return}
      if(tag===9){
        const kind=byte(),count=int()
        if(count<0||count>budget)fail()
        for(let i=0;i<count;i++)skip(kind,depth+1)
        return
      }
      if(tag===10){
        let kind
        while((kind=byte())){string();skip(kind,depth+1)}
        return
      }
      fail()
    }
    if(byte()!==10)fail()
    string()
    let tag,found=false
    while((tag=byte())){
      const key=string()
      if(tag!==9||key!=='servers'){skip(tag,1);continue}
      if(found)fail()
      found=true
      const type=byte(),len=int()
      if((type!==10&&len!==0)||len<0||len>2000)fail()
      for(let i=0;i<len;i++){
        let field,name='',ip=''
        while((field=byte())){
          const key=string()
          if(field===8&&key==='name')name=string()
          else if(field===8&&key==='ip')ip=string()
          else skip(field,2)
        }
        try{
          const host=address(ip)
          const clean=name.replace(/§[0-9a-fklmnor]/gi,'').replace(/[\x00-\x1f]/g,' ').trim()
          rows.push({name:(clean||host).slice(0,48),address:host})
        }catch{invalid++}
      }
    }
    if(!found)fail()
  }catch{throw Error('Не удалось прочитать список серверов Minecraft Java. Выберите корректный файл servers.dat.')}
  return {rows,invalid}
}
module.exports={importAddresses}

