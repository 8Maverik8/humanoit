import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {skinSurface} from '../../src/hair-studio/groom/bind.js'
import {encodeSkin,decodeSkin,localSkin,captureSkin} from '../../src/hair-studio/groom/skin.js'
import {HEAD} from '../../src/head/archive.js'

// A flat sheet in x-z, 2 mm between vertices.
const side=15,step=.002
function sheet(){
  const reference=new Float32Array(3*side*side),triangles=[]
  for(let j=0;j<side;j++)for(let i=0;i<side;i++){
    reference.set([i*step,1.6,j*step],3*(j*side+i))
    if(i+1<side&&j+1<side){
      const a=j*side+i,b=a+1,c=a+side,d=c+1
      triangles.push(a,c,b,b,c,d)
    }
  }
  return {reference,triangles:Uint32Array.from(triangles)}
}
// Strands of four points, rooted 0.3 mm above the sheet and leaning along x.
function strandsAt(roots){
  const positions=new Float32Array(12*roots.length)
  roots.forEach(([x,z],s)=>{
    for(let p=0;p<4;p++)positions.set([x+p*.001,1.6003+p*.002,z+p*.0004],12*s+3*p)
  })
  return {strands:roots.length,offsets:Uint32Array.from({length:roots.length+1},(_,i)=>4*i),positions}
}
const map=(reference,move)=>{
  const out=reference.slice(),v=new T.Vector3()
  for(let i=0;i<out.length;i+=3)move(v.fromArray(reference,i)).toArray(out,i)
  return out
}
function bound(roots=[[.0107,.0111],[.0151,.0133],[.0153,.0134]]){
  const {reference,triangles}=sheet(),groom=strandsAt(roots)
  const binding=skinSurface(reference,triangles).bind(groom)
  return {reference,triangles,groom,binding,out:groom.positions.slice()}
}
const at=(array,p)=>new T.Vector3().fromArray(array,3*p)
const sameLengths=(groom,out)=>{
  for(let s=0;s<groom.strands;s++)for(let p=groom.offsets[s]+1;p<groom.offsets[s+1];p++){
    const before=at(groom.positions,p).distanceTo(at(groom.positions,p-1))
    assert.ok(Math.abs(at(out,p).distanceTo(at(out,p-1))/before-1)<1e-4,s+' '+p)
  }
}
// A cylinder about z through the middle of the sheet.
const radius=.03,middle=7*step
const bend=v=>{
  const angle=(v.x-middle)/radius
  return v.set(middle+radius*Math.sin(angle),1.6+radius*(Math.cos(angle)-1),v.z)
}

test('the reference shape leaves the source bytes, and they return after a change',()=>{
  const {reference,groom,binding,out}=bound()
  assert.equal(binding.apply(reference.slice(),out),false)
  assert.deepEqual(out,groom.positions)
  assert.equal(binding.apply(map(reference,bend),out),true)
  assert.equal(binding.atRest,false)
  assert.notDeepEqual(out,groom.positions)
  assert.equal(binding.apply(reference.slice(),out),true)
  assert.equal(binding.atRest,true)
  assert.deepEqual(new Uint8Array(out.buffer),new Uint8Array(groom.positions.buffer))
})

test('a rigid move and turn of the skin moves the strands with it',()=>{
  const {reference,groom,binding,out}=bound()
  const turn=new T.Matrix4().makeRotationFromEuler(new T.Euler(.3,-.5,.2)).setPosition(.01,-.02,.03)
  binding.apply(map(reference,v=>v.applyMatrix4(turn)),out)
  for(let p=0;p<4*groom.strands;p++){
    const expected=at(groom.positions,p).applyMatrix4(turn)
    assert.ok(at(out,p).distanceTo(expected)<1e-6,p+' '+at(out,p).distanceTo(expected))
  }
  sameLengths(groom,out)
})

