// The Face → Neck fit sliders on bodies which keep their own surface: an opened
// .body file and a regional blend. Runs the editor's own fit on the local
// character runtime, which is never in Git, so it is skipped without one.
// HUMANOIT_NECK_PROJECT may name a saved .humanoit with a body file of its own.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {unzipSync,strFromU8} from 'fflate'
import {folded} from '../../src/precision/solve/step.js'

const home=process.env.HUMANOIT_HOME||join(homedir(),'Humanoit')
const installed=existsSync(join(home,'PrivateAssets/CharacterRuntime/sha256.json'))
const skip=installed?false:'No local character runtime in '+home

// The editor as the petite server builds it, with the model served by the
// same gate, called in process.
async function editor(){
  const {localModelOnly}=await import('../../scripts/character-runtime/isolated.mjs')
  const gate=await localModelOnly(home)
  const env={MODE:'petite',BASE_URL:'./',HUMANOIT_WEB_LIBRARY:true,HUMANOIT_PROFILE_ONLY:true,
    HUMANOIT_STUDENT:true,HUMANOIT_NATIVE_TILES:true}
  for(const [key,value] of Object.entries(gate.config().define))env[key.replace('import.meta.env.','')]=JSON.parse(value)
  const sources=new URL('../../src/',import.meta.url).href
  registerHooks({load(url,context,next){
    const out=next(url,context)
    if(!url.startsWith(sources)||out.format!=='module'||!out.source)return out
    const source=String(Buffer.from(out.source))
    return source.includes('import.meta.env')
      ?{...out,shortCircuit:true,source:'import.meta.env='+JSON.stringify(env)+';'+source}:out
  }})
  const real=globalThis.fetch
  globalThis.fetch=(url,init)=>{
    const {protocol,pathname}=new URL(url,'http://localhost/')
    if(protocol!=='http:')return real(url,init)
    return new Promise((resolve,reject)=>{
      let status=200
      const headers={}
      const response={setHeader(k,v){headers[k]=v},writeHead(code,more){status=code;Object.assign(headers,more)},
        end(bytes){resolve(new Response(bytes,{status,headers}))}}
      gate.api.character({url:pathname,method:'GET',headers:{host:'localhost'},socket:{remoteAddress:'127.0.0.1'}},
        response,()=>resolve(new Response(null,{status:404}))).catch(reject)
    })
  }
  const {loadEpic}=await import('../../src/epic/index.js')
  const body=await loadEpic({})
  await body.enableReference()
  await body.enableHead()
  await body.head.enableCreator()
  const {loadEpicPresets}=await import('../../src/presets/epic.js')
  return {
    body,library:await loadEpicPresets(body),
    ...await import('../../src/app/runtime.js'),
    ...await import('../../src/app/models.js'),
    ...await import('../../src/state/body.js'),
    ...await import('../../src/epic/identity-files.js')
  }
}
const app=installed?await editor():null

async function open(s,file){
  const ctx={s,file,library:app.library,runtime:{root:app.body,library:app.library,athletic:null},
    body:file?{...app.body,evaluate:file.evaluate}:app.body}
  app.bindRuntime(ctx)
  ctx.layers=await ctx.planBlend(s)
  return ctx
}
function frame(ctx,neckFit){
  if(neckFit)ctx.s.head.neckFit={...neckFit}
  else delete ctx.s.head.neckFit
  const m=ctx.fitIdentity(false,ctx.s)
  return {rest:m.restPositions.slice(),joints:m.restJoints.slice(),posed:m.positions.slice(),posedJoints:m.joints.slice()}
}
// Largest displacement of one point, in mm.
function shift(a,b){
  let most=0
  for(let i=0;i<a.length;i+=3)most=Math.max(most,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]))
  return 1000*most
}
// The skull follows the length alone, without bending. Largest error in mm.
function skull(before,after,length,above=1.59){
  const {anchor}=app.body
  let most=0,count=0
  for(let i=0;i<anchor.length;i+=3){
    if(!(anchor[i+1]>above&&Math.abs(anchor[i])<.10))continue
    count++
    most=Math.max(most,Math.hypot(after[i]-before[i],after[i+1]-before[i+1]-.001*length,after[i+2]-before[i+2]))
  }
  assert.ok(count>100)
  return 1000*most
}
const fits=[{length:-32},{length:20},{width:-18},{width:18},{length:-32,width:-18},{length:20,width:18}]

