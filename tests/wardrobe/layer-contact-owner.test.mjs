import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import * as vm from 'node:vm'
import * as three from 'three'
import * as layers from '../../src/clothing/garment-layers.js'
import * as contact from '../../src/clothing/garment-contact.js'
import * as meshMath from '../../src/math/mesh.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'

// Exercise the real update owner and contact solver with a prepared synthetic
// cut. Stub character fitting/materials only; no optional character assets.
test('tailored owner skips unchanged contact and invalidates pose and lower layers',{
  skip:!vm.SourceTextModule&&'run with node --experimental-vm-modules --test'
},async t=>{
  let solves=0
  const unused=()=>{throw Error('unexpected character fitting in synthetic fixture')}
  const cutStub={jacketBody:unused,jacketSleeves:unused,jacketCollar:unused,jacketBows:unused,
    sweaterBody:unused,bindSweaterCollar:unused,sweaterSleeves:unused}
  const modules={
    'three':three,'./garment-layers.js':layers,'../math/mesh.js':meshMath,
    './garment-contact.js':{...contact,solveLayerContact(...args){solves++;return contact.solveLayerContact(...args)}},
    './preview-geometry.js':{previewSurfaceMesh(){}},
    './project-geometry.js':{poseProjectGeometry:unused},'./night.js':{nightDesigns:{}},
    './definitions.js':{templates:{jacket:{}},usesPulloverGrid:()=>false,garmentSlot:()=> 'top'},
    './pullover-contact.js':{contactPanels:unused,supportsPullover:()=>false},
    './rest-fit.js':{restFit:()=>({choose:()=>null})},
    './drape.js':{cutKey:()=> 'cut',drapeKey:()=> 'drape',fitKey:()=> 'fit',fullFitKey:()=> 'fit',readDrape:unused},
    './tailored-bind.js':{bind:()=> (frame,out)=>out.set(frame.positions)},
    './leg-bind.js':{bindGarment:unused},'../posing/index.js':{createPoser:unused},
    './cloth-contact.js':{bodyColliders:()=>[{tree:{}}]},
    './stretch-fit.js':{stretchCuts:{},cutPanels:unused,project(){}},
    './shader.js':{createGarmentMaterial:()=>new three.MeshBasicMaterial(),updateGarmentMaterial(){}}
  }
  for(const file of ['sweater-body','sweater-sleeves','jacket-body','jacket-sleeves','jacket-collar','jacket-bows'])modules[`./${file}.js`]=cutStub
  const source=await readFile(new URL('../../src/clothing/tailored.js',import.meta.url),'utf8')
  const owner=new vm.SourceTextModule(source)
  await owner.link(specifier=>{
    const exports=modules[specifier]
    assert.ok(exports,`unhandled import ${specifier}`)
    return new vm.SyntheticModule(Object.keys(exports),function(){
      for(const [name,value] of Object.entries(exports))this.setExport(name,value)
    })
  })
  await owner.evaluate()
  const g=new three.PlaneGeometry(.1,.1,10,10),p=g.attributes.position.array
  const frame={positions:p.slice(),restPositions:p.slice(),rotations:new Float32Array([0,0,0,1])}
  const item={id:'outer',type:'jacket',name:'Synthetic',regions:{whole:{fit:{},material:{}}}}
  const cut={positions:p.slice(),indices:g.index.array,uv:g.attributes.uv.array,
    regions:new Uint8Array(p.length/3),groups:[{name:'whole',start:0,count:g.index.count}]}
  const piece=owner.namespace.createTailored({dynamicPreview:true},item,{
    prepared:()=>({ref:{...frame,positions:p.slice()},cut,base:p.slice()})
  })
  const registry=layers.createLayerRegistry(),inner=new three.Mesh(new three.PlaneGeometry(.04,.04).translate(0,0,.006))
  const provider=()=>layers.createGarmentSurface(inner,{ownerId:'inner'})
  let sweeps=0
  const tree=layerTree(provider()),sweep=tree.sweep
  tree.sweep=(...args)=>{sweeps++;return sweep(...args)}
  function update(visible=true){
    registry.beginFrame()
    if(visible)registry.register([provider()])
    piece.update(frame,item,0,'',[],undefined,undefined,registry)
  }
  try{
    update()
    assert.equal(solves,1);assert.ok(sweeps>0)
    const firstSweeps=sweeps,result=piece.positions.slice(),version=piece.group.children[0].geometry.attributes.position.version
    for(let i=0;i<20;i++)update()
    t.diagnostic(`firstUpdateSweeps=${firstSweeps}; unchangedUpdates=20; additionalSolves=${solves-1}; additionalSweeps=${sweeps-firstSweeps}`)
    assert.equal(solves,1);assert.equal(sweeps,firstSweeps)
    assert.deepEqual(piece.positions,result)
    assert.equal(piece.group.children[0].geometry.attributes.position.version,version)
    inner.geometry.translate(0,0,.004);update()
    assert.equal(solves,2);assert.ok(piece.positions[182]>result[182])
    frame.positions[0]+=.001;update()
    assert.equal(solves,3)
    update(false)
    assert.deepEqual(piece.positions,frame.positions)
    update();assert.equal(solves,4)
    piece.pin(60,true);update();assert.equal(solves,5)
    piece.pin(60,false);update();assert.equal(solves,6)
    assert.ok(piece.positions[182]>frame.positions[182])
  }finally{piece.dispose();g.dispose();inner.geometry.dispose()}
})
