// Refits a garment read by clothing-source.js from the body of its package to the
// editor's MetaHuman body, once, in the rest pose. Afterwards it moves by its own
// bone weights. Pairs on the body come from weights and topology, pairs on the
// neck are inferred by projection, and a radial basis function carries the cloth.

// The body and then the result are refused beyond these. nearPaired: share of body
// vertices near the garment which pair well. edges: only a sanity check that
// neighbours there stay at most two model edges apart. surfaceMm: p95 distance of
// pairs the fit did not use to the model surface. sunkMm: how much deeper in the
// skin than on the source body any point of the cloth may end. stretch: p99 of
// garment edge length against the source; it catches only gross failures.
export const clothingFitLimits={nearPaired:.95,edges:.9,surfaceMm:3,sunkMm:3,stretch:2}

const near=.08          // m: body and neck further than this from the cloth do not steer it
const seedRadius=.06    // m: how far a paired vertex may lie from its source
const sameWeights=1e-3  // L1 distance of two weight sets which count as the same
const weightCost=.004   // m of distance which one unit of weight difference is worth
const reach=.6,reachLeast=.003  // of the edge length, or m: furthest a grown pair may be from the prediction
const outlier=.008      // m from the median offset of its neighbours: not a pair to fit by
const neckSamples=800   // vertices of the head parts paired by projection
const samples=1500      // points of one fit; more costs seconds of the cube
const rounds=15         // projections of the neck
const bodySmoothing=1e-7,neckSmoothing=1e-3  // the inferred neck pairs are held less tightly
const clear=.003        // m between cloth and skin in the rest pose
const touching=.02      // m: skin further from a cloth point does not lift it
const lifts=4,spreads=40,levelling=6
const maxVertices=40000 // of a fitted garment, the limit of own-skin.js
const farthestOut=4     // m from the origin: nothing of a character lies further
const deeper=.001       // m of new depth in the skin which is reported as sunk
const sameJointMm=2     // a garment worn as it is: furthest a joint of its body may be from the character's
const sewn=5e-5,sewCell=.005   // m: open edges this close are one seam; the cell of their search
const maxInfluences=12  // of a vertex, the limit of own-skin.js

const fail=message=>{throw Error('MetaHuman clothing cannot be fitted · '+message)}
const percent=x=>(100*x).toFixed(1)+' %'

const point=(a,i)=>[a[3*i],a[3*i+1],a[3*i+2]]
const gap=(a,i,b,j)=>Math.hypot(a[3*i]-b[3*j],a[3*i+1]-b[3*j+1],a[3*i+2]-b[3*j+2])
// Unreal centimetres, z up and left handed, to metres, y up, front +z, left +x.
const upright=a=>Float64Array.from(a,(_,i)=>a[i-i%3+[0,2,1][i%3]]/100)

function neighbours(triangles,count){
  const out=Array.from({length:count},()=>new Set())
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=[triangles[i],triangles[i+1],triangles[i+2]]
    out[a].add(b).add(c);out[b].add(a).add(c);out[c].add(a).add(b)
  }
  return out
}

// visit(i) for every point within the radius, until it returns true.
function grid(points,cell){
  const key=(x,y,z)=>((x+512)*1024+y+512)*1024+z+512
  const cells=new Map()
  for(let i=0;i<points.length/3;i++){
    const k=key(...point(points,i).map(v=>Math.floor(v/cell)))
    if(!cells.has(k))cells.set(k,[])
    cells.get(k).push(i)
  }
  return (p,radius,visit)=>{
    const lo=p.map(v=>Math.floor((v-radius)/cell)),hi=p.map(v=>Math.floor((v+radius)/cell))
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)
      for(const i of cells.get(key(x,y,z))??[])
        if(Math.hypot(points[3*i]-p[0],points[3*i+1]-p[1],points[3*i+2]-p[2])<=radius&&visit(i))return true
    return false
  }
}

function heap(){
  const a=[]
  return {
    get size(){return a.length},
    push(x){
      let i=a.push(x)-1
      for(;i&&a[(i-1)>>1]>x;i=(i-1)>>1)a[i]=a[(i-1)>>1]
      a[i]=x
    },
    pop(){
      const top=a[0],last=a.pop()
      if(a.length){
        let i=0
        for(let k=1;k<a.length;k=2*i+1){
          if(k+1<a.length&&a[k+1]<a[k])k++
          if(a[k]>=last)break
          a[i]=a[k];i=k
        }
        a[i]=last
      }
      return top
    }
  }
}

