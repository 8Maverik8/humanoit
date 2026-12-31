// The skin which imported strands are bound to: the head vertices in the
// portrait's local frame, saved once per project.
//
//   'HGSK', u32 version, u32 vertices, f32 positions[3*vertices]
//
// Little-endian metres. The portrait group's scale is not part of it.
import * as T from 'three'
import {follower} from '../../portrait/surface.js'
import {HEAD} from '../../head/archive.js'

const magic=0x4b534748 // 'HGSK'
const version=1,header=12
const maxCoordinate=10

function checkPositions(positions){
  for(const v of positions)if(!(Math.abs(v)<=maxCoordinate))throw Error('Invalid groom skin position')
}

export function encodeSkin(positions){
  if(!positions.length||positions.length%3)throw Error('Invalid groom skin length')
  checkPositions(positions)
  const bytes=new Uint8Array(header+4*positions.length)
  const head=new DataView(bytes.buffer)
  head.setUint32(0,magic,true)
  head.setUint32(4,version,true)
  head.setUint32(8,positions.length/3,true)
  new Float32Array(bytes.buffer,header).set(positions)
  return bytes
}

export function decodeSkin(input,vertices=HEAD){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  const head=bytes.byteLength>=header&&new DataView(bytes.buffer,bytes.byteOffset,header)
  if(!head||head.getUint32(0,true)!==magic)throw Error('Invalid groom skin file')
  if(head.getUint32(4,true)!==version)throw Error('Unsupported groom skin version')
  if(head.getUint32(8,true)!==vertices)throw Error('The groom skin does not match this head')
  if(bytes.byteLength!==header+12*vertices)throw Error('Invalid groom skin length')
  // Check the length before copying. The copy aligns an arbitrary input slice.
  const positions=new Float32Array(new Uint8Array(bytes.subarray(header)).buffer)
  checkPositions(positions)
  return positions
}

const inverse=new T.Matrix4()
// The first out.length/3 vertices, in the frame of the portrait group.
export function localSkin(positions,matrix,out){
  const m=inverse.copy(matrix).invert().elements
  for(let i=0;i<out.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2]
    out[i]=m[0]*x+m[4]*y+m[8]*z+m[12]
    out[i+1]=m[1]*x+m[5]*y+m[9]*z+m[13]
    out[i+2]=m[2]*x+m[6]*y+m[10]*z+m[14]
  }
  return out
}

// Fit the current identity and pose with a neutral face. Fitting writes into
// shared buffers, so give the live model back before returning.
export function captureSkin(ctx){
  const live=ctx.model,active=ctx.activeFile
  const held=[]
  for(const arrays of [live,live?.skin])for(const value of Object.values(arrays??{}))
    if(ArrayBuffer.isView(value))held.push([value,value.slice()])
  try{
    const m=ctx.fitIdentity(false,{...ctx.s,head:{...ctx.s.head,expression:{},rawExpression:{}}})
    const group=new T.Group()
    follower(ctx.body.anchor,group)(m.positions,(m.head??m.rest?.head)?.anchor)
    return localSkin(m.positions,group.matrix,new Float32Array(3*HEAD))
  }finally{
    ctx.activeFile=active
    for(const [target,copy] of held)target.set(copy)
  }
}
