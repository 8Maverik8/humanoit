import {tx} from './project-library.js'
import {validateGroom} from '../hair-studio/curves.js'
import {importedCatalog,wornRow} from '../hair-studio/catalog.js'
import {checkedGrooms,groomSlots} from '../hair-studio/groom/project.js'
import {marksId,labelsOf,listed,patchRecord,sameContent,validAssetId} from '../platform/library-file.js'
import {digest} from '../platform/web/projects.js'

// Saved hairstyles live in the Projects folder. The browser keeps the ones
// saved before, and all of them where there never was a folder.
const kind='hair'
const slot=id=>'hair:'+id
const workspace=async()=>(await import('./project-catalog.js')).projectStore
const browserRows=()=>tx('assets','readonly',t=>t.getAll(IDBKeyRange.bound('hair:','hair:~')))

// Reading never fails on the disk. The editor is told once until it recovers.
let report
// Each kind is read apart, so one success does not repeat another's report.
const reported={}
export function onHairLibraryProblem(fn){report=fn}
function complain(e,store,folderId,what=kind){
  // A failure of a folder which is no longer the open one says nothing.
  if(store.library.state!=='ready'||store.id!==folderId)return
  const message='Could not read the hair library on disk. '+e.message
  if(!report)return
  // One cause can fail hairstyles, marks and presets at once.
  const told=Object.values(reported).includes(message)
  reported[what]=message
  if(!told)report(message)
}
// What one read shows to be over is over for every kind which reported it.
function recovered(what){
  const message=reported[what]
  for(const other in reported)if(reported[other]===message)reported[other]=null
}

async function assetBytes(id){
  const bytes=await tx('assets','readonly',t=>t.get(id))
  if(!bytes)throw Error('Missing source file. Open the bundled Humanoit project to restore it.')
  return new Uint8Array(bytes)
}