test('a bend keeps each root on its place of the skin, with its offset turned along',()=>{
  const {reference,groom,binding,out}=bound()
  binding.apply(map(reference,bend),out)
  for(let s=0;s<groom.strands;s++){
    const root=at(groom.positions,4*s),moved=at(out,4*s)
    // The root was 0.3 mm above its place. It stays so, along the new normal.
    const angle=(root.x-middle)/radius,place=bend(new T.Vector3(root.x,1.6,root.z))
    const offset=moved.clone().sub(place)
    // A flat triangle lies under the arc by its sag, under 20 micrometres.
    assert.ok(Math.abs(offset.length()-.0003)<2e-5,offset.length())
    assert.ok(offset.normalize().dot(new T.Vector3(Math.sin(angle),Math.cos(angle),0))>.995)
    // The strand turns by the bend under it.
    const before=at(groom.positions,4*s+3).sub(root)
    const after=at(out,4*s+3).sub(moved)
    const expected=before.clone().applyAxisAngle(new T.Vector3(0,0,1),-angle)
    assert.ok(after.angleTo(expected)<.02,after.angleTo(expected))
  }
  sameLengths(groom,out)
  // Two strands 0.2 mm apart turn together.
  const first=at(out,7).sub(at(out,4)),second=at(out,11).sub(at(out,8))
  assert.ok(first.angleTo(second)<.01,first.angleTo(second))
})

test('a stretch along one axis changes no length',()=>{
  const {reference,groom,binding,out}=bound()
  binding.apply(map(reference,v=>v.setX(v.x*1.3)),out)
  sameLengths(groom,out)
  assert.ok(Math.abs(at(out,0).x-1.3*at(groom.positions,0).x)<1e-6)
})

test('less than 5 micrometres changes nothing, until it adds up',()=>{
  const {reference,groom,binding,out}=bound()
  const lift=d=>map(reference,v=>v.setY(v.y+d))
  assert.equal(binding.apply(lift(3e-6),out),false)
  assert.deepEqual(out,groom.positions)
  assert.equal(binding.apply(lift(2e-3),out),true)
  const held=out.slice()
  assert.equal(binding.apply(lift(2.003e-3),out),false)
  assert.deepEqual(out,held)
  // Counted from the applied shape, not from the last call.
  assert.equal(binding.apply(lift(2.006e-3),out),true)
})

// A smooth bump which ends at its radius, around a place of the sheet.
const bump=(reference,column,row,height,radius=4*step)=>map(reference,v=>{
  const d=Math.hypot(v.x-column*step,v.z-row*step)/radius
  return d<1?v.setY(v.y+height*(1-d*d)**2):v
})
const spread=[[.0041,.0043],[.0051,.0057],[.0231,.0233],[.0251,.0217]]
const fresh=shape=>{
  const {binding,out}=bound(spread)
  binding.apply(shape,out)
  return out
}
const close=(out,expected)=>{
  for(let p=0;p<out.length/3;p++)assert.ok(at(out,p).distanceTo(at(expected,p))<5e-6,p+' '+at(out,p).distanceTo(at(expected,p)))
}

test('a local change rewrites only the strands over it',()=>{
  const {reference,binding,out,groom}=bound(spread)
  // A marker in the output shows whether the far strands are written again.
  const far=3*4*2
  out.fill(7,far)
  const shape=bump(reference,2,2,.001)
  assert.equal(binding.apply(shape,out),true)
  assert.ok(out.subarray(far).every(v=>v===7))
  assert.notDeepEqual(out.subarray(0,far),groom.positions.subarray(0,far))
  close(out.subarray(0,far),fresh(shape).subarray(0,far))
})

test('steps under the limit add up, also beside a part which moves',()=>{
  const {reference,binding,out}=bound(spread)
  // One end creeps by 2 micrometres while the other jumps.
  let shape
  for(let n=1;n<=40;n++){
    shape=bump(bump(reference,2,2,n%2?.001:.002),12,12,n*2e-6)
    binding.apply(shape,out)
  }
  const expected=fresh(shape)
  assert.ok(at(expected,8).distanceTo(at(bound(spread).out,8))>5e-5)
  close(out,expected)
})

