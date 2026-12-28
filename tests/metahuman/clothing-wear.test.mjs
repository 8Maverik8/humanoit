// Wearing a fitted garment on the open character. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'

// Stand in for the generated tables and the body poser, which need the private
// character pack.
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?'export default {textiles:[]}':
    url.endsWith('/posing/index.js')?
      'export const createPoser=()=>()=>{throw Error("No poser")},loadPoseSkin=()=>{},createBindCleanup=()=>{}':null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {wearMetaHumanClothing}=await import('../../src/app/metahuman-clothing.js')
const {garmentMapFiles}=await import('../../src/app/storage.js')
const {readProjectGeometry}=await import('../../src/clothing/project-geometry.js')
const {addGarment,createWardrobe,normalizeWardrobe,packWardrobe}=await import('../../src/clothing/wardrobe.js')
const {underLayer}=await import('../../src/clothing/definitions.js')
hooks.deregister()

function png(mark,size=32){
  const bytes=new Uint8Array(size),view=new DataView(bytes.buffer)
  ;[0x89504e47,0x0d0a1a0a,13,0x49484452,1,1].forEach((word,i)=>view.setUint32(4*i,word))
  bytes[24]=mark
  return bytes
}
const words=(Type,text)=>Array.from(new Type(Uint8Array.from(Buffer.from(text,'base64')).buffer))

// A square of skin which faces +z and a square of cloth in front of it.
const square=z=>[0,0,z, .1,0,z, .1,.1,z, 0,.1,z]
const clothing=(name='Shirt',mark=0)=>({
  name,
  garment:{meshVertex:Uint32Array.of(0,1,2,7),triangles:Uint32Array.of(0,2,1, 0,3,2),
    uv:Float32Array.of(0,0, 1,0, 1,1, 0,.25),
    skin:{influences:1,indices:new Uint16Array(8),weights:new Float32Array(8).fill(1)}},
  skeleton:[{name:'root'}],
  maps:{baseColor:{colorSpace:'srgb',image:{bytes:png(mark+1)}},normal:{colorSpace:'linear',image:{bytes:png(mark+2)}},
    orm:{colorSpace:'linear',image:{bytes:png(mark+3)}}},
  material:{twoSided:true},report:[{part:'baseColor',read:'read',use:'applied'}],origin:{engineVersion:'5.6'}
})
const fitted=()=>({positions:Float32Array.from(square(.01)),
  skin:{joints:['root'],bindJoints:[0,0,0],influences:1,indices:new Uint16Array(4),weights:new Float32Array(4).fill(1)},
  measured:{unpaired:2,bodyVertices:4},mask:{hidden:{count:4,bits:'Dw=='},restored:1}})

// The editor's edit: it does nothing while loading and keeps one Undo step.
function editor(){
  return {s:{engine:'epic',look:{clothing:false,shade:'clay'}},
    model:{restPositions:Float32Array.from(square(0)),skin:{}},
    body:{jointNames:['root'],triangles:Uint32Array.of(0,1,2, 0,2,3)},
    undo:[],
    edit(write){
      if(this.loading)return
      const before=structuredClone(this.s)
      write(this.s)
      this.undo.push(before)
    }}
}
function tools(changes){
  const stored=new Map()
  return {stored,
    fit:async()=>fitted(),
    headVertices:async()=>0,
    save:async bytes=>{
      const id=createHash('sha256').update(bytes).digest('hex')
      stored.set(id,bytes)
      return {id}
    },
    read:async id=>stored.get(id),
    mapFiles:garmentMapFiles,
    ...changes}
}
const wear=(ctx,deps,options,what=clothing())=>wearMetaHumanClothing(ctx,what,{deps,...options})

