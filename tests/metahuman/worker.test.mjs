import test from 'node:test'
import assert from 'node:assert/strict'
import {createReader,canvasMap} from '../../src/metahuman/worker.js'
import {blake3} from '../../src/metahuman/blake3.js'
import {character,characterAsset,archive,manifest,body5,face,png,path,decompress,rawHash} from './fixture.mjs'

const states={body:body5(),face:face(1)}
const solid=(size=32)=>({payload:{method:0},width:size,height:size,stored:new Uint8Array(4*size*size).fill(255)})
const plain=records=>records.forEach(record=>{if(record)record.method=0})
const file=bytes=>({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer})

// The page side of the protocol, with the given decompressor.
async function run(bytes,{unpack,options,garments}={}){
  const messages=[]
  let handle
  const done=new Promise(resolve=>{
    handle=createReader((message,transfer)=>{
      // Fails like a real postMessage when the message cannot be sent.
      const sent=structuredClone(message,{transfer:transfer??[]})
      messages.push(sent)
      if(sent.id!==undefined&&unpack)queueMicrotask(async()=>{
        let p=0
        const blocks=sent.sizes.map(([length,rawSize])=>({data:sent.data.subarray(p,p+=length),rawSize}))
        try{handle({id:sent.id,data:await unpack({...sent,blocks}),hashChecked:false})}
        catch(e){handle({id:sent.id,error:e.message,code:e.code})}
      })
      else if(sent.result||sent.garments||sent.error!==undefined)resolve({...sent,transferred:transfer??[]})
    },options)
  })
  handle({file:file(bytes),garments})
  return {final:await done,messages}
}

test('a package without compressed data opens without a decompressor',async()=>{
  const {final,messages}=await run(character({states,records:plain,overrides:{face:{Basecolor:path('T_D')}},
    textures:{T_D:{...solid(),payload:{method:0}}}}))
  assert.equal(final.result.states.face.version,1)
  assert.equal(Object.keys(final.images).length,1)
  assert.ok(messages.every(message=>message.id===undefined))
  assert.deepEqual(messages[0],{progress:0})
})

test('the worker checks package size before allocating the archive',async()=>{
  let response
  const read=createReader(message=>{response=message})
  await read({file:{size:256e6+1,arrayBuffer:()=>assert.fail('oversized file read')}})
  assert.match(response.error,/256 MB/)
  const prior=Object.getOwnPropertyDescriptor(navigator,'deviceMemory')
  Object.defineProperty(navigator,'deviceMemory',{configurable:true,value:8})
  try{
    await read({file:{size:1024**3+1,arrayBuffer:()=>assert.fail('oversized file read')}})
    assert.match(response.error,/1 GiB/)
  }finally{
    if(prior)Object.defineProperty(navigator,'deviceMemory',prior)
    else delete navigator.deviceMemory
  }
})

test('compressed buffers are unpacked by the page one at a time',async()=>{
  const {final,messages}=await run(character({states,synthesized:{Normal:png(32,32)}}),{unpack:decompress})
  assert.ok(!final.result.cannotAssemble)
  const requests=messages.filter(message=>message.id!==undefined)
  assert.deepEqual(requests.map(r=>r.id),requests.map((_,i)=>i+1))
  assert.ok(requests.length>=2&&requests.every(r=>r.method===3&&r.sizes.length&&r.rawHash.length===32))
})

test('a failing decompressor leaves a report and no character',async()=>{
  const {final}=await run(character({states}),{unpack:()=>{throw Error('broken')}})
  assert.match(final.result.cannotAssemble,/Decompression failed · broken/)
  assert.ok(final.result.cannotAssemble.length<=300)
})

// One buffer through the Worker's request, with the answer of the page.
async function verified(raw,expected,answer,options={}){
  let handle,sent
  const read=async(bytes,{decompress})=>{
    const out=await decompress({method:3,compressor:8,rawSize:raw.length,rawHash:expected,
      blocks:[{data:new Uint8Array(1),rawSize:raw.length}]})
    return {result:{report:[],warnings:[],cannotAssemble:null,slots:{},checked:out.hashChecked},images:{}}
  }
  await new Promise(resolve=>{
    handle=createReader(message=>{
      if(message.id!==undefined)queueMicrotask(()=>handle({id:message.id,...answer}))
      else if(message.progress===undefined){sent=message;resolve()}
    },{read,...options})
    handle({file:file(new Uint8Array(1))})
  })
  return sent
}

