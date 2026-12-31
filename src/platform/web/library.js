import {libraryFolder,removedFolder,recordLimit,validKind,validId,recordName,recordId,encodeRecord,parseRecord,
  changeable,renamed,samePreset,invalidEntry,unavailable,unsafeFolder,diskFull,tooLarge,takenEntry,removedEntry,
  missingEntry} from '../library-file.js'

// The same operations over HTTP, for the local server and for Companion.
// send(query,bytes) answers a response or throws an error with its status.
export function httpLibrary(send){
  const query=(kind,id,action)=>'?kind='+encodeURIComponent(kind)+
    (id?'&id='+encodeURIComponent(id):'')+(action?'&'+action+'=1':'')
  return {
    async list(kind){return (await (await send(query(kind))).json()).records},
    async create(kind,record){await send(query(kind,record.id),encodeRecord(record))},
    async rename(kind,id,name){await send(query(kind,id,'rename'),new TextEncoder().encode(JSON.stringify({name})))},
    async remove(kind,id){await send(query(kind,id,'remove'),new Uint8Array())}
  }
}

// An error without a status is a lost answer: the preset may or may not be
// written. The same record can be sent twice.
export async function repeatLost(send,reconnect=async()=>true){
  try{return await send()}
  catch(error){
    if(error.status)throw error
    const unsure=()=>Error(error.message+' Check My presets before saving again.')
    if(!await reconnect().catch(()=>false))throw unsure()
    try{return await send()}
    catch(again){throw again.status?again:unsure()}
  }
}

// Which kinds Companion held for this browser. While it is away, a save must not
// go to the browser instead.
const marked='humanoit.companion-presets'
function marks(){
  try{return JSON.parse(localStorage.getItem(marked))||{}}catch{return {}}
}
function remember(value){
  try{
    if(Object.keys(value).length)localStorage.setItem(marked,JSON.stringify(value))
    else localStorage.removeItem(marked)
  }catch{}
}
export const companionPresets={
  folder:()=>Object.values(marks())[0],
  get:kind=>marks()[kind],
  // Without an ID the mark of this kind goes.
  set(kind,id){
    const {[kind]:_,...rest}=marks()
    remember(id?{...rest,[kind]:id}:rest)
  },
  clear(){remember({})}
}

