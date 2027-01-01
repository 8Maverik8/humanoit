import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createExternalPressurePreview,withoutExternalPressure,maxExternalPressurePsi,pascalsPerPsi,sanitizePsi} from '../../src/dynamics/external-pressure.js'
import {createPressure} from '../../src/dynamics/pressure.js'
import {createPatch,reconstruct,finishPatch} from '../../src/dynamics/refine.js'
import {createLegLift} from '../../src/extremities/lift.js'
import {createDynamics} from '../../src/dynamics/engine.js'
import {zone} from '../../src/dynamics/contact.js'
import {normals,topology} from '../../src/math/mesh.js'
import {pressureFixture} from '../fixtures/dynamics-pressure-fixture.mjs'

function fixture(){
  const {body,frame:model,ids,parts}=pressureFixture()
  body.anchor=model.restPositions.slice()
  const n=body.anchor.length/3
  body.topology=topology(n,body.triangles)
  model.normals=normals(model.positions,body.triangles)
  model.footsie=true;model.footLoads=[1,1]
  const regions={legs:[],arms:[],torso:[],feet:[],hands:[]}
  ids.zone=[];ids.side=[];ids.digit=[]
  for(let i=0;i<n;i++){
    const name=body.jointNames[model.skin.jointIds[model.skin.offsets[i]]]
    const group=zone(name)
    ids.zone.push(group);ids.side.push(name.endsWith('_l')?'l':'r');ids.digit.push(name.split('_')[0])
    regions[group].push(i)
  }
  const fresh=()=>({...model,positions:model.positions.slice(),normals:model.normals.slice()})
  return {body,model,fresh,ids,regions,parts,n}
}
const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,`${a} differs from ${b}`)

test('external pressure accepts finite gauge PSI only; zero is a no-op',()=>{
  assert.equal(sanitizePsi(-1),0)
  assert.equal(sanitizePsi(NaN),0)
  assert.equal(sanitizePsi(Infinity),0)
  assert.equal(sanitizePsi(200),maxExternalPressurePsi)
  close(pascalsPerPsi,6894.757293168)
  const {body,model,fresh}=fixture(),source=fresh()
  const preview=createExternalPressurePreview(body,model)
  for(const psi of [0,-1,NaN,Infinity])assert.equal(preview(source,psi,()=>1),source)
})

test('pressure displaces skin inward monotonically within its bounded regional envelope',()=>{
  const {body,model,fresh,n}=fixture()
  const preview=createExternalPressurePreview(body,model)
  const joints=model.joints.slice(),original=model.positions.slice(),source=fresh()
  let previous=0
  for(const psi of [2,10,20]){
    const frame=preview(source,psi,()=>1),load=frame.externalPressure
    let measured=0,peak=0
    for(let i=0;i<n;i++){
      const k=i*3
      const x=frame.positions[k]-original[k],y=frame.positions[k+1]-original[k+1],z=frame.positions[k+2]-original[k+2]
      const depth=Math.hypot(x,y,z)
      assert.ok(Number.isFinite(depth)&&depth<=.025001)
      assert.ok(x*source.normals[k]+y*source.normals[k+1]+z*source.normals[k+2]<=.000001)
      measured+=depth;peak=Math.max(peak,depth)
    }
    assert.equal(load.samples,n)
    assert.ok(load.mean>previous)
    assert.ok(load.peak<=.025)
    close(load.mean,measured/n);close(load.peak,peak)
    close(load.kilopascals,psi*pascalsPerPsi/1000)
    previous=load.mean
  }
  assert.deepEqual(model.joints,joints);assert.deepEqual(model.positions,original)
  assert.deepEqual(source.positions,original)
})

test('uniform pressure respects regional softness and is noncumulative, with finite normals',()=>{
  const {body,model,fresh,parts}=fixture()
  const preview=createExternalPressurePreview(body,model)
  const source=fresh(),run=(psi,softness)=>preview(source,psi,softness)
  const zero=run(0,()=>1);assert.equal(zero,source)
  assert.equal(zero.externalPressure,undefined)
  const hard=run(10,()=>0);assert.deepEqual(hard.positions,model.positions)
  assert.equal(hard.externalPressure.peak,0)
  const soft=run(10,group=>group==='torso'?1:0)
  assert.ok(soft.externalPressure.mean>0)
  for(let i=parts.calf_l.start;i<parts.calf_l.end;i++)assert.deepEqual(soft.positions.slice(3*i,3*i+3),model.positions.slice(3*i,3*i+3))
  const a=run(10,()=>1),b=run(10,()=>1)
  assert.deepEqual(a.positions,b.positions)
  assert.ok(a.normals.every(Number.isFinite))
  assert.equal(a.refinement,undefined)
  assert.equal(preview(a,0,()=>1),source)
})

