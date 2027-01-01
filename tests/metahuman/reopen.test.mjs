// An imported character is saved as a .humanoit file and opened from it again.
// The reader, the project builder, storage and the project file are real. The
// body runtime is a stand-in, and so are the functions which solve a version 5
// body against it. This proves the project file, not the editor.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {gzipSync} from 'node:zlib'
import {unzipSync,zipSync} from 'fflate'
import {readMetaHumanProject,buildMetaHumanProject} from '../../src/metahuman/project.js'
import {readBodyState,readFaceState,vertices,bones} from '../../src/state/binary.js'
import {characterNotice,usesCharacterPackage} from '../../src/character/export-source.js'
import {scleraTint} from '../../src/portrait/sclera.js'
import {struct,float,bool,character,body5,body15,face,png} from './fixture.mjs'

const tables={'posing/solver-data.js':{drivers:[],twists:[],count:0,packed:gzipSync(Buffer.alloc(0)).toString('base64')}}
registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(tables)}
  return next(url,ctx)
}})
const {project}=await import('../../src/app/models.js')
const {saveAsset,saveGroomAssets,getAsset,bundle,readProject,normalizeProject,assemblyProjectFiles,
  assemblyIncludesProject}=await import('../../src/app/storage.js')
const {schemasFor,prepareMigration}=await import('../../src/character/project-migration.js')
const {addMetaHumanHair}=await import('../../src/app/metahuman-hair.js')
const {resetPoint}=await import('../../src/app/reset.js')
const {encodeGroom}=await import('../../src/hair-studio/groom/format.js')
const {headLandmarks}=await import('../../src/epic/head-landmarks.js')
const {HEAD}=await import('../../src/head/archive.js')

// The asset store of the browser.
const assets=new Map()
let beforeCommit
globalThis.indexedDB={open(){
  const request={result:{transaction(){
    const pending=new Map()
    let aborted=false
    const tx={abort(){aborted=true},objectStore:()=>({
      put:(value,key)=>{pending.set(key,value.slice());return {}},
      get:key=>({result:assets.get(key)?.slice()})
    })}
    queueMicrotask(()=>{
      beforeCommit?.(tx,pending)
      if(aborted)return tx.onabort?.()
      for(const [key,value] of pending)assets.set(key,value)
      tx.oncomplete()
    })
    return tx
  }}}
  queueMicrotask(()=>request.onsuccess())
  return request
}}

test('skipping hair or running out of space rolls back both writes and keeps shared assets',async t=>{
  const entries=[[Uint8Array.of(1),'Hair'],[Uint8Array.of(2),'skin.hgsk']]
  assets.clear()
  await saveAsset(entries[0][0],'Existing hair')
  const previous=new Map(assets)
  t.after(()=>{beforeCommit=undefined})
  for(const cancel of [true,false]){
    const skip=new AbortController()
    let writes
    beforeCommit=(transaction,pending)=>{
      writes=pending.size
      if(cancel)skip.abort()
      else transaction.abort()
    }
    await assert.rejects(saveGroomAssets(entries,skip.signal))
    assert.equal(writes,2)
    assert.deepEqual(assets,previous)
  }
})

const body={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:()=>new Float32Array(429).fill(.5)},
  fitter:{fitter:{fromRaw:()=>new Float64Array(288).fill(.25)}}}
const solved={
  project,
  encodeBody:(b,frame,{delta,type})=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
    j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),
    joints:new Float32Array(3*bones),axes:new Float32Array(9*bones),delta,floor:false,locks:[],faceBlend:1,
    faceState:null,scale:1,evaluatePose:false,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({})
}

async function imported(given){
  assets.clear()
  const eye=custom=>struct('Group',{
    Pupil:struct('Group',{Dilation:float(1.125)}),
    Sclera:struct('Group',{bUseCustomTint:bool(custom),
      Tint:[['StructProperty',['LinearColor']],8,w=>[.75,.5,.25,1].forEach(x=>w.f32(x))]})
  })
  const bytes=character({props:{EyesSettings:struct('Group',{EyeLeft:eye(false),EyeRight:eye(true)})},
    records:records=>records.forEach(r=>{if(r)r.method=0}),states:{body:given,face:face(1)},synthesized:{Basecolor:png(32,32),Normal:png(64,64)}})
  const read=await readMetaHumanProject(bytes)
  // A version 15 body passes through the runtime functions of the builder itself.
  const tools=read.result.states.body.version===5?solved:undefined
  const {state}=await buildMetaHumanProject(read,{body,save:saveAsset,tools})
  // As after a move of the maps to the layout of a native body.
  state.attachments.mapFaceNormal={...state.attachments.mapFaceNormal,chart:'petite-v1'}
  return normalizeProject(state)
}
async function decoded(state){
  return [readBodyState(await getAsset(state.attachments.body.id)),readFaceState(await getAsset(state.attachments.face.id))]
}
const kept=state=>({name:state.name,attachments:state.attachments,head:state.head,prior:state.prior,
  sourceRaw:state.sourceRaw,eyes:state.look.creatorEyes,eyeSource:state.look.eyeSource,maps:[state.look.textureOverrides,state.look.textureDirectX,state.look.mapFaceDetail]})

