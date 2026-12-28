// Which body skin to hide under a garment which is worn as it was made: what
// its author painted; without that nothing, when the cloth keeps the skin behind
// it by itself; or else what clothing-mask.js finds. Metres, triangles wound
// outward on the body. Also which halves of the built-in garment it replaces.
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {normals} from '../math/mesh.js'
import {ownSkin} from '../clothing/own-skin.js'
import {clothingMask} from './clothing-mask.js'
import {openEdges,seams} from './clothing-fit.js'

// As in clothing-mask.js.
const cover=.06,depth=.04,facing=.3,through=.02,edge=.006
const samples=[[1/3,1/3,1/3],[.9,.05,.05],[.05,.9,.05],[.05,.05,.9],[.48,.48,.04],[.04,.48,.48],[.48,.04,.48]]
// Skin outside the cloth which needs no hiding: at most this share of the
// covered skin, and this area in square metres, in the worst pose.
const shown={share:.01,area:5e-4}
// The share of the skin of the chest or the hips which a garment has to cover to
// take the place of that half of the built-in one.
const halves={top:[/^(spine_0[345]|breast|clavicle_pec)/,.25],bottom:[/^pelvis/,.4]}

const base64=a=>{
  const bytes=new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
  let text=''
  for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
  return btoa(text)
}

function tree(positions,triangles){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(
    positions instanceof Float32Array?positions:new Float32Array(positions),3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  return new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
}

function faceNormals(points,triangles,sign){
  const a=new Vector3(),b=new Vector3()
  return (f,out)=>{
    a.fromArray(points,3*triangles[3*f])
    out.fromArray(points,3*triangles[3*f+1]).sub(a)
    b.fromArray(points,3*triangles[3*f+2]).sub(a)
    return out.cross(b).normalize().multiplyScalar(sign)
  }
}

// The map of the author, one channel: 0 hides, 255 shows. It is drawn in the
// body tile of the layout template, whose origin is at the bottom left. A vertex
// on a seam of the layout is hidden only when all its copies are. Returns nothing
// when the map cannot be carried to a body of so many vertices.
export function authorHidden(map,template,count,headVertices){
  if(!map||template?.count!==count)return
  const {width,height,data}=map,{uv,vertex,tex,faces}=template
  const hide=new Uint8Array(count),show=new Uint8Array(count)
  const inside=(x,side)=>Math.min(side-1,Math.max(0,Math.floor(x*side)))
  for(const corner of faces){
    if(corner<0)continue
    const v=vertex[corner],u=uv[2*tex[corner]]-1,y=1-uv[2*tex[corner]+1]
    if(v<headVertices)continue
    if(u>=0&&data[inside(y,height)*width+inside(u,width)]<128)hide[v]=1
    else show[v]=1
  }
  const bits=new Uint8Array(Math.ceil(count/8))
  let found=0
  for(let v=0;v<count;v++)if(hide[v]&&!show[v]){bits[v>>3]|=1<<(v&7);found++}
  if(found)return {count,bits:base64(bits)}
}

// The skin vertices which the cloth covers in the rest pose, whichever side it
// turns to them, and the sign which turns the normals of its outermost layer away
// from the body.
function coverage({garment,fitted,model}){
  const {triangles,restPositions}=model,count=restPositions.length/3
  const cloth=garment.triangles,points=fitted.positions
  const rest=Float32Array.from(restPositions),skinNormals=normals(rest,triangles)
  const restCloth=tree(points,cloth),restNormal=faceNormals(points,cloth,1)
  const p=new Vector3(),n=new Vector3(),side=new Vector3(),ray=new Ray()
  // The skin around each vertex, so that no layer of cloth counts for more
  // because it has more triangles.
  const areas=new Float64Array(count)
  for(let f=0;f<triangles.length;f+=3){
    p.fromArray(rest,3*triangles[f])
    n.fromArray(rest,3*triangles[f+1]).sub(p)
    const area=n.cross(side.fromArray(rest,3*triangles[f+2]).sub(p)).length()/6
    for(let k=0;k<3;k++)areas[triangles[f+k]]+=area
  }
  const under=new Uint8Array(count),up=new Vector3()
  const hits=(way,far)=>{
    ray.origin.copy(p)
    ray.direction.copy(up).multiplyScalar(way)
    return restCloth.raycast(ray,DoubleSide,0,far)
  }
  const across=hit=>restNormal(hit.faceIndex,n).dot(up)
  const covers=hit=>Math.abs(across(hit))>facing
  let vote=0
  for(const v of new Set(triangles)){
    p.fromArray(rest,3*v)
    up.fromArray(skinNormals,3*v)
    const before=hits(1,cover),behind=before.some(covers)?null:hits(-1,depth)
    under[v]=!behind||behind.some(covers)
    if(!under[v])continue
    // The last cloth along the normal: the farthest before the skin, else the
    // nearest behind it.
    let outer=null
    for(const hit of before)if(!outer||hit.distance>outer.distance)outer=hit
    if(!outer)for(const hit of behind)if(!outer||hit.distance<outer.distance)outer=hit
    vote+=areas[v]*across(outer)
  }
  return {under,sign:vote<0?-1:1}
}

// top, bottom, both or none, by the area of the covered skin.
function category({model:{jointNames,triangles,restPositions,skin:{offsets,jointIds,weights}}},under){
  const joint=v=>{
    let most=offsets[v]
    for(let h=most+1;h<offsets[v+1];h++)if(weights[h]>weights[most])most=h
    return jointNames[jointIds[most]]
  }
  const corners=[new Vector3(),new Vector3(),new Vector3()]
  const [top,bottom]=Object.values(halves).map(([name,least])=>{
    let all=0,covered=0
    for(let f=0;f<triangles.length;f+=3){
      const three=[triangles[f],triangles[f+1],triangles[f+2]]
      if(!three.every(v=>name.test(joint(v))))continue
      corners.forEach((c,k)=>c.fromArray(restPositions,3*three[k]))
      const [a,b,c]=corners
      const area=b.sub(a).cross(c.sub(a)).length()/2
      all+=area
      if(three.every(v=>under[v]))covered+=area
    }
    return all>0&&covered>=least*all
  })
  return top?bottom?'both':'top':bottom?'bottom':'none'
}

// Whether a point lies within the band along one of the lines.
function nearLines(points,lines){
  const cell=.02,key=(x,y,z)=>x+','+y+','+z,cells=new Map()
  for(const [i,j] of lines){
    const a=new Vector3().fromArray(points,3*i),ab=new Vector3().fromArray(points,3*j).sub(a)
    const line={a,ab,length:ab.lengthSq()}
    const [lo,hi]=[[Math.min,-edge],[Math.max,edge]].map(([pick,by])=>
      [0,1,2].map(k=>Math.floor((pick(points[3*i+k],points[3*j+k])+by)/cell)))
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
      const k=key(x,y,z)
      if(!cells.has(k))cells.set(k,[])
      cells.get(k).push(line)
    }
  }
  const to=new Vector3()
  return p=>(cells.get(key(Math.floor(p.x/cell),Math.floor(p.y/cell),Math.floor(p.z/cell)))??[])
    .some(({a,ab,length})=>{
      to.subVectors(p,a)
      const along=length?Math.min(1,Math.max(0,to.dot(ab)/length)):0
      return to.addScaledVector(ab,-along).length()<=edge
    })
}