test('external pressure shares the live probe refinement without changing the fitted vertex count',()=>{
  const {body,model,fresh,ids,regions,n,parts}=fixture()
  const source=fresh(),solve=createPressure(body,ids,regions,model)
  const vertex=parts.calf_l.start+120
  const result=solve(source,{probe:{vertex,radius:32,depth:8}},()=>1,new Float32Array(n))
  assert.ok(result.probe)
  source.dynamics=result
  const frame=createExternalPressurePreview(body,model)(source,6,()=>1)
  assert.equal(frame.dynamics.probe,result.probe)
  assert.ok(frame.externalPressure.mean>0)
  assert.ok(frame.refinement)
  assert.equal(frame.positions.length,3*n)
  assert.ok(frame.refinement.positions.every(Number.isFinite))
  assert.deepEqual(frame.refinement.positions.subarray(0,3*n),frame.positions)
})

test('live engine stays independent of external pressure and disabling the preview restores the solved surface',()=>{
  const {body,model}=fixture()
  const engine=createDynamics(body,model)
  const source=engine.step(model,{}, {},0),original=source.positions.slice()
  const preview=createExternalPressurePreview(body,model),frame=preview(source,8,()=>1)
  assert.ok(frame.dynamics.externalPressure.mean>0)
  assert.equal(source.dynamics.externalPressure,undefined)
  assert.notDeepEqual(frame.positions,original)
  assert.deepEqual(source.positions,original)
  assert.deepEqual(frame.joints,model.joints)
  assert.equal(preview(frame,0,()=>1),source)
  assert.deepEqual(engine.step(model,{}, {},0).positions,original)
})

test('pressure alone does not snap an already translated foot to the world floor',()=>{
  const {body,model,fresh,regions}=fixture()
  const source=fresh()
  source.joints=source.joints.slice()
  for(let k=1;k<source.positions.length;k+=3)source.positions[k]-=.3
  for(let k=1;k<source.joints.length;k+=3)source.joints[k]-=.3
  const original=source.positions.slice()
  const frame=createExternalPressurePreview(body,model)(source,20,()=>1)
  for(const i of regions.feet){
    const k=i*3
    assert.ok(Math.hypot(frame.positions[k]-original[k],frame.positions[k+1]-original[k+1],frame.positions[k+2]-original[k+2])<=.025001)
    assert.ok(frame.positions[k+1]<0)
  }
  assert.deepEqual(source.positions,original)
})

test('post-pose pressure is noncumulative and never changes decoded buffers or the underlying pose',()=>{
  const {body,model,fresh}=fixture()
  const preview=createExternalPressurePreview(body,model)
  // Decoders recycle the same mutable frame object between animation samples.
  const decoded={...fresh(),baked:true,preview:{group:{}},dynamics:{loads:[1,1]}}
  const sourcePositions=decoded.positions.slice(),sourceNormals=decoded.normals.slice()
  const a=preview(decoded,12,()=>1)
  assert.ok(a.externalPressure.mean>0)
  assert.equal(a.baked,true);assert.equal(a.preview,decoded.preview)
  assert.equal(a.joints,decoded.joints);assert.equal(a.rotations,decoded.rotations)
  assert.equal(withoutExternalPressure(a),decoded)
  assert.deepEqual(preview(a,12,()=>1).positions,a.positions)
  assert.equal(preview(a,0,()=>1),decoded)
  assert.deepEqual(decoded.positions,sourcePositions)
  assert.deepEqual(decoded.normals,sourceNormals)
  assert.equal(decoded.externalPressure,undefined)
  assert.equal(decoded.dynamics.externalPressure,undefined)
  // A new pose replaces the sample, not the pressure-displaced frame.
  for(let i=0;i<decoded.positions.length;i+=3)decoded.positions[i]+=.12
  const b=preview(decoded,12,()=>1)
  for(let i=0;i<b.positions.length;i+=3)close(b.positions[i]-a.positions[i],.12)
  assert.deepEqual(preview(decoded,20,()=>0).positions,decoded.positions)
  assert.equal(preview(b,0,()=>1),decoded)
})

