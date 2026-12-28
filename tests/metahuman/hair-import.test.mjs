// The second step of an import: what reaches the open project, its reset point
// and its report, and what Skip hair leaves. The editor is a stand-in, the reset
// is the real one. All values are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {addMetaHumanHair} from '../../src/app/metahuman-hair.js'
import {resetPoint,restoreTab} from '../../src/app/reset.js'
import {checkedReport} from '../../src/metahuman/report.js'
import {checkedSource} from '../../src/metahuman/source.js'
import {HEAD} from '../../src/head/archive.js'

const item=name=>'/MetaHumanCharacter/Made/'+name+'.'+name
const choices={hair:{item:item('WI_Long')},brows:{item:item('WI_Brow')},lashes:{item:item('WI_Lash')}}
const unused={state:'not-applied',checked:false}
const entry=(part,read,use,more)=>({part,read,use,...more})

// A head whose two scale vertices are this far apart.
const headOf=width=>{
  const out=new Float32Array(3*HEAD)
  out[3*9958]=width
  out[3*5]=1
  return out
}
const imported=()=>({name:'Hero',attachments:{face:{id:'f'},mapEyeMask:{id:'e',epic:true},mapMouthColor:{id:'m',epic:true}},
  look:{hair:'none',textureOverrides:true,shade:'studio',eyeMaps:{a:1},mouthMaps:{enabled:true},grooms:{}},
  head:{},digits:{},
  metahumanReport:{version:1,name:'Hero',engineVersion:'9.9',rows:[entry('face state','read','applied'),
    entry('skin material','needs-epic','not-applied'),entry('Hair','needs-epic','not-applied'),
    entry('Eyebrows','needs-epic','not-applied'),entry('Beard','absent','not-applied'),
    entry('Eyelashes','absent','not-applied')]},
  metahumanSource:{version:1,engineVersion:'9.9',iris:{},slots:{},faceOverrides:false,absentEyes:[],grooms:{},
    look:{eyes:unused,mouth:unused,skin:unused}}})

function editor(){
  const log={setups:[],changed:0,errors:[]}
  const ctx={s:imported(),model:{restPositions:headOf(.3)},saveId:undefined,
    snapshot:()=>structuredClone(ctx.s),
    setup:async(state,options)=>{log.setups.push(options);ctx.s=state},
    error:e=>log.errors.push(e),
    files:{recovery:{changed:()=>log.changed++}}}
  ctx.origin=resetPoint(ctx.s)
  return {ctx,log}
}
const applied=slot=>entry({hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}[slot],'read','applied',
  {source:choices[slot].item,reason:'2 strands, 4 points.'})
const readAll=async({choices})=>{
  const slots=Object.keys(choices)
  return {rows:slots.map(applied),grooms:Object.fromEntries(slots.map(slot=>
    [slot,{bytes:Uint8Array.of(1),settings:{shadow:50},checked:slot==='lashes'?false:'file'}]))}
}
function setup(changes={}){
  const saved=[],asked=[]
  const deps={skin:async()=>headOf(.2),
    grooms:async options=>{asked.push(options);return readAll(options)},
    save:async(bytes,name,meta)=>{saved.push(name);return {id:'g'+saved.length,name,...meta}},
    ...changes}
  return {deps,saved,asked}
}
const run=(ctx,deps,more={})=>addMetaHumanHair(ctx,choices,{signal:new AbortController().signal,deps,...more})
const hairOf=rows=>rows.filter(row=>/^(Hair|Eyebrows|Eyelashes)$/.test(row.part))

