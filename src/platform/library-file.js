import {limit,problem} from './project-file.js'

// The user's library lives in the Projects folder, one JSON record per entry
// and immutable data named by its SHA-256. The local server and the browser
// folder share this envelope. The editor alone checks the recipe inside.
export const libraryFolder='Library'
export const removedFolder='removed'
export const assetsFolder='assets'
// A recipe with many brush strokes is several megabytes, and saved without
// a limit before.
export const recordLimit=16e6
export const assetLimit=limit
export const validKind=kind=>kind==='hair'||kind==='marks'||kind==='presets'
// Catalog and type of built-in styles, which have no record, live in one.
export const marksId='00000000-0000-0000-0000-000000000000'
export const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)
export const validAssetId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
export const recordId=name=>name.endsWith('.json')&&validId(name.slice(0,-5))?name.slice(0,-5):null

// A record read back must equal the one written, in any key order.
export const canonical=value=>JSON.stringify(value,(key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(name=>[name,v[name]])):v)

const isObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value)

// The fields the editor may change. In marks an empty one means none, while a
// missing one leaves the built-in default.
const isType=value=>value==='women'||value==='men'
const isName=value=>typeof value==='string'&&value.trim().length<=64
const isFilled=value=>isName(value)&&!!value.trim()
const fields={
  hair:{catalog:isFilled,type:isType},
  marks:{catalog:isName,type:value=>value===''||isType(value)},
  presets:{name:isFilled}
}
// What a preset has for its tile, written once with its look.
const tileFields={
  name:isFilled,
  thumb:value=>typeof value==='string'&&value.startsWith('data:image/jpeg;base64,'),
  color:value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)
}
// The key names a built-in style, for example preset:bob.
const markKey=/^[a-z]+:[\w.-]{1,128}$/
// A preset belongs to a saved style or to a built-in one.
const validStyle=value=>validId(value)||typeof value==='string'&&markKey.test(value)
// A malformed label is ignored, so that it never hides the entry.
export const labelsOf=(row,kind)=>Object.fromEntries(Object.entries(kind==='presets'?tileFields:fields[kind])
  .flatMap(([name,valid])=>valid(row?.[name])?[[name,row[name]]]:[]))

const invalidPatch=()=>problem(400,'Choose a valid library change.')
export const encodePatch=patch=>new TextEncoder().encode(JSON.stringify(patch))
export function decodePatch(bytes){
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw invalidPatch()}
}

// A JSON merge patch of the allowed fields: null deletes one.
function merge(target,patch,allowed){
  const changes=isObject(patch)?Object.entries(patch):[]
  if(!changes.length)throw invalidPatch()
  const next={...target}
  for(const [name,value] of changes){
    if(!Object.hasOwn(allowed,name)||value!==null&&!allowed[name](value))throw invalidPatch()
    if(value===null)delete next[name]
    else next[name]=typeof value==='string'?value.trim():value
  }
  return next
}

export function patchRecord(record,patch){
  if(record.kind==='presets'){
    // Only the name changes, and it cannot be left out.
    if(isObject(patch)&&Object.values(patch).includes(null))throw invalidPatch()
    return merge(record,patch,fields.presets)
  }
  if(record.kind!=='marks')return merge(record,patch,fields.hair)
  if(!isObject(patch)||Object.keys(patch).join()!=='marks'||!isObject(patch.marks)||
    !Object.keys(patch.marks).length)throw invalidPatch()
  const marks={...record.marks}
  for(const [key,change] of Object.entries(patch.marks)){
    if(!markKey.test(key))throw invalidPatch()
    const mark=merge(marks[key],change,fields.marks)
    if(Object.keys(mark).length)marks[key]=mark
    else delete marks[key]
  }
  return {...record,marks}
}

export const removedEntry=kind=>problem(410,kind==='presets'?'This preset was removed from the library.':
  'This hairstyle was removed from the library.')
const newerEntry=()=>problem(409,'This library entry was saved by a newer version of Humanoit.')
export const missingRecord=kind=>Object.assign(problem(404,kind==='presets'?'This preset is not in the library folder.':
  'This hairstyle is not in the library folder.'),{missing:'record'})
export const missingAsset=()=>Object.assign(problem(409,'The hairstyle data is not in this folder yet.'),{missing:'asset'})
export const diskFull=()=>problem(507,'Not enough disk space to save to the library.')

export function encodeRecord(record){
  const bytes=new TextEncoder().encode(JSON.stringify(record))
  if(bytes.byteLength>recordLimit)throw problem(413,'This library entry is too large.')
  return bytes
}

// A damaged record answers nothing. A record of a newer editor is reported as
// such, so that it is never shown or replaced.
export function parseRecord(bytes,kind,id){
  let record
  try{record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return {}}
  if(record?.format>1)return {newer:true}
  const valid=record?.format===1&&record.kind===kind&&record.id===id&&
    typeof record.name==='string'&&record.name.trim()&&Number.isFinite(record.updated)&&
    (record.item==null||validAssetId(record.item.id))&&(kind!=='marks'||isObject(record.marks))&&
    (kind!=='presets'||validStyle(record.style)&&isObject(record.look))
  return valid?{record}:{}
}

// A list leaves out the looks of presets, which can be megabytes each. One is
// read by its ID.
export function listed(record){
  if(record.kind!=='presets')return record
  const {look,...rest}=record
  return rest
}

// The changed record. Marks start empty, a hairstyle has to exist.
export function patchedBytes(bytes,kind,id,patch){
  const found=bytes?parseRecord(bytes,kind,id):{}
  if(found.newer)throw newerEntry()
  const record=found.record??(kind==='marks'?{format:1,kind,id,name:'Marks',updated:0,marks:{}}:null)
  if(!record)throw missingRecord(kind)
  return encodeRecord(patchRecord(record,patch))
}

// Catalog and type change after a record is written, so a repeated write ignores them.
const content=({catalog,type,...record})=>canonical(record)
export const sameContent=(a,b)=>content(a)===content(b)

// The name of a new record is taken. True when it already holds the same
// content, false when what it holds is damaged and may be replaced.
export function sameRecord(bytes,record){
  const found=parseRecord(bytes,record.kind,record.id)
  if(found.newer||found.record&&!sameContent(found.record,record))
    throw problem(409,'This library entry already exists with different content.')
  return !!found.record
}
