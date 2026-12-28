// Reads one hairstyle of a MetaHuman off the main thread, see grooms.js.
// In: {slot, choice, defaults, noDefaults, target, scale, decompress, file}, file
// being the package, for an item which is in it. Out: {slot, bytes, settings, rows}, with
// used, the entries of the package which were read, {slot, rows} or {error}. A
// name which starts with '/' is read from the package, from the folder of the
// choice. Any other is asked from the page as {id, load: name} and comes back as
// {id, data}, as {id} when the folder has no such file or as {id, error}. With
// decompress, compressed buffers go to the page and come back as with worker.js,
// and a buffer which comes with rawHash is verified here.
import {blake3} from './blake3.js'
import {readGroomSlot} from './grooms.js'
import {openPackage} from './package.js'

const maxText=300
const mismatch='The unpacked data does not match its checksum.'
const noDecompressor='No decompressor is available.'
const short=v=>String(v).slice(0,maxText)

// The files of the package by engine name, opened on the first one asked for.
// Names are found without regard to case, as in read.js.
function packageFiles(file,folder){
  let opened
  const open=async()=>{
    const archive=openPackage(new Uint8Array(await file.arrayBuffer()))
    return {archive,names:new Map(Array.from(archive.files.keys(),name=>[name.toLowerCase(),name]))}
  }
  return async name=>{
    const at=name.toLowerCase()
    if(!file||!folder||!at.startsWith(folder))return {}
    const {archive,names}=await (opened??=open())
    const entry=names.get(at.slice(folder.length))
    return entry?{entry,data:archive.read(entry)}:{}
  }
}

// Returns the handler of the messages from the page.
export function createGroomReader(post,{read=readGroomSlot,hash=blake3}={}){
  const waiting=new Map()
  let next=0

  const ask=(body,transfer,rawHash)=>new Promise((resolve,reject)=>{
    const id=++next
    waiting.set(id,{resolve,reject,rawHash})
    post({id,...body},transfer)
  })
  const request=({method,compressor,blocks,rawSize,rawHash})=>{
    const data=new Uint8Array(blocks.reduce((n,b)=>n+b.data.length,0))
    let p=0
    const sizes=blocks.map(b=>{
      data.set(b.data,p);p+=b.data.length
      return [b.data.length,b.rawSize]
    })
    return ask({method,compressor,rawSize,rawHash,data,sizes},[data.buffer],rawHash)
  }

  return async message=>{
    if(message.id!==undefined){
      const pending=waiting.get(message.id)
      waiting.delete(message.id)
      if(!pending)return
      const {resolve,reject,rawHash}=pending,{data,error}=message
      if(error!==undefined)return reject(Error(error))
      if(!rawHash)return resolve({data,hashChecked:message.hashChecked})
      const digest=hash(data)
      if(rawHash.every((x,i)=>x===digest[i]))resolve({data,hashChecked:true})
      else reject(Error(mismatch))
      return
    }
    try{
      const decompress=message.decompress?request:()=>{throw Error(noDecompressor)}
      const {slot,choice,defaults,noDefaults,target,scale,file}=message
      const packaged=packageFiles(file,choice?.folder),entries=new Map()
      const load=async name=>{
        if(!name.startsWith('/'))return (await ask({load:name})).data
        const {entry,data}=await packaged(name)
        if(entry)entries.set(name,entry)
        return data
      }
      const out=await read({slot,choice,defaults,noDefaults,target,scale,load,decompress,hash})
      if(out.used)out.used=out.used.map(name=>entries.get(name))
      post(out,out.bytes?[out.bytes.buffer]:[])
    }catch(e){post({error:short(e?.message??e)})}
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  const handle=createGroomReader((message,transfer)=>self.postMessage(message,transfer))
  self.onmessage=({data})=>handle(data)
}
