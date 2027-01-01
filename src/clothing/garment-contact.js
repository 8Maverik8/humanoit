import {layerTree} from './cloth-contact.js'
import {advanceContact,radialEnvelope,resetContactHistory} from './garment-motion-contact.js'
import {applyContact,contactEdges} from './garment-contact-constraints.js'

const versions=new WeakMap(),buffers=new WeakMap()
function contactTree(surface){
  const tree=layerTree(surface)
  if(surface.geometryVersion==null||versions.get(tree)!==surface.geometryVersion){
    tree.refit()
    versions.set(tree,surface.geometryVersion)
  }
  return tree
}

export function resetLayerContact(target){
  resetContactHistory(target)
  buffers.delete(target)
}

// Sweep inward from outside. Open hems remain open.
export function solveLayerContact(target,colliders,options={}){
  if(!colliders.length)return resetLayerContact(target)
  const {positions:p,directions:normal,topology:{offsets,neighbors},indices:t,mobility}=target
  const {reach=.045,gap=.002,passes=4,preview,joints,bindings,active}=options
  const count=p.length/3,trees=colliders.map(contactTree)
  const gaps=colliders.map(s=>gap+(target.halfThickness??0)+(s.halfThickness??0))
  let work=buffers.get(target)
  if(!work||work.lift.length!==count){
    work={lift:new Float32Array(count),temp:new Float32Array(count)}
    buffers.set(target,work)
  }
  const {lift,temp}=work
  function probe(px,py,pz,x,y,z,range=reach,targets=trees){
    const length=Math.sqrt(x*x+y*y+z*z)
    if(length<.5)return 0
    const dx=x/length,dy=y/length,dz=z/length
    let required=0
    for(let k=0;k<targets.length;k++){
      const tree=targets[k],gap=gaps[k]
      const box=targets===trees&&colliders[k].bounds
      if(box){
        const r=Math.max(range,gap)
        if(py+r<box.min.y||py-r>box.max.y||px+r<box.min.x||px-r>box.max.x||pz+r<box.min.z||pz-r>box.max.z)continue
      }
      const travel=tree.sweep(px+dx*range,py+dy*range,pz+dz*range,
        -dx*(range+gap),-dy*(range+gap),-dz*(range+gap),0,null,'probe')
      required=Math.max(required,(1-travel)*(range+gap)/length)
    }
    return required
  }
  const edges=contactEdges(target,work)
  // Reuse the same triangle samples for the displayed pose and each
  // intermediate one. Restrict an optional motion mask to those substeps.
  function sample(p,n,trees,weight=1,mask){
    for(let i=0;i<count;i++){
      if(mask&&!mask[i])continue
      const j=3*i
      const d=probe(p[j],p[j+1],p[j+2],n[j],n[j+1],n[j+2],reach,trees)
      lift[i]=Math.max(lift[i],d*weight)
    }
    // Edge and centroid hits catch narrow trim between vertex probes.
    for(let k=0;k<edges.length;k+=2){
      const i=edges[k],j=edges[k+1],a=3*i,b=3*j
      if(mask&&!mask[i]&&!mask[j])continue
      const dx=p[a]-p[b],dy=p[a+1]-p[b+1],dz=p[a+2]-p[b+2]
      // On a dense panel the two endpoints and neighbouring centroids
      // already provide probes within 3 mm. Split the longer spans.
      if(dx*dx+dy*dy+dz*dz<=.006*.006)continue
      const d=weight*probe(.5*(p[a]+p[b]),.5*(p[a+1]+p[b+1]),.5*(p[a+2]+p[b+2]),
        .5*(n[a]+n[b]),.5*(n[a+1]+n[b+1]),.5*(n[a+2]+n[b+2]),reach,trees)
      if(d>0){
        lift[i]=Math.max(lift[i],d)
        lift[j]=Math.max(lift[j],d)
      }
    }
    for(let k=0;k<t.length;k+=3){
      if(mask&&!mask[t[k]]&&!mask[t[k+1]]&&!mask[t[k+2]])continue
      const a=3*t[k],b=3*t[k+1],c=3*t[k+2]
      const x=n[a]+n[b]+n[c],y=n[a+1]+n[b+1]+n[c+1],z=n[a+2]+n[b+2]+n[c+2]
      const d=weight*probe((p[a]+p[b]+p[c])/3,(p[a+1]+p[b+1]+p[c+1])/3,(p[a+2]+p[b+2]+p[c+2])/3,
        x/3,y/3,z/3,reach,trees)
      if(d>0)for(let j=k;j<k+3;j++){
        const v=3*t[j]
        if(n[v]*x+n[v+1]*y+n[v+2]*z>0)lift[t[j]]=Math.max(lift[t[j]],d)
      }
    }
  }
  lift.fill(0)
  if(bindings&&joints)radialEnvelope(target,joints,bindings,probe,lift)
  sample(p,normal,trees)
  advanceContact(target,colliders,preview,lift,sample,active)
  if(mobility)for(let i=0;i<count;i++)if(!mobility[i])lift[i]=0
  if(!lift.some(d=>d>1e-7))return
  // Smooth only the displacement. Reapply the measured lower bound on
  // every pass so smoothing cannot pull the surface back through a seam.
  for(let pass=0;pass<passes;pass++){
    const from=pass%2?temp:lift,to=pass%2?lift:temp
    for(let i=0;i<count;i++){
      const lo=offsets[i],hi=offsets[i+1]
      let sum=0,peak=0
      for(let k=lo;k<hi;k+=2){
        const other=neighbors[k],a=3*i,b=3*other
        if(normal[a]*normal[b]+normal[a+1]*normal[b+1]+normal[a+2]*normal[b+2]<=0)continue
        const d=from[other]
        sum+=d
        peak=Math.max(peak,d)
      }
      to[i]=mobility&&!mobility[i]?0:hi===lo?from[i]:Math.max(from[i],.5*peak+sum/(hi-lo))
    }
  }
  if(passes%2)lift.set(temp)
  applyContact(target,work,lift,options.skin,options.distances,options.draped)
}
