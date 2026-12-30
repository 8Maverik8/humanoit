// The step of the page which adds the hairstyle: what reaches the open project
// and its reset point, and what Skip hair leaves. The editor is a stand-in, the
// reset is the real one. All values are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {addMetaHumanHair} from '../../src/app/metahuman-hair.js'
import {resetPoint,restoreTab} from '../../src/app/reset.js'
import {decodeSkin} from '../../src/hair-studio/groom/skin.js'
import {HEAD} from '../../src/head/archive.js'

const item='/Game/Characters/Hero/Hero/WI_Long.WI_Long'
// A head whose two cheeks are this far apart.
const headOf=width=>{
  const out=new Float32Array(3*HEAD)
  out[3*9958]=width
  out[3*5]=1
  return out
}

function editor(){
  const log={setups:[],changed:0,tasks:[]}
  const ctx={s:{name:'Hero',attachments:{face:{id:'f'}},look:{hair:'none'},head:{}},
    model:{restPositions:headOf(.3)},saveId:undefined,
    snapshot:()=>structuredClone(ctx.s),
    setup:async(state,options)=>{log.setups.push(options);ctx.s=state},
    // Like the editor, a task reports its error and resolves.
    task:async(label,fn)=>{
      log.tasks.push(label)
      try{return await fn()}catch(e){log.error=e}
    },
    files:{recovery:{changed:()=>log.changed++}}}
  ctx.origin=resetPoint(ctx.s)
  return {ctx,log}
}
const hair={bytes:Uint8Array.of(1,2),strands:99,points:2500,loose:0,used:['Hero/A.uasset']}
function setup(changes={}){
  const saved=[],asked=[]
  const deps={skin:async()=>headOf(.2),
    save:async(bytes,name)=>{saved.push([name,bytes]);return {id:'g'+saved.length,name}},
    ...changes}
  const read=async request=>{asked.push(request);return {hair}}
  return {deps,read,saved,asked}
}
const run=(ctx,{deps,read},more={})=>addMetaHumanHair(ctx,item,{deps,read,...more})
const unchanged=(ctx,log,before)=>{
  assert.deepEqual(ctx.s,before)
  assert.deepEqual([log.setups.length,log.changed],[0,0])
}
const notAdded=(out,reason)=>assert.deepEqual(out,{used:[],
  rows:[{part:'Hair',read:'unread',use:'not-applied',source:item,reason}]})

test('the hairstyle, its skin and its settings reach the project together',async()=>{
  const {ctx,log}=editor(),made=setup(),before=ctx.snapshot()
  let applying=0
  const out=await run(ctx,made,{onApply:()=>applying++})
  assert.deepEqual(made.saved.map(([name])=>name),['Long','skin.hgsk'])
  assert.deepEqual(made.saved[0][1],hair.bytes)
  assert.deepEqual(decodeSkin(made.saved[1][1]),headOf(.2))
  assert.deepEqual(ctx.s.attachments,{...before.attachments,groomHair:{id:'g1',name:'Long'},
    groomSkin:{id:'g2',name:'skin.hgsk'}})
  assert.deepEqual(ctx.s.look,{...before.look,grooms:{hair:{width:100}}})
  assert.equal(applying,1)
  assert.deepEqual(log.tasks,['Adding hair…'])
  assert.deepEqual(out.used,hair.used)
})

test('both files are stored as coming from a package',async()=>{
  const {ctx}=editor(),kept=[]
  await run(ctx,setup({save:async(bytes,name,meta)=>{
    kept.push([name,meta])
    return {id:name,name,...meta}
  }}))
  assert.deepEqual(kept,[['Long',{origin:'mhpkg'}],['skin.hgsk',{origin:'mhpkg'}]])
})

test('it makes no Undo step, and Reset returns to the character with its hair',async()=>{
  const {ctx,log}=editor(),origin=ctx.origin
  // The stand-in has no edit and no checkpoint, so either would fail here.
  await run(ctx,setup())
  assert.deepEqual(log.setups,[{origin,id:undefined,fit:false,keep:true}])
  assert.equal(log.changed,1)
  assert.equal(ctx.origin,origin)
  assert.deepEqual(ctx.origin.state,ctx.s)
  const changed=ctx.snapshot()
  changed.look.grooms.hair.width=200
  const state=restoreTab(changed,ctx.origin.state,'Hair','Styles',{controls:[],expressions:[]})
  assert.deepEqual(state.look.grooms,{hair:{width:100}})
  assert.ok(state.attachments.groomHair&&state.attachments.groomSkin)
})

