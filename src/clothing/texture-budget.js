import {dataImageHeader} from '../platform/image-header.js'
// Bound the actual decoded raster, not just the compressed data URI.
export const maxMapSide=4096,maxEncodedMaps=24e6,maxDecodedMaps=256*1024*1024
export function textureDimensions(uri){
  try{
    const {width,height}=dataImageHeader(uri,{maxEncoded:maxEncodedMaps,maxBytes:Math.ceil(maxEncodedMaps/4)*3,maxSide:maxMapSide,maxPixels:maxMapSide**2})
    return {width,height}
  }catch{throw Error('Invalid garment texture or dimensions above 4096 px.')}
}
export function rgbaMipBytes(w,h){
 let bytes=0
 for(;;){bytes+=4*w*h;if(w===1&&h===1)return bytes;w=Math.max(1,w>>1);h=Math.max(1,h>>1)}
}
export function decodedTextureBudget(){
 const images=new Map(),resources=new Set()
 let bytes=0
 function check(uri){
  if(!images.has(uri))images.set(uri,textureDimensions(uri))
  return images.get(uri)
 }
 function material(m){
  for(const [key,uri] of Object.entries(m)){
   if(typeof uri!=='string'||!uri.startsWith('data:image/'))continue
   const {width,height}=check(uri)
   // Match shader cache color/data variants; conservatively reserve both
   // opacity variants because the same texture can become a rigid cutout.
   const roles=key==='colorMap'||key==='emissionMap'?['color']:key==='opacityMap'?['data','cutout']:['data']
   for(const role of roles){
    const id=role+':'+uri
    if(resources.has(id))continue
    resources.add(id);bytes+=rgbaMipBytes(width,height)
    if(bytes>maxDecodedMaps)throw Error('Garment textures exceed the decoded project budget (256 MiB RGBA mip chains).')
   }
  }
 }
 return {check,material,get bytes(){return bytes}}
}
