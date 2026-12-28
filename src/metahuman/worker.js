// Reads a MetaHuman package off the main thread.
// In: {file, accept, decompress}. accept lists the kinds of package the page can
// take, ['Character'] without it. Out: {progress} with the number of maps
// prepared, then {result, images, garments} for a character, {clothing} for
// outfit clothing, or {error, code}. garments has one entry for every item of
// clothing which the character carries, see readCharacterClothing. With decompress, each compressed
// buffer goes to the page as {id, method, compressor, rawSize, rawHash, data,
// sizes} and comes back as {id, data, hashChecked} or {id, error}. A buffer
// which comes with rawHash is verified here. A buffer of a picture or of the
// clothing of a character is sent with optional: true, and whatever happens to
// it costs only that.
//
// The second job reads shared textures of the user's Unreal. In: {textures:
// [{id, name, bytes}], decompress}. Out: {textures:[{id, payload, format,
// width, height, bytes}]}, bytes being a PNG, or {error, code}. Compressed
// buffers are handled as above.
//
// The third job bakes the maps of the mouth, the skin or the body colour. In:
// {bake:'mouth' or 'skin', numbers, geometry, cavities, decompress}, or what
// bakeBody of epic-body.js takes with bake:'body'. It asks for one texture at a
// time as {need:name} and gets {provided:name, bytes} or {provided:name,
// error}. Out: {baked, used, tile, cavityChosen, shade} or {error, code}, used
// naming what was read so that the page can say whether it is the listed one and
// shade what of the darkening of the skin was not taken.
import {blake3} from './blake3.js'
import {openPackage} from './package.js'
import {readClothing,readCharacterClothing} from './clothing-source.js'
import {readMetaHumanProject,mapSlots,cavitySlots} from './project.js'
import {readSharedTexture} from './texture.js'
import {bakeMouth} from './epic-mouth.js'
import {bakeSkin} from './epic-skin.js'
import {bakeBody,toneWanted} from './epic-body.js'
import {readItemPictures} from './item-pictures.js'
import {linearPng} from '../platform/linear-png.js'

const maxText=300,maxSide=4096,maxBytes=40e6
const noDecompressor='No decompressor is available.'
const unreadable='Could not read this package. Close other projects and try again.'
const mismatch='The unpacked data does not match its checksum.'
// Names from the file can be very long.
const short=v=>typeof v==='string'&&v.length>maxText?v.slice(0,maxText):v
const shortRow=row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,short(v)]))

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

// The colors of decoded pixels as an exact PNG: no canvas, which would round 16
// bit values and may convert colors. Alpha is left out.
function exactPng({data,width,height,channels,depth}){
  if(channels===1)return linearPng(data,width,height,1)
  const rgb=new (depth===16?Uint16Array:Uint8Array)(width*height*3)
  for(let i=0,j=0;i<data.length;i+=channels){
    rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2]
  }
  return linearPng(rgb,width,height,3)
}

