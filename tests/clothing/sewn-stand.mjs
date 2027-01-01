// Synthetic wearers and mesh checks shared by the sewn garment tests.
import assert from 'node:assert/strict'
import {MeshBVH} from 'three-mesh-bvh'
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Vector3} from 'three'
import {weld} from '../../src/clothing/pattern-weld.js'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'

// The measurement stand is original geometry. Resize it for other wearers.
export function wearer(height=1,width=1){
  const {body,frame,armStart}=dressForm()
  for(const a of [frame.positions,frame.joints])for(let i=0;i<a.length;i++)a[i]*=i%3===1?height:width
  return {body:{...body,anchor:frame.positions.slice()},armStart,frame:{...frame,restPositions:frame.positions.slice(),restJoints:frame.joints.slice()}}
}
export const sizes=[[1,1],[1.08,1.16],[.9,.88]]
export const distance=(p,i,j)=>Math.hypot(p[3*i]-p[3*j],p[3*i+1]-p[3*j+1],p[3*i+2]-p[3*j+2])

// Count the open loops of the sewn cloth and check that it is a manifold.
export function openings(mesh){
  const {map}=weld(mesh),edges=new Map(),next=new Map()
  for(let k=0;k<mesh.indices.length;k+=3)for(let a=0;a<3;a++){
    const i=map[mesh.indices[k+a]],j=map[mesh.indices[k+(a+1)%3]]
    assert.notEqual(i,j)
    const key=Math.min(i,j)*65536+Math.max(i,j)
    edges.set(key,(edges.get(key)??0)+1)
  }
  for(const [key,n] of edges){
    assert.ok(n<=2)
    if(n!==1)continue
    const a=Math.floor(key/65536),b=key%65536
    for(const [i,j] of [[a,b],[b,a]])next.set(i,[...next.get(i)??[],j])
  }
  let loops=0
  while(next.size){
    let i=next.keys().next().value
    do{
      const pair=next.get(i)
      assert.equal(pair.length,2)
      next.delete(i)
      i=pair.find(j=>next.has(j))
    }while(i!=null)
    loops++
  }
  return loops
}

// Lengthen one forearm by 80 mm and widen it towards the wrist.
export function longerArm(body,{restPositions:p,restJoints:j},arms,sign){
  const hand=3*body.jointNames.indexOf(sign>0?'hand_l':'hand_r')
  for(let i=arms;i<p.length;i+=3){
    if(sign*p[i]<.453)continue
    const t=Math.min(1,(sign*p[i]-.453)/.217)
    p[i]+=sign*.08*t
    p[i+1]+=(p[i+1]-j[hand+1])*.16*t
  }
  j[hand]+=sign*.08
}

// Turn the arms of the stand down about its shoulders.
export function lowerArms(body,frame,arms,degrees){
  const posed={...frame,positions:frame.positions.slice(),joints:frame.joints.slice()}
  const axis=new Vector3(0,0,1),v=new Vector3(),c=new Vector3(),joint=name=>3*body.jointNames.indexOf(name)
  for(const side of [1,-1]){
    const suffix=side>0?'_l':'_r'
    c.fromArray(frame.joints,joint('upperarm'+suffix))
    const turn=(a,i,w)=>v.fromArray(a,i).sub(c).applyAxisAngle(axis,-side*degrees*Math.PI/180*w).add(c).toArray(a,i)
    for(let i=0;i<posed.positions.length;i+=3){
      const t=Math.min(1,Math.max(0,(side*(frame.positions[i]-c.x)+.06)/.11))
      if(t&&i>=arms)turn(posed.positions,i,t*t*(3-2*t))
    }
    for(const name of ['lowerarm','hand'])turn(posed.joints,joint(name+suffix),1)
  }
  return posed
}

// Cloth edges that pass through a surface, by panel.
export const crossings=(p,mesh,surface)=>[...new Set(crossingEdges(p,mesh,surface))]
// The panel of every mesh edge that passes through the surface.
export function crossingEdges(p,mesh,surface){
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(surface.positions.slice(),3))
  g.setIndex(new BufferAttribute(surface.indices.slice(),1))
  const tree=new MeshBVH(g),ray=new Ray(),end=new Vector3(),{map}=weld(mesh),own=surface===mesh,found=[]
  for(let k=0;k<mesh.indices.length;k++){
    const i=mesh.indices[k],j=mesh.indices[k-k%3+(k+1)%3]
    if(i>j)continue
    ray.origin.fromArray(p,3*i);end.fromArray(p,3*j)
    const length=ray.origin.distanceTo(end)
    ray.direction.copy(end).sub(ray.origin).divideScalar(length)
    for(const {distance,face} of tree.raycast(ray,DoubleSide)){
      if(distance>length||own&&[face.a,face.b,face.c].some(v=>map[v]===map[i]||map[v]===map[j]))continue
      found.push(mesh.groups[mesh.panelIds[i]].id)
      break
    }
  }
  return found
}
