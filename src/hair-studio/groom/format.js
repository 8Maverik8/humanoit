// HGR1 holds an imported groom exactly as authored: any number of points per
// strand and a radius on every point. All values are little-endian, and the
// section order keeps the 32-bit arrays aligned to four bytes.
//
//   'HGR1', u32 version, u32 strands, u32 points, u32 flags
//   u32 offsets[strands+1], f32 positions[3*points], f32 radii[points]
//   u16 group[strands]
//
// Positions are in the portrait's local frame. Radii are metres as drawn, without
// the scale of that frame. No flag is defined, so any set bit is refused.
const magic=0x31524748 // 'HGR1'
const version=1,header=20
export const maxStrands=200000,maxPoints=1<<22 // exclusive
export const maxCoordinate=10,maxRadius=.005

function checkCounts(strands,points){
  if(!(strands>=1&&strands<=maxStrands))throw Error('Invalid groom strand count')
  if(!(points<maxPoints))throw Error('Invalid groom point count')
}

function size(strands,points){
  return header+4*(strands+1)+12*points+4*points+2*strands
}

function checkData({offsets,positions,radii},strands,points){
  if(offsets[0]!==0||offsets[strands]!==points)throw Error('Invalid groom offsets')
  for(let i=0;i<strands;i++)if(!(offsets[i+1]-offsets[i]>=2))throw Error('Every groom strand needs two points')
  for(let i=0;i<3*points;i++)if(!(Math.abs(positions[i])<=maxCoordinate))throw Error('Invalid groom position')
  // Fround keeps a radius of exactly the limit valid after float storage.
  const limit=Math.fround(maxRadius)
  for(let i=0;i<points;i++)if(!(radii[i]>=0&&radii[i]<=limit))throw Error('Invalid groom radius')
}

function sections(buffer,start,strands,points){
  let at=start+header
  const take=(Type,length)=>{
    const view=new Type(buffer,at,length)
    at+=view.byteLength
    return view
  }
  return {
    offsets:take(Uint32Array,strands+1),
    positions:take(Float32Array,3*points),
    radii:take(Float32Array,points),
    group:take(Uint16Array,strands)
  }
}

export function encodeGroom({offsets,positions,radii,group}){
  const strands=offsets.length-1,points=positions.length/3
  checkCounts(strands,points)
  if(!Number.isInteger(points)||radii.length!==points||group.length!==strands)throw Error('Groom arrays do not match')
  // Check the stored values, after conversion to the file's number types.
  const bytes=new Uint8Array(size(strands,points))
  const data=sections(bytes.buffer,0,strands,points)
  data.offsets.set(offsets)
  data.positions.set(positions)
  data.radii.set(radii)
  data.group.set(group)
  checkData(data,strands,points)
  // Integer arrays wrap or truncate silently, so compare with the source.
  for(let i=0;i<=strands;i++)if(data.offsets[i]!==offsets[i])throw Error('Invalid groom offsets')
  for(let i=0;i<strands;i++)if(data.group[i]!==group[i])throw Error('Invalid groom group')
  const head=new DataView(bytes.buffer)
  head.setUint32(0,magic,true)
  head.setUint32(4,version,true)
  head.setUint32(8,strands,true)
  head.setUint32(12,points,true)
  return bytes
}

export function decodeGroom(input){
  let bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  if(bytes.byteLength<header)throw Error('Invalid groom file')
  const head=new DataView(bytes.buffer,bytes.byteOffset,header)
  if(head.getUint32(0,true)!==magic)throw Error('Invalid groom file')
  if(head.getUint32(4,true)!==version)throw Error('Unsupported groom version')
  const strands=head.getUint32(8,true),points=head.getUint32(12,true)
  if(head.getUint32(16,true))throw Error('Unsupported groom flags')
  checkCounts(strands,points)
  if(bytes.byteLength!==size(strands,points))throw Error('Invalid groom length')
  // Only copy unaligned slices after checking the declared size.
  if(bytes.byteOffset%4)bytes=new Uint8Array(bytes)
  const data=sections(bytes.buffer,bytes.byteOffset,strands,points)
  checkData(data,strands,points)
  return {strands,points,segments:points-strands,...data}
}
