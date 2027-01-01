import test from 'node:test'
import assert from 'node:assert/strict'
import {PlaneGeometry,Group,Mesh} from 'three'
import {topology} from '../../src/math/mesh.js'
import {solveLayerContact} from '../../src/clothing/garment-contact.js'
import {applyContact} from '../../src/clothing/garment-contact-constraints.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'
import {createGarmentSurface,createLayerRegistry} from '../../src/clothing/garment-layers.js'
function clearShorts(piece,layers){
  const target=createGarmentSurface(piece,{directions:piece.normal,topology:piece.topo})
  solveLayerContact(target,layers.map(geometry=>createGarmentSurface({geometry})),{gap:.004})
}
import {garmentMeshes} from '../../src/studio/garment-meshes.js'
const visibleShorts=group=>garmentMeshes(group,null,'bottom','sandShorts').map(mesh=>mesh.geometry)

test('only currently worn Sand shorts contribute contact geometry',()=>{
  const figure=new Group(),layer=new Group(),mesh=new Mesh(new PlaneGeometry())
  layer.userData.ultrahumanGarment={type:'sandShorts'}
  figure.add(layer,new Mesh(new PlaneGeometry()))
  layer.add(mesh)
  assert.deepEqual(visibleShorts(figure),[mesh.geometry])
  layer.visible=false
  assert.deepEqual(visibleShorts(figure),[])
  layer.visible=true
  figure.remove(layer)
  assert.deepEqual(visibleShorts(figure),[])
})

function trousers(){
  const geometry=new PlaneGeometry(.1,.1,10,10)
  const {position,normal}=geometry.attributes
  return {geometry,normal:normal.array,topo:topology(position.count,geometry.index.array)}
}

test('trousers clear the highest seam, spread lift locally and refit after edits',()=>{
  const piece=trousers(),p=piece.geometry.attributes.position
  const fabric=new PlaneGeometry(.04,.04).translate(0,0,.006)
  const trim=new PlaneGeometry(.004,.004).translate(0,0,.012)
  clearShorts(piece,[trim,fabric])
  assert.ok(Math.abs(p.getZ(60)-.016)<1e-6)
  assert.ok(p.getZ(61)>.01&&p.getZ(61)<.016)
  assert.equal(p.getZ(0),0)
  trim.translate(0,0,-.03)
  for(let i=0;i<p.count;i++)p.setZ(i,0)
  clearShorts(piece,[trim,fabric])
  assert.ok(Math.abs(p.getZ(60)-.010)<1e-6)
})

test('an opposing leg or a distant panel does not lift trousers',()=>{
  const piece=trousers(),p=piece.geometry.attributes.position
  const original=p.array.slice()
  clearShorts(piece,[new PlaneGeometry(.1,.1).rotateY(Math.PI).translate(0,0,.01),
    new PlaneGeometry(.1,.1).translate(0,0,-.02)])
  assert.deepEqual(p.array,original)
})

test('a trim patch between vertex probes lifts the covering face',()=>{
  const piece=trousers(),g=piece.geometry,p=g.attributes.position
  const ids=g.index.array.slice(0,3)
  let x=0,y=0
  for(const i of ids){x+=p.getX(i)/3;y+=p.getY(i)/3}
  clearShorts(piece,[new PlaneGeometry(.001,.001).translate(x,y,.008)])
  for(const i of ids)assert.ok(p.getZ(i)>.0119)
})

function splitSeam(){
  const positions=new Float32Array([0,0,0,.003,0,0,0,.003,0,0,0,0,0,-.003,0,.003,0,0])
  const indices=new Uint32Array([0,1,2,3,4,5]),directions=new Float32Array(18)
  for(let j=2;j<18;j+=3)directions[j]=1
  return {positions,indices,directions,topology:topology(6,indices)}
}
const smallCollider=()=>({positions:new Float32Array([
  .0008,.0008,.02,.0012,.0008,.02,.0012,.0012,.02,.0008,.0012,.02]),
  indices:new Uint32Array([0,1,2,0,2,3])})
