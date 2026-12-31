// Contrast-separated HDR light probe. Connected bright regions are emitters
// for the shadow approximation; remaining radiance is ambient fill.
// Cache spherical first moments, not image pixels or projected shadow maps.
import {DataUtils,HalfFloatType} from 'three'
import {environmentTexture} from './environment-texture.js'

export const lightProbeVersion=2,lightProbeWidth=1024
const maxRegions=64,maxCells=128
export const shadowQuality={off:{samples:0},low:{samples:4},
  medium:{samples:8},high:{samples:16},ultra:{samples:64}}
const luminance=(r,g,b)=>.2126*r+.7152*g+.0722*b
const finite=v=>Number.isFinite(v)?Math.max(0,v):0
const round=v=>Number(v.toPrecision(7))

export function validLightProbe(probe){
  if(!probe||probe.version!==lightProbeVersion||!Array.isArray(probe.regions)||probe.regions.length>maxRegions||
    !Array.isArray(probe.ambient)||probe.ambient.length>maxCells)return false
  let energy=0,count=0
  for(const group of [probe.ambient,...probe.regions]){
    if(!Array.isArray(group)||group!==probe.ambient&&!group.length)return false
    if(group!==probe.ambient&&(count+=group.length)>maxCells)return false
    for(const row of group){
      if(!Array.isArray(row)||row.length!==4||row.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1.00001))return false
      const [e,x,y,z]=row
      if(e<=0||Math.hypot(x,y,z)>e+1e-6)return false
      energy+=e
    }
  }
  return energy===0||Math.abs(energy-1)<1e-5
}

