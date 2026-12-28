// Portable form of imported grooms for glTF and OBJ: an even share of the
// strands as flat ribbons and, for hair, a thin copy of the skin below which
// carries the density of all of them. Any glTF 2.0 viewer can draw both.
import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../head/archive.js'
import {attachFibers} from '../../studio/fiber-export.js'
import {curveOrder,strandSeed} from './shape.js'

const names={hair:'Imported hair',brows:'Imported brows',lashes:'Imported lashes'}
const maxStrands=12000,maxWidening=2.2
// Segments of one set: at least these, one per 12 mm of its long strands, and
// within a budget for the whole set.
const baseSegments={hair:2,brows:3,lashes:4}
const segmentLength=.012,maxSegments=12,segmentBudget=60000
// Beyond this the budget would cut long hair into coarse bends. Such a set
// gets every segment and wider ribbons, to keep its volume.
const longStrand=.06,longWidening=2.9
// Expression shifts under 0.05 mm are dropped. Hair moves with its root only.
const still=.00005**2
const motions={hair:{turn:false,still},brows:{still},lashes:{still}}
// Surface roughness for glTF, as the baked hair cards have it. The strand
// setting is a share of fiber shine. The layer under them stays matte.
const ribbonRoughness=.55
// The density map. Points near the skin count fully, then fade out, and only
// near their own root, so long hair does not paint the neck or the ears.
const mapSize=1024,mapGrowth=6,mapMargin=.01
const fullHeight=.006,noHeight=.012,rootReach=.03,capLift=.00025

const clamp=v=>Math.min(1,Math.max(0,v))
// Every n-th root along that curve: an even share of the whole set.
export function pickStrands(groom,count=maxStrands){
  const {strands}=groom
  if(strands<=count)return Uint32Array.from({length:strands},(_,i)=>i)
  const order=curveOrder(groom)
  return Uint32Array.from({length:count},(_,i)=>order[Math.floor((i+.5)*strands/count)])
}

const distance=(p,a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2])

function strandLength(offsets,points,s){
  let length=0
  for(let p=offsets[s]+1;p<offsets[s+1];p++)length+=distance(points,p,p-1)
  return length
}

function ribbonShape(slot,{offsets},points,chosen){
  const lengths=Float64Array.from(chosen,s=>strandLength(offsets,points,s)).sort()
  const long=lengths[Math.floor(.9*(lengths.length-1))]
  const wanted=Math.min(maxSegments,Math.max(baseSegments[slot],Math.ceil(long/segmentLength)))
  const full=long>longStrand
  return {segments:full?wanted:Math.max(1,Math.min(wanted,Math.floor(segmentBudget/chosen.length))),
    widest:full?longWidening:maxWidening}
}

// A groom with more or fewer strands than its file keeps that difference also
// where a limit of the widening would hide it.
const fill=({share=1})=>Math.sqrt(share)
const widened=(groom,count,widest)=>Math.min(widest*fill(groom),Math.sqrt(groom.strands/count))

