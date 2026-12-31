import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {applyPartOffsets} from '../../src/head/part-offsets.js'
import {JOINTS,LEFT,RIGHT,LIDS} from '../../src/head/archive.js'
import {characterNotice} from '../../src/character/export-source.js'

// Isolate the editor transaction from the package codecs and persistent store.
const fixtures={
  'app/models.js':`export const calculate=()=>{
      if(globalThis.neutralBody)return globalThis.neutralBody
      throw Error('Body solve was called')
    },faceSettings=()=>({})`,
  'app/storage.js':`export const saveAsset=async(bytes,name,metadata)=>({id:bytes,name,...metadata})`,
  'rig/schema.js':`export const isRigged=s=>!!s.rig,lockMessage='Rig is locked'`,
  'extremities/index.js':`export const digitControls=[]`,
  'conform/topology.js':`export const templatePackage=null,layout=null,slots={}`,
  'conform/body.js':`export const conformBody=async()=>({diagnostics:{},scale:1,restPositionsCm:new Float32Array(3)}),
    bakeBody=async()=>({format:'creator-body',bytes:'body-id',state:{}}),rigFromFile=null`,
  'conform/face.js':`export const conformFace=async()=>{
      if(globalThis.faceFit)return globalThis.faceFit
      throw Error('Unexpected template solve')
    },
    bakeFace=async()=>({head:{preset:'test'},name:'test',bytes:'new-id',format:'humanoit-face-fit'})`,
  // The dialog module loads for its direct body fit. No widgets are built.
  'app/ui.js':`export const attr=null,div=null,span=null,icon=null,button=null,tool=null,toggle=null,select=null,
    info=null,readFile=null,download=null,slug=null,fmt=null`,
  'app/conform.css':'export default null',
  'app/download.js':`export const confirmExport=null`,
  'conform/geometry.js':`export const readGeometry=null`,
  'epic/package-writer.js':`export const writeCharacterFile=null`
}
const hooks=registerHooks({load(url,context,next){
  const source=fixtures[url.split('/src/').at(-1)]
  return source?{format:'module',source,shortCircuit:true}:next(url,context)
}})
const {buildConform,commitConform,units}=await import('../../src/conform/apply.js')
await import('../../src/app/storage.js')
const {convertFixed}=await import('../../src/app/conform-dialog.js')
hooks.deregister()

function editor(){
  const initial={name:'Test',look:{faceFidelity:true},head:{preset:'old',expression:{smile:.35},rawExpression:{blink:.25},
    hfStrength:.43,hfVariant:4,values:{width:10}},angles:{neck:14},pose:'oldPose',
    attachments:{body:{name:'Body'},face:{id:'previous'}},wardrobe:{layers:['old']}}
  const field=Float32Array.from({length:3*(JOINTS+LIDS)},(_,i)=>Math.sin(i*.29))
  const head={neutral(settings){
    const values=applyPartOffsets(field,settings.partOffsets)
    return {eyeLeft:values.slice(3*(JOINTS+LEFT),3*(JOINTS+RIGHT))}
  }}
  return {s:structuredClone(initial),initial,runtime:{root:{head}},saveId:'project',history:[],
    snapshot(){return structuredClone(this.s)},
    replace(s){this.history.push(this.s);this.s=s},
    notify(){},drawer(){}}
}
const parts={head:{customFace:{diagnostics:{regions:1}}}}
test('inspect, then apply face-only as one transaction, preserving pose and body',async()=>{
  const ctx=editor()
  const options={isolate:true,neckInfluence:.35,headScale:1.15}
  const result=await buildConform(ctx,parts,options)
  assert.equal(result.face,true)
  assert.equal(result.body,false)
  assert.deepEqual(ctx.s,ctx.initial)
  await commitConform(ctx,parts,options)
  assert.equal(ctx.history.length,1)
  assert.equal(ctx.s.head.hfStrength,.43)
  assert.equal(ctx.s.head.hfVariant,0)
  assert.equal(ctx.s.head.scale,1.15)
  assert.equal(ctx.s.head.neckInfluence,.35)
  assert.deepEqual(ctx.s.head.expression,ctx.initial.head.expression)
  assert.deepEqual(ctx.s.head.rawExpression,ctx.initial.head.rawExpression)
  assert.equal(ctx.s.attachments.face.id,'new-id')
  assert.deepEqual(ctx.s.attachments.body,ctx.initial.attachments.body)
  for(const id of ['pose','angles','wardrobe'])assert.deepEqual(ctx.s[id],ctx.initial[id])
  assert.deepEqual(ctx.history.pop(),ctx.initial)
})
test('stale, cancelled and locked candidates do not replace the current project',async()=>{
  const ctx=editor()
  await assert.rejects(commitConform(ctx,parts,{},undefined,()=>{ctx.saveId='other'}),/active project changed/)
  await assert.rejects(commitConform(ctx,parts,{},undefined,()=>{throw new DOMException('Cancelled','AbortError')}),{name:'AbortError'})
  assert.equal(ctx.history.length,0)
  assert.deepEqual(ctx.s,ctx.initial)
  ctx.s.rig={}
  await assert.rejects(commitConform(ctx,parts,{}),/locked/)
  assert.equal(ctx.history.length,0)
})
test('loose eye update keeps the original face asset and signed controls',async()=>{
  const ctx=editor(),eye=ctx.runtime.root.head.neutral(ctx.s.head).eyeLeft
  eye[2]+=.025
  await commitConform(ctx,{eyeLeft:{positions:eye}},{translation:false})
  const {partOffsets,...head}=ctx.s.head
  assert.ok(partOffsets.eyeLeft)
  assert.deepEqual(head,ctx.initial.head)
  assert.deepEqual(ctx.s.attachments,ctx.initial.attachments)
})
function packaged(t,origin='mhpkg'){
  const ctx=editor()
  Object.assign(ctx.s,{engine:'epic',digits:{}})
  ctx.s.look.faceFidelity=false
  for(const slot of ['body','face'])ctx.s.attachments[slot]={id:'old-'+slot,...(origin&&{origin})}
  t.after(()=>{delete globalThis.neutralBody;delete globalThis.faceFit})
  globalThis.neutralBody={restPositions:new Float32Array(3),restJoints:new Float32Array(3),restRotations:new Float32Array(4)}
  globalThis.faceFit={diagnostics:{},transforms:{},snapshot:{}}
  return ctx
}
const positions=Float32Array.of(0,0,0)

