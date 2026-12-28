// The hairstyles, brows and lashes of the MetaHuman shared look which can be
// picked for the open character. Only names come from the catalogue. The files
// are read from the user's own copy, see metahuman-grooms.js. So are the
// pictures of the styles, which are kept in memory only.
import {lookFiles,lookFolderMessage,lookMaxPoints} from '../../services/metahuman-look-catalog.mjs'
import {lookFile,lookStatus} from '../platform/metahuman-look.js'
import {companionDecompressor} from '../platform/metahuman-decoder.js'
import {readSharedTexture} from '../metahuman/texture.js'
import {groomParts,refitGroom} from '../metahuman/grooms.js'
import {groomSkin,groomSlots} from '../hair-studio/groom/project.js'
import {lengthLetters,setLabel} from '../hair-studio/catalog.js'
import {captureSkin,decodeSkin} from '../hair-studio/groom/skin.js'
import {readGrooms} from './metahuman-grooms.js'
import {headTarget} from './metahuman-hair.js'

const runtime={
  grooms:readGrooms,
  status:lookStatus,
  skin:captureSkin,
  asset:async id=>(await import('./storage.js')).getAsset(id),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args)
}

const mount='/MetaHumanCharacter/'
// The settings which only the user writes. A style never brings them.
const handSet=['color','width']

const assetOf=item=>item.slice(item.lastIndexOf('.')+1)
// The name under which the strands of an item are kept in a project.
export const groomFileName=item=>assetOf(item).slice(0,140)+'.hgr'

// The hairstyles usually offered to one audience. All others are offered to both.
const offeredTo={
  women:'M_BobBangs M_BobCurly S_BobLayered M_BobSlick M_BobStraight S_Pixie L_Straight S_Updo S_UpdoBraids S_UpdoBuns',
  men:'S_360Waves S_AfroFade S_CurlyFade S_Casual S_Clean S_SlickBack S_SideSweptFringe S_BaldingStubble S_HairLoss S_RecedeMessy'
}
const audiences=new Map(Object.entries(offeredTo).flatMap(([audience,names])=>
  names.split(' ').map(name=>['Hair_'+name,audience])))
// The length from the size letter of the set, and the audience if there is one.
function hairTraits(set){
  const size=set.match(/^[^_]+_([SML])_/)?.[1]
  return {...size&&{length:lengthLetters[size]},...audiences.has(set)&&{audience:audiences.get(set)}}
}

// The styles of the catalogue, {slot: [{slot, set, label, item, heavy,
// unsupported, hash, thumbnail}]}. A heavy one has more points than a shared
// hairstyle may have, an unsupported one a head which is not read. thumbnail is
// the id of its picture, which brows and lashes have. hash is that of its
// strands file in the catalogue.
export function groomStyles(files=lookFiles){
  const pictures=new Set(files.filter(file=>file.picture).map(file=>file.id))
  return Object.fromEntries(Object.keys(groomSlots).map(slot=>{
    const sets=new Map()
    for(const file of files){
      if(!file.set||!file.groups.includes(slot))continue
      if(!sets.has(file.set))sets.set(file.set,[])
      sets.get(file.set).push(file)
    }
    const styles=[]
    for(const [set,members] of sets){
      const wardrobe=members.find(file=>/(^|\/)WI_[^/]*\.uasset$/.test(file.name))
      if(!wardrobe)continue
      const path=wardrobe.name.slice(0,-'.uasset'.length)
      styles.push({slot,set,label:setLabel(set),...slot==='hair'&&hairTraits(set),item:mount+path+'.'+path.slice(path.lastIndexOf('/')+1),
        heavy:members.some(file=>file.points>lookMaxPoints),unsupported:!!wardrobe.unsupported,
        // Names the strands, for the cache of their drawn picture.
        hash:members.find(file=>file.points)?.sha256,
        ...pictures.has(wardrobe.thumbnail)&&{thumbnail:wardrobe.thumbnail}})
    }
    return [slot,styles.sort((a,b)=>a.label.localeCompare(b.label,'en'))]
  }))
}