function dataMap(pixels,width,height){
  const map=new T.DataTexture(pixels,width,height)
  map.colorSpace=T.SRGBColorSpace
  map.magFilter=T.LinearFilter
  map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// Linear color of a point, as the strand shader gets it.
function pigment(view){
  const {tint,fileTint}=view.mesh.material.uniforms
  const {colors}=view.groom
  if(colors&&fileTint?.value){
    const color=new T.Color()
    const linear=Float64Array.from({length:256},(_,i)=>color.setRGB(i/255,0,0,T.SRGBColorSpace).r)
    return (s,p,out)=>{for(let d=0;d<3;d++)out[d]=linear[colors[3*p+d]]}
  }
  return (s,p,out)=>{
    const value=.72+.56*(view.groom.seeds?.[s]??strandSeed(s))
    out[0]=tint.value.r*value
    out[1]=tint.value.g*value
    out[2]=tint.value.b*value
  }
}

// The head triangles of the exported skin.
function headSkin(geometry,body){
  const index=geometry.index.array,list=[]
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2]
    if(body.baseIndex[a]<HEAD&&body.baseIndex[b]<HEAD&&body.baseIndex[c]<HEAD)list.push(a,b,c)
  }
  if(!list.length)throw Error('No head surface for the imported strands.')
  const faces=Uint32Array.from(list)
  const surface=new T.BufferGeometry()
  surface.setAttribute('position',geometry.attributes.position)
  surface.setIndex(new T.BufferAttribute(faces,1))
  // Indirect keeps the triangle order, which faceIndex refers to.
  const bvh=new MeshBVH(surface,{indirect:true})
  const position=geometry.attributes.position
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),bary=a.clone(),hit={}
  // The nearest place within reach: its triangle, weights, position and
  // distance. The search prunes by boxes only, so check what it returns.
  function locate(point,reach=Infinity){
    if(!bvh.closestPointToPoint(point,hit,0,reach)||hit.distance>reach)return
    const f=3*hit.faceIndex
    a.fromBufferAttribute(position,faces[f])
    b.fromBufferAttribute(position,faces[f+1])
    c.fromBufferAttribute(position,faces[f+2])
    // A collapsed triangle has no coordinates. Any corner is its place.
    if(!T.Triangle.getBarycoord(hit.point,a,b,c,bary))bary.set(1,0,0)
    return {face:f,bary,point:hit.point,distance:hit.distance}
  }
  return {faces,locate}
}

// Where the root of each strand lies on the skin, and the skin normal there.
function rootPlaces(skin,geometry,points,offsets,chosen){
  const normals=geometry.attributes.normal,point=new T.Vector3(),corner=point.clone()
  return Array.from(chosen,s=>{
    const hit=skin.locate(point.fromArray(points,3*offsets[s]))
    const indices=[0,1,2].map(i=>skin.faces[hit.face+i]),weights=hit.bary.toArray()
    const out=new T.Vector3()
    for(let i=0;i<3;i++)out.addScaledVector(corner.fromBufferAttribute(normals,indices[i]),weights[i])
    return {indices,weights,out:out.normalize()}
  })
}

// Two vertices per row. A root keeps one skin normal for the whole strand, and
// both windings share it, so neither side of a ribbon turns dark.
function ribbons(view,skin,geometry,points,chosen,{segments,widest},both){
  const {offsets,radii}=view.groom
  const widening=widened(view.groom,chosen.length,widest)
  const width=view.mesh.material.uniforms.widthScale.value*widening
  const shade=pigment(view)
  const rows=segments+1,vertices=2*rows*chosen.length
  const position=new Float32Array(3*vertices),normal=new Float32Array(3*vertices)
  const color=new Uint16Array(4*vertices)
  const corners=(both?12:6)*segments*chosen.length
  const index=vertices<=65535?new Uint16Array(corners):new Uint32Array(corners)
  const bindings=[]
  const path=Array.from({length:rows},()=>new T.Vector3())
  const radius=new Float64Array(rows),paint=new Float64Array(3*rows),from=[0,0,0],to=[0,0,0]
  const along=new T.Vector3(),side=along.clone(),last=along.clone(),other=along.clone()
  const roots=rootPlaces(skin,geometry,points,offsets,chosen)
  let v=0,k=0
  for(const [n,s] of chosen.entries()){
    const first=offsets[s],end=offsets[s+1]
    const arc=[0]
    for(let p=first+1;p<end;p++)arc.push(arc.at(-1)+distance(points,p,p-1))
    // Resample at equal steps along the strand.
    for(let j=0,i=1;j<rows;j++){
      const at=j/segments*arc.at(-1)
      while(i<arc.length-1&&arc[i]<at)i++
      const f=clamp((at-arc[i-1])/(arc[i]-arc[i-1]||1)),p=first+i
      path[j].fromArray(points,3*p-3).lerp(other.fromArray(points,3*p),f)
      radius[j]=radii[p-1]*(1-f)+radii[p]*f
      shade(s,p-1,from)
      shade(s,p,to)
      for(let d=0;d<3;d++)paint[3*j+d]=from[d]*(1-f)+to[d]*f
    }
    const {indices,weights,out}=roots[n]
    bindings.push({indices,weights})
    for(let j=0;j<rows;j++){
      along.subVectors(path[Math.min(segments,j+1)],path[Math.max(0,j-1)]).normalize()
      last.copy(side)
      side.crossVectors(along,out)
      // A strand along the normal has no side of its own.
      if(side.lengthSq()<.04){
        if(j)side.copy(last).addScaledVector(along,-last.dot(along))
        else side.crossVectors(along,other.set(Math.sin(s*2.4),Math.cos(s*2.4),.3))
        if(side.lengthSq()<1e-12)
          side.crossVectors(out,other.set(Math.abs(out.x)<.9?1:0,Math.abs(out.x)<.9?0:1,0))
      }
      side.normalize()
      if(j&&side.dot(last)<0)side.negate()
      for(const edge of [-1,1]){
        other.copy(path[j]).addScaledVector(side,edge*radius[j]*width).toArray(position,3*v)
        out.toArray(normal,3*v)
        for(let d=0;d<3;d++)color[4*v+d]=Math.round(65535*clamp(paint[3*j+d]))
        color[4*v+3]=65535
        v++
      }
      if(!j)continue
      const q=v-4
      index.set([q,q+1,q+2,q+1,q+3,q+2],k)
      k+=6
      if(both){
        index.set([q,q+2,q+1,q+1,q+2,q+3],k)
        k+=6
      }
    }
  }
  const result=new T.BufferGeometry()
  result.setAttribute('position',new T.BufferAttribute(position,3))
  result.setAttribute('normal',new T.BufferAttribute(normal,3))
  result.setAttribute('color',new T.BufferAttribute(color,4,true))
  result.setIndex(new T.BufferAttribute(index,1))
  return {geometry:result,bindings,stride:2*rows}
}

