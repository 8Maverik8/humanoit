import {layerTree} from './cloth-contact.js'
import {weld} from './pattern-weld.js'

// A jacket is draped on its own, with room for a shirt. Drawn together, the
// shirt lies flat under it, and the jacket gives way only where it must.

// Edges between drawn vertices, with sewn copies counted once, and the
// vertices along the free edges of the cloth.
export function neighbours(pattern,edges,refined){
  const {map,groups}=weld(pattern),base=map.length,shared=base+edges.length/2
  const of=new Uint32Array(shared),between=new Map(),seen=new Map(),list=[]
  map.forEach((id,i)=>{of[i]=groups[id][0]})
  for(let i=0,id=base;i<edges.length;i+=2,id++){
    const a=of[edges[i]],b=of[edges[i+1]],key=Math.min(a,b)*base+Math.max(a,b)
    if(!between.has(key))between.set(key,id)
    of[id]=between.get(key)
  }
  for(let k=0;k<refined.length;k++){
    const a=of[refined[k]],b=of[refined[k-k%3+(k+1)%3]],key=Math.min(a,b)*shared+Math.max(a,b)
    if(a===b)continue
    seen.set(key,(seen.get(key)??0)+1)
    if(seen.get(key)===1)list.push(a,b)
  }
  const rim=new Uint8Array(shared)
  for(const [key,uses] of seen)if(uses===1)rim[Math.floor(key/shared)]=rim[key%shared]=1
  return {of,rim,edges:Uint32Array.from(list)}
}

// Vertices are 1 on the trunk, 2 on an arm and 3 on a seam between them.
export function refinedParts({positions,indices},base,edges,side,turned,collar){
  const of=new Uint8Array(positions.length/3),over=new Uint8Array(of.length)
  of.set(side)
  if(turned)over.set(turned)
  for(let i=0,id=base;i<edges.length;i+=2,id++){
    const a=edges[i],b=edges[i+1]
    of[id]=side[a]&side[b]||side[a]|side[b]
    over[id]=turned?Math.max(turned[a],turned[b]):0
  }
  const all={trunk:[],arms:[]},inner={trunk:[],arms:[]}
  for(let k=0;k<indices.length;k+=3){
    const [a,b,c]=indices.subarray(k,k+3),part=of[a]&of[b]&of[c]&2?'arms':'trunk'
    all[part].push(a,b,c)
    // The stand of a collar faces the neck. It covers nothing either.
    if(!(over[a]|over[b]|over[c])&&!(collar[a]&&collar[b]&&collar[c]))inner[part].push(a,b,c)
  }
  const surface=list=>({positions,indices:Uint32Array.from(list)})
  // Both sides of every sheet, for looking out from the skin.
  const reverse=list=>list.map((_,i)=>list[i-i%3+2-i%3])
  const both=lists=>({trunk:surface(lists.trunk),arms:surface(lists.arms)})
  return {of,over,all:both(all),inner:both(inner),sheets:both({trunk:all.trunk.concat(all.arms),arms:reverse(all.trunk.concat(all.arms))})}
}
export function partTrees(parts){
  const tree=part=>{
    if(!part.indices.length)return null
    const tree=layerTree(part)
    tree.refit()
    return tree
  }
  return {trunk:tree(parts.trunk),arms:tree(parts.arms)}
}
const each=(on,trees,visit)=>{
  if(on&1&&trees.trunk)visit(trees.trunk)
  if(on&2&&trees.arms)visit(trees.arms)
}

