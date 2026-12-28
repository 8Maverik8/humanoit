import {createHash,randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {link,lstat,mkdir,open,readdir,realpath,rename,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {libraryFolder,removedFolder,assetsFolder,recordLimit,assetLimit,validKind,validId,validAssetId,recordId,
  marksId,removedEntry,missingRecord,missingAsset,diskFull,encodeRecord,parseRecord,sameRecord,patchedBytes,decodePatch,
  listed}
  from '../src/platform/library-file.js'
import {problem} from '../src/platform/project-file.js'

const lockWait=5000,lockStale=30000,lockRetry=25

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const absent=e=>{if(e.code!=='ENOENT')throw e}
const unsafe=()=>problem(403,'Use a local Library folder.')

// The Projects folder itself may be a link, as the list of projects follows it.
// Below it check every level and never follow a link. Reading creates nothing.
async function folder(root,parts,create){
  let path=root
  const found=await lstat(root).catch(absent)
  if(!found){
    if(!create)return
    await mkdir(root,{recursive:true,mode:0o700})
  }else if(found.isSymbolicLink())path=await realpath(root).catch(()=>{throw unsafe()})
  if(!(await lstat(path)).isDirectory())throw unsafe()
  for(const part of parts){
    path=join(path,part)
    let stat=await lstat(path).catch(absent)
    if(!stat){
      if(!create)return
      await mkdir(path,{recursive:true,mode:0o700})
      stat=await lstat(path)
    }
    if(!stat.isDirectory())throw unsafe()
  }
  return path
}

async function read(path,max){
  let handle
  try{handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)}
  catch(e){
    if(e.code==='ELOOP')throw unsafe()
    return absent(e)
  }
  try{
    const stat=await handle.stat()
    if(!stat.isFile())throw unsafe()
    if(stat.size>max)throw problem(413,'This library file is too large.')
    return await handle.readFile()
  }finally{await handle.close()}
}

// Publish only a complete, flushed file. The temporary one never stays.
async function staged(dir,bytes,publish){
  const tmp=join(dir,'.'+randomUUID()+'.tmp')
  try{
    await writeFile(tmp,bytes,{flag:'wx',mode:0o600,flush:true})
    await publish(tmp)
  }finally{await unlink(tmp).catch(()=>{})}
}

// Windows cannot replace or delete a file while a scanner or a backup has it open.
const busy=e=>process.platform==='win32'&&['EPERM','EACCES','EBUSY'].includes(e.code)
async function patiently(run){
  for(let tries=0;;tries++){
    try{return await run()}
    catch(e){
      if(!busy(e)||tries===20)throw e
      await wait(50)
    }
  }
}
const replace=(tmp,dest)=>patiently(()=>rename(tmp,dest))

// Nothing when another process holds it.
async function claim(path){
  try{return await open(path,'wx',0o600)}
  catch(e){if(e.code!=='EEXIST'&&!busy(e))throw e}
}
const discard=path=>patiently(()=>unlink(path)).catch(absent)
async function stale(path){
  const stat=await lstat(path).catch(e=>{if(!busy(e))absent(e)})
  return !!stat&&Date.now()-stat.mtimeMs>lockStale
}
// A waiter which found the lock stale replaces it. The open file keeps its
// number from being used again meanwhile.
async function holds(lease,path){
  const [mine,found]=await Promise.all([lease.stat({bigint:true}),lstat(path,{bigint:true}).catch(absent)])
  return !!found&&found.ino===mine.ino&&(process.platform==='win32'||found.dev===mine.dev)
}
async function release(lease,path){
  const ours=await holds(lease,path).catch(()=>false)
  await lease.close()
  // A lock which cannot be deleted now becomes stale.
  if(ours)await discard(path).catch(()=>{})
}

// A crash leaves its lock behind. One waiter at a time removes it, after
// looking again, so that the lock which replaced it is not removed.
async function clearStale(lock){
  if(!await stale(lock))return
  const guard=lock+'.break'
  const lease=await claim(guard)
  if(!lease){
    if(await stale(guard))await discard(guard)
    return
  }
  try{if(await stale(lock))await discard(lock)}
  finally{await release(lease,guard)}
}

const taken=()=>problem(503,'The library is busy. Try again.')

// The local server and Companion share the folder, so only a file can keep
// their changes of one record apart. run checks with keep, before it writes,
// that the lock is still its own.
async function locked(dir,id,run){
  const lock=join(dir,'.'+id+'.lock'),end=Date.now()+lockWait
  let lease
  while(!(lease=await claim(lock))){
    if(Date.now()>end)throw taken()
    await clearStale(lock)
    await wait(lockRetry)
  }
  const keep=async()=>{if(!await holds(lease,lock))throw taken()}
  try{return await run(keep)}
  finally{await release(lease,lock)}
}

const marked=async(root,kind,id)=>!!await lstat(join(root,libraryFolder,kind,removedFolder,id+'.json')).catch(absent)

async function list(root,kind){
  const dir=await folder(root,[libraryFolder,kind])
  if(!dir)return {records:[],removed:[]}
  const records=[]
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const id=recordId(entry.name)
    if(!id||!entry.isFile())continue
    try{
      const {record}=parseRecord(await read(join(dir,entry.name),recordLimit),kind,id)
      if(record)records.push(listed(record))
    }catch(e){
      // One unreadable file must not hide the rest.
      if(!e.status&&!['EACCES','EPERM','EBUSY'].includes(e.code))throw e
    }
  }
  // Read after the records, so that a delete in another tab is not missed.
  const gone=await folder(root,[libraryFolder,kind,removedFolder])
  const removed=gone?(await readdir(gone)).map(recordId).filter(Boolean):[]
  return {records:records.filter(record=>!removed.includes(record.id)),removed}
}