// The same frame after a body edit too small to see, which takes a blend off
// its cached surface just as the first neck shift does.
function touched(ctx){
  const {bodyDelta}=ctx.s
  ctx.s.bodyDelta=1-1e-9
  const out=frame(ctx)
  ctx.s.bodyDelta=bodyDelta
  return out
}
// Every slider end, then back to zero. A blend switches to the refitted path
// with its first shift, so its skull is compared from a negligible one.
// Joining the face to a body file lets the lowest nape lag a little behind the
// skull, so `joined` allows for it.
function sliders(t,ctx,{blend=false,joined=false}={}){
  const zero=frame(ctx)
  const start=blend?frame(ctx,{length:1e-6}):zero
  if(blend){
    const jump=shift(zero.rest,start.rest),other=shift(zero.rest,touched(ctx).rest)
    t.diagnostic(`leaving zero moves mesh ${jump.toFixed(2)} mm, another body edit ${other.toFixed(2)} mm, skull ${skull(zero.rest,start.rest,0).toFixed(2)} mm`)
    assert.ok(Math.abs(jump-other)<.05,'the neck fit adds its own jump')
    assert.deepEqual(frame(ctx),zero)
  }
  for(const fit of fits){
    const after=frame(ctx,fit),name=JSON.stringify(fit)
    const mesh=shift(zero.rest,after.rest),joints=shift(zero.joints,after.joints)
    const error=skull(start.rest,after.rest,fit.length??0)
    const lower=skull(start.rest,after.rest,fit.length??0,1.57)
    t.diagnostic(`${name} mesh ${mesh.toFixed(3)} joints ${joints.toFixed(3)} skull ${error.toFixed(4)} from 1.57 m ${lower.toFixed(4)}`)
    assert.ok(mesh>5,'the mesh did not move for '+name)
    assert.ok(joints>1,'the joints did not move for '+name)
    if(fit.length)assert.ok(Math.abs(joints-Math.abs(fit.length))<.05,'joint shift '+joints+' for '+name)
    assert.ok(error<(joined?.05:.01),'skull error '+error+' for '+name)
    assert.ok(lower<(joined?.4:.01),'lower skull error '+lower+' for '+name)
    assert.equal(folded(app.body.triangles,zero.rest,after.rest),false,'folded at rest for '+name)
    assert.equal(folded(app.body.triangles,zero.posed,after.posed),false,'folded when posed for '+name)
    assert.deepEqual(frame(ctx),zero,'zero changed after '+name)
  }
  return zero
}

function designState(){
  const s=app.project('asian')
  s.pose='a'
  return s
}
// The fields the editor records when it imports a .body file.
function fileState(file){
  const s=app.project('neutral')
  s.pose='a'
  s.prior=Array.from(file.prior)
  s.sourceRaw=Array.from(file.raw)
  s.bodyDelta=file.creatorState?.delta??1
  s.attachments.body={id:'test',format:'creator-body'}
  return s
}
const half=(extra={})=>({region:'Whole',type:'Both',symmetry:true,sources:[{key:'anime',weight:.5}],...extra})
const fitter=ctx=>state=>ctx.fitIdentity(false,state,{bodyStateOnly:true})
const exported=(ctx,bytes)=>app.exportCreatorBody(app.body,ctx.s,ctx.activeFile,fitter(ctx),bytes)
const reopen=bytes=>app.readIdentity(app.body,'body',bytes,{format:'creator-body',name:'Test'})
// A body file made from the installed model itself.
let written
async function bodyFile(){
  written??=await exported(await open(designState()))
  return {bytes:written,file:await reopen(written)}
}

test('an ordinary body keeps its neck fit',{skip},async t=>{
  sliders(t,await open(designState()))
})

