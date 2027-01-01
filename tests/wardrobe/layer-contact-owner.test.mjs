import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,PlaneGeometry} from 'three'
import {packDrape} from '../../src/clothing/drape.js'
import {createTailored,solveSettledContact} from '../../src/clothing/tailored.js'
import {createGarmentSurface,createLayerRegistry} from '../../src/clothing/garment-layers.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {addGarmentPreset,wearGarmentPreset} from '../../src/clothing/atelier.js'

test('stacking keeps the inner top visible and leaves ordinary preset replacement intact',()=>{
  const state={look:{}}
  const top=addGarmentPreset(state,'sandTop')
  const sweater=addGarmentPreset(state,'sweater',{stack:true})
  assert.deepEqual(state.wardrobe.items.filter(i=>i.visible),[sweater,top])
  const next=addGarmentPreset(state,'sandTop')
  assert.deepEqual(state.wardrobe.items.filter(i=>i.visible),[next])
})

test('stacking a hidden preset keeps the visible layer, its edits and its position',()=>{
  const state={look:{}}
  const top=wearGarmentPreset(state,'sandTop')
  top.name='My top'
  const sweater=wearGarmentPreset(state,'sweater')
  assert.equal(top.visible,false)
  assert.equal(wearGarmentPreset(state,'sandTop',{stack:true}),top)
  assert.equal(top.name,'My top')
  assert.deepEqual(state.wardrobe.items.filter(i=>i.visible),[sweater,top])
  assert.equal(wearGarmentPreset(state,'sandTop',{stack:true}),top)
  assert.deepEqual(state.wardrobe.items,[sweater,top])
  top.visible=false
  wearGarmentPreset(state,'sandTop')
  assert.equal(sweater.visible,false)
})

// Exercise the actual owner, body projection and contact solver on a
// synthetic prepared cut. No optional packages or VM flags are required.
test('tailored owner skips unchanged contact and invalidates pose, pins and lower layers',t=>{
  const g=new PlaneGeometry(.1,.1,10,10),p=g.attributes.position.array
  const skin=new PlaneGeometry(.2,.2).translate(0,0,-.02)
  const frame={positions:skin.attributes.position.array.slice(),restPositions:skin.attributes.position.array,
    rotations:new Float32Array([0,0,0,1]),skin:{offsets:[0,1,2,3,4],jointIds:[0,0,0,0],weights:[1,1,1,1]}}
  const item=createGarment('jacket',{id:'outer'})
  const cut={positions:p.slice(),indices:g.index.array,uv:g.attributes.uv.array,
    regions:new Uint8Array(p.length/3),groups:[{name:'whole',start:0,count:g.index.count}]}
  const piece=createTailored({dynamicPreview:true,triangles:skin.index.array},item,{
    prepared:()=>({ref:{...frame,positions:frame.positions.slice()},cut,base:p.slice()})
  })
  const registry=createLayerRegistry(),inner=new Mesh(new PlaneGeometry(.04,.04).translate(0,0,.006))
  const provider=()=>createGarmentSurface(inner,{ownerId:'inner'})
  let solves=0,sweeps=0
  const tree=layerTree(provider()),sweep=tree.sweep,query=registry.query
  tree.sweep=(...args)=>{sweeps++;return sweep(...args)}
  registry.query=(...args)=>{solves++;return query(...args)}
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
    t.diagnostic(`firstUpdateSweeps=${firstSweeps}; unchangedUpdates=20; additionalQueries=${solves-1}; additionalSweeps=${sweeps-firstSweeps}`)
    assert.equal(solves,1);assert.equal(sweeps,firstSweeps)
    assert.deepEqual(piece.positions,result)
    assert.equal(piece.group.children[0].geometry.attributes.position.version,version)
    inner.geometry.translate(0,0,.004);update()
    assert.equal(solves,2);assert.ok(piece.positions[182]>result[182])
    const x=frame.positions[0]
    frame.positions[0]+=.001;update()
    assert.equal(solves,3)
    frame.positions[0]=x;update(false)
    assert.deepEqual(piece.positions,p)
    update();assert.equal(solves,4)
    piece.pin(60,true);update();assert.equal(solves,5)
    piece.pin(60,false);update();assert.equal(solves,6)
    assert.ok(piece.positions[182]>p[182])
    // A provider may publish a new version of the same cut. This forces
    // the solver to run again instead of testing just the no-op cache.
    const fitted=piece.positions.slice()
    for(let i=0;i<8;i++){
      inner.geometry.attributes.position.needsUpdate=true
      update()
      assert.deepEqual(piece.positions,fitted)
    }
    assert.equal(solves,14)

    // A worker can receive the same automatic drape as the live editor.
    // The base result stays reusable. Only the displayed surface moves.
    const input=piece.bakeInput(),auto=packDrape(input,Array.from(p))
    item.authoredDrape=undefined
    item.drape=auto
    update()
    assert.equal(piece.contactRest,cut.positions)
    assert.ok(piece.positions[182]>p[182]+.009)
    assert.deepEqual(piece.bakeInput().base,p)
    const automatic=piece.positions.slice()
    update()
    assert.ok(piece.positions.every((v,i)=>v===automatic[i]))
    update(false)
    assert.ok(piece.positions.every((v,i)=>v===p[i]))
    // Restore an explicitly authored bake. It stays exactly as saved.
    delete item.authoredDrape
    update()
    assert.equal(piece.contactRest,undefined)
    assert.ok(piece.positions.every((v,i)=>v===p[i]))
    item.drape=null
    update()
    assert.ok(piece.positions.every((v,i)=>v===automatic[i]))
  }finally{piece.dispose();g.dispose();skin.dispose();inner.geometry.dispose();inner.material.dispose()}
})

test('a draped panel bridges a change of nearest skin between two limbs',t=>{
  const inner=new Mesh(new PlaneGeometry(.15,.15).translate(0,0,.006))
  // Across a tight fold, trim on the other limb should not pull this sleeve.
  const trim=new Mesh(new PlaneGeometry(.12,.12).translate(0,0,.0185))
  const outer=new Mesh(new PlaneGeometry(.08,.08,12,12))
  t.after(()=>{for(const mesh of [inner,trim,outer]){mesh.geometry.dispose();mesh.material.dispose()}})
  const registry=createLayerRegistry()
  registry.register([createGarmentSurface(inner),createGarmentSurface(trim)])
  const panel=createGarmentSurface(outer,{receives:true})
  panel.restPositions=panel.positions.slice()
  // Either side of the central edge sees a different supporting surface.
  // The fold itself remains a continuous, forward-facing piece of cloth.
  const skin={dy:0,dz:.001,ny:0,nz:0,sweep:()=>1,closest(x){
    this.nx=Math.sign(x)||1
    this.dx=.015*this.nx
    return true
  }}
  for(let frame=0;frame<2;frame++){
    panel.positions.set(panel.restPositions)
    solveSettledContact(panel,registry,()=>skin)
    for(let i=2;i<panel.positions.length;i+=3){
      assert.ok(panel.positions[i]>.007,'no exposed lining along the join')
      assert.ok(panel.positions[i]<.012,'no spike at the change of direction')
    }
    assert.ok(panel.restPositions.every((v,i)=>i%3!==2||v===0))
  }
})