test('the hairstyles reach the project, the report, the record and the reset point',async()=>{
  const {ctx,log}=editor(),{deps,saved,asked}=setup(),before=ctx.snapshot(),origin=ctx.origin
  let applying=0
  const report=await run(ctx,deps,{onApply:()=>applying++})
  // The head is scaled by the two cheek vertices.
  assert.ok(Math.abs(asked[0].scale-1.5)<1e-6)
  assert.ok(Math.abs(asked[0].target[3*5]-1.5)<1e-6)
  assert.equal(asked[0].deps,undefined)
  assert.deepEqual(saved,['WI_Long.hgr','WI_Brow.hgr','WI_Lash.hgr'])
  assert.deepEqual(ctx.s.attachments.groomHair,{id:'g1',name:'WI_Long.hgr',epic:true})
  assert.deepEqual(Object.keys(ctx.s.look.grooms),['hair','brows','lashes'])
  // What was there stays, under the same ids.
  for(const [slot,file] of Object.entries(before.attachments))assert.deepEqual(ctx.s.attachments[slot],file,slot)
  assert.ok(!('groomSkin' in ctx.s.attachments))
  for(const key of ['hair','textureOverrides','shade','eyeMaps','mouthMaps'])assert.deepEqual(ctx.s.look[key],before.look[key],key)
  // One pass without an Undo step, on the same origin.
  assert.deepEqual(log.setups,[{origin,id:undefined,fit:false,keep:true}])
  assert.equal(applying,1)
  assert.equal(ctx.origin,origin)
  assert.deepEqual(ctx.origin.state.attachments,ctx.s.attachments)
  assert.equal(log.changed,1)
  assert.equal(report,ctx.s.metahumanReport)
  assert.deepEqual(report.rows.map(row=>row.part),
    ['face state','skin material','Hair','Eyebrows','Eyelashes','Beard'])
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
  assert.deepEqual(ctx.s.metahumanSource.look,{...before.metahumanSource.look,hair:{state:'applied',checked:'file'},
    brows:{state:'applied',checked:'file'},lashes:{state:'applied',checked:false}})
  assert.deepEqual(checkedSource(ctx.s.metahumanSource),ctx.s.metahumanSource)
  // Reset on the hair and face tabs keeps the strands.
  const head={controls:[],expressions:[]}
  for(const [tab,sub] of [['Hair','Styles'],['Hair','Brows & lashes'],['Face','Sculpt']]){
    const changed=ctx.snapshot()
    delete changed.look.grooms
    const state=restoreTab(changed,ctx.origin.state,tab,sub,head)
    if(tab==='Face')continue
    const slots=sub==='Styles'?['hair']:['brows','lashes']
    assert.deepEqual(Object.keys(state.look.grooms),slots,tab+' '+sub)
    assert.ok(state.attachments.groomHair&&state.attachments.groomBrows&&state.attachments.groomLashes)
  }
})

for(const stage of ['head','reading','save'])test('Skip hair at the '+stage+' step takes no slot',async()=>{
  const {ctx,log}=editor(),skip=new AbortController()
  const stop=value=>async()=>{skip.abort();return value}
  const {deps}=setup(stage==='head'?{skin:stop(headOf(.2))}
    :stage==='reading'?{grooms:async()=>{skip.abort();skip.signal.throwIfAborted()}}
    :{save:stop({id:'x'})})
  const report=await addMetaHumanHair(ctx,choices,{signal:skip.signal,deps})
  assert.deepEqual(Object.keys(ctx.s.attachments),['face','mapEyeMask','mapMouthColor'])
  assert.equal(log.setups.length,0)
  assert.deepEqual(hairOf(report.rows).map(row=>[row.read,row.use,row.source,row.reason]),
    Object.values(choices).map(choice=>['unread','not-applied',choice.item,'The import of hair was cancelled.']))
  assert.deepEqual(ctx.s.metahumanSource.look.hair,unused)
  assert.deepEqual(ctx.origin.state.metahumanReport,report)
})

test('only strands of an item of the package are marked as packaged',async()=>{
  const {ctx}=editor(),{deps}=setup()
  await addMetaHumanHair(ctx,{...choices,hair:{...choices.hair,folder:'/game/hero/'}},
    {signal:new AbortController().signal,deps})
  const {groomHair,groomBrows,groomLashes}=ctx.s.attachments
  assert.equal(groomHair.packaged,true)
  assert.ok(!('packaged' in groomBrows)&&!('packaged' in groomLashes))
})

test('a slot which is not taken does not hold back the others',async()=>{
  const {ctx}=editor()
  const {deps}=setup({grooms:async options=>{
    const out=await readAll(options)
    delete out.grooms.brows
    out.rows[1]=entry('Eyebrows','unread','not-applied',{reason:'broken'})
    return out
  }})
  const report=await run(ctx,deps)
  assert.ok(ctx.s.attachments.groomHair&&ctx.s.attachments.groomLashes&&!ctx.s.attachments.groomBrows)
  assert.deepEqual(ctx.s.metahumanSource.look.brows,unused)
  assert.equal(report.rows.find(row=>row.part==='Eyebrows').reason,'broken')
})

