// The page side of the grooms: which Worker it runs, what it answers and what it
// reports. The Worker is the real one with a reader in place of the module.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createGroomReader} from '../../src/metahuman/groom-worker.js'
import {readGrooms} from '../../src/app/metahuman-grooms.js'

const choice={item:'/MetaHumanCharacter/Made/WI.WI'}
const choices={hair:choice,brows:choice,lashes:choice}
const parts={hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}
const target=new Float32Array(6)
const files=[{id:'a',name:'Made/A.uasset'},{id:'big',name:'Made/Big.uasset',points:2097152},
  {id:'edge',name:'Made/Edge.uasset',points:2097151},{id:'gone',name:'Made/Gone.uasset'}]
const taken=slot=>({slot,bytes:Uint8Array.of(1),settings:{shadow:5},
  rows:[{part:parts[slot],read:'read',use:'applied',reason:'ok'}]})

function workers(read){
  const log={live:0,most:0,made:0}
  const createWorker=()=>{
    log.made++
    log.most=Math.max(log.most,++log.live)
    let open=true
    const copy=(data,transfer)=>structuredClone(data,{transfer:transfer??[]})
    const worker={
      postMessage(message,transfer){
        const data=copy(message,transfer)
        queueMicrotask(()=>open&&handle(data))
      },
      terminate(){if(open){open=false;log.live--}}
    }
    const handle=createGroomReader((message,transfer)=>{
      const data=copy(message,transfer)
      queueMicrotask(()=>open&&worker.onmessage({data}))
    },{read})
    return worker
  }
  return {createWorker,log}
}
const deps=(read,more={})=>{
  const made=workers(read)
  return {log:made.log,deps:{createWorker:made.createWorker,files,decompress:async()=>Uint8Array.of(0),
    status:async()=>({state:'installed',classDefaults:false}),defaults:async()=>assert.fail('not asked'),
    file:async()=>({bytes:Uint8Array.of(9,9),checked:false}),...more}}
}
const run=(setup,more={})=>readGrooms({choices,target,scale:1,deps:setup.deps,...more})

test('gives a reason at every slot when the files cannot be had',async()=>{
  const reasons={missing:/not installed/,companion:/not connected/,update:/Update Humanoit/,folder:/not found or cannot be opened/}
  for(const [state,pattern] of Object.entries(reasons)){
    const setup=deps(async()=>assert.fail('no Worker'),{status:async()=>({state})})
    const out=await run(setup)
    assert.deepEqual(out.grooms,{})
    assert.deepEqual(out.rows.map(row=>[row.part,row.read,row.use,row.source]),
      Object.values(parts).map(part=>[part,'needs-epic','not-applied',choice.item]))
    for(const row of out.rows)assert.match(row.reason,pattern)
    assert.equal(setup.log.made,0)
  }
  const failed=await run(deps(async()=>null,{status:async()=>{throw Error('Too many requests.')}}))
  assert.deepEqual(failed.rows.map(row=>row.reason),Array(3).fill('Too many requests.'))
  // Without an item nothing is asked.
  let asked=0
  const none=await readGrooms({target,scale:1,deps:{status:async()=>{asked++}}})
  assert.deepEqual(none.rows.map(row=>row.reason),Array(3).fill('The choice of items was not read.'))
  assert.equal(asked,0)
})

test('tells a file which is not listed from one which the folder lacks, and refuses a large one unread',async()=>{
  const fetched=[]
  const setup=deps(async({slot,load})=>{
    const name={hair:'Made/Other.uasset',brows:'Made/Big.uasset',lashes:'made/GONE.uasset'}[slot]
    try{return {slot,rows:[{part:parts[slot],reason:String(await load(name))}]}}
    catch(e){return {slot,rows:[{part:parts[slot],reason:e.message}]}}
  },{file:async id=>{fetched.push(id)}})
  const out=await run(setup)
  assert.deepEqual(out.rows.map(row=>row.reason),['The file is not in the list of supported files: Made/Other.uasset',
    'The hairstyle has 2097152 points, more than 2097151','undefined'])
  assert.deepEqual(fetched,['gone'])
})