// Source body vertex to model body vertex, one to one. Seeds are source triangles
// whose corners have model vertices with the same weights nearby that form a model
// triangle. Then ring by ring a vertex takes the unused model vertex closest to
// where its paired neighbours predict it, so other quad diagonals do not matter.
function correspondence(x,triangles,mine,y,modelTriangles,theirs){
  const count=x.length/3,total=y.length/3
  const sourceRing=neighbours(triangles,count),modelRing=neighbours(modelTriangles,total)
  const scratch=new Float64Array(theirs.joints)
  // L1 distance of the weights of a model vertex from those of source vertex v.
  const load=v=>mine[v].forEach(([j,w])=>scratch[j]+=w)
  const unload=v=>mine[v].forEach(([j])=>scratch[j]=0)
  const difference=k=>theirs[k].reduce((d,[j,w])=>d+Math.abs(w-scratch[j])-scratch[j],1)
  const close=grid(y,seedRadius/2),candidates=[]
  const candidate=v=>{
    if(!candidates[v]){
      const found=candidates[v]=[]
      load(v)
      // More than three are ambiguous, so the search ends there.
      close(point(x,v),seedRadius,k=>difference(k)<sameWeights&&found.push(k)>3)
      unload(v)
      found.sort((a,b)=>a-b)
    }
    return candidates[v]
  }
  const to=new Int32Array(count).fill(-1),used=new Uint8Array(total)
  for(let i=0;i<triangles.length;i+=3){
    const t=[triangles[i],triangles[i+1],triangles[i+2]]
    if(t.some(v=>to[v]>=0))continue
    const c=t.map(candidate)
    if(c.some(list=>!list.length||list.length>3))continue
    search:for(const a of c[0])for(const b of c[1])for(const e of c[2]){
      if(a===b||b===e||a===e||used[a]||used[b]||used[e])continue
      if(!modelRing[a].has(b)||!modelRing[b].has(e)||!modelRing[a].has(e))continue
      ;[a,b,e].forEach((k,n)=>{to[t[n]]=k;used[k]=1})
      break search
    }
  }
  const queue=heap(),known=v=>[...sourceRing[v]].filter(n=>to[n]>=0)
  // The most paired neighbours first, then the lowest vertex.
  const push=v=>{
    const n=to[v]<0?known(v).length:0
    if(n)queue.push(v-n*count)
  }
  for(let v=0;v<count;v++)push(v)
  while(queue.size){
    const item=queue.pop(),v=((item%count)+count)%count,list=known(v)
    if(to[v]>=0||list.length!==(v-item)/count)continue
    const predicted=point(x,v)
    for(const n of list)for(let k=0;k<3;k++)predicted[k]+=(y[3*to[n]+k]-x[3*n+k])/list.length
    const ring=new Set()
    for(const n of list)for(const k of modelRing[to[n]]){
      ring.add(k)
      for(const far of modelRing[k])ring.add(far)
    }
    load(v)
    let best=-1,cost=Infinity,distance=0
    for(const k of ring){
      if(used[k])continue
      const d=Math.hypot(y[3*k]-predicted[0],y[3*k+1]-predicted[1],y[3*k+2]-predicted[2])
      const c=d+weightCost*difference(k)
      if(c<cost){cost=c;best=k;distance=d}
    }
    unload(v)
    if(best<0)continue
    const edge=list.reduce((sum,n)=>sum+gap(x,n,x,v),0)/list.length
    if(distance>Math.max(reach*edge,reachLeast))continue
    to[v]=best;used[best]=1
    for(const n of sourceRing[v])push(n)
  }
  return {to,sourceRing,modelRing}
}

// Evenly spread indices: each next one is the furthest from those already taken.
function farthest(points,ids,count){
  const d=new Float64Array(ids.length).fill(Infinity),out=[]
  for(let next=0;out.length<Math.min(count,ids.length);){
    const id=ids[next]
    out.push(id)
    let most=0
    for(let i=0;i<ids.length;i++){
      d[i]=Math.min(d[i],gap(points,ids[i],points,id))
      if(d[i]>most){most=d[i];next=i}
    }
    if(!most)break
  }
  return out
}