const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
const gapOf=t=>t.dx*t.nx+t.dy*t.ny+t.dz*t.nz
const beside=(t,gap)=>t.dx*t.dx+t.dy*t.dy+t.dz*t.dz-gap*gap
// Bring covered cloth inside the coat, but never closer than the skin allows.
// Returns 1 for the vertices below the coat and 2 for those out of sight.
export function pressUnder(p,of,{inner:cover,sheets,opaque=true},skin,thickness,links,collar){
  const before=p.slice(),under=new Uint8Array(of.length),room=.003,swing=.1
  const move=(k,t,d)=>{p[k]+=t.nx*d;p[k+1]+=t.ny*d;p[k+2]+=t.nz*d}
  const inside=i=>{
    const k=3*i
    for(let pass=0;pass<2;pass++)each(of[i],cover,t=>{
      if(!t.closest(p[k],p[k+1],p[k+2],.04))return
      const gap=gapOf(t),past=Math.sqrt(Math.max(0,beside(t,gap)))
      // Ease the cloth in just outside an edge of the coat.
      const share=1-past/.009
      if(share<=0)return
      if(share===1&&gap>-.03||past<.003)under[i]=1
      if(gap>-room)move(k,t,share*share*(-room-gap))
    })
  }
  const outside=i=>{
    const k=3*i
    each(of[i],skin,t=>{
      if(!t.closest(p[k],p[k+1],p[k+2],.03))return
      const gap=gapOf(t)
      if(gap<thickness+.0006)move(k,t,thickness+.0006-gap)
    })
  }
  // A shirt collar and the coat collar both fold over. Which face is nearest
  // says little there, so look out from the neck for the first sheet instead.
  // Take the cloth in gradually above the edge of the coat.
  const look=.05,first=(x,y,z,{nx,ny,nz},look=.05)=>
    look*Math.min(...Object.values(sheets).map(s=>s.sweep(x,y,z,nx*look,ny*look,nz*look,0)))
  const tuck=i=>{
    const k=3*i,t=skin.trunk
    if(!t?.closest(p[k],p[k+1],p[k+2],.06))return
    const {nx,ny,nz}=t,out=gapOf(t),x=p[k]-t.dx,y=p[k+1]-t.dy,z=p[k+2]-t.dz
    let to=out
    for(const down of [0,.004,.008,.012]){
      const far=first(x,y-down,z,{nx,ny,nz})
      if(far>=look)continue
      if(!down)under[i]=1
      to=Math.min(to,far-room+.7*down)
    }
    if(to<out)move(k,{nx,ny,nz},Math.max(to,thickness+.0006)-out)
  }
  for(let i=0;i<of.length;i++)collar[i]?tuck(i):inside(i)
  easePush(before,p,links,3)
  for(let i=0;i<of.length;i++)outside(i)
  // A sheer coat still presses on the shirt, but the fabric and buttons
  // remain visible through it, including in motion.
  if(opaque)sink()
  else under.fill(0)
  return under

  // Cloth that nobody can see lies on the skin. It cannot show in the folds
  // of an armpit then. Keep a margin around every opening of the coat.
  function sink(){
    let seen=Uint8Array.from(of,(sides,i)=>{
      if(links.of[i]!==i)return 0
      const k=3*i
      let open=1
      each(sides,skin,t=>{
        if(!t.closest(p[k],p[k+1],p[k+2],.2))return
        // A sleeve can hang a hand's width below the arm.
        const far=Math.max(look,.02+1.6*Math.hypot(t.dx,t.dy,t.dz))
        const from=[p[k]-t.dx+t.nx*.0005,p[k+1]-t.dy+t.ny*.0005,p[k+2]-t.dz+t.nz*.0005]
        // A swinging sleeve hangs lower still. Only its inside counts there,
        // as the side of the coat can be just as near to a bare wrist.
        if(first(...from,t,far)<far||sides===2&&sheets.arms.sweep(...from,t.nx*swing,t.ny*swing,t.nz*swing,0)<1)open=0
      })
      return open
    })
    seen=keepOpenings(seen)
    for(let ring=0;ring<4;ring++){
      const next=seen.slice()
      for(let k=0;k<links.edges.length;k+=2){
        const a=links.edges[k],b=links.edges[k+1]
        if(seen[a])next[b]=1
        if(seen[b])next[a]=1
      }
      seen=next
    }
    for(let i=0;i<of.length;i++)if(!seen[links.of[i]]){
      const k=3*i
      let best=null,near=Infinity
      each(of[i],skin,t=>{
        if(!t.closest(p[k],p[k+1],p[k+2],.06))return
        const gap=Math.abs(gapOf(t))
        if(gap<near){near=gap;best=[.0008-gapOf(t),t.nx,t.ny,t.nz]}
      })
      if(best)for(let j=0;j<3;j++)p[k+j]+=best[0]*best[j+1]
      under[i]=2
    }
  }

  // In a deep fold the coat can lie closer than the skin, and the cloth there
  // looks uncovered. An opening of the coat shows a collar, a cuff or a hem.
  function keepOpenings(seen){
    const real=seen.map((open,i)=>open&links.rim[i]),next=[...real.keys()].filter(i=>real[i])
    const around=new Map()
    for(let k=0;k<links.edges.length;k++){
      const i=links.edges[k],j=links.edges[k^1]
      if(seen[i]&&seen[j])around.has(i)?around.get(i).push(j):around.set(i,[j])
    }
    while(next.length)for(const j of around.get(next.pop())??[])if(!real[j]){real[j]=1;next.push(j)}
    return real
  }
}
// Keep the lapels and the collar leaf on top of the cloth they turn over.
export function clearTurned(p,over,on,tree,margin){
  for(let i=0;i<over.length;i++)if(over[i]>1&&on(i)){
    const k=3*i
    if(!tree.closest(p[k],p[k+1],p[k+2],.012))continue
    const gap=gapOf(tree)
    if(gap>=margin||beside(tree,gap)>margin*margin)continue
    const d=margin-gap
    p[k]+=tree.nx*d;p[k+1]+=tree.ny*d;p[k+2]+=tree.nz*d
  }
}
// Leave room for the shirt between the coat and the skin.
export function clearSkin(p,of,skin,margin,skip){
  for(let i=0;i<of.length;i++)if(!skip[i])each(of[i],skin,t=>{
    const k=3*i
    if(!t.closest(p[k],p[k+1],p[k+2],.02))return
    const d=margin-gapOf(t)
    if(d>0){p[k]+=t.nx*d;p[k+1]+=t.ny*d;p[k+2]+=t.nz*d}
  })
}
// A fold of the trousers can stand up through the body of the coat. The nearest
// point then lies on its side. Look in from outside the coat for its crest.
export function clearFolds(p,sides,indices,{of,edges},trees,margin){
  const n=of.length,reach=.035,face=[0,0,0]
  let normal=new Float32Array(3*n)
  for(let k=0;k<indices.length;k+=3){
    const [a,b,c]=[3*indices[k],3*indices[k+1],3*indices[k+2]]
    for(let j=0;j<3;j++){
      const u=(j+1)%3,v=(j+2)%3
      face[j]=(p[b+u]-p[a+u])*(p[c+v]-p[a+v])-(p[b+v]-p[a+v])*(p[c+u]-p[a+u])
    }
    for(let e=k;e<k+3;e++)for(let j=0;j<3;j++)normal[3*of[indices[e]]+j]+=face[j]
  }
  for(let pass=0;pass<4;pass++){
    const next=normal.slice()
    for(let k=0;k<edges.length;k+=2)for(let j=0;j<3;j++){
      next[3*edges[k]+j]+=normal[3*edges[k+1]+j];next[3*edges[k+1]+j]+=normal[3*edges[k]+j]
    }
    normal=next
  }
  for(let i=0;i<n;i++)if(sides[i]===1){
    const k=3*i,m=3*of[i],l=Math.hypot(normal[m],normal[m+1],normal[m+2])
    if(!l)continue
    const [x,y,z]=[normal[m]/l*reach,normal[m+1]/l*reach,normal[m+2]/l*reach]
    for(const tree of trees){
      const hit=tree.sweep(p[k]+x,p[k+1]+y,p[k+2]+z,-x,-y,-z,0)
      if(hit===1)continue
      const d=1-hit+margin/reach
      p[k]+=x*d;p[k+1]+=y*d;p[k+2]+=z*d
    }
  }
}
// Lift the coat off whatever still stands out below it.
export function clearCovered(p,of,trees,margin,skip){
  for(let i=0;i<of.length;i++)if(!skip[i]){
    const k=3*i
    for(let pass=0;pass<2;pass++)each(of[i],trees,t=>{
      if(!t.closest(p[k],p[k+1],p[k+2],.012))return
      const gap=gapOf(t)
      if(gap>=margin||beside(t,gap)>margin*margin)return
      const d=margin-gap
      p[k]+=t.nx*d;p[k+1]+=t.ny*d;p[k+2]+=t.nz*d
    })
  }
}