function boundedEdges(target,before){
  const {positions:p,indices:t}=target
  for(let k=0;k<t.length;k+=3)for(let e=0;e<3;e++){
    const a=3*t[k+e],b=3*t[k+(e+1)%3]
    const length=q=>Math.hypot(q[a]-q[b],q[a+1]-q[b+1],q[a+2]-q[b+2])
    assert.ok(length(p)<=2*length(before)+1e-8,'contact must not stretch an edge beyond the numerical bound')
  }
}
test('coincident seam vertices stay welded without changing topology or normals',t=>{
  const target=splitSeam(),before=target.positions.slice(),indices=target.indices.slice(),normals=target.directions.slice()
  solveLayerContact(target,[smallCollider()])
  for(const [a,b] of [[0,3],[1,5]])assert.deepEqual(target.positions.slice(a*3,a*3+3),target.positions.slice(b*3,b*3+3))
  assert.ok(Math.abs(target.positions[2]-.022)<1e-7,'the seam still clears the collider plus gap')
  assert.deepEqual(target.indices,indices);assert.deepEqual(target.directions,normals)
  boundedEdges(target,before)
  t.diagnostic(`seamGapMm=${Math.abs(target.positions[2]-target.positions[11])*1000}; liftMm=${target.positions[2]*1000}`)
})
test('opposite-facing copies of a free seam follow the measured contact vector together',()=>{
  const target=splitSeam(),before=target.positions.slice()
  for(let j=11;j<18;j+=3)target.directions[j]=-1
  const original=target.directions.slice()
  solveLayerContact(target,[smallCollider()])
  for(const [a,b] of [[0,3],[1,5]]){
    assert.deepEqual(target.positions.slice(a*3,a*3+3),target.positions.slice(b*3,b*3+3))
    assert.ok(Math.abs(target.positions[3*a+2]-.022)<1e-7,'both copies must clear the 20 mm trim plus 2 mm gap')
  }
  assert.ok(target.positions[14]>=0,'the return must not move inward along its reversed shading normal')
  assert.deepEqual(target.directions,original)
  boundedEdges(target,before)
})
test('a single pin holds both copies of a split seam',()=>{
  const target=splitSeam(),before=target.positions.slice()
  target.mobility=new Uint8Array([1,1,1,0,1,1])
  solveLayerContact(target,[smallCollider()])
  assert.deepEqual(target.positions.slice(0,3),before.slice(0,3))
  assert.deepEqual(target.positions.slice(9,12),before.slice(9,12))
  boundedEdges(target,before)
})
test('a centroid hit and smoothing do not lift a vertex along an opposing normal',()=>{
  const target=splitSeam(),before=target.positions.slice()
  target.directions[5]=-1
  solveLayerContact(target,[smallCollider()])
  assert.equal(target.positions[5],0)
  boundedEdges(target,before)
})
for(const mm of [3,3.24])test('a '+mm+' mm edge with diverging correction directions stays bounded under load',()=>{
  const target=splitSeam()
  target.positions[3]=target.positions[15]=mm/1000
  const before=target.positions.slice()
  target.directions[3]=.9;target.directions[5]=.436
  const collider={positions:new Float32Array([-.1,-.1,.02,.1,-.1,.02,.1,.1,.02,-.1,.1,.02]),
    indices:new Uint32Array([0,1,2,0,2,3])}
  solveLayerContact(target,[collider],{passes:1})
  assert.ok(target.positions[2]>0,'the stretched-edge fixture must actually make contact')
  boundedEdges(target,before)
  assert.ok(target.positions.every(Number.isFinite))
})
test('motion history stays bounded and resets when a collider layer is replaced',()=>{
  const target=splitSeam(),base=target.positions.slice(),collider=smallCollider()
  const preview={contactFrame:0,contactFps:30}
  solveLayerContact(target,[collider],{preview})
  target.positions.set(base)
  preview.contactFrame=1
  for(let i=2;i<collider.positions.length;i+=3)collider.positions[i]+=.015
  solveLayerContact(target,[collider],{preview})
  boundedEdges(target,base)
  assert.equal(target.positions[2],target.positions[11])
  target.positions.set(base)
  collider.layerVersion='replacement'
  for(let i=2;i<collider.positions.length;i+=3)collider.positions[i]=-.03
  solveLayerContact(target,[collider],{preview})
  assert.deepEqual(target.positions,base)
})
test('an edit at a paused motion frame must not accumulate or retain earlier lift',()=>{
  const target=splitSeam(),base=target.positions.slice(),collider=smallCollider()
  const preview={contactFrame:5,contactFps:30}
  solveLayerContact(target,[collider],{preview})
  const lifted=target.positions.slice()
  assert.ok(lifted[2]>.02)
  for(let j=0;j<4;j++){
    target.positions.set(base)
    solveLayerContact(target,[collider],{preview})
    assert.deepEqual(target.positions,lifted)
  }
  for(let j=2;j<collider.positions.length;j+=3)collider.positions[j]=-.03
  target.positions.set(base)
  solveLayerContact(target,[collider],{preview})
  assert.deepEqual(target.positions,base)
})
test('registry snapshots invalidate on collider edits, replacement, order and visibility',()=>{
  const registry=createLayerRegistry(),mesh=new Mesh(new PlaneGeometry(.01,.01))
  const surface=()=>createGarmentSurface(mesh)
  registry.register([surface()])
  let stamp=registry.snapshot()
  registry.beginFrame();registry.register([surface()])
  assert.ok(registry.matches(stamp))
  mesh.geometry.translate(0,0,.02)
  registry.beginFrame();registry.register([surface()])
  assert.equal(registry.matches(stamp),false)
  stamp=registry.snapshot()
  mesh.geometry.setIndex([0,2,1])
  registry.beginFrame();registry.register([surface()])
  assert.equal(registry.matches(stamp),false)
  stamp=registry.snapshot()
  mesh.visible=false
  registry.beginFrame();registry.register([surface()])
  assert.equal(registry.matches(stamp),false)
  mesh.visible=true
  const other=createGarmentSurface(new Mesh(new PlaneGeometry(.01,.01)))
  registry.beginFrame();registry.register([surface(),other]);stamp=registry.snapshot()
  registry.beginFrame();registry.register([other,surface()])
  assert.equal(registry.matches(stamp),false)
  const unversioned={...surface(),geometryVersion:undefined}
  registry.beginFrame();registry.register([unversioned])
  assert.equal(registry.matches(registry.snapshot()),false)
})

