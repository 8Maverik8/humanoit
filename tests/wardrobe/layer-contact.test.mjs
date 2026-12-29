import test from 'node:test'
import assert from 'node:assert/strict'
import {PlaneGeometry,Group,Mesh} from 'three'
import {topology} from '../../src/math/mesh.js'
import {solveLayerContact} from '../../src/clothing/garment-contact.js'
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
test('opposing seam normals and a pinned seam do not separate',()=>{
  for(const pinned of [false,true]){
    const target=splitSeam(),before=target.positions.slice()
    if(pinned){target.mobility=new Uint8Array([1,1,1,0,1,1])}
    else for(let j=11;j<18;j+=3)target.directions[j]=-1
    solveLayerContact(target,[smallCollider()])
    assert.deepEqual(target.positions.slice(0,3),target.positions.slice(9,12))
    assert.equal(target.positions[2],0)
    if(!pinned)assert.deepEqual(target.positions.slice(9),before.slice(9),'opposing panel must not inherit seam lift')
    boundedEdges(target,before)
  }
})
test('a centroid hit and smoothing do not lift a vertex along an opposing normal',()=>{
  const target=splitSeam(),before=target.positions.slice()
  target.directions[5]=-1
  solveLayerContact(target,[smallCollider()])
  assert.equal(target.positions[5],0)
  boundedEdges(target,before)
})
test('a short edge with diverging correction directions stays bounded across both rounds',()=>{
  const target=splitSeam(),before=target.positions.slice()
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
