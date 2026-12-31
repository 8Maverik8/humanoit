// Cache topology only. The distance budget always belongs to the input pose.
export function contactEdges({indices,topology:{offsets,neighbors}},work){
  if(work.indices===indices)return work.edges
  const pairs=new Uint32Array(2*indices.length),seen=new Uint32Array(offsets.length)
  let size=0
  for(let i=0;i+1<offsets.length;i++){
    for(let k=offsets[i];k<offsets[i+1];k++){
      const other=neighbors[k]
      if(other<=i||seen[other]===i+1)continue
      seen[other]=i+1
      pairs[size++]=i;pairs[size++]=other
    }
  }
  work.indices=indices;work.reference=null
  return work.edges=pairs.subarray(0,size)
}

// Join only exact duplicates in the cut. A posed contact between panels
// must not invent a new seam. The hash is a bucket, with an exact XYZ check.
function weld(target,work,edges){
  const reference=target.restPositions??target.positions,count=reference.length/3
  const representative=work.representative??=new Uint32Array(count)
  if(target.restPositions&&target.restPositions===work.reference)return representative
  const buckets=new Map(),next=work.next??=new Int32Array(count)
  for(let i=0;i<count;i++){
    const a=i*3,x=reference[a],y=reference[a+1],z=reference[a+2],key=x+37*y+1499*z
    let j=buckets.get(key)??-1
    while(j!==-1&&(reference[3*j]!==x||reference[3*j+1]!==y||reference[3*j+2]!==z))j=next[j]
    if(j<0){
      next[i]=buckets.get(key)??-1;buckets.set(key,i)
      j=i
    }
    representative[i]=j
  }
  const first=work.first??=new Int32Array(count)
  if(work.links?.length!==edges.length)work.links=new Int32Array(edges.length)
  first.fill(-1)
  for(let k=0;k<edges.length;k++){
    const i=representative[edges[k]]
    work.links[k]=first[i];first[i]=k
  }
  work.reference=target.restPositions
  return representative
}

// UV seams and turned hems can have opposite shading normals. Choose the
// strongest measured vector once per welded point.
function displacement({positions:p,directions:n,mobility},work,lift,edges,representative){
  const count=lift.length
  const d=work.displacement??=new Float64Array(p.length)
  const strength=work.strength??=new Float64Array(count)
  if(work.lengths?.length!==edges.length/2)work.lengths=new Float64Array(edges.length/2)
  const lengths=work.lengths
  d.fill(0);strength.fill(0)
  for(let i=0;i<count;i++){
    const a=3*i,j=representative[i]
    const b=j*3
    if(mobility&&!mobility[i]){
      strength[j]=-1
      d[b]=d[b+1]=d[b+2]=0
    }else if(strength[j]>=0&&lift[i]>strength[j]){
      strength[j]=lift[i]
      d[b]=n[a]*lift[i];d[b+1]=n[a+1]*lift[i];d[b+2]=n[a+2]*lift[i]
    }
  }
  for(let k=0;k<edges.length;k+=2){
    const a=3*edges[k],b=3*edges[k+1]
    const x=p[a]-p[b],y=p[a+1]-p[b+1],z=p[a+2]-p[b+2]
    lengths[k/2]=x*x+y*y+z*z
  }
  // Spread the larger correction to its immediate neighbours first. A
  // shallow gradient leaves room to settle competing contacts and pins.
  // Bound the difference of the correction vectors, which also bounds
  // final edge length by the triangle inequality.
  for(let pass=0;pass<8;pass++){
    let changed=false
    const budget=pass<4?.16:.36
    for(let k=0;k<edges.length;k+=2){
      const i=representative[edges[k]],j=representative[edges[k+1]]
      const a=3*i,b=3*j,x=d[a]-d[b],y=d[a+1]-d[b+1],z=d[a+2]-d[b+2]
      const diff=x*x+y*y+z*z,limit=budget*lengths[k/2]
      if(diff<=limit+1e-18)continue
      changed=true
      const excess=1-Math.sqrt(limit/diff)
      let move
      if(strength[i]<0)move=0
      else if(strength[j]<0)move=1
      else if(pass>=4)move=.5
      else{
        const u=d[a]*d[a]+d[a+1]*d[a+1]+d[a+2]*d[a+2]
        const v=d[b]*d[b]+d[b+1]*d[b+1]+d[b+2]*d[b+2]
        move=u>v?0:u<v?1:.5
      }
      const left=excess*move,right=excess-left
      d[a]-=left*x;d[a+1]-=left*y;d[a+2]-=left*z
      d[b]+=right*x;d[b+1]+=right*y;d[b+2]+=right*z
    }
    if(!changed)break
  }
  return d
}