function checkStyle({name,color,groom,item}){
  if(typeof name!=='string'||!name.trim()||groom?.pending||!/^#[0-9a-f]{6}$/i.test(color))
    throw Error('Choose a name and a finished hairstyle.')
  validateGroom(groom,!!item,{project:true})
}
function usable(record){
  if(record.strands)return validStrands(record)
  try{checkStyle(record);return true}catch{return false}
}

// A style of strands has no recipe and no color, so that an editor which does
// not know it lists nothing. The library itself takes any such record.
function validStrands({name,item,strands}){
  try{
    const {slot,skin,scale,settings}=strands
    // The name of the file is what a character which wears the style is told.
    if(typeof name!=='string'||!name.trim()||!validAssetId(item?.id)||typeof item.name!=='string'||!item.name||
      !validAssetId(skin)||
      !Object.hasOwn(groomSlots,slot)||!(Number.isFinite(scale)&&scale>.1&&scale<10))return false
    checkedGrooms({[slot]:settings},{[groomSlots[slot]]:{}})
    return true
  }catch{return false}
}

// The ID of the open folder, null without one. A change names the folder of
// what it was made from, so that it never reaches another one.
const folderOf=store=>store?.id??null
function sameFolder(folder,store){
  if(folder!==folderOf(store))throw Error('The Projects folder changed. Reopen the hair library and try again.')
}

// A lost connection says nothing about the write, and every write is safe to repeat.
async function repeated(write){
  try{return await write()}
  catch(e){
    if(e.status!==undefined)throw e
    return write().catch(()=>{throw e})
  }
}

const labelled=({catalog,type,...row})=>({...row,...labelsOf({catalog,type},'hair')})
// Only what the caller changes: null deletes, a field left out stays.
const given=({catalog,type})=>Object.fromEntries(Object.entries({catalog,type}).filter(([,value])=>value!==undefined))

// An entry on disk. load puts its mesh into the browser cache first.
function entry(library,record,folderId){
  return Object.defineProperty(labelled(record),'load',{value:async signal=>{
    const {id,name,groom,color,item}=record
    if(item&&!await tx('assets','readonly',t=>t.get(item.id))){
      const bytes=await library.readAsset(item.id,folderId)
      if(await digest(bytes)!==item.id)throw Error('The hairstyle data on disk is damaged.')
      await tx('assets','readwrite',t=>t.put(bytes,item.id))
    }
    signal?.throwIfAborted()
    return {id,name,groom,color,item}
  }})
}

// A style of strands. load gives its two files and puts neither into the browser
// cache: what is worn is the strands moved from them, and they are large.
function strandEntry(library,record,folderId){
  return Object.defineProperty(labelled(record),'load',{value:async signal=>{
    const read=async id=>{
      const kept=await tx('assets','readonly',t=>t.get(id))
      if(kept)return new Uint8Array(kept)
      const bytes=await library.readAsset(id,folderId)
      if(await digest(bytes)!==id)throw Error('The hairstyle data on disk is damaged.')
      return bytes
    }
    const groom=await read(record.item.id),skin=await read(record.strands.skin)
    signal?.throwIfAborted()
    return {groom,skin}
  }})
}

// The mesh is large. Send it only when the folder does not hold it.
async function createRecord(library,record,folderId){
  try{await library.create(kind,record,folderId)}
  catch(e){
    if(e.missing!=='asset')throw e
    await library.saveAsset(record.item.id,await assetBytes(record.item.id),folderId)
    await library.create(kind,record,folderId)
  }
}

// read is false when a folder holds hairstyles or marks which were not read.
async function readRows(store){
  let rows=(await browserRows()).map(labelled),read=true
  const library=store?.library
  if(library?.state==='ready'){
    const asked=store.id
    try{
      const {records,removed,folderId}=await library.list(kind)
      // A recipe which cannot be used must not hide the browser's copy of it.
      const shown=records.filter(usable),known=new Set([...removed,...shown.map(row=>row.id)])
      rows=[...shown.map(row=>(row.strands?strandEntry:entry)(library,row,folderId)),...rows.filter(row=>!known.has(row.id))]
      recovered(kind)
    }catch(e){
      complain(e,store,asked)
      read=false
    }
  // Without a folder only the browser's own hairstyles are listed.
  }else if(library?.state==='locked')read=false
  return {rows:rows.sort((a,b)=>b.updated-a.updated),read}
}

// Marks and presets are only on disk. take makes the answer from the records.
async function readDisk(store,what,take){
  const library=store?.library
  if(library?.state!=='ready')return {found:take([]),read:library?.state!=='locked'}
  const asked=store.id
  try{
    const {records}=await library.list(what)
    recovered(what)
    return {found:take(records),read:true}
  }catch(e){
    // A server older than this kind refuses it. That means there are none.
    if(e.status===400)return {found:take([]),read:true}
    complain(e,store,asked,what)
    return {found:take([]),read:false}
  }
}
const readMarks=store=>readDisk(store,'marks',records=>Object.fromEntries(
  Object.entries(records.find(row=>row.id===marksId)?.marks??{}).map(([key,mark])=>[key,labelsOf(mark,'marks')])))

// Saved hairstyles by their recipes. Strands are worn through the library only.
export async function listHairstyles(){
  return (await readRows(await workspace())).rows.filter(row=>!row.strands)
}

// Hairstyles and marks as one answer, with the folder it was asked of.
export async function readHairLibrary(){
  const store=await workspace(),folder=folderOf(store)
  const [styles,built]=await Promise.all([readRows(store),readMarks(store)])
  const rows=styles.rows.filter(row=>!row.strands||row.strands.slot==='hair')
  return {rows,marks:built.found,folder,read:styles.read&&built.read&&folderOf(store)===folder}
}

// The same answer for brows and lashes, whose only saved styles are strands.
export async function readHairMarks(slot){
  const store=await workspace(),folder=folderOf(store)
  const [styles,built]=await Promise.all([slot?readRows(store):{rows:[],read:true},readMarks(store)])
  const rows=styles.rows.filter(row=>row.strands?.slot===slot)
  return {rows,marks:built.found,folder,read:styles.read&&built.read&&folderOf(store)===folder}
}

// A locked library is never bypassed by writing to the browser.
async function unlock(store){
  if(!store.projectsName)throw Error('Reconnect Humanoit Companion or choose a Projects folder to change the hair library.')
  await store.authorize()
  if(store.library.state!=='ready')throw Error('Allow access to the Projects folder to change the hair library.')
}

export async function saveHairstyle({name,thumb,groom,color,item,catalog,type}){
  if(!name.trim()||groom.pending||!/^#[0-9a-f]{6}$/i.test(color))throw Error('Choose a name and a finished hairstyle.')
  validateGroom(groom,!!item)
  const store=await workspace(),library=store?.library
  // Ask while the click still counts for a permission prompt.
  if(library?.state==='locked')await unlock(store)
  const bytes=item&&await assetBytes(item.id)
  const row={id:crypto.randomUUID(),updated:Date.now(),name:name.trim().slice(0,64),thumb,groom,color,item,
    ...labelsOf({catalog:catalog?.trim().slice(0,64),type},'hair')}
  if(library?.state!=='ready'){
    await tx('assets','readwrite',t=>t.add(row,slot(row.id)))
    return row
  }
  const record={format:1,kind,...row},folderId=store.id
  const write=async()=>{
    if(item)await library.saveAsset(item.id,bytes,folderId)
    await library.create(kind,record,folderId)
  }
  await repeated(write)
  return entry(library,record,folderId)
}

// One transaction, so that a change in another tab is not lost.
async function updateBrowserRow(id,patch){
  let found=false
  await tx('assets','readwrite',t=>{
    const read=t.get(slot(id))
    read.onsuccess=()=>{
      if(!read.result)return
      found=true
      const {kind:unused,...row}=patchRecord({...read.result,kind},patch)
      t.put(row,slot(id))
    }
    return read
  })
  if(!found)throw Error('This hairstyle was removed from the library.')
}

export async function updateHairstyle(id,change,folder){
  const patch=given(change)
  if(!Object.keys(patch).length)return
  const store=await workspace(),library=store?.library
  if(library?.state==='locked')await unlock(store)
  sameFolder(folder,store)
  if(library?.state!=='ready')return updateBrowserRow(id,patch)
  const folderId=store.id
  const write=()=>repeated(()=>library.update(kind,id,patch,folderId))
  try{await write()}
  catch(e){
    if(e.missing!=='record')throw e
    // Saved in the browser and not copied yet. Its browser row is not edited here.
    await migrateHairstyles()
    await write()
  }
}

// All built-in styles share one record, so they change in one request.
export async function updateMarks(changes,folder){
  const marks=Object.fromEntries(Object.entries(changes)
    .map(([key,change])=>[key,given(change)]).filter(([,patch])=>Object.keys(patch).length))
  if(!Object.keys(marks).length)return
  const store=await workspace(),library=store?.library
  if(library?.state==='locked')await unlock(store)
  sameFolder(folder,store)
  if(library?.state!=='ready')throw Error('Choose a Projects folder to change built-in styles.')
  const folderId=store.id
  await repeated(()=>library.update('marks',marksId,{marks},folderId))
}

export async function removeHairstyle(id,folder){
  const store=await workspace(),library=store?.library
  if(library?.state==='locked')await unlock(store)
  sameFolder(folder,store)
  // A local server has no folder ID.
  const ready=library?.state==='ready',folderId=store?.id
  if(ready)await library.remove(kind,id,folderId)
  await tx('assets','readwrite',t=>t.delete(slot(id)))
  if(ready)await removePresetsOf(library,id,folderId)
}

// The hairstyle is gone by now, so a failure here is not its failure. A preset
// which stays is listed as unavailable. The list is read anew, for those which
// another tab saved.
async function removePresetsOf(library,style,folderId){
  try{
    const {records}=await library.list('presets')
    // Those of a style of strands name it with its slot, see styleId.
    await Promise.allSettled(records.filter(row=>row.style===style||row.style.endsWith(':'+style))
      .map(row=>library.remove('presets',row.id,folderId)))
  }catch{}
}

// Presets and styles of strands are kept on disk only, never in the browser.
// message says so for what is being saved.
async function presetLibrary(folder,ask=true,message='Choose a Projects folder to save presets.'){
  const store=await workspace(),library=store?.library
  if(ask&&library?.state==='locked')await unlock(store)
  sameFolder(folder,store)
  if(library?.state!=='ready')throw Error(message)
  return {library,folderId:store.id}
}

// The worn strands of a slot as a style of the library, see strandPair of the
// wardrobe. A style which is worn or holds that file and skin is returned, and
// nothing is written. libraryId is not part of the record: it says what the
// character wears, not what the style is.
export async function saveStrands({slot,item,libraryId,skin,scale,settings,name,thumb},folder){
  const {library,folderId}=await presetLibrary(folder,true,
    'Reconnect Humanoit Companion or choose a Projects folder to change the hair library.')
  // A picture may still be on its way: the folder was asked for first, while
  // the click counted for a permission prompt.
  const picture=await thumb
  const {id,name:file,epic,packaged}=item
  const record={format:1,kind,id:crypto.randomUUID(),updated:Date.now(),name:name.trim().slice(0,64),
    ...picture&&{thumb:picture},
    catalog:importedCatalog,item:{id,name:file,...epic&&{epic},...packaged&&{packaged}},
    strands:{slot,skin,scale,settings}}
  if(!validStrands(record))throw Error('Choose a name and a finished hairstyle.')
  // Read anew: another tab, or a try whose preset failed, may have saved it.
  const found=await library.list(kind)
  sameFolder(folder,{id:found.folderId})
  const same=wornRow(found.records.filter(row=>row.strands&&validStrands(row)),slot,{id,libraryId},skin)
  if(same)return strandEntry(library,same,folderId)
  const skinBytes=await assetBytes(skin)
  await repeated(async()=>{
    await library.saveAsset(skin,skinBytes,folderId)
    await createRecord(library,record,folderId)
  })
  return strandEntry(library,record,folderId)
}

// The presets of every style without their looks, newest first, as one answer
// like the one of the hairstyles.
export async function readPresets(){
  const store=await workspace(),folder=folderOf(store)
  const {found,read}=await readDisk(store,'presets',records=>records
    // A long name, as written by hand, is cut rather than lost.
    .map(row=>({id:row.id,style:row.style,updated:row.updated,...labelsOf(row,'presets'),
      name:String(row.name??'').trim().slice(0,64)}))
    .sort((a,b)=>b.updated-a.updated||a.id.localeCompare(b.id)))
  return {presets:found,folder,read:read&&folderOf(store)===folder}
}

// ask is false for a read which nobody asked for, so it never asks for the folder.
export async function readPresetLook(id,folder,ask){
  const {library,folderId}=await presetLibrary(folder,ask)
  return (await library.read('presets',id,folderId)).look
}

// A preset is a saved variant of the style named by style. look is what the
// editor compares and puts on, thumb and color what its tile shows. Returns the
// preset as a list has it.
export async function savePreset({name,style,look,thumb,color},folder){
  const {library,folderId}=await presetLibrary(folder)
  // One ID, so that a repeated write makes no second preset.
  const record={format:1,kind:'presets',id:crypto.randomUUID(),updated:Date.now(),name:name.trim().slice(0,64),style,look,
    ...thumb&&{thumb},...color&&{color}}
  await repeated(()=>library.create('presets',record,folderId))
  return listed(record)
}

export async function updatePreset(id,change,folder){
  const {library,folderId}=await presetLibrary(folder)
  await repeated(()=>library.update('presets',id,change,folderId))
}

export async function removePreset(id,folder){
  const {library,folderId}=await presetLibrary(folder)
  await repeated(()=>library.remove('presets',id,folderId))
}

// Copy browser hairstyles to the disk. The browser keeps its own.
let migrating,again
export function migrateHairstyles(){
  again=true
  migrating??=(async()=>{
    try{
      while(again){
        again=false
        await migrate()
      }
    }finally{migrating=null}
  })()
  return migrating
}

async function migrate(){
  const store=await workspace(),library=store?.library
  if(library?.state!=='ready')return
  const local=await browserRows()
  if(!local.length)return
  let found
  const asked=store.id
  try{found=await library.list(kind)}catch(e){return complain(e,store,asked)}
  const {folderId}=found
  const known=new Set([...found.removed,...found.records.map(row=>row.id)])
  const pending=local.filter(row=>!known.has(row.id)),written=[]
  let failed=0,reason
  const fail=(e,count=1)=>{failed+=count;reason??=e.message}
  for(const [index,row] of pending.entries()){
    const record={format:1,kind,...row}
    try{
      checkStyle(record)
      await createRecord(library,record,folderId)
      written.push(record)
    }catch(e){
      // Another folder starts its own run.
      if(store.id!==folderId)return
      // Removed in the meantime.
      if(e.status===410)continue
      if(e.status!==429){fail(e);continue}
      fail(e,pending.length-index)
      break
    }
  }
  if(written.length)try{
    const {records,removed}=await library.list(kind)
    if(store.id!==folderId)return
    for(const record of written){
      const saved=records.find(row=>row.id===record.id)
      if(removed.includes(record.id))continue
      if(!saved||!sameContent(saved,record))fail(Error('A copy does not match its original.'))
    }
  }catch(e){fail(e,written.length)}
  if(failed)report?.('Could not copy '+failed+' saved hairstyle'+(failed>1?'s':'')+
    ' to the Projects folder. '+(failed>1?'They stay':'It stays')+' in this browser. '+reason)
}
