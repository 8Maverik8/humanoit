// The Oodle row in Settings → Integrations → Packages, with a stand-in page
// and a stand-in Companion. No library is needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {oodleLibrary} from '../../services/package-catalog.mjs'
import {decoderHelp,decoderMessages} from '../../src/platform/metahuman-decoder.js'

// Just the parts of a page which the row uses.
class Element{
  constructor(tag){
    this.tag=tag
    this.children=[]
    this.attributes={}
    this.className=''
    this.hidden=false
    this.isConnected=true
  }
  append(...items){this.children.push(...items)}
  replaceChildren(...items){this.children=items}
  setAttribute(key,value){this.attributes[key]=value}
  closest(){return null}
  set textContent(value){this.children=[String(value)]}
  get textContent(){return this.children.map(child=>child.textContent??child).join('')}
}
const before=globalThis.document
globalThis.document={createElement:tag=>new Element(tag)}
test.after(()=>{globalThis.document=before})

// The panel is loaded when a test starts, so a missing module fails that test.
const load=async()=>(await import('../../src/app/settings/oodle.js')).oodlePanel

const all=el=>[el,...el.children.flatMap(child=>child instanceof Element?all(child):[])]
const shown=el=>all(el).filter(item=>item.tag==='button'&&!item.hidden)
const press=(el,label)=>{
  const found=shown(el).find(item=>item.textContent===label)
  assert.ok(found,label+' is not offered')
  return found.onclick()
}
const labels=el=>shown(el).map(item=>item.textContent)
const status=el=>all(el).find(item=>item.attributes.role==='status').textContent
const json=(data,code=200)=>new Response(JSON.stringify(data),{status:code})

