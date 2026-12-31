import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createWardrobe} from '../../src/clothing/wardrobe.js'

// The tests decide which accessory packages are active and which arrive later.
const packages={active:[],late:Promise.resolve([])}
globalThis.libraryPackages=packages
registerHooks({load(url,ctx,next){
  // The character data is private, so a clean checkout lacks it.
  const stub=url.endsWith('.css')?'':
    url.endsWith('/src/epic/tables.js')?'export default {textiles:[]}':
    url.endsWith('/src/posing/solver-data.js')?
      'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]':
    url.endsWith('/src/content/accessory-library.js')?
      `export const browserAccessories=()=>({active:()=>globalThis.libraryPackages.active,list:()=>[],
         install:pack=>(globalThis.libraryPackages.active=[...globalThis.libraryPackages.active,pack],pack)})
       export const installedAccessories=()=>globalThis.libraryPackages.late`:null
  return stub===null?next(url,ctx):{shortCircuit:true,format:'module',source:stub}
}})
const {garmentLibrary}=await import('../../src/clothing/panel.js')
const {accessoryEditor}=await import('../../src/clothing/accessory-editor.js')
const {garmentPresets}=await import('../../src/clothing/atelier.js')
const {garmentSlot,includedAccessories}=await import('../../src/clothing/definitions.js')

let created=[],focused=null,connected=true
class Element{
  children=[];dataset={};attrs={};style={}
  classList={add(){},toggle(){}}
  constructor(tag){this.tag=tag}
  get isConnected(){return connected}
  get childElementCount(){return this.children.length}
  listeners=[]
  addEventListener(type,listen,capture){this.listeners.push({type,listen,capture})}
  get lastChild(){return this.children.at(-1)}
  select(){}
  append(...nodes){this.children.push(...nodes)}
  appendChild(node){this.append(node)}
  replaceChildren(...nodes){this.children=nodes}
  add(option){this.append(option)}
  setAttribute(key,value){this.attrs[key]=value}
  getAttribute(key){return this.attrs[key]}
  focus(options){focused={node:this,options}}
  getContext(){return new Proxy({},{get:(target,key)=>target[key]??(()=>{})})}
  toDataURL(){return 'data:,'}
  all(){return [this,...this.children.flatMap(c=>c.all?.()??[])]}
  text(){return this.children.map(c=>c.text?.()??String(c)).join('')}
  find(label){return this.all().find(n=>n.attrs['aria-label']===label)}
  grid(){return this.all().find(n=>n.className==='garment-library')}
}
const element=tag=>{
  const node=new Element(tag)
  created.push(node)
  return node
}
globalThis.document={createElement:element,createElementNS:(space,tag)=>element(tag)}
globalThis.Option=class{constructor(label,value){this.textContent=label;this.value=value}}
globalThis.window={dispatchEvent(){}}

test.beforeEach(()=>{
  packages.active=[]
  packages.late=Promise.resolve([])
  created=[]
  focused=null
  connected=true
})

const context=()=>({s:{wardrobe:createWardrobe(),look:{shade:'studio'}},open:new Map(),
  clothing:{prepareCard:pick=>pick},error(){}})
// A body with its tapes but no head landmarks, so only some cards are disabled.
const dressed=()=>({...context(),runtime:{root:{}},
  model:{positions:[],tapes:{waist:{samples:[0],cm:70},hips:{cm:90}}}})
const pieces=garmentPresets.filter(p=>!p.accessory)
const labels=rows=>rows.map(p=>'Add '+p.name)
const slotOf=p=>p.slot??garmentSlot(p.type)??p.type
const cards=page=>[...page.grid().children]
const shown=page=>cards(page).map(c=>c.getAttribute('aria-label'))
const buttons=(page,label)=>page.all().filter(n=>n.tag==='button'&&n.text()===label)
const more=page=>buttons(page,'Show more')[0]
const nothing=page=>page.all().find(n=>n.tag==='p'&&n.text()==='No matches')
const everything=page=>{
  while(!more(page).hidden)more(page).onclick()
  return shown(page)
}
const category=(page,value)=>{
  const filter=page.find('Garment category')
  filter.value=value
  filter.onchange()
}
const wearerButtons=page=>page.find('Garment wearer').children
const wearer=(page,value)=>wearerButtons(page).find(b=>b.dataset.id===value).onclick()
const chosen=page=>wearerButtons(page).filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.dataset.id)
const ring=(id,name)=>({id,name,side:'right',digit:'ring',bands:[{y:0,width:24}],paths:[],gauge:6,
  fit:{height:40,scale:100,clearance:.2,thickness:1.8,roundness:90,turn:0},
  finish:{color:'#edece9',roughness:.2,metalness:.96}})
const pack=(id,title,...designs)=>({format:'humanoit-accessories-1',id,version:1,title,designs})
const later=()=>{
  let resolve
  packages.late=new Promise(done=>resolve=done)
  return async rows=>{
    resolve(rows)
    await new Promise(done=>setImmediate(done))
  }
}