function coarseFace(){
  const positions=new Float32Array([-.006,-.004,0,.006,-.004,0,0,.008,0])
  const indices=new Uint32Array([0,1,2]),directions=new Float32Array([0,0,1,0,0,1,0,0,1])
  return {positions,indices,directions,topology:topology(3,indices)}
}
function trim(x,y,z){
  const g=new PlaneGeometry(.001,.001).translate(x,y,z)
  return {positions:g.attributes.position.array,indices:g.index.array}
}
test('a 1 mm trim touching only the midpoint of an open edge lifts both ends',()=>{
  const target=coarseFace(),before=target.positions.slice()
  solveLayerContact(target,[trim(0,-.004,.008)])
  for(const j of [2,5])assert.ok(Math.abs(target.positions[j]-.010)<1e-7)
  boundedEdges(target,before)
})
test('a trim crossing a face in one 30 Hz step leaves a transient contact on that face',()=>{
  const target=coarseFace(),before=target.positions.slice(),collider=trim(-.010,0,.008)
  const preview={contactFrame:0,contactFps:30}
  solveLayerContact(target,[collider],{preview})
  assert.deepEqual(target.positions,before)
  for(let j=0;j<collider.positions.length;j+=3)collider.positions[j]+=.020
  const final=collider.positions.slice()
  preview.contactFrame++
  solveLayerContact(target,[collider],{preview})
  for(const j of [2,5,8])assert.ok(target.positions[j]>.007&&target.positions[j]<.010)
  assert.deepEqual(collider.positions,final)
  boundedEdges(target,before)
  target.positions.set(before)
  preview.contactFrame+=3
  solveLayerContact(target,[collider],{preview})
  assert.deepEqual(target.positions,before,'a seek must clear the stale crossing')
})

