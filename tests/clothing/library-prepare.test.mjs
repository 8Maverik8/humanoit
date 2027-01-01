import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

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
const {prepareLibrary}=await import('../../src/clothing/library-prepare.js')

const tick=()=>new Promise(resolve=>setTimeout(resolve,0))
const later=()=>new Promise(resolve=>setTimeout(resolve,120))

// Manual animation frames keep click order independent of wall-clock time.
// An active motion preview leaves geometry to the live solver. A renderer
// already drawing offscreen can't accept speculative shader work.
function setup(t){
  const frames=[],applied=[],errors=[]
  const ctx={s:{},tab:'Clothing',sub:'Library',motion:{active:true},runtime:{},
    stage:{renderer:{getRenderTarget:()=>({})}},error:e=>errors.push(e.message)}
  const original=globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame=cb=>frames.push(cb)
  t.after(()=>{
    if(original)globalThis.requestAnimationFrame=original
    else delete globalThis.requestAnimationFrame
  })
  t.mock.method(console,'warn',()=>{})
  const library=prepareLibrary(ctx)
  t.after(library.clear)
  function card(id,{recipe=()=>({items:[]}),apply=()=>applied.push(id),key=id}={}){
    const attrs=new Map()
    return library.connect({
      isConnected:true,querySelector:()=>({}),
      onclick:apply,
      setAttribute:(key,value)=>attrs.set(key,value),
      removeAttribute:key=>attrs.delete(key),
      get busy(){return attrs.has('aria-busy')}
    },recipe,key)
  }
  const paint=()=>{for(const fn of frames.splice(0))fn()}
  // Paint until the line is empty.
  async function settle(work){
    let done=false
    Promise.resolve(work).then(()=>done=true)
    while(!done){paint();await tick()}
  }
  return {ctx,library,card,applied,errors,paint,settle}
}

test('immediate, queued and rebuilt cards preserve Shift only for the chosen garment',async t=>{
  const {card,settle,applied}=setup(t)
  const apply=e=>applied.push(e.shiftKey)
  const recipe=e=>{applied.push('fit '+e.shiftKey);return {items:[]}}
  const first=card('immediate',{recipe:null,apply})
  first.onclick({shiftKey:true})
  const work=card('top',{recipe,apply}).onclick()
  const event={shiftKey:true}
  card('sweater',{recipe,apply}).onclick(event)
  event.shiftKey=false
  card('rebuilt',{key:'sweater'}).onclick()
  card('next',{recipe:null,apply}).onclick()
  await settle(work)
  assert.deepEqual(applied,[true,'fit false',false,'fit true',true,false])
})

test('quick clicks are all worn once, in click order',async t=>{
  const {card,settle,applied}=setup(t)
  const a=card('A'),b=card('B')
  const work=a.onclick()
  b.onclick();a.onclick();b.onclick()
  assert.ok(a.busy&&b.busy)
  assert.deepEqual(applied,[])
  await settle(work)
  assert.deepEqual(applied,['A','B'])
  assert.ok(!a.busy&&!b.busy)
})

test('rebuilding the current and waiting cards moves their indicators and keeps the original actions',async t=>{
  const {card,settle,applied}=setup(t)
  const fitting=card('shirt'),ring=card('ring',{key:'first:ring',recipe:null})
  const work=fitting.onclick()
  ring.onclick()
  const shirt=card('new shirt',{key:'shirt'}),replacement=card('new ring',{key:'first:ring',recipe:null})
  assert.ok(!fitting.busy&&!ring.busy&&shirt.busy&&replacement.busy)
  shirt.onclick()
  replacement.onclick()
  card('other ring',{key:'second:ring',recipe:null}).onclick()
  await settle(work)
  assert.deepEqual(applied,['shirt','ring','other ring'])
  assert.ok(!shirt.busy&&!replacement.busy)
  replacement.onclick()
  assert.deepEqual(applied,['shirt','ring','other ring','new ring'])
})

test('a first fit can be cancelled before the editor has an Undo entry',async t=>{
  const {ctx,card,library,settle,applied}=setup(t)
  const pending=[]
  ctx.undo=[]
  ctx.dom={updateHistory(){pending.push(library.pending)}}
  const work=card('A').onclick()
  const replacement=card('A')
  const ring=card('ring',{recipe:null})
  ring.onclick()
  assert.ok(replacement.busy&&ring.busy)
  library.drop()
  assert.ok(!replacement.busy&&!ring.busy)
  await settle(work)
  assert.deepEqual(pending,[true,false])
  assert.deepEqual(applied,[])
  await settle(replacement.onclick())
  assert.deepEqual(pending,[true,false,true,false])
  assert.deepEqual(applied,['A'])
})

test('a failed preparation falls back to the live fit and keeps the line',async t=>{
  const {card,settle,applied}=setup(t)
  const work=card('A').onclick()
  card('B',{recipe:()=>{throw Error('no recipe')}}).onclick()
  card('C').onclick()
  await settle(work)
  assert.deepEqual(applied,['A','B','C'])
})