test('a run of different local shapes ends where a fresh binding does',()=>{
  const {reference,binding,out}=bound(spread)
  let shape
  for(const [column,row,height] of [[2,2,.002],[12,12,.001],[3,3,-.001],[7,7,.0015],[12,11,-.002],[2,3,.0005]]){
    shape=bump(reference,column,row,height)
    binding.apply(shape,out)
    close(out,fresh(shape))
  }
  binding.apply(reference.slice(),out)
  assert.deepEqual(out,bound(spread).out)
})

test('a neighbour of the second ring alone updates the strand',()=>{
  const {reference,triangles,binding,out}=bound([[.0107,.0111]])
  const rings=Array.from({length:side*side},()=>new Set())
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const a=triangles[i+k],b=triangles[i+(k+1)%3]
    rings[a].add(b);rings[b].add(a)
  }
  // The root lies in the cell at column 5, row 5.
  const a=5*side+5,corners=[a,a+side,a+1,a+side+1].slice(0,3)
  const first=new Set(corners.flatMap(i=>[i,...rings[i]]))
  const second=[...first].flatMap(i=>[...rings[i]]).find(i=>!first.has(i))
  const far=reference.slice()
  far[3*(14*side+14)+1]+=.002
  assert.equal(binding.apply(far,out),false)
  const near=reference.slice()
  near[3*second+1]+=.002
  assert.equal(binding.apply(near,out),true)
})

test('a turn too small to show writes nothing, and the strand catches up later',()=>{
  const {reference,groom,binding,out}=bound([[.0107,.0111]])
  // A vertex in the second ring of the root's triangle only turns its corners.
  const second=3*(3*side+6)+1
  const lifted=d=>{
    const shape=reference.slice()
    shape[second]+=d
    return shape
  }
  assert.equal(binding.apply(lifted(6e-6),out),false)
  assert.equal(binding.atRest,true)
  assert.deepEqual(out,groom.positions)
  // Steps of 6 micrometres add up until the strand moves.
  const fresh=shape=>{
    const next=bound([[.0107,.0111]])
    next.binding.apply(shape,next.out)
    return next.out
  }
  let written=0
  for(let n=2;n<=300;n++){
    if(binding.apply(lifted(n*6e-6),out))written++
    close(out,fresh(lifted(n*6e-6)))
  }
  assert.ok(written>0&&written<299,String(written))
  assert.equal(binding.atRest,false)
  assert.equal(binding.apply(reference.slice(),out),true)
  assert.deepEqual(new Uint8Array(out.buffer),new Uint8Array(groom.positions.buffer))
})

test('a change which wrote nothing leaves the next one exact',()=>{
  const {reference,groom,binding,out}=bound([[.0107,.0111]])
  const near=reference.slice()
  near[3*(3*side+6)+1]+=6e-6
  assert.equal(binding.apply(near,out),false)
  assert.equal(binding.apply(reference.slice(),out),false)
  assert.deepEqual(out,groom.positions)
  const shape=map(reference,bend),next=bound([[.0107,.0111]])
  next.binding.apply(shape,next.out)
  assert.equal(binding.apply(shape,out),true)
  close(out,next.out)
})

test('the skin file keeps the positions and refuses damage and another head',()=>{
  const positions=Float32Array.of(0,1.6,.1,-.05,1.5,0)
  const bytes=encodeSkin(positions)
  assert.equal(bytes.length,12+24)
  assert.deepEqual(decodeSkin(bytes,2),positions)
  const shifted=new Uint8Array(bytes.length+1)
  shifted.set(bytes,1)
  assert.deepEqual(decodeSkin(shifted.subarray(1),2),positions)
  const refuse=(offset,value,message,type='setUint32')=>{
    const copy=bytes.slice()
    new DataView(copy.buffer)[type](offset,value,true)
    assert.throws(()=>decodeSkin(copy,2),message)
  }
  refuse(0,0,/Invalid groom skin file/)
  refuse(4,2,/version/)
  refuse(8,3,/does not match this head/)
  refuse(16,NaN,/position/,'setFloat32')
  assert.throws(()=>encodeSkin(Float32Array.of(1,2)),/length/)
  assert.throws(()=>encodeSkin(Float32Array.of(0,NaN,0)),/position/)
  assert.throws(()=>decodeSkin(bytes),/does not match this head/)
  assert.throws(()=>decodeSkin(bytes.subarray(0,bytes.length-1),2),/length/)
  assert.throws(()=>decodeSkin(bytes.subarray(0,8),2),/Invalid groom skin file/)
})

