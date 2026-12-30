// Reads a MetaHuman package off the main thread.
// In: {file}. Out: {progress} with the number of maps prepared, then {result, images} or {error}.
import {packageSizeRefusal} from './package.js'
import {readMetaHumanProject,capRows,capWarnings,shortText} from './project.js'

const maxSide=4096,maxBytes=40e6
const unsupported='Compressed MetaHuman data is not supported. Choose an editable .mhpkg with uncompressed character data.'
const unreadable='Could not read this package. Close other projects and try again.'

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
  encode=typeof OffscreenCanvas==='undefined'?undefined:canvasMap}={}){
  return async ({file})=>{
    let compressed=false,prepared=0
    // A compressed map can otherwise be reported as an ordinary missing map.
    const decompress=()=>{compressed=true;throw Error(unsupported)}
    try{
      const refused=packageSizeRefusal(file.size)
      if(refused)return post({error:refused})
      post({progress:0})
      const bytes=new Uint8Array(await file.arrayBuffer())
      const counted=encode&&(image=>{
        post({progress:++prepared})
        return encode(image)
      })
      const {result,images}=await read(bytes,{decompress,...counted&&{encode:counted}})
      if(compressed)return post({error:unsupported,code:'compressed'})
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