function inverted(p,q,a,b,c){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const X=q[b]-q[a],Y=q[b+1]-q[a+1],Z=q[b+2]-q[a+2]
  const U=q[c]-q[a],V=q[c+1]-q[a+1],W=q[c+2]-q[a+2]
  const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u
  return nx*(Y*W-Z*V)+ny*(Z*U-X*W)+nz*(X*V-Y*U)<.05*(nx*nx+ny*ny+nz*nz)
}

export function applyContact(target,work,lift,skin,distances){
  const {positions:p,indices:t}=target
  const edges=contactEdges(target,work),count=lift.length
  const representative=weld(target,work,edges)
  const d=displacement(target,work,lift,edges,representative)
  const {first,links,lengths}=work
  // A correction away from the torso may still enter a lowered arm. Keep
  // the original fit in those places and fade the correction locally. A
  // bound on the change in weight leaves room for the gradient above.
  const weight=work.weight??=new Float64Array(count),queued=work.queued??=new Uint8Array(count)
  const queue=work.queue??=new Uint32Array(count)
  weight.fill(1)
  let start=0,end=0
  function limit(i,value=0){
    if(value>=weight[i])return
    weight[i]=value
    if(!queued[i]){queued[i]=1;queue[end++%count]=i}
  }
  if(skin)for(let i=0;i<count;i++){
    if(representative[i]!==i)continue
    const a=3*i,x=d[a],y=d[a+1],z=d[a+2]
    if(!(x||y||z))continue
    const size=Math.sqrt(x*x+y*y+z*z)
    if(distances&&1.25*size+1e-6<distances[i])continue
    if(skin.sweep(p[a],p[a+1],p[a+2],1.25*x,1.25*y,1.25*z,.003)<1)limit(i)
  }
  for(let k=0;k<edges.length;k+=2){
    const i=representative[edges[k]],j=representative[edges[k+1]]
    const a=3*i,b=3*j,x=d[a]-d[b],y=d[a+1]-d[b+1],z=d[a+2]-d[b+2]
    // Even a badly conditioned fan of tiny triangles cannot violate the
    // bound when the iterative projection runs out of passes.
    if(x*x+y*y+z*z>.49*lengths[k/2]+1e-18){
      limit(i);limit(j)
    }
  }
  const q=work.result??=new Float32Array(p.length),dirty=work.dirty??=new Uint8Array(count)
  const room=distances&&(work.room??=new Float32Array(count))
  q.set(p)
  do{
    // Only neighbours of a newly limited vertex can require a smaller
    // correction. Follow welded edges instead of sweeping every panel.
    while(start<end){
      const i=queue[start++%count]
      queued[i]=0
      for(let k=first[i];k>=0;k=links[k]){
        const j=representative[edges[k^1]],a=3*j
        if(weight[j]<=weight[i])continue
        const size=d[a]*d[a]+d[a+1]*d[a+1]+d[a+2]*d[a+2]
        if(size)limit(j,weight[i]+.28*Math.sqrt(lengths[k>>1]/size))
      }
    }
    for(let i=0;i<count;i++){
      const a=3*i,b=3*representative[i],w=weight[representative[i]]
      const x=Math.fround(p[a]+w*d[b]),y=Math.fround(p[a+1]+w*d[b+1]),z=Math.fround(p[a+2]+w*d[b+2])
      dirty[i]=q[a]!==x||q[a+1]!==y||q[a+2]!==z
      q[a]=x;q[a+1]=y;q[a+2]=z
      if(room){
        const dx=x-p[a],dy=y-p[a+1],dz=z-p[a+2]
        room[i]=Math.max(0,distances[i]-Math.sqrt(dx*dx+dy*dy+dz*dz)-1e-6)
      }
    }
    // Even a modest shift can flip a thin face across its longest side.
    for(let k=0;k<t.length;k+=3){
      const i=t[k],j=t[k+1],l=t[k+2]
      if((dirty[i]||dirty[j]||dirty[l])&&inverted(p,q,3*i,3*j,3*l)){
        limit(representative[i]);limit(representative[j]);limit(representative[l])
      }
    }
    // Two safe endpoints can still bridge a narrow obstacle. If they do,
    // protect that edge too. Each repeat fixes at least one new vertex.
    if(skin)for(let k=0;k<edges.length;k+=2){
      const i=edges[k],j=edges[k+1]
      if(!(dirty[i]||dirty[j]))continue
      const a=3*i,b=3*j
      const x=q[a],y=q[a+1],z=q[a+2],X=q[b],Y=q[b+1],Z=q[b+2]
      const dx=X-x,dy=Y-y,dz=Z-z
      // The two endpoint clearance balls cover the complete edge.
      if(room&&(room[i]+room[j])**2>dx*dx+dy*dy+dz*dz)continue
      if(skin.sweep(x,y,z,dx,dy,dz,0,null,'edge')<1){
        limit(representative[i]);limit(representative[j])
      }
    }
  }while(start<end)
  p.set(q)
}