test('local coordinates undo the group matrix',()=>{
  const matrix=new T.Matrix4().compose(new T.Vector3(.1,.2,.3),
    new T.Quaternion().setFromEuler(new T.Euler(.2,.4,-.1)),new T.Vector3(1.04,1.04,1.04))
  const local=Float32Array.of(0,1.6,.1,.05,1.5,0)
  const world=map(local,v=>v.applyMatrix4(matrix))
  // Vertices past the head are left out.
  const out=localSkin(Float32Array.from([...world,7,7,7]),matrix,new Float32Array(6))
  for(let i=0;i<6;i++)assert.ok(Math.abs(out[i]-local[i])<1e-6)
})

test('the distances of the roots are given when asked for',()=>{
  const {reference,triangles}=sheet(),groom=strandsAt([[.0107,.0111],[.0151,.0133]])
  // The second root stands 1 cm higher than the first.
  for(let p=0;p<4;p++)groom.positions[12+3*p+1]+=.01
  const surface=skinSurface(reference,triangles),distances=new Float32Array(2)
  surface.bind(groom,distances)
  for(const [s,gap] of [.0003,.0103].entries())assert.ok(Math.abs(distances[s]-gap)<1e-6,s)
  assert.doesNotThrow(()=>surface.bind(groom))
})

test('a capture fits a neutral face and gives the live model back',()=>{
  const anchor=new Float32Array(3*HEAD)
  for(const [i,point] of [[9958,[.05,1.6,0]],[15954,[-.05,1.6,0]],[2949,[0,1.7,0]],[2970,[0,1.55,0]]])
    anchor.set(point,3*i)
  // The head of this frame is moved and turned as a whole.
  const matrix=new T.Matrix4().makeRotationY(.4).setPosition(.02,.1,-.03)
  const buffer=new Float32Array(3*HEAD),bones=new Float32Array(16)
  for(const live of [undefined,{positions:buffer,skin:{matrices:bones},values:[1]}]){
    buffer.fill(5);bones.fill(6)
    const asked=[],active={id:'live'}
    const ctx={s:{head:{scale:1,expression:{smile:1},rawExpression:{jaw:1}}},model:live,activeFile:active,body:{anchor},
      fitIdentity(follow,s){
        asked.push([follow,s.head])
        ctx.activeFile={id:'capture'}
        bones.fill(1)
        buffer.set(map(anchor,v=>v.applyMatrix4(matrix)))
        return {positions:buffer,head:{anchor}}
      }}
    const skin=captureSkin(ctx)
    assert.deepEqual(asked,[[false,{scale:1,expression:{},rawExpression:{}}]])
    assert.equal(skin.length,3*HEAD)
    for(const i of [0,3*9958,3*2949+1])assert.ok(Math.abs(skin[i]-anchor[i])<1e-6,i)
    assert.equal(ctx.activeFile,active)
    assert.equal(ctx.s.head.expression.smile,1)
    if(live)assert.ok(buffer.every(v=>v===5)&&bones.every(v=>v===6))
  }
})

test('a capture whose fit fails gives the live model back too',()=>{
  const buffer=new Float32Array(3).fill(5),bones=new Float32Array(16).fill(6),active={id:'live'}
  const ctx={s:{head:{}},model:{positions:buffer,skin:{matrices:bones}},activeFile:active,
    fitIdentity(){
      ctx.activeFile={id:'capture'}
      buffer.fill(1);bones.fill(1)
      throw Error('no fit')
    }}
  assert.throws(()=>captureSkin(ctx),{message:'no fit'})
  assert.equal(ctx.activeFile,active)
  assert.ok(buffer.every(v=>v===5)&&bones.every(v=>v===6))
})