for(const [version,given] of [[5,body5()],[15,body15()]])test('a version '+version+' body survives save and reopen',async()=>{
  const state=await imported(given)
  assert.equal(state.name,'Hero')
  assert.deepEqual(kept(state).maps,[true,true,0])
  const {width,height,chart}=state.attachments.mapFaceNormal
  assert.deepEqual([width,height,chart],[64,64,'petite-v1'])
  // Nothing asks for a record or a layout when this project is opened.
  assert.deepEqual(schemasFor(state),[])
  assert.equal(await prepareMigration(state,{},false),false)

  const before=new Map(assets),states=await decoded(state)
  const saved=await bundle(state)
  assets.clear()
  const opened=await readProject(saved)
  assert.deepEqual([opened.look.eyeSource,opened.look.creatorEyes.EyeRight.Pupil.Dilation],['creator',1.125])
  const {EyeLeft,EyeRight}=opened.look.creatorEyes
  const tints=eye=>['#523323','#f4c8ac'].map(skin=>scleraTint(eye.Sclera,{skin,faceFidelity:true}))
  assert.equal(EyeLeft.Sclera.bUseCustomTint,false)
  assert.deepEqual(EyeLeft.Sclera.Tint,[.75,.5,.25,1])
  const [dark,light]=tints(EyeLeft)
  assert.notDeepEqual(dark,light)
  assert.equal(EyeRight.Sclera.bUseCustomTint,true)
  assert.deepEqual(tints(EyeRight),[[.75,.5,.25],[.75,.5,.25]])
  assert.deepEqual(kept(opened),kept(state))
  assert.deepEqual(assets,before)
  assert.deepEqual(await decoded(opened),states)

  // A reconstructed runtime normally skips the publisher prompt for
  // native edits. A package keeps its provenance across both archive paths.
  const rebuilt={fittedControls:true}
  const assembly=await readProject(zipSync(await assemblyProjectFiles(opened)))
  for(const project of [state,opened,assembly]){
    for(const kind of ['project','assembly','glb','game','vrm','maps','faceMaps','faceState','bodyState']){
      assert.equal(characterNotice(rebuilt,project,kind),'metaHumanPackage',kind)
    }
    assert.equal(usesCharacterPackage(rebuilt,project,'csv'),false)
    for(const [slot,file] of Object.entries(project.attachments)){
      assert.equal(file.origin,'mhpkg',slot)
      assert.ok(usesCharacterPackage(rebuilt,{...project,attachments:{[slot]:file}},'glb'),slot)
    }
  }

  const files=unzipSync(saved)
  delete files['assets/'+state.attachments.face.id]
  await assert.rejects(readProject(zipSync(files)),/attachment is incomplete/)
})

// The hair is added by the step of the page, which stores it here for real.
async function haired(state){
  const head=new Float32Array(3*HEAD)
  head[3*headLandmarks.right.cheek]=.2
  const ctx={s:state,model:{restPositions:head},snapshot:()=>structuredClone(ctx.s),
    setup:async next=>{ctx.s=next},task:(label,run)=>run(),files:{recovery:{changed:()=>{}}}}
  ctx.origin=resetPoint(ctx.s)
  const bytes=encodeGroom({offsets:Uint32Array.of(0,2),positions:Float32Array.of(0,1.7,0,.1,1.8,0),
    radii:Float32Array.of(.0001,.0001),group:Uint16Array.of(0)})
  const {rows}=await addMetaHumanHair(ctx,'/Game/Characters/Hero/Hero/WI_Long.WI_Long',{
    deps:{skin:async()=>head},read:async()=>({hair:{bytes,strands:1,points:2,loose:0,used:[]}})})
  assert.equal(rows[0].use,'applied',rows[0].reason)
  return normalizeProject(ctx.s)
}

test('imported hair keeps its package origin, also when it alone is left of the package',async()=>{
  const state=await haired(await imported(body15()))
  const opened=await readProject(await bundle(state))
  for(const slot of ['groomHair','groomSkin'])assert.equal(opened.attachments[slot]?.origin,'mhpkg',slot)
  // An assembly has no project while hair is attached, shown or not.
  for(const slot of ['groomHair','groomSkin']){
    const only={...opened,look:{...opened.look,showHair:false},attachments:{[slot]:opened.attachments[slot]}}
    assert.equal(assemblyIncludesProject(only),false,slot)
    assert.deepEqual(await assemblyProjectFiles(only,()=>assert.fail('Fetched the hair')),{})
  }
  // Body and face are replaced by others, which did not come from a package.
  for(const [slot,file] of Object.entries(opened.attachments))if(!slot.startsWith('groom'))delete file.origin
  const reopened=await readProject(await bundle(opened))
  for(const kind of ['project','assembly','glb','game','bodyState'])
    assert.equal(characterNotice({fittedControls:true},reopened,kind),'metaHumanPackage',kind)
})

test('local Creator records without package origin keep their original export behavior',async()=>{
  const state=await imported(body15())
  for(const file of Object.values(state.attachments))delete file.origin
  const reopened=await readProject(await bundle(state))
  for(const kind of ['glb','assembly','project','maps','faceState'])
    assert.equal(characterNotice({fittedControls:true},reopened,kind),null,kind)
})
