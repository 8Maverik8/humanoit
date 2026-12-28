import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {build} from 'esbuild'
import {Matrix3,Quaternion,Vector3} from 'three'
import {fixture as toes} from '../extremities/toe-fixture.mjs'

// Everything here is synthetic. Stand in for the generated tables and the
// body poser, which need the private character pack.
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?'export default {textiles:[]}':
    url.endsWith('/posing/index.js')?'export const createPoser=()=>()=>{throw Error("No poser")}':null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {checkLibrary,checkPortable,ownSkin,readSkin,seamNormals,skinExportBlock,skinProblem}=
  await import('../../src/clothing/own-skin.js')
const {readProjectGeometry}=await import('../../src/clothing/project-geometry.js')
const {createTailored}=await import('../../src/clothing/tailored.js')
const {addGarment,createGarment,createWardrobe,duplicateGarment,normalizeWardrobe,packWardrobe}=
  await import('../../src/clothing/wardrobe.js')
const {airToes}=await import('../../src/dynamics/air-toes.js')
const {previewDecoder}=await import('../../src/motion/preview-decode.js')
const {openPreview}=await import('../../src/motion/preview-cache.js')
const {run}=await import('../../src/automation/files.js')
const {communityFormat,readCommunity}=await import('../../src/content/community.js')
const {createGarmentMaterial,garmentUniforms}=await import('../../src/clothing/shader.js')
const {createToeRelax}=await import('../../src/extremities/relax.js')
const {footLift}=await import('../../src/app/foot-lift.js')
const {createDynamics}=await import('../../src/dynamics/engine.js')
hooks.deregister()

const tolerance=1e-5 // 0.01 mm
const base64=array=>Buffer.from(array.buffer).toString('base64')
const identity=n=>Float32Array.from({length:4*n},(_,i)=>i%4===3?1:0)
const vector=(a,i)=>new Vector3().fromArray(a,3*i)
const quat=(a,i)=>new Quaternion().fromArray(a,4*i)

// A record with the same number of influences for every vertex.
function record(joints,bindJoints,rows,extra={}){
  const influences=Math.max(...rows.map(row=>row.length))
  const ids=new Uint16Array(rows.length*influences),weights=new Uint16Array(ids.length)
  rows.forEach((row,i)=>row.forEach(([joint,weight],k)=>{
    ids[i*influences+k]=joint;weights[i*influences+k]=Math.round(weight*65535)
  }))
  return {version:1,joints,bindJoints,influences,indices:base64(ids),weights:base64(weights),...extra}
}
const rigidRows=n=>Array.from({length:n},(_,j)=>[[j,1]])

// Scale and shear, different for each joint.
const stretch=k=>new Matrix3().set(1.2+.03*k,.15,0, 0,.85,.05*k, .02,0,1.1)
// Row-major 3x4 skin matrices taking rest points about each rest joint.
function skinned(restJoints,joints,rotations,restRotations){
  const count=joints.length/3,palette=new Float64Array(12*count),matrices=[]
  for(let j=0;j<count;j++){
    const turn=quat(rotations,j).multiply(quat(restRotations,j).invert())
    const x=new Vector3(1,0,0).applyQuaternion(turn),y=new Vector3(0,1,0).applyQuaternion(turn),
      z=new Vector3(0,0,1).applyQuaternion(turn)
    const m=new Matrix3().set(x.x,y.x,z.x, x.y,y.y,z.y, x.z,y.z,z.z).multiply(stretch(j%5))
    const t=vector(joints,j).sub(vector(restJoints,j).applyMatrix3(m)),e=m.elements
    palette.set([e[0],e[3],e[6],t.x, e[1],e[4],e[7],t.y, e[2],e[5],e[8],t.z],12*j)
    matrices.push(m)
  }
  return {palette,matrices}
}
// Direct skinning of one bound point by one joint.
const direct=(x,bind,matrix,joint)=>x.clone().sub(bind).applyMatrix3(matrix).add(joint)
// The rigid turn a later stage gave that joint.
const turned=(p,source,frame,j)=>p.clone().sub(vector(source.joints,j))
  .applyQuaternion(quat(frame.rotations,j).multiply(quat(source.rotations,j).invert())).add(vector(frame.joints,j))