test('the Library keeps its garment category when the page is rebuilt',()=>{
  const shoes=labels(pieces.filter(p=>slotOf(p)==='feet'))
  assert.ok(shoes.length&&shoes.length<pieces.length)

  const ctx=context()
  const before=structuredClone(ctx.s)
  const first=garmentLibrary(ctx)
  category(first,'Shoes')
  assert.deepEqual(shown(first),shoes)

  const rebuilt=garmentLibrary(ctx)
  assert.equal(rebuilt.find('Garment category').value,'Shoes')
  assert.deepEqual(shown(rebuilt),shoes)
  // The choice belongs to the page, so projects never carry it.
  assert.deepEqual(ctx.s,before)

  const fresh=garmentLibrary(context())
  assert.equal(fresh.find('Garment category').value,'All')
  assert.deepEqual(shown(fresh),labels(pieces).slice(0,12))
})

test('the Library creates twelve cards and images at first',()=>{
  packages.active=[pack('rings','My rings',ring('plain','Plain ring'))]
  const page=garmentLibrary(context())
  assert.equal(shown(page).length,12)
  assert.equal(created.filter(n=>n.className==='garment-template').length,12)
  assert.equal(created.filter(n=>/garments\/(?!look-)/.test(n.attrs.src??'')).length,12)
  assert.equal(created.filter(n=>n.tag==='canvas').length,0)
})

test('Show more adds twelve cards and focuses the first new one which works',()=>{
  const page=garmentLibrary(dressed())
  wearer(page,'Men')
  const first=cards(page)
  more(page).onclick()
  const next=cards(page)
  assert.equal(first.length,12)
  assert.ok(next.length>13)
  first.forEach((card,i)=>assert.equal(next[i],card))
  assert.equal(next[12].disabled,true)
  assert.equal(focused.node,next[13])
  assert.deepEqual(focused.options,{preventScroll:true})
  everything(page)
  assert.equal(more(page).hidden,true)
})

test('a rebuilt page keeps the filters and the number of cards',()=>{
  const ctx=context()
  const before=structuredClone(ctx.s)
  const first=garmentLibrary(ctx)
  wearer(first,'Women')
  category(first,'Tops')
  category(first,'All')
  more(first).onclick()
  const rebuilt=garmentLibrary(ctx)
  assert.deepEqual(chosen(rebuilt),['Women'])
  assert.equal(rebuilt.find('Garment category').value,'All')
  assert.equal(shown(rebuilt).length,24)
  assert.deepEqual(shown(rebuilt),shown(first))
  assert.deepEqual(ctx.s,before)
  wearer(rebuilt,'All')
  assert.deepEqual(chosen(rebuilt),['All'])
  assert.equal(shown(rebuilt).length,12)
  more(rebuilt).onclick()
  category(rebuilt,'All')
  assert.equal(shown(rebuilt).length,12)
})

test('Women and Men share every unmarked piece',()=>{
  const marked=['sandTop','sandShorts','sweater','pleats','tights','garter',
    'plaidMini','plaidInk','slipDress','cutoff','longTee','plaidDress','meshTop','laceTie']
  assert.deepEqual(pieces.filter(p=>p.for==='women').map(p=>p.id).sort(),marked.sort())
  assert.ok(pieces.every(p=>!p.for||p.for==='women'||p.for==='men'))
  const page=garmentLibrary(context())
  wearer(page,'Women')
  assert.deepEqual(everything(page),labels(pieces.filter(p=>p.for!=='men')))
  wearer(page,'Men')
  assert.deepEqual(everything(page),labels(pieces.filter(p=>!marked.includes(p.id))))
})

test('Jewelry shows package designs and an empty choice says so',()=>{
  packages.active=[includedAccessories,pack('rings','My rings',ring('plain','Plain ring'))]
  const page=garmentLibrary(context())
  assert.equal(nothing(page).hidden,true)
  category(page,'Jewelry')
  assert.deepEqual(shown(page),labels([...includedAccessories.designs,{name:'Plain ring'}]))
  wearer(page,'Men')
  category(page,'Dresses')
  assert.deepEqual(shown(page),[])
  assert.equal(nothing(page).hidden,false)
  assert.equal(more(page).hidden,true)
})

