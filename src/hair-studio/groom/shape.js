// Length and density of loaded strands, as new arrays beside the source ones,
// which are views on the file bytes and are never written.
import {maxStrands,maxPoints} from './format.js'

const hash=(s,salt)=>(Math.imul(s+1,salt)>>>0)/4294967296
// Seed per strand, stable across loads.
export const strandSeed=i=>hash(i,2654435761)

function spread(x){
  x=(x|x<<16)&0x30000ff
  x=(x|x<<8)&0x300f00f
  x=(x|x<<4)&0x30c30c3
  return (x|x<<2)&0x9249249
}

// All strands, in the order of their roots along a space filling curve.
export function curveOrder({strands,offsets,positions}){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let s=0;s<strands;s++)for(let d=0;d<3;d++){
    const v=positions[3*offsets[s]+d]
    low[d]=Math.min(low[d],v)
    high[d]=Math.max(high[d],v)
  }
  const size=Math.max(...high.map((v,d)=>v-low[d]))||1
  const keys=new Float64Array(strands)
  for(let s=0;s<strands;s++)for(let d=0;d<3;d++)
    keys[s]+=spread((positions[3*offsets[s]+d]-low[d])/size*1023|0)*(1<<d)
  return Uint32Array.from({length:strands},(_,i)=>i).sort((a,b)=>keys[a]-keys[b]||a-b)
}

// Ranks by the place on the curve, so that every share is even over the head.
const rank=i=>(i*.6180339887498949)%1
// An added strand lies between its parent and one of the strands beside it on
// the curve, the closest at these shares of their lengths. It leaves its parent
// by at most reach metres.
const beside=8,fractions=[0,.33,.66,1],reach=.002

