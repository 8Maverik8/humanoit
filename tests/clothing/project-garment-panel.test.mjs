import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {addGarment,createWardrobe} from '../../src/clothing/wardrobe.js'
import {templateOptions} from './project-geometry-fixture.mjs'

// Stand in for styles and the data of the private character pack.
const stubs={
  '.css':'',
  '/src/epic/tables.js':'export default {textiles:[]}',
  '/src/posing/solver-data.js':'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]'
}
registerHooks({load(url,ctx,next){
  const stub=Object.keys(stubs).find(end=>url.endsWith(end))
  return stub===undefined?next(url,ctx):{shortCircuit:true,format:'module',source:stubs[stub]}
}})

test('a repeated click on a Library card selects the worn layer without an edit',async()=>{
  const {wearCard,cardPreview}=await import('../../src/clothing/panel.js')
  const {garmentPresets}=await import('../../src/clothing/atelier.js')
  let edits=0
  const selected=[]
  const ctx={s:{look:{}},clothing:{select:(...args)=>selected.push(args),showOutfit(){}},
    edit(write){edits++;write(ctx.s)}}
  const hoodie=garmentPresets.find(p=>p.id==='hoodie')
  wearCard(ctx,hoodie)
  const [item]=ctx.s.wardrobe.items
  wearCard(ctx,hoodie)
  assert.deepEqual([edits,selected,ctx.s.wardrobe.items.length],[1,[[item.id,item.region]],1])
  for(const change of [()=>item.visible=false,()=>ctx.s.look.clothing=false,()=>ctx.s.look.shade='clay']){
    change()
    const count=edits
    wearCard(ctx,hoodie)
    assert.deepEqual([edits,ctx.s.look.clothing,ctx.s.look.shade,item.visible],[count+1,true,'studio',true])
  }
  assert.equal(ctx.s.wardrobe.items.length,1)

  item.visible=false
  const before=structuredClone(ctx.s)
  assert.equal(cardPreview(ctx,'hoodie').items[0].visible,true)
  assert.deepEqual(ctx.s,before)

  const jewel=garmentPresets.find(p=>p.accessory)
  wearCard(ctx,jewel)
  wearCard(ctx,jewel)
  assert.equal(ctx.s.wardrobe.items.length,3)
  // A community package chooses its own ids.
  wearCard(ctx,hoodie)
  wearCard(ctx,{...jewel,id:'hoodie'})
  assert.equal(ctx.s.wardrobe.items.length,4)
})

test('a card prepares hidden and new layers, not shown ones',async()=>{
  const {unprepared}=await import('../../src/clothing/library-prepare.js')
  const items=[{id:'shown'},{id:'hidden'},{id:'new'}]
  assert.deepEqual(unprepared(items,[{id:'shown',visible:true},{id:'hidden',visible:false}]),items.slice(1))
  assert.deepEqual(unprepared(items),items)
})

test('the whole surface garment exposes Fit and a working Studio base selector',async t=>{
  const {clothingPanel}=await import('../../src/clothing/panel.js')
  class Element{
    children=[];dataset={};attrs={};style={}
    classList={add(){},toggle(){}}
    addEventListener(){}
    append(...nodes){this.children.push(...nodes)}
    appendChild(node){this.append(node)}
    add(option){this.append(option)}
    setAttribute(key,value){this.attrs[key]=value}
    getAttribute(key){return this.attrs[key]}
    get textContent(){return this.children.map(c=>c.textContent??c).join('')}
    find(label){
      if(this.attrs['aria-label']===label)return this
      return this.children.map(c=>c.find?.(label)).find(Boolean)
    }
  }
  const el=()=>new Element()
  globalThis.document={createElement:el,createElementNS:el}
  globalThis.Option=class{constructor(label,value){this.textContent=label;this.value=value}}
  t.after(()=>{delete globalThis.document;delete globalThis.Option})
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'projectGarment',templateOptions('projectGarment'))
  const ctx={s:{wardrobe,look:{shade:'studio'}},open:new Map(),clothing:{section:'Fit'},watch(){},
    edit(fn,phase,options){
      assert.equal(phase,'commit')
      assert.equal(options.panel,true)
      fn(ctx.s)
    }}
  const panel=clothingPanel(ctx,null)
  const tabs=panel.find('Garment properties')
  assert.ok(tabs)
  assert.equal(tabs.children.find(b=>b.dataset.id==='Fit').getAttribute('aria-pressed'),'true')
  assert.match(panel.textContent,/follows the fitted body surface/)
  const base=panel.find('Replace Studio base')
  assert.equal(base.value,'none')
  base.value='both'
  base.onchange()
  assert.equal(item.baseCoverage,'both')
  assert.equal(clothingPanel(ctx,null).find('Replace Studio base').value,'both')
  // A garment with its own skin does not follow the body surface.
  const zeros=Buffer.alloc(2*item.geometry.parts[0].positions.length/3).toString('base64')
  item.geometry={...item.geometry,version:3,skin:{version:1,joints:['pelvis'],bindJoints:[0,1,0],influences:1,
    indices:zeros,weights:zeros}}
  const skinned=clothingPanel(ctx,null)
  assert.match(skinned.textContent,/moves by its own bone weights/)
  assert.doesNotMatch(skinned.textContent,/follows the fitted body surface/)
})
