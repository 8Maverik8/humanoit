// Moves a groom from the head it was authored on to another head of the same
// topology. Every strand rides rigidly with the skin under its root: the place
// is the closest point of the old head, the turn is that of the skin around the
// three corners there, so lengths and widths stay as authored. Unlike the
// binding of hair-studio/groom, which follows expressions, this is the single
// refit from one identity to another.

// Above this median distance of the roots a head is not the one of the groom.
export const maxRootGap=.003

const maxRings=16,leafSize=8

const check=(ok,label)=>{if(!ok)throw Error('The groom cannot be moved · '+label)}
const finite=a=>{for(let i=0;i<a.length;i++)if(!Number.isFinite(a[i]))return false;return true}

function checkInput(groom,rest,triangles){
  const {offsets,positions}=groom
  check(rest.length>=9&&rest.length%3===0&&finite(rest),'head positions')
  check(triangles.length>=3&&triangles.length%3===0,'head triangles')
  const count=rest.length/3
  for(let i=0;i<triangles.length;i++)check(triangles[i]<count&&triangles[i]>=0,'head triangles')
  const strands=offsets.length-1
  check(strands>=1&&offsets[0]===0&&3*offsets[strands]===positions.length,'strand offsets')
  for(let s=0;s<strands;s++)check(offsets[s+1]>offsets[s],'strand offsets')
  check(finite(positions),'strand positions')
}

// A tree of boxes over the triangles which have an area.
function boxTree(rest,triangles){
  const all=triangles.length/3,order=new Uint32Array(all),centre=new Float64Array(3*all)
  let used=0
  for(let t=0;t<all;t++){
    const a=3*triangles[3*t],b=3*triangles[3*t+1],c=3*triangles[3*t+2]
    const ux=rest[b]-rest[a],uy=rest[b+1]-rest[a+1],uz=rest[b+2]-rest[a+2]
    const vx=rest[c]-rest[a],vy=rest[c+1]-rest[a+1],vz=rest[c+2]-rest[a+2]
    if(!Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx))continue
    for(let d=0;d<3;d++)centre[3*t+d]=(rest[a+d]+rest[b+d]+rest[c+d])/3
    order[used++]=t
  }
  check(used,'the head has no surface')
  const build=(from,to)=>{
    const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
    for(let i=from;i<to;i++)for(let k=0;k<3;k++){
      const v=3*triangles[3*order[i]+k]
      for(let d=0;d<3;d++){
        box[d]=Math.min(box[d],rest[v+d])
        box[3+d]=Math.max(box[3+d],rest[v+d])
      }
    }
    const node={box,from,to,left:null,right:null}
    if(to-from>leafSize){
      let axis=0
      for(let d=1;d<3;d++)if(box[3+d]-box[d]>box[3+axis]-box[axis])axis=d
      order.subarray(from,to).sort((a,b)=>centre[3*a+axis]-centre[3*b+axis])
      const middle=from+to>>1
      node.left=build(from,middle)
      node.right=build(middle,to)
    }
    return node
  }
  return {root:build(0,used),order}
}

// The closest point of triangle abc to p as weights of its corners, after
// Ericson. Returns the squared distance.
function closestOnTriangle(rest,a,b,c,px,py,pz,weights){
  const ax=rest[a],ay=rest[a+1],az=rest[a+2]
  const abx=rest[b]-ax,aby=rest[b+1]-ay,abz=rest[b+2]-az
  const acx=rest[c]-ax,acy=rest[c+1]-ay,acz=rest[c+2]-az
  const apx=px-ax,apy=py-ay,apz=pz-az
  const d1=abx*apx+aby*apy+abz*apz,d2=acx*apx+acy*apy+acz*apz
  const bpx=apx-abx,bpy=apy-aby,bpz=apz-abz
  const d3=abx*bpx+aby*bpy+abz*bpz,d4=acx*bpx+acy*bpy+acz*bpz
  const cpx=apx-acx,cpy=apy-acy,cpz=apz-acz
  const d5=abx*cpx+aby*cpy+abz*cpz,d6=acx*cpx+acy*cpy+acz*cpz
  const va=d3*d6-d5*d4,vb=d5*d2-d1*d6,vc=d1*d4-d3*d2
  let v,w
  if(d1<=0&&d2<=0){v=0;w=0}
  else if(d3>=0&&d4<=d3){v=1;w=0}
  else if(vc<=0&&d1>=0&&d3<=0){v=d1/(d1-d3);w=0}
  else if(d6>=0&&d5<=d6){v=0;w=1}
  else if(vb<=0&&d2>=0&&d6<=0){v=0;w=d2/(d2-d6)}
  else if(va<=0&&d4>=d3&&d5>=d6){w=(d4-d3)/(d4-d3+d5-d6);v=1-w}
  else{v=vb/(va+vb+vc);w=vc/(va+vb+vc)}
  weights[0]=1-v-w;weights[1]=v;weights[2]=w
  const x=apx-v*abx-w*acx,y=apy-v*aby-w*acy,z=apz-v*abz-w*acz
  return x*x+y*y+z*z
}