// length and density are percent. At 100 of both the source itself is returned.
export function shapeGroom(source,{length=100,density=100}={}){
  if(length===100&&density===100)return source
  const {strands,offsets,positions,radii,group,colors}=source
  // The arc length from the root at every point.
  const arcs=new Float64Array(radii.length)
  for(let s=0;s<strands;s++)for(let p=offsets[s]+1;p<offsets[s+1];p++){
    const k=3*p
    arcs[p]=arcs[p-1]+Math.hypot(positions[k]-positions[k-3],positions[k+1]-positions[k-2],positions[k+2]-positions[k-1])
  }
  const total=s=>arcs[offsets[s+1]-1]

  // Where each strand ends. The longest are cut first, to about one length, and
  // each differs, so no step shows. Near the full length the cut fades out.
  const ends=new Float64Array(strands),l=length/100
  for(let s=0;s<strands;s++)ends[s]=total(s)
  if(l<1){
    const longest=ends.slice().sort()[Math.floor(.98*(strands-1))],ease=Math.min(1,(1-l)/.1)
    for(let s=0;s<strands;s++){
      const L=ends[s],cut=l*longest*(1-.12*hash(s,2246822519))
      if(L>cut)ends[s]=L-.9*ease*(L-cut)
    }
  }
  // The points of a strand which stay before its end, the root among them.
  function before(s){
    let p=offsets[s]+1
    while(p<offsets[s+1]&&arcs[p]<ends[s]-1e-6)p++
    return p-offsets[s]
  }

  // Position and radius at the arc a of strand s, into out. Returns the source
  // point at or before a.
  function place(s,a,out){
    let p=offsets[s],high=offsets[s+1]-1
    if(arcs[high]<=a)p=high
    else while(high-p>1){
      const mid=p+high>>1
      if(arcs[mid]<=a)p=mid
      else high=mid
    }
    const q=Math.min(p+1,offsets[s+1]-1),span=arcs[q]-arcs[p]
    const f=span>0?Math.min(1,Math.max(0,(a-arcs[p])/span)):0
    for(let d=0;d<3;d++)out[d]=positions[3*p+d]+f*(positions[3*q+d]-positions[3*p+d])
    out[3]=radii[p]+f*(radii[q]-radii[p])
    return p
  }
  const spot=new Float64Array(4),other=new Float64Array(4)

  const order=curveOrder(source)
  const keep=new Uint8Array(strands),share=density/100
  order.forEach((s,i)=>{if(rank(i)<share)keep[s]=1})
  let count=0,points=0,limited=false
  for(let s=0;s<strands;s++)if(keep[s]){
    count++
    points+=ends[s]===total(s)?offsets[s+1]-offsets[s]:before(s)+1
  }

  // The strand beside place i on the curve which the added one leans to. One
  // with the same path is of no use.
  const own=fractions.map(()=>new Float64Array(4))
  function neighbour(i){
    const s=order[i]
    fractions.forEach((t,n)=>place(s,t*total(s),own[n]))
    let best,closest=Infinity
    for(let k=1;k<=beside;k++)for(const j of [i-k,i+k]){
      if(j<0||j>=strands)continue
      let worst=0
      for(let n=0;n<fractions.length;n++){
        place(order[j],fractions[n]*total(order[j]),other)
        worst=Math.max(worst,Math.hypot(other[0]-own[n][0],other[1]-own[n][1],other[2]-own[n][2]))
      }
      if(worst>=1e-6&&worst<closest){closest=worst;best=order[j]}
    }
    return best
  }
  const parents=new Uint32Array(strands),mates=new Uint32Array(strands)
  let added=0
  if(share>1){
    const places=Uint32Array.from({length:strands},(_,i)=>i).filter(i=>rank(i)<share-1).sort((a,b)=>rank(a)-rank(b))
    for(const i of places){
      const mate=neighbour(i)
      if(mate===undefined)continue
      const n=before(order[i])+1
      // As many as the file format holds, the lowest ranks first.
      if(count+1>maxStrands||points+n>=maxPoints){limited=true;break}
      parents[added]=order[i]
      mates[added++]=mate
      count++
      points+=n
    }
  }

  const result={strands:count,points,segments:points-count,offsets:new Uint32Array(count+1),
    positions:new Float32Array(3*points),radii:new Float32Array(points),group:new Uint16Array(count),
    colors:colors?new Uint8Array(3*points):null,seeds:new Float32Array(count),share:count/strands,limited}
  let strand=0,at=0
  // One point of a cut or added strand, at the arc a. p is the source point
  // there, if there is one. The tip stays as thin as it was.
  function point(s,a,p,mate,weight){
    if(p===undefined)p=place(s,a,spot)
    else{
      for(let d=0;d<3;d++)spot[d]=positions[3*p+d]
      spot[3]=radii[p]
    }
    let radius=spot[3]
    const L=total(s),end=ends[s]
    if(end<L){
      place(s,a*L/end,other)
      radius=Math.min(radius,other[3])
    }
    if(mate!==undefined){
      place(mate,L>0?a/L*total(mate):0,other)
      const x=weight*(other[0]-spot[0]),y=weight*(other[1]-spot[1]),z=weight*(other[2]-spot[2])
      const move=Math.hypot(x,y,z),k=move>reach?reach/move:1
      spot[0]+=k*x
      spot[1]+=k*y
      spot[2]+=k*z
    }
    for(let d=0;d<3;d++)result.positions[3*at+d]=spot[d]
    result.radii[at]=radius
    if(colors)for(let d=0;d<3;d++)result.colors[3*at+d]=colors[3*p+d]
    at++
  }
  function write(s,seed,mate){
    const from=offsets[s],to=offsets[s+1]
    if(mate===undefined&&ends[s]===total(s)){
      result.positions.set(positions.subarray(3*from,3*to),3*at)
      result.radii.set(radii.subarray(from,to),at)
      if(colors)result.colors.set(colors.subarray(3*from,3*to),3*at)
      at+=to-from
    }else{
      const weight=.25+.5*hash(s,1597334677),stop=from+before(s)
      for(let p=from;p<stop;p++)point(s,arcs[p],p,mate,weight)
      point(s,ends[s],undefined,mate,weight)
    }
    result.group[strand]=group[s]
    result.seeds[strand]=seed
    result.offsets[++strand]=at
  }
  for(let s=0;s<strands;s++)if(keep[s])write(s,strandSeed(s))
  for(let i=0;i<added;i++)write(parents[i],strandSeed(strands+parents[i]),mates[i])
  return result
}