test('the garment is worn in one edit, with its own geometry, maps and hidden skin',async()=>{
  const ctx=editor(),deps=tools()
  ctx.s.wardrobe=createWardrobe()
  const top=addGarment(ctx.s.wardrobe,'jacket',{name:'Jacket'})
  let applied=0
  const {id,report}=await wear(ctx,deps,{onApply:()=>applied++})
  assert.equal(applied,1)
  assert.equal(ctx.undo.length,1)
  assert.deepEqual(ctx.s.look,{clothing:true,shade:'studio'})
  const [item,jacket]=ctx.s.wardrobe.items
  assert.deepEqual([item.id,item.name,item.type,item.baseCoverage,ctx.s.wardrobe.selected],
    [id,'Shirt','projectGarment','top',id])
  assert.deepEqual([jacket.id,jacket.visible],[top.id,false])

  const geometry=readProjectGeometry('projectGarment',item.geometry),[part]=geometry.parts
  assert.equal(geometry.version,3)
  assert.deepEqual(part.positions.slice(3,6).map(Math.round),[100,0,10])
  assert.deepEqual(part.uv.map(Math.round),[0,1000, 1000,1000, 1000,0, 0,750])
  // Given clockwise, turned to face away from the skin.
  assert.deepEqual(part.indices,[0,1,2, 0,2,3])
  assert.deepEqual(words(Uint32Array,geometry.skin.meshVertex),[0,1,2,3])
  assert.deepEqual(words(Uint16Array,geometry.skin.weights),Array(4).fill(65535))
  assert.deepEqual(geometry.skin.hidden,{count:4,bits:'Dw=='})

  for(const {material} of Object.values(item.regions)){
    assert.deepEqual([material.shader,material.color,material.roughness,material.mapScale,material.tensionMode],
      ['woven','#ffffff',1,1,false])
    assert.match(material.colorMap,/^asset:[0-9a-f]{64}$/)
    assert.match(material.normalMap,/^asset:[0-9a-f]{64}$/)
    assert.match(material.roughnessMap,/^asset:[0-9a-f]{64}:orm$/)
    assert.equal(material.occlusionMap,material.roughnessMap)
  }
  assert.ok(normalizeWardrobe(packWardrobe(ctx.s.wardrobe)))
  assert.deepEqual(report.map(row=>[row.part,row.source]),[['fit','editor'],['hidden skin','editor'],
    ['metalness','editor'],['hidden tops','editor'],['baseColor',undefined]])
  assert.equal(report.find(row=>row.part==='hidden tops').deviation,'Jacket')
})

test('the same garment replaces itself in place, in one Undo step',async()=>{
  const ctx=editor(),deps=tools()
  const {id}=await wear(ctx,deps)
  addGarment(ctx.s.wardrobe,'skirt',{name:'Skirt'})
  const again=clothing()
  again.maps.normal.colorSpace='srgb'
  again.maps.baseColor.colorSpace='linear'
  const out=await wear(ctx,deps,{},again)
  assert.equal(out.id,id)
  assert.deepEqual(ctx.s.wardrobe.items.map(item=>item.name),['Skirt','Shirt'])
  assert.equal(ctx.undo.length,2)
  const {material}=ctx.s.wardrobe.items[1].regions.cloth
  assert.deepEqual([material.colorMap,material.normalMap],['',''])
  // The reader's row of a map which is left out gives way to the editor's.
  assert.deepEqual(out.report.filter(row=>row.part==='baseColor').map(row=>[row.use,row.source]),[['not-applied','editor']])
  assert.ok(out.report.some(row=>row.part==='replaced layer'))
})

test('what the character cannot take is refused before the Worker',async()=>{
  const cases=[
    [ctx=>{ctx.model=undefined},/Open a character first/],
    [ctx=>{ctx.loading=true},/Another task/],
    [ctx=>{ctx.pending={}},/Another task/],
    [ctx=>{ctx.motion={active:true}},/animation or preview/],
    [ctx=>{ctx.hairPreview={}},/animation or preview/],
    [ctx=>{ctx.clothing={hasDraft:()=>true}},/draft/],
    [ctx=>{ctx.body.jointNames=['other']},/lacks a joint/],
    [ctx=>{ctx.model.skin=undefined},/MetaHuman body/]
  ]
  for(const [change,pattern] of cases){
    const ctx=editor()
    change(ctx)
    let fits=0
    await assert.rejects(wear(ctx,tools({fit:async()=>{fits++;return fitted()}})),pattern)
    assert.equal(fits,0)
  }
})

test('a Cancel or a changed project at any wait leaves the project alone',async()=>{
  const places=['Preparing the character…','fit','Building the garment…','Storing the maps…','save',
    'Wearing the garment…','mapFiles']
  for(const place of places)for(const what of ['cancel','project','body','loading']){
    const ctx=editor(),stop=new AbortController(),start=ctx.s
    let reached=false
    const at=name=>{
      if(name!==place||reached)return
      reached=true
      if(what==='cancel')stop.abort()
      else if(what==='project')ctx.s={...ctx.s}
      else if(what==='body')ctx.model={...ctx.model,restPositions:Float32Array.from(square(.001))}
      else ctx.loading=true
    }
    const base=tools()
    const deps={...base,
      fit:async()=>{at('fit');return fitted()},
      save:async bytes=>{at('save');return base.save(bytes)},
      mapFiles:async(...args)=>{await garmentMapFiles(...args);at('mapFiles')}}
    const failure=await wear(ctx,deps,{signal:stop.signal,onProgress:at,onApply:()=>assert.fail('applied')})
      .then(()=>null,e=>e)
    assert.ok(reached&&failure,place+' '+what)
    if(what==='cancel')assert.equal(failure,stop.signal.reason,place)
    assert.equal(ctx.undo.length,0,place+' '+what)
    assert.equal(start.wardrobe,undefined)
    // Nothing reaches the store before the fit and the geometry are done.
    if(what==='cancel'&&places.indexOf(place)<=places.indexOf('Storing the maps…'))assert.equal(base.stored.size,0,place)
  }
})

