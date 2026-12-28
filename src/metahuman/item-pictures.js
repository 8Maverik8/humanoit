// The pictures of the clothing which a package holds, as small JPEG data URLs by
// the item path of the report. A picture which cannot be read is left out.
import {openPackage} from './package.js'
import {readPackage,readProperties} from './uasset.js'
import {locate,unpack} from './read.js'
import {textureInfo,decodeTexture} from './texture.js'
import {clothingPart} from './report.js'

const maxItems=12,maxSource=300,maxSide=1024,maxBytes=4*2**20,pictureSide=160
const check=ok=>{if(!ok)throw Error('No picture')}

// [width, height] of the frame header of a JPEG, which may name another size
// than the asset does. It is read before the picture is decoded.
function jpegSize(data){
  if(data[0]!==255||data[1]!==216)return
  for(let i=2;i+9<=data.length&&data[i]===255;){
    const marker=data[i+1]
    // A byte which only fills the space before a marker.
    if(marker===255){i++;continue}
    // SOF0 to SOF15. C4, C8 and CC are other segments.
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))
      return [data[i+7]<<8|data[i+8],data[i+5]<<8|data[i+6]]
    // The picture data starts here.
    if(marker===0xda)return
    i+=2+(data[i+2]<<8|data[i+3])
  }
}

// jpeg, or the RGBA pixels of data.
async function drawJpeg({jpeg,data,width,height}){
  const image=await createImageBitmap(jpeg?new Blob([jpeg],{type:'image/jpeg'}):
    new ImageData(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length),width,height))
  const scale=Math.min(1,pictureSide/Math.max(image.width,image.height))
  const canvas=new OffscreenCanvas(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  const blob=await canvas.convertToBlob({type:'image/jpeg',quality:.8})
  const bytes=new Uint8Array(await blob.arrayBuffer())
  return 'data:image/jpeg;base64,'+btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(''))
}

// report: the rows of readMetaHuman. decompress: see compressed.js.
export async function readItemPictures(bytes,report,{decompress,draw=drawJpeg}={}){
  const sources=[...new Set(report.filter(row=>clothingPart.test(row.part)&&row.source?.startsWith('/')&&
    row.source.length<=maxSource).map(row=>row.source))].slice(0,maxItems)
  const pictures={}
  if(!sources.length)return pictures
  const archive=openPackage(bytes)
  const names=new Map(Array.from(archive.files.keys(),name=>[name.toLowerCase(),name]))
  // The export of this class in the file of an engine path.
  const open=(path,cls)=>{
    const {entry}=locate(archive.folder,names,path)
    check(entry)
    const file=readPackage(archive.read(entry))
    const item=file.exports.find(e=>e.cls===cls)
    check(item)
    return {file,values:readProperties(file,item).values}
  }
  for(const source of sources)try{
    const path=open(source,'MetaHumanWardrobeItem').values.ThumbnailImage
    check(typeof path==='string')
    const {file,values}=open(path,'Texture2D')
    const info=textureInfo(values),{width,height}=info
    check(width>0&&height>0&&width<=maxSide&&height<=maxSide&&file.trailer.size===1)
    const [[id,{rawSize}]]=file.trailer
    check(rawSize<=maxBytes)
    const {data}=await unpack(file,{id,size:rawSize,flags:0},decompress)
    if(info.compression==='TSCF_JPEG'){
      const size=jpegSize(data)
      check(size?.every(side=>side>0&&side<=maxSide))
      pictures[source]=await draw({jpeg:data})
    }else{
      const pixels=decodeTexture(info,data)
      // The alpha of a thumbnail is not part of the picture.
      for(let i=3;i<pixels.length;i+=4)pixels[i]=255
      pictures[source]=await draw({data:pixels,width,height})
    }
  }catch{/* The window shows the icon. */}
  return pictures
}