function boxDistance(box,x,y,z){
  const dx=Math.max(box[0]-x,0,x-box[3]),dy=Math.max(box[1]-y,0,y-box[4]),dz=Math.max(box[2]-z,0,z-box[5])
  return dx*dx+dy*dy+dz*dz
}

// Finds the closest triangle. hit takes its corners, their weights and the
// squared distance.
function search(rest,triangles,{root,order}){
  const hit={corners:[0,0,0],weights:[0,0,0],square:0},weights=[0,0,0]
  let x,y,z
  const visit=node=>{
    if(!node.left){
      for(let i=node.from;i<node.to;i++){
        const t=3*order[i],a=triangles[t],b=triangles[t+1],c=triangles[t+2]
        const square=closestOnTriangle(rest,3*a,3*b,3*c,x,y,z,weights)
        if(square<hit.square){
          hit.square=square
          hit.corners[0]=a;hit.corners[1]=b;hit.corners[2]=c
          hit.weights[0]=weights[0];hit.weights[1]=weights[1];hit.weights[2]=weights[2]
        }
      }
      return
    }
    let {left,right}=node,near=boxDistance(left.box,x,y,z),far=boxDistance(right.box,x,y,z)
    if(far<near){[left,right]=[right,left];[near,far]=[far,near]}
    if(near<hit.square)visit(left)
    if(far<hit.square)visit(right)
  }
  return (positions,p)=>{
    x=positions[p];y=positions[p+1];z=positions[p+2]
    hit.square=Infinity
    visit(root)
    check(hit.square<Infinity,'no closest skin')
    return hit
  }
}

// The proper rotation nearest to the row major 3x3 matrix m, never a
// reflection: the largest eigenvector of Horn's 4x4 matrix is its quaternion.
// Jacobi rotations find it without the outliers of an iterated polar.
export function nearestRotation(m,out){
  const [a,b,c,d,e,f,g,h,i]=m
  const A=[[a+e+i,h-f,c-g,d-b],[h-f,a-e-i,b+d,c+g],[c-g,b+d,e-a-i,f+h],[d-b,c+g,f+h,i-a-e]]
  const V=[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]
  let scale=0
  for(const row of A)for(const x of row)scale+=Math.abs(x)
  for(let step=0;step<80;step++){
    let p=0,q=1
    for(let r=0;r<4;r++)for(let s=r+1;s<4;s++)if(Math.abs(A[r][s])>Math.abs(A[p][q])){p=r;q=s}
    if(Math.abs(A[p][q])<=1e-15*scale)break
    const angle=.5*Math.atan2(2*A[p][q],A[p][p]-A[q][q]),C=Math.cos(angle),S=Math.sin(angle)
    for(let r=0;r<4;r++){
      const x=A[r][p],y=A[r][q]
      A[r][p]=C*x+S*y
      A[r][q]=C*y-S*x
    }
    for(let r=0;r<4;r++){
      const x=A[p][r],y=A[q][r],u=V[r][p],v=V[r][q]
      A[p][r]=C*x+S*y
      A[q][r]=C*y-S*x
      V[r][p]=C*u+S*v
      V[r][q]=C*v-S*u
    }
  }
  let best=0
  for(let r=1;r<4;r++)if(A[r][r]>A[best][best])best=r
  const w=V[0][best],x=V[1][best],y=V[2][best],z=V[3][best]
  out[0]=1-2*(y*y+z*z);out[1]=2*(x*y-z*w);out[2]=2*(x*z+y*w)
  out[3]=2*(x*y+z*w);out[4]=1-2*(x*x+z*z);out[5]=2*(y*z-x*w)
  out[6]=2*(x*z-y*w);out[7]=2*(y*z+x*w);out[8]=1-2*(x*x+y*y)
  return out
}