test('passes the bytes of a file, and a view of them as its own copy',async()=>{
  const whole=Uint8Array.of(1,2,3,4),got=[]
  const setup=deps(async({slot,load})=>{
    got.push([...await load('Made/Edge.uasset')])
    return taken(slot)
  },{file:async()=>({bytes:whole.subarray(1,3),checked:'file'})})
  await run(setup)
  assert.deepEqual(got,[[2,3],[2,3],[2,3]])
  assert.equal(whole.byteLength,4)
})

test('says whether the files are those of the engine version',async()=>{
  for(const [marks,text,checked] of [[['file','file'],'files equal 5.9','file'],
    [['file',false],'not the listed 5.9 files',false]]){
    let n=0
    const setup=deps(async({slot,load})=>{
      await load('Made/A.uasset');await load('Made/Edge.uasset')
      return taken(slot)
    },{file:async()=>({bytes:Uint8Array.of(1),checked:marks[n++%2]})})
    const out=await run(setup)
    assert.deepEqual(out.rows.slice(0,3).map(row=>row.deviation),Array(3).fill(text))
    assert.deepEqual(Object.values(out.grooms).map(groom=>groom.checked),Array(3).fill(checked))
  }
})

test('reads hairstyles from a folder which lacks everything else',async()=>{
  for(const group of ['hair','brows','lashes']){
    const groups={eyes:{present:0},[group]:{present:2}}
    const setup=deps(async({slot})=>taken(slot),{status:async()=>({state:'missing',groups,classDefaults:false})})
    assert.equal(Object.keys((await run(setup)).grooms).length,3,group)
  }
  const setup=deps(async()=>assert.fail('no Worker'),
    {status:async()=>({state:'missing',groups:{hair:{present:0},brows:{present:0},lashes:{present:0}}})})
  assert.ok((await run(setup)).rows.every(row=>/not installed/.test(row.reason)))
})

test('keeps the other slots when one fails',async()=>{
  for(const fail of [slot=>{throw Error('broken '+slot)},slot=>({slot,rows:[{part:parts[slot],reason:'broken '+slot}]})]){
    const setup=deps(async({slot})=>slot==='brows'?fail(slot):taken(slot))
    const out=await run(setup)
    assert.deepEqual(Object.keys(out.grooms),['hair','lashes'])
    assert.equal(out.rows[1].part,'Eyebrows')
    assert.equal(out.rows[1].reason,'broken brows')
    assert.deepEqual([setup.log.made,setup.log.most,setup.log.live],[3,1,0])
  }
})

test('a decompressor which cannot work costs only its slot',async()=>{
  const error=Object.assign(Error('No Oodle library.'),{code:'decompressor'})
  const setup=deps(async({slot,decompress})=>{
    if(slot==='hair')await decompress({blocks:[],rawSize:0})
    return taken(slot)
  },{decompress:async()=>{throw error}})
  const out=await run(setup)
  assert.equal(out.rows[0].reason,'No Oodle library.')
  assert.deepEqual(Object.keys(out.grooms),['brows','lashes'])
  // Without one at all, only what is compressed fails.
  const none=await run(deps(async({slot,decompress})=>{
    if(slot==='hair')await decompress({blocks:[],rawSize:0})
    return taken(slot)
  },{decompress:null}))
  assert.equal(none.rows[0].reason,'No decompressor is available.')
  assert.deepEqual(Object.keys(none.grooms),['brows','lashes'])
})

