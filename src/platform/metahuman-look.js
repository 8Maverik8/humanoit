// The files of the MetaHuman shared look, from Companion or the dev server,
// which read the user's own copy. The page asks by id: no paths. Nothing is
// downloaded, stored or asked for by itself.
import {classDefaultsId,fileLimit,lookFileRoute,lookFiles,lookFolderMessage,lookRoute,lookState}
  from '../../services/metahuman-look-catalog.mjs'
import {supportsPackageRoute} from '../../services/package-catalog.mjs'
import {currentCompanion,localFetch} from './companion.js'
import {web} from './host.js'

export const lookHelp='https://github.com/azakhary/humanoit/blob/main/docs/packages.md#metahuman-shared-look'

const runtime={web,currentCompanion,localFetch}
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')

// 'companion' or 'update' when the web page cannot ask, otherwise nothing.
async function unreachable(tools,signal){
  if(!tools.web)return
  const companion=tools.currentCompanion()
  if(!companion?.connected)return 'companion'
  if(!companion.enabled('packages'))await companion.checkNative(signal??new AbortController().signal,['packages'])
  if(!supportsPackageRoute(lookRoute,companion.services.packages))return 'update'
}

function request(tools,url,signal){
  return tools.localFetch('packages',url,{signal,cache:'no-store'},{interactive:false})
}

const limited=response=>{
  if(response.status===429)throw Error('Too many requests. Try again in a minute.')
}

// {state} is 'installed', 'incomplete', 'missing', 'folder', 'companion' or
// 'update'. 'folder' says that the folder cannot be opened. The first four come
// with the groups of lookInventory and classDefaults, which says whether the
// optional file of class defaults is there.
export async function lookStatus({signal,deps}={}){
  const tools={...runtime,...deps}
  const state=await unreachable(tools,signal)
  if(state)return {state}
  const response=await request(tools,lookRoute,signal)
  limited(response)
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Update the local service and check again.')
  const {reason,groups,classDefaults}=await response.json()
  return {state:reason==='folder'?'folder':lookState(groups),groups,classDefaults:classDefaults===true}
}

const plainObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const plainKey=/^[A-Za-z][A-Za-z0-9]*([._][A-Za-z0-9]+)*$/
const refuse=reason=>{throw Error('class-defaults.json · '+reason)}

// The user's file of class defaults, {version:1, eyes:{name:number}, skin:{…},
// hair:{name:number or a list of 1 to 6 numbers}, sources:{name:text}}. sources
// says where the user took numbers from and is not used in any calculation. The
// numbers belong to Unreal's code, so Humanoit has none of its own.
export function parseClassDefaults(bytes){
  let value
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch{refuse('the file is not JSON.')}
  if(!plainObject(value))refuse('the file is not a JSON object.')
  const unknown=Object.keys(value).filter(key=>!['version','eyes','skin','hair','sources'].includes(key))
  if(unknown.length)refuse('unknown entry '+unknown.join(', ')+'. Only version, eyes, skin, hair and sources are read.')
  if(value.version!==1)refuse('version must be 1.')
  const number=v=>Number.isFinite(v)
  const numbers=v=>number(v)||Array.isArray(v)&&v.length>=1&&v.length<=6&&v.every(number)
  const section=(name,valid=number,kind='a finite number')=>{
    const entries=value[name]===undefined?{}:value[name]
    if(!plainObject(entries))refuse(name+' must be an object.')
    for(const [key,given] of Object.entries(entries)){
      if(key.length>128||!plainKey.test(key))refuse('unexpected name in '+name+'.')
      if(!valid(given))refuse(name+'.'+key+' must be '+kind+'.')
    }
    return entries
  }
  return {version:1,eyes:section('eyes'),skin:section('skin'),
    hair:section('hair',numbers,'a finite number or a list of 1 to 6 finite numbers'),
    ...value.sources!==undefined&&{sources:section('sources',v=>typeof v==='string','a text')}}
}

// The class defaults of the user's folder, or nothing when there is no file.
export async function classDefaults(options){
  const found=await lookFile(classDefaultsId,options)
  return found&&parseClassDefaults(found.bytes)
}

// The bytes of one file of the catalogue, or nothing when the folder has no such
// file. checked is 'file' for the very file of the engine version which the
// catalogue names, otherwise false. Another file is not refused: it is only
// read, never run. An error with the code 'folder' says that the folder cannot
// be opened.
export async function lookFile(id,{signal,deps,files=lookFiles}={}){
  const file=files.find(item=>item.id===id)
  if(!file)throw Error('Unknown shared look file.')
  const tools={...runtime,...deps}
  if(await unreachable(tools,signal))throw Error('This file needs a current Humanoit Companion.')
  const response=await request(tools,lookFileRoute(id),signal)
  if(response.status===404){
    const {reason}=await response.json().catch(()=>({}))
    signal?.throwIfAborted()
    if(reason==='folder')throw Object.assign(Error(lookFolderMessage),{code:'folder'})
    return
  }
  limited(response)
  if(!response.ok||response.headers.get('content-type')!=='application/octet-stream')
    throw Error('The shared look file could not be read.')
  const bytes=new Uint8Array(await response.arrayBuffer())
  signal?.throwIfAborted()
  if(bytes.length>fileLimit(file))throw Error('The shared look file is too large.')
  const same=bytes.length===file.bytes&&hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))===file.sha256
  return {file,bytes,checked:same&&'file'}
}