test('a winding which already faces away from the skin is kept',async()=>{
  const ctx=editor(),what=clothing()
  what.garment.triangles=Uint32Array.of(0,1,2, 0,2,3)
  await wear(ctx,tools(),{},what)
  assert.deepEqual(ctx.s.wardrobe.items[0].geometry.parts[0].indices,[0,1,2, 0,2,3])
})

test('triangles without area go with their vertices, and only an empty garment is refused',async()=>{
  // Vertex 0 lies on vertex 1 and is used by a flat triangle alone.
  const what=clothing()
  what.garment={meshVertex:Uint32Array.of(9,0,1,2,7),triangles:Uint32Array.of(0,1,2, 1,2,3, 1,3,4),
    uv:Float32Array.of(.5,.5, 0,0, 1,0, 1,1, 0,.25),
    skin:what.garment.skin}
  const five=()=>({...fitted(),positions:Float32Array.from([.1,0,.01, ...square(.01)].map((v,i)=>i<3?[0,0,.01][i]:v)),
    skin:{joints:['root'],bindJoints:[0,0,0],influences:1,indices:new Uint16Array(5),
      weights:Float32Array.of(.5,1,1,1,1)}})
  const ctx=editor()
  const {report}=await wear(ctx,tools({fit:async()=>five()}),{},what)
  const geometry=readProjectGeometry('projectGarment',ctx.s.wardrobe.items[0].geometry),[part]=geometry.parts
  assert.deepEqual(part.indices,[0,1,2, 0,2,3])
  assert.deepEqual(part.positions.slice(0,6).map(Math.round),[0,0,10, 100,0,10])
  assert.deepEqual(part.uv.map(Math.round),[0,1000, 1000,1000, 1000,0, 0,750])
  assert.deepEqual(words(Uint32Array,geometry.skin.meshVertex),[0,1,2,3])
  assert.deepEqual(words(Uint16Array,geometry.skin.weights),Array(4).fill(65535))
  assert.equal(words(Uint16Array,geometry.skin.indices).length,4)
  assert.equal(report.find(row=>row.part==='degenerate triangles').deviation,'1')

  const flat=editor(),deps=tools({fit:async()=>({...fitted(),positions:new Float32Array(12)})})
  await assert.rejects(wear(flat,deps),/no triangles with an area/)
  assert.equal(deps.stored.size,0)
  assert.equal(flat.undo.length,0)
})

test('garments over both halves and the outer layer come off in the same edit',async()=>{
  const ctx=editor(),deps=tools()
  await wear(ctx,deps)
  const [first]=ctx.s.wardrobe.items
  assert.deepEqual(underLayer({clothing:true},ctx.s.wardrobe.items).hiddenSkin,[first.geometry.skin.hidden])
  first.baseCoverage='both'
  first.name='Overall'
  ctx.s.look.outer='warmup'
  const before=structuredClone(ctx.s)
  const {report}=await wear(ctx,deps,{},clothing('Shirt',10))
  assert.equal(ctx.s.look.outer,'none')
  assert.equal(ctx.s.wardrobe.items.find(item=>item.name==='Overall').visible,false)
  assert.equal(report.find(row=>row.part==='hidden outfits').deviation,'Overall')
  assert.ok(report.some(row=>row.part==='outer layer'))
  assert.equal(ctx.undo.length,2)
  assert.deepEqual(ctx.undo[1],before)
})

test('the map limits of a project are kept',async()=>{
  const ctx=editor(),deps=tools()
  for(let i=0;i<4;i++)await wear(ctx,deps,{},clothing('Shirt '+i,10*i))
  const before=ctx.s.wardrobe
  await assert.rejects(wear(ctx,deps,{},clothing('Shirt 4',40)),/12 stored garment maps/)
  assert.equal(ctx.s.wardrobe,before)

  const big=editor()
  await assert.rejects(wear(big,tools({read:async()=>png(0,34e6)})),/project limits/)
  assert.equal(big.undo.length,0)
})

test('a failure after the point of no return keeps the previous project',async()=>{
  const ctx=editor()
  await wear(ctx,tools())
  const before=structuredClone(ctx.s)
  // The editor's own catch: the project of before the edit is put back.
  ctx.edit=write=>{
    const snapshot=structuredClone(ctx.s)
    write(ctx.s)
    ctx.s=snapshot
  }
  await assert.rejects(wear(ctx,tools()),e=>e.shown===true&&e.message==='Could not wear this garment.')
  assert.deepEqual(ctx.s,before)

  const busy=editor()
  await assert.rejects(wear(busy,tools(),{onApply:()=>{busy.loading=true}}),
    e=>!e.shown&&e.message==='Could not wear this garment.')
  assert.equal(busy.s.wardrobe,undefined)
})
