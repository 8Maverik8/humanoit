import {problem} from './project-file.js'

// Saved hand and foot presets live in the Projects folder, one JSON record each.
// The server and the browser folder share this envelope. The editor alone checks
// the identity inside.
export const libraryFolder='Library'
export const removedFolder='removed'
export const kinds=['hand','foot']
export const recordLimit=256e3

const isObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value)
export const validKind=kind=>kinds.includes(kind)
export const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
export const validName=name=>typeof name==='string'&&!!name.trim()&&name.trim().length<=64
export const recordName=id=>id+'.json'
export const recordId=name=>name.endsWith('.json')&&validId(name.slice(0,-5))?name.slice(0,-5):null

export const invalidEntry=()=>problem(400,'Choose a valid preset.')
export const unavailable=()=>problem(503,'The Projects folder is not available. Connect its disk and try again.')
export const unsafeFolder=()=>problem(403,'Use a local Library folder.')
export const diskFull=()=>problem(507,'Not enough disk space to save this preset.')
export const tooLarge=()=>problem(413,'This preset is too large.')
// The change may be seen only after a write, so the text claims neither way.
// A dialog keeps its folder, so it has to be opened again.
export const folderChanged=()=>problem(409,'The Projects folder changed. Check My presets, close this and try again.')
export const listOutdated=()=>problem(409,'The Projects folder changed. Choose Retry.')
export const takenEntry=()=>problem(409,'A different preset already uses this ID.')
export const removedEntry=()=>problem(410,'This preset was removed from your library.')
export const missingEntry=kind=>problem(404,'This '+kind+' preset is no longer in your library.')
const newerEntry=()=>problem(409,'This preset was saved by a newer version of Humanoit.')
const damagedEntry=()=>problem(409,'This preset file is damaged. It was left unchanged.')

export function encodeRecord(record){
  const bytes=new TextEncoder().encode(JSON.stringify(record))
  if(bytes.byteLength>recordLimit)throw tooLarge()
  return bytes
}

// A real record is a few levels deep. A far deeper one cannot be turned back
// into text, so this walks it level by level.
function shallow(value){
  let level=[value]
  for(let depth=0;level.length;depth++){
    if(depth>16)return false
    level=level.flatMap(item=>item&&typeof item==='object'?Object.values(item):[])
  }
  return true
}

// A damaged record answers nothing. One of a newer editor is reported as such,
// so that it is never shown or changed.
export function parseRecord(bytes,kind,id){
  let record
  try{record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return {}}
  // Comparing a nested list turns it into text, which can overflow.
  if(Number.isFinite(record?.format)&&record.format>1)return {newer:true}
  const valid=record?.format===1&&record.kind===kind&&record.id===id&&validName(record.name)&&
    Number.isSafeInteger(record.updated)&&record.updated>=0&&isObject(record.identity)&&shallow(record)
  return valid?{record}:{}
}

// The record on disk, only if this editor may change it.
export function changeable(bytes,kind,id){
  const {record,newer}=parseRecord(bytes,kind,id)
  if(newer)throw newerEntry()
  if(!record)throw damagedEntry()
  return record
}

// Unknown fields stay.
export function renamed(bytes,kind,id,name){
  if(!validName(name))throw invalidEntry()
  return encodeRecord({...changeable(bytes,kind,id),name:name.trim(),updated:Date.now()})
}

const canonical=value=>JSON.stringify(value,(key,v)=>isObject(v)?
  Object.fromEntries(Object.keys(v).sort().map(name=>[name,v[name]])):v)

// A save which is sent twice holds the same identity. The preset may have been
// renamed meanwhile.
export function samePreset(bytes,record){
  const found=parseRecord(bytes,record.kind,record.id).record
  return !!found&&canonical(found.identity)===canonical(record.identity)
}