const close=(out,i,expected,label)=>assert.ok(vector(out,i).distanceTo(expected)<tolerance,
  label+' '+vector(out,i).distanceTo(expected))
const move=(body,skin,frame,points)=>ownSkin(body,skin)(frame,points,new Float32Array(points.length))

test('scaled and sheared joints match direct skinning, and the A pose returns the stored points',()=>{
  const names=['root','a','b'],body={jointNames:names}
  const restJoints=Float32Array.from([0,0,0, 0,1,0, .2,1.3,0])
  const points=Float32Array.from([.05,1,.02, .25,1.3,.02, .1,1.15,-.03])
  const skin=readSkin(record(names,Array.from(restJoints),[[[1,1]],[[2,1]],[[1,.25],[2,.75]]]),3)
  const rotations=identity(3),joints=restJoints.slice()
  new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.7).toArray(rotations,8)
  joints.set([.31,1.21,.04],6)
  const {palette,matrices}=skinned(restJoints,joints,rotations,identity(3))
  const out=move(body,skin,{joints,rotations,skinMatrices:palette},points)
  const at=(i,j)=>direct(vector(points,i),vector(restJoints,j),matrices[j],vector(joints,j))
  close(out,0,at(0,1),'a')
  close(out,1,at(1,2),'b')
  close(out,2,at(2,1).multiplyScalar(.25).addScaledVector(at(2,2),.75),'blend')
  const still=move(body,skin,{joints:restJoints,rotations:identity(3),restRotations:identity(3),skinMatrices:null},points)
  for(let i=0;i<3;i++)close(still,i,vector(points,i),'still')
})

// A minimal two-legged character with one vertex on every joint.
function character(){
  const jointNames=['root','pelvis','spine_01','head'],parents=[-1,0,1,2]
  // The root sits above the soles, out of the reach of sole contact.
  const joints=[0,.5,0, 0,.91,0, 0,1,0, 0,1.6,0]
  for(const side of ['l','r']){
    const x=side==='l'?.1:-.1
    const add=(name,parent,y,z,dx=0)=>{
      parents.push(jointNames.indexOf(parent))
      jointNames.push(name+'_'+side)
      joints.push(x+dx,y,z)
    }
    add('thigh','pelvis',.91,0)
    add('calf','thigh_'+side,.48,.01)
    add('foot','calf_'+side,.08,0)
    add('ball','foot_'+side,.03,.12)
    for(const [d,toe] of ['bigtoe','indextoe','middletoe','ringtoe','littletoe'].entries())
      add(toe+'_01','ball_'+side,.02,.16,.012*d*(side==='l'?1:-1))
  }
  const count=jointNames.length,rest=Float32Array.from(joints)
  const positions=Float32Array.from(joints,(v,i)=>i%3===1?v+.005:i%3===2?v+.01:v)
  const skin={jointIds:jointNames.map((_,i)=>i),weights:jointNames.map(()=>1),offsets:Array.from({length:count+1},(_,i)=>i)}
  const zero=()=>new Float32Array(count),rotations=identity(count)
  const body={jointNames,parents,anchor:positions.slice(),triangles:Uint32Array.from([0,1,2]),
    regions:{thigh:zero(),calf:zero(),gluteus:zero(),bicep:zero()}}
  const model={positions,joints:rest,rotations,normals:new Float32Array(positions.length),skin,
    restPositions:positions.slice(),restJoints:rest.slice(),restRotations:rotations.slice(),
    rest:{positions:positions.slice(),joints:rest.slice(),rotations:rotations.slice()}}
  return {body,model}
}
// The same character posed by scaled, sheared and turned joints.
function posed({body,model},turns){
  const rotations=model.rotations.slice(),joints=model.joints.slice(),positions=model.positions.slice()
  for(const [name,angle] of turns)
    new Quaternion().setFromAxisAngle(new Vector3(1,0,.3).normalize(),angle).toArray(rotations,4*body.jointNames.indexOf(name))
  const {palette,matrices}=skinned(model.restJoints,joints,rotations,model.restRotations)
  for(let j=0;j<body.jointNames.length;j++)
    direct(vector(model.restPositions,j),vector(model.restJoints,j),matrices[j],vector(joints,j)).toArray(positions,3*j)
  return {...model,positions,joints,rotations,skinMatrices:palette}
}
// A garment point on each body vertex must stay on it.
function follows({body,model},frame){
  const {jointNames}=body
  const skin=readSkin(record(jointNames,Array.from(model.restJoints),rigidRows(jointNames.length)),jointNames.length)
  const out=move(body,skin,frame,model.restPositions)
  for(let j=0;j<jointNames.length;j++)close(out,j,vector(frame.positions,j),jointNames[j])
}