test('a face fit which keeps the head of a package keeps its origin',async t=>{
  for(const parts of [{teeth:{positions}},{eyeLeft:{positions},eyeRight:{positions}}]){
    const {state}=await buildConform(packaged(t),parts)
    assert.equal(state.attachments.face.id,'new-id')
    assert.equal(state.attachments.face.origin,'mhpkg')
  }
})
test('a face fit which replaces the head drops the origin of a package',async t=>{
  for(const [parts,options] of [[{head:{positions}}],[{head:{customFace:{diagnostics:{}}}}],
    [{combined:{positions}},{fitCombinedHead:true}]]){
    const {state}=await buildConform(packaged(t),parts,options)
    assert.equal(state.attachments.face.id,'new-id')
    assert.ok(!('origin' in state.attachments.face))
  }
})
test('a body fit keeps the origin of a package only with its mesh or joints',async t=>{
  for(const [options,origin] of [[{replaceMesh:false},'mhpkg'],[{joints:'keep'},'mhpkg'],
    [{replaceMesh:true,joints:'fit'},undefined],[{},undefined]]){
    const {state}=await buildConform(packaged(t),{body:{positions}},options)
    assert.equal(state.attachments.body.id,'body-id')
    assert.equal(state.attachments.body.origin,origin,JSON.stringify(options))
    if(!origin)assert.ok(!('origin' in state.attachments.body))
  }
})
test('a kept mesh carries the origin of a package face into the body',async t=>{
  for(const [parts,options,body] of [
    [{body:{positions}},{replaceMesh:false},'mhpkg'],
    // The kept surface was read before this fit, so it holds the old head.
    [{body:{positions},head:{positions}},{replaceMesh:false},'mhpkg'],
    [{body:{positions}},{joints:'keep'},undefined]]){
    const ctx=packaged(t,null)
    ctx.s.attachments.face.origin='mhpkg'
    const {state}=await buildConform(ctx,parts,options)
    assert.equal(state.attachments.body.origin,body,JSON.stringify(options))
    if(parts.head)assert.ok(!('origin' in state.attachments.face))
  }
})
test('the parametric body fit keeps the origin of the mesh it keeps',async t=>{
  for(const [slot,origin] of [['face','mhpkg'],['body','mhpkg'],[null,undefined]]){
    const ctx=packaged(t,null)
    ctx.dom={busy:{}}
    if(slot)ctx.s.attachments[slot].origin='mhpkg'
    await convertFixed(ctx)
    assert.equal(ctx.s.attachments.body.id,'body-id')
    assert.equal(ctx.s.attachments.body.origin,origin,String(slot))
  }
})
test('a fit copies no unknown origin',async t=>{
  const {state}=await buildConform(packaged(t,'other'),{body:{positions},teeth:{positions}},{replaceMesh:false})
  for(const slot of ['body','face'])assert.ok(!('origin' in state.attachments[slot]),slot)
})
test('a fitted package keeps its export notice and an ordinary character gains none',async t=>{
  for(const [origin,notice] of [['mhpkg','metaHumanPackage'],[null,null]]){
    const ctx=packaged(t,origin)
    const {state}=await buildConform(ctx,{body:{positions},teeth:{positions}},{replaceMesh:false})
    for(const slot of ['body','face'])assert.equal('origin' in state.attachments[slot],!!origin,slot)
    assert.equal(characterNotice({fittedControls:true},state,'glb',()=>undefined),notice)
  }
})
test('head OBJ units can be inferred or explicit and converted GLB coordinates stay in centimetres',()=>{
  for(const [height,mode,factor] of [[.29,'m',100],[29,'cm',1],[290,'mm',.1]]){
    const obj={format:'OBJ',positions:Float32Array.of(0,0,0,0,height,0)}
    assert.equal(units(obj,'head'),factor)
    assert.equal(units(obj,'head',mode),factor)
    assert.equal(units({...obj,format:'GLB'},'head',mode),1)
  }
})