test('a whole buffer is verified with BLAKE3, all 32 bytes of it',async()=>{
  const raw=Uint8Array.from({length:3000},(_,i)=>i%251),expected=blake3(raw)
  assert.equal((await verified(raw,expected,{data:raw})).result.checked,true)
  for(const i of [0,31]){
    const other=expected.slice()
    other[i]^=1
    assert.equal((await verified(raw,other,{data:raw,hashChecked:true})).error,'The unpacked data does not match its checksum.')
  }
  const changed=raw.slice()
  changed[2999]^=1
  assert.match((await verified(raw,expected,{data:changed})).error,/does not match its checksum/)
})

test('a buffer without its hash keeps the answer of the page',async()=>{
  const raw=new Uint8Array(8)
  const options={hash:()=>assert.fail('There is nothing to compare with.')}
  for(const hashChecked of [false,true])
    assert.equal((await verified(raw,undefined,{data:raw,hashChecked},options)).result.checked,hashChecked)
  assert.equal((await verified(raw,new Uint8Array(32),{error:'broken'},options)).error,'broken')
})

test('the report says which payloads were verified',async()=>{
  const rows=async unpack=>(await run(character({states}),{unpack,options:{hash:raw=>unpack.hash(raw)}})).final.result.report
  const state=list=>list.find(row=>row.part==='face state')
  assert.equal(state(await rows(Object.assign(input=>decompress(input),{hash:rawHash}))).deviation,undefined)
  const wrong=Object.assign(input=>decompress(input),{hash:()=>new Uint8Array(32)})
  assert.match(state(await rows(wrong)).reason,/does not match its checksum/)
})

test('only the maps of the project are sent',async()=>{
  const {final}=await run(character({states,records:plain,
    synthesized:{Normal:png(32,32),Cavity:png(32,32),Body_Basecolor:png(32,32),Chest_Basecolor:png(32,32)},
    overrides:{face:{Basecolor:path('T_D'),Basecolor_Animated_CM1:path('T_N')}},
    textures:{T_D:solid(),T_N:solid()}}))
  assert.deepEqual(Object.keys(final.images),[final.result.slots.Basecolor.texture])
  assert.deepEqual(Object.keys(final.result.synthesized),['Normal'])
  const off=await run(character({states,records:plain,enabled:false,overrides:{face:{Basecolor:path('T_D')}},textures:{T_D:solid()}}))
  assert.deepEqual(off.final.images,{})
})

test('the rows and warnings which go back are capped',async()=>{
  const long='x'.repeat(5000)
  const read=async()=>({result:{report:Array(500).fill({part:long}),warnings:Array(500).fill(long),
    cannotAssemble:long,slots:{}},images:{}})
  const {final}=await run(new Uint8Array(1),{options:{read}})
  const {report,warnings,cannotAssemble}=final.result
  assert.deepEqual([report.length,warnings.length],[200,200])
  assert.deepEqual([report[0].part.length,warnings[0].length,cannotAssemble.length],[300,300,300])
})

test('a package of another kind keeps the words of the reader',async()=>{
  const {final}=await run(character({info:{assetType:'Groom',details:{}}}))
  assert.equal(final.error,'Unsupported or damaged MetaHuman package · hair packages are not supported')
  const outfit=archive({'Hero.uasset':characterAsset()},manifest({assetType:'OutfitClothing'}))
  assert.equal((await run(outfit)).final.error,
    'Unsupported or damaged MetaHuman package · clothing packages are not supported')
})

test('the given encoder gets every map and the progress is counted',async()=>{
  const read=async(bytes,{encode})=>{
    const images={}
    for(const entry of ['a','b'])images[entry]=await encode({entry})
    return {result:{report:[],warnings:[],cannotAssemble:null,slots:{Basecolor:{texture:'b'}}},images}
  }
  const {final,messages}=await run(new Uint8Array(1),{options:{read,encode:async({entry})=>({bytes:new Uint8Array([entry.length])})}})
  assert.deepEqual(messages.filter(m=>m.progress!==undefined).map(m=>m.progress),[0,1,2])
  assert.deepEqual(Object.keys(final.images),['b'])
})