// The area of the triangle corners which lies in the texel at x,y.
function texelArea(corners,x,y){
  let polygon=corners
  for(const [d,edge,sign] of [[0,x,1],[0,x+1,-1],[1,y,1],[1,y+1,-1]]){
    const cut=[]
    polygon.forEach((a,i)=>{
      const b=polygon[(i+1)%polygon.length]
      const u=sign*(a[d]-edge),v=sign*(b[d]-edge)
      if(u>=0)cut.push(a)
      if(u*v<0)cut.push([a[0]+(b[0]-a[0])*u/(u-v),a[1]+(b[1]-a[1])*u/(u-v)])
    })
    polygon=cut
  }
  return Math.abs(polygon.reduce((sum,a,i)=>{
    const b=polygon[(i+1)%polygon.length]
    return sum+a[0]*b[1]-b[0]*a[1]
  },0))/2
}

// Adds the share of each texel which the triangle covers.
function cover(area,W,H,corners,det){
  const turn=Math.sign(det)
  const edges=corners.map(([ax,ay],i)=>{
    const [bx,by]=corners[(i+1)%3]
    return [ax,ay,-turn*(by-ay),turn*(bx-ax)]
  })
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1])
  for(let Y=Math.max(0,Math.floor(Math.min(...ys)));Y<Math.min(H,Math.max(...ys));Y++)
    for(let X=Math.max(0,Math.floor(Math.min(...xs)));X<Math.min(W,Math.max(...xs));X++){
      let whole=true,outside=false
      for(const [ax,ay,dx,dy] of edges){
        const value=dx*(X-ax)+dy*(Y-ay)
        whole&&=value+Math.min(0,dx)+Math.min(0,dy)>=0
        outside||=value+Math.max(0,dx)+Math.max(0,dy)<=0
      }
      if(!outside)area[Y*W+X]+=whole?1:texelArea(corners,X,Y)
    }
}