test('dynamics keeps the source matrices, their scale and the floor shift',()=>{
  const set=character(),source={...posed(set,[['head',.4],['spine_01',-.2]]),planted:true}
  const sim=createDynamics(set.body,set.model)
  const frame=sim.step(source,{self:false,softness:0,weight:200,lateral:40})
  assert.equal(frame.skinMatrices,null)
  assert.equal(frame.posed,source)
  follows(set,frame)
  assert.ok(vector(frame.positions,1).distanceTo(vector(source.positions,1))>.001)
  // A second stage keeps the first source, and the A pose has none.
  assert.equal(createDynamics(set.body,set.model).step(frame,{self:false,softness:0}).posed,source)
  assert.equal(sim.step(set.model,{self:false,softness:0}).posed,undefined)
})

test('toe relaxation turns the skinned joints and keeps their scale',()=>{
  const {body,model}=toes()
  const {palette,matrices}=skinned(model.restJoints,model.joints,model.rotations,model.restRotations)
  const source={...model,skinMatrices:palette}
  const relaxed=createToeRelax(body,model)(source,'left',1)
  assert.equal(relaxed.skinMatrices,null)
  const n=body.jointNames.length
  const bound=Float32Array.from(body.jointNames.flatMap((_,j)=>vector(model.restJoints,j).add(new Vector3(.01,.005,.002)).toArray()))
  const skin=readSkin(record(body.jointNames,Array.from(model.restJoints),rigidRows(n)),n)
  const out=move(body,skin,{...relaxed,posed:source},bound)
  for(let j=0;j<n;j++){
    const before=direct(vector(bound,j),vector(model.restJoints,j),matrices[j],vector(source.joints,j))
    close(out,j,turned(before,source,relaxed,j),body.jointNames[j])
  }
  assert.ok(body.jointNames.some((_,j)=>quat(relaxed.rotations,j).angleTo(quat(source.rotations,j))>.05))
})

test('a foot lift hands the source matrices to the clothing preview',t=>{
  const set=character(),{body,model}=set
  const source=posed(set,[['calf_l',-.15],['foot_l',.1]])
  const saved={raf:globalThis.requestAnimationFrame,media:globalThis.matchMedia}
  let next,surface
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1}
  globalThis.matchMedia=()=>({matches:true})
  t.after(()=>{globalThis.requestAnimationFrame=saved.raf;globalThis.matchMedia=saved.media})
  footLift({body,s:{digits:{},look:{}},stage:{model:source,update(){}},clothing:{previewSurface:s=>surface=s},
    motion:{},crop:'feet',refresh(){},error(e){throw e}}).toggle('left')
  next(performance.now()+16)
  const frame=surface.frame
  assert.equal(frame.posed,source)
  assert.equal(frame.skinMatrices,null)
  assert.ok(vector(frame.joints,body.jointNames.indexOf('foot_l')).distanceTo(vector(source.joints,body.jointNames.indexOf('foot_l')))>.02)
  follows(set,frame)
})

// Two triangles sharing one mesh edge across a UV seam, in metres.
const metres=[0,1,0, .1,1,0, 0,1.1,0, .1,1,0, .1,1.1,.05, 0,1.1,0]
const geometry=(extra={})=>({version:3,parts:[{region:'cloth',positions:metres.map(v=>v*1000),indices:[0,1,2,3,4,5]}],
  skin:record(['a'],[0,1,0],Array(6).fill([[0,1]]),{meshVertex:base64(Uint32Array.from([0,1,2,1,4,2])),
    hidden:{count:10,bits:base64(Uint8Array.from([5,1]))},...extra})})