// The library inside a chosen Projects folder. The store serializes writes.
export function browserLibrary(root){
  const lost=e=>['NotFoundError','NotReadableError'].includes(e.name)
  const absent=e=>{if(e.name!=='NotFoundError')throw e}
  const check=ok=>{if(!ok)throw invalidEntry()}
  // A handle stays when its disk is gone. Only reading it tells.
  async function standing(){
    await root.keys().next()
  }
  async function folder(parts,create){
    let dir=root
    for(const name of parts){
      try{dir=await dir.getDirectoryHandle(name,{create})}
      catch(e){
        if(e.name!=='NotFoundError'||create)throw e
        await standing()
        return
      }
    }
    return dir
  }
  const entry=(dir,name)=>dir.getFileHandle(name).catch(absent)
  async function bytesOf(handle){
    const file=await handle.getFile()
    if(file.size>recordLimit)throw tooLarge()
    return new Uint8Array(await file.arrayBuffer())
  }
  async function read(dir,name){
    const handle=dir&&await entry(dir,name)
    return handle?bytesOf(handle):undefined
  }
  async function fill(handle,bytes){
    const stream=await handle.createWritable({mode:'exclusive'})
    try{
      await stream.write(bytes)
      await stream.close()
    }catch(e){
      await stream.abort().catch(()=>{})
      throw e
    }
  }
  async function add(dir,name,bytes){
    const handle=await dir.getFileHandle(name,{create:true})
    try{await fill(handle,bytes)}
    catch(e){
      // A new file leaves an empty one behind, which must not stay.
      const empty=await handle.getFile().then(file=>!file.size,()=>false)
      if(empty)await dir.removeEntry(name).catch(()=>{})
      throw e
    }
  }
  // A copy in removed/ which has content means deleted.
  async function deleted(kind,name){
    const gone=await folder([libraryFolder,kind,removedFolder])
    const handle=gone&&await entry(gone,name)
    return !!handle&&(await handle.getFile()).size>0
  }
  async function refuseRemoved(dir,kind,name){
    if(!await deleted(kind,name))return
    await dir.removeEntry(name).catch(absent)
    throw removedEntry()
  }

  async function list(kind){
    check(validKind(kind))
    const dir=await folder([libraryFolder,kind]),records=[]
    if(!dir)return records
    for await(const handle of dir.values()){
      const id=recordId(handle.name)
      if(!id||handle.kind!=='file')continue
      try{
        const {record}=parseRecord(await bytesOf(handle),kind,id)
        if(record)records.push(record)
      }catch(e){
        if(lost(e))await standing()
        else if(!e.status&&e.name!=='TypeMismatchError')throw e
      }
    }
    const found=[]
    for(const record of records){
      // A folder under this name is no copy, and hides no other record.
      const gone=await deleted(kind,recordName(record.id)).catch(e=>{if(e.name!=='TypeMismatchError')throw e})
      if(!gone)found.push(record)
    }
    // A disk pulled during the list must not look like an empty library.
    if(!found.length&&!await folder([libraryFolder,kind]))throw unavailable()
    return found
  }
  async function create(kind,record){
    const bytes=encodeRecord(record)
    check(validKind(kind)&&validId(record.id)&&parseRecord(bytes,kind,record.id).record)
    const name=recordName(record.id)
    if(await deleted(kind,name))throw removedEntry()
    const dir=await folder([libraryFolder,kind],true)
    const old=await read(dir,name)
    if(old){
      if(!samePreset(old,record))throw takenEntry()
      return
    }
    await add(dir,name,bytes)
    await refuseRemoved(dir,kind,name)
  }
  async function rename(kind,id,label){
    check(validKind(kind)&&validId(id))
    const name=recordName(id)
    if(await deleted(kind,name))throw removedEntry()
    const dir=await folder([libraryFolder,kind])
    // Opened without create, so that a deleted preset does not come back.
    const handle=dir&&await entry(dir,name)
    if(!handle)throw missingEntry(kind)
    await fill(handle,renamed(await bytesOf(handle),kind,id,label))
    // A local server on the same folder does not share the store's lock.
    await refuseRemoved(dir,kind,name)
  }
  // The complete copy comes first, so that a delete is never lost half way.
  async function remove(kind,id){
    check(validKind(kind)&&validId(id))
    const name=recordName(id),dir=await folder([libraryFolder,kind])
    const copied=await deleted(kind,name)
    const old=await read(dir,name)
    if(!old){
      if(copied)return
      await standing()
      throw missingEntry(kind)
    }
    // A copy which is not this preset is written again. A newer one stays.
    const copy=copied&&await read(await folder([libraryFolder,kind,removedFolder]),name).catch(e=>{if(e.status!==413)throw e})
    const {record,newer}=copy?parseRecord(copy,kind,id):{}
    if(!record&&!newer||parseRecord(old,kind,id).newer){
      // A refused delete creates no folder.
      changeable(old,kind,id)
      await add(await folder([libraryFolder,kind,removedFolder],true),name,old)
    }
    // The copy decides. A record which stays is not listed.
    await dir.removeEntry(name).catch(()=>{})
  }

  const guard=run=>async(...args)=>{
    try{return await run(...args)}
    catch(e){
      if(e.status)throw e
      if(lost(e))throw unavailable()
      if(e.name==='QuotaExceededError')throw diskFull()
      if(e.name==='TypeMismatchError')throw unsafeFolder()
      throw e
    }
  }
  return {list:guard(list),create:guard(create),rename:guard(rename),remove:guard(remove)}
}