// Strands painted just past a chart edge, and the area there, belong to the
// chart texel beside it. Then each depth is per covered area.
function evenEdges(depth,area,valid,W,H){
  const beside=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]
  // Whole texels stay exact, and overlapping charts count once.
  for(let i=0;i<W*H;i++)if(area[i]>1-1e-6)area[i]=1
  for(let i=0;i<W*H;i++){
    if(valid[i]||!(depth[i]||area[i]))continue
    const x=i%W,y=i/W|0
    const to=beside.find(([dx,dy])=>x+dx>=0&&x+dx<W&&y+dy>=0&&y+dy<H&&valid[i+dy*W+dx])
    if(to){
      const j=i+to[1]*W+to[0]
      depth[j]+=depth[i]
      area[j]+=area[i]
    }
    depth[i]=0
  }
  for(let i=0;i<W*H;i++)if(valid[i]&&area[i]>0)depth[i]/=area[i]
}

// The skin under the hair with a map of the area which all strands cover.
function densityCap(view,skin,geometry,points){
  const {strands,offsets,radii}=view.groom
  const {faces}=skin
  const uv=geometry.attributes.uv.array,position=geometry.attributes.position
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),point=a.clone()
  // Atlas area per surface area of each head triangle.
  const scaleAt=new Float64Array(faces.length/3)
  for(let f=0;f<faces.length;f+=3){
    const [i,j,k]=[faces[f],faces[f+1],faces[f+2]]
    a.fromBufferAttribute(position,i)
    b.fromBufferAttribute(position,j).sub(a)
    c.fromBufferAttribute(position,k).sub(a)
    const area=b.cross(c).length()
    const flat=Math.abs((uv[2*j]-uv[2*i])*(uv[2*k+1]-uv[2*i+1])-(uv[2*k]-uv[2*i])*(uv[2*j+1]-uv[2*i+1]))
    scaleAt[f/3]=area>0?flat/area:0
  }
  function place(p,reach){
    const hit=skin.locate(p,reach)
    if(!hit)return
    const {face,bary}=hit
    const [i,j,k]=[faces[face],faces[face+1],faces[face+2]]
    return {u:bary.x*uv[2*i]+bary.y*uv[2*j]+bary.z*uv[2*k],v:bary.x*uv[2*i+1]+bary.y*uv[2*j+1]+bary.z*uv[2*k+1],
      scale:scaleAt[face/3],distance:hit.distance,point:hit.point}
  }
  const total=points.length/3
  const at=new Float64Array(2*total),scales=new Float64Array(total),weight=new Float64Array(total)
  const found=new Uint8Array(total)
  const low=[Infinity,Infinity],high=[-Infinity,-Infinity],root=new T.Vector3()
  function keep(p,hit){
    found[p]=1
    at[2*p]=hit.u
    at[2*p+1]=hit.v
    scales[p]=hit.scale
  }
  for(let s=0;s<strands;s++)for(let p=offsets[s];p<offsets[s+1];p++){
    const first=p===offsets[s]
    point.fromArray(points,3*p)
    // A painted point is near the skin, and its place near the root's place.
    // Farther from there nothing is painted, so nothing is searched.
    if(!first&&point.distanceTo(root)>rootReach+noHeight)continue
    const hit=place(point,first?Infinity:noHeight)
    if(!hit)continue
    if(first)root.copy(hit.point)
    keep(p,hit)
    weight[p]=root.distanceTo(hit.point)>rootReach?0:clamp((noHeight-hit.distance)/(noHeight-fullHeight))
    if(!weight[p])continue
    for(let d=0;d<2;d++){
      low[d]=Math.min(low[d],at[2*p+d])
      high[d]=Math.max(high[d],at[2*p+d])
    }
  }
  if(!(high[0]>=low[0]))return
  const origin=low.map(v=>v-mapMargin),span=high.map((v,d)=>v-low[d]+2*mapMargin)
  const texels=mapSize/Math.max(...span)
  const [W,H]=span.map(v=>Math.min(mapSize,4*Math.ceil(v*texels/4)))
  const depth=new Float64Array(W*H),mean=[0,0,0],from=[0,0,0],to=[0,0,0]
  const width=view.mesh.material.uniforms.widthScale.value
  const shade=pigment(view)
  let covered=0
  for(let s=0;s<strands;s++)for(let p=offsets[s]+1;p<offsets[s+1];p++){
    const q=p-1
    if(!(weight[p]||weight[q]))continue
    const length=distance(points,p,q),area=length*(radii[p]+radii[q])*width
    // The other end of a painted segment may still need its place. It paints
    // nothing by itself, but the segment runs towards it over the atlas.
    for(const i of [q,p])if(!found[i])keep(i,place(point.fromArray(points,3*i)))
    const x=(at[2*q]-origin[0])*texels,y=(at[2*q+1]-origin[1])*texels
    const dx=(at[2*p]-origin[0])*texels-x,dy=(at[2*p+1]-origin[1])*texels-y
    const drawn=Math.hypot(dx,dy),expected=length*Math.sqrt((scales[p]+scales[q])/2)*texels
    // Much longer on the atlas than on the head: the segment crosses a seam.
    // Follow the surface instead of a line over the atlas.
    const seam=drawn>1.5*expected+2
    const steps=Math.max(1,Math.ceil(2*(seam?expected:drawn)))
    shade(s,q,from)
    shade(s,p,to)
    for(let n=0;n<steps;n++){
      const e=(n+.5)/steps,w=weight[q]*(1-e)+weight[p]*e
      if(!w)continue
      let X=x+dx*e,Y=y+dy*e,scale=scales[q]*(1-e)+scales[p]*e
      if(seam){
        const hit=place(point.fromArray(points,3*q).lerp(a.fromArray(points,3*p),e),noHeight)
        if(!hit)continue
        X=(hit.u-origin[0])*texels
        Y=(hit.v-origin[1])*texels
        scale=hit.scale
      }
      X=Math.floor(X)
      Y=Math.floor(Y)
      if(X<0||Y<0||X>=W||Y>=H)continue
      const amount=area*w/steps
      depth[Y*W+X]+=amount*scale*texels*texels
      for(let d=0;d<3;d++)mean[d]+=amount*(from[d]*(1-e)+to[d]*e)
      covered+=amount
    }
  }
  if(!covered)return

  // Mark the texels of the head's charts, and how much of each they cover.
  const valid=new Uint8Array(W*H),area=new Float64Array(W*H),charts=[]
  for(let f=0;f<faces.length;f+=3){
    const ids=[faces[f],faces[f+1],faces[f+2]]
    const corners=ids.map(i=>[(uv[2*i]-origin[0])*texels,(uv[2*i+1]-origin[1])*texels])
    // Texel centres lie at whole numbers here.
    const [p,q,r]=corners.map(([x,y])=>[x-.5,y-.5])
    const det=(q[0]-p[0])*(r[1]-p[1])-(r[0]-p[0])*(q[1]-p[1])
    if(!det)continue
    cover(area,W,H,corners,det)
    const centres=[]
    for(let Y=Math.max(0,Math.ceil(Math.min(p[1],q[1],r[1])));Y<=Math.min(H-1,Math.max(p[1],q[1],r[1]));Y++)
      for(let X=Math.max(0,Math.ceil(Math.min(p[0],q[0],r[0])));X<=Math.min(W-1,Math.max(p[0],q[0],r[0]));X++){
        const s=((X-p[0])*(r[1]-p[1])-(r[0]-p[0])*(Y-p[1]))/det,t=((q[0]-p[0])*(Y-p[1])-(X-p[0])*(q[1]-p[1]))/det
        if(s<-1e-6||t<-1e-6||s+t>1+1e-6)continue
        valid[Y*W+X]=1
        centres.push(Y*W+X)
      }
    if(centres.length)charts.push({ids,centres})
  }
  evenEdges(depth,area,valid,W,H)
  // Keep the triangles with hair.
  const used=new Map(),index=[]
  for(const {ids,centres} of charts){
    if(!centres.some(i=>depth[i]>.01))continue
    for(const i of ids){
      if(!used.has(i))used.set(i,used.size)
      index.push(used.get(i))
    }
  }
  if(!index.length)return
  // Grow the map past each chart, so filtering does not show its edge.
  for(let round=0;round<mapGrowth;round++){
    const grown=[]
    for(let i=0;i<W*H;i++){
      if(valid[i])continue
      let sum=0,n=0
      for(const [j,inside] of [[i-1,i%W>0],[i+1,i%W<W-1],[i-W,i>=W],[i+W,i<W*H-W]])
        if(inside&&valid[j]){
          sum+=depth[j]
          n++
        }
      if(n)grown.push([i,sum/n])
    }
    for(const [i,value] of grown){
      depth[i]=value
      valid[i]=1
    }
  }
  const pixels=new Uint8Array(4*W*H).fill(255)
  // Not quite clear: a canvas would drop the color of a transparent texel.
  for(let i=0;i<W*H;i++)pixels[4*i+3]=Math.max(1,Math.round(255*(1-Math.exp(-depth[i]))))

  const source=Uint32Array.from(used.keys()),normals=geometry.attributes.normal
  const lifted=new Float32Array(3*source.length),normal=new Float32Array(3*source.length)
  const mapped=new Float32Array(2*source.length)
  source.forEach((i,j)=>{
    a.fromBufferAttribute(normals,i).toArray(normal,3*j)
    b.fromBufferAttribute(position,i).addScaledVector(a,capLift).toArray(lifted,3*j)
    mapped[2*j]=(uv[2*i]-origin[0])*texels/W
    mapped[2*j+1]=(uv[2*i+1]-origin[1])*texels/H
  })
  const result=new T.BufferGeometry()
  result.setAttribute('position',new T.BufferAttribute(lifted,3))
  result.setAttribute('normal',new T.BufferAttribute(normal,3))
  result.setAttribute('uv',new T.BufferAttribute(mapped,2))
  result.setIndex(new T.BufferAttribute(source.length<=65535?Uint16Array.from(index):Uint32Array.from(index),1))
  return {geometry:result,map:dataMap(pixels,W,H),color:new T.Color(...mean.map(v=>v/covered)),
    bindings:Array.from(source,i=>({indices:[i,i,i],weights:[1,0,0]}))}
}

