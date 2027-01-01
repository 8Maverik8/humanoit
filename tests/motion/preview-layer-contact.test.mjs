import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,MeshBasicMaterial,PlaneGeometry} from 'three'
import {createTailored} from '../../src/clothing/tailored.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {encode} from '../../src/clothing/nedo.js'
import {packDrape} from '../../src/clothing/drape.js'
import {encodePreview} from '../../src/motion/preview-encode.js'
import {joinSections} from '../../src/motion/preview-decode.js'
import {previewCloth} from '../../src/motion/preview-cloth.js'
import {previewSweater} from '../../src/motion/preview-sweater.js'
import {previewContactPlan,previewContactPass} from '../../src/motion/preview-layer-contact.js'

function panel(id,width,z,receiver=false){
  const g=new PlaneGeometry(width,width,4,4).translate(0,0,z)
  const mesh=new Mesh(g,[new MeshBasicMaterial({name:'bodice'})])
  g.addGroup(0,g.index.count,0)
  return {mesh,id,contactRest:receiver?g.attributes.position.array.slice():undefined}
}
function setHeight(p,z){
  for(let i=2;i<p.length;i+=3)p[i]=z
}
function expectHeight(p,z){
  for(let i=2;i<p.length;i+=3)assert.ok(Math.abs(p[i]-z)<1e-6,'expected '+z+' m, got '+p[i])
}

test('the final standing pass corrects replacement trajectories in dressing order once',async t=>{
  const skin=new PlaneGeometry(.2,.2).translate(0,0,-.01)
  const body={anchor:skin.attributes.position.array,triangles:skin.index.array}
  const empty=new Float32Array()
  const frame={positions:body.anchor,head:{anchor:empty,teeth:empty,eyeLeft:empty,eyeRight:empty,lashes:empty,raw:empty},
    joints:empty,rotations:empty,dynamics:{loads:[]}}
  const top=panel('top',.1,.006),mid=panel('mid',.08,.014,true),outer=panel('outer',.06,.018,true)
  const panels=[top,mid,outer],capture=encodePreview()
  t.after(()=>{
    skin.dispose()
    for(const {mesh} of panels){mesh.geometry.dispose();mesh.material[0].dispose()}
  })
  const first=capture(frame,panels)
  setHeight(top.mesh.geometry.attributes.position.array,.008)
  const second=capture(frame,panels)
  const {samples,layouts}=joinSections([{start:0,samples:[first,second]}],0)
  const lower=samples.map(s=>s.positions[6].slice())
  const items=['outer','mid'].map(id=>({id,type:'sweater',regions:{bodice:{physical:{}}}}))
  items.push({id:'top',type:'sandTop'})
  // The cloth service replaces both already-clear surfaces with independent
  // drapes below the top. A section-only fix cannot survive this replacement.
  const xyz=new Float32Array(samples.length*samples[0].positions[7].length)
  samples.forEach((s,k)=>{
    const base=s.positions[7].slice()
    setHeight(base,0)
    xyz.set(base,k*base.length)
  })
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'/api/clothing/bake')
    return Response.json({result:encode(xyz),stats:{backend:'cpu'}})
  })
  for(const item of items.slice(0,2))await previewSweater({items,body,rebuild:true},item,samples,layouts)
  for(const s of samples)for(const slot of [7,8])expectHeight(s.positions[slot],0)
  await previewCloth({body,items},samples,layouts,undefined,Promise.resolve(),previewContactPass({body,items},layouts,30))
  samples.forEach((s,k)=>{
    assert.deepEqual(s.positions[6],lower[k])
    expectHeight(s.positions[7],.009+.002*k)
    expectHeight(s.positions[8],.012+.002*k)
  })
  assert.ok(layouts.every(l=>l.meshes.every(m=>!Object.hasOwn(m,'contactRest'))))
  const saved=structuredClone(samples)
  await previewCloth({body,items},samples,layouts,undefined,Promise.resolve(),previewContactPass({body,items},layouts,30))
  assert.deepEqual(samples,saved)
  expectHeight(mid.contactRest,.014)
  expectHeight(outer.contactRest,.018)
})

