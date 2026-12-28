// The clothing of a character package added to the open project. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'

// The project store is an in-memory stand-in.
const assets=new Map()
globalThis.indexedDB={open(){
  const request={result:{transaction(){
    const tx={objectStore:()=>({
      get:key=>({result:assets.get(key)}),
      put:(value,key)=>{assets.set(key,new Uint8Array(value).slice());return {}}
    })}
    queueMicrotask(()=>tx.oncomplete?.())
    return tx
  }}}
  queueMicrotask(()=>request.onsuccess())
  return request
}}
// Stand in for the generated tables and the body poser, which need the private
// character pack.
const tables=`const empty=new Proxy(function(){},{
  get:(_,key)=>key===Symbol.iterator?function*(){}:key===Symbol.toPrimitive?()=>0:key==='length'?0:empty,
  apply:()=>empty})
export default new Proxy({textiles:[],'Addons/stockings/contact.txt':''},{get:(t,key)=>t[key]??empty})`
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?tables:
    url.endsWith('/posing/decode-solver.js')?
      'export const decodeSolver=()=>({drivers:[],twists:[],count:0,rows:0,columns:0})':
    url.endsWith('/posing/index.js')?
      'export const createPoser=()=>()=>{throw Error("No poser")},loadPoseSkin=()=>{},createBindCleanup=()=>{}':null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {addMetaHumanClothing}=await import('../../src/app/metahuman-outfit.js')
const {bundle,garmentMapFiles,normalizeProject,readProject,saveAsset}=await import('../../src/app/storage.js')
const {project}=await import('../../src/app/models.js')
const {resetPoint,restoreTab}=await import('../../src/app/reset.js')
const {addGarment,createWardrobe,normalizeWardrobe,packWardrobe}=await import('../../src/clothing/wardrobe.js')
const {underLayer}=await import('../../src/clothing/definitions.js')
hooks.deregister()

function png(mark,size=32){
  const bytes=new Uint8Array(size),view=new DataView(bytes.buffer)
  ;[0x89504e47,0x0d0a1a0a,13,0x49484452,1,1].forEach((word,i)=>view.setUint32(4*i,word))
  bytes[24]=mark
  return bytes
}

const square=z=>[0,0,z, .1,0,z, .1,.1,z, 0,.1,z]
const itemPath=name=>'/Game/Hero/'+name+'.'+name
// An entry of readCharacterClothing.
const entry=(name,mark,slot=name)=>({item:itemPath(name),slot,used:['Clothing/'+name+'.uasset'],clothing:{
  name,
  garment:{meshVertex:Uint32Array.of(0,1,2,3),triangles:Uint32Array.of(0,1,2, 0,2,3),
    uv:Float32Array.of(0,0, 1,0, 1,1, 0,1),
    skin:{influences:1,indices:new Uint16Array(4),weights:new Float32Array(4).fill(1)}},
  skeleton:[{name:'root'}],body:{positions:new Float32Array(3)},head:null,bodyMask:null,
  maps:{baseColor:{colorSpace:'srgb',image:{bytes:png(mark+1)}},normal:{colorSpace:'linear',image:{bytes:png(mark+2)}},
    orm:{colorSpace:'linear',image:{bytes:png(mark+3)}}},
  material:{twoSided:true},report:[{part:'outfit',read:'read',use:'applied',source:itemPath(name)}]
}})
const three=()=>[entry('Shirt',0,'Outfits'),entry('Trousers',10,'Legs'),entry('Shoes',20,'Feet')]
const categories={Shirt:'top',Trousers:'bottom',Shoes:'none'}
const fitted=(name,mark=0)=>({positions:Float32Array.from(square(.01+mark/1e4)),
  skin:{joints:['root'],bindJoints:[0,0,0],influences:1,indices:new Uint16Array(4),weights:new Float32Array(4).fill(1)},
  measured:{unpaired:0},mask:name==='Trousers'?{hidden:{count:4,bits:'Dw=='}}:{},category:categories[name]??'none'})

