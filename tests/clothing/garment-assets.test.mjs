import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate'
import * as T from 'three'

// Synthetic PNG headers only. The project store is an in-memory stand-in.
const rows=new Map()
globalThis.indexedDB={open(){
  const request={result:{transaction(){
    const tx={objectStore:()=>({
      get:key=>({result:rows.get(key)}),
      put:(value,key)=>{rows.set(key,new Uint8Array(value).slice());return {}}
    })}
    queueMicrotask(()=>tx.oncomplete?.())
    return tx
  }}}
  queueMicrotask(()=>request.onsuccess())
  return request
}}
// Stand in for the generated tables, which need the private character pack.
const tables=`const empty=new Proxy(function(){},{
  get:(_,key)=>key===Symbol.iterator?function*(){}:key===Symbol.toPrimitive?()=>0:key==='length'?0:empty,
  apply:()=>empty})
export default new Proxy({textiles:[],'Addons/stockings/contact.txt':''},{get:(t,key)=>t[key]??empty})`
const solver='export const decodeSolver=()=>({drivers:[],twists:[],count:0,rows:0,columns:0})'
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?tables:url.endsWith('/posing/decode-solver.js')?solver:null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {project}=await import('../../src/app/models.js')
const {assemblyProjectFiles,bundle,projectFiles,readProject,saveOutfit}=await import('../../src/app/storage.js')
const {checkPortable}=await import('../../src/clothing/own-skin.js')
const {validate}=await import('../../src/platform/project-file.js')
const {createGarment,createWardrobe,normalizeWardrobe,packWardrobe,wardrobeAssets}=
  await import('../../src/clothing/wardrobe.js')
const {createGarmentMaterial,garmentMapStatus,garmentUniforms,updateGarmentMaterial}=
  await import('../../src/clothing/shader.js')
hooks.deregister()

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function png(width=4096,height=width,size=64,fill=0){
  const bytes=new Uint8Array(size).fill(fill)
  bytes.set([0x89,0x50,0x4e,0x47,13,10,26,10,0,0,0,13,73,72,68,82])
  const view=new DataView(bytes.buffer)
  view.setUint32(16,width);view.setUint32(20,height)
  return bytes
}
const base64=array=>Buffer.from(array.buffer).toString('base64')
const metres=[0,1,0, .1,1,0, 0,1.1,0]
const geometry=()=>({version:3,parts:[{region:'cloth',positions:metres.map(v=>v*1000),indices:[0,1,2]}],
  skin:{version:1,joints:['a'],bindJoints:[0,1,0],influences:1,indices:base64(new Uint16Array(3)),
    weights:base64(new Uint16Array(3).fill(65535))}})
const maps=[png(4096),png(2048),png(2048,2048,64,1)]
const [color,normal,orm]=maps.map(hash)
function state(ids=[color,normal,orm]){
  const item=createGarment('projectGarment',{geometry:geometry()})
  Object.assign(item.regions.whole.material,{colorMap:'asset:'+ids[0],normalMap:'asset:'+ids[1],
    roughnessMap:'asset:'+ids[2]+':orm',occlusionMap:'asset:'+ids[2]+':orm'})
  const s=project('asian')
  s.wardrobe={...createWardrobe(),items:[item],selected:item.id}
  return s
}
function store(list=maps){
  rows.clear()
  for(const bytes of list)rows.set(hash(bytes),bytes)
}

test('the bundle carries each stored map once and reading restores identical bytes',async()=>{
  store()
  const s=state()
  assert.deepEqual(wardrobeAssets(s.wardrobe),[color,normal,orm])
  const archive=await bundle(s)
  const files=unzipSync(archive)
  for(const bytes of maps)assert.deepEqual(files['assets/'+hash(bytes)],bytes)
  assert.equal(await validate(archive,hash),false)
  rows.clear()
  const restored=await readProject(archive)
  for(const bytes of maps)assert.deepEqual(rows.get(hash(bytes)),bytes)
  assert.deepEqual(restored.wardrobe.items[0].regions.whole.material,s.wardrobe.items[0].regions.whole.material)
  const assembly=await assemblyProjectFiles(s,id=>rows.get(id))
  assert.deepEqual(assembly['assets/'+color],maps[0])
  // Snapshots such as assistant recovery hold references, never image bytes.
  assert.ok(JSON.stringify(restored.wardrobe).length<20000)
})