test('the layer follows the joints, survives save and reload and reports a missing joint',()=>{
  const body={jointNames:['a'],triangles:Uint32Array.from([0,1,2]),anchor:new Float32Array(9)}
  const rest=Float32Array.from([-.1,0,0, .1,0,0, 0,1.7,0])
  const frame={positions:rest,restPositions:rest,joints:Float32Array.from([0,1,0]),rotations:identity(1),
    restRotations:identity(1),skinMatrices:null,stature:169}
  const item=createGarment('projectGarment',{geometry:geometry()})
  const layer=createTailored(body,item,{identity:()=>frame})
  layer.update(frame,item,0)
  assert.equal(layer.problem,'')
  for(let i=0;i<metres.length;i++)assert.ok(Math.abs(layer.positions[i]-metres[i])<tolerance)
  const attributes=layer.group.children[0].geometry.attributes,normal=attributes.normal.array
  assert.deepEqual(normal.slice(3,6),normal.slice(9,12))
  assert.equal(layer.pin(0),false)
  const lifted={...frame,positions:rest.map(v=>v+.001),joints:Float32Array.from([0,1.2,0])}
  layer.previewSurface({delta:rest,scale:1,frame:lifted})
  assert.ok(Math.abs(attributes.position.array[1]-1.2)<tolerance)
  layer.previewSurface({delta:rest,scale:1})
  layer.update(frame,item,0)
  assert.ok(Math.abs(attributes.position.array[1]-1)<tolerance)
  layer.update(lifted,item,0)
  assert.ok(Math.abs(layer.positions[1]-1.2)<tolerance)

  const wardrobe=createWardrobe()
  addGarment(wardrobe,'projectGarment',{geometry:geometry()})
  const packed=JSON.stringify(packWardrobe(wardrobe))
  const reloaded=normalizeWardrobe(JSON.parse(packed))
  assert.deepEqual(reloaded.items[0].geometry,item.geometry)
  assert.equal(JSON.stringify(packWardrobe(reloaded)),packed)

  const other=createTailored({...body,jointNames:['b']},item,{identity:()=>frame})
  other.update(frame,item,0)
  assert.match(other.problem,/no a joint/)
  assert.equal(other.group.children.length,0)
  assert.equal(skinProblem(body,item.geometry.skin),'')
})

test('damaged and oversized records are refused',()=>{
  const read=g=>readProjectGeometry('projectGarment',g)
  const change=skin=>({...geometry(),skin:{...geometry().skin,...skin}})
  assert.ok(read(geometry()).skin)
  for(const skin of [{version:2},{joints:[]},{joints:['a','a']},{joints:Array.from({length:1025},(_,i)=>'j'+i)},
    {bindJoints:[0,1]},{bindJoints:[0,9,0]},{influences:0},{influences:13},{indices:'AAAA'},
    {indices:'!'.repeat(16)},{indices:'A'.repeat(4e6)},{indices:base64(Uint16Array.from([0,0,0,0,0,7]))},
    {weights:base64(new Uint16Array(6))},{meshVertex:'AAAA'},{meshVertex:base64(Uint32Array.from([0,1,2,3,4,6]))},
    {hidden:{count:3e5,bits:''}},{hidden:{count:17,bits:'AAA='}}])
    assert.throws(()=>read(change(skin)),undefined,JSON.stringify(skin).slice(0,60))
  const whole=geometry()
  assert.throws(()=>read({...whole,version:1}))
  assert.throws(()=>read({...whole,version:2}))
  assert.throws(()=>read({version:3,parts:whole.parts}))
  assert.throws(()=>read({...whole,parts:[whole.parts[0],{...whole.parts[0],region:'two'}]}))
  assert.throws(()=>readProjectGeometry('projectShoes',whole))
  assert.deepEqual(Object.keys(read({version:1,parts:whole.parts})),['version','parts'])
  const normals=new Float32Array([1,0,0, 0,1,0, 0,0,1])
  seamNormals(readSkin(record(['a'],[0,0,0],Array(3).fill([[0,1]])),3),normals)
  assert.deepEqual(Array.from(normals),[1,0,0,0,1,0,0,0,1])
})