test('without a hairstyle there is no second pass, and without an item no head is read',async()=>{
  const {ctx,log}=editor()
  const none=Object.fromEntries(['hair','brows','lashes'].map(slot=>[slot,{reason:'No item is selected.'}]))
  const {deps,asked}=setup({skin:async()=>assert.fail('not needed'),
    grooms:async options=>{asked.push(options);return {grooms:{},rows:[entry('Hair','absent','not-applied',{reason:'none'})]}}})
  const report=await addMetaHumanHair(ctx,none,{signal:new AbortController().signal,deps})
  assert.equal(log.setups.length,0)
  assert.ok(!('target' in asked[0]))
  assert.deepEqual(hairOf(report.rows).map(row=>row.reason),['none'])
  assert.deepEqual(ctx.origin.state.metahumanReport,report)
})

test('a failed second pass gives the character back and names the reason',async()=>{
  const {ctx,log}=editor(),{deps}=setup(),before=ctx.snapshot()
  const set=ctx.setup
  ctx.setup=async(state,options)=>{
    await set(state,options)
    if(!options.restore)throw Error('no memory')
  }
  const {error}=console
  console.error=()=>{}
  let report
  try{report=await run(ctx,deps)}finally{console.error=error}
  assert.deepEqual(log.setups.map(options=>[options.restore,options.fit,options.keep]),
    [[undefined,false,true],[true,false,true]])
  assert.deepEqual(ctx.s.attachments,before.attachments)
  assert.deepEqual(ctx.s.look,before.look)
  for(const row of hairOf(report.rows)){
    assert.equal(row.use,'not-applied')
    assert.equal(row.reason,'The hairstyle could not be added: no memory')
  }
  assert.equal(hairOf(report.rows).length,3)
  assert.deepEqual(ctx.s.metahumanSource.look.lashes,unused)
  assert.deepEqual(ctx.origin.state.attachments,before.attachments)
})

test('the files of the package which were read lose their unread rows, only on success',async()=>{
  const fileRow=name=>entry(name,'unread','not-applied',{source:'package',reason:'The file is not read.'})
  const rows=[fileRow('Made/Hair.uasset'),fileRow('Made/Other.uasset'),
    entry('packaged hair','unread','not-applied',{source:'package',reason:'Hair inside the package is not read.'})]
  const packed={name:'package.mhpkg'}
  const prepare=()=>{
    const made=editor()
    made.ctx.s.metahumanReport.rows.push(...structuredClone(rows))
    const {deps,asked}=setup({grooms:async options=>{
      asked.push(options)
      const out=await readAll(options)
      out.grooms.hair.used=['Made/Hair.uasset']
      return out
    }})
    return {...made,deps,asked}
  }
  const left=report=>report.rows.filter(row=>row.source==='package').map(row=>row.part)
  const good=prepare()
  assert.deepEqual(left(await run(good.ctx,good.deps,{file:packed})),['Made/Other.uasset'])
  assert.equal(good.asked[0].file,packed)
  const bad=prepare(),set=bad.ctx.setup
  bad.ctx.setup=async(state,options)=>{
    await set(state,options)
    if(!options.restore)throw Error('no memory')
  }
  const {error}=console
  console.error=()=>{}
  let report
  try{report=await run(bad.ctx,bad.deps,{file:packed})}finally{console.error=error}
  assert.deepEqual(left(report),rows.map(row=>row.part))
})

test('rows of files which were read do not count towards the cut of the report',async()=>{
  const {ctx}=editor()
  const rows=ctx.s.metahumanReport.rows
  rows.push(entry('Made/Hair.uasset','unread','not-applied',{source:'package',reason:'The file is not read.'}))
  while(rows.length<200)rows.push(entry('other '+rows.length,'absent','not-applied'))
  const {deps}=setup({grooms:async options=>{
    const out=await readAll(options)
    out.grooms.hair.used=['Made/Hair.uasset']
    out.rows.push(entry('Hair','read','applied',{reason:'A note.'}))
    return out
  }})
  const report=await run(ctx,deps)
  assert.equal(report.rows.length,200)
  assert.ok(!report.rows.some(row=>row.part==='report'))
  assert.equal(report.rows.at(-1).part,'other 199')
})

test('a failure before the reading is told at every slot',async()=>{
  const {ctx}=editor(),{deps}=setup({skin:async()=>{throw Error('no head')}})
  const report=await run(ctx,deps)
  assert.deepEqual(hairOf(report.rows).map(row=>row.reason),Array(3).fill('The hairstyle could not be added: no head'))
})

test('another project which was opened in the meantime is left alone',async()=>{
  const {ctx,log}=editor(),other={name:'Other'}
  const {deps}=setup({grooms:async options=>{ctx.s=other;return readAll(options)}})
  await run(ctx,deps)
  assert.deepEqual([ctx.s,log.setups.length,log.changed],[{name:'Other'},0,0])
})
