import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import * as T from 'three'

// The exporter and the mouth in one bundle. The private character tables are
// replaced with empty ones, and the skin bake with a plain material.
const out=await build({stdin:{resolveDir:'.',contents:`export {glb,obj} from './src/studio/rig-export.js'
    export {holdEyeMaps,eyeMapNames} from './src/portrait/eye-atlas.js'
    export {holdMouthMaps,mouthMapNames} from './src/portrait/native-mouth.js'
    export {dentition} from './src/portrait/dentition.js'`},
  bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/^three$/},()=>({path:import.meta.resolve('three'),external:true}))
    b.onResolve({filter:/epic\/tables\.js$/},()=>({path:'tables',namespace:'fixture'}))
    b.onResolve({filter:/^\.\/bake\.js$/},()=>({path:'bake',namespace:'fixture'}))
    b.onResolve({filter:/.*/},({path,kind})=>{
      if(kind==='dynamic-import')return {path,namespace:'unused'}
    })
    b.onLoad({filter:/tables/,namespace:'fixture'},()=>({contents:'export default {}'}))
    b.onLoad({filter:/bake/,namespace:'fixture'},()=>({resolveDir:'.',contents:`
      import {BufferAttribute,BufferGeometry,MeshStandardMaterial} from 'three'
      export const exportGeometry=figure=>figure.geometry.clone()
      export const bakeOutfit=()=>new MeshStandardMaterial({name:'Character surface'})`}))
    b.onLoad({filter:/.*/,namespace:'unused'},()=>({resolveDir:'.',contents:
      "export {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'"}))
  }}]})
const {glb,obj,holdEyeMaps,eyeMapNames,holdMouthMaps,mouthMapNames,dentition}=
  await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))

globalThis.ImageBitmap=class {
  width=4;height=4;closed=0
  close(){this.closed++}
}

// Three points of the upper teeth and three of the lower ones.
const teeth=()=>new Float32Array([0,.02,0,.01,.02,0,0,.03,0, 0,0,0,.01,0,0,0,.01,0])
// The mesh the editor builds from a project's own maps.
function nativeFace(t){
  const ids=Object.fromEntries(mouthMapNames.map((name,i)=>[name,String(i).repeat(64)]))
  const images=Object.fromEntries(mouthMapNames.map(name=>[name,new ImageBitmap()]))
  const release=holdMouthMaps(ids,images)
  const head={layout:{teeth:new Uint16Array([0,1,2,3,4,5]),toothUV:new Float32Array([0,0,1,0,0,.5,0,.5,1,.5,0,1])},
    teeth:teeth(),anchor:new Float32Array(3*12105)}
  const face=new T.Group(),parts=dentition(face,{layout:{toothUV:new Float32Array(),teeth:new Uint16Array()}},id=>id)
  t.after(()=>{parts.dispose();release()})
  const look={textureOverrides:true,mouthMaps:{enabled:true,ids}}
  parts.update(head,look)
  assert.equal(face.children[0].userData.nativeMouth,true)
  return {face,look}
}

// The first step of each export. Reaching it means the mouth did not refuse.
function stage(face,look){
  const work=()=>{throw Error('heavy work')}
  return {look,figure:{portrait:face&&{face},surface:{library:{ready:async()=>work()}},withSourcePortrait:work}}
}
const gltf=(s,state={})=>[()=>glb(s,'Fixture',1024,undefined,{state}),
  ()=>glb(s,'Fixture',1024,{state,progress:assert.fail})]
const mapped=slot=>({attachments:{[slot]:{id:'a'}}})

test('native teeth are refused before any work, shown or hidden',async t=>{
  const {face,look}=nativeFace(t)
  const message={message:'Native teeth can’t be exported yet. Save the editable project, or turn off texture overrides to export the standard teeth without the project’s texture maps.'}
  for(const hide of [false,true]){
    face.visible=face.children[0].visible=!hide
    await assert.rejects(obj(stage(face,look),'Fixture'),message)
    const s=stage(face,look)
    for(const run of [...gltf(s),()=>glb(s,'Fixture',1024)])await assert.rejects(run,message)
  }
})

test('GLB refuses the generated teeth while the chosen mouth maps are not loaded',async t=>{
  const face=new T.Group(),mesh=new T.Mesh()
  mesh.name='Teeth'
  mesh.geometry.userData.dental={}
  face.add(mesh)
  const look={textureOverrides:true,mouthMaps:{enabled:true}}
  const state=mapped('mapMouthColor')
  for(const run of gltf(stage(face,look),state))await assert.rejects(run,/mouth maps of this project are not ready/)
  // A generated character mouth never uses the maps, and neither does a look
  // with them switched off.
  const own=stage(face,look)
  own.model={head:{layout:{proceduralMouth:true}}}
  for(const s of [own,stage(face,{...look,textureOverrides:false}),stage(face,{}),stage(null,{})])
    for(const run of gltf(s,state))await assert.rejects(run,/heavy work/)
  // Removed maps leave nothing to wait for, whatever the look still says.
  for(const gone of [{},{attachments:{}},mapped('mapFaceNormal')])
    for(const run of gltf(stage(face,look),gone))await assert.rejects(run,/heavy work/)
})

test('GLB refuses the procedural eyes while the chosen eye maps are not loaded',async t=>{
  const ids=Object.fromEntries(eyeMapNames.map((name,i)=>[name,String(i).repeat(64)]))
  const look={textureOverrides:true,eyeSource:'creator',creatorEyes:{},eyeMaps:{pattern:'Iris001',ids}}
  const state=mapped('mapEyeMask'),face=new T.Group()
  const message=/eye maps of this project are not ready/
  for(const run of gltf(stage(face,look),state))await assert.rejects(run,message)
  // Without the maps, with them switched off or with no eyes of them drawn.
  for(const [s,own] of [[stage(face,look),{}],[stage(face,{...look,textureOverrides:false}),state],
    [stage(face,{...look,eyeSource:'studio'}),state],[stage(face,{...look,eyeMaps:undefined}),state],
    [stage(null,look),state]])
    for(const run of gltf(s,own))await assert.rejects(run,/heavy work/)
  const release=holdEyeMaps(ids,Object.fromEntries(eyeMapNames.map(name=>[name,new ImageBitmap()])))
  t.after(release)
  for(const run of gltf(stage(face,look),state))await assert.rejects(run,/heavy work/)
})
