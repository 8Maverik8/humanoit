import {tx} from '../app/project-library.js'
import {projectStore} from '../app/project-catalog.js'
import {validId,validName,folderChanged,changedEntry,sameIdentity,nextUpdate} from './library-file.js'

const reconnect='Reconnect Companion in Settings → Integrations → Companion, or choose a Projects folder'

// Share the browser's recipe store with outfits, lips and faces. Distinct
// key ranges keep projects and existing foot presets intact. Thumbnails
// come from the local renderer and never enter the stored recipe. With a
// Projects folder new presets are kept there, see docs/library.md.
export function digitLibrary(part,validate,store=()=>projectStore){
  const prefix=part+':'
  function key(id){
    if(!validId(id))throw Error('Invalid '+part+' preset ID.')
    return prefix+id
  }
  function label(input){
    if(!validName(input))throw Error('Choose a '+part+' preset name of 1 to 64 characters.')
    return input.trim()
  }
  function read(row,storageKey){
    if(!row||key(row.id)!==storageKey||!Number.isSafeInteger(row.updated)||row.updated<0)
      throw Error('Invalid saved '+part+' preset.')
    return {id:row.id,name:label(row.name),identity:validate(row.identity),updated:row.updated}
  }
  const newest=rows=>rows.sort((a,b)=>b.updated-a.updated)

  async function browserRows(){
    const rows=[]
    await tx('assets','readonly',store=>{
      const request=store.openCursor(IDBKeyRange.bound(prefix,prefix+'~'))
      request.onsuccess=()=>{
        const cursor=request.result
        if(!cursor)return
        // Leave unreadable or newer records intact without hiding valid ones.
        try{rows.push(read(cursor.value,cursor.key))}catch{}
        cursor.continue()
      }
      return request
    })
    return newest(rows)
  }

  async function folderRows(){
    const projects=store(),library=projects.library
    if(library.unavailable)throw Error((library.state==='browser'?'New presets stay in this browser. ':'')+library.unavailable.message)
    if(library.state==='locked')throw Error((projects.projectsName?'Allow access to the Projects folder':reconnect)+
      ' to see the presets saved there.')
    const folder=library.folder
    return (await library.list(part)).flatMap(record=>{
      try{return [{...read(record,key(record.id)),folder}]}catch{return []}
    })
  }

  // Presets of both places. What could be read comes with the error for the rest.
  async function list(){
    if((store()?.library?.state??'none')==='none')return browserRows()
    const [browser,disk]=await Promise.allSettled([browserRows(),folderRows()])
    const local=browser.value??[],shared=disk.value??[]
    const ids=new Map(shared.map(row=>[row.id,row.identity]))
    const entries=newest([...shared,...local.filter(row=>!ids.has(row.id)||!sameIdentity(row.identity,ids.get(row.id)))])
    const failed=disk.status==='rejected'?disk:browser
    if(failed.status==='rejected')throw Object.assign(Error(failed.reason?.message),{entries})
    return entries
  }

  // folder is the one the dialog was opened for.
  async function save(name,identity,folder){
    const row={id:crypto.randomUUID(),name:label(name),identity:validate(identity),updated:Date.now()}
    const projects=store(),library=projects?.library
    if((folder??null)!==(library?.folder??null))throw folderChanged()
    const state=library?.state??'none'
    if(state==='none'||state==='browser'){
      await tx('assets','readwrite',store=>store.add(row,key(row.id)))
      return row
    }
    if(library.unavailable)throw library.unavailable
    if(state==='locked'){
      if(!projects.projectsName)throw Error(reconnect+' before saving.')
      await projects.authorize()
    }
    // A failure is shown. It never turns into a save in this browser.
    await library.create(part,{format:1,kind:part,...row},folder)
    return {...row,folder}
  }

  function disk(){
    const library=store()?.library
    if(!library)throw folderChanged()
    return library
  }

  // Resolve and validate inside the same transaction as the write. Renaming
  // an old card must never bring back a preset deleted from another tab.
  async function change(id,name,expected){
    const storageKey=key(id)
    let row,problem
    await tx('assets','readwrite',store=>{
      const request=store.get(storageKey)
      request.onsuccess=()=>{
        if(!request.result)return
        try{row=read(request.result,storageKey)}
        catch(error){problem=error;return}
        if(expected!==undefined&&row.updated!==expected){problem=changedEntry();return}
        if(name===undefined)store.delete(storageKey)
        else{
          row.name=name
          row.updated=nextUpdate(row.updated)
          store.put({...request.result,name:row.name,updated:row.updated},storageKey)
        }
      }
      return request
    })
    if(problem)throw problem
    if(!row)throw Error('This '+part+' preset is no longer in your library.')
    return row
  }
  // Without a folder the browser copy, with one the preset on disk.
  async function rename(id,name,folder,expected){
    if(!folder)return change(id,label(name),expected)
    key(id)
    const next=label(name)
    await disk().rename(part,id,next,folder,expected)
    return {id,name:next,folder}
  }
  async function remove(id,folder,expected){
    if(!folder){await change(id,undefined,expected);return}
    key(id)
    await disk().remove(part,id,folder,expected)
  }
  return {list,save,rename,remove}
}