test('a thin triangle must not flip even if its edges remain within the length bound',()=>{
  const positions=new Float32Array([-.003,0,0,.003,0,0,0,.0001,0]),before=positions.slice()
  const indices=new Uint32Array([0,1,2]),directions=new Float32Array([0,-1,0,0,-1,0,0,-1,0])
  const target={positions,indices,directions,topology:topology(3,indices)}
  applyContact(target,{},new Float32Array([0,0,.0002]),null,null,true)
  assert.ok(positions[7]>positions[1],'the apex must remain on its original side of the base')
  assert.ok(positions[7]<before[7]&&positions[1]<0,'the whole fold can yield instead of dropping the contact')
  boundedEdges(target,before)
})

test('crease smoothing forgets the previous load and cannot pull on a new pin',()=>{
  const g=new PlaneGeometry(.016,.016,3,3),p=g.attributes.position.array
  const n=g.attributes.normal.array,base=p.slice(),count=p.length/3
  const target=createGarmentSurface({geometry:g},{directions:n})
  const work={},distance=new Float32Array(count).fill(.04)
  const lift=new Float32Array(count).fill(.008)
  applyContact(target,work,lift,null,distance,true)
  assert.ok(p[2]>.0079)
  p.set(base)
  target.mobility=new Uint8Array(count).fill(1)
  target.mobility[0]=0
  lift.fill(0)
  lift[count-1]=.004
  applyContact(target,work,lift,null,distance,true)
  assert.deepEqual(p.slice(0,3),base.slice(0,3))
  assert.ok(p.at(-1)>0)
  const second=p.slice()
  p.set(base)
  applyContact(target,{},lift,null,distance,true)
  assert.deepEqual(p,second)
  boundedEdges(target,base)
})

test('an opposing skin surface protects only its local patch of a connected garment',()=>{
  const fabric=new PlaneGeometry(.12,.02,24,4)
  const support=new PlaneGeometry(.14,.04).translate(0,0,.006)
  const wall=new PlaneGeometry(.015,.04).rotateY(Math.PI).translate(-.045,0,.004)
  const target=createGarmentSurface({geometry:fabric},{directions:fabric.attributes.normal.array})
  const before=target.positions.slice()
  solveLayerContact(target,[createGarmentSurface({geometry:support})],{skin:layerTree(createGarmentSurface({geometry:wall}))})
  const p=fabric.attributes.position
  assert.ok(Math.abs(p.getZ(53))<1e-7,'the garment cannot go through the opposing skin surface')
  assert.ok(Math.abs(p.getZ(71)-.008)<1e-7,'the distant end must retain its full clearance')
  boundedEdges(target,before)
})

test('oblique contact probes and unoriented edge checks agree with ordinary directed sweeps',()=>{
  const plane=new PlaneGeometry(.2,.16,18,16)
  const tree=layerTree(createGarmentSurface({geometry:plane}))
  let hits=0
  for(let i=0;i<64;i++){
    const x=.12*Math.sin(2*i),y=.09*Math.cos(3*i),z=.009
    const dx=.021*Math.cos(i+.3),dy=.017*Math.sin(i+.2),dz=-.025
    const front=tree.sweep(x,y,z,dx,dy,dz,0)
    assert.equal(tree.sweep(x,y,z,dx,dy,dz,0,null,'probe'),front)
    assert.equal(tree.sweep(x+dx,y+dy,z+dz,-dx,-dy,-dz,0),1)
    const reverse=tree.sweep(x+dx,y+dy,z+dz,-dx,-dy,-dz,0,null,'edge')
    if(front===1)assert.equal(reverse,1)
    else{
      hits++
      assert.ok(Math.abs(front+reverse-1)<1e-7)
    }
  }
  assert.ok(hits>0&&hits<64,'exercise both hits and misses')
})