// Why a style cannot be worn, as {caption, reason}, or nothing.
export function styleBlock(style){
  if(style.heavy)return {caption:'Too heavy',reason:'This hairstyle is too heavy to load.'}
  if(style.unsupported)return {caption:'Not supported',
    reason:'This hairstyle is made for a head mesh which is not supported.'}
}

// The style whose strands are in the slot of this project, if it is one of them.
// A file of a package or of the library may have the name of a shared style and
// another shape.
export function wornStyle(state,slot,styles){
  const {name,packaged,libraryId}=state.attachments[groomSlots[slot]]??{}
  return name&&!packaged&&!libraryId?styles.find(style=>groomFileName(style.item)===name):undefined
}

// One decompressor for each scope, a panel: it asks once whether the service can
// unpack and sends it one job at a time.
const decompressors=new WeakMap()
function decompressorFor(scope,deps){
  if(!scope)return companionDecompressor({deps})
  if(!decompressors.has(scope))decompressors.set(scope,companionDecompressor({signal:scope,deps}))
  return decompressors.get(scope)
}

// A picture, scaled down to this many pixels at most.
const pictureSide=256
async function drawPicture({data,width,height,channels,depth}){
  if(channels!==4||depth!==8)return
  // The alpha of a thumbnail is not part of the picture.
  for(let i=3;i<data.length;i+=4)data[i]=255
  const full=document.createElement('canvas')
  full.width=width;full.height=height
  full.getContext('2d').putImageData(new ImageData(
    new Uint8ClampedArray(data.buffer,data.byteOffset,data.length),width,height),0,0)
  const scale=Math.min(1,pictureSide/Math.max(width,height))
  const small=document.createElement('canvas')
  small.width=Math.round(width*scale);small.height=Math.round(height*scale)
  small.getContext('2d').drawImage(full,0,0,small.width,small.height)
  return new Promise(done=>small.toBlob(blob=>done(blob??undefined)))
}

const pictures=new Map()
// Two pictures are read at a time.
const lanes=[Promise.resolve(),Promise.resolve()]
let turn=0

// The picture of a catalogued id as a Blob, kept for the page. Nothing when the
// folder has no such file or the request was aborted. signal cancels this
// picture, scope ends the work of all pictures of one panel.
export function thumbnail(id,{signal,scope=signal,deps,files=lookFiles}={}){
  if(pictures.has(id))return Promise.resolve(pictures.get(id))
  const tools={file:lookFile,read:readSharedTexture,draw:drawPicture,...deps}
  const lane=turn++%lanes.length
  const job=lanes[lane].then(async()=>{
    if(signal?.aborted)return
    if(pictures.has(id))return pictures.get(id)
    const found=await tools.file(id,{signal,deps,files})
    if(!found)return
    const name=found.file.name.slice(found.file.name.lastIndexOf('/')+1,-'.uasset'.length)
    const image=await tools.read(found.bytes,{name,decompress:tools.decompress??decompressorFor(scope,deps?.companion)})
    const blob=await tools.draw(image)
    if(blob)pictures.set(id,blob)
    return blob
  })
  lanes[lane]=job.catch(()=>{})
  return job
}

const unavailable={
  companion:'Humanoit Companion is not connected.',
  update:'Update Humanoit Companion.',
  folder:lookFolderMessage}

// Why the styles of each slot cannot be offered, only for those which cannot.
export function groomReasons(status){
  return Object.fromEntries(Object.keys(groomSlots).flatMap(slot=>{
    const reason=Object.hasOwn(unavailable,status.state)?unavailable[status.state]:
      status.groups?.[slot]?.present?undefined:'The MetaHuman shared assets are not installed.'
    return reason?[[slot,reason]]:[]
  }))
}

let asked
// {styles, reasons}. The folder is asked about once per page. An answer which
// cost no request, or none at all, is not kept.
export async function groomShelf({deps}={}){
  const tools={...runtime,...deps}
  asked??=tools.status().then(status=>{
    if(status.state==='companion')asked=undefined
    return status
  },e=>{asked=undefined;throw e})
  return {styles:groomStyles(),reasons:groomReasons(await asked)}
}