test('a body file follows the neck fit',{skip},async t=>{
  const {file}=await bodyFile()
  sliders(t,await open(fileState(file),file),{joined:true})
})

test('a blend of a design and of a body file follows the neck fit',{skip},async t=>{
  const design=designState()
  design.layers=[half()]
  sliders(t,await open(design),{blend:true})
  const {file}=await bodyFile(),mixed=fileState(file)
  mixed.layers=[half()]
  sliders(t,await open(mixed,file),{blend:true})
})

test('a .body file holds no neck fit, so reopening never doubles it',{skip},async()=>{
  const source=await bodyFile()
  const blend=fileState(source.file)
  blend.layers=[half()]
  for(const [s,bytes] of [[fileState(source.file),source.bytes],[blend]]){
    const ctx=await open(s,source.file)
    frame(ctx)
    const plain=await exported(ctx,bytes)
    s.head.neckFit={length:20,width:18}
    const fitted=await exported(ctx,bytes)
    assert.deepEqual(fitted,plain)
    const reopened=await reopen(fitted)
    const copy=await open(fileState(reopened),reopened)
    const zero=frame(copy),original=frame(ctx)
    assert.ok(shift(zero.rest,original.rest)<.1,'reopened surface moved '+shift(zero.rest,original.rest))
    assert.ok(Math.abs(shift(zero.joints,frame(copy,{length:20}).joints)-20)<.05)
  }
})

// A blend over a fitted prior, or over a DNA body, starts from a captured frame.
test('the neck fit stays out of a captured blend source',{skip},async t=>{
  const prior=designState()
  prior.prior=Array.from(app.body.designRest('asian').x)
  const captured=app.library.fromFrame((await open(designState())).fitIdentity(),{id:'captured',name:'Captured'})
  const dna=fileState(captured)
  delete dna.attachments.body.format
  dna.attachments.body.id='dna'
  for(const [name,s,file] of [['prior',prior],['captured',dna,captured]]){
    s.layers=[half()]
    const plain=await open(s,file)
    s.head.neckFit={length:20,width:18}
    const fitted=await open(s,file)
    assert.notEqual(plain.layers.source,file,name+' did not capture a frame')
    assert.deepEqual(fitted.layers.source.restPositions,plain.layers.source.restPositions)
    assert.deepEqual(fitted.layers.source.restJoints,plain.layers.source.restJoints)
    // Plan while the slider is up, as opening a saved project does.
    const zero=frame(fitted),after=frame(fitted,{length:20})
    assert.deepEqual(zero,frame(plain))
    const joints=shift(zero.joints,after.joints)
    t.diagnostic(`${name} 20 mm moves joints ${joints.toFixed(3)} mm`)
    assert.ok(Math.abs(joints-20)<.05,'joint shift '+joints)
  }
})

test('a pinned blend anchor keeps the neck fit single',{skip},async t=>{
  const {file}=await bodyFile()
  for(const [s,source] of [[designState()],[fileState(file),file]]){
    s.layers=[half()]
    const {layers}=await open(s,source)
    const anchor=Array.from(layers.source.raw)
    s.layers=[half({anchor,sealed:true}),half({anchor,region:'Torso'})]
    sliders(t,await open(s,source),{blend:true})
  }
})

test('a saved project with its own body file follows the neck fit',{
  skip:skip||(process.env.HUMANOIT_NECK_PROJECT?false:'HUMANOIT_NECK_PROJECT is not set')
},async t=>{
  const files=unzipSync(await readFile(process.env.HUMANOIT_NECK_PROJECT))
  const json=JSON.parse(strFromU8(files['project.json'])),s=json.project??json
  let body
  for(const kind of ['face','body']){
    const meta=s.attachments[kind]
    if(!meta)continue
    const identity=await app.readIdentity(app.body,kind,files['assets/'+meta.id],meta)
    if(kind==='body')body=identity
  }
  assert.ok(body,'the project has no body file')
  sliders(t,await open(structuredClone(s),body),{joined:true})
  const blend=structuredClone(s)
  blend.layers=[half()]
  sliders(t,await open(blend,body),{blend:true,joined:true})
})
