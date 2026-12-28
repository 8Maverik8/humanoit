import test from 'node:test'
import assert from 'node:assert/strict'
import {createReader,canvasMap} from '../../src/metahuman/worker.js'
import {blake3} from '../../src/metahuman/blake3.js'
import {readItemPictures} from '../../src/metahuman/item-pictures.js'
import {character,characterAsset,archive,manifest,body5,face,png,path,decompress,int,rawHash,asset,soft} from './fixture.mjs'

const states={body:body5(),face:face(1)}
const solid=(size=32)=>({width:size,height:size,stored:new Uint8Array(4*size*size).fill(255)})
const plain=records=>records.forEach(record=>{if(record)record.method=0})
const file=bytes=>({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer})

// The page side of the protocol, with the given decompressor.
async function run(bytes,{unpack,options,accept}={}){
  const messages=[]
  let handle
  const done=new Promise(resolve=>{
    handle=createReader((message,transfer)=>{
      // Fails like a real postMessage when the message cannot be sent.
      const sent=structuredClone(message,{transfer:transfer??[]})
      messages.push(sent)
      if(sent.id!==undefined)queueMicrotask(async()=>{
        let p=0
        const blocks=sent.sizes.map(([length,rawSize])=>({data:sent.data.subarray(p,p+=length),rawSize}))
        try{handle({id:sent.id,data:await unpack({...sent,blocks}),hashChecked:false})}
        catch(e){handle({id:sent.id,error:e.message,code:e.code})}
      })
      else if(sent.result||sent.clothing||sent.error!==undefined)resolve({...sent,transferred:transfer??[]})
    // The synthetic packages name their buffers by SHA-256.
    },{hash:rawHash,...options})
  })
  handle({file:file(bytes),accept,decompress:!!unpack})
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

test('compressed data without a decompressor gives its own code',async()=>{
  const {final}=await run(character({states}))
  assert.equal(final.code,'decompressor')
  assert.equal(final.result,undefined)
})

test('compressed buffers are unpacked by the page one at a time',async()=>{
  const {final,messages}=await run(character({states,synthesized:{Normal:png(32,32)}}),{unpack:decompress})
  assert.ok(!final.result.cannotAssemble)
  const requests=messages.filter(message=>message.id!==undefined)
  assert.deepEqual(requests.map(r=>r.id),requests.map((_,i)=>i+1))
  assert.ok(requests.length>=2&&requests.every(r=>r.method===3&&r.sizes.length&&r.rawHash.length===32))
})

test('a missing or failing decompressor for a picture costs only the picture',async()=>{
  const item=asset({exports:[{cls:'MetaHumanWardrobeItem',name:'Item',props:{ThumbnailImage:soft(path('Top'))}}]})
  const bytes=character({states,records:plain,selections:{Outfits:path('WI_Top')},files:{'Hero/WI_Top.uasset':item},
    textures:{Top:{width:2,height:1}}})
  const options={pictures:(data,report,given)=>readItemPictures(data,report,{...given,draw:async()=>'picture'})}
  const made=await run(bytes,{unpack:decompress,options})
  assert.deepEqual(made.final.result.pictures,{[path('WI_Top')]:'picture'})
  assert.deepEqual(made.messages.filter(message=>message.id!==undefined).map(message=>message.optional),[true])
  for(const unpack of [undefined,()=>{throw Error('broken')}]){
    const {final}=await run(bytes,{unpack,options})
    assert.equal(final.code,undefined)
    assert.deepEqual(final.result.pictures,{})
    assert.equal(final.result.states.face.version,1)
  }
  const failed=await run(bytes,{unpack:decompress,options:{pictures:async()=>{throw Error('no')}}})
  assert.ok(failed.final.result&&!failed.final.result.pictures)
})

// Asks for three buffers, as for three pictures.
async function threePictures(unpack){
  let failures=0
  const pictures=async(bytes,report,{decompress})=>{
    const made={}
    for(let i=0;i<3;i++)try{
      await decompress({method:3,compressor:8,rawSize:1,blocks:[{data:new Uint8Array(1),rawSize:1}]})
      made[i]=true
    }catch{failures++}
    return made
  }
  const {final,messages}=await run(character({states,records:plain}),{unpack,options:{pictures}})
  return [messages.filter(message=>message.optional).length,failures,Object.keys(final.result.pictures)]
}

test('a decompressor which is away or busy is not asked for the other pictures',async()=>{
  const busy=()=>{throw Object.assign(Error('busy'),{code:'decompressor'})}
  assert.deepEqual(await threePictures(busy),[1,3,[]])
})

test('a broken buffer costs only its own picture',async()=>{
  let asked=0
  const unpack=()=>{
    if(!asked++)throw Error('broken')
    return Uint8Array.of(1)
  }
  assert.deepEqual(await threePictures(unpack),[3,1,['1','2']])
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
    return {result:{report:[],warnings:[],cannotAssemble:null,synthesized:{},slots:{},checked:out.hashChecked},images:{}}
  }
  await new Promise(resolve=>{
    handle=createReader(message=>{
      if(message.id!==undefined)queueMicrotask(()=>handle({id:message.id,...answer}))
      else if(message.progress===undefined){sent=message;resolve()}
    },{read,...options})
    handle({file:file(new Uint8Array(1)),decompress:true})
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

test('only the maps of the project are sent, with short report lines',async()=>{
  const long='x'.repeat(5000)
  const {final}=await run(character({states,synthesized:{Normal:png(32,32),Cavity:png(32,32)},
    overrides:{face:{Basecolor:path('T_D'),Basecolor_Animated_CM1:path('T_N'),[long]:path('T_D')}},
    textures:{T_D:solid(),T_N:solid()}}),{unpack:decompress})
  assert.deepEqual(Object.keys(final.images),[final.result.slots.Basecolor.texture])
  assert.deepEqual(Object.keys(final.result.synthesized.face),['Normal','Cavity'])
  assert.ok(final.result.report.every(row=>Object.values(row).every(v=>(v?.length??0)<=300)))
  assert.ok(final.result.report.some(row=>row.part.length===300))
})

test('a package of another kind keeps the words of the reader',async()=>{
  const {final}=await run(character({info:{assetType:'Groom',details:{}}}),{unpack:decompress})
  assert.equal(final.error,'Unsupported or damaged MetaHuman package · hair packages are not supported')
})

test('the given encoder gets every map and the progress is counted',async()=>{
  const read=async(bytes,{encode})=>{
    const images={}
    for(const entry of ['a','b'])images[entry]=await encode({entry})
    return {result:{report:[],warnings:[],cannotAssemble:null,synthesized:{},slots:{Basecolor:{texture:'b'}}},images}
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

const both=['Character','OutfitClothing']
const outfit=(files={})=>archive({'Hero.uasset':characterAsset(),...files},manifest({assetType:'OutfitClothing'}))
const refusal='Unsupported or damaged MetaHuman package · clothing packages are not supported'

test('clothing is refused in the old words unless the page accepts it',async()=>{
  const clothing=()=>assert.fail('Clothing was not asked for.')
  for(const accept of [undefined,['Character']])
    assert.equal((await run(outfit(),{accept,unpack:decompress,options:{clothing}})).final.error,refusal)
})

test('clothing comes back with its buffers moved and its maps counted',async()=>{
  const shared=new Float32Array([1,2,3,4,5,6]),whole=new Uint16Array([7,8])
  let made
  const clothing=async(pkg,{encode})=>{
    assert.deepEqual([pkg.kind,pkg.root],['OutfitClothing','Hero.uasset'])
    const maps=[]
    for(const n of [1,2,3])maps.push(await encode({n}))
    return made={maps,whole,head:shared.subarray(0,2),body:{positions:shared.subarray(2)},none:null,report:[]}
  }
  const {final,messages}=await run(outfit({'Extra.uasset':new Uint8Array(8)}),
    {accept:both,options:{clothing,encode:async({n})=>({bytes:new Uint8Array([n])})}})
  assert.deepEqual(messages.filter(m=>m.progress!==undefined).map(m=>m.progress),[0,1,2,3])
  const {whole:moved,head,body,maps,report}=final.clothing
  assert.deepEqual([[...moved],[...head],[...body.positions],maps.map(m=>m.bytes[0])],[[7,8],[1,2],[3,4,5,6],[1,2,3]])
  // Views of one buffer got their own, and nothing was copied besides them.
  assert.equal(final.transferred.length,6)
  assert.equal(whole.byteLength,0)
  assert.equal(made.head.byteLength,0)
  assert.equal(shared.byteLength,24)
  assert.deepEqual(report,[{part:'other assets',read:'unread',use:'not-applied',source:'Extra.uasset',reason:'1 further assets are not read.'}])
})

test('clothing without a decompressor gives its own code',async()=>{
  const needs=(input,{decompress})=>decompress({method:3,compressor:3,rawSize:1,blocks:[{data:new Uint8Array(1),rawSize:1}]})
  // The reader may fail, or go on without the map which it could not unpack.
  for(const clothing of [async(...args)=>needs(...args),async(...args)=>{
    try{await needs(...args)}catch{}
    return {report:[]}
  }]){
    const {final}=await run(outfit(),{accept:both,options:{clothing}})
    assert.deepEqual([final.code,final.clothing],['decompressor',undefined])
  }
})

test('running out of memory on clothing asks to close other projects',async()=>{
  const clothing=async()=>{throw new RangeError('Array buffer allocation failed')}
  const {final}=await run(outfit(),{accept:both,options:{clothing}})
  assert.equal(final.error,'Could not read this package. Close other projects and try again.')
})

test('a character is read the same when clothing is accepted too',async()=>{
  const bytes=character({states})
  const clothing=()=>assert.fail('This is not clothing.')
  const plain=await run(bytes,{unpack:decompress})
  const asked=await run(bytes,{accept:both,unpack:decompress,options:{clothing}})
  assert.deepEqual(asked.messages,plain.messages)
  assert.ok(plain.final.result)
})

test('the chest map goes back only when the body colour is made from the tone',async()=>{
  const synthesized={Body_Basecolor:png(32,32),Chest_Basecolor:png(32,32)}
  const made=await run(character({states,synthesized}),{unpack:decompress})
  assert.deepEqual(Object.keys(made.final.result.synthesized.body),['Body_Basecolor','Chest_Basecolor'])
  const own=await run(character({states,synthesized,overrides:{body:{Body_Basecolor:path('T_D')}},
    textures:{T_D:solid()}}),{unpack:decompress})
  assert.deepEqual(Object.keys(own.final.result.synthesized.body),['Body_Basecolor'])
})

test('the body colour is baked from the maps of the package and its buffers are moved',async()=>{
  const messages=[]
  const colour={data:Uint8Array.of(9,9,9,255),width:1,height:1,channels:4,depth:8}
  const handle=createReader((message,transfer)=>messages.push({...message,transfer}),{decodePng:async()=>colour})
  await handle({bake:'body',tone:{gain:1,offset:1,unit:.01,radius:1,hardness:0},numbers:{bias:[1,1,1],gain:[1,1,1]},
    images:{face:png(1,1),body:png(1,1),chest:png(1,1)},names:{},decompress:false})
  const done=messages.at(-1)
  assert.deepEqual(messages.slice(0,-1).map(message=>message.progress),[1,2])
  assert.deepEqual([Object.keys(done.baked),done.used,done.transfer.length],
    [['mapFaceBaseColor','mapBodyBaseColor'],[],2])
})

const dressed=()=>character({states,records:plain,selections:{Outfits:path('WI_Top')}})

test('a character comes with one entry for each item of its clothing, and moves their buffers',async()=>{
  const made=new Float32Array([1,2,3])
  const clothes=async(pkg,wanted)=>wanted.map(({slot,item})=>({item,slot,used:[],clothing:{positions:made}}))
  const {final}=await run(dressed(),{unpack:decompress,options:{clothes}})
  assert.deepEqual(Object.keys(final).filter(key=>key!=='transferred'),['result','images','garments'])
  assert.ok(!('garmentItems' in final.result))
  assert.deepEqual([final.garments.length,final.garments[0].item],[1,path('WI_Top')])
  assert.deepEqual([...final.garments[0].clothing.positions],[1,2,3])
  // Moved to the page, not copied.
  assert.equal(made.length,0)
})

test('a character without clothing gives an empty list and reads none',async()=>{
  let called=false
  const {final}=await run(character({states,records:plain}),{options:{clothes:async()=>{called=true}}})
  assert.deepEqual(final.garments,[])
  assert.ok(!('garmentItems' in final.result))
  assert.equal(called,false)
})

test('clothing which cannot be read at all costs the character nothing',async()=>{
  for(const [error,reason] of [[Error('no clothes'),'no clothes'],[new RangeError('full'),/Could not read/]]){
    const {final}=await run(dressed(),{options:{clothes:async()=>{throw error}}})
    assert.equal(final.result.states.face.version,1)
    assert.equal(final.garments[0].item,path('WI_Top'))
    assert.match(final.garments[0].reason,new RegExp(reason))
  }
})

test('the refusal of a busy or missing decompressor keeps its reason and code for every buffer',async()=>{
  const clothes=async(pkg,wanted,{decompress})=>{
    const seen=[]
    for(let i=0;i<2;i++)try{
      await decompress({method:3,compressor:8,rawSize:1,blocks:[{data:new Uint8Array(1),rawSize:1}]})
    }catch(e){seen.push([e.message,e.code])}
    return wanted.map(item=>({...item,seen}))
  }
  const busy=()=>{throw Object.assign(Error('busy'),{code:'decompressor'})}
  const made=await run(dressed(),{unpack:busy,options:{clothes}})
  assert.deepEqual(made.final.garments[0].seen,[['busy','decompressor'],['busy','decompressor']])
  assert.equal(made.messages.filter(message=>message.optional).length,1)
  const none=await run(dressed(),{options:{clothes}})
  assert.equal(none.final.garments[0].seen[1][1],'decompressor')
})

test('the reader of clothing refuses a package without an outfit',async()=>{
  const {final}=await run(outfit(),{accept:both,unpack:decompress})
  assert.equal(final.error,'Unsupported MetaHuman clothing · expected one outfit, found 0')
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
