// What a MetaHuman import takes from the shared assets of the user's Unreal, and
// the Worker which reads them and packages. The files stay the user's own.
import {lookFiles} from '../../services/metahuman-look-catalog.mjs'
import {classDefaults,lookFile,lookStatus} from '../platform/metahuman-look.js'
import {resolveInstance} from '../metahuman/material.js'
import {eyePatterns} from '../metahuman/look.js'
import {eyeReset} from '../portrait/creator-eyes.js'
import {eyeItems,eyeMaterials,eyeTextures,eyeValues,materialItem} from '../metahuman/epic-eyes.js'
import {mouthMaterial,mouthNumbers} from '../metahuman/epic-mouth.js'
import {faceTextureIndex,roughnessGain,skinGeometry,skinLobes,skinMaterials,skinNumbers,skinOverrides,skinProfile,
  skinSlots,skinTable} from '../metahuman/epic-skin.js'
import {sharedColours,toneConstants,toneGraph,toneNumbers} from '../metahuman/epic-body.js'
import {checkedInstance} from '../studio/material-slots.js'

const unreadable='Could not read this package. Close other projects and try again.'

// Runs one job of the Worker and answers its requests to decompress. Resolves
// with its answer. provide(name) gives the bytes of a file which the job asks
// for.
export function readInWorker(message,{decompress,signal,onProgress,createWorker,provide,transfer=[]}){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=createWorker()
    const end=(settle,value)=>{
      signal.removeEventListener('abort',abort)
      worker.terminate()
      settle(value)
    }
    const abort=()=>end(reject,signal.reason)
    const answer=async({id,method,compressor,rawSize,rawHash,data,sizes,optional})=>{
      let reply,sent=[]
      try{
        let p=0
        const blocks=sizes.map(([length,size])=>({data:data.subarray(p,p+=length),rawSize:size}))
        const out=await decompress({method,compressor,blocks,rawSize,rawHash})
        let bytes=out?.data??out
        if(!(bytes instanceof Uint8Array))throw Error('The decompressor returned no data.')
        // A view is copied, so that only its own bytes are transferred.
        if(bytes.byteOffset||bytes.buffer.byteLength!==bytes.length)bytes=new Uint8Array(bytes)
        reply={id,data:bytes,hashChecked:out?.hashChecked===true}
        sent=[bytes.buffer]
      }catch(e){
        // With this code no other buffer can be unpacked either. A picture is
        // done without.
        if(e?.code==='decompressor'&&!optional)return end(reject,e)
        reply={id,error:String(e?.message??e).slice(0,300),code:e?.code}
      }
      if(!signal.aborted)worker.postMessage(reply,sent)
    }
    const supply=async name=>{
      let reply,sent=[]
      try{
        const bytes=await provide(name)
        reply={provided:name,bytes}
        sent=[bytes.buffer]
      }catch(e){
        if(signal.aborted)return
        reply={provided:name,error:String(e?.message??e).slice(0,300)}
      }
      if(!signal.aborted)worker.postMessage(reply,sent)
    }
    signal.addEventListener('abort',abort)
    worker.onmessage=({data})=>{
      if(data.progress!==undefined)onProgress?.(data.progress)
      else if(data.need!==undefined)supply(data.need).catch(e=>end(reject,e))
      else if(data.id!==undefined)answer(data).catch(e=>end(reject,e))
      else if(data.error!==undefined)end(reject,Object.assign(Error(data.error),{code:data.code}))
      else end(resolve,data)
    }
    worker.onerror=worker.onmessageerror=event=>{
      event?.preventDefault?.()
      end(reject,Error(unreadable))
    }
    worker.postMessage({...message,decompress:!!decompress},transfer)
  })
}

const runtime={status:lookStatus,file:lookFile,defaults:classDefaults,files:lookFiles}
const notFound=name=>'The file is not in your MetaHuman folder: '+name
// The weakest mark of all files stands for a group.
const weakest=marks=>marks.every(mark=>mark==='file')?'file':marks.every(Boolean)?'pixels':false
const basename=name=>name.slice(name.lastIndexOf('/')+1,-'.uasset'.length)

// The files of one import. Materials are asked for once and kept, textures are
// not: they are large.
function library(tools,{signal,deps}){
  const find=name=>{
    const wanted=name.toLowerCase()
    return tools.files.find(file=>file.name.toLowerCase()===wanted)
  }
  const fetchFile=file=>tools.file(file.id,{signal,deps,files:tools.files})
  const asked=new Map()
  // marks receives the check of each file which the group used.
  const load=marks=>async name=>{
    if(!asked.has(name)){
      const file=find(name)
      asked.set(name,file?fetchFile(file):Promise.resolve(undefined))
    }
    const found=await asked.get(name)
    if(found)marks.push(found.checked)
    return found?.bytes
  }
  return {find,fetchFile,load}
}