// Linear radial basis function with an affine part. The matrix is indefinite, so
// it is factorised by LU with pivoting, once for any number of right hand sides.
function rbf(points,ids,smoothing){
  const centres=ids.map(i=>point(points,i)),m=ids.length,n=m+4
  const rows=Array.from({length:n},()=>new Float64Array(n))
  centres.forEach((a,i)=>{
    for(let j=0;j<m;j++)rows[i][j]=-Math.hypot(a[0]-centres[j][0],a[1]-centres[j][1],a[2]-centres[j][2])
    rows[i][i]+=smoothing
    ;[1,...a].forEach((v,k)=>rows[i][m+k]=rows[m+k][i]=v)
  })
  const order=Array.from({length:n},(_,i)=>i)
  for(let c=0;c<n;c++){
    let p=c
    for(let r=c+1;r<n;r++)if(Math.abs(rows[r][c])>Math.abs(rows[p][c]))p=r
    if(!(Math.abs(rows[p][c])>1e-12))fail('the pairs do not span a space.')
    ;[rows[c],rows[p]]=[rows[p],rows[c]]
    ;[order[c],order[p]]=[order[p],order[c]]
    const top=rows[c]
    for(let r=c+1;r<n;r++){
      const row=rows[r],f=row[c]/=top[c]
      if(!f)continue
      // Unrolled: this is where the seconds go.
      let k=c+1
      for(;k<n-3;k+=4){row[k]-=f*top[k];row[k+1]-=f*top[k+1];row[k+2]-=f*top[k+2];row[k+3]-=f*top[k+3]}
      for(;k<n;k++)row[k]-=f*top[k]
    }
  }
  // value(id, axis) is the offset at a centre; returns move(point) -> offset.
  return value=>{
    const weights=[0,1,2].map(axis=>{
      const b=Float64Array.from(order,i=>i<m?value(ids[i],axis):0)
      for(let r=1;r<n;r++){
        let s=b[r]
        for(let k=0;k<r;k++)s-=rows[r][k]*b[k]
        b[r]=s
      }
      for(let r=n-1;r>=0;r--){
        let s=b[r]
        for(let k=r+1;k<n;k++)s-=rows[r][k]*b[k]
        b[r]=s/rows[r][r]
      }
      return b
    })
    const [u,v,w]=weights
    return ([x,y,z])=>{
      const out=weights.map(a=>a[m]+a[m+1]*x+a[m+2]*y+a[m+3]*z)
      for(let i=0;i<m;i++){
        const c=centres[i],r=-Math.hypot(x-c[0],y-c[1],z-c[2])
        out[0]+=u[i]*r;out[1]+=v[i]*r;out[2]+=w[i]*r
      }
      return out
    }
  }
}

// Barycentric coordinates of the point of a triangle closest to p (Ericson).
function onTriangle(p,a,b,c){
  const sub=(u,v)=>[u[0]-v[0],u[1]-v[1],u[2]-v[2]],dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2]
  const ab=sub(b,a),ac=sub(c,a),ap=sub(p,a),d1=dot(ab,ap),d2=dot(ac,ap)
  if(d1<=0&&d2<=0)return [1,0,0]
  const bp=sub(p,b),d3=dot(ab,bp),d4=dot(ac,bp)
  if(d3>=0&&d4<=d3)return [0,1,0]
  const vc=d1*d4-d3*d2
  if(vc<=0&&d1>=0&&d3<=0){const v=d1/(d1-d3);return [1-v,v,0]}
  const cp=sub(p,c),d5=dot(ab,cp),d6=dot(ac,cp)
  if(d6>=0&&d5<=d6)return [0,0,1]
  const vb=d5*d2-d1*d6
  if(vb<=0&&d2>=0&&d6<=0){const w=d2/(d2-d6);return [1-w,0,w]}
  const va=d3*d6-d5*d4
  if(va<=0&&d4-d3>=0&&d5-d6>=0){const w=(d4-d3)/(d4-d3+d5-d6);return [0,1-w,w]}
  const sum=va+vb+vc
  return sum?[va/sum,vb/sum,vc/sum]:[1,0,0]
}

