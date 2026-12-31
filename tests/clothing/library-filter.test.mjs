import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createWardrobe} from '../../src/clothing/wardrobe.js'

test('the Library keeps its garment category when the page is rebuilt',async t=>{
  const hooks=registerHooks({load(url,ctx,next){
    // The character data is private, so a clean checkout lacks it.
    const stub=url.endsWith('.css')?'':
      url.endsWith('/src/epic/tables.js')?'export default {textiles:[]}':
      url.endsWith('/src/posing/solver-data.js')?
        'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]':null
    return stub===null?next(url,ctx):{shortCircuit:true,format:'module',source:stub}
  }})
  t.after(()=>hooks.deregister())
  const {garmentLibrary}=await import('../../src/clothing/panel.js')
  const {garmentPresets}=await import('../../src/clothing/atelier.js')
  const {garmentSlot}=await import('../../src/clothing/definitions.js')
  class Element{
    children=[];dataset={};attrs={};style={}
    classList={add(){},toggle(){}}
    addEventListener(){}
    append(...nodes){this.children.push(...nodes)}
    appendChild(node){this.append(node)}
    replaceChildren(...nodes){this.children=nodes}
    add(option){this.append(option)}
    setAttribute(key,value){this.attrs[key]=value}
    getAttribute(key){return this.attrs[key]}
    find(label){
      if(this.attrs['aria-label']===label)return this
      return this.children.map(c=>c.find?.(label)).find(Boolean)
    }
    // The first grid holds the built-in pieces.
    grid(){
      if(this.className==='garment-library')return this
      return this.children.map(c=>c.grid?.()).find(Boolean)
    }
  }
  const el=()=>new Element()
  globalThis.document={createElement:el,createElementNS:el}
  globalThis.Option=class{constructor(label,value){this.textContent=label;this.value=value}}
  t.after(()=>{delete globalThis.document;delete globalThis.Option})
  const context=()=>({s:{wardrobe:createWardrobe(),look:{shade:'studio'}},open:new Map(),
    clothing:{prepareCard:pick=>pick},watch(fn){fn()},error(){}})
  const shown=page=>page.grid().children.map(c=>c.getAttribute('aria-label'))
  const pieces=garmentPresets.filter(p=>!p.accessory)
  const labels=rows=>rows.map(p=>'Add '+p.name)
  const shoes=labels(pieces.filter(p=>(p.slot??garmentSlot(p.type)??p.type)==='feet'))
  assert.ok(shoes.length&&shoes.length<pieces.length)

  const ctx=context()
  const before=structuredClone(ctx.s)
  const first=garmentLibrary(ctx)
  const filter=first.find('Garment category')
  filter.value='Shoes'
  filter.onchange()
  assert.deepEqual(shown(first),shoes)

  const rebuilt=garmentLibrary(ctx)
  assert.equal(rebuilt.find('Garment category').value,'Shoes')
  assert.deepEqual(shown(rebuilt),shoes)
  // The choice belongs to the page, so projects never carry it.
  assert.deepEqual(ctx.s,before)

  const fresh=garmentLibrary(context())
  assert.equal(fresh.find('Garment category').value,'All')
  assert.deepEqual(shown(fresh),labels(pieces))
})