test('a package which arrives later only adds to the end',async()=>{
  packages.active=[pack('rings','My rings',ring('plain','Plain ring'))]
  const arrive=later()
  const page=garmentLibrary(context())
  category(page,'Jewelry')
  const [first]=cards(page)
  await arrive([pack('late','Late ring',ring('hoodie','Hooded ring'))])
  assert.equal(cards(page)[0],first)
  assert.deepEqual(shown(page),['Add Plain ring','Add Hooded ring'])
  assert.ok(!page.all().some(n=>n.tag==='h3'&&n.text()==='Late ring'))
  assert.ok(!page.all().some(n=>n.className==='stack'&&!n.hidden&&!n.children.length))
  category(page,'All')
  const own=everything(page)
  assert.ok(own.includes('Add Washed hoodie')&&own.includes('Add Hooded ring'))

  const two=later()
  const next=garmentLibrary(context())
  await two([pack('pair','Ring pair',ring('one','One'),ring('two','Two'))])
  assert.equal(buttons(next,'Add all 2').length,1)

  const gone=later()
  const left=garmentLibrary(context())
  category(left,'Jewelry')
  connected=false
  await gone([pack('pair','Ring pair',ring('one','One'),ring('two','Two'))])
  assert.deepEqual(shown(left),['Add Plain ring'])
  assert.equal(buttons(left,'Add all 2').length,0)
})

test('a card filtered out and back is the same element',()=>{
  const page=garmentLibrary(context())
  const [first]=cards(page)
  first.setAttribute('aria-busy','true')
  category(page,'Shoes')
  assert.ok(!cards(page).includes(first))
  category(page,'All')
  assert.equal(cards(page)[0],first)
  assert.equal(first.getAttribute('aria-busy'),'true')
})

test('a whole set can be added under every filter',()=>{
  packages.active=[includedAccessories]
  const page=garmentLibrary(context())
  for(const who of ['All','Women','Men']){
    wearer(page,who)
    for(const name of ['All','Tops','Bottoms','Dresses','Shoes','Accessories','Jewelry']){
      category(page,name)
      assert.equal(buttons(page,'Add all four').length,1)
    }
  }
  const ctx=context()
  ctx.edit=apply=>apply(ctx.s)
  ctx.clothing.showOutfit=()=>{}
  buttons(garmentLibrary(ctx),'Add all four')[0].onclick()
  assert.deepEqual(ctx.s.wardrobe.items.map(i=>i.name).sort(),includedAccessories.designs.map(d=>d.name).sort())
})

// Capture listeners of the grid run before the card's own handler.
function dispatch(page,type,props){
  const event={type,...props,defaultPrevented:false,stopped:false,
    preventDefault(){this.defaultPrevented=true},stopPropagation(){this.stopped=true}}
  for(const l of page.grid().listeners)if(l.type===type&&(type!=='click'||l.capture))l.listen(event)
  return event
}
function click(page,card,detail){
  if(!dispatch(page,'click',{detail}).stopped)card.onclick()
}
// A button clicks itself on Enter unless the keydown is prevented.
function enter(page,card,repeat){
  if(!dispatch(page,'keydown',{key:'Enter',repeat}).defaultPrevented)click(page,card,0)
}

test('the second click of a double click and a held Enter do not reach a card',()=>{
  const ctx=dressed()
  let worn=0
  ctx.edit=()=>worn++
  const page=garmentLibrary(ctx)
  const card=cards(page).find(c=>!c.disabled)
  click(page,card,2)
  click(page,card,3)
  enter(page,card,true)
  assert.equal(worn,0)
  click(page,card,1)
  enter(page,card,false)
  // Space and assistive technology click without a count.
  click(page,card,0)
  assert.equal(worn,3)
  assert.equal(dispatch(page,'keydown',{key:'Tab',repeat:true}).defaultPrevented,false)
})

test('a saved accessory is on show when the page is rebuilt',()=>{
  const many=Array.from({length:13},(_,i)=>ring('ring'+i,'Ring '+i))
  packages.active=[pack('rings','My rings',...many)]
  const ctx=context()
  const first=garmentLibrary(ctx)
  wearer(first,'Men')
  category(first,'Tops')
  const main=element('div')
  ctx.modal=()=>({main,close(){},dialog:element('div')})
  ctx.notify=()=>{}
  accessoryEditor(ctx)
  main.find('Design name').value='Saved ring'
  main.find('Package name').value='New rings'
  buttons(main,'Save to library')[0].onclick()

  const page=garmentLibrary(ctx)
  assert.equal(page.find('Garment category').value,'Jewelry')
  assert.deepEqual(chosen(page),['All'])
  assert.deepEqual(shown(page),labels([...many,{name:'Saved ring'}]))
  assert.equal(more(page).hidden,true)
  category(page,'All')
  assert.equal(shown(page).length,12)
})

test('a jewelry tooltip names its package and a disabled card keeps its reason',()=>{
  packages.active=[pack('rings','My rings',ring('plain','Plain ring'))]
  const open=garmentLibrary(dressed())
  category(open,'Jewelry')
  assert.equal(cards(open)[0].title,'Add Plain ring · My rings')
  assert.equal(cards(open)[0].getAttribute('aria-label'),'Add Plain ring')
  const closed=garmentLibrary(context())
  category(closed,'Jewelry')
  assert.equal(cards(closed)[0].disabled,true)
  assert.match(cards(closed)[0].title,/^Install the character package/)
  assert.ok(!cards(closed)[0].title.includes('My rings'))
})
