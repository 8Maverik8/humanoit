import {layout} from '../conform/topology.js'
import {nativeTemplates} from './components.js'
import {converted} from './compatibility.js'
import {bitmap,textureSlots} from '../studio/overrides.js'
import {paintChart} from './paint-transfer.js'
import {transferPlan} from './texture-transfer.js'

export function paintTransferPlan(body,template,tile,size){
  // Only untagged paint predates the native tiles. Both fitted revisions
  // keep the subdivision UV rows, even when a different edge joins them.
  // Pair source and destination in that shared frame, including normals.
  const {base,headEnd,uv}=body
  const {triangles,indices}=body.chartSource??body
  const start=tile?headEnd:0,end=tile?triangles.length:headEnd
  const source=paintChart(template,triangles,start,end,tile)
  const target={indices:indices.subarray(start,end),uv:Float32Array.from(uv,(x,i)=>i%2?x:2*x-tile)}
  return transferPlan(source,target,size,4,null,{positions:base,triangles:triangles.subarray(start,end)})
}

// Colour gutters take the nearest painted texel, so smaller mips stay clean.
export function fillGutters(data,size){
  const n=size*size,queue=new Int32Array(n)
  let end=0
  for(let i=0;i<n;i++)if(data[4*i+3])queue[end++]=i
  for(let head=0;head<end;head++){
    const i=queue[head],x=i%size
    for(const j of [x?i-1:-1,x<size-1?i+1:-1,i-size,i+size]){
      if(j<0||j>=n||data[4*j+3])continue
      data[4*j]=data[4*i];data[4*j+1]=data[4*i+1];data[4*j+2]=data[4*i+2]
      data[4*j+3]=255
      queue[end++]=j
    }
  }
  return data
}

// The layout in which maps without a chart are drawn, Unreal's among them.
export const sourceTemplate=async()=>nativeTemplates?converted('layout-combined'):layout('combined')

// Keep original assets and project files intact. Publish new attachment
// references together only when every image has been saved successfully.
// slots: those to look at, all of them by default.
// least: the smallest side of a moved map. A tile can cover fewer texels of the
// new chart than of the old one, which then needs more of them.
export async function migrateTextureMaps(body,state,read,save,{fill=false,slots=textureSlots,least=512}={}){
  const pending=slots.filter(k=>state.attachments[k]&&!state.attachments[k].chart)
  if(!pending.length)return
  // Old paint is indexed by its original chart. Current OBJ templates
  // already use the destination tiles and may split quads along UV seams.
  const template=await sourceTemplate()
  const updates={}
  for(const tile of [0,1]){
    let plan,previous
    for(const slot of pending){
      if(Number(slot.startsWith('mapBody'))!==tile)continue
      const file=state.attachments[slot]
      const image=await bitmap(await read(file.id))
      const {width,height}=image
      const size=Math.max(least,Math.min(4096,Math.max(width,height)))
      const canvas=document.createElement('canvas')
      canvas.width=width;canvas.height=height
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      try{ctx.drawImage(image,0,0)}finally{image.close()}
      const {data}=ctx.getImageData(0,0,width,height)
      if(previous!==size){
        plan=paintTransferPlan(body,template,tile,size)
        previous=size
      }
      const collar=slot.startsWith('mapChest')
      const out=plan({data,size:width,height,channels:4,collar,
        normal:slot.endsWith('Normal'),directX:state.look.textureDirectX})
      // Only the skin colour maps and their darkening masks, which would leave a
      // light seam in far mips: alpha is coverage in the layers above them.
      if(slot.endsWith('Shade')||fill&&(slot==='mapFaceBaseColor'||slot==='mapBodyBaseColor'))
        fillGutters(out.data,size)
      canvas.width=canvas.height=size
      ctx.putImageData(new ImageData(new Uint8ClampedArray(out.data.buffer),size,size),0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      canvas.width=canvas.height=1
      if(!blob||blob.size>40e6)throw Error('Cannot save converted texture '+slot)
      const name=(file.name||slot).replace(/\.[^.]*$/,'')+'.png'
      updates[slot]=await save(new Uint8Array(await blob.arrayBuffer()),name,{width:size,height:size,chart:'petite-v1',collar,
        ...file.epic&&{epic:true}})
    }
  }
  Object.assign(state.attachments,updates)
}