test('a failed edit shows its error and the others go on',async t=>{
  const {card,settle,applied,errors}=setup(t)
  const work=card('A').onclick()
  const b=card('B',{apply:()=>{throw Error('full')}})
  b.onclick()
  card('C').onclick()
  await settle(work)
  assert.deepEqual(applied,['A','C'])
  assert.deepEqual(errors,['full'])
  assert.equal(b.busy,false)
})

test('a card without a recipe applies at once unless others wait',async t=>{
  const {card,settle,applied}=setup(t)
  const plain=card('A',{recipe:null})
  assert.equal(plain.onpointerenter,undefined)
  assert.equal(plain.onfocus,undefined)
  plain.onclick()
  assert.deepEqual(applied,['A'])
  const work=card('B').onclick()
  plain.onclick()
  assert.ok(plain.busy)
  assert.deepEqual(applied,['A'])
  await settle(work)
  assert.deepEqual(applied,['A','B','A'])
})

test('the second click of a double click does nothing',async t=>{
  const {card,applied}=setup(t)
  const plain=card('A',{recipe:null})
  plain.onclick({detail:1})
  plain.onclick({detail:2})
  plain.onclick({detail:0})
  assert.deepEqual(applied,['A','A'])
})

test('a held Enter does not repeat the click',t=>{
  const {card}=setup(t)
  for(const [id,recipe] of [['A',null],['B',undefined]]){
    const pick=card(id,{recipe})
    const prevented=(key,repeat)=>{
      let stopped=false
      pick.onkeydown({key,repeat,preventDefault:()=>stopped=true})
      return stopped
    }
    assert.equal(prevented('Enter',false),false)
    assert.equal(prevented('Enter',true),true)
    assert.equal(prevented(' ',true),false)
    assert.equal(prevented('Tab',true),false)
  }
})

test('a card detached or a project replaced in place still applies',async t=>{
  const {ctx,card,settle,applied}=setup(t)
  const a=card('A'),b=card('B')
  const work=a.onclick()
  b.onclick()
  a.isConnected=false
  ctx.s={}
  await settle(work)
  assert.deepEqual(applied,['A','B'])
})

test('a task or an unfinished drag delays the line without losing it',async t=>{
  const {ctx,card,paint,settle,applied}=setup(t)
  const a=card('A'),b=card('B')
  const work=a.onclick()
  b.onclick()
  ctx.loading=true
  paint();await later()
  assert.deepEqual(applied,[])
  ctx.loading=false
  ctx.pending={}
  await later();paint();await later()
  assert.deepEqual(applied,[])
  ctx.pending=null
  await settle(work)
  assert.deepEqual(applied,['A','B'])
  // A click during a drag waits for its release.
  ctx.pending={}
  const held=card('C',{recipe:null})
  const next=held.onclick()
  assert.ok(held.busy)
  await later()
  assert.deepEqual(applied,['A','B'])
  ctx.pending=null
  await next
  assert.deepEqual(applied,['A','B','C'])
})

test('leaving the Library drops what waits',async t=>{
  const {ctx,library,card,paint,settle,applied}=setup(t)
  const a=card('A'),b=card('B')
  let work=a.onclick()
  b.onclick()
  ctx.sub='Outfit'
  await settle(work)
  assert.deepEqual(applied,[])
  assert.ok(!a.busy&&!b.busy)

  // Back again before the next frame.
  ctx.sub='Library'
  work=a.onclick()
  b.onclick()
  await tick()
  library.drop()
  assert.ok(!a.busy&&!b.busy)
  await settle(work)
  paint()
  assert.deepEqual(applied,[])
})

test('a click after clear starts one new worker',async t=>{
  const {library,card,paint,settle,applied}=setup(t)
  const a=card('A')
  const old=a.onclick()
  library.clear()
  assert.equal(a.busy,false)
  const work=a.onclick()
  paint()
  await settle(Promise.all([old,work]))
  assert.deepEqual(applied,['A'])
})

test('a sewn card can show its side view without fitting or wearing the garment',async t=>{
  const {library,applied}=setup(t)
  const original=globalThis.Image
  let shown
  class Photo{
    isConnected=false
    decode(){return Promise.resolve()}
    replaceWith(other){this.isConnected=false;other.isConnected=true;shown=other}
  }
  globalThis.Image=Photo
  t.after(()=>{
    if(original)globalThis.Image=original
    else delete globalThis.Image
  })
  t.mock.timers.enable({apis:['setTimeout']})
  const front=shown=new Photo()
  front.isConnected=true
  front.src='https://example.com/suitJacket.webp'
  const card=library.connect({isConnected:true,querySelector:()=>front,matches:()=>true,
    onclick:()=>applied.push('jacket')},undefined,'garment:suitJacket',true)
  card.onpointerenter({pointerType:'touch'})
  t.mock.timers.tick(350)
  await Promise.resolve()
  assert.equal(shown,front)
  for(const enter of [()=>card.onpointerenter({pointerType:'mouse'}),()=>card.onfocus()]){
    enter()
    assert.equal(shown,front)
    t.mock.timers.tick(350)
    await Promise.resolve()
    assert.equal(shown.src,'https://example.com/suitJacket-side.webp')
    card.onblur()
    assert.equal(shown,front)
    assert.equal(library.pending,false)
    assert.deepEqual(applied,[])
  }
  card.onclick()
  assert.deepEqual(applied,['jacket'])
})