// companion: what the page knows of it. answers: one for each request.
async function panel(t,{web=true,connected=true,services={decoder:1,permissions:['decoder']},
  answers=[],allow=async()=>true,file={name:'chosen'}}={}){
  const oodlePanel=await load()
  const requests=[],asked=[],events=new EventTarget(),controller=new AbortController()
  t.after(()=>controller.abort())
  const companion={connected,services:{packages:services},
    async checkNative(){},
    allow(name){
      asked.push(name)
      return allow(companion)
    }}
  const view=oodlePanel(controller.signal,{web,events,currentCompanion:()=>companion,
    pick:async()=>typeof file==='function'?file(companion):file,
    localFetch:async(key,url,options)=>{
      requests.push([url,options.method??'GET',options.body,options.headers])
      assert.equal(key,'packages')
      const answer=answers.shift()
      assert.ok(answer,'an unexpected request to '+url)
      return typeof answer==='function'?answer(companion):answer
    }})
  return {...view,requests,asked,events,companion,controller}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('the row shows the catalog record: publisher, licence, terms, revision, source and files',async t=>{
  const {element,requests}=await panel(t)
  const text=element.textContent
  for(const part of ['Oodle library','Epic Games','version '+oodleLibrary.revision,oodleLibrary.source,
    'Unreal Engine EULA','The terms of your own Unreal Engine version apply.'])assert.ok(text.includes(part),part)
  for(const {path,bytes,sha256} of Object.values(oodleLibrary.files))
    for(const part of [path,sha256,bytes.toLocaleString('en-US')+' bytes'])assert.ok(text.includes(part),part)
  const link=all(element).find(item=>item.tag==='a')
  assert.equal(link.attributes.href,oodleLibrary.terms)
  // Opening the page builds the row. Only load asks anything.
  assert.deepEqual(requests,[])
})

test('a local server is asked for the state and takes the chosen file',async t=>{
  const chosen={name:'chosen'}
  const {element,load,requests}=await panel(t,{web:false,file:chosen,
    answers:[json({available:false,reason:'library'}),json({available:true,version:oodleLibrary.revision})]})
  await load()
  assert.equal(status(element),'Not added yet.')
  assert.deepEqual(labels(element),['Choose file'])
  await press(element,'Choose file')
  assert.deepEqual(requests.map(([url,method])=>[url,method]),
    [['/api/metahuman/decoder','GET'],['/api/metahuman/library','POST']])
  assert.equal(requests[1][2],chosen)
  assert.deepEqual(requests[1][3],{'Content-Type':'application/octet-stream'})
  assert.equal(status(element),'Ready. Compressed packages can be opened.')
  assert.deepEqual(labels(element),[])
})

test('nothing is sent when no file is chosen',async t=>{
  const {element,load,requests}=await panel(t,{web:false,file:null,answers:[json({available:false,reason:'library'})]})
  await load()
  await press(element,'Choose file')
  assert.equal(requests.length,1)
  assert.equal(status(element),'Not added yet.')
})

test('each answer has its own words',async t=>{
  for(const [reason,words] of [
    ['python','The file was accepted, but the Python tools are missing. Add them with the character tools setup, as the setup instructions show.'],
    ['self-test','The file was accepted, but it did not pass the test run on this computer.'],
    ['platform','Oodle packages cannot be opened on this computer.']]){
    const {element,load}=await panel(t,{web:false,answers:[json({available:false,reason})]})
    await load()
    assert.equal(status(element),words)
    assert.deepEqual(labels(element),reason==='platform'?[]:['Check again'])
  }
})

test('a refused file shows why and can be chosen again',async t=>{
  for(const code of [409,413,422,500]){
    const {element,load}=await panel(t,{web:false,
      answers:[json({available:false,reason:'library'}),json({error:'Why it was refused.'},code)]})
    await load()
    await press(element,'Choose file')
    assert.equal(status(element),'Why it was refused.')
    assert.deepEqual(labels(element),['Choose file'])
  }
})

test('missing Python, a failed test run and an old Companion come with a link to what to do',async t=>{
  const help=element=>all(element).filter(item=>item.tag==='a'&&!item.hidden&&item.textContent==='Setup instructions')
    .map(item=>item.attributes.href)
  for(const [options,links] of [
    [{web:false,answers:[json({available:false,reason:'python'})]},[decoderHelp]],
    [{web:false,answers:[json({available:false,reason:'self-test'})]},[decoderHelp]],
    [{services:{}},['https://github.com/azakhary/humanoit/blob/dev/docs/companion.md#restart-or-update']],
    [{web:false,answers:[json({available:false,reason:'library'})]},[]]]){
    const {element,load}=await panel(t,options)
    await load()
    assert.deepEqual(help(element),links)
  }
})

test('a failed request says so',async t=>{
  for(const [answer,words] of [[json({},404),'Could not check. Try again.'],
    [json({error:'x'},429),'Too many requests. Try again in a minute.']]){
    const {element,load,requests}=await panel(t,{web:false,
      answers:[answer,json({available:false,reason:'library'})]})
    await load()
    assert.equal(status(element),words)
    assert.deepEqual(labels(element),['Check again'])
    await press(element,'Check again')
    assert.equal(status(element),'Not added yet.')
    assert.deepEqual(labels(element),['Choose file'])
    assert.deepEqual(requests.map(x=>x[1]),['GET','GET'])
  }
})

test('Companion which leaves while the file window is open is named, and nothing is sent',async t=>{
  const {element,load,requests}=await panel(t,{answers:[json({available:false,reason:'library'})],
    file:companion=>{
      companion.connected=false
      return {name:'chosen'}
    }})
  await load()
  await press(element,'Choose file')
  assert.equal(status(element),'Connect Companion to add this file.')
  assert.deepEqual(labels(element),[])
  assert.equal(requests.length,1)
})

test('Companion which leaves during the upload is named',async t=>{
  const view=await panel(t,{answers:[json({available:false,reason:'library'}),companion=>{
    companion.connected=false
    view.events.dispatchEvent(new Event('humanoit-companion-disconnected'))
    throw Error('Companion disconnected.')
  }]})
  await view.load()
  await press(view.element,'Choose file')
  assert.equal(status(view.element),'Connect Companion to add this file.')
  assert.deepEqual(labels(view.element),[])
})

test('without Companion, or with an old one, nothing is asked',async t=>{
  for(const [options,words] of [
    [{connected:false},'Connect Companion to add this file.'],
    [{services:{}},'Update Companion to add this file here.']]){
    const {element,load,requests,asked}=await panel(t,options)
    await load()
    assert.equal(status(element),words)
    assert.deepEqual([labels(element),requests,asked],[[],[],[]])
  }
})

test('the permission is asked for from its own click, and the file from another',async t=>{
  const view=await panel(t,{services:{decoder:1,permissions:[]},answers:[json({available:false,reason:'library'})],
    allow:async companion=>{
      companion.services.packages.permissions=['decoder']
      return true
    }})
  const {element,load,requests,asked}=view
  await load()
  assert.equal(status(element),'Companion needs your permission to keep this file.')
  assert.deepEqual([labels(element),requests,asked],[['Allow'],[],[]])
  const done=press(element,'Allow')
  // Companion opens its window only from the click itself.
  assert.deepEqual(asked,['decoder'])
  await done
  assert.equal(status(element),'Not added yet.')
  assert.deepEqual(labels(element),['Choose file'])
  assert.deepEqual(requests.map(x=>x[1]),['GET'])
})

test('a permission which was not given, or a blocked window, can be asked again',async t=>{
  for(const [allow,words] of [[async()=>false,'Permission was not given.'],
    [async()=>{throw Error('Allow pop-ups for this editor and try again.')},
      'Allow pop-ups for this editor and try again.']]){
    const {element,load}=await panel(t,{services:{decoder:1,permissions:[]},allow})
    await load()
    await press(element,'Allow')
    assert.equal(status(element),words)
    assert.deepEqual(labels(element),['Allow'])
  }
})

test('a permission which was taken away is asked for again',async t=>{
  const {element,load}=await panel(t,{answers:[json({permission:'decoder'},403)]})
  await load()
  assert.deepEqual(labels(element),['Allow'])
})

test('the row follows the connection until the page is closed',async t=>{
  const view=await panel(t,{connected:false,
    answers:[json({available:false,reason:'library'}),json({available:false,reason:'library'})]})
  const {element,load,events,companion,controller,requests}=view
  await load()
  companion.connected=true
  events.dispatchEvent(new Event('humanoit-companion-changed'))
  await tick()
  assert.equal(status(element),'Not added yet.')
  // A change which does not concern the row asks nothing.
  events.dispatchEvent(new Event('humanoit-companion-changed'))
  await tick()
  assert.equal(requests.length,1)
  companion.connected=false
  events.dispatchEvent(new Event('humanoit-companion-disconnected'))
  await tick()
  assert.equal(status(element),'Connect Companion to add this file.')
  controller.abort()
  companion.connected=true
  events.dispatchEvent(new Event('humanoit-companion-changed'))
  await tick()
  assert.equal(requests.length,1)
})

test('the import error points to this place',()=>{
  assert.match(decoderMessages.library,/Settings → Integrations → Packages/)
})