// Exact closest point of a triangle mesh, by a tree of boxes.
function surface(points,triangles){
  const corner=(t,k)=>point(points,triangles[3*t+k])
  const centre=Float64Array.from({length:triangles.length},(_,i)=>
    [0,1,2].reduce((s,k)=>s+points[3*triangles[i-i%3+k]+i%3],0)/3)
  const build=ids=>{
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
    for(const t of ids)for(let k=0;k<3;k++)for(let a=0;a<3;a++){
      const v=points[3*triangles[3*t+k]+a]
      lo[a]=Math.min(lo[a],v);hi[a]=Math.max(hi[a],v)
    }
    if(ids.length<=8)return {lo,hi,ids}
    const axis=[0,1,2].reduce((a,b)=>hi[b]-lo[b]>hi[a]-lo[a]?b:a)
    ids.sort((a,b)=>centre[3*a+axis]-centre[3*b+axis])
    const half=ids.length>>1
    return {lo,hi,children:[build(ids.slice(0,half)),build(ids.slice(half))]}
  }
  const root=build(Array.from({length:triangles.length/3},(_,i)=>i))
  const away=({lo,hi},p)=>{
    let s=0
    for(let a=0;a<3;a++){const d=Math.max(lo[a]-p[a],0,p[a]-hi[a]);s+=d*d}
    return s
  }
  return p=>{
    let best=Infinity,found
    const visit=node=>{
      if(node.children){
        const d=node.children.map(c=>away(c,p)),first=d[0]<=d[1]?0:1
        for(const i of [first,1-first])if(d[i]<best)visit(node.children[i])
        return
      }
      for(const t of node.ids){
        const a=corner(t,0),b=corner(t,1),c=corner(t,2),bary=onTriangle(p,a,b,c)
        const hit=[0,1,2].map(k=>bary[0]*a[k]+bary[1]*b[k]+bary[2]*c[k])
        const d=(hit[0]-p[0])**2+(hit[1]-p[1])**2+(hit[2]-p[2])**2
        if(d<best){best=d;found={triangle:t,bary,hit}}
      }
    }
    visit(root)
    found.distance=Math.sqrt(best)
    return found
  }
}

function vertexNormals(points,triangles){
  const out=new Float64Array(points.length)
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=[0,1,2].map(k=>point(points,triangles[i+k]))
    const u=b.map((v,k)=>v-a[k]),v=c.map((x,k)=>x-a[k])
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
    for(let k=0;k<3;k++)for(let j=0;j<3;j++)out[3*triangles[i+k]+j]+=n[j]
  }
  return out
}

// Distance to the skin, its normal there and the height above it along that
// normal. The winding of a mesh is not assumed: its volume tells which way is out.
function skinOf(points,triangles){
  const closest=surface(points,triangles),normals=vertexNormals(points,triangles)
  let volume=0
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=[0,1,2].map(k=>point(points,triangles[i+k]).map((v,j)=>v-points[j]))
    volume+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0])
  }
  const side=volume<0?-1:1
  return p=>{
    const {triangle,bary,hit,distance}=closest(p)
    const n=[0,1,2].map(a=>bary.reduce((s,w,k)=>s+w*normals[3*triangles[3*triangle+k]+a],0))
    const length=side*(Math.hypot(...n)||1)
    n.forEach((v,a)=>n[a]=v/length)
    return {normal:n,distance,above:n.reduce((s,v,a)=>s+v*(p[a]-hit[a]),0)}
  }
}

const middle=(points,triangles,i)=>[0,1,2].map(a=>[0,1,2].reduce((s,k)=>s+points[3*triangles[i+k]+a],0)/3)

// Pushes the cloth out of the skin once: how far is spread over neighbouring
// vertices and the direction is levelled, so the cloth keeps its shape.
function lift(cloth,triangles,skin){
  const count=cloth.length/3,ring=neighbours(triangles,count).map(set=>[...set])
  const clearance=p=>{
    const {normal,distance,above}=skin(p)
    return {normal,need:distance<touching?Math.max(0,clear-above):0}
  }
  const average=(values,width)=>Float64Array.from(values,(_,i)=>{
    const around=ring[i/width|0]
    return around.reduce((s,n)=>s+values[n*width+i%width],0)/around.length
  })
  const out=Float64Array.from(cloth)
  for(let step=0;step<lifts;step++){
    const need=new Float64Array(count),normal=new Float64Array(3*count)
    for(let v=0;v<count;v++){
      const found=clearance(point(out,v))
      need[v]=found.need
      normal.set(found.normal,3*v)
    }
    // A flat triangle can cross the skin between corners which are all outside.
    for(let i=0;i<triangles.length;i+=3){
      const three=[triangles[i],triangles[i+1],triangles[i+2]]
      const {need:centre}=clearance(middle(out,triangles,i))
      for(const v of three)need[v]=Math.max(need[v],centre)
    }
    let amount=need,direction=normal
    for(let i=0;i<spreads;i++)amount=average(amount,1).map((x,v)=>Math.max(need[v],x))
    for(let i=0;i<levelling;i++)direction=average(direction,3)
    for(let v=0;v<count;v++){
      const d=point(direction,v),length=Math.max(Math.hypot(...d),1e-12)
      for(let a=0;a<3;a++)out[3*v+a]+=amount[v]*d[a]/length
    }
  }
  return out
}

