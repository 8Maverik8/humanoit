// Each strand keeps its root's place on the reference skin, and moves and
// turns with it as one rigid piece, so lengths and widths stay as authored.
// Positions are metres in the portrait's local frame.
import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Smaller movements than this do not show on a strand.
const still=5e-6

// Everything which depends on the reference alone.
export function skinSurface(reference,triangles){
  const count=reference.length/3
  const index=[]
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    if(a<count&&b<count&&c<count)index.push(a,b,c)
  }
  const faces=Uint32Array.from(index)
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.BufferAttribute(reference,3))
  geometry.setIndex(new T.BufferAttribute(faces,1))
  // Indirect keeps the triangle order, which faceIndex refers to.
  const bvh=new MeshBVH(geometry,{indirect:true})
  const rings=Array.from({length:count},()=>new Set())
  for(let i=0;i<faces.length;i+=3)for(let k=0;k<3;k++){
    const a=faces[i+k],b=faces[i+(k+1)%3]
    rings[a].add(b)
    rings[b].add(a)
  }
  return {bind:(groom,distances)=>bindStrands(groom,reference,faces,bvh,rings,distances)}
}

// The rotation nearest to the 3x3 matrix a (row major), after Mueller et al.
// 2016. q holds the previous answer as a warm start and takes the new one.
function extract(a,q,o){
  let x=q[o],y=q[o+1],z=q[o+2],w=q[o+3]
  for(let step=0;step<30;step++){
    const r0=1-2*(y*y+z*z),r1=2*(x*y-z*w),r2=2*(x*z+y*w)
    const r3=2*(x*y+z*w),r4=1-2*(x*x+z*z),r5=2*(y*z-x*w)
    const r6=2*(x*z-y*w),r7=2*(y*z+x*w),r8=1-2*(x*x+y*y)
    const scale=1/(Math.abs(r0*a[0]+r3*a[3]+r6*a[6]+r1*a[1]+r4*a[4]+r7*a[7]+r2*a[2]+r5*a[5]+r8*a[8])+1e-20)
    const ox=scale*(r3*a[6]-r6*a[3]+r4*a[7]-r7*a[4]+r5*a[8]-r8*a[5])
    const oy=scale*(r6*a[0]-r0*a[6]+r7*a[1]-r1*a[7]+r8*a[2]-r2*a[8])
    const oz=scale*(r0*a[3]-r3*a[0]+r1*a[4]-r4*a[1]+r2*a[5]-r5*a[2])
    const angle=Math.sqrt(ox*ox+oy*oy+oz*oz)
    if(angle<1e-6)break
    const s=Math.sin(angle/2)/angle,c=Math.cos(angle/2)
    const u=ox*s,v=oy*s,t=oz*s
    const nx=c*x+u*w+v*z-t*y,ny=c*y-u*z+v*w+t*x,nz=c*z+u*y-v*x+t*w,nw=c*w-u*x-v*y-t*z
    const unit=1/Math.sqrt(nx*nx+ny*ny+nz*nz+nw*nw)
    x=nx*unit;y=ny*unit;z=nz*unit;w=nw*unit
  }
  q[o]=x;q[o+1]=y;q[o+2]=z;q[o+3]=w
}

