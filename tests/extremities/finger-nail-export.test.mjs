import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {build} from 'esbuild'
import {nailFilm,portableNailFilm} from '../../src/extremities/finger-nail-film.js'

// Two triangles share one vertex on the border between enamel and skin.
function fixture(thickness=.45,filmOf=nailFilm){
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('nailFold',new T.Uint8BufferAttribute([0,0,0,0,70,50,220,180,255,255],2,true))
  geometry.setIndex([0,1,2,2,3,4])
  geometry.addGroup(0,3,0)
  geometry.addGroup(3,3,1)
  geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(15).fill(.5),3))
  geometry.setAttribute('nailGap',new T.Float32BufferAttribute([
    0,.5,1,.9,
    4,0,.5,1.2,
    4,0,1,1.2,
    -4,1,1,1.2,
    4,0,1,1.2,
  ],4))
  const enamel=new T.MeshPhysicalMaterial({vertexColors:true,clearcoat:.8,roughness:.12,normalMap:new T.Texture()})
  const film=filmOf({jointNames:[]},{side:'left'},thickness)
  const bed=new T.Color(.2,.4,.6),edge=new T.Color(.6,.4,.2)
  const paint=(tint,sheer)=>film.set(enamel,bed,edge,bed,bed,tint,sheer)
  paint(0,.5)
  return {geometry,enamel,paint}
}

test('GLB enamel preserves the supported bed and cuticle while tinting and transmitting at the edge',()=>{
  const {geometry,enamel}=fixture()
  const clone=geometry.clone()
  const portable=portableNailFilm(clone,enamel)
  const rgba=clone.attributes.color
  assert.equal(rgba.itemSize,4)
  assert.ok(!clone.hasAttribute('nailGap'))
  assert.ok(!clone.hasAttribute('nailFold'))
  assert.deepEqual(clone.groups,geometry.groups)
  assert.deepEqual(clone.index.array,geometry.index.array)
  for(const i of [0,2,3,4])assert.deepEqual(Array.from(rgba.array.slice(4*i,4*i+4)),[.5,.5,.5,1])
  assert.ok(Math.abs(rgba.getX(1)-.69)<1e-6)
  assert.equal(rgba.getY(1),.5)
  assert.ok(Math.abs(rgba.getZ(1)-.31)<1e-6)
  assert.ok(Math.abs(rgba.getW(1)-.76)<1e-6)
  assert.notEqual(portable,enamel)
  assert.equal(portable.normalMap,enamel.normalMap)
  assert.equal(portable.clearcoat,enamel.clearcoat)
  assert.equal(portable.roughness,enamel.roughness)
  assert.equal(portable.transparent,true)
  assert.equal(geometry.attributes.color.itemSize,3)
  assert.ok(geometry.attributes.color.array.every(v=>v===.5))
  assert.ok(geometry.hasAttribute('nailGap'))
  assert.ok(geometry.hasAttribute('nailFold'))
})

test('export uses current polish, thickness and edge extent without changing the live blend mode',()=>{
  const {geometry,enamel,paint}=fixture(.65)
  paint(1,1)
  const opaque=geometry.clone()
  assert.equal(portableNailFilm(opaque,enamel).transparent,false)
  assert.equal(opaque.attributes.color.getW(1),1)
  paint(.25,.8)
  const sheer=geometry.clone()
  assert.equal(portableNailFilm(sheer,enamel).transparent,true)
  assert.ok(Math.abs(sheer.attributes.color.getW(1)-(1-.48*.75*.8*Math.exp(-.22)))<1e-6)
  const short=geometry.clone()
  short.attributes.nailGap.setW(1,1)
  assert.equal(portableNailFilm(short,enamel).transparent,false)
  assert.equal(enamel.transparent,true)
})

// The exporter and the game reduction, with a plain material for the skin.
const out=await build({stdin:{resolveDir:'.',contents:`export {glb} from './src/studio/rig-export.js'
    export {nailFilm} from './src/extremities/finger-nail-film.js'
    export {reduceGameRig,gameRigProfiles} from './src/rig/game.js'
    export {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'`},
  bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/^three$/},()=>({path:import.meta.resolve('three'),external:true}))
    b.onResolve({filter:/epic\/tables\.js$/},()=>({path:'tables',namespace:'fixture'}))
    b.onResolve({filter:/^\.\/bake\.js$/},()=>({path:'bake',namespace:'fixture'}))
    b.onLoad({filter:/tables/,namespace:'fixture'},()=>({contents:'export default {}'}))
    b.onLoad({filter:/bake/,namespace:'fixture'},()=>({resolveDir:'.',contents:`
      import {MeshStandardMaterial} from 'three'
      export const exportGeometry=figure=>figure.geometry.clone()
      export const bakeOutfit=()=>new MeshStandardMaterial({name:'Character surface'})`}))
  }}]})
