import {problem} from '../project-file.js'
import {libraryFolder,removedFolder,assetsFolder,recordLimit,assetLimit,validKind,validId,validAssetId,recordId,
  marksId,removedEntry,missingRecord,missingAsset,diskFull,encodeRecord,parseRecord,sameRecord,patchedBytes,encodePatch,
  listed}
  from '../library-file.js'
import {digest} from './projects.js'

// The same interface over HTTP, for the local server and for Companion.
export function httpLibrary(send,outdated){
  const named=(kind,id)=>'?kind='+encodeURIComponent(kind)+(id?'&id='+encodeURIComponent(id):'')
  const asset=id=>'?asset='+encodeURIComponent(id)
  // A server which started before the library existed does not know the route.
  async function known(query,bytes){
    try{return await send(query,bytes)}
    catch(e){
      // A new server says what is missing, an unknown route does not.
      if(e.status===404&&!e.missing)throw problem(404,outdated)
      throw e
    }
  }
  // A server which cannot change records, or knows no presets, reads such a
  // request as a bad one.
  async function changed(query,bytes){
    try{return await known(query,bytes)}
    catch(e){
      if(e.status===400)throw problem(400,outdated)
      throw e
    }
  }
  const write=kind=>kind==='presets'?changed:known
  return {
    async list(kind){return (await known(named(kind))).json()},
    async read(kind,id){return (await (await changed(named(kind,id))).json()).record},
    async create(kind,record){await write(kind)(named(kind,record.id),encodeRecord(record))},
    async remove(kind,id){await write(kind)(named(kind,id)+'&remove=1',new Uint8Array())},
    async update(kind,id,patch){await changed(named(kind,id)+'&patch=1',encodePatch(patch))},
    async readAsset(id){return new Uint8Array(await (await send(asset(id))).arrayBuffer())},
    async saveAsset(id,bytes){await known(asset(id),bytes)}
  }
}

// The library inside a chosen Projects folder. The store serializes writes.
export function browserLibrary(root){
  const absent=e=>{if(e.name!=='NotFoundError')throw e}
  const check=ok=>{if(!ok)throw problem(400,'Choose a valid library entry.')}
  async function folder(parts,create){
    let dir=root
    for(const name of parts){
      dir=await dir.getDirectoryHandle(name,{create}).catch(create?e=>{throw e}:absent)
      if(!dir)return
    }
    return dir
  }
  const entry=(dir,name)=>dir.getFileHandle(name).catch(absent)
  async function read(dir,name,max){
    const handle=dir&&await entry(dir,name)
    if(!handle)return
    const file=await handle.getFile()
    if(file.size>max)throw problem(413,'This library file is too large.')
    return new Uint8Array(await file.arrayBuffer())
  }
  async function write(dir,name,bytes){
    const existed=await entry(dir,name)
    try{
      const handle=await dir.getFileHandle(name,{create:true})
      const stream=await handle.createWritable({mode:'exclusive'})
      try{
        await stream.write(bytes)
        await stream.close()
      }catch(e){
        await stream.abort().catch(()=>{})
        throw e
      }
    }catch(e){
      // A new handle leaves an empty file behind, which must not stay.
      if(!existed)await dir.removeEntry(name).catch(()=>{})
      if(e.name==='QuotaExceededError')throw diskFull()
      throw e
    }
  }
  const marked=async(kind,id)=>{
    const gone=await folder([libraryFolder,kind,removedFolder])
    return !!gone&&!!await entry(gone,id+'.json')
  }
  async function removed(kind){
    const gone=await folder([libraryFolder,kind,removedFolder]),ids=[]
    if(gone)for await(const name of gone.keys()){
      const id=recordId(name)
      if(id)ids.push(id)
    }
    return ids
  }
  const matches=async(id)=>{
    const bytes=await read(await folder([libraryFolder,assetsFolder]),id,assetLimit)
    return !!bytes&&await digest(bytes)===id
  }
  return {
    async list(kind){
      check(validKind(kind))
      const dir=await folder([libraryFolder,kind]),records=[]
      if(!dir)return {records,removed:[]}
      for await(const handle of dir.values()){
        const id=recordId(handle.name)
        if(!id||handle.kind!=='file')continue
        try{
          const file=await handle.getFile()
          if(file.size>recordLimit)continue
          const {record}=parseRecord(new Uint8Array(await file.arrayBuffer()),kind,id)
          if(record)records.push(listed(record))
        }catch(e){
          if(!['NotFoundError','NotReadableError','TypeMismatchError'].includes(e.name))throw e
        }
      }
      const gone=await removed(kind)
      return {records:records.filter(record=>!gone.includes(record.id)),removed:gone}
    },
    async read(kind,id){
      check(kind==='presets'&&validId(id))
      if(await marked(kind,id))throw removedEntry(kind)
      const bytes=await read(await folder([libraryFolder,kind]),id+'.json',recordLimit)
      const record=bytes&&parseRecord(bytes,kind,id).record
      if(!record)throw missingRecord(kind)
      return record
    },
    async create(kind,record){
      const bytes=encodeRecord(record)
      check(validKind(kind)&&kind!=='marks'&&validId(record.id)&&parseRecord(bytes,kind,record.id).record)
      if(await marked(kind,record.id))throw removedEntry(kind)
      if(record.item&&!await matches(record.item.id))throw missingAsset()
      const dir=await folder([libraryFolder,kind],true),name=record.id+'.json'
      const old=await read(dir,name,recordLimit)
      if(!old||!sameRecord(old,record))await write(dir,name,bytes)
    },
    // The store's lock covers the whole read and write.
    async update(kind,id,patch){
      check(validKind(kind)&&validId(id)&&(kind!=='marks'||id===marksId))
      if(await marked(kind,id))throw removedEntry(kind)
      const dir=await folder([libraryFolder,kind],true),name=id+'.json'
      await write(dir,name,patchedBytes(await read(dir,name,recordLimit),kind,id,patch))
      // A local server on the same folder does not share that lock.
      if(await marked(kind,id)){
        await dir.removeEntry(name).catch(absent)
        throw removedEntry(kind)
      }
    },
    async remove(kind,id){
      check(validKind(kind)&&kind!=='marks'&&validId(id))
      const dir=await folder([libraryFolder,kind],true)
      const gone=await folder([libraryFolder,kind,removedFolder],true),name=id+'.json'
      const copy=await read(dir,name,recordLimit)
      // The marker comes first. A crash may have left it empty.
      if(!(await read(gone,name,recordLimit))?.length)await write(gone,name,copy??encodeRecord({format:1,kind,id}))
      if(copy)await dir.removeEntry(name).catch(absent)
    },
    async readAsset(id){
      check(validAssetId(id))
      const bytes=await read(await folder([libraryFolder,assetsFolder]),id,assetLimit)
      if(!bytes)throw problem(404,'The hairstyle data was not found.')
      if(await digest(bytes)!==id)throw problem(409,'The hairstyle data on disk is damaged.')
      return bytes
    },
    async saveAsset(id,bytes){
      check(validAssetId(id)&&bytes.byteLength<=assetLimit&&await digest(bytes)===id)
      if(await matches(id))return
      // An empty or damaged file of this name is written again.
      await write(await folder([libraryFolder,assetsFolder],true),id,bytes)
    }
  }
}
