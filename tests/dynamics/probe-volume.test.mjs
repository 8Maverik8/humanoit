import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {normals,topology} from '../../src/math/mesh.js'
import {samePreviewLayout} from '../../src/motion/preview-layout.js'
import {createPressure} from '../../src/dynamics/pressure.js'

// Closed slab with unequal cell widths. No character or material files.
function slab(){
  const p=[],t=[],n=21,m=n*n
  for(const z of [.05,-.05])for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++){
    p.push(.001*x*(8+.45*Math.abs(x)),y*.012,z)
  }
  const quad=(a,b,c,d)=>t.push(a,b,c,a,c,d)
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
    const i=y*n+x,j=m+i
    quad(i,i+1,i+n+1,i+n)
    quad(j,j+n,j+n+1,j+1)
  }
  const edge=(a,b)=>quad(b,a,m+a,m+b)
  for(let k=0;k<n-1;k++){
    edge(k,k+1);edge(m-1-k,m-2-k)
    edge(k*n+n-1,k*n+2*n-1);edge(k*n+n,k*n)
  }
  const body={anchor:Float32Array.from(p),triangles:Uint32Array.from(t),topology:topology(2*m,t)}
  const solver=createPressure(body,{zone:Array(2*m).fill('arms')},{feet:[]},{})
  const center=(m-1)/2
  function press(balance,depth=8,radius=30){
    const positions=body.anchor.slice()
    const frame={positions,normals:normals(positions,t)}
    solver(frame,{probe:{vertex:center,depth,radius,balance}},()=>1,new Float32Array(2*m))
    const surface=frame.refinement??{positions,triangles:t}
    return {volume:volume(surface),positions:surface.positions.slice(),normal:frame.normals}
  }
  return {press,center,body}
}

function volume({positions:p,triangles:t}){
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  let sum=0
  for(let k=0;k<t.length;k+=3){
    a.fromArray(p,t[k]*3);b.fromArray(p,t[k+1]*3);c.fromArray(p,t[k+2]*3)
    sum+=a.dot(b.cross(c))
  }
  return sum/6
}

test('compensate on the refined surface without changing the contact center or the back',()=>{
  const {press,body,center}=slab()
  const rest=volume({positions:body.anchor,triangles:body.triangles})
  const raw=press(false),balanced=press(true)
  const loss=rest-raw.volume
  assert.ok(loss>1e-7)
  assert.ok(Math.abs(rest-balanced.volume)<loss*.001)
  assert.equal(raw.positions[3*center+2],balanced.positions[3*center+2])
  assert.ok(balanced.normal.every(Number.isFinite))
  for(let k=0;k<balanced.positions.length;k+=3){
    const rise=balanced.positions[k+2]-raw.positions[k+2]
    assert.ok(rise>=0&&rise<=.002401)
    if(raw.positions[k+2]<0)assert.equal(rise,0)
  }
})

test('no balance leaks between layouts, release, or an unbalanced preview',()=>{
  const {press,body}=slab()
  const start=press(true)
  press(true,4,19)
  assert.deepEqual(press(true,0).positions,body.anchor)
  assert.deepEqual(press(false).positions,press(undefined).positions)
  assert.deepEqual(start.positions,press(true).positions)
})

test('independent animation sections share a contact layout while probe and ring pressure follow the pose',()=>{
  const {body,center}=slab(),n=body.anchor.length/3
  const ids={upperarm_l:0,lowerarm_l:1,hand_l:2,zone:Array(n).fill('arms'),side:Array(n).fill('l')}
  const regions={feet:[],arms:Array.from({length:n},(_,i)=>i)}
  const model={restPositions:body.anchor,restJoints:Float32Array.of(0,-.3,0,0,-.1,0,0,.1,0)}
  const rest=body.anchor.slice()
  function capture(scale,tools,fixedContactLayout){
    // Workers can begin on different keys. No earlier frame can seed a cache.
    const solver=createPressure(body,ids,regions,model)
    const transform=a=>a.map((v,i)=>i%3===0?v*scale+.025:i%3===1?v/scale:v)
    const positions=transform(body.anchor),joints=transform(model.restJoints)
    const frame={positions,joints,normals:normals(positions,body.triangles)}
    const result=solver(frame,{...tools,fixedContactLayout},()=>1,new Float32Array(n))
    const r=frame.refinement
    assert.ok(r.positions.every(Number.isFinite))
    if(tools.probe){
      assert.ok(Math.abs(result.probe.center.x-.025)<1e-6)
      assert.ok(positions[3*center+2]<.045)
    }
    if(tools.ring)assert.ok(result.bands[0].peak>.001)
    return {mask:r.mask,weights:r.weights.slice(0,r.base),meshes:[]}
  }
  const probe={vertex:center,depth:8,radius:30,balance:true}
  const ring={key:'forearm_l',t:.65,width:18,depth:5,tilt:0}
  for(const tools of [{probe},{ring},{ring,probe}]){
    const start=capture(1,tools,true)
    assert.ok(samePreviewLayout(start,capture(1.3,tools,true)))
    assert.ok(samePreviewLayout(start,capture(.8,tools,true)))
    assert.ok(!samePreviewLayout(start,capture(1.3,tools,false)))
  }
  assert.deepEqual(body.anchor,rest)
})