export function extractLightProbe(original){
  const source=environmentTexture(original,lightProbeWidth)
  try{
    const {width:w,height:h,data}=source.image,n=w*h
    const decode=source.type===HalfFloatType?DataUtils.fromHalfFloat:v=>v
    const radiance=new Float32Array(n),energy=new Float64Array(n)
    const lat=new Float64Array(h),vertical=new Float64Array(h),solid=new Float64Array(h)
    const cos=new Float64Array(w),sin=new Float64Array(w)
    for(let x=0;x<w;x++){
      const lon=2*Math.PI*((x+.5)/w-.5)
      cos[x]=Math.cos(lon);sin[x]=Math.sin(lon)
    }
    for(let y=0;y<h;y++){
      const v=source.flipY?1-(y+.5)/h:(y+.5)/h,phi=Math.PI*(v-.5)
      lat[y]=Math.cos(phi);vertical[y]=Math.sin(phi)
      solid[y]=Math.cos(Math.PI*y/h)-Math.cos(Math.PI*(y+1)/h)
    }
    let total=0,peak=0
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const p=y*w+x,i=p*4
      const l=radiance[p]=luminance(finite(decode(data[i])),finite(decode(data[i+1])),finite(decode(data[i+2])))
      peak=Math.max(peak,l);total+=energy[p]=l*solid[y]
    }
    if(!total)return {version:lightProbeVersion,regions:[],ambient:[]}
    // Relative contrast avoids dependence on exposure or HDR units. Broad
    // uniformly bright fields are diffuse, not an arbitrary grid of lights.
    // The peak floor rejects tiny numerical noise in otherwise black HDRs.
    const sorted=radiance.slice().sort()
    const threshold=Math.max(4*sorted[Math.floor(n*.5)],2*sorted[Math.floor(n*.9)],peak*1e-5)
    // 8-connected components with longitude wrapping (the panorama seam).
    const labels=new Int32Array(n),queue=new Int32Array(n),components=[]
    for(let start=0;start<n;start++){
      if(labels[start]||radiance[start]<=threshold)continue
      const id=components.length+1
      let size=1,sum=0;queue[0]=start;labels[start]=id
      for(let head=0;head<size;head++){
        const p=queue[head],x=p%w,y=Math.floor(p/w);sum+=energy[p]
        for(let dy=-1;dy<=1;dy++){
          const yy=y+dy;if(yy<0||yy>=h)continue
          for(let dx=-1;dx<=1;dx++){
            if(!dx&&!dy)continue
            const q=yy*w+(x+dx+w)%w
            if(!labels[q]&&radiance[q]>threshold){labels[q]=id;queue[size++]=q}
          }
        }
      }
      components.push({id,sum})
    }
    // Ignore negligible speckles. Omitted regions remain in the ambient
    // denominator, so reducing the quality never boosts the other sources.
    const selected=components.filter(c=>c.sum>=total*.001).sort((a,b)=>b.sum-a.sum).slice(0,maxRegions)
    const ids=new Map(selected.map((c,i)=>[c.id,i]))
    const ambient=new Map()
    let regions=selected.map(()=>new Map())
    const add=(map,key,e,x,y,z)=>{
      let a=map.get(key);if(!a){a=[0,0,0,0];map.set(key,a)}
      a[0]+=e;a[1]+=e*x;a[2]+=e*y;a[3]+=e*z
    }
    // Ambient quadrature is independent of bright regions. 16x8 cells give
    // exact upper/lower hemisphere separation at neutral pitch; calibrated
    // pitch/roll approximate horizon clipping with the stored cell moments.
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const p=y*w+x,e=energy[p]/total
      if(!e)continue
      const k=ids.get(labels[p]),dx=lat[y]*cos[x],dy=vertical[y],dz=lat[y]*sin[x]
      if(k===undefined)add(ambient,Math.floor(y*8/h)*16+Math.floor(x*16/w),e,dx,dy,dz)
      else add(regions[k],Math.floor(y*16/h)*32+Math.floor(x*32/w),e,dx,dy,dz)
    }
    // A bounded cache permits broad sources and many distinct emitters.
    // Coarsen angular cells only when needed; never merge distinct regions.
    for(let width=32;regions.reduce((n,r)=>n+r.size,0)>maxCells&&width>1;width/=2){
      const next=width/2
      regions=regions.map(map=>{
        const result=new Map()
        for(const [key,row] of map){
          const bin=Math.floor(Math.floor(key/width)/2)*next+Math.floor((key%width)/2)
          const a=result.get(bin)??[0,0,0,0]
          for(let i=0;i<4;i++)a[i]+=row[i]
          result.set(bin,a)
        }
        return result
      })
    }
    const rows=map=>[...map.values()].map(row=>row.map(round))
    const probe={version:lightProbeVersion,regions:regions.map(rows),ambient:rows(ambient)}
    if(!validLightProbe(probe))throw Error('Invalid HDR light probe.')
    return probe
  }finally{if(source!==original)source.dispose()}
}

// The sampling matrix maps world -> panorama; transpose it for panorama ->
// world. For a cell, max(0, moment.y) is its horizontal ground irradiance.
// Normalize by ALL ground irradiance (including the unshadowed diffuse fill).
export function groundLightSamples(probe,count,matrix){
  if(!validLightProbe(probe)||![4,8,16,64].includes(count))return []
  const m=matrix?.elements
  const project=([e,a,b,c])=>{
    const [x,y,z]=m?[m[0]*a+m[1]*b+m[2]*c,m[3]*a+m[4]*b+m[5]*c,m[6]*a+m[7]*b+m[8]*c]:[a,b,c]
    return {x,y,z,e,w:Math.max(0,y)}
  }
  let total=probe.ambient.reduce((n,row)=>n+project(row).w,0)
  const samples=[]
  for(const region of probe.regions){
    let weight=0,x=0,y=0,z=0
    for(const row of region){
      const v=project(row)
      if(!v.w)continue
      weight+=v.w
      x+=v.w*v.x/v.e;y+=v.w*v.y/v.e;z+=v.w*v.z/v.e
    }
    total+=weight
    const length=Math.hypot(x,y,z)
    if(weight>0&&length>1e-12)samples.push({direction:[x/length,y/length,z/length],weight,spread:Math.acos(Math.min(1,length/weight))})
  }
  return total>0?samples.sort((a,b)=>b.weight-a.weight).slice(0,count).map(s=>({...s,weight:s.weight/total})):[]
}