const unavailable={
  missing:'The MetaHuman shared assets are not installed.',
  companion:'Humanoit Companion is not connected.',
  update:'Update Humanoit Companion.',
  folder:'The MetaHuman folder was not found or cannot be opened. Connect its disk and try again.'}
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
// The entry of the report about a group which stays as Humanoit draws it.
const groupRow=(part,reason)=>({part,read:'needs-epic',use:'not-applied',reason})
const rightRow=reason=>({part:'right eye',read:'read',use:'replaced',source:'your Unreal Engine',reason})

// The eyes as a whole: the materials and textures which one pattern needs. Any
// file which is missing or wrong is an error, so nothing is half taken.
async function readEyeAssets(pattern,tools,files,{signal}){
  const marks=[]
  const material=name=>resolveInstance(name,files.load(marks))
  const left=eyeValues(await material(eyeMaterials.left))
  const rows=[]
  if(JSON.stringify(eyeValues(await material(eyeMaterials.right)))!==JSON.stringify(left))rows.push(rightRow(
    'Its iris numbers differ. Both eyes are drawn with those of the left eye.'))
  const items={}
  for(const [key,name] of Object.entries(eyeItems))items[key]=materialItem(key,await material(name),name)

  // One texture at a time: fetched, decoded and released before the next.
  const textures={}
  for(const [slot,id] of Object.entries(eyeTextures(pattern))){
    const file=tools.files.find(item=>item.id===id)
    const found=file&&await files.fetchFile(file)
    if(!found)throw Error(notFound(file?.name??id))
    const asset=basename(file.name)
    const {textures:[made]}=await readInWorker({textures:[{id,name:asset,bytes:found.bytes}]},
      {decompress:tools.decompress,signal,createWorker:tools.createWorker,transfer:[found.bytes.buffer]})
    const pixels=made.payload===file.payload&&made.format===file.format&&
      made.width===file.width&&made.height===file.height
    marks.push(found.checked||(pixels&&'pixels'))
    textures[slot]={name:asset+'.png',bytes:made.bytes,width:made.width,height:made.height}
  }
  return {eyes:{pattern,textures,values:left,items,checked:weakest(marks)},rows}
}

// One bake of the Worker, which asks for its textures one at a time. marks gets
// the check of each.
async function bake(message,tools,files,marks,{signal,transfer}){
  const sent=new Map()
  const out=await readInWorker(message,{decompress:tools.decompress,signal,createWorker:tools.createWorker,transfer,
    provide:async name=>{
      const file=files.find(name),found=file&&await files.fetchFile(file)
      if(!found)throw Error(notFound(name))
      sent.set(name,{file,checked:found.checked})
      return found.bytes
    }})
  for(const used of out.used){
    const {file,checked}=sent.get(used.name)
    marks.push(checked||(used.payload===file.payload&&used.format===file.format&&
      used.width===file.width&&used.height===file.height&&'pixels'))
  }
  return out
}

async function readMouth(tools,files,{signal}){
  const marks=[]
  const wanted=mouthNumbers(await resolveInstance(mouthMaterial,files.load(marks)))
  const {baked}=await bake({bake:'mouth',numbers:wanted},tools,files,marks,{signal})
  return {textures:baked,checked:weakest(marks)}
}

// The row of the face texture index in the table of overrides. Without the table,
// or with one which is not understood, the skin keeps the values of the
// materials and reason says why.
async function overrideRow(settings,load,{signal}){
  const index=faceTextureIndex(settings)
  if(index===undefined)return {reason:'The face texture index is not a whole number.'}
  try{
    const bytes=await load(skinTable)
    if(!bytes)throw Error(notFound(skinTable))
    return {index,row:skinOverrides(bytes).get(String(index))}
  }catch(e){
    signal.throwIfAborted()
    return {index,reason:String(e?.message??e)}
  }
}

async function readSkin({settings,body,cavities={},template,classDefaults},tools,files,{signal}){
  if(!body?.anchor||!template)throw Error('The layout of the skin maps is not available.')
  const marks=[],load=files.load(marks)
  const material=name=>resolveInstance(name,load)
  const head=await material(skinMaterials.head),bodyMaterial=await material(skinMaterials.body)
  const {index,row,reason}=await overrideRow(settings,load,{signal})
  const numbers=skinNumbers(head,bodyMaterial,row)
  const overrides={index,found:!!row,reason,unused:numbers.unused}
  const profile=await load(skinProfile)
  if(!profile)throw Error(notFound(skinProfile))
  const lobes=skinLobes(profile)
  const geometry=skinGeometry(body,await template())
  signal.throwIfAborted()
  const gain=roughnessGain(settings,classDefaults)
  const out=await bake({bake:'skin',numbers,geometry,cavities},tools,files,marks,
    {signal,transfer:[geometry.buffer]})
  const slots=skinSlots(numbers,lobes,out.tile,gain.value)
  // The editor refuses a slot outside its limits.
  for(const item of Object.values(slots))checkedInstance(item)
  return {textures:out.baked,slots,gain,cavity:{face:!!cavities.face,body:!!cavities.body},
    cavityChosen:out.cavityChosen,shade:out.shade,overrides,checked:weakest(marks)}
}