// Whether in every pose hardly any covered skin lies outside the cloth. A point
// of it does when no cloth lies before it along the normal of the skin and cloth
// which faces the same way lies behind it, away from the edges where the cloth
// ends. A lining which faces the body does not count.
function keepsSkin({garment,fitted,model,headVertices,poses},{under,sign}){
  const {triangles}=model,cloth=garment.triangles,points=fitted.positions
  const covered=[]
  for(let f=0;f<triangles.length;f+=3){
    const three=[triangles[f],triangles[f+1],triangles[f+2]]
    if(three.every(v=>v>=headVertices&&under[v]))covered.push(three)
  }
  // Seams are sewn, so their edges are no ends of the cloth.
  const first=new Map()
  garment.meshVertex.forEach((id,s)=>{if(!first.has(id))first.set(id,s)})
  const single=Uint32Array.from(cloth,s=>first.get(garment.meshVertex[s]))
  const border=openEdges(single,seams(points,single))
  const {joints,bindJoints,influences,indices,weights}=fitted.skin
  const move=ownSkin(model,{version:1,joints,bindJoints,influences,indices:base64(indices),
    weights:base64(Uint16Array.from(weights,w=>Math.round(65535*w)))},points.length/3)
  const corners=[new Vector3(),new Vector3(),new Vector3()]
  const p=new Vector3(),n=new Vector3(),m=new Vector3(),side=new Vector3(),ray=new Ray()
  return poses.every(pose=>{
    const shirt=move({...pose,restRotations:model.restRotations},points,new Float32Array(points.length))
    const clothTree=tree(shirt,cloth),clothNormal=faceNormals(shirt,cloth,sign),onEdge=nearLines(shirt,border)
    let all=0,out=0
    for(const three of covered){
      corners.forEach((c,k)=>c.fromArray(pose.positions,3*three[k]))
      m.subVectors(corners[1],corners[0]).cross(side.subVectors(corners[2],corners[0]))
      const area=m.length()/2
      m.normalize()
      all+=area
      for(const share of samples){
        p.set(0,0,0)
        share.forEach((w,k)=>p.addScaledVector(corners[k],w))
        ray.origin.copy(p)
        ray.direction.copy(m)
        if(clothTree.raycastFirst(ray,DoubleSide,0,cover))continue
        ray.direction.negate()
        const [behind]=clothTree.raycast(ray,DoubleSide,0,through)
          .filter(hit=>clothNormal(hit.faceIndex,n).dot(m)>facing).sort((a,b)=>a.distance-b.distance)
        if(behind&&!onEdge(behind.point))out+=area/samples.length
      }
    }
    return out<=shown.area&&out<=shown.share*all
  })
}

// input: what clothingMask takes, the map of the author or null and the layout
// template of the body. Returns {mask,category}: mask as clothingMask gives it,
// empty when nothing is to be hidden and none of it was computed.
export function outfitSkin({authorMask,template,...input},compute=clothingMask){
  const found=coverage(input)
  const hidden=authorHidden(authorMask,template,input.model.restPositions.length/3,input.headVertices)
  return {category:category(input,found.under),
    mask:hidden?{hidden}:keepsSkin(input,found)?{}:compute(input)}
}