// One record whole.
async function single(root,kind,id){
  const dir=await folder(root,[libraryFolder,kind])
  await folder(root,[libraryFolder,kind,removedFolder])
  if(await marked(root,kind,id))throw removedEntry(kind)
  const bytes=dir&&await read(join(dir,id+'.json'),recordLimit)
  const record=bytes&&parseRecord(bytes,kind,id).record
  if(!record)throw missingRecord(kind)
  return {record}
}

async function create(root,kind,id,bytes){
  const {record}=parseRecord(bytes,kind,id)
  if(!record)throw problem(400,'Choose a valid library record.')
  const dir=await folder(root,[libraryFolder,kind],true)
  await folder(root,[libraryFolder,kind,removedFolder])
  if(await marked(root,kind,id))throw removedEntry(kind)
  if(record.item){
    const data=await folder(root,[libraryFolder,assetsFolder])
    const asset=data&&await read(join(data,record.item.id),assetLimit)
    if(!asset||digest(asset)!==record.item.id)throw missingAsset()
  }
  const dest=join(dir,id+'.json')
  await staged(dir,bytes,async tmp=>{
    try{await link(tmp,dest)}
    catch(e){
      if(e.code!=='EEXIST')throw e
      if(!sameRecord(await read(dest,recordLimit),record))await replace(tmp,dest)
    }
  })
  // A delete may have won while the record was being published.
  if(await marked(root,kind,id)){
    await unlink(dest).catch(absent)
    throw removedEntry(kind)
  }
}

async function update(root,kind,id,patch){
  const dir=await folder(root,[libraryFolder,kind],true)
  await folder(root,[libraryFolder,kind,removedFolder])
  const dest=join(dir,id+'.json')
  const refuseRemoved=async()=>{if(await marked(root,kind,id))throw removedEntry(kind)}
  await locked(dir,id,async keep=>{
    await refuseRemoved()
    const old=await read(dest,recordLimit)
    // A removal takes no lock and may have just moved the record away.
    if(!old)await refuseRemoved()
    await staged(dir,patchedBytes(old,kind,id,patch),async tmp=>{
      await keep()
      await replace(tmp,dest)
    })
    if(await marked(root,kind,id)){
      await unlink(dest).catch(absent)
      throw removedEntry(kind)
    }
  })
}

// The marker comes first, so that no other tab can bring the entry back.
async function remove(root,kind,id){
  const dir=await folder(root,[libraryFolder,kind],true)
  const gone=await folder(root,[libraryFolder,kind,removedFolder],true)
  const source=join(dir,id+'.json')
  const copy=await read(source,recordLimit)
  await staged(gone,copy??encodeRecord({format:1,kind,id}),async tmp=>{
    try{await link(tmp,join(gone,id+'.json'))}
    catch(e){if(e.code!=='EEXIST')throw e}
  })
  await unlink(source).catch(absent)
}

async function readAsset(root,id){
  const dir=await folder(root,[libraryFolder,assetsFolder])
  const bytes=dir&&await read(join(dir,id),assetLimit)
  if(!bytes)throw problem(404,'The hairstyle data was not found.')
  if(digest(bytes)!==id)throw problem(409,'The hairstyle data on disk is damaged.')
  return bytes
}

async function saveAsset(root,id,bytes){
  if(digest(bytes)!==id)throw problem(400,'The hairstyle data does not match its name.')
  const dir=await folder(root,[libraryFolder,assetsFolder],true)
  const dest=join(dir,id),old=await read(dest,assetLimit)
  if(old&&digest(old)===id)return
  await staged(dir,bytes,tmp=>replace(tmp,dest))
}

// One library request, already checked for its origin. body is null for GET.
export async function library(root,query,body){
  try{
    const asset=query.get('asset')
    if(asset!==null){
      if(!validAssetId(asset))throw problem(400,'Choose a valid library file.')
      if(!body)return await readAsset(root,asset)
      await saveAsset(root,asset,body)
    }else{
      const kind=query.get('kind'),id=query.get('id')
      const patch=query.get('patch')==='1'
      // Marks are only ever changed, never created or removed. Only a preset is
      // read by itself.
      const one=!body&&kind==='presets'&&validId(id)
      if(!validKind(kind)||(body?!validId(id):id!==null&&!one)||body&&kind==='marks'&&(!patch||id!==marksId))
        throw problem(400,'Choose a valid library entry.')
      if(!body)return await (one?single(root,kind,id):list(root,kind))
      if(patch)await update(root,kind,id,decodePatch(body))
      else if(query.get('remove')==='1')await remove(root,kind,id)
      else await create(root,kind,id,body)
    }
    return {saved:true}
  }catch(e){
    if(e.code==='ENOSPC')throw diskFull()
    throw e
  }
}