test('a missing, altered, oversized or non-PNG map is refused and nothing is stored',async()=>{
  store()
  const files=unzipSync(await bundle(state()))
  const refuse=async(entries,message)=>{
    rows.clear()
    await assert.rejects(readProject(zipSync(entries)),message)
    assert.equal(rows.size,0)
    await assert.rejects(validate(zipSync(entries),hash),/incomplete or invalid/)
  }
  const missing={...files}
  delete missing['assets/'+orm]
  await refuse(missing,/attachment is incomplete/)
  await refuse({...files,['assets/'+orm]:png(2048)},/attachment is incomplete/)
  // Correct hashes, unacceptable bytes.
  const swapped=async list=>{
    const entries={...await projectFiles(state(list.map(hash)))}
    for(const bytes of list)entries['assets/'+hash(bytes)]=bytes
    return entries
  }
  for(const bad of [new Uint8Array(64),png(4097),png(16,4097),png(16,16,40e6+1)]){
    const list=[bad,maps[1],maps[2]]
    await refuse(await swapped(list),/not a PNG within the project limits/)
    store(list)
    await assert.rejects(bundle(state(list.map(hash))),/not a PNG within the project limits/)
  }
  const heavy=[1,2,3].map(fill=>png(16,16,34e6,fill))
  await refuse(await swapped(heavy),/not a PNG within the project limits/)
  rows.clear()
  await assert.rejects(bundle(state()),/Missing source file/)
})

test('references need a skinned garment, a known slot and at most 4 and 12 maps',()=>{
  const ref='asset:'+color
  const pack=item=>packWardrobe({items:[item],selected:item.id})
  const plain=createGarment('stocking')
  plain.regions.whole.material.colorMap=ref
  assert.throws(()=>pack(plain),/own skin weights/)
  assert.throws(()=>normalizeWardrobe({version:2,items:[plain]}),/own skin weights/)
  const item=state().wardrobe.items[0]
  const saved=normalizeWardrobe(pack(item)).items[0].regions.whole.material
  assert.equal(saved.roughnessMap,'asset:'+orm+':orm')
  Object.assign(item.regions.whole.material,{opacityMap:ref,colorMap:ref+':orm',roughnessMap:ref,normalMap:'asset:abc'})
  const cleaned=normalizeWardrobe(pack(item)).items[0].regions.whole.material
  for(const key of ['opacityMap','colorMap','roughnessMap','normalMap'])assert.equal(cleaned[key],'',key)
  const filled=first=>{
    const g=createGarment('projectGarment',{geometry:geometry()})
    for(let i=0;i<4;i++)g.regions[i<2?'whole':'cloth'].material[i%2?'normalMap':'colorMap']=
      'asset:'+hash(Uint8Array.of(first+i))
    return g
  }
  const crowded=filled(0)
  crowded.regions.whole.material.roughnessMap='asset:'+hash(Uint8Array.of(99))+':orm'
  assert.throws(()=>pack(crowded),/up to 4/)
  const items=[0,4,8,12].map(filled)
  assert.doesNotThrow(()=>packWardrobe({items:items.slice(0,3),selected:items[0].id}))
  assert.throws(()=>packWardrobe({items,selected:items[0].id}),/up to 12/)
})

test('the garment with stored maps leaves the project neither as a file nor to the library',async()=>{
  const s=state()
  assert.throws(()=>checkPortable(s.wardrobe.items),/stays in this project/)
  const refused=/Remove the imported garment from the outfit, or save the project instead/
  await assert.rejects(saveOutfit(s.wardrobe,'thumb',null,'Shirt'),refused)
  // A hidden alternative is part of the saved outfit, so it is refused too.
  const items=[{...s.wardrobe.items[0],visible:false},createGarment('stocking')]
  rows.clear()
  await assert.rejects(saveOutfit({...s.wardrobe,items},'thumb',null,'Stockings'),refused)
  assert.equal(rows.size,0)
})

test('a project without references bundles the same bytes as before',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,0,1)})
  rows.clear()
  // A stocking, so that the code before stored maps can write the same state.
  const item=createGarment('stocking')
  item.id='00000000-0000-4000-8000-000000000001'
  item.regions.whole.material.colorMap='data:image/png;base64,AA=='
  const s=project('asian')
  s.wardrobe={...createWardrobe(),items:[item],selected:item.id}
  const files=await projectFiles(s)
  assert.ok(strFromU8(files['wardrobe.json']).includes('@map:0'))
  // Taken from bundle() of this state with every src module read from commit
  // 933db0b. Hashes the entries, since zip timestamps follow the time zone.
  const written=unzipSync(await bundle(s))
  assert.equal(hash(JSON.stringify(Object.entries(written).map(([name,bytes])=>[name,hash(bytes)]))),
    'ee6d6a2375d3093712cf8664be775670c43c28c67d71ca80a003b766f724a720')
  assert.deepEqual(await assemblyProjectFiles(s),files)
  assert.equal(await validate(zipSync(files),hash),false)
  await assert.rejects(validate(zipSync({...files,'wardrobe.json':strToU8('{')}),hash))
})