const row=(part,read,use,source,reason)=>({part,read,use,source,...reason&&{reason}})
// The report of the import of the character.
const imported=()=>({version:1,name:'Hero',engineVersion:'5.6',rows:[
  row('settings','read','applied','character'),
  ...['Shirt','Trousers','Shoes'].map((name,i)=>row(['Outfits','Legs','Feet'][i],'unread','not-applied',itemPath(name),
    'Items stored in the package are not read.')),
  row('packaged clothing','unread','not-applied','package','Clothing inside the package is not read.'),
  row('Clothing/Shirt.uasset','unread','not-applied','package','The file is not read.'),
  row('Clothing/other.uasset','unread','not-applied','package','The file is not read.')]})

// The editor during the import: it runs in a task, so edit would do nothing.
function editor(){
  const ctx={loading:true,
    s:{engine:'epic',look:{clothing:false,shade:'clay',outer:'warmup'},attachments:{body:{id:'a'.repeat(64),name:'body.dna'}},
      metahumanReport:imported()},
    model:{restPositions:Float32Array.from(square(0)),skin:{}},
    body:{jointNames:['root'],triangles:Uint32Array.of(0,1,2, 0,2,3)},
    origin:{state:null},undo:[],recovered:0,calls:[],
    edit:()=>assert.fail('edit'),remember:()=>assert.fail('remember'),
    draw(fit){this.calls.push('draw '+fit)},panel(){this.calls.push('panel')},repaint(){this.calls.push('repaint')},
    files:{recovery:{changed:()=>ctx.recovered++}}}
  return ctx
}

function tools(changes){
  const stored=new Map()
  return {stored,
    fit:async clothing=>{
      assert.deepEqual([clothing.body,clothing.head],[null,null])
      return fitted(clothing.name,clothing.name.length)
    },
    headVertices:async()=>0,
    template:async()=>({count:4}),
    save:async bytes=>{
      const id=createHash('sha256').update(bytes).digest('hex')
      stored.set(id,bytes)
      return {id}
    },
    read:async id=>stored.get(id),
    mapFiles:garmentMapFiles,
    resetPoint:async state=>resetPoint(state),
    ...changes}
}
const add=(ctx,garments=three(),deps=tools(),options)=>addMetaHumanClothing(ctx,garments,{deps,...options})
const worn=ctx=>(ctx.s.wardrobe?.items??[]).filter(item=>item.visible).map(item=>item.name).sort()
const rowsOf=(report,name)=>report.rows.filter(item=>item.source===itemPath(name))

test('three garments are worn together, without an Undo step, and the report tells it',async()=>{
  const ctx=editor(),deps=tools()
  let applied=0
  const report=await add(ctx,three(),deps,{onApply:()=>applied++})
  assert.equal(applied,1)
  assert.equal(report,ctx.s.metahumanReport)
  assert.deepEqual(worn(ctx),['Shirt','Shoes','Trousers'])
  assert.deepEqual(Object.fromEntries(ctx.s.wardrobe.items.map(item=>[item.name,item.baseCoverage])),
    {Shirt:'top',Trousers:'bottom',Shoes:undefined})
  assert.deepEqual(underLayer({clothing:true},ctx.s.wardrobe.items).hiddenSkin,[{count:4,bits:'Dw=='}])
  assert.deepEqual(ctx.s.look,{clothing:true,shade:'studio',outer:'none'})
  assert.equal(ctx.s.attachments.metahumanClothingBody,ctx.s.attachments.body)
  assert.deepEqual(ctx.calls,['draw false','panel','repaint'])
  assert.equal(ctx.undo.length,0)
  assert.equal(ctx.recovered,1)
  assert.deepEqual(ctx.origin.state.wardrobe,ctx.s.wardrobe)
  assert.ok(normalizeWardrobe(packWardrobe(ctx.s.wardrobe)))

  assert.ok(!report.rows.some(item=>item.part==='packaged clothing'||item.part==='Clothing/Shirt.uasset'))
  assert.ok(report.rows.some(item=>item.part==='Clothing/other.uasset'))
  assert.deepEqual(report.rows[0],imported().rows[0])
  assert.deepEqual(rowsOf(report,'Shirt').map(item=>item.part),['outfit','metalness','outer layer'])
  assert.ok(!report.rows.some(item=>item.reason==='Items stored in the package are not read.'))
  assert.ok(!report.rows.some(item=>/No skin could be hidden/.test(item.reason)))

  // Wearing them again replaces them.
  await add(ctx,three(),deps)
  assert.equal(ctx.s.wardrobe.items.length,3)
  assert.equal(rowsOf(ctx.s.metahumanReport,'Shirt').filter(item=>item.part==='outfit').length,1)
  assert.ok(rowsOf(ctx.s.metahumanReport,'Shirt').some(item=>item.part==='replaced layer'))
})

