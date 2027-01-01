import {Box3} from 'three'
import {bodyColliders} from '../clothing/cloth-contact.js'
import {isPullover,surfaceFamily} from '../clothing/definitions.js'
import {createLayerRegistry} from '../clothing/garment-layers.js'
import {solveSettledContact} from '../clothing/tailored.js'
import {topology} from '../math/mesh.js'

// Standing sections run before NeDO replaces the pullovers and patterns.
// Defer a tailored layer when either its own surface or a lower one will
// change. Other garments keep the ordinary section pass.
export function previewContactPlan(items){
  const deferred=new Set()
  let lower=false,replaced=false,pattern=false,dependsOnPattern=false
  for(let i=items.length-1;i>=0;i--){
    const item=items[i],family=surfaceFamily(item)
    if(item.visible===false||family==='jewelry')continue
    const pullover=isPullover(item.type)
    if(lower&&family==='tailored'&&(pullover||replaced)){
      deferred.add(item.id)
      if(pattern)dependsOnPattern=true
    }
    lower=true
    if(item.pattern)pattern=true
    if(pullover||item.pattern)replaced=true
  }
  return {deferred,dependsOnPattern}
}

// Keep a stable backing array per panel so the same BVHs and seam topology
// can be refitted through the loop. The cut is only needed during this pass.
function panels(layout,ignored){
  const last=layout.meshes.findLastIndex(m=>m.contactRest)
  return layout.meshes.slice(0,last+1).map(mesh=>{
    const {id,index,count,contactRest}=mesh
    if(ignored.has(id))return null
    if(contactRest){
      if(contactRest.length!==count*3)throw Error('Garment cut changed during motion.')
      delete mesh.contactRest
    }
    return {ownerId:id,indices:index,positions:new Float32Array(count*3),geometryVersion:0,
      bounds:new Box3(),visible:true,provides:true,receives:!!contactRest,restPositions:contactRest,
      topology:contactRest?topology(count,index):undefined}
  })
}

// The encoder stores mesh slots in dressing order. Publish each corrected
// surface before solving the next, including when two pullovers overlap.
// Never run this on playback or a restored loop.
export function previewContactPass({body,items},layouts,fps){
  if(!layouts.some(l=>l.meshes.some(m=>m.contactRest)))return
  // Match garmentStack. A rigid accessory in the same layout must not
  // inflate a sleeve just because another garment is draped underneath.
  const ignored=new Set(items.filter(i=>i.visible===false||surfaceFamily(i)==='jewelry').map(i=>i.id))
  const stacks=layouts.map(l=>panels(l,ignored)),motion={contactFps:fps}
  const registry=createLayerRegistry(motion)
  const skin={triangles:body.triangles},frame={positions:new Float32Array(body.anchor.length)}
  return ({id,positions},k)=>{
    const stack=stacks[id]
    if(!stack.length)return
    motion.contactFrame=k
    registry.beginFrame()
    // Avoid a body refit on every sample when the layers are far apart.
    let tree
    function skinFor(){
      if(tree)return tree
      frame.positions.set(positions[0].subarray(0,frame.positions.length))
      return tree=bodyColliders(skin,frame)[0].tree
    }
    // Advance up to the next sewn pattern. A coat has to see the
    // corrected sweater below it, and an outer knit needs the coat's
    // solved surface. Each sample slot enters the stack at most once.
    let next=0
    return (stop=stack.length)=>{
      while(next<stop&&next<stack.length){
        const j=next++
        const panel=stack[j]
        if(!panel)continue
        const p=positions[6+j]
        if(p.length!==panel.positions.length)throw Error('Garment layout changed during motion.')
        panel.positions.set(p)
        panel.geometryVersion++
        panel.bounds.setFromArray(p)
        if(panel.receives){
          solveSettledContact(panel,registry,skinFor,motion)
          p.set(panel.positions)
          panel.bounds.setFromArray(p)
        }
        registry.register([panel])
      }
    }
  }
}
