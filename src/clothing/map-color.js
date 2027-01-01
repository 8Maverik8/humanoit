// The main color of a garment color map times its dye, for the Layers list.
import {Color} from 'three'
import {storedMap} from './stored-maps.js'
// Read the store directly, as the shader does.
import {tx} from '../app/project-library.js'

const linear=Float64Array.from({length:256},(_,i)=>new Color().setRGB(i/255,0,0,'srgb').r)
// Maps by URI. A dropped entry ignores the read which is still running.
const maps=new Map()

const defaults={
  read:id=>tx('assets','readonly',t=>t.get(id)),
  async decode(blob){
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'})
    try{
      // The shader draws only the dye for a larger map.
      if(bitmap.width>4096||bitmap.height>4096)throw Error('Map is too large')
      const scale=Math.min(1,512/Math.max(bitmap.width,bitmap.height))
      const width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale))
      const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):
        Object.assign(document.createElement('canvas'),{width,height})
      const context=canvas.getContext('2d',{willReadFrequently:true})
      context.drawImage(bitmap,0,0,width,height)
      return context.getImageData(0,0,width,height)
    }finally{bitmap.close()}
  }
}

async function load(uri,entry,io){
  let blob
  if(uri.startsWith('data:'))blob=await (await fetch(uri)).blob()
  else{
    // A missing map may be stored later, so nothing is remembered.
    const bytes=await Promise.resolve(io.read(uri.slice(6,70))).catch(()=>null)
    if(!bytes){
      if(maps.get(uri)===entry)maps.delete(uri)
      return
    }
    blob=new Blob([bytes],{type:'image/png'})
  }
  const pixels=await io.decode(blob)
  if(maps.get(uri)!==entry)return
  entry.pixels=pixels
  for(const ready of entry.waiting)ready()
  entry.waiting.clear()
}

// Weighted texels in 16 levels a channel. The result is the linear mean of
// the heaviest bin together with its neighbours.
function mainColor({data,width,height},geometry,{rotation=0,mapScale=1}){
  const bins=new Float64Array(4*4096)
  function add(texel,weight){
    const o=4*texel
    if(data[o+3]<128)return
    const bin=4*((data[o]>>4)*256+(data[o+1]>>4)*16+(data[o+2]>>4))
    bins[bin]+=weight
    for(let c=0;c<3;c++)bins[bin+1+c]+=weight*linear[data[o+c]]
  }
  const parts=geometry?.parts?.filter(part=>part.indices.length)
  if(parts?.length){
    // The UV transform of the shader. Maps repeat and v runs from the bottom.
    const angle=rotation*Math.PI/180,cos=Math.cos(angle)*mapScale,sin=Math.sin(angle)*mapScale
    const sample=(u,v,weight)=>{
      const s=cos*u-sin*v,t=sin*u+cos*v
      const x=Math.min(width-1,Math.floor((s-Math.floor(s))*width))
      const y=Math.min(height-1,Math.floor((1-t+Math.floor(t))*height))
      add(y*width+x,weight)
    }
    for(const {positions,uv,indices} of parts){
      const u=i=>(uv?.[2*i]??positions[3*i])*.001,v=i=>(uv?.[2*i+1]??positions[3*i+1])*.001
      for(let i=0;i<indices.length;i+=3){
        const a=indices[i],b=indices[i+1],c=indices[i+2]
        const ax=u(a),ay=v(a),bx=u(b),by=v(b),cx=u(c),cy=v(c)
        const x=(ax+bx+cx)/3,y=(ay+by+cy)/3
        // Degenerate UVs still count a little.
        const weight=Math.abs((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))||1e-12
        sample(x,y,weight)
        sample((x+ax)/2,(y+ay)/2,weight)
        sample((x+bx)/2,(y+by)/2,weight)
        sample((x+cx)/2,(y+cy)/2,weight)
      }
    }
  }else for(let i=0;i<width*height;i++)add(i,1)
  let best=[0,0,0,0]
  for(let bin=0;bin<4096;bin++){
    if(!bins[4*bin])continue
    const sum=[0,0,0,0],r=bin>>8,g=bin>>4&15,b=bin&15
    for(let i=Math.max(0,r-1);i<=Math.min(15,r+1);i++)
      for(let j=Math.max(0,g-1);j<=Math.min(15,g+1);j++)
        for(let k=Math.max(0,b-1);k<=Math.min(15,b+1);k++)
          for(let c=0;c<4;c++)sum[c]+=bins[4*(i*256+j*16+k)+c]
    if(sum[0]>best[0])best=sum
  }
  return best[0]?best.slice(1).map(value=>value/best[0]):null
}

// Returns '#rrggbb' once the map has been read. Until then it starts one read,
// returns undefined and calls ready when the pixels arrive.
export function mapColor(item,ready,io=defaults){
  const material=item.regions.whole.material,uri=material.colorMap
  if(!uri||!uri.startsWith('data:')&&!storedMap('colorMap',uri))return
  let entry=maps.get(uri)
  if(!entry){
    const started=entry={waiting:new Set([ready]),colors:new WeakMap()}
    maps.set(uri,started)
    // An unreadable image stays in the cache and is not decoded again.
    load(uri,started,io).catch(error=>{
      started.failed=true
      started.waiting.clear()
      console.warn(error)
    })
    return
  }
  if(!entry.pixels){
    if(!entry.failed)entry.waiting.add(ready)
    return
  }
  try{
    // The dye is not part of the key, so a dye drag does not sample again.
    const owner=item.geometry??item,key=material.rotation+','+material.mapScale
    let cached=entry.colors.get(owner)
    if(cached?.key!==key)entry.colors.set(owner,cached={key,rgb:mainColor(entry.pixels,item.geometry,material)})
    if(cached.rgb)return '#'+new Color(material.color).multiply(new Color().fromArray(cached.rgb)).getHexString()
  }catch(error){console.warn(error)}
}

// Drops the maps which these garments no longer name.
export function keepMapColors(items){
  const named=new Set(items.map(item=>item.regions.whole.material.colorMap))
  for(const uri of maps.keys())if(!named.has(uri))maps.delete(uri)
}