// distances, when given, takes how far each root is from the skin.
function bindStrands(groom,reference,faces,bvh,rings,distances){
  const {strands,offsets,positions}=groom
  // Per strand: three vertex slots, their weights and the root's place.
  const corners=new Uint32Array(3*strands),weights=new Float64Array(3*strands),rest=new Float64Array(3*strands)
  const slots=new Map(),used=[]
  const point=new T.Vector3(),a=point.clone(),b=point.clone(),c=point.clone(),bary=point.clone(),hit={}
  for(let s=0;s<strands;s++){
    point.fromArray(positions,3*offsets[s])
    bvh.closestPointToPoint(point,hit)
    if(distances)distances[s]=hit.distance
    const f=3*hit.faceIndex
    a.fromArray(reference,3*faces[f])
    b.fromArray(reference,3*faces[f+1])
    c.fromArray(reference,3*faces[f+2])
    // A collapsed triangle has no coordinates. Any corner is its place.
    if(!T.Triangle.getBarycoord(hit.point,a,b,c,bary))bary.set(1,0,0)
    bary.toArray(weights,3*s)
    for(let k=0;k<3;k++){
      const vertex=faces[f+k]
      let slot=slots.get(vertex)
      if(slot===undefined){
        slot=used.push(vertex)-1
        slots.set(vertex,slot)
      }
      corners[3*s+k]=slot
      for(let d=0;d<3;d++)rest[3*s+d]+=weights[3*s+k]*reference[3*vertex+d]
    }
  }
  // Two rings of neighbours turn each used vertex, the near ones more.
  const starts=new Uint32Array(used.length+1),around=[],pull=[]
  const watch=new Set(used)
  for(let u=0;u<used.length;u++){
    const i=used[u],near=new Set(rings[i])
    for(const j of rings[i])for(const k of rings[j])near.add(k)
    near.delete(i)
    for(const j of near){
      watch.add(j)
      around.push(j)
      pull.push(1/((reference[3*j]-reference[3*i])**2+(reference[3*j+1]-reference[3*i+1])**2+
        (reference[3*j+2]-reference[3*i+2])**2+1e-12))
    }
    starts[u+1]=around.length
  }
  const neighbours=Uint32Array.from(around),gains=Float64Array.from(pull)
  const watched=Uint32Array.from(watch).sort()
  const applied=new Float32Array(reference)
  const turns=new Float64Array(4*used.length),matrix=new Float64Array(9)
  for(let u=0;u<used.length;u++)turns[4*u+3]=1
  // Vertices which moved in this step, and used ones whose turn may differ.
  const moved=new Uint8Array(reference.length/3),turned=new Uint8Array(used.length)
  let atRest=true

  function near(current,other){
    for(let n=0;n<watched.length;n++){
      const i=3*watched[n],x=current[i]-other[i],y=current[i+1]-other[i+1],z=current[i+2]-other[i+2]
      if(x*x+y*y+z*z>still*still)return false
    }
    return true
  }

  // A vertex past the limit takes its new place as applied. The others keep
  // theirs, so slow drifts add up.
  function mark(current){
    let any=false
    for(let n=0;n<watched.length;n++){
      const vertex=watched[n],i=3*vertex
      const x=current[i]-applied[i],y=current[i+1]-applied[i+1],z=current[i+2]-applied[i+2]
      moved[vertex]=x*x+y*y+z*z>still*still?1:0
      if(moved[vertex]){
        applied[i]=current[i];applied[i+1]=current[i+1];applied[i+2]=current[i+2]
        any=true
      }
    }
    return any
  }

  // A turn depends on its vertex and on the neighbours.
  function rotate(current){
    for(let u=0;u<used.length;u++){
      let change=moved[used[u]]
      for(let n=starts[u];!change&&n<starts[u+1];n++)change=moved[neighbours[n]]
      turned[u]=change
      if(!change)continue
      const i=3*used[u]
      matrix.fill(0)
      for(let n=starts[u];n<starts[u+1];n++){
        const j=3*neighbours[n],g=gains[n]
        const ex=reference[j]-reference[i],ey=reference[j+1]-reference[i+1],ez=reference[j+2]-reference[i+2]
        const fx=g*(current[j]-current[i]),fy=g*(current[j+1]-current[i+1]),fz=g*(current[j+2]-current[i+2])
        matrix[0]+=fx*ex;matrix[1]+=fx*ey;matrix[2]+=fx*ez
        matrix[3]+=fy*ex;matrix[4]+=fy*ey;matrix[5]+=fy*ez
        matrix[6]+=fz*ex;matrix[7]+=fz*ey;matrix[8]+=fz*ez
      }
      extract(matrix,turns,4*u)
    }
  }

  // One strand in its new place, before it is known to have moved.
  let longest=0
  for(let s=0;s<strands;s++)longest=Math.max(longest,offsets[s+1]-offsets[s])
  const next=new Float64Array(3*longest)

  // p' = r' + R (p - r), with one place and turn per strand. A strand whose
  // points all stay within the limit of those written keeps them. The new
  // places come from the source, so a lag never grows past the limit.
  function move(current,out){
    let written=false
    for(let s=0;s<strands;s++){
      if(!(turned[corners[3*s]]|turned[corners[3*s+1]]|turned[corners[3*s+2]]))continue
      let cx=0,cy=0,cz=0,x=0,y=0,z=0,w=0
      const first=4*corners[3*s]
      for(let k=0;k<3;k++){
        const slot=corners[3*s+k],g=weights[3*s+k],i=3*used[slot],q=4*slot
        cx+=g*current[i];cy+=g*current[i+1];cz+=g*current[i+2]
        const side=turns[q]*turns[first]+turns[q+1]*turns[first+1]+turns[q+2]*turns[first+2]+turns[q+3]*turns[first+3]<0?-g:g
        x+=side*turns[q];y+=side*turns[q+1];z+=side*turns[q+2];w+=side*turns[q+3]
      }
      const unit=1/Math.sqrt(x*x+y*y+z*z+w*w)
      x*=unit;y*=unit;z*=unit;w*=unit
      const r0=1-2*(y*y+z*z),r1=2*(x*y-z*w),r2=2*(x*z+y*w)
      const r3=2*(x*y+z*w),r4=1-2*(x*x+z*z),r5=2*(y*z-x*w)
      const r6=2*(x*z-y*w),r7=2*(y*z+x*w),r8=1-2*(x*x+y*y)
      const rx=rest[3*s],ry=rest[3*s+1],rz=rest[3*s+2]
      let n=0,off=false
      for(let p=3*offsets[s],end=3*offsets[s+1];p<end;p+=3){
        const px=positions[p]-rx,py=positions[p+1]-ry,pz=positions[p+2]-rz
        const ox=cx+r0*px+r1*py+r2*pz,oy=cy+r3*px+r4*py+r5*pz,oz=cz+r6*px+r7*py+r8*pz
        next[n++]=ox;next[n++]=oy;next[n++]=oz
        off||=(ox-out[p])**2+(oy-out[p+1])**2+(oz-out[p+2])**2>still*still
      }
      if(!off)continue
      for(let i=0,p=3*offsets[s];i<n;i++)out[p+i]=next[i]
      written=true
    }
    return written
  }

  // Write the strands on the current skin into out, which starts as a copy of
  // the source. Returns false when no strand was written.
  function apply(current,out){
    if(near(current,reference)){
      if(atRest)return false
      out.set(positions)
      applied.set(reference)
      turns.fill(0)
      for(let u=0;u<used.length;u++)turns[4*u+3]=1
      atRest=true
      return true
    }
    if(!mark(current))return false
    rotate(current)
    if(!move(current,out))return false
    atRest=false
    return true
  }
  return {apply,get atRest(){return atRest}}
}