// The turn of the skin around a vertex: the rotation which best takes the patch
// of its rings from the old head to the new one, each about its plain mean.
function patchTurns(rest,target,triangles,rings){
  const count=rest.length/3
  // Neighbours of every vertex, one list after another.
  const start=new Uint32Array(count+1),next=new Uint32Array(2*triangles.length)
  for(let i=0;i<triangles.length;i++)start[triangles[i]+1]+=2
  for(let v=0;v<count;v++)start[v+1]+=start[v]
  const end=start.slice(0,count)
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const v=triangles[i+k]
    next[end[v]++]=triangles[i+(k+1)%3]
    next[end[v]++]=triangles[i+(k+2)%3]
  }
  const seen=new Uint32Array(count),patch=new Uint32Array(count),known=new Map()
  let mark=0
  return vertex=>{
    let turn=known.get(vertex)
    if(turn)return turn
    seen[vertex]=++mark
    patch[0]=vertex
    let size=1
    for(let ring=0,from=0;ring<rings;ring++){
      const to=size
      for(;from<to;from++)for(let k=start[patch[from]],e=start[patch[from]+1];k<e;k++){
        const v=next[k]
        if(seen[v]!==mark){seen[v]=mark;patch[size++]=v}
      }
    }
    const a=[0,0,0],b=[0,0,0]
    for(let i=0;i<size;i++)for(let d=0;d<3;d++){
      a[d]+=rest[3*patch[i]+d]/size
      b[d]+=target[3*patch[i]+d]/size
    }
    const m=new Float64Array(9)
    for(let i=0;i<size;i++){
      const v=3*patch[i]
      for(let r=0;r<3;r++)for(let c=0;c<3;c++)m[3*r+c]+=(target[v+r]-b[r])*(rest[v+c]-a[c])
    }
    known.set(vertex,turn=nearestRotation(m,new Float64Array(9)))
    return turn
  }
}

// How far the roots are from a head, in metres. A groom only sits on the head it
// was made for, or on one equal to it there: see maxRootGap.
export function rootGap({groom,rest,triangles}){
  checkInput(groom,rest,triangles)
  const find=search(rest,triangles,boxTree(rest,triangles))
  const gaps=new Float64Array(groom.offsets.length-1)
  for(let s=0;s<gaps.length;s++)gaps[s]=Math.sqrt(find(groom.positions,3*groom.offsets[s]).square)
  gaps.sort()
  const half=gaps.length>>1
  return {median:gaps.length%2?gaps[half]:(gaps[half-1]+gaps[half])/2,max:gaps[gaps.length-1]}
}

// The positions of the groom on the target head. rest and target are the two
// heads in the frame of the groom, triangles their common topology, rings the
// size of the skin patch which turns a corner.
export function moveStrands({groom,rest,triangles,target,rings}){
  checkInput(groom,rest,triangles)
  check(target.length===rest.length&&finite(target),'target head positions')
  check(Number.isInteger(rings)&&rings>=1&&rings<=maxRings,'rings')
  const {offsets,positions}=groom
  const find=search(rest,triangles,boxTree(rest,triangles)),turnAt=patchTurns(rest,target,triangles,rings)
  const out=new Float32Array(positions.length)
  const sum=new Float64Array(9),R=new Float64Array(9),from=[0,0,0],to=[0,0,0]
  for(let s=0;s<offsets.length-1;s++){
    const {corners,weights}=find(positions,3*offsets[s])
    sum.fill(0);from.fill(0);to.fill(0)
    for(let k=0;k<3;k++){
      const v=corners[k],weight=weights[k],turn=turnAt(v)
      for(let j=0;j<9;j++)sum[j]+=weight*turn[j]
      for(let d=0;d<3;d++){
        from[d]+=weight*rest[3*v+d]
        to[d]+=weight*target[3*v+d]
      }
    }
    nearestRotation(sum,R)
    for(let p=offsets[s];p<offsets[s+1];p++){
      const x=positions[3*p]-from[0],y=positions[3*p+1]-from[1],z=positions[3*p+2]-from[2]
      for(let k=0;k<3;k++)out[3*p+k]=to[k]+R[3*k]*x+R[3*k+1]*y+R[3*k+2]*z
    }
  }
  return out
}
