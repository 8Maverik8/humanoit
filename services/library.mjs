import {randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,mkdir,open,readdir,rename,stat,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {problem} from '../src/platform/project-file.js'
import {libraryFolder,removedFolder,recordLimit,validKind,validId,validName,recordName,recordId,
  parseRecord,changeable,renamed,samePreset,invalidEntry,unavailable,unsafeFolder,diskFull,tooLarge,takenEntry,
  removedEntry,missingEntry} from '../src/platform/library-file.js'

// What a disk which was disconnected answers.
const pulled=['ENOENT','ENOTDIR','EIO','ENXIO','ENODEV','ESTALE']
const absent=e=>{if(e.code!=='ENOENT')throw e}

// Windows cannot replace or delete a file while a scanner or a backup has it open.
async function patiently(run){
  for(let tries=0;;tries++){
    try{return await run()}
    catch(e){
      if(process.platform!=='win32'||tries===20||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e
      await wait(50)
    }
  }
}

// The Projects folder is created as the project list does.
async function projectsFolder(root){
  await mkdir(root,{recursive:true,mode:0o700}).catch(()=>{})
  const found=await lstat(root).catch(()=>{})
  // A link to a disk which is not connected leads nowhere.
  if(!found||found.isSymbolicLink()&&!await stat(root).catch(()=>{}))throw unavailable()
  if(!found.isDirectory())throw unsafeFolder()
}

// Look again, so that a disk which was pulled meanwhile is not an empty library.
async function standing(...paths){
  for(const path of paths){
    const found=await lstat(path).catch(()=>{throw unavailable()})
    if(!found.isDirectory())throw unsafeFolder()
  }
}

// One level at a time and no links. A recursive mkdir would create a pulled
// disk again on its parent.
async function folder(root,parts,create){
  let path=root
  for(const part of parts){
    path=join(path,part)
    if(create)await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
    const found=await lstat(path).catch(e=>{if(create)throw e;absent(e)})
    if(!found)return
    if(!found.isDirectory())throw unsafeFolder()
  }
  return path
}

// Nothing when there is no such file.
async function read(path){
  let handle
  try{handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)}
  catch(e){
    if(e.code==='ELOOP')throw unsafeFolder()
    return absent(e)
  }
  try{
    const found=await handle.stat()
    if(!found.isFile())throw unsafeFolder()
    if(found.size>recordLimit)throw tooLarge()
    return await handle.readFile()
  }finally{await handle.close()}
}

// A copy in removed/ which has content means deleted.
async function deleted(dir,name){
  const found=await lstat(join(dir,removedFolder,name)).catch(absent)
  if(found&&!found.isFile())throw unsafeFolder()
  return !!found?.size
}

// Only a complete, flushed file gets the name. No hard links, for exFAT.
async function publish(dir,name,bytes){
  const tmp=join(dir,'.'+randomUUID()+'.tmp')
  try{
    await writeFile(tmp,bytes,{flag:'wx',mode:0o600,flush:true})
    await patiently(()=>rename(tmp,join(dir,name)))
  }finally{await unlink(tmp).catch(()=>{})}
}

async function body(req){
  const chunks=[]
  let size=0
  // Read to the end, so that the refusal reaches the editor.
  for await(const chunk of req){
    size+=chunk.length
    if(size<=recordLimit)chunks.push(chunk)
  }
  if(size>recordLimit)throw tooLarge()
  return Buffer.concat(chunks)
}

export function libraryRoute(root){
  // One operation per preset at a time in this process.
  const queues=new Map()
  function serial(key,run){
    const next=(queues.get(key)??Promise.resolve()).then(run)
    const tail=next.catch(()=>{}).then(()=>{if(queues.get(key)===tail)queues.delete(key)})
    queues.set(key,tail)
    return next
  }

  async function list(kind){
    const dir=await folder(root,[libraryFolder,kind])
    if(!dir){
      await standing(root)
      return []
    }
    const records=[]
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const id=recordId(entry.name)
      if(!id||!entry.isFile())continue
      try{
        const bytes=await read(join(dir,entry.name))
        if(!bytes){
          await standing(root,dir)
          continue
        }
        const {record}=parseRecord(bytes,kind,id)
        if(record)records.push(record)
      }catch(e){
        // One file which is locked or not readable must not hide the rest.
        if(!e.status&&!['EACCES','EPERM','EBUSY'].includes(e.code))throw e
      }
    }
    // The copies are read after the records, so that a delete meanwhile counts.
    const found=[]
    if(await folder(root,[libraryFolder,kind,removedFolder])){
      for(const record of records){
        // A folder or a link under this name is no copy, and hides no other record.
        const gone=await deleted(dir,recordName(record.id)).catch(e=>{if(e.status!==403)throw e})
        if(!gone)found.push(record)
      }
    }else found.push(...records)
    await standing(root,dir)
    return found
  }

  async function create(kind,id,bytes){
    const {record}=parseRecord(bytes,kind,id)
    if(!record)throw invalidEntry()
    const dir=await folder(root,[libraryFolder,kind],true),name=recordName(id),dest=join(dir,name)
    await folder(root,[libraryFolder,kind,removedFolder])
    if(await deleted(dir,name))throw removedEntry()
    const old=await read(dest)
    if(old){
      if(!samePreset(old,record))throw takenEntry()
      return
    }
    await publish(dir,name,bytes)
    // A delete may have won while the record was being published.
    if(await deleted(dir,name)){
      await unlink(dest).catch(absent)
      throw removedEntry()
    }
  }

  // The name is the only field which changes, so the last rename wins.
  async function change(kind,id,label){
    const dir=await folder(root,[libraryFolder,kind])
    if(!dir){
      await standing(root)
      throw missingEntry(kind)
    }
    const name=recordName(id),dest=join(dir,name)
    await folder(root,[libraryFolder,kind,removedFolder])
    if(await deleted(dir,name))throw removedEntry()
    const old=await read(dest)
    if(!old){
      await standing(root,dir)
      throw missingEntry(kind)
    }
    await publish(dir,name,renamed(old,kind,id,label))
    if(await deleted(dir,name)){
      await unlink(dest).catch(absent)
      throw removedEntry()
    }
  }

  // The complete copy comes first, so that a delete is never lost half way.
  async function remove(kind,id){
    const dir=await folder(root,[libraryFolder,kind])
    if(!dir){
      await standing(root)
      throw missingEntry(kind)
    }
    const name=recordName(id),dest=join(dir,name)
    const copied=!!await folder(root,[libraryFolder,kind,removedFolder])&&await deleted(dir,name)
    const old=await read(dest)
    if(!old){
      await standing(root,dir)
      if(copied)return
      throw missingEntry(kind)
    }
    // A copy which is not this preset is written again. A newer one stays.
    const copy=copied&&await read(join(dir,removedFolder,name)).catch(e=>{if(e.status!==413)throw e})
    const {record,newer}=copy?parseRecord(copy,kind,id):{}
    if(!record&&!newer||parseRecord(old,kind,id).newer){
      changeable(old,kind,id)
      await publish(await folder(root,[libraryFolder,kind,removedFolder],true),name,old)
    }
    // The copy decides. A record which stays is not listed.
    await patiently(()=>unlink(dest)).catch(()=>{})
  }

  async function handle(req,query){
    await projectsFolder(root)
    const kind=query.get('kind'),id=query.get('id')
    if(!validKind(kind))throw invalidEntry()
    if(req.method==='GET')return {records:await list(kind)}
    if(req.method!=='POST')throw problem(405,'Unsupported library request.')
    if(req.headers['content-type']!=='application/octet-stream'||!validId(id))throw invalidEntry()
    const bytes=await body(req)
    let run=()=>create(kind,id,bytes)
    if(query.get('rename')==='1'){
      let label
      try{label=JSON.parse(bytes.toString()).name}catch{}
      if(!validName(label))throw invalidEntry()
      run=()=>change(kind,id,label)
    }else if(query.get('remove')==='1')run=()=>remove(kind,id)
    await serial(kind+'/'+id,run)
    return {saved:true}
  }

  return async(req,query)=>{
    try{return await handle(req,query)}
    catch(e){
      if(e.status)throw e
      // Never a 404 or an empty library for a folder which is gone.
      if(pulled.includes(e.code))throw unavailable()
      if(e.code==='ENOSPC')throw diskFull()
      if(e.code==='ELOOP')throw unsafeFolder()
      throw problem(500,'Could not access the Humanoit Projects folder.')
    }
  }
}