// What new strands of a slot are put into. It is taken before the first wait.
function wearing(ctx,slot,signal){
  const start=ctx.s
  const files=start.attachments
  const shared=Object.entries(groomSlots).some(([other,name])=>other!==slot&&files[name])
  // The other slots are bound to the saved skin, so the new strands are moved
  // to it as well. Alone, they get the head as it is now. gone is asked after
  // every wait, so that a late answer changes nothing.
  return {shared,kept:shared?files[groomSkin]:undefined,gone:()=>signal?.aborted||ctx.s!==start}
}

// Saves the strands and answers as wearGroom does.
async function putOn(ctx,slot,{shared,gone},{bytes,name,meta,settings:given},tools){
  const file=await tools.save(bytes,name,meta)
  if(gone())return
  const state=ctx.snapshot()
  const previous=state.look.grooms?.[slot]??{}
  const settings={...given,
    ...Object.fromEntries(handSet.flatMap(key=>previous[key]==null?[]:[[key,previous[key]]]))}
  state.attachments={...state.attachments,[groomSlots[slot]]:file}
  if(!shared)delete state.attachments[groomSkin]
  state.look={...state.look,grooms:{...state.look.grooms,[slot]:settings}}
  return {file,settings,state}
}

// The open project with this style in its slot: {file, settings, state}. state
// is a snapshot to replace the project with. Nothing when another project was
// opened in the meantime or signal was aborted. Throws the reason of a style
// which cannot be had.
export async function wearGroom(ctx,slot,style,{signal,deps}={}){
  const tools={...runtime,...deps}
  const blocked=styleBlock(style)
  if(blocked)throw Error(blocked.reason)
  const on=wearing(ctx,slot,signal),{kept,gone}=on
  const head=await headTarget(ctx,kept?{skin:async()=>decodeSkin(await tools.asset(kept.id))}:tools)
  if(gone())return
  const out=await tools.grooms({choices:{[slot]:{item:style.item}},...head,signal})
  if(gone())return
  const groom=out.grooms[slot]
  if(!groom)throw Error(out.rows.find(row=>row.part===groomParts[slot])?.reason??'The hairstyle could not be added.')
  return putOn(ctx,slot,on,{bytes:groom.bytes,name:groomFileName(style.item),meta:{epic:true},settings:groom.settings},tools)
}

// The same for a style of strands of the library, moved from the head it was
// saved on. row is that of the hair library.
export async function wearStrands(ctx,slot,row,{signal,deps}={}){
  const tools={...runtime,...deps}
  const on=wearing(ctx,slot,signal),{kept,gone}=on
  const data=await row.load(signal)
  if(gone())return
  // The scale of the head as it is shown now, also with a kept skin, so that
  // strands keep their size after the head was changed.
  const head=await headTarget(ctx,tools)
  if(gone())return
  const target=kept?decodeSkin(await tools.asset(kept.id)).map(v=>v*head.scale):head.target
  if(gone())return
  const {scale,settings}=row.strands
  const bytes=refitGroom({slot,bytes:data.groom,skin:decodeSkin(data.skin),scale,
    triangles:ctx.body.triangles??ctx.body.indices,target,to:head.scale})
  const {name,epic,packaged}=row.item
  return putOn(ctx,slot,on,{bytes,name,meta:{...epic&&{epic},...packaged&&{packaged},libraryId:row.id},
    settings:structuredClone(settings)},tools)
}

// What the worn strands of a slot are kept as in the library: the file, the skin
// which it is bound to, the scale it is shown at, and the look which is not set
// by hand.
export async function strandPair(ctx,slot,{deps}={}){
  const tools={...runtime,...deps}
  const {attachments,look}=ctx.s
  const {id,name,epic,packaged,libraryId}=attachments[groomSlots[slot]]
  const skin=attachments[groomSkin]?.id
  if(!skin)throw Error('Missing source file. Open the bundled Humanoit project to restore it.')
  const settings=Object.fromEntries(Object.entries(look.grooms?.[slot]??{}).filter(([key])=>!handSet.includes(key)))
  const pair={slot,item:{id,name,...epic&&{epic},...packaged&&{packaged}},...libraryId&&{libraryId},
    skin,settings:structuredClone(settings)}
  // From the head as it is now, which may have changed since the skin was saved.
  return {...pair,scale:(await headTarget(ctx,tools)).scale}
}