test('passes the hair class defaults, and says when the file cannot be read',async()=>{
  const got=[]
  const read=async({slot,defaults})=>{got.push(defaults);return taken(slot)}
  await run(deps(read,{status:async()=>({state:'incomplete',classDefaults:true}),defaults:async()=>({hair:{A:1},eyes:{}})}))
  assert.deepEqual(got,Array(3).fill({A:1}))
  got.length=0
  const out=await run(deps(read,{status:async()=>({state:'installed',classDefaults:true}),
    defaults:async()=>{throw Error('class-defaults.json · the file is not JSON.')}}))
  assert.deepEqual(got,Array(3).fill(undefined))
  assert.equal(out.rows.filter(row=>/was not read: class-defaults\.json · the file/.test(row.reason)).length,3)
  assert.equal(Object.keys(out.grooms).length,3)
})

test('stops with nothing when it is cancelled while loading, unpacking or computing',async()=>{
  const reason=new Error('cancelled')
  const stages={
    load:control=>[async({load,slot})=>{await load('Made/A.uasset');return taken(slot)},
      {file:async()=>{control.abort(reason);return {bytes:Uint8Array.of(1),checked:'file'}}}],
    // The request fails after the abort, which still wins.
    failing:control=>[async({load,slot})=>{await load('Made/A.uasset');return taken(slot)},
      {file:async()=>{control.abort(reason);throw Error('gone')}}],
    unpack:control=>[async({decompress,slot})=>{await decompress({blocks:[],rawSize:0});return taken(slot)},
      {decompress:async()=>{control.abort(reason);return Uint8Array.of(0)}}],
    compute:control=>[async({slot})=>{control.abort(reason);return taken(slot)},{}],
    status:control=>[async({slot})=>taken(slot),{status:async()=>{control.abort(reason);throw Error('stopped')}}],
    defaults:control=>[async({slot})=>taken(slot),{status:async()=>({state:'installed',classDefaults:true}),
      defaults:async()=>{control.abort(reason);throw Error('stopped')}}]
  }
  for(const [name,make] of Object.entries(stages)){
    const control=new AbortController(),progress=[]
    const [read,more]=make(control),setup=deps(read,more)
    await assert.rejects(run(setup,{signal:control.signal,onProgress:slot=>progress.push(slot)}),e=>e===reason,name)
    assert.equal(setup.log.live,0,name)
    assert.ok(setup.log.made<=1&&progress.length<=1,name)
  }
  let asked=0
  await assert.rejects(readGrooms({choices,target,scale:1,signal:AbortSignal.abort(reason),
    deps:{status:async()=>{asked++}}}),e=>e===reason)
  assert.equal(asked,0)
  // Also in the last slot, after which no other step comes, and between slots.
  for(const [name,read] of [['computing',control=>async({slot})=>{
    if(slot==='lashes')control.abort(reason)
    return taken(slot)
  }],['failing',control=>async({slot})=>{
    if(slot==='lashes'){control.abort(reason);throw Error('broken')}
    return taken(slot)
  }]]){
    const control=new AbortController()
    await assert.rejects(run(deps(read(control)),{signal:control.signal}),e=>e===reason,name)
  }
  const control=new AbortController(),setup=deps(async({slot})=>taken(slot))
  await assert.rejects(run(setup,{signal:control.signal,onProgress:slot=>slot==='brows'&&control.abort(reason)}),
    e=>e===reason)
  assert.equal(setup.log.made,1)
  const last=new AbortController()
  await assert.rejects(readGrooms({choices:{...choices,lashes:{reason:'No item is selected.'}},target,scale:1,
    signal:last.signal,onProgress:slot=>slot==='lashes'&&last.abort(reason),
    deps:deps(async({slot})=>taken(slot)).deps}),e=>e===reason)
})

test('asks Companion for a decompressor only where none is given',async()=>{
  const signals=[]
  const setup=deps(async({slot})=>taken(slot))
  delete setup.deps.decompress
  setup.deps.decompressor=({signal})=>{signals.push(signal);return async()=>Uint8Array.of(0)}
  const control=new AbortController()
  await run(setup,{signal:control.signal})
  assert.deepEqual(signals,[control.signal])
})
