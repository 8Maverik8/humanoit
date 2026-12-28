import test from 'node:test'
import assert from 'node:assert/strict'
import {rawHash,archive} from './fixture.mjs'
import {createGroomReader} from '../../src/metahuman/groom-worker.js'
import {blake3} from '../../src/metahuman/blake3.js'

// A page which answers every request with reply(message).
function page(read,reply=()=>({}),options){
  const posted=[]
  let done
  const result=new Promise(resolve=>{done=resolve})
  const handle=createGroomReader((message,transfer)=>{
    posted.push([message,transfer])
    if(message.id===undefined)return done(message)
    queueMicrotask(()=>handle({id:message.id,...reply(message)}))
  },{read,...options})
  return {handle,result,posted}
}
const job={slot:'hair',choice:{item:'x'},defaults:{a:1},target:new Float32Array(3),scale:2}
const blocks=[{data:Uint8Array.of(1,2),rawSize:3},{data:Uint8Array.of(3),rawSize:2}]
const data=Uint8Array.of(5,6,7,8,9)

test('hands the job to the reader and transfers the groom back',async()=>{
  let given
  const bytes=Uint8Array.of(1,2,3)
  const {handle,result,posted}=page(async input=>{
    given=input
    return {slot:input.slot,bytes,settings:{shadow:1},rows:[]}
  })
  await handle({...job})
  assert.deepEqual(await result,{slot:'hair',bytes,settings:{shadow:1},rows:[]})
  assert.equal(posted[0][1][0],bytes.buffer)
  for(const key of Object.keys(job))assert.equal(given[key],job[key],key)
  assert.equal(typeof given.load,'function')
  assert.equal(given.hash,blake3)
})

test('asks the page for a file, which may be missing or refused',async()=>{
  const got=[]
  const {handle,result,posted}=page(async({load})=>{
    got.push(await load('A.uasset'),await load('B.uasset'))
    await load('C.uasset').catch(e=>got.push(e.message))
    return {slot:'hair',rows:[]}
  },({load})=>({'A.uasset':{data},'B.uasset':{},'C.uasset':{error:'not listed'}})[load])
  await handle({...job})
  await result
  assert.deepEqual(got,[data,undefined,'not listed'])
  assert.deepEqual(posted.slice(0,3).map(([m])=>m.load),['A.uasset','B.uasset','C.uasset'])
  assert.deepEqual(posted.at(-1)[1],[])
})

test('reads a name which starts with a slash from the package, opened once when first asked',async()=>{
  let opened=0
  const bytes=archive({'Hero.uasset':Uint8Array.of(1),'Made/Hair.uasset':Uint8Array.of(2,3)})
  const file={arrayBuffer:async()=>{opened++;return bytes.slice().buffer}}
  const got=[]
  const {handle,result,posted}=page(async({load})=>{
    got.push(opened)
    for(const name of ['/Game/Characters/HERO/made/hair.uasset','/Game/Characters/Hero/Made/Hair.uasset',
      '/Game/Characters/Hero/Made/Gone.uasset','/Game/Other/Made/Hair.uasset','Shared.uasset'])got.push(await load(name))
    return {slot:'hair',rows:[],used:['/Game/Characters/HERO/made/hair.uasset']}
  },()=>({data}))
  await handle({...job,file,choice:{item:'x',folder:'/game/characters/hero/'}})
  assert.deepEqual((await result).used,['Made/Hair.uasset'])
  assert.deepEqual(got,[0,Uint8Array.of(2,3),Uint8Array.of(2,3),undefined,undefined,data])
  assert.equal(opened,1)
  assert.deepEqual(posted.filter(([m])=>m.load).map(([m])=>m.load),['Shared.uasset'])
})

test('sends compressed blocks to the page and verifies the checksum itself',async()=>{
  const unpack=(rawHash_,reply)=>{
    let out,failed
    const {handle,result,posted}=page(async({decompress})=>{
      try{out=await decompress({method:3,compressor:3,blocks,rawSize:5,rawHash:rawHash_})}
      catch(e){failed=e.message}
      return {slot:'hair',rows:[]}
    },reply,{hash:rawHash})
    return handle({...job,decompress:true}).then(()=>result).then(()=>({out,failed,posted}))
  }
  const good=await unpack(rawHash(data),()=>({data}))
  assert.deepEqual(good.out,{data,hashChecked:true})
  const [sent,transfer]=good.posted[0]
  assert.deepEqual([...sent.data],[1,2,3])
  assert.deepEqual(sent.sizes,[[2,3],[1,2]])
  assert.equal(transfer[0],sent.data.buffer)
  const wrong=await unpack(rawHash(Uint8Array.of(0)),()=>({data}))
  assert.equal(wrong.failed,'The unpacked data does not match its checksum.')
  // Without a hash the word of the page is passed on.
  assert.deepEqual((await unpack(undefined,()=>({data,hashChecked:true}))).out,{data,hashChecked:true})
  assert.equal((await unpack(undefined,()=>({error:'no'}))).failed,'no')
})

test('says when there is no decompressor, and posts an error for a fault',async()=>{
  const plain=page(async({decompress})=>decompress({}))
  await plain.handle({...job})
  assert.deepEqual(await plain.result,{error:'No decompressor is available.'})
  const long=page(async()=>{throw Error('x'.repeat(999))})
  await long.handle({...job})
  assert.equal((await long.result).error.length,300)
  // An answer to no request is ignored.
  await long.handle({id:99,data})
})