test('running out of memory asks to close other projects',async()=>{
  const read=async()=>{throw new RangeError('Array buffer allocation failed')}
  const {final}=await run(new Uint8Array(1),{options:{read}})
  assert.equal(final.error,'Could not read this package. Close other projects and try again.')
})

// A canvas whose PNG size is bytesPerPixel for every pixel.
function fakeCanvas(bytesPerPixel){
  const made=[]
  class Canvas{
    constructor(width,height){this.width=width;this.height=height;made.push(this)}
    getContext(){return {putImageData:image=>{this.put=image;this.drawn=true},
      drawImage:(source,x,y,w,h)=>{this.drawn=source.drawn&&w===this.width&&h===this.height}}}
    async convertToBlob(){
      // An empty canvas would give a valid PNG of nothing.
      assert.ok(this.drawn,'the canvas is empty')
      const size=this.width*this.height*bytesPerPixel
      return {size,arrayBuffer:async()=>new ArrayBuffer(4)}
    }
  }
  class Pixels{constructor(data,width,height){Object.assign(this,{data,width,height})}}
  return {Canvas,Pixels,made}
}
const image=(width,height,alpha=255)=>{
  const data=new Uint8Array(4*width*height).fill(255)
  data[3]=alpha
  return {data,width,height}
}

test('a map is stored opaque and at most 4K',async()=>{
  const canvas=fakeCanvas(1),input=image(8192,32,128)
  const out=await canvasMap(input,canvas)
  assert.deepEqual([out.width,out.height,out.alpha],[4096,16,true])
  assert.equal(out.deviation,'reduced from 8192×32 to 4096×16')
  assert.equal(input.data[3],255)
  assert.ok(canvas.made.every(c=>c.width===1&&c.height===1))
  const same=await canvasMap(image(32,32),fakeCanvas(1))
  assert.deepEqual([same.width,same.alpha,same.deviation],[32,false,undefined])
})

test('a PNG above 40 MB is made at half the size',async()=>{
  const out=await canvasMap(image(64,64),fakeCanvas(20000))
  assert.deepEqual([out.width,out.height],[32,32])
  assert.match(out.deviation,/^reduced from 64×64 to 32×32 to keep the file under 40 MB$/)
})

const garments=[{slot:'Outfits',item:'/Game/Clothing/WI_Shirt.WI_Shirt'}]
const encode=async()=>({bytes:new Uint8Array(2),width:1,height:1})
const noCharacter=()=>assert.fail('The character is not read again.')

test('the clothing is read on its own request and its arrays are moved to the page',async()=>{
  const wide=new Float32Array([9,1,2,9]),whole=new Uint8Array([1,2])
  let asked
  const clothes=async(pkg,items,tools)=>{
    asked={pkg,items,tools}
    await tools.encode({})
    return [{...items[0],used:[],clothing:{positions:wide.subarray(1,3),maps:{orm:{bytes:whole}}}}]
  }
  const {final,messages}=await run(character({states}),{garments,
    options:{read:noCharacter,clothes,encode}})
  assert.deepEqual(asked.items,garments)
  assert.ok(asked.pkg.read&&asked.tools.hash&&asked.tools.decompress)
  assert.deepEqual(messages.filter(message=>message.progress!==undefined).map(message=>message.progress),[0,1])
  const [{clothing}]=final.garments
  assert.deepEqual([...clothing.positions],[1,2])
  // A view of a larger buffer is sent as its own copy.
  assert.equal(clothing.positions.buffer.byteLength,8)
  assert.equal(final.transferred.length,2)
  assert.equal(wide.buffer.byteLength,16)
})

test('a clothing request which fails says why',async()=>{
  const failing=async(clothes,options={encode})=>
    (await run(character({states}),{garments,options:{read:noCharacter,clothes,...options}})).final
  assert.equal((await failing(async()=>[],{encode:undefined})).error,'This browser cannot prepare the garment maps.')
  const memory=async()=>{throw new RangeError('Array buffer allocation failed')}
  assert.equal((await failing(memory)).error,'Could not read this package. Close other projects and try again.')
})