// Stiff cloth bridges a waistband or a cuff below it. Spread each push over
// the cloth around it, so the edge of an inner layer does not print through.
// A waistband that stands well off the body needs a longer slope than a cuff.
export function easePush(before,p,{of,edges},passes){
  const n=of.length,push=new Float32Array(3*n),sum=new Float32Array(3*n),count=new Uint16Array(n)
  for(let i=0;i<n;i++){
    const a=3*i,b=3*of[i],x=p[a]-before[a],y=p[a+1]-before[a+1],z=p[a+2]-before[a+2]
    if(x*x+y*y+z*z<=push[b]**2+push[b+1]**2+push[b+2]**2)continue
    push[b]=x;push[b+1]=y;push[b+2]=z
  }
  let most=0
  for(let k=0;k<3*n;k+=3)most=Math.max(most,push[k]**2+push[k+1]**2+push[k+2]**2)
  // Round off a high crest at the end, and start it higher to allow for that.
  const reach=clamp(Math.sqrt(most)/.006,1,5),free=passes==null?Math.round(2*(reach-1)):0
  passes??=Math.round(26*reach)
  if(free)for(let k=0;k<3*n;k+=3){
    const size=Math.hypot(push[k],push[k+1],push[k+2]),more=1+.006*clamp((size-.003)/.007,0,1)/(size||1)
    push[k]*=more;push[k+1]*=more;push[k+2]*=more
  }
  const least=push.slice()
  for(const i of edges)count[i]++
  while(passes--){
    sum.fill(0)
    for(let k=0;k<edges.length;k+=2){
      const a=3*edges[k],b=3*edges[k+1]
      for(let j=0;j<3;j++){sum[a+j]+=push[b+j];sum[b+j]+=push[a+j]}
    }
    for(let i=0;i<n;i++)if(count[i]){
      const k=3*i,c=.98/count[i]
      let x=sum[k]*c,y=sum[k+1]*c,z=sum[k+2]*c
      const [u,v,w]=[least[k],least[k+1],least[k+2]],need=u*u+v*v+w*w
      const lack=need&&passes>=free?Math.max(0,1-(x*u+y*v+z*w)/need):0
      push[k]=x+lack*u;push[k+1]=y+lack*v;push[k+2]=z+lack*w
    }
  }
  for(let i=0;i<n;i++)for(let j=0;j<3;j++)p[3*i+j]=before[3*i+j]+push[3*of[i]+j]
}