// The body and face colour maps made from the skin tone. colours: the maps of
// the package which it starts from, see packageColours.
async function readBodyColour({settings,classDefaults,colours},tools,files,{signal}){
  const shared=!colours.body||!colours.chest
  const {bias,gain,u,from}=toneNumbers(settings,classDefaults,{common:shared})
  const marks=[],graph=await files.load(marks)(toneGraph)
  if(!graph)throw Error(notFound(toneGraph))
  const tone=toneConstants(graph)
  const {version,...names}=shared?sharedColours(u):{}
  // Copies, so that the package keeps its own bytes.
  const images=Object.fromEntries(Object.entries(colours).map(([key,png])=>[key,png&&new Uint8Array(png)]))
  signal.throwIfAborted()
  const {baked}=await bake({bake:'body',tone,numbers:{bias,gain},images,names},tools,files,marks,
    {signal,transfer:Object.values(images).flatMap(png=>png?[png.buffer]:[])})
  const source=png=>png?'file':'shared'
  return {maps:{face:baked.mapFaceBaseColor,body:baked.mapBodyBaseColor},version,numbers:from,
    from:{body:source(colours.body),chest:source(colours.chest)}}
}

// settings: those of the package. body: that of the editor, cavities: the
// package's own cavity maps as PNG, template: gives the layout of Unreal's maps,
// colours: of packageColours, when the body colour is made from the skin tone.
// Returns {defaults, classDefaults, eyes, mouth, skin, bodyColour, rows}.
// defaults are those of the eyes, classDefaults the whole file. A group which
// stays Humanoit's is missing and rows says why. The groups do not depend on
// each other; only an abort stops the import.
export async function readLook({settings,body,cavities,template,colours,signal=new AbortController().signal,deps}){
  const tools={...runtime,...deps},rows=[]
  const result={defaults:{},classDefaults:{},rows}
  const failed=e=>{
    signal.throwIfAborted()
    return String(e?.message??e)
  }
  const input=settings?.EyesSettings,eyesValid=plain(input)
  if(!eyesValid)rows.push(groupRow('eyes','The file has no valid eye settings.'))
  const none=reason=>{
    for(const part of [...eyesValid?['eyes']:[],'teeth','skin material',...colours?.face?['body colour']:[]])
      rows.push(groupRow(part,reason))
    return result
  }
  let status
  try{status=await tools.status({signal,deps})}
  catch(e){return none(failed(e))}
  if(Object.hasOwn(unavailable,status.state))return none(unavailable[status.state])
  if(status.classDefaults)try{
    result.classDefaults=await tools.defaults({signal,deps,files:tools.files})??{}
    result.defaults=result.classDefaults.eyes??{}
  }catch(e){
    // The maps do not depend on this file.
    rows.push({part:'class defaults',read:'unread',use:'not-applied',source:'class-defaults.json',reason:failed(e)})
  }
  const files=library(tools,{signal,deps})
  const group=async(part,run)=>{
    try{
      const made=await run()
      signal.throwIfAborted()
      return made
    }catch(e){rows.push(groupRow(part,failed(e)))}
  }
  if(eyesValid){
    const patterns=eyePatterns(input)
    if(patterns.left&&patterns.right&&patterns.left!==patterns.right)rows.push(rightRow(
      'The eyes have different iris patterns. The maps are those of the left eye, the right eye shows Humanoit\'s pattern.'))
    // One set of maps: an eye without a pattern takes that of the other one.
    // When the file names none, Humanoit chooses, and readEyes says so.
    const pattern=patterns.left??patterns.right??eyeReset.Iris.IrisPattern
    const made=await group('eyes',()=>readEyeAssets(pattern,tools,files,{signal}))
    if(made){
      result.eyes=made.eyes
      rows.push(...made.rows)
    }
  }
  const mouth=await group('teeth',()=>readMouth(tools,files,{signal}))
  if(mouth)result.mouth=mouth
  const skin=await group('skin material',
    ()=>readSkin({settings,body,cavities,template,classDefaults:result.classDefaults},tools,files,{signal}))
  if(skin)result.skin=skin
  // Without the face map the neck would keep another tone than the body.
  if(colours?.face){
    const made=await group('body colour',
      ()=>readBodyColour({settings,classDefaults:result.classDefaults,colours},tools,files,{signal}))
    if(made)result.bodyColour=made
  }
  return result
}