test('the clothing request has its buffers unpacked by the page and verified',async()=>{
  const raw=Uint8Array.from({length:3000},(_,i)=>i%251)
  const clothes=async(pkg,items,{decompress})=>{
    const out=await decompress({method:3,compressor:8,rawSize:raw.length,rawHash:blake3(raw),
      blocks:[{data:new Uint8Array(1),rawSize:raw.length}]})
    return [{...items[0],checked:out.hashChecked}]
  }
  const answered=unpack=>run(character({states}),{unpack,garments,options:{read:noCharacter,clothes,encode}})
  const {final,messages}=await answered(()=>raw.slice())
  assert.equal(final.garments[0].checked,true)
  assert.equal(messages.filter(message=>message.id!==undefined).length,1)
  assert.equal((await answered(()=>new Uint8Array(raw.length))).final.error,
    'The unpacked data does not match its checksum.')
})

test('the first request lists the clothing and reads none of it',async()=>{
  const read=async()=>({result:{report:[],warnings:[],cannotAssemble:null,slots:{},garmentItems:garments},images:{}})
  const {final}=await run(new Uint8Array(1),{options:{read,clothes:()=>assert.fail('Read with the character.')}})
  assert.deepEqual(final.result.garmentItems,garments)
})

const hairItem='/Game/Characters/Hero/Hero/WI_Long.WI_Long'
// One request for the hair, with the answer and what was moved to the page.
async function hairRequest(hair,options){
  let handle
  return new Promise(resolve=>{
    handle=createReader((message,transfer)=>{
      const sent=structuredClone(message,{transfer:transfer??[]})
      if(sent.hair||sent.error!==undefined)resolve({...sent,transferred:transfer??[]})
    },{read:noCharacter,hair,...options})
    handle({file:file(character({states})),hair:{item:hairItem,target:new Float32Array(3),scale:2}})
  })
}
const madeHair=bytes=>({
  files:(pkg,item)=>({pkg:!!pkg.locate,item,used:['Hero/A.uasset']}),
  read:async(files,{target,scale,decompress,hash})=>{
    assert.deepEqual([files.pkg,files.item,target.length,scale,typeof decompress,typeof hash],
      [true,hairItem,3,2,'function','function'])
    return {bytes,strands:2,points:4,loose:1}
  }
})

test('the hair is read on its own request and its bytes are moved to the page',async()=>{
  const bytes=Uint8Array.of(1,2,3)
  const final=await hairRequest(madeHair(bytes),{encode})
  assert.deepEqual(final.hair,{bytes:Uint8Array.of(1,2,3),strands:2,points:4,loose:1,used:['Hero/A.uasset']})
  assert.equal(final.transferred.length,1)
  assert.equal(bytes.byteLength,0)
})

test('a hair request works without a canvas encoder',async()=>{
  const final=await hairRequest(madeHair(new Uint8Array(1)),{encode:undefined})
  assert.equal(final.hair.strands,2)
})

test('a hair request which fails says why',async()=>{
  const failing=error=>hairRequest({files:()=>({used:[]}),read:async()=>{throw error}},{encode})
  assert.equal((await failing(Error('This is not a wardrobe item.'))).error,'This is not a wardrobe item.')
  assert.equal((await failing(new RangeError('Array buffer allocation failed'))).error,
    'Could not read this package. Close other projects and try again.')
  // The real reader refuses an item which the package does not have.
  assert.equal((await hairRequest(undefined,{encode})).error,
    'This is a reference to Unreal content which is not in the package.')
})

test('the first request lists the hair item and reads none of it',async()=>{
  const read=async()=>({result:{report:[],warnings:[],cannotAssemble:null,slots:{},hairItem},images:{}})
  const {final}=await run(new Uint8Array(1),{options:{read,
    hair:{files:()=>assert.fail('Read with the character.'),read:()=>assert.fail('Read with the character.')}}})
  assert.equal(final.result.hairItem,hairItem)
})