function worldJoints(skeleton){
  const turn=([x,y,z,w],[a,b,c])=>{
    const u=2*(y*c-z*b),v=2*(z*a-x*c),t=2*(x*b-y*a)
    return [a+w*u+y*t-z*v,b+w*v+z*u-x*t,c+w*t+x*v-y*u]
  }
  const times=([x,y,z,w],[a,b,c,d])=>[w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c]
  const out=[]
  for(const {parent,rotation,translation} of skeleton){
    const above=out[parent]
    out.push(above?{rotation:times(above.rotation,rotation),
      position:turn(above.rotation,translation).map((v,k)=>v+above.position[k])}
      :{rotation,position:translation})
  }
  return new Map(skeleton.map((joint,i)=>[joint.name,upright(out[i].position)]))
}

const percentile=(sorted,share)=>sorted.length?sorted[Math.min(sorted.length-1,Math.floor(share*sorted.length))]:Infinity
const spread=list=>{
  list.sort((a,b)=>a-b)
  return {median:percentile(list,.5),p95:percentile(list,.95),max:list.at(-1)??Infinity}
}

// What the result itself shows. Cloth and body overlap where an arm meets the
// trunk, so depth counts only beyond that of the same point on the source body.
function inspect(before,after,triangles,sourceSkin,modelSkin){
  let samples=0,sunk=0,sunkMm=0
  const sample=(p,q)=>{
    const excess=Math.max(0,-modelSkin(q).above)-Math.max(0,-sourceSkin(p).above)
    samples++
    if(excess>deeper)sunk++
    sunkMm=Math.max(sunkMm,1000*excess)
  }
  for(let v=0;v<before.length/3;v++)sample(point(before,v),point(after,v))
  for(let i=0;i<triangles.length;i+=3)sample(middle(before,triangles,i),middle(after,triangles,i))
  const ratios=[]
  neighbours(triangles,before.length/3).forEach((ring,a)=>{
    for(const b of ring){
      if(b<a)continue
      // Edge middles too: the lift did not look at them itself.
      const between=points=>[0,1,2].map(k=>(points[3*a+k]+points[3*b+k])/2)
      sample(between(before),between(after))
      const length=gap(before,a,before,b)
      // Shorter than 1 mm, a ratio says nothing.
      if(length>.001)ratios.push(gap(after,a,after,b)/length)
    }
  })
  ratios.sort((a,b)=>a-b)
  return {sunk:sunk/samples,sunkMm,stretch:percentile(ratios,.99),stretchMax:ratios.at(-1)??Infinity}
}

// Before any search of space: a huge coordinate would never end one.
// packaged: the arrays of the package, in centimetres.
function checkSizes(garment,packaged,model){
  if(garment.meshVertex.length>maxVertices)fail('the garment has '+garment.meshVertex.length+
    ' vertices, more than the '+maxVertices+' which can be worn.')
  const within=(values,limit)=>values.every(v=>Math.abs(v)<=limit)
  if(!packaged.every(a=>within(a,100*farthestOut)))fail('the package has coordinates far outside a character.')
  if(!within(model.restPositions,farthestOut)||!within(model.restJoints,farthestOut))
    fail('this character has coordinates far outside a character.')
}

function jointsOf(model){
  const modelJoint=new Map(model.jointNames.map((name,i)=>[name,i]))
  return {modelJoint,joint:name=>modelJoint.get(name)??fail('this character has no '+name+' joint.')}
}

// The garment in mesh vertices, without those no triangle uses.
function meshCloth(garment){
  const compact=new Map(),first=[]
  garment.meshVertex.forEach((id,s)=>{if(!compact.has(id)){compact.set(id,first.length);first.push(s)}})
  const vertex=Uint32Array.from(garment.meshVertex,id=>compact.get(id))
  const cloth=upright(Float64Array.from({length:3*first.length},(_,i)=>garment.positions[3*first[i/3|0]+i%3]))
  return {first,vertex,cloth,clothTriangles:Uint32Array.from(garment.triangles,s=>vertex[s])}
}