const exporter=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
globalThis.FileReader??=class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
}

test('a game GLB keeps every nail with its color, material and joint',async t=>{
  const digits=['thumb','index','middle','ring','pinky'],toes=['bigtoe','indextoe','middletoe','ringtoe','littletoe']
  const names=['pelvis',...Object.keys(exporter.gameRigProfiles.mixamo.names).filter(n=>n!=='pelvis')]
  const sides=['l','r'],fingerJoints=sides.flatMap(s=>digits.map(d=>d+'_03_'+s))
  const toeJoints=sides.flatMap(s=>toes.map(d=>d+'_02_'+s))
  const jointNames=[...names,...toeJoints]
  const parents=jointNames.map((name,i)=>i?toeJoints.includes(name)?names.indexOf('ball_'+name.at(-1)):0:-1)
  const geometry=new T.BufferGeometry()
  geometry.setIndex([0,1,2])
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.01,0,0,0,.01,0],3))
  geometry.setAttribute('normal',new T.Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3))
  const body={baseIndex:[0,1,2],jointNames,parents,skinIndices:new Uint16Array(4*3),
    skinWeights:Float32Array.from({length:12},(_,i)=>i%4?0:1)}
  const group=new T.Group()
  // The exporter knows the film of its own bundle only.
  const {geometry:plate,enamel}=fixture(.45,exporter.nailFilm)
  plate.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.001,0,0,0,.001,0,.001,.001,0,0,.002,0],3))
  plate.computeVertexNormals()
  enamel.normalMap=null
  const cuticle=new T.MeshStandardMaterial({name:'Cuticle',vertexColors:true})
  enamel.name='Nail enamel'
  const toeMaterial=new T.MeshStandardMaterial({name:'Toenail',vertexColors:true})
  function nail(name,joint,key,material){
    const mesh=new T.Mesh(plate.clone(),material)
    mesh.name=name
    mesh.userData[key]=joint
    group.add(mesh)
  }
  for(const joint of fingerJoints)nail('Nail '+joint,joint,'fingerJoint',[enamel,cuticle])
  for(const joint of toeJoints)nail('Nail '+joint,joint,'toeJoint',[toeMaterial,cuticle])
  const figure={body,group,geometry,mesh:new T.Mesh(),surface:{library:{ready:async()=>{}}}}
  const model={joints:new Array(3*jointNames.length).fill(0),
    rotations:jointNames.flatMap(()=>[0,0,0,1])}
  const parse=exporter.GLTFExporter.prototype.parseAsync
  t.after(()=>{exporter.GLTFExporter.prototype.parseAsync=parse})
  exporter.GLTFExporter.prototype.parseAsync=function(scene,options){
    const {skeleton}=scene.getObjectByName('Fitted body')
    scene.userData.ultrahuman={}
    exporter.reduceGameRig(scene,{root:scene.getObjectByName('Skeleton'),bones:skeleton.bones,skeleton})
    return parse.call(this,scene,options)
  }
  const bytes=await exporter.glb({figure,model,look:{}},'Fixture',64)
  const json=JSON.parse(Buffer.from(bytes.buffer,bytes.byteOffset+20,
    new DataView(bytes.buffer,bytes.byteOffset).getUint32(12,true)).toString())
  const nails=json.nodes.filter(node=>node.name?.startsWith('Nail '))
  assert.equal(nails.length,20)
  const holder=node=>json.nodes.find(other=>other.children?.includes(json.nodes.indexOf(node))).name
  for(const node of nails){
    const [,digit,part,side]=node.name.replaceAll(' ','_').split('_')
    const hand=side==='l'?'Left':'Right'
    const finger=part==='03'
    assert.equal(holder(node),finger?'mixamorig'+hand+'Hand'+digit[0].toUpperCase()+digit.slice(1)+'3':
      'mixamorig'+hand+'ToeBase',node.name)
    const {primitives}=json.meshes[node.mesh]
    assert.deepEqual(primitives.map(p=>json.materials[p.material].name),
      [finger?'Nail enamel':'Toenail','Cuticle'])
    for(const primitive of primitives){
      const color=json.accessors[primitive.attributes.COLOR_0]
      assert.equal(color.type,finger?'VEC4':'VEC3')
    }
  }
})

test('clay omits the studio field and keeps its own material and colors',()=>{
  const {geometry}=fixture()
  const clay=new T.MeshStandardMaterial(),rgb=geometry.attributes.color
  assert.equal(portableNailFilm(geometry,clay),undefined)
  assert.equal(geometry.attributes.color,rgb)
  assert.ok(!geometry.hasAttribute('nailGap'))
  assert.ok(!geometry.hasAttribute('nailFold'))
})
