// Reads a MetaHuman package off the main thread.
// The initial job reads the character. A separate optional job receives
// {file, garments} and returns only those items, so it can be cancelled.
// Another one receives {file, hair: {item, target, scale}}, item being the
// hairItem of the result and the others as readHairstyle takes them, and returns
// {hair: {bytes, strands, points, loose, used}}.
// In: {file}. Out: {progress} with the number of maps prepared, then
// {result, images}, {garments}, {hair} or {error}. In each job each compressed buffer
// goes to the page as {id, method, compressor, rawSize, rawHash, data, sizes}
// and comes back as {id, data, hashChecked} or {id, error, code}. A buffer
// which comes with rawHash is verified here.
import {openPackage,packageSizeRefusal} from './package.js'
import {blake3} from './blake3.js'
import {readCharacterClothing} from './clothing-source.js'
import {hairFiles,readHairstyle} from './grooms.js'
import {readMetaHumanProject,capRows,capWarnings,shortText} from './project.js'

const maxSide=4096,maxBytes=40e6
const unreadable='Could not read this package. Close other projects and try again.'
const mismatch='The unpacked data does not match its checksum.'

// The buffers of all typed arrays in a value, to move them to the page. A view
// of a part of a buffer is first replaced by its own copy.
function buffers(value,found=new Set()){
  if(!value||typeof value!=='object')return found
  for(const [key,item] of Object.entries(value)){
    if(!ArrayBuffer.isView(item)){
      buffers(item,found)
      continue
    }
    const own=item.byteLength===item.buffer.byteLength?item:(value[key]=item.slice())
    found.add(own.buffer)
  }
  return found
}

// Decoded RGBA pixels as an opaque PNG of at most 4K and 40 MB. The pixels are
// changed in place.
export async function canvasMap({data,width,height},{Canvas=OffscreenCanvas,Pixels=ImageData}={}){
  let alpha=false
  for(let i=3;i<data.length;i+=4)if(data[i]!==255){alpha=true;data[i]=255}
  // Transparent pixels would lose their color in a canvas.
  const source=new Canvas(width,height)
  source.getContext('2d').putImageData(new Pixels(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length),width,height),0,0)
  let scale=Math.min(1,maxSide/Math.max(width,height)),large=false
  try{
    for(;;){
      const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
      let target=source
      if(scale<1){
        target=new Canvas(w,h)
        const context=target.getContext('2d')
        context.imageSmoothingQuality='high'
        context.drawImage(source,0,0,w,h)
      }
      const blob=await target.convertToBlob({type:'image/png'})
      if(target!==source)target.width=target.height=1
      if(blob.size<=maxBytes||w<=1||h<=1){
        const deviation=scale<1?'reduced from '+width+'×'+height+' to '+w+'×'+h+(large?' to keep the file under 40 MB':''):undefined
        return {bytes:new Uint8Array(await blob.arrayBuffer()),width:w,height:h,alpha,deviation}
      }
      large=true
      scale/=2
    }
  }finally{source.width=source.height=1}
}

// Returns the handler of the messages from the page.
export function createReader(post,{read=readMetaHumanProject,
  encode=typeof OffscreenCanvas==='undefined'?undefined:canvasMap,hash=blake3,clothes=readCharacterClothing,
  hair={files:hairFiles,read:readHairstyle}}={}){
  const waiting=new Map()
  let next=0

  const decompress=({method,compressor,blocks,rawSize,rawHash})=>new Promise((resolve,reject)=>{
    const data=new Uint8Array(blocks.reduce((n,b)=>n+b.data.length,0))
    let p=0
    const sizes=blocks.map(b=>{
      data.set(b.data,p);p+=b.data.length
      return [b.data.length,b.rawSize]
    })
    const id=++next
    waiting.set(id,{resolve,reject,rawHash})
    post({id,method,compressor,rawSize,rawHash,data,sizes},[data.buffer])
  })

  return async message=>{
    if(message.id!==undefined){
      const pending=waiting.get(message.id)
      waiting.delete(message.id)
      if(!pending)return
      const {resolve,reject,rawHash}=pending,{data,error}=message
      if(error!==undefined)return reject(Object.assign(Error(error),{code:message.code}))
      if(!rawHash)return resolve({data,hashChecked:message.hashChecked})
      const digest=hash(data)
      if(rawHash.every((x,i)=>x===digest[i]))resolve({data,hashChecked:true})
      else reject(Error(mismatch))
      return
    }
    const {file,garments:items,hair:wanted}=message
    let prepared=0
    try{
      const refused=packageSizeRefusal(file.size)
      if(refused)return post({error:refused})
      post({progress:0})
      if(wanted){
        const {item,target,scale}=wanted
        // The package is let go before the strands are unpacked.
        const files=hair.files(openPackage(new Uint8Array(await file.arrayBuffer())),item)
        const {used}=files,made=await hair.read(files,{target,scale,decompress,hash})
        return post({hair:{...made,used}},[made.bytes.buffer])
      }
      const bytes=new Uint8Array(await file.arrayBuffer())
      const counted=encode&&(image=>{
        post({progress:++prepared})
        return encode(image)
      })
      if(items){
        if(!counted)throw Error('This browser cannot prepare the garment maps.')
        const garments=await clothes(openPackage(bytes),items,{decompress,hash,encode:counted})
        return post({garments},[...buffers(garments)])
      }
      const {result,images}=await read(bytes,{decompress,...counted&&{encode:counted}})
      result.report=capRows(result.report)
      result.warnings=capWarnings(result.warnings)
      result.cannotAssemble=shortText(result.cannotAssemble)
      // Only the maps of the project go back to the page.
      const used=new Set(Object.values(result.slots).map(slot=>slot.texture))
      const kept=Object.fromEntries(Object.entries(images).filter(([entry])=>used.has(entry)))
      const transfer=new Set(Object.values(kept).flatMap(image=>image?.bytes?[image.bytes.buffer]:[]))
      post({result,images:kept},[...transfer])
    }catch(e){
      post({error:e instanceof RangeError?unreadable:shortText(String(e?.message??e))})
    }
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  const handle=createReader((message,transfer)=>self.postMessage(message,transfer))
  self.onmessage=({data})=>handle(data)
}