// The result in the vertices of the package. points: of its mesh vertices.
// source: the weights by mesh vertex, on the joints of the skeleton.
function worn(garment,source,skeleton,vertex,points,model,joint){
  const names=[],slot=new Map(),n=source.influences
  const indices=new Uint16Array(vertex.length*n),shares=new Float32Array(vertex.length*n)
  garment.meshVertex.forEach((id,s)=>{
    for(let k=0;k<n;k++){
      const w=source.weights[id*n+k]
      if(!w)continue
      const name=skeleton[source.indices[id*n+k]].name
      if(!slot.has(name)){joint(name);slot.set(name,names.push(name)-1)}
      indices[s*n+k]=slot.get(name)
      shares[s*n+k]=w
    }
  })
  return {
    positions:Float32Array.from({length:3*vertex.length},(_,i)=>points[3*vertex[i/3|0]+i%3]),
    skin:{joints:names,bindJoints:names.flatMap(name=>Array.from(point(model.restJoints,joint(name)))),
      influences:n,indices,weights:shares}
  }
}

// The edges which only one triangle has, as pairs of vertices. group: vertices
// of one group count as one.
export function openEdges(triangles,group){
  const edges=new Map()
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const a=triangles[i+k],b=triangles[i+(k+1)%3],m=group?group[a]:a,n=group?group[b]:b
    if(m===n)continue
    const key=m<n?m+','+n:n+','+m
    edges.set(key,edges.has(key)?null:[a,b])
  }
  return [...edges.values()].filter(Boolean)
}

// Panels of cloth are sewn where their open edges lie on each other. Returns one
// number for the vertices of such a place, and its own for every other vertex.
export function seams(points,triangles){
  const count=points.length/3,border=new Uint8Array(count),used=new Set(triangles)
  for(const [a,b] of openEdges(triangles))border[a]=border[b]=1
  const root=Int32Array.from({length:count},(_,i)=>i)
  const find=v=>{
    while(root[v]!==v)v=root[v]=root[root[v]]
    return v
  }
  const close=grid(points,sewCell)
  for(const v of used)close(point(points,v),sewn,k=>{if(used.has(k))root[find(k)]=find(v)})
  // A place with a vertex inside a panel is left as it is.
  const inside=new Set()
  for(const v of used)if(!border[v])inside.add(find(v))
  return Int32Array.from({length:count},(_,v)=>inside.has(find(v))?v:find(v))
}

// The weights of the garment by mesh vertex, the vertices of one seam sharing
// their mean, so that the seam stays shut when the body moves.
function sewnSkin(garment,first,group){
  const {skin}=garment,n=skin.influences,places=new Map()
  group.forEach((g,v)=>{
    if(!places.has(g))places.set(g,[])
    places.get(g).push(garment.meshVertex[first[v]])
  })
  const records=[]
  let width=n
  for(const ids of places.values()){
    if(ids.length<2){
      records.push([ids,Array.from({length:n},(_,k)=>[skin.indices[ids[0]*n+k],skin.weights[ids[0]*n+k]])])
      continue
    }
    const sum=new Map()
    for(const id of ids)for(let k=id*n;k<(id+1)*n;k++)
      if(skin.weights[k])sum.set(skin.indices[k],(sum.get(skin.indices[k])??0)+skin.weights[k])
    const kept=[...sum].sort((a,b)=>b[1]-a[1]).slice(0,maxInfluences),total=kept.reduce((s,x)=>s+x[1],0)
    records.push([ids,kept.map(([j,w])=>[j,w/total])])
    width=Math.max(width,kept.length)
  }
  const size=(garment.meshVertex.reduce((a,b)=>Math.max(a,b),0)+1)*width
  const indices=new Uint16Array(size),weights=new Float32Array(size)
  for(const [ids,list] of records)for(const id of ids)list.forEach(([j,w],k)=>{
    indices[id*width+k]=j
    weights[id*width+k]=w
  })
  return {influences:width,indices,weights}
}