test('the website library, garment files and model exports refuse the garment, even hidden',async t=>{
  const item={...createGarment('projectGarment',{geometry:geometry()}),visible:false}
  assert.throws(()=>checkPortable([item]))
  assert.throws(()=>checkLibrary([item],true))
  assert.match(skinExportBlock([item],'voice'),/skin weights/)
  assert.equal(skinExportBlock([createGarment('stocking')],'glb'),undefined)
  // Bundle the editor's export entry with stand-ins for the page and the pack.
  const names=list=>list.split(' ').map(n=>'export const '+n+'=(...a)=>globalThis.stub?.("'+n+'",...a)').join('\n')
  const mocks={'package-writer.js':names('editableFace isCharacterFile writeCharacterFile writeRecords'),
    'export-source.js':names('characterNotice usesCharacterPackage'),
    'epic/export-terms.js':'export const epicExportNotice=[]',
    'hair-studio/export-terms.js':names('confirmHairExport exportGroom includeHairNotice'),
    './download.js':names('confirmExport'),'rig/schema.js':names('isRigged'),'bone-names.js':'export const boneNames={}',
    'preferences.js':names('preference'),'ui.js':names('download slug'),'storage.js':names('assemblyProjectFiles'),
    'photo.js':names('capture'),'compatibility.js':names('hasConversion'),
    'measurement-report.js':names('measurementRows'),'face-capabilities.js':names('faceCapabilities')}
  const out=await build({entryPoints:['src/app/export.js'],bundle:true,format:'esm',platform:'node',write:false,
    logLevel:'silent',plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/.*/},({path,kind})=>{
        if(kind==='entry-point')return
        const key=Object.keys(mocks).find(k=>path.endsWith(k))
        if(key)return {path:key,namespace:'fixture'}
        if(kind==='dynamic-import')return {path,namespace:'unused'}
      })
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path]}))
      b.onLoad({filter:/.*/,namespace:'unused'},()=>({contents:''}))
    }}]})
  const {exportAsset}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
  globalThis.stub=name=>name==='confirmHairExport'?false:undefined
  t.after(()=>delete globalThis.stub)
  const ctx={s:{engine:'epic',look:{},wardrobe:{items:[item]}}}
  for(const kind of ['glb','obj','assembly','animation','game'])
    await assert.rejects(exportAsset(ctx,kind),/skin weights/,kind)
  for(const kind of ['csv','maps','faceMaps','faceCurves'])assert.equal(await exportAsset(ctx,kind),false,kind)
})

test('clones from duplicate, undo and redo are decoded again',()=>{
  const body={jointNames:['a'],triangles:Uint32Array.from([0,1,2]),anchor:new Float32Array(9)}
  const rest=Float32Array.from([-.1,0,0, .1,0,0, 0,1.7,0])
  const frame={positions:rest,restPositions:rest,joints:Float32Array.from([0,1,0]),rotations:identity(1),
    restRotations:identity(1),skinMatrices:null,stature:169}
  const wardrobe=createWardrobe()
  addGarment(wardrobe,'projectGarment',{geometry:geometry()})
  const undo=structuredClone(wardrobe),redo=structuredClone(undo)
  duplicateGarment(wardrobe)
  for(const item of [...wardrobe.items,undo.items[0],redo.items[0]]){
    const layer=createTailored(body,item,{identity:()=>frame})
    layer.update(frame,item,0)
    assert.equal(layer.problem,'')
    for(let i=0;i<metres.length;i++)assert.ok(Math.abs(layer.positions[i]-metres[i])<tolerance)
    const normal=layer.group.children[0].geometry.attributes.normal.array
    assert.deepEqual(normal.slice(3,6),normal.slice(9,12))
  }
  // A damaged clone is refused before it is used.
  const broken=structuredClone(geometry().skin)
  broken.indices='AAAA'
  assert.throws(()=>ownSkin(body,broken,6),/indices/)
})

