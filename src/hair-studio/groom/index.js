import * as T from 'three'
import {decodeGroom} from './format.js'
import {groomView} from './render.js'
import {groomSlots} from './project.js'
import {groomCaster} from './shadow.js'
import {skinSurface} from './bind.js'
import {localSkin} from './skin.js'
import {shapeGroom} from './shape.js'

// Imported grooms live in the portrait group and follow the skull with it.
// With a reference skin, each strand also follows its place on the live one.
export function importedGrooms(parent,face,body){
  const root=new T.Group()
  root.name='Imported grooms'
  parent.add(root)
  const loaded=new Map()
  const triangles=body?.triangles??body?.indices
  let skinId,reference,local,surface
  function release(slot){
    const current=loaded.get(slot)
    current?.view.dispose()
    current?.caster?.dispose()
    loaded.delete(slot)
  }
  // Only hair changes its length and density. source keeps the file's strands.
  const shape=(slot,source,settings)=>slot==='hair'?shapeGroom(source,settings):source
  const shaping=({length=100,density=100}={})=>({length,density})
  function attach(slot,id,bytes,settings){
    if(!Object.hasOwn(groomSlots,slot))throw Error('Unknown groom slot')
    // Build the replacement first. A bad file leaves the current groom.
    const source=bytes?decodeGroom(bytes):null
    const view=source?groomView(shape(slot,source,settings)):null
    let caster
    // The face receiver gathers its shadow casters from the face.
    try{if(view&&face&&slot==='brows')caster=groomCaster(source)}
    catch(error){view.dispose();throw error}
    release(slot)
    if(view){
      root.add(view.mesh)
      if(caster)face.add(caster.mesh)
      loaded.set(slot,{id,source,...shaping(settings),view,caster})
    }
  }
  // Build the hair anew where its length or density changed. A failure keeps the
  // current view and reaches the edit which asked for it.
  function reshape(settings){
    const entry=loaded.get('hair')
    if(!entry)return
    const {length,density}=shaping(settings)
    if(length===entry.length&&density===entry.density)return
    const view=groomView(shapeGroom(entry.source,{length,density}))
    entry.view.dispose()
    root.add(view.mesh)
    loaded.set('hair',{...entry,length,density,view,binding:undefined})
  }
  // The decoded reference skin, or nothing. A change binds every groom anew.
  function setSkin(id,positions){
    if(id===skinId)return
    skinId=id
    reference=positions??undefined
    local=reference&&new Float32Array(reference.length)
    surface=undefined
    for(const entry of loaded.values()){
      entry.binding=undefined
      entry.view.reset()
      entry.caster?.move(entry.view.positions)
    }
  }
  // Move the shown grooms onto the live skin. matrix is the portrait group's.
  // A hair volume is rebuilt only while the shape is settled.
  function follow(positions,matrix,settled=false){
    if(!reference||!triangles)return
    let current
    for(const [slot,entry] of loaded){
      const {view,caster}=entry
      if(!view.mesh.visible)continue
      current??=localSkin(positions,matrix,local)
      surface??=skinSurface(reference,triangles)
      entry.binding??=surface.bind(view.groom)
      if(entry.binding.apply(current,view.positions)){
        view.moved(entry.binding.atRest)
        caster?.move(view.positions)
      }
      if(settled||slot!=='hair')view.shade()
    }
  }
  function update(look,{hair=false,face=false}={}){
    // Before the loop, which must not see its own entries replaced.
    reshape(look.grooms?.hair)
    for(const [slot,{view,caster}] of loaded){
      view.mesh.visible=!!(slot==='hair'?hair:face)
      if(view.mesh.visible){
        view.update(look,look.grooms?.[slot])
        caster?.update(look,look.grooms?.[slot])
      }else if(caster)caster.mesh.visible=false
    }
  }
  function dispose(){
    for(const slot of [...loaded.keys()])release(slot)
    reference=local=surface=skinId=undefined
    root.removeFromParent()
  }
  return {attach,setSkin,follow,update,dispose,
    get skinId(){return skinId},
    has:slot=>loaded.has(slot),
    id:slot=>loaded.get(slot)?.id,
    view:slot=>loaded.get(slot)?.view,
    // The strands of a slot as they would be with these settings.
    shaped(slot,settings){
      const entry=loaded.get(slot)
      return entry&&shape(slot,entry.source,settings)
    },
    get stats(){return Object.fromEntries([...loaded].map(([slot,{view}])=>[slot,view.stats]))}}
}
