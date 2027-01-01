import {smooth} from '../math/mesh.js'

// At a shoulder the front, back and sleeve cap meet on one curved canvas.
// Keep each panel's UVs, grain and edge stitching, sharing only the normals
// of sewn copies. Include the display midpoints and stop at the lapel roll.
export function shoulderJoins({panelIds,groups,turned},edges,of){
  const panels=groups.map(({id})=>/^(front|back|sleeve)(Left|Right)(?:-|$)/.exec(id))
  const base=panelIds.length
  function panel(i){
    const k=2*(i-base),a=i<base?i:edges[k]
    if(turned?.[a]||i>=base&&turned?.[edges[k+1]])return
    return panels[panelIds[a]]
  }
  const joins=new Map()
  for(let i=0;i<of.length;i++)if(of[i]!==i){
    const j=of[i],a=panel(j),b=panel(i)
    if(!a||!b||a[1]===b[1]||a[2]!==b[2])continue
    if(!joins.has(j))joins.set(j,[j])
    joins.get(j).push(i)
  }
  // One short list per layout, including the three-way join at each tip.
  const ids=[]
  for(const group of joins.values())ids.push(group.length,...group)
  if(ids.length)return Uint32Array.from(ids)
}

export function shadeShoulders(normal,joins){
  if(!joins)return
  for(let i=0;i<joins.length;){
    const count=joins[i++],end=i+count
    let x=0,y=0,z=0
    for(let j=i;j<end;j++){
      const k=3*joins[j]
      x+=normal[k];y+=normal[k+1];z+=normal[k+2]
    }
    // Fade out as the faces fold back on each other under a raised arm.
    const length=Math.hypot(x,y,z),mix=smooth(.4,.75,length/count)
    if(!mix){i=end;continue}
    for(;i<end;i++){
      const k=3*joins[i]
      const a=normal[k]*(1-mix)+x*mix/length,b=normal[k+1]*(1-mix)+y*mix/length,c=normal[k+2]*(1-mix)+z*mix/length
      const d=Math.hypot(a,b,c)||1
      normal[k]=a/d;normal[k+1]=b/d;normal[k+2]=c/d
    }
  }
}