test('a clip toe relax keeps the source matrices through a dynamics step',()=>{
  const {body,model}=toes()
  body.jointNames.push('foot_l','foot_r')
  Object.assign(body,{anchor:model.positions.slice(),triangles:Uint32Array.from(body.triangles),parents:[],regions:{}})
  model.joints=Float32Array.from([...model.joints,.02,.06,0,-.02,.06,0])
  model.restJoints=model.joints.slice()
  model.rest={}
  const digits={left:{relax:{enabled:true,curl:[4,16,24,28,14],tip:45}},right:{}}
  const air={...model,positions:model.positions.map((v,i)=>i%3===1?v+.01:v),
    joints:model.joints.map((v,i)=>i%3===1?v+.01:v),skinMatrices:new Float64Array(12*body.jointNames.length)}
  for(let i=1;i<model.positions.length;i+=3)model.positions[i]-=.057
  for(let i=1;i<model.joints.length;i+=3)model.joints[i]-=.057
  const relaxed=airToes(body,model,digits)(air)
  assert.equal(relaxed.skinMatrices,null)
  assert.equal(relaxed.posed,air)
  // Dynamics needs whole legs, so it takes the same hand-over on that character.
  const set=character(),source=posed(set,[['head',.3]])
  const handed={...source,skinMatrices:null,posed:source,airToes:true}
  assert.equal(createDynamics(set.body,set.model).step(handed,{self:false,softness:0}).posed,source)
})

test('playback gives seam vertices one normal, including a deferred mesh',()=>{
  const item=createGarment('projectGarment',{geometry:geometry()})
  const body={anchor:Float32Array.of(0,0,0,1,0,0,0,1,0),triangles:Uint32Array.of(0,1,2)}
  const blank=new Float32Array(0),index=Uint32Array.of(0,1,2,3,4,5)
  const layouts=[{meshes:[{id:item.id,count:6,index,attributes:{},regions:['cloth'],
    groups:[{start:0,count:6,materialIndex:0}]}]}]
  const sample={id:0,positions:[body.anchor,blank,blank,blank,blank,blank,Float32Array.from(metres)],
    strain:[null],joints:blank,rotations:blank,raw:blank,loads:[0,0]}
  const decode=previewDecoder(body,[sample],layouts,1,undefined,0,[item])
  const seam=n=>assert.deepEqual(n.slice(3,6),n.slice(9,12))
  const first=decode({index:0})
  seam(first.shading[0])
  // Without the skin record the seam stays split.
  const plain=previewDecoder(body,[sample],layouts,1)({index:0}).shading[0]
  assert.notDeepEqual(plain.slice(3,6),plain.slice(9,12))
  const head={anchor:blank,teeth:blank,eyeLeft:blank,eyeRight:blank,lashes:blank,raw:blank}
  const model={head,values:blank,positions:body.anchor,joints:blank,rotations:blank}
  const client={postMessage(request){this.onmessage({data:decode({...request,hidden:[item.id]})})},release(){}}
  const player=openPreview(body,model,[structuredClone(item)],client,{layouts,count:1,fps:1,length:1},
    decode({index:0,hidden:[item.id]}))
  seam(player.pose(0).preview.group.children[0].geometry.attributes.normal.array)
  player.dispose()
})

test('MCP export, community presets and portable garments refuse the garment',async()=>{
  const item=createGarment('projectGarment',{geometry:geometry()})
  const ctx={s:{engine:'epic',look:{},wardrobe:{items:[item]}},task(){assert.fail('export started')}}
  await assert.rejects(run(ctx,'humanoit_export',{preset:'rigged'},{signal:new AbortController().signal,progress(){}}),
    /skin weights/)
  const state={engine:'epic',version:3,preset:'neutral',wardrobe:{items:[item]}}
  assert.throws(()=>readCommunity('characters',
    {format:communityFormat,kind:'characters',id:'shirt',name:'Shirt',author:'A',state}),/skin weights/)
  assert.throws(()=>checkPortable([item]),/stays in this project/)
})

test('data URL maps of a project garment load up to 512 px',t=>{
  const images=[],saved=globalThis.Image
  globalThis.Image=class{constructor(){images.push(this)}}
  t.after(()=>{if(saved)globalThis.Image=saved;else delete globalThis.Image})
  for(const [size,loads] of [[512,true],[513,false]]){
    const material=createGarmentMaterial({shader:'woven',colorMap:'data:image/png;base64,'+(loads?'AA==':'AQ==')},
      {type:'projectGarment',region:'whole'})
    const image=images.at(-1)
    image.naturalWidth=image.naturalHeight=size
    image.onload()
    assert.equal(garmentUniforms(material).g_colorMapSet.value,loads,String(size))
    material.dispose()
  }
})