test('the head is scaled by the two cheek landmarks',async()=>{
  const {ctx}=editor(),made=setup()
  await run(ctx,made)
  const [{item:asked,target,scale}]=made.asked
  assert.equal(asked,item)
  near(scale,1.5)
  near(target[3*5],1.5)
  near(target[3*9958],.3)
})
function near(actual,expected){assert.ok(Math.abs(actual-expected)<1e-6,actual+' is not '+expected)}

for(const stage of ['capturing','reading','saving'])test('Skip hair while '+stage+' leaves the project as it was',async()=>{
  const {ctx,log}=editor(),skip=new AbortController(),before=ctx.snapshot()
  const stop=value=>async()=>{skip.abort();return value}
  const made=setup(stage==='capturing'?{skin:stop(headOf(.2))}:stage==='saving'?{save:stop({id:'x'})}:{})
  if(stage==='reading')made.read=async()=>{skip.abort();skip.signal.throwIfAborted()}
  notAdded(await run(ctx,made,{signal:skip.signal}),'The hair was skipped.')
  unchanged(ctx,log,before)
})

test('a failed save of either file adds nothing',async()=>{
  for(const failing of ['Long','skin.hgsk']){
    const {ctx,log}=editor(),before=ctx.snapshot()
    const made=setup({save:async(bytes,name)=>{
      if(name===failing)throw Error('quota')
      return {id:'g',name}
    }})
    notAdded(await run(ctx,made),'Could not store the hairstyle. Check browser storage space.')
    unchanged(ctx,log,before)
  }
})

test('a failure of the reading is told in its own words, one of the page with a prefix',async()=>{
  const {ctx,log}=editor(),before=ctx.snapshot()
  const made=setup()
  made.read=async()=>{throw Error('x'.repeat(400))}
  notAdded(await run(ctx,made),'x'.repeat(300))
  notAdded(await run(ctx,setup({skin:async()=>{throw Error('no head')}})),'The hairstyle could not be added: no head')
  unchanged(ctx,log,before)
})

test('a failed second pass gives the character back and names the reason',async t=>{
  t.mock.method(console,'error',()=>{})
  const {ctx,log}=editor(),before=ctx.snapshot(),set=ctx.setup
  ctx.setup=async(state,options)=>{
    await set(state,options)
    if(!options.restore)throw Error('no memory')
  }
  notAdded(await run(ctx,setup()),'The hairstyle could not be added: no memory')
  assert.deepEqual(log.setups.map(options=>[options.restore,options.fit,options.keep]),
    [[undefined,false,true],[true,false,true]])
  assert.deepEqual(ctx.s,before)
  assert.deepEqual(ctx.origin.state,before)
  assert.equal(log.changed,0)
})

test('a character which cannot be given back is not reported as a row',async t=>{
  t.mock.method(console,'error',()=>{})
  const {ctx}=editor()
  ctx.setup=async(state,options)=>{throw Error(options.restore?'gone':'no memory')}
  await assert.rejects(run(ctx,setup()),/gone/)
})

test('another project opened in the meantime is left alone',async()=>{
  const {ctx,log}=editor(),other={name:'Other'},made=setup()
  made.read=async()=>{ctx.s=other;return {hair}}
  notAdded(await run(ctx,made),'The hairstyle could not be added: The open project changed.')
  assert.equal(ctx.s,other)
  assert.deepEqual([other,log.setups.length,log.changed,made.saved.length],[{name:'Other'},0,0,0])
})

test('a running task leaves the hair out with its reason',async()=>{
  const {ctx,log}=editor(),before=ctx.snapshot()
  ctx.task=async()=>{}
  const made=setup({skin:async()=>assert.fail('Nothing runs.')})
  notAdded(await run(ctx,made),'The hairstyle could not be added: Another task is running.')
  unchanged(ctx,log,before)
})

test('the row gives strands, points, the color and the loose strands',async()=>{
  const reason='99 strands, 2500 points. The color is the one set in Hair, not that of the package.'
  for(const [loose,extra] of [[0,''],[4,' 4 of 99 strands start more than 5 mm from the head, as in gathered hair.']]){
    const {ctx}=editor(),made=setup()
    made.read=async()=>({hair:{...hair,loose}})
    assert.deepEqual((await run(ctx,made)).rows,
      [{part:'Hair',read:'read',use:'applied',source:item,reason:reason+extra}])
  }
})
