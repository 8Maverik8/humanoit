// The job of the Worker and the page side of it. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createJob} from '../../src/metahuman/clothing-fit-worker.js'
import {fitClothingInWorker} from '../../src/app/metahuman-clothing-fit.js'

const fitted=()=>({positions:new Float32Array(9),
  skin:{joints:['root'],bindJoints:[0,0,0],influences:1,indices:new Uint16Array(3),weights:new Float32Array(3).fill(1)},
  measured:{paired:1}})

function job(tools){
  const messages=[],transfers=[]
  createJob((message,transfer=[])=>{
    messages.push(structuredClone(message,{transfer}))
    transfers.push(transfer.length)
  },tools)({clothing:{garment:{name:'g'}},model:{name:'m'},headVertices:7,poses:['p']})
  return {messages,transfers}
}

test('the job fits, then masks what was fitted, and transfers the result',()=>{
  let asked
  const {messages,transfers}=job({fit:fitted,mask:input=>{asked=input;return {restored:0,empty:true}}})
  assert.deepEqual(messages.slice(0,2),[{progress:'fit'},{progress:'mask'}])
  assert.deepEqual(messages[2].result,{...fitted(),mask:{restored:0,empty:true}})
  assert.equal(transfers[2],3)
  assert.deepEqual({...asked,fitted:Object.keys(asked.fitted)},
    {garment:{name:'g'},fitted:['positions','skin'],model:{name:'m'},headVertices:7,poses:['p']})
})

test('a failure of the job is one message',()=>{
  const throws=error=>()=>{throw error}
  assert.deepEqual(job({fit:throws(Error('no neck'))}).messages.at(-1),{error:'no neck'})
  assert.match(job({fit:fitted,mask:throws(new RangeError('Array buffer allocation failed'))}).messages.at(-1).error,
    /Close other projects/)
})

test('a garment without the body it was made on is worn as it is and its skin and category are found',()=>{
  const messages=[],asked=[]
  const compute=()=>({empty:true})
  createJob(message=>messages.push(message),{
    fit:()=>assert.fail('fitted'),
    mask:compute,
    wear:(clothing,model)=>{asked.push(clothing,model);return fitted()},
    cover:(input,mask)=>{asked.push(input,mask);return {mask:{},category:'top'}}
  })({clothing:{garment:{name:'g'},body:null,head:null},model:{name:'m'},headVertices:7,poses:['p'],
    authorMask:{width:1},template:{count:2}})
  assert.deepEqual(messages.at(-1).result,{...fitted(),mask:{},category:'top'})
  const [clothing,model,input,mask]=asked
  assert.equal(clothing.head,null)
  assert.equal(model.name,'m')
  assert.equal(mask,compute)
  assert.deepEqual(Object.keys(input),['garment','fitted','model','headVertices','poses','authorMask','template'])
  assert.deepEqual([input.authorMask,input.template],[{width:1},{count:2}])
})

// The page yields between poses, so the message follows some macrotasks later.
async function sent(worker){
  while(!worker.message)await new Promise(resolve=>setTimeout(resolve))
}

// A character whose poser gives the same buffers every time, as the real one does.
function page({signal,settings,check,posed}={}){
  const archive=new ArrayBuffer(4096)
  const view=(Type,at,length)=>new Type(archive,at,length)
  const buffers={positions:new Float32Array(3),joints:new Float32Array(3),rotations:new Float32Array(4),
    skinMatrices:new Float64Array(12)}
  const calls=[],progress=[]
  const worker={terminated:0,terminate(){this.terminated++},postMessage(message,transfer){
    this.message=structuredClone(message,{transfer})
    this.transfer=transfer
  }}
  const createPoser=data=>{
    calls.push(data)
    return (rest,name,options)=>{
      calls.push({rest,name,options})
      for(const a of Object.values(buffers))a.fill(name.length)
      posed?.(name)
      return buffers
    }
  }
  const clothing={garment:{positions:view(Float32Array,0,9),skin:{indices:view(Uint16Array,64,4)}},
    skeleton:[{name:'root',translation:[0,0,0]}],body:{positions:view(Float32Array,128,3)},head:null,maps:{big:1}}
  const model={rest:{name:'rest'},positions:view(Float32Array,256,3),joints:view(Float32Array,300,3),
    rotations:view(Float32Array,320,4),restPositions:view(Float32Array,400,3),restJoints:view(Float32Array,420,3),
    restRotations:view(Float32Array,440,4),
    skin:{offsets:view(Uint32Array,500,2),jointIds:view(Uint32Array,520,1),weights:view(Float64Array,528,1),other:1}}
  const body={jointNames:['root'],parents:[-1],triangles:view(Uint32Array,600,3)}
  const done=fitClothingInWorker(clothing,{body,model,signal,settings,check,onProgress:text=>progress.push(text),
    deps:{createWorker:()=>worker,createPoser,headVertices:async()=>7}})
  return {done,worker,calls,progress,archive,buffers}
}