// The pixels of a PNG which is opaque, so that a canvas keeps them.
async function canvasPixels(bytes){
  const image=await createImageBitmap(new Blob([bytes]),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  const canvas=new OffscreenCanvas(image.width,image.height),context=canvas.getContext('2d',{willReadFrequently:true})
  context.drawImage(image,0,0)
  image.close()
  const {data,width,height}=context.getImageData(0,0,canvas.width,canvas.height)
  canvas.width=canvas.height=1
  return {data,width,height,channels:4,depth:8}
}

// One job of the bake. load asks the page for a file of the content folder.
async function bake(message,{ask,decompress,hash,decodePng,progress}){
  const used=[]
  const load=async name=>{
    const bytes=await ask(name)
    const asset=name.slice(name.lastIndexOf('/')+1,-'.uasset'.length)
    const image=await readSharedTexture(bytes,{name:asset,decompress,hash})
    const {payload,format,width,height}=image
    used.push({name,payload,format,width,height})
    return image
  }
  if(message.bake==='mouth'){
    const textures={}
    for(const [key,name] of Object.entries(message.numbers.textures)){
      textures[key]=await load(name)
      progress()
    }
    return {baked:bakeMouth(message.numbers.numbers,textures),used}
  }
  if(message.bake==='body')return {baked:await bakeBody(message,{load,decode:decodePng,progress}),used}
  const cavity=async tile=>{
    const png=message.cavities[tile==='head'?'face':'body']
    return png&&decodePng(png)
  }
  const {maps,tile,cavityChosen,shade}=await bakeSkin(message.numbers,message.geometry,{load,cavity,progress})
  return {baked:maps,tile,cavityChosen,shade,used}
}

// Returns the handler of the messages from the page.
export function createReader(post,{read=readMetaHumanProject,clothing=readClothing,
  encode=typeof OffscreenCanvas==='undefined'?undefined:canvasMap,hash=blake3,decodePng=canvasPixels,
  pictures=readItemPictures,clothes=readCharacterClothing}={}){
  const waiting=new Map(),asked=new Map()
  let next=0

  const ask=name=>new Promise((resolve,reject)=>{
    asked.set(name,{resolve,reject})
    post({need:name})
  })

  const request=({method,compressor,blocks,rawSize,rawHash},optional)=>new Promise((resolve,reject)=>{
    const data=new Uint8Array(blocks.reduce((n,b)=>n+b.data.length,0))
    let p=0
    const sizes=blocks.map(b=>{
      data.set(b.data,p);p+=b.data.length
      return [b.data.length,b.rawSize]
    })
    const id=++next
    waiting.set(id,{resolve,reject,rawHash})
    post({id,method,compressor,rawSize,rawHash,data,sizes,...optional&&{optional}},[data.buffer])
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
    if(message.provided!==undefined){
      const pending=asked.get(message.provided)
      asked.delete(message.provided)
      if(!pending)return
      return message.error===undefined?pending.resolve(message.bytes):pending.reject(Error(message.error))
    }
    let missing=false,prepared=0,outfit=false
    const decompress=message.decompress?input=>request(input):()=>{missing=true;throw Error(noDecompressor)}
    try{
      if(message.bake){
        const out=await bake(message,{ask,decompress,hash,decodePng,progress:()=>post({progress:++prepared})})
        return post(out,Object.values(out.baked).map(map=>map.bytes.buffer))
      }
      if(message.textures){
        const textures=[]
        for(const {id,name,bytes} of message.textures){
          const image=await readSharedTexture(bytes,{name,decompress,hash})
          const {payload,format,width,height}=image
          textures.push({id,payload,format,width,height,bytes:exactPng(image)})
        }
        return post({textures},textures.map(texture=>texture.bytes.buffer))
      }
      post({progress:0})
      const bytes=new Uint8Array(await message.file.arrayBuffer())
      const counted=encode&&(image=>{
        post({progress:++prepared})
        return encode(image)
      })
      if(message.accept?.includes('OutfitClothing')){
        const pkg=openPackage(bytes,{kinds:message.accept})
        if(pkg.kind==='OutfitClothing'){
          outfit=true
          const garment=await clothing(pkg,{decompress,hash,encode:counted})
          // A map which could not be unpacked is only a report row in there.
          if(missing)return post({error:noDecompressor,code:'decompressor'})
          if(pkg.others.length)garment.report.push({part:'other assets',read:'unread',use:'not-applied',
            source:pkg.others.join(', ').slice(0,200),reason:pkg.others.length+' further assets are not read.'})
          return post({clothing:garment},[...buffers(garment)])
        }
      }
      const {result,images}=await read(bytes,{decompress,...counted&&{encode:counted}})
      // A package without compressed data opens without a decompressor.
      if(missing)return post({error:noDecompressor,code:'decompressor'})
      result.report=result.report.map(shortRow)
      result.warnings=result.warnings.map(short)
      result.cannotAssemble=short(result.cannotAssemble)
      // A busy or missing decompressor costs one wait at most.
      let refused=message.decompress?null:Object.assign(Error(noDecompressor),{code:'decompressor'})
      const spare=async input=>{
        if(refused)throw refused
        try{return await request(input,true)}
        catch(e){
          // Without the code it is this buffer which failed, the next may do.
          if(e.code==='decompressor')refused=e
          throw e
        }
      }
      try{result.pictures=await pictures(bytes,result.report,{decompress:spare})}
      catch{/* A character needs no pictures. */}
      // The clothing which the package carries. It costs the character nothing.
      const wanted=result.garmentItems??[]
      delete result.garmentItems
      let garments=[]
      if(wanted.length)try{
        garments=await clothes(openPackage(bytes),wanted,{decompress:spare,hash,encode:counted})
      }catch(e){
        const reason=e instanceof RangeError?unreadable:short(String(e?.message??e))
        garments=wanted.map(({slot,item})=>({item,slot,reason}))
      }
      // Only the maps of the project go back to the page.
      // The chest map too, when the tone of the body starts from it.
      const placed={...mapSlots,...cavitySlots,...toneWanted(result)&&{Chest_Basecolor:true}}
      const used=new Set(Object.keys(placed).map(slot=>result.slots[slot]?.texture))
      const kept=Object.fromEntries(Object.entries(images).filter(([entry])=>used.has(entry)))
      for(const group of Object.values(result.synthesized))
        for(const slot of Object.keys(group))if(!Object.hasOwn(placed,slot))delete group[slot]
      post({result,images:kept,garments},[...buffers({images:kept,garments})])
    }catch(e){
      if((message.textures||message.bake||outfit)&&missing)return post({error:noDecompressor,code:'decompressor'})
      post({error:e instanceof RangeError?unreadable:short(String(e?.message??e))})
    }
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  const handle=createReader((message,transfer)=>self.postMessage(message,transfer))
  self.onmessage=({data})=>handle(data)
}
