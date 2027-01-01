import * as T from 'three'
import {decodeGroom} from './format.js'
import {groomView} from './render.js'
import {groomSlots} from './project.js'
import {skinSurface} from './bind.js'
import {localSkin} from './skin.js'

// Imported grooms live in the portrait group and follow the skull with it.
// With a reference skin, each strand also follows its place on the live one.
export function importedGrooms(parent,body){
  const root=new T.Group()
  root.name='Imported grooms'
  parent.add(root)
  const loaded=new Map()
  const triangles=body?.triangles??body?.indices
  let skinId,reference,local,surface
  function release(slot){
    loaded.get(slot)?.view.dispose()
    loaded.delete(slot)
  }
  function attach(slot,id,bytes){
    if(!Object.hasOwn(groomSlots,slot))throw Error('Unknown groom slot')
    // Build the replacement first. A bad file leaves the current groom.
    const view=bytes?groomView(decodeGroom(bytes)):null
    release(slot)
    if(view){
      root.add(view.mesh)
      loaded.set(slot,{id,view})
    }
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
    }
  }
  // Move the shown grooms onto the live skin. matrix is the portrait group's.
  // A hair volume is rebuilt only while the shape is settled.
  function follow(positions,matrix,settled=false){
    if(!reference||!triangles)return
    let current
    for(const entry of loaded.values()){
      const {view}=entry
      if(!view.mesh.visible)continue
      current??=localSkin(positions,matrix,local)
      surface??=skinSurface(reference,triangles)
      entry.binding??=surface.bind(view.groom)
      if(entry.binding.apply(current,view.positions))view.moved(entry.binding.atRest)
      if(settled)view.shade()
    }
  }
  function update(look,{hair=false}={}){
    for(const [slot,{view}] of loaded){
      view.mesh.visible=!!hair
      if(hair)view.update(look,look.grooms?.[slot])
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
    view:slot=>loaded.get(slot)?.view}
}