test('data maps load up to 512 px, stored maps up to 4096 px with their colour space',async t=>{
  store()
  const images=[],saved=globalThis.Image
  globalThis.Image=class{constructor(){images.push(this)}}
  t.after(()=>{if(saved)globalThis.Image=saved;else delete globalThis.Image})
  const make=material=>createGarmentMaterial({shader:'woven',...material},{type:'projectGarment',region:'whole'})
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  const sent=async image=>{
    while(!image.src)await tick()
    return new Uint8Array(await (await fetch(image.src)).arrayBuffer())
  }
  const load=(image,size)=>{image.naturalWidth=image.naturalHeight=size;image.onload()}
  for(const [size,loads,payload] of [[512,true,'AA=='],[513,false,'AQ==']]){
    const material=make({colorMap:'data:image/png;base64,'+payload})
    load(images.at(-1),size)
    assert.equal(garmentUniforms(material).g_colorMapSet.value,loads,String(size))
    material.dispose()
  }
  for(const [size,loads] of [[4096,true],[4097,false]]){
    const material=make({colorMap:'asset:'+color}),image=images.at(-1)
    assert.deepEqual(await sent(image),maps[0])
    load(image,size)
    const u=garmentUniforms(material)
    assert.equal(u.g_colorMapSet.value,loads,String(size))
    const status=garmentMapStatus(material,'colorMap')
    assert.deepEqual([status.project,status.ready,status.failed],[true,loads,!loads])
    if(loads){
      assert.equal(u.g_colorMap.value.colorSpace,T.SRGBColorSpace)
      assert.equal(u.g_colorMap.value.flipY,true)
    }
    material.dispose()
  }
  const compiled=material=>{
    const shader={...T.ShaderLib.standard,uniforms:{}}
    material.onBeforeCompile(shader)
    return shader.fragmentShader
  }
  for(const [suffix,space] of [[':orm',T.NoColorSpace],[':orm-srgb',T.SRGBColorSpace]]){
    const before=images.length
    const material=make({normalMap:'asset:'+normal,roughnessMap:'asset:'+orm+suffix,occlusionMap:'asset:'+orm+suffix})
    assert.equal(images.length,before+2,'one image serves both ORM slots')
    for(const image of images.slice(before)){await sent(image);load(image,2048)}
    const u=garmentUniforms(material)
    assert.equal(u.g_roughnessMap.value,u.g_occlusionMap.value)
    assert.equal(u.g_roughnessMap.value.colorSpace,space)
    assert.equal(u.g_normalMap.value.colorSpace,T.NoColorSpace)
    const text=compiled(material)
    assert.ok(text.includes('texture2D(g_roughnessMap,mapUV).g'))
    assert.ok(text.includes('texture2D(g_occlusionMap,mapUV).r'))
    material.dispose()
  }
  const ordinary=make({})
  assert.equal(ordinary.defines.CLOTH_ORM,undefined)
  assert.ok(compiled(ordinary).includes('texture2D(g_roughnessMap,mapUV).r'))
  ordinary.dispose()
  const absent=make({colorMap:'asset:'+hash(Uint8Array.of(1))})
  while(!garmentMapStatus(absent,'colorMap').failed)await tick()
  assert.equal(garmentUniforms(absent).g_colorMapSet.value,false)
  absent.dispose()
})

// Images stay pending until a test loads them.
function pendingImages(t){
  const images=[],saved=globalThis.Image
  globalThis.Image=class{constructor(){images.push(this)}}
  t.after(()=>{if(saved)globalThis.Image=saved;else delete globalThis.Image})
  return images
}
const make=id=>createGarmentMaterial({shader:'woven',colorMap:'asset:'+id},{type:'projectGarment',region:'whole'})
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const requested=async image=>{while(!image.src)await tick()}
const load=image=>{image.naturalWidth=image.naturalHeight=16;image.onload()}

test('switching maps A, B, A binds the latest image and ignores the released ones',async t=>{
  store()
  const images=pendingImages(t),material=make(color)
  const swap=id=>updateGarmentMaterial(material,{shader:'woven',colorMap:'asset:'+id},{type:'projectGarment',region:'whole'})
  await requested(images[0])
  swap(normal)
  await requested(images[1])
  swap(color)
  await requested(images[2])
  const u=garmentUniforms(material)
  load(images[2])
  load(images[0])
  load(images[1])
  assert.equal(u.g_colorMap.value.image,images[2])
  assert.equal(u.g_colorMapSet.value,true)
  assert.equal(garmentMapStatus(material,'colorMap','asset:'+color).matches,true)
  material.dispose()
})

test('a material disposed during loading binds nothing and leaves no cached image',async t=>{
  store()
  const images=pendingImages(t),early=make(color),u=garmentUniforms(early)
  early.dispose()
  await tick()
  await tick()
  assert.equal(images[0].src,undefined)
  const late=make(color),v=garmentUniforms(late)
  assert.equal(images.length,2)
  await requested(images[1])
  late.dispose()
  load(images[1])
  assert.equal(u.g_colorMapSet.value,false)
  assert.equal(v.g_colorMapSet.value,false)
  const next=make(color)
  assert.equal(images.length,3)
  next.dispose()
})

test('a failed stored map is read again for the next material',async t=>{
  rows.clear()
  const images=pendingImages(t),first=make(color)
  while(!garmentMapStatus(first,'colorMap').failed)await tick()
  store()
  const second=make(color)
  assert.equal(images.length,2)
  // Releasing the failed holder must not evict the retry.
  first.dispose()
  const third=make(color)
  assert.equal(images.length,2)
  await requested(images[1])
  load(images[1])
  for(const material of [second,third])assert.equal(garmentUniforms(material).g_colorMapSet.value,true)
  second.dispose()
  third.dispose()
})