// A garment which was made on the body of this character is worn as it is: its
// points stay where the author put them, with the author's weights.
export function wearAsStored({garment,skeleton},model){
  checkSizes(garment,[garment.positions,...skeleton.map(j=>j.translation)],model)
  const {joint}=jointsOf(model),world=worldJoints(skeleton)
  const {first,vertex,cloth,clothTriangles}=meshCloth(garment)
  const source=sewnSkin(garment,first,seams(cloth,clothTriangles))
  const result=worn(garment,source,skeleton,vertex,cloth,model,joint)
  let jointMm=0
  for(const name of result.skin.joints){
    const from=world.get(name),to=point(model.restJoints,joint(name))
    const away=1000*Math.hypot(...from.map((x,a)=>x-to[a]))
    if(!(away<=sameJointMm))fail('it was made for another body: the '+name+' joint is '+
      away.toFixed(1)+' mm from that of this character.')
    jointMm=Math.max(jointMm,away)
  }
  return {...result,measured:{unpaired:0,jointMm}}
}

// source: what readClothing returns. model: the editor's body as
// {jointNames,triangles,restPositions,restJoints,skin:{offsets,jointIds,weights}}.
export function fitClothing({garment,skeleton,body,head},model){
  if(!head)fail('the package has no head preview, so the neck of its body is unknown.')
  checkSizes(garment,[garment.positions,body.positions,head.positions,...skeleton.map(j=>j.translation)],model)
  const {modelJoint,joint}=jointsOf(model)
  const world=worldJoints(skeleton)
  const lefts=[...world].filter(([name])=>name.endsWith('_l'))
  if(!(lefts.reduce((s,[,p])=>s+p[0],0)>0))fail('the left side of the package is not where it is expected.')
  const headHeight=(world.get('head')??fail('the package has no head joint.'))[1]

  // Weights of one vertex as [model joint, share], for both bodies.
  const sourceJoint=skeleton.map(j=>modelJoint.get(j.name))
  const influences=(skin,v,name)=>{
    const out=[]
    for(let k=v*skin.influences;k<(v+1)*skin.influences;k++)
      if(skin.weights[k])out.push([sourceJoint[skin.indices[k]]??joint(name(skin.indices[k])),skin.weights[k]])
    return out
  }
  const x=upright(body.positions),count=x.length/3,y=model.restPositions
  const mine=Array.from({length:count},(_,v)=>influences(body.skin,v,i=>body.joints[i]))
  const {offsets,jointIds,weights}=model.skin
  const theirs=Array.from({length:y.length/3},(_,v)=>{
    let sum=0
    for(let h=offsets[v];h<offsets[v+1];h++)sum+=weights[h]
    return Array.from({length:offsets[v+1]-offsets[v]},(_,k)=>[jointIds[offsets[v]+k],weights[offsets[v]+k]/sum])
  })
  theirs.joints=model.jointNames.length

  const {first,vertex,cloth,clothTriangles}=meshCloth(garment)
  const onCloth=grid(cloth,near)
  const nearCloth=(points,i)=>onCloth(point(points,i),near,()=>true)

  // Pairs are sought with the package body moved by its weights onto the joints of
  // the character, so that a difference of height does not shift them.
  const aligned=Float64Array.from(x)
  mine.forEach((list,v)=>{
    for(const [j,w] of list){
      const from=world.get(model.jointNames[j]),at=point(model.restJoints,j)
      for(let a=0;a<3;a++)aligned[3*v+a]+=w*(at[a]-from[a])
    }
  })
  const {to,sourceRing,modelRing}=correspondence(aligned,body.triangles,mine,y,model.triangles,theirs)
  const matched=to.reduce((n,k)=>n+(k>=0),0)
  const close=Uint8Array.from({length:count},(_,v)=>nearCloth(x,v))
  let edges=0,kept=0
  sourceRing.forEach((ring,a)=>{
    for(const b of ring)if(a<b&&close[a]&&close[b]){
      edges++
      if(to[a]>=0&&to[b]>=0&&(modelRing[to[a]].has(to[b])||
        [...modelRing[to[a]]].some(k=>modelRing[k].has(to[b]))))kept++
    }
  })

  // Head vertices follow those of the body, with the offset each one needs.
  const parts=upright(head.positions)
  const points=new Float64Array(x.length+parts.length),known=new Float64Array(points.length)
  points.set(x);points.set(parts,x.length)
  for(let v=0;v<count;v++)if(to[v]>=0)for(let a=0;a<3;a++)known[3*v+a]=y[3*to[v]+a]-x[3*v+a]
  const median=list=>{
    list.sort((a,b)=>a-b)
    return (list[(list.length-1)>>1]+list[list.length>>1])/2
  }
  const pool=[]
  for(let v=0;v<count;v++){
    if(to[v]<0||!close[v])continue
    const around=[...sourceRing[v]].filter(n=>to[n]>=0)
    if(around.length<3)continue
    if(Math.hypot(...[0,1,2].map(a=>known[3*v+a]-median(around.map(n=>known[3*n+a]))))<outlier)pool.push(v)
  }
  const closeCount=close.reduce((n,v)=>n+v,0)
  const share={paired:matched/count,nearPaired:closeCount?pool.length/closeCount:0,edges:edges?kept/edges:0}
  if(share.nearPaired<clothingFitLimits.nearPaired||share.edges<clothingFitLimits.edges)
    fail('its body does not match this character: '+percent(share.nearPaired)+
      ' of the vertices near the garment pair and '+percent(share.edges)+' of the edges there hold.')
  if(pool.length<4)fail('too few body vertices pair near the garment.')
  const neck=farthest(points,[...new Set(head.triangles)].sort((a,b)=>a-b).map(v=>v+count)
    .filter(v=>points[3*v+1]<headHeight&&nearCloth(points,v)),neckSamples)

  const offset=(id,axis)=>known[3*id+axis]
  // A quarter is always left over to judge the fit by.
  const even=farthest(points,[...pool,...neck],Math.min(samples,Math.floor(.75*(pool.length+neck.length))))
  const onModel=surface(y,model.triangles)
  if(neck.length){
    // The projections slide slowly, so where they start matters: with the pairs
    // nearest the neck.
    const distance=new Map(pool.map(v=>[v,neck.reduce((d,w)=>Math.min(d,gap(points,v,points,w)),Infinity)]))
    const nearest=[...pool].sort((a,b)=>distance.get(a)-distance.get(b)).slice(0,samples)
    const start=rbf(points,nearest,bodySmoothing)(offset)
    let guess=neck.map(v=>start(point(points,v)))
    const solve=rbf(points,even,neckSmoothing)
    for(let round=0;round<rounds;round++){
      neck.forEach((v,i)=>{
        const {hit}=onModel(point(points,v).map((c,a)=>c+guess[i][a]))
        for(let a=0;a<3;a++)known[3*v+a]=hit[a]-points[3*v+a]
      })
      const move=solve(offset)
      guess=neck.map(v=>move(point(points,v)))
    }
  }
  const move=rbf(points,even,bodySmoothing)(offset)

  const used=new Set(even)
  const errors=[],away=[]
  for(const v of pool){
    if(used.has(v))continue
    const p=point(points,v),d=move(p)
    errors.push(1000*Math.hypot(...d.map((c,a)=>c-known[3*v+a])))
    // Sliding along the skin does no harm, leaving it does.
    away.push(1000*onModel(p.map((c,a)=>c+d[a])).distance)
  }
  // A body with no pair left to hold out is too small to judge.
  const errorMm=spread(errors),surfaceMm=spread(away)
  if(!(surfaceMm.p95<=clothingFitLimits.surfaceMm))fail('the fit misses its own body: '+
    surfaceMm.p95.toFixed(1)+' mm off the skin on '+away.length+' pairs it did not use.')

  const unlifted=new Float64Array(cloth.length)
  for(let v=0;v<first.length;v++){
    const p=point(cloth,v),d=move(p)
    for(let a=0;a<3;a++)unlifted[3*v+a]=p[a]+d[a]
  }
  const modelSkin=skinOf(y,model.triangles),fitted=lift(unlifted,clothTriangles,modelSkin)
  const sourceTriangles=Uint32Array.from([...body.triangles,...Array.from(head.triangles,v=>v+count)])
  const result=inspect(cloth,fitted,clothTriangles,skinOf(points,sourceTriangles),modelSkin)
  if(!(result.sunkMm<=clothingFitLimits.sunkMm))fail('the cloth would sink into the skin, by up to '+
    result.sunkMm.toFixed(1)+' mm.')
  if(!(result.stretch<=clothingFitLimits.stretch))fail('the cloth would be pulled apart: edges '+
    result.stretch.toFixed(2)+' times their length.')
  let lifted=0,liftMm=0
  for(let v=0;v<first.length;v++){
    const d=1000*gap(fitted,v,unlifted,v)
    if(d>.1)lifted++
    liftMm=Math.max(liftMm,d)
  }

  return {...worn(garment,garment.skin,skeleton,vertex,fitted,model,joint),
    measured:{bodyVertices:count,paired:matched,unpaired:count-matched,...share,neck:neck.length,
      heldOut:errors.length,errorMm,surfaceMm,lifted,liftMm,...result}
  }
}