test('a garment which was not read, or cannot be worn, costs only itself',async()=>{
  const ctx=editor(),garments=three()
  garments[0]={item:itemPath('Shirt'),slot:'Outfits',reason:'Only outfit items are read.'}
  const base=tools()
  const report=await add(ctx,garments,{...base,fit:async clothing=>{
    if(clothing.name==='Shoes')throw Error('made for another body')
    return base.fit(clothing)
  }})
  assert.deepEqual(worn(ctx),['Trousers'])
  assert.deepEqual(rowsOf(report,'Shirt'),[row('Outfits','unread','not-applied',itemPath('Shirt'),'Only outfit items are read.')])
  assert.deepEqual(rowsOf(report,'Shoes'),
    [row('Feet','read','not-applied',itemPath('Shoes'),'The garment could not be worn: made for another body')])
  assert.ok(report.rows.some(item=>item.part==='packaged clothing'))
})

test('a garment beyond the map limit of a project is left out, the others stay',async()=>{
  const ctx=editor()
  const garments=Array.from({length:5},(_,i)=>entry('Shirt'+i,10*i))
  const report=await add(ctx,garments)
  assert.equal(ctx.s.wardrobe.items.length,4)
  assert.match(rowsOf(report,'Shirt4')[0].reason,/12 stored garment maps/)
})

test('a skipped import at any wait leaves only the report',async()=>{
  const places=['headVertices','template','Preparing the character…','fit','Building the garment…','Storing the maps…',
    'save','Wearing the garment…','mapFiles']
  for(const place of places){
    const ctx=editor(),stop=new AbortController(),before=structuredClone(ctx.s)
    let reached=0
    const at=name=>{
      // The second time, when the first garment is done.
      if(name===place&&++reached===(['headVertices','template'].includes(place)?1:2))stop.abort()
    }
    const base=tools(),garments=three()
    garments[0].clothing.bodyMask={width:1}
    const deps={...base,
      headVertices:async()=>{at('headVertices');return 0},
      template:async()=>{at('template');return {count:4}},
      fit:async clothing=>{at('fit');return base.fit(clothing)},
      save:async bytes=>{at('save');return base.save(bytes)},
      mapFiles:async(...args)=>{await garmentMapFiles(...args);at('mapFiles')}}
    const report=await add(ctx,garments,deps,{signal:stop.signal,onProgress:at,onApply:()=>assert.fail('applied')})
    assert.ok(stop.signal.aborted,place)
    assert.deepEqual({...ctx.s,metahumanReport:undefined},{...before,metahumanReport:undefined},place)
    assert.equal(rowsOf(report,'Shoes')[0].reason,'The import of clothing was cancelled.',place)
    assert.ok(report.rows.some(item=>item.part==='Clothing/Shirt.uasset'),place)
    assert.equal(ctx.recovered,1,place)
    assert.deepEqual(ctx.calls,[],place)
  }
})

test('another project or body during the import is left alone',async()=>{
  const moved=editor(),start=moved.s,base=tools()
  const other={engine:'epic'}
  const report=await add(moved,three(),{...base,fit:async clothing=>{moved.s=other;return base.fit(clothing)}})
  assert.equal(report,start.metahumanReport)
  assert.deepEqual(other,{engine:'epic'})
  assert.deepEqual(start.metahumanReport,imported())
  assert.equal(start.wardrobe,undefined)
  assert.equal(moved.recovered,0)

  const body=editor(),again=tools()
  await add(body,three(),{...again,fit:async clothing=>{body.body={...body.body};return again.fit(clothing)}})
  assert.equal(body.s.wardrobe,undefined)
  assert.match(rowsOf(body.s.metahumanReport,'Shirt')[0].reason,/open project changed/)
})

