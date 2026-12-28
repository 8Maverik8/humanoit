import * as T from 'three'
import {lightFibers,updateFiberFrame,fiberState} from '../../portrait/fiber-light.js'
import {groomVisibility} from '../../portrait/fiber-visibility.js'
import {groomDefaults} from './render.js'

// Imported brows shade the skin through the facial hair shadow. It reads the
// strands as paired ribbons, which never draw: one degenerate triangle.
function outline(at,positions,radii){
  for(let p=0,k=0,v=0;p<radii.length;p++,k+=3,v+=6){
    at[v]=positions[k]-radii[p]
    at[v+3]=positions[k]+radii[p]
    at[v+1]=at[v+4]=positions[k+1]
    at[v+2]=at[v+5]=positions[k+2]
  }
  return at
}

export function groomCaster({strands,points,offsets,positions,radii}){
  const at=outline(new Float32Array(6*points),positions,radii),normal=new Float32Array(6*points)
  const uv=new Float32Array(4*points),color=new Float32Array(8*points)
  for(let s=0;s<strands;s++){
    const root=offsets[s],tip=offsets[s+1]-1
    for(let p=root;p<=tip;p++)for(let side=0;side<2;side++){
      const v=2*p+side
      normal[3*v+2]=1
      uv.set([side,(p-root)/(tip-root)],2*v)
      // Black. The fourth channel scales the width.
      color[4*v+3]=1
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(at,3))
  geometry.setAttribute('normal',new T.BufferAttribute(normal,3))
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2))
  geometry.setAttribute('color',new T.BufferAttribute(color,4))
  geometry.setIndex([0,0,0])
  // A spot key is aimed from here.
  geometry.computeBoundingSphere()
  const mesh=updateFiberFrame(lightFibers(new T.Mesh(geometry),{},'brow'))
  mesh.name='Imported brow shadow'
  mesh.userData.portraitPreview=true
  mesh.frustumCulled=false
  mesh.castShadow=mesh.receiveShadow=false
  mesh.raycast=()=>{}
  mesh.visible=false

  function update(look,settings){
    const {shadow,width}={...groomDefaults,...settings}
    lightFibers(mesh,{...look,[groomVisibility]:{shadowOnly:true}},'brow')
    // Set after lightFibers, which resets it. The ribbons hold the source
    // radii, so the width counts here, once.
    // The fiber shadow layer switches this off with the native hair.
    const off=look[groomVisibility]?.shadow===false
    const strength=fiberState(mesh).fiberRoot.value=off?0:shadow*.01*width*.01
    mesh.visible=strength>0
  }
  // The same strands elsewhere. The receiver reads centres from the frame.
  function move(next){
    const {position}=geometry.attributes
    outline(position.array,next,radii)
    position.needsUpdate=true
    updateFiberFrame(mesh)
    geometry.computeBoundingSphere()
  }
  function dispose(){
    mesh.removeFromParent()
    geometry.dispose()
    mesh.material.dispose()
  }
  return {mesh,update,move,dispose}
}