// Meshes for the shown sets, in the frame of the exported skin in geometry.
// matrix takes world positions there. With a skeleton they follow the joints
// and expressions, and only then does hair get its density layer. The caller
// owns the geometry, material and map of each mesh.
export function portableGrooms(sets,{body,geometry,skeleton,fit,matrix}){
  const skin=headSkin(geometry,body)
  const meshes=[]
  const transform=new T.Matrix4(),point=new T.Vector3()
  for(const {slot,view} of sets){
    transform.multiplyMatrices(matrix,view.mesh.matrixWorld)
    const points=new Float64Array(view.positions.length)
    for(let i=0;i<points.length;i+=3)point.fromArray(view.positions,i).applyMatrix4(transform).toArray(points,i)
    const chosen=pickStrands(view.groom)
    const shape=ribbonShape(slot,view.groom,points,chosen)
    const motion=motions[slot]
    function add(name,surface,material,{bindings,stride},roots){
      const mesh=skeleton?new T.SkinnedMesh(surface,material):new T.Mesh(surface,material)
      mesh.name=material.name=name
      // Marks fiber geometry: game simplification leaves it alone.
      mesh.userData.faceHair={imported:slot}
      if(skeleton)attachFibers(mesh,{skin:geometry,skeleton,bindings,stride,fit:roots,motion})
      meshes.push(mesh)
    }
    const strands=ribbons(view,skin,geometry,points,chosen,shape,!!skeleton)
    add(names[slot],strands.geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:ribbonRoughness}),strands,fit)
    const cap=skeleton&&slot==='hair'&&densityCap(view,skin,geometry,points)
    if(cap)add(names[slot]+' density',cap.geometry,new T.MeshStandardMaterial({map:cap.map,color:cap.color,
      roughness:1,transparent:true,depthWrite:false}),{bindings:cap.bindings,stride:1})
  }
  return meshes
}