test('a failed draw puts all four parts of the project back',async()=>{
  const ctx=editor(),before=structuredClone(ctx.s),kept={...ctx.s}
  ctx.draw=function(){
    if(this.s.wardrobe)throw Error('lost context')
    this.calls.push('restored')
  }
  const report=await add(ctx)
  for(const key of ['look','attachments'])assert.equal(ctx.s[key],kept[key])
  assert.ok(!Object.hasOwn(ctx.s,'wardrobe'))
  assert.deepEqual({...ctx.s,metahumanReport:before.metahumanReport},before)
  assert.equal(rowsOf(report,'Shirt')[0].reason,'The garment could not be worn: lost context')
  assert.ok(report.rows.some(item=>item.part==='Clothing/Shirt.uasset'))
  assert.ok(ctx.calls.includes('restored'))
  assert.equal(ctx.origin.state.wardrobe,undefined)
})

test('what was in the wardrobe stays, and Reset keeps the clothing of the package',async()=>{
  const ctx=editor()
  ctx.s.wardrobe=createWardrobe()
  addGarment(ctx.s.wardrobe,'jacket',{name:'Jacket'})
  await add(ctx)
  assert.deepEqual(worn(ctx),['Jacket','Shirt','Shoes','Trousers'])
  const changed=structuredClone(ctx.s)
  changed.wardrobe.items=[]
  const restored=restoreTab(changed,ctx.origin.state,'Clothing')
  assert.equal(restored.wardrobe.items.length,4)
})

test('two garments of one name and mesh stay two, and wearing them again replaces both',async()=>{
  const ctx=editor(),deps=tools()
  const red={...entry('Shirt',10),item:'/Game/Hero/Red/Shirt.Shirt'}
  const garments=[entry('Shirt',0),red]
  const maps=()=>ctx.s.wardrobe.items.map(item=>item.regions.whole.material.colorMap).sort()
  await add(ctx,garments,deps)
  assert.deepEqual(worn(ctx),['Shirt','Shirt'])
  assert.equal(new Set(maps()).size,2)
  const before=maps(),ids=ctx.s.wardrobe.items.map(item=>item.id).sort()
  await add(ctx,garments,deps)
  assert.deepEqual(maps(),before)
  assert.deepEqual(ctx.s.wardrobe.items.map(item=>item.id).sort(),ids)
})

test('a character without packaged clothing is left as it is',async()=>{
  const ctx=editor(),before=structuredClone(ctx.s),kept=ctx.s.metahumanReport
  assert.equal(await add(ctx,[]),kept)
  assert.deepEqual(ctx.s,before)
  assert.equal(ctx.recovered,0)
  assert.equal(ctx.origin.state,null)
})

test('a project with worn clothing is saved and read back without the source package',async()=>{
  const ctx=editor()
  const body=await saveAsset(new TextEncoder().encode('synthetic body'),'body.dna')
  ctx.s={...project('asian'),attachments:{body},metahumanReport:imported()}
  // Skinned to the joint of the fit, stored in the stores of the app.
  await add(ctx,three(),tools({save:saveAsset,read:async id=>assets.get(id)}))
  assert.equal(ctx.s.wardrobe.items.length,3)
  const archive=await bundle(ctx.s)
  assets.clear()
  const restored=await readProject(archive)
  assert.deepEqual(restored.wardrobe.items,normalizeWardrobe(packWardrobe(ctx.s.wardrobe)).items)
  assert.deepEqual(restored.attachments.metahumanClothingBody,body)
  assert.deepEqual(restored.metahumanReport,ctx.s.metahumanReport)
  // Three maps of each garment, and the body.
  assert.equal(assets.size,10)
})

test('the slot of the source body is one a saved project may have, without the body',()=>{
  const file={id:'b'.repeat(64),name:'body.dna'}
  const saved=normalizeProject({engine:'epic',preset:'neutral',attachments:{metahumanClothingBody:file}})
  assert.deepEqual(saved.attachments.metahumanClothingBody,file)
  assert.throws(()=>normalizeProject({engine:'epic',preset:'neutral',attachments:{metahumanOther:file}}),/attachment/)
})