test('post-pose preview preserves local contact and cached refinement without changing its buffers',()=>{
  const {body,model,fresh,ids,regions,n,parts}=fixture()
  const source=fresh()
  const contact=new Float32Array(n)
  createPressure(body,ids,regions,model)(source,{probe:{vertex:parts.calf_l.start+120,radius:32,depth:8}},()=>1,contact)
  source.dynamics={loads:[1,1],pressure:contact}
  source.baked=true
  const {refinement}=source
  const p=refinement.positions.slice(),g=refinement.normals.slice(),c=contact.slice()
  const preview=createExternalPressurePreview(body,model)
  const frame=preview(source,10,()=>1)
  assert.ok(frame.externalPressure.mean>0)
  assert.ok(frame.refinement.positions.every(Number.isFinite))
  assert.ok(frame.refinement.normals.every(Number.isFinite))
  assert.deepEqual(frame.refinement.positions.subarray(0,3*n),frame.positions)
  assert.deepEqual(frame.refinement.normals.subarray(0,3*n),frame.normals)
  assert.equal(frame.refinement.triangles,refinement.triangles)
  assert.notDeepEqual(frame.refinement.positions,p)
  assert.deepEqual(refinement.positions,p);assert.deepEqual(refinement.normals,g)
  assert.deepEqual(contact,c);assert.equal(frame.dynamics.pressure,contact)
  assert.equal(preview(frame,0,()=>1),source)
})

test('removing pressure for hair and garment fitting retains live playback flags and the original pose',()=>{
  const {body,model,fresh}=fixture(),source=fresh()
  const preview=createExternalPressurePreview(body,model)
  const displayed={...preview(source,8,()=>1),hairPlayback:true,routinePreview:true}
  const attached=withoutExternalPressure(displayed)
  assert.equal(attached.positions,source.positions)
  assert.equal(attached.normals,source.normals)
  assert.equal(attached.externalPressure,undefined)
  assert.equal(attached.hairPlayback,true)
  assert.equal(attached.routinePreview,true)
  assert.equal(source.hairPlayback,undefined)
  assert.equal(source.routinePreview,undefined)
  assert.deepEqual(preview(displayed,8,()=>1).positions,displayed.positions)
  assert.equal(preview(displayed,8,()=>1).routinePreview,true)
})

test('pressure keeps coarse shading at a feathered contact edge and never writes decoded weights',()=>{
  const {body,model,fresh,n,parts}=fixture(),source=fresh()
  const mask=new Uint8Array(n)
  mask.fill(1,parts.calf_l.start,parts.calf_l.start+100)
  const patch=createPatch(body)(mask)
  reconstruct(patch,source.positions,source.normals,new Float32Array(n))
  finishPatch(patch,source)
  // The decoder supplies weights for the fitted prefix only.
  patch.weights.fill(.5,0,n)
  patch.weights.fill(0,n)
  const weights=patch.weights.slice()
  const preview=createExternalPressurePreview(body,model)
  const frame=preview(source,10,()=>1)
  assert.deepEqual(patch.weights,weights)
  assert.equal(frame.refinement.weights[n],.5)
  patch.weights.fill(0)
  const border=preview(source,10,()=>1)
  assert.deepEqual(border.normals,normals(border.positions,body.triangles))
  assert.equal(frame.refinement.weights[n],.5)
  assert.deepEqual(preview(source,10,()=>0).positions,source.positions)
  assert.deepEqual(preview(source,10,()=>1).positions,border.positions)
})

test('pressure on a lifted leg follows the current pose even with an earlier contact patch',()=>{
  const {body,model,fresh,n,parts}=fixture(),source=fresh()
  const mask=new Uint8Array(n)
  mask.fill(1,parts.foot_l.start,parts.foot_l.end)
  const patch=createPatch(body)(mask)
  reconstruct(patch,source.positions,source.normals,Float32Array.from(mask))
  finishPatch(patch,source)
  const planted=patch.positions.slice()
  const lifted={...createLegLift(body,model)(source,'left',1),airToeAmount:1}
  const preview=createExternalPressurePreview(body,model)
  const frame=preview(lifted,5,()=>1)
  assert.deepEqual(frame.positions,preview({...lifted,refinement:undefined},5,()=>1).positions)
  assert.ok(frame.refinement.positions[3*n+1]>planted[3*n+1]+.02)
  assert.deepEqual(patch.positions,planted)
  assert.equal(preview(frame,0,()=>1),lifted)
})
