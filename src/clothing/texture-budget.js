// Bound the actual decoded raster, not just the compressed data URI.
export const maxMapSide=4096,maxEncodedMaps=24e6,maxDecodedMaps=256*1024*1024
const ascii=(b,i,s)=>[...s].every((c,j)=>b[i+j]===c.charCodeAt(0))
export function textureDimensions(uri){
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri)
 if(!match||uri.length>maxEncodedMaps)throw Error('Invalid or oversized garment texture.')
 const raw=atob(match[2]),b=Uint8Array.from(raw,c=>c.charCodeAt(0)),v=new DataView(b.buffer)
 let w,h
 if(match[1]==='png'&&b.length>=24&&b[0]===137&&ascii(b,1,'PNG')&&ascii(b,12,'IHDR')){
  w=v.getUint32(16);h=v.getUint32(20)
 }else if(match[1]==='jpeg'&&b[0]===255&&b[1]===216){
  for(let i=2;i+8<b.length;){
   if(b[i++]!==255)break
   while(b[i]===255)i++
   const marker=b[i++]
   if(marker===0xd9||marker===0xda)break
   if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue
   const n=v.getUint16(i)
   if(n<2||i+n>b.length)break
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&n>=7){
    h=v.getUint16(i+3);w=v.getUint16(i+5);break
   }
   i+=n
  }
 }else if(match[1]==='webp'&&b.length>=30&&ascii(b,0,'RIFF')&&ascii(b,8,'WEBP')){
  if(ascii(b,12,'VP8X')){if(b[20]&2)throw Error('Use a still garment texture.');w=1+b[24]+256*b[25]+65536*b[26];h=1+b[27]+256*b[28]+65536*b[29]}
  else if(ascii(b,12,'VP8 ')&&b[23]===157&&b[24]===1&&b[25]===42){w=v.getUint16(26,true)&16383;h=v.getUint16(28,true)&16383}
  else if(ascii(b,12,'VP8L')&&b[20]===47){const x=v.getUint32(21,true);w=1+(x&16383);h=1+((x>>>14)&16383)}
 }
 if(!w||!h||Math.max(w,h)>maxMapSide)throw Error('Invalid garment texture or dimensions above 4096 px.')
 return {width:w,height:h}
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
