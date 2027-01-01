// Transparent ribbons don't write depth, so draw segments from far to near.
// A segment is named by the index of its first point.
export const orderBins=65536

export function groomOrder({strands,points,offsets,positions}){
  const segments=new Uint32Array(points-strands)
  for(let s=0,n=0;s<strands;s++)for(let p=offsets[s];p<offsets[s+1]-1;p++)segments[n++]=p
  const count=segments.length
  // Keys stay in doubles, so the range and the bins see the same values.
  const depth=new Float32Array(points),keys=new Float64Array(count)
  const bins=new Uint16Array(count),cursor=new Uint32Array(orderBins)
  // The axis points toward the camera. A stable counting sort over the depth
  // range of this view keeps the source order inside one bin.
  function sort(x,y,z,out){
    for(let i=0,k=0;i<points;i++,k+=3)depth[i]=x*positions[k]+y*positions[k+1]+z*positions[k+2]
    let low=Infinity,high=-Infinity
    for(let i=0;i<count;i++){
      const p=segments[i],key=keys[i]=depth[p]+depth[p+1]
      if(key<low)low=key
      if(key>high)high=key
    }
    const scale=high>low?(orderBins-1)/(high-low):0
    cursor.fill(0)
    for(let i=0;i<count;i++){
      // Truncate before indexing: an assignment would yield the fraction.
      const bin=(keys[i]-low)*scale|0
      bins[i]=bin
      cursor[bin]++
    }
    for(let i=0,n=0;i<orderBins;i++){
      const size=cursor[i]
      cursor[i]=n
      n+=size
    }
    for(let i=0;i<count;i++)out[cursor[bins[i]]++]=segments[i]
    return out
  }
  return {segments,sort}
}