test('the page sends copies of the arrays and four poses, and no maps',async()=>{
  const {done,worker,calls,progress,archive,buffers}=page({settings:{correctives:false,custom:true,detail:{a:1}}})
  await sent(worker)
  const {clothing,model,poses,headVertices}=worker.message
  assert.equal(headVertices,7)
  assert.deepEqual(Object.keys(clothing),['garment','skeleton','body','head'])
  assert.deepEqual(Object.keys(model),['jointNames','triangles','restPositions','restJoints','restRotations','skin'])
  assert.deepEqual(Object.keys(model.skin),['offsets','jointIds','weights'])
  for(const a of [clothing.garment.positions,clothing.garment.skin.indices,clothing.body.positions,model.triangles,
    model.restPositions,model.skin.weights,poses[0].positions])assert.equal(a.buffer.byteLength,a.byteLength)
  assert.equal(archive.byteLength,4096,'the editor keeps its arrays')
  assert.equal(buffers.positions.length,3)
  assert.deepEqual(poses.map(p=>[p.name,p.positions[0],p.skinMatrices?.[0]??null]),
    [['current',0,null],['t',1,1],['reach',5,5],['squat',5,5]])
  assert.equal(calls[0].poseSkin,null)
  assert.deepEqual(calls[1],{rest:{name:'rest'},name:'t',options:{correctives:false,detail:{a:1}}})

  worker.onmessage({data:{progress:'fit'}})
  worker.onmessage({data:{progress:'mask'}})
  worker.onmessage({data:{result:{positions:1}}})
  assert.deepEqual(await done,{positions:1})
  assert.deepEqual(progress,['Posing the character…','Fitting the garment…','Hiding covered skin…'])
  assert.equal(worker.terminated,1)
})

test('for clothing without its body the page sends the map and the layout along',async()=>{
  const sent_=[]
  const archive=new ArrayBuffer(1024)
  const template={count:2,uv:new Float32Array(archive,0,4),vertex:new Uint32Array(archive,16,2),
    tex:new Uint32Array(archive,24,2),faces:new Int32Array(archive,32,4),name:'layout'}
  const worker={terminate(){},postMessage(message,transfer){sent_.push(structuredClone(message,{transfer}))}}
  const frame={positions:new Float32Array(3),joints:new Float32Array(3),rotations:new Float32Array(4),skinMatrices:null}
  const done=fitClothingInWorker({garment:{},skeleton:[],body:null,head:null,
    bodyMask:{width:1,height:1,data:new Uint8Array(1)}},
  {body:{},model:{...frame,skin:{}},template,
    deps:{createWorker:()=>worker,createPoser:async()=>()=>frame,headVertices:async()=>7}})
  while(!sent_.length)await new Promise(resolve=>setTimeout(resolve))
  const [{clothing,authorMask,template:layout}]=sent_
  assert.deepEqual([clothing.body,clothing.head,authorMask.width],[null,null,1])
  assert.deepEqual(Object.keys(layout),['count','uv','vertex','tex','faces'])
  assert.equal(archive.byteLength,1024)
  worker.onmessage({data:{result:{}}})
  await done
})

test('cancel ends the Worker',async()=>{
  const control=new AbortController()
  const {done,worker}=page({signal:control.signal})
  await sent(worker)
  control.abort(Error('cancelled'))
  await assert.rejects(done,/cancelled/)
  assert.equal(worker.terminated,1)
})

test('a cancelled signal starts nothing',async()=>{
  const {done,worker}=page({signal:AbortSignal.abort(Error('cancelled'))})
  await assert.rejects(done,/cancelled/)
  assert.equal(worker.message,undefined)
})

test('every failure ends the Worker',async()=>{
  for(const [fail,text] of [
    [w=>w.onmessage({data:{error:'no neck'}}),/no neck/],
    [w=>w.onerror({preventDefault(){}}),/Could not fit this garment/],
    [w=>w.onmessageerror({}),/Could not fit this garment/]
  ]){
    const {done,worker}=page()
    await sent(worker)
    fail(worker)
    await assert.rejects(done,text)
    assert.equal(worker.terminated,1)
  }
})

test('between poses the page takes a cancel or a changed project, and starts no Worker',async()=>{
  for(const changed of [false,true]){
    const control=new AbortController(),names=[]
    let stale=false
    const {done,worker,archive}=page({signal:control.signal,
      check:()=>{if(stale)throw Error('changed')},
      // A macrotask of the page: a Promise would never let it run.
      posed:name=>{
        names.push(name)
        setTimeout(()=>{changed?stale=true:control.abort(Error('cancelled'))})
      }})
    await assert.rejects(done,changed?/changed/:/cancelled/)
    assert.deepEqual(names,['t'])
    assert.equal(worker.message,undefined)
    assert.deepEqual(new Uint8Array(archive),new Uint8Array(4096))
  }
})

test('a check which fails while the Worker runs ends it',async()=>{
  let stale=false
  const {done,worker}=page({check:()=>{if(stale)throw Error('changed')}})
  await sent(worker)
  stale=true
  worker.onmessage({data:{result:{}}})
  await assert.rejects(done,/changed/)
  assert.equal(worker.terminated,1)
})