test('a sewn layer sees the inner drape before settling and supplies the next layer',t=>{
  const skin=new PlaneGeometry(.2,.2).translate(0,0,-.01)
  const body={anchor:skin.attributes.position.array,triangles:skin.index.array}
  const pieces=[panel('top',.1,.006),panel('ring',.09,.013),panel('mid',.08,.014,true),
    panel('coat',.075,.02),panel('outer',.06,.024,true)]
  t.after(()=>{
    skin.dispose()
    for(const {mesh} of pieces){mesh.geometry.dispose();mesh.material[0].dispose()}
  })
  const meshes=pieces.map(({id,mesh,contactRest})=>({id,contactRest,
    index:mesh.geometry.index.array,count:mesh.geometry.attributes.position.count}))
  const positions=[body.anchor,null,null,null,null,null,...pieces.map(({mesh})=>mesh.geometry.attributes.position.array.slice())]
  const items=[{id:'ring',type:'accessory'}]
  for(const slot of [8,10])setHeight(positions[slot],0)
  const settle=previewContactPass({body,items},[{meshes}],30)({id:0,positions},0)
  settle(3)
  expectHeight(positions[7],.013)
  expectHeight(positions[8],.009)
  expectHeight(positions[10],0)
  // The coat now uses the cleared sweater. Only publish it after the solve.
  setHeight(positions[9],.011)
  settle()
  expectHeight(positions[9],.011)
  expectHeight(positions[10],.014)
  const saved=positions[10].slice()
  settle()
  assert.deepEqual(positions[10],saved)
})

test('a saved manual drape stays authored while an automatic drape supplies a rest cut',t=>{
  const skin=new PlaneGeometry(.2,.2).translate(0,0,-.01),g=new PlaneGeometry(.08,.08,4,4)
  const p=g.attributes.position.array
  const frame={positions:skin.attributes.position.array.slice(),restPositions:skin.attributes.position.array,
    rotations:Float32Array.of(0,0,0,1)}
  const item=createGarment('jacket',{id:'outer'})
  const cut={positions:p.slice(),indices:g.index.array,uv:g.attributes.uv.array,
    regions:new Uint8Array(p.length/3),groups:[{name:'whole',start:0,count:g.index.count}]}
  const piece=createTailored({dynamicPreview:true,triangles:skin.index.array},item,{
    prepared:()=>({ref:{...frame,positions:frame.positions.slice()},cut,base:p.slice()})
  })
  t.after(()=>{piece.dispose();g.dispose();skin.dispose()})
  piece.update(frame,item,0)
  const job=piece.bakeInput(),result=p.slice()
  setHeight(result,.004)
  item.drape=packDrape(job,Array.from(result))
  const saved=structuredClone(item.drape)
  piece.update(frame,item,0)
  assert.equal(piece.contactRest,undefined)
  expectHeight(piece.positions,.004)
  item.authoredDrape=undefined
  piece.update(frame,item,0)
  assert.deepEqual(piece.contactRest,p)
  assert.deepEqual(item.drape,saved)
})

test('only post-solve dependencies defer contact or invalidate cached pattern attachments',()=>{
  const sweater={id:'s',type:'sweater'},top={id:'t',type:'sandTop'},pants={id:'p',type:'sandShorts'}
  const pattern={id:'d',type:'dress',pattern:{}}
  const plan=items=>previewContactPlan(items)
  assert.equal(plan([sweater]).deferred.size,0)
  assert.equal(plan([sweater,{...top,visible:false}]).deferred.size,0)
  assert.equal(plan([top,pants]).deferred.size,0)
  assert.deepEqual([...plan([sweater,top,pants]).deferred],['s'])
  assert.deepEqual([...plan([top,sweater,pants]).deferred],['s','t'])
  assert.equal(plan([pattern,sweater,top]).dependsOnPattern,false)
  assert.equal(plan([sweater,pattern]).dependsOnPattern,true)
  // A lone layer does not need skin positions or a contact tree.
  assert.equal(previewContactPass({body:null,items:[]},[{meshes:[{id:'s'}]}],30),undefined)
})
