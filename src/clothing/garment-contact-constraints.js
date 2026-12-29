// Contact corrections share exact coincident seams without changing mesh indices
// or normals. Keep connected components separate when limiting edge growth.
export function contactConstraints({positions:p,indices:t,directions:normal,mobility},work){
  const count=p.length/3
  work.displacement??=new Float64Array(p.length)
  work.candidate??=new Float64Array(p.length)
  const previous=work.displacement,next=work.candidate
  previous.fill(0)
  const parent=Uint32Array.from({length:count},(_,i)=>i),seams=new Map()
  function root(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  function join(a,b){parent[root(b)]=root(a)}
  for(let i=0;i<count;i++){
    const j=3*i,key=`${p[j]},${p[j+1]},${p[j+2]}`
    const group=seams.get(key)
    if(group){group.push(i);join(group[0],i)}else seams.set(key,[i])
  }
  const edges=[]
  for(let k=0;k<t.length;k+=3)for(let e=0;e<3;e++){
    const a=t[k+e],b=t[k+(e+1)%3],j=3*a,l=3*b
    join(a,b)
    edges.push(a,b,Math.hypot(p[j]-p[l],p[j+1]-p[l+1],p[j+2]-p[l+2]))
  }
  for(let i=0;i<count;i++)parent[i]=root(i)
  const scale=new Float64Array(count),groups=[...seams.values()].filter(g=>g.length>1)
  function share(lift){
    for(const group of groups){
      let peak=0,best=group[0]
      for(const i of group)if(lift[i]>peak){peak=lift[i];best=i}
      const j=3*best
      if(group.some(i=>mobility&&!mobility[i]||normal[j]*normal[3*i]+
        normal[j+1]*normal[3*i+1]+normal[j+2]*normal[3*i+2]<=0))peak=0
      for(const i of group)lift[i]=peak
    }
  }
  function apply(lift){
    for(let i=0;i<count;i++)for(let j=3*i;j<3*i+3;j++)next[j]=previous[j]+normal[j]*lift[i]
    for(const group of groups){
      let best=group[0],length=-1,blocked=false
      for(const i of group){
        const j=3*i,d=Math.hypot(next[j],next[j+1],next[j+2])
        if(d>length){best=i;length=d}
        if(mobility&&!mobility[i])blocked=true
      }
      const j=3*best
      let x=next[j],y=next[j+1],z=next[j+2]
      // A shared correction must not push one side of a fold inward.
      if(blocked||group.some(i=>x*normal[3*i]+y*normal[3*i+1]+z*normal[3*i+2]<0))x=y=z=0
      for(const i of group){next[3*i]=x;next[3*i+1]=y;next[3*i+2]=z}
    }
    scale.fill(1)
    for(let k=0;k<edges.length;k+=3){
      const a=edges[k],b=edges[k+1],j=3*a,l=3*b
      const difference=Math.hypot(next[j]-next[l],next[j+1]-next[l+1],next[j+2]-next[l+2])
      // Bound the *total* relative correction by the input edge length.
      // Triangle inequality then bounds the resulting edge to twice its
      // input length, across all passes. This is a numerical guard, not a
      // fabric strain model: clearance can remain unresolved at sharp folds.
      if(difference>edges[k+2])scale[parent[a]]=Math.min(scale[parent[a]],edges[k+2]/difference)
    }
    for(let i=0;i<count;i++)for(let j=3*i;j<3*i+3;j++){
      const d=next[j]*scale[parent[i]]
      p[j]+=d-previous[j]
      previous[j]=d
    }
  }
  return {share,apply}
}
