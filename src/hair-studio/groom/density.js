// The same lattice as densityGrid in locks/optics.js, so bakeStrandLight reads
// it unchanged. A voxel stores projected fiber area / voxel face area, taken
// from each segment's own diameter.
const minCell=.005        // metres, the finest lattice the hairstyles use
const maxSpanCells=96     // coarsen a long groom instead of growing the volume
const padding=2,minSize=32
// bakeStrandLight stores 128*density in a byte, which clips near 1.99. An
// imported groom can carry far more area than an editor hairstyle, so scale
// the field until all but the densest occupied voxels stay below this peak.
const targetPeak=.9,peakQuantile=.95

export function groomDensity({strands,offsets,positions,radii}){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i+=3)for(let d=0;d<3;d++){
    low[d]=Math.min(low[d],positions[i+d])
    high[d]=Math.max(high[d],positions[i+d])
  }
  const span=high.map((v,d)=>v-low[d])
  const cell=Math.max(minCell,Math.max(...span)/maxSpanCells)
  const [w,h,l]=span.map(x=>Math.max(minSize,Math.ceil(x/cell)+4+2*padding))
  const plane=w*h,data=new Float32Array(plane*l)
  const [ox,oy,oz]=low.map(v=>v-(1+padding)*cell)
  const scale=1/cell
  for(let s=0;s<strands;s++)for(let p=offsets[s]+1;p<offsets[s+1];p++){
    const k=3*p
    const x=(positions[k-3]-ox)*scale,y=(positions[k-2]-oy)*scale,z=(positions[k-1]-oz)*scale
    const dx=(positions[k]-positions[k-3])*scale,dy=(positions[k+1]-positions[k-2])*scale,dz=(positions[k+2]-positions[k-1])*scale
    const length=Math.sqrt(dx*dx+dy*dy+dz*dz),steps=Math.ceil(length)
    if(!steps)continue
    // Mean of the end radii, doubled.
    const amount=length*(radii[p-1]+radii[p])*scale/steps
    for(let n=0;n<steps;n++){
      const t=(n+.5)/steps
      const a=x+t*dx,b=y+t*dy,c=z+t*dz
      const i=(a|0)+w*(b|0)+plane*(c|0)
      const u=a-(a|0),v=b-(b|0),f=c-(c|0)
      const near=amount*(1-f),far=amount*f
      data[i]+=near*(1-u)*(1-v)
      data[i+1]+=near*u*(1-v)
      data[i+w]+=near*(1-u)*v
      data[i+w+1]+=near*u*v
      data[i+plane]+=far*(1-u)*(1-v)
      data[i+plane+1]+=far*u*(1-v)
      data[i+plane+w]+=far*(1-u)*v
      data[i+plane+w+1]+=far*u*v
    }
  }
  const occupied=data.filter(v=>v>0).sort()
  const dense=occupied[Math.floor(peakQuantile*(occupied.length-1))]
  const gain=dense>0?Math.min(1,targetPeak/dense):1
  if(gain<1)for(let i=0;i<data.length;i++)data[i]*=gain
  return {data,w,h,l,ox,oy,oz,scale,gain}
}
