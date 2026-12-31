import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {prepareMetaHumanProject,importMetaHuman} from '../../src/app/metahuman-import.js'
import {limits} from '../../src/metahuman/package.js'
import {createReader} from '../../src/metahuman/worker.js'
import {buildMetaHumanProject} from '../../src/metahuman/project.js'
import {noBodyColour} from '../../src/metahuman/read.js'
import {installCompanion} from '../../src/platform/companion.js'
import {companionDecompressor,decoderMessages,decoderHelp} from '../../src/platform/metahuman-decoder.js'
import {decoderRoute} from '../../services/decoder-catalog.mjs'
import {vertices,bones} from '../../src/state/binary.js'
import {character,manifest,body5,face,png,path,decompress,asset,textureAsset,Out,int,bool,list,object,soft,
  struct,nameValue} from './fixture.mjs'


// The full layout of a selection as a real file has it.
const itemKey=item=>struct('PaletteItemKey',{Variation:nameValue('None'),
  PrincipalAssetOrExternalWardrobeItem:soft(item),bReferencesExternalWardrobeItem:bool(false)})
const fullSelections=selections=>({SlotSelections:list(Object.entries(selections).map(([slot,item])=>struct('SlotSelection',{
  Selection:struct('PipelineSlotSelection',{SlotName:nameValue(slot),
    ParentItemPath:struct('MetaHumanPaletteItemPath',{ParentItems:list([]),Item:itemKey('None.None')}),
    SelectedItem:itemKey(item)}),
  OverridePipelineInstance:object('')})))})

// The character runtime, the store, the map layout and the browser are not here.
// These stand in for them.
const runtime={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:()=>new Float32Array(429)},
  fitter:{fitter:{fromRaw:()=>new Float64Array(288)}}}
const bodyState=changes=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools={
  project:()=>({name:'Untitled',attachments:{},head:{},look:{shade:'clay'},targets:{},solved:null,bodyDelta:1,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({})
}
const plain=records=>records.forEach(record=>{if(record)record.method=0})
const good=()=>character({records:plain,states:{body:body5(),face:face(1)},
  synthesized:{Basecolor:png(32,32),Normal:png(32,32),Body_Basecolor:png(32,32)}})
const file=(bytes,name='Hero.mhpkg')=>new File([bytes],name)

// A Worker which runs the reader on this thread.
function worker(options){
  const w={terminated:false,terminate(){w.terminated=true}}
  const handle=createReader((message,transfer)=>{
    const data=structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
  },options)
  w.postMessage=(message,transfer)=>{
    const data=message.file?message:structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>handle(data))
  }
  return w
}
const native={body:async()=>({...runtime,nativeOnly:true})}
// Saves every map again, as the real move does. after is called with the number
// of the map which was just saved.
const move=(after=()=>{})=>async(body,state,read,save)=>{
  const updates={}
  let n=0
  for(const [slot,item] of Object.entries(state.attachments))if(slot.startsWith('map')){
    assert.ok((await read(item.id)).length,slot)
    updates[slot]=await save(new Uint8Array([n+1]),item.name,{width:512,height:512,chart:'petite-v1'})
    after(++n)
  }
  Object.assign(state.attachments,updates)
}
function setup(changes={}){
  const log=[],workers=[],stored=new Map()
  const deps={
    createWorker:()=>{const w=worker();workers.push(w);return w},
    body:async()=>{log.push('body');return runtime},
    build:(read,options)=>buildMetaHumanProject(read,{...options,tools}),
    save:async(bytes,name,meta)=>{
      const id=String(stored.size+1)
      stored.set(id,meta)
      return {id,name,...meta}
    },
    prepareMigration:async(...args)=>{log.push(['layout',args.length,args[1],args[2]])},
    migrate:async(...args)=>{
      log.push('migrate')
      return move()(...args)
    },
    ...changes
  }
  const kinds=()=>Array.from(stored.values(),meta=>meta.format??meta.chart??'source')
  return {deps,log,stored,workers,kinds}
}
const ids=state=>Object.values(state.attachments).map(item=>item.id)
const rows=(report,part)=>report.rows.filter(row=>row.part===part)

function assertNoMaps({state,report},reason){
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.equal(state.look.textureOverrides,false)
  assert.ok(!('mapFaceDetail' in state.look)&&!('textureDirectX' in state.look))
  for(const part of ['Basecolor','Normal'])
    assert.deepEqual(rows(report,part).map(row=>[row.use,row.reason]),[['not-applied',reason]],part)
  // A row which was not applied anyway keeps its own reason.
  assert.equal(rows(report,'Body_Basecolor')[0].reason,noBodyColour)
}

test('a package becomes a project, and its maps are saved as they are',async()=>{
  const {deps,log,workers,stored}=setup(),progress=[]
  const {state,report}=await prepareMetaHumanProject(file(good()),{deps,onProgress:n=>progress.push(n)})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face','mapFaceBaseColor','mapFaceNormal'])
  assert.deepEqual(ids(state).sort(),[...stored.keys()])
  assert.equal(state.name,'Hero')
  assert.equal(rows(report,'face state')[0].use,'applied')
  assert.deepEqual(log,['body'])
  assert.deepEqual(progress,[0])
  assert.ok(workers[0].terminated)
})

test('a native body gets the layout first and only moved maps are stored',async()=>{
  const {deps,log,stored,kinds}=setup(native)
  const body=deps.body,steps=[],migrate=deps.migrate,options=[]
  deps.body=async()=>{log.push('body');return body()}
  deps.migrate=async(...args)=>{options.push(args[4]);return migrate(...args)}
  const {state}=await prepareMetaHumanProject(file(good()),{deps,onLayout:()=>steps.push(log.length)})
  assert.deepEqual(log,['body',['layout',3,{},true],'migrate'])
  // The window is told before the layout is asked for.
  assert.deepEqual(steps,[1])
  // Skin colour gets painted gutters and every map keeps its detail.
  assert.deepEqual(options,[{fill:true,least:4096}])
  assert.deepEqual(kinds(),['creator-body','creator-face','petite-v1','petite-v1'])
  assert.ok(ids(state).every(id=>stored.has(id)&&!id.startsWith('held:')))
  assert.equal(state.look.textureOverrides,true)
})

test('a native body without maps asks for no layout',async()=>{
  const {deps,log}=setup(native)
  await prepareMetaHumanProject(file(character({records:plain,states:{body:body5(),face:face(1)}})),{deps})
  assert.deepEqual(log,[])
})

test('a declined layout and a failed move open without maps',async()=>{
  const declined=async()=>{throw new DOMException('Project conversion cancelled.','AbortError')}
  const first=setup({...native,prepareMigration:declined})
  assertNoMaps(await prepareMetaHumanProject(file(good()),{deps:first.deps}),'The map layout was not loaded.')
  assert.ok(!first.log.includes('migrate'))
  assert.deepEqual(first.kinds(),['creator-body','creator-face'])
  const second=setup({...native,migrate:move(()=>{throw Error('no memory')})})
  assertNoMaps(await prepareMetaHumanProject(file(good()),{deps:second.deps}),'The map could not be converted.')
  assert.deepEqual(second.kinds(),['creator-body','creator-face','petite-v1'])
})

test('a dropped map keeps no note and no claim that another version is used',async()=>{
  const {deps}=setup({...native,prepareMigration:async()=>{throw Error('declined')}})
  const build=deps.build
  // As for a named texture: its row has a note, and the generated one is replaced.
  deps.build=async(...args)=>{
    const out=await build(...args)
    const [row]=rows(out.report,'Basecolor')
    row.deviation='texture settings not applied: LODBias'
    out.report.rows.push({...row,use:'replaced',reason:'Another version is used.'})
    return out
  }
  const {report}=await prepareMetaHumanProject(file(good()),{deps})
  const reason='The map layout was not loaded.'
  assert.deepEqual(rows(report,'Basecolor').map(row=>[row.use,row.reason,row.deviation]),
    [['not-applied',reason,undefined],['not-applied',reason,undefined]])
})

for(const stage of ['start','reading','body','save','layout','declined','migrate'])test('cancel at '+stage+' stops the import',async()=>{
  const control=new AbortController(),stop=()=>control.abort()
  const {deps,workers,kinds,log}=setup(native)
  if(stage==='body')deps.body=async()=>{stop();return runtime}
  if(stage==='save'){
    const save=deps.save
    deps.save=async(...args)=>{stop();return save(...args)}
  }
  if(stage==='layout')deps.prepareMigration=async()=>stop()
  if(stage==='declined')deps.prepareMigration=async()=>{stop();throw new DOMException('late','AbortError')}
  if(stage==='migrate')deps.migrate=move(stop)
  if(stage==='start')stop()
  const onProgress=stage==='reading'?stop:undefined
  await assert.rejects(prepareMetaHumanProject(file(good()),{onProgress,signal:control.signal,deps}),{name:'AbortError'})
  assert.ok(workers.every(w=>w.terminated))
  assert.ok(!log.includes('migrate'))
  const stored={save:['creator-body'],layout:['creator-body','creator-face'],declined:['creator-body','creator-face'],
    migrate:['creator-body','creator-face','petite-v1']}
  assert.deepEqual(kinds(),stored[stage]??[])
})

test('a package which cannot be assembled never loads the character',async()=>{
  const {deps,log,stored}=setup()
  await assert.rejects(prepareMetaHumanProject(file(character({records:plain,states:{face:face(1)}})),{deps}),
    /Cannot import this character/)
  assert.deepEqual(log,[])
  assert.equal(stored.size,0)
})

test('a crashed Worker is reported',async()=>{
  const crashed={createWorker:()=>{
    const w={terminate(){},postMessage(){setImmediate(()=>w.onerror({}))}}
    return w
  }}
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps:crashed}),/Close other projects/)
})

test('a worker which cannot receive the package is terminated',async()=>{
  let terminated=false
  const deps={createWorker:()=>({terminate(){terminated=true},postMessage(){throw Error('Failed to send')}})}
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps}),/Failed to send/)
  assert.equal(terminated,true)
})

// Just enough of a document for the dialogs.
function element(tag){
  const listeners={}
  const el={tag,children:[],attributes:{},style:{},className:'',disabled:false,
    append(...kids){el.children.push(...kids)},appendChild(kid){el.children.push(kid)},
    setAttribute(key,value){el.attributes[key]=value},
    addEventListener(type,fn){(listeners[type]??=[]).push(fn)},
    emit(type){
      const event={prevented:false,preventDefault(){event.prevented=true}}
      for(const fn of listeners[type]??[])fn(event)
      return event
    },
    click(){el.oncancel?.()},
    set textContent(value){el.children=[String(value)]},
    get textContent(){return el.children.map(kid=>typeof kid==='string'?kid:kid.textContent).join('')}
  }
  return el
}
const inputs=[]
globalThis.document={createElementNS:(ns,tag)=>element(tag),createElement:tag=>{
  const el=element(tag)
  if(tag==='input')inputs.push(el)
  return el
}}
const find=(el,tag)=>[el,...el.children.filter(kid=>typeof kid!=='string').flatMap(kid=>find(kid,tag))]
  .filter(kid=>kid.tag===tag)
const press=(dialog,label)=>find(dialog.main,'button').find(item=>item.textContent===label)
function editor(){
  const dialogs=[],messages=[],replaced=[],errors=[]
  const ctx={s:{name:'Old'},loading:false,
    notify:message=>messages.push(message),drawer:()=>{},
    // Like the editor, a task reports its error and resolves.
    task:async(label,fn)=>{
      ctx.loading=true
      try{return await fn()}catch(e){errors.push(e.message)}
      finally{ctx.loading=false}
    },
    replace:async(state,options)=>{replaced.push([state,options]);ctx.s=state;return true}}
  const modal=(title,options={})=>{
    const dialog=element('dialog'),main=element('div'),x=element('button')
    dialog.open=true
    dialog.querySelector=()=>x
    const entry={title,dialog,main,x,close:()=>{options.onDismiss?.();dialog.open=false}}
    dialogs.push(entry)
    return {dialog,main,close:entry.close}
  }
  return {ctx,modal,dialogs,messages,replaced,errors}
}
const titles=dialogs=>dialogs.map(d=>[d.title,d.dialog.open])

test('the import opens a new project and says what was not carried over',async()=>{
  const {ctx,modal,dialogs,messages,replaced}=editor()
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps:setup().deps}),true)
  assert.deepEqual(replaced[0][1],{newProject:true,tab:'Body',sub:'Params'})
  assert.equal(ctx.s.name,'Hero')
  assert.deepEqual(messages,[])
  assert.deepEqual(titles(dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.ok(dialogs[0].x.disabled)
  assert.equal(ctx.importingMetaHuman,false)
  const text=dialogs[1].main.textContent
  assert.match(text,/Mouth and skin materials, brows and lashes are not part of this import/)
  assert.match(text,/Carried over.*Face color map/)
  assert.match(text,/Not carried over/)
  assert.ok(text.includes(noBodyColour))
  // An absent part is not listed.
  assert.doesNotMatch(text,/Body normal map|Mustache/)
})

test('a declined replacement closes without a summary, a failed one is shown',async()=>{
  const declined=editor()
  declined.ctx.replace=async()=>false
  assert.equal(await importMetaHuman(declined.ctx,declined.modal,file(good()),{deps:setup().deps}),false)
  assert.deepEqual(titles(declined.dialogs),[['Import MetaHuman',false]])
  const failed=editor()
  failed.ctx.replace=async()=>{throw Error('no room')}
  assert.equal(await importMetaHuman(failed.ctx,failed.modal,file(good()),{deps:setup().deps}),false)
  assert.deepEqual(titles(failed.dialogs),[['Import MetaHuman',false],['Import failed',true]])
  assert.match(failed.dialogs[1].main.textContent,/no room/)
  assert.deepEqual(failed.errors,[])
})

test('a changed or busy project and Cancel leave the open one alone',async()=>{
  for(const [change,message] of [[ctx=>{ctx.s={}},/open project changed/],[ctx=>{ctx.loading=true},/Another task/]]){
    const {ctx,modal,dialogs,replaced}=editor()
    const {deps}=setup({body:async()=>{change(ctx);return runtime}})
    assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
    assert.equal(replaced.length,0)
    assert.match(dialogs[1].main.textContent,message)
  }
  const {ctx,modal,dialogs,replaced,messages}=editor()
  const {deps}=setup({body:async()=>{
    press(dialogs[0],'Cancel').onclick=dialogs[0].close
    dialogs[0].close()
    // A second import while this one is still stopping.
    assert.equal(await importMetaHuman(ctx,modal,file(good())),false)
    return runtime
  }})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
  assert.equal(replaced.length,0)
  assert.equal(dialogs.length,1)
  assert.match(messages[0],/still stopping/)
})

test('nothing starts during another task or a hairstyle preview',async()=>{
  for(const busy of [{loading:true},{hairPreview:{}}]){
    const {ctx,modal,dialogs}=editor()
    Object.assign(ctx,busy)
    assert.equal(await importMetaHuman(ctx,modal,file(good())),false)
    assert.equal(dialogs.length,0)
  }
})

const states={body:body5(),face:face(1)}
// Character states and maps compressed, or one map only.
const compressed=()=>character({states,synthesized:{Basecolor:png(32,32),Normal:png(32,32)}})
const compressedMap=()=>character({states,records:plain,synthesized:{Normal:png(32,32)},
  overrides:{face:{Basecolor:path('T_D')}},
  textures:{T_D:{width:32,height:32,stored:new Uint8Array(4*32*32).fill(255),payload:{method:3}}}})
const reply=(value,status=200)=>async()=>new Response(JSON.stringify(value),{status})
const noRequest=async()=>assert.fail('No request is allowed.')

// The real decompress function, against what is missing on this computer.
const missing={
  library:{web:false,localFetch:reply({available:false,reason:'library'})},
  companion:{web:true,ensureCompanion:async()=>false,localFetch:noRequest},
  permission:{web:false,localFetch:reply({permission:'decoder'},403)},
  update:{web:true,ensureCompanion:async()=>true,localFetch:noRequest,
    currentCompanion:()=>({services:{packages:{available:true,api:1}}})}
}
for(const [name,answers] of Object.entries(missing))test('a missing '+name+' ends a compressed import and says what to do',async()=>{
  for(const bytes of [compressed(),compressedMap()]){
    const {ctx,modal,dialogs,replaced}=editor(),open=ctx.s
    const {deps,workers,stored,log}=setup({decompressor:({signal})=>companionDecompressor({signal,deps:answers})})
    assert.equal(await importMetaHuman(ctx,modal,file(bytes),{deps}),false)
    assert.equal(ctx.s,open)
    assert.equal(replaced.length+stored.size,0)
    assert.deepEqual(log,[])
    assert.ok(workers[0].terminated)
    assert.deepEqual(titles(dialogs),[['Import MetaHuman',false],['Import failed',true]])
    assert.ok(dialogs[1].main.textContent.includes(decoderMessages[name]))
    const links=find(dialogs[1].main,'a').map(link=>link.attributes.href)
    if(name==='library'||name==='companion')assert.deepEqual(links,[decoderHelp])
    else assert.equal(links.length,name==='update'?1:0)
    assert.equal(!!press(dialogs[1],'Allow unpacking'),name==='permission')
  }
})

test('one map which cannot be unpacked is left out, and the summary says why',async()=>{
  for(const status of [400,413,422]){
    const answers={web:false,localFetch:async(_,url)=>new Response('{"available":true}',{status:url===decoderRoute?200:status})}
    const {ctx,modal,dialogs,replaced}=editor()
    const {deps}=setup({decompressor:({signal})=>companionDecompressor({signal,deps:answers})})
    assert.equal(await importMetaHuman(ctx,modal,file(compressedMap()),{deps}),true,String(status))
    assert.equal(replaced.length,1)
    assert.ok(!ctx.s.attachments.mapFaceBaseColor&&ctx.s.attachments.mapFaceNormal)
    const text=dialogs[1].main.textContent
    assert.ok(text.includes('Not carried over'))
    const why=status===413?'This part of the package is too large to unpack.':decoderMessages.failed
    assert.ok(text.includes('Face color map: Decompression failed · '+why),text)
  }
})

test('the page takes a view and passes on only a hash check which was done',async()=>{
  const view=data=>{
    const wider=new Uint8Array(data.length+8)
    wider.set(data,4)
    return wider.subarray(4,4+data.length)
  }
  for(const [given,expected] of [[out=>view(out),false],[out=>({data:out,hashChecked:'yes'}),false],
    [out=>({data:view(out),hashChecked:true}),true]]){
    const {deps}=setup(),answers=[],create=deps.createWorker
    deps.createWorker=()=>{
      const w=create(),post=w.postMessage
      w.postMessage=(message,transfer)=>{
        if(message.id!==undefined)answers.push(message.hashChecked)
        post(message,transfer)
      }
      return w
    }
    await prepareMetaHumanProject(file(compressed()),{decompress:input=>given(decompress(input)),deps})
    assert.ok(answers.length&&answers.every(x=>x===expected),String(answers))
  }
})

test('the error of one buffer keeps its code',async()=>{
  const {deps}=setup(),answers=[],create=deps.createWorker
  deps.createWorker=()=>{
    const w=create(),post=w.postMessage
    w.postMessage=(message,transfer)=>{
      if(message.id!==undefined)answers.push(message)
      post(message,transfer)
    }
    return w
  }
  const broken=async()=>{throw Object.assign(Error('broken'),{code:'busy'})}
  await assert.rejects(prepareMetaHumanProject(file(compressed()),{decompress:broken,deps}),/Cannot import this character/)
  assert.ok(answers.length&&answers.every(x=>x.error==='broken'&&x.code==='busy'))
})

test('without a given function the import asks for one, with its own cancel',async()=>{
  const control=new AbortController(),made=[]
  const {deps}=setup({decompressor:options=>{made.push(options);return decompress}})
  await prepareMetaHumanProject(file(compressed()),{deps,signal:control.signal})
  assert.deepEqual(made,[{signal:control.signal}])
})

// The real decompress function against a service which refuses as Companion does
// until the permission is given.
function permission(allow){
  const state={granted:false,requests:[]}
  const localFetch=async(key,url)=>{
    state.requests.push(url)
    return reply({permission:'decoder'},403)()
  }
  installCompanion({allow:name=>allow(name,state)})
  const decompressor=({signal})=>{
    const real=companionDecompressor({signal,deps:{web:false,localFetch}})
    // The service stands in only for the permission, not for the unpacking.
    return async buffer=>state.granted?decompress(buffer):real(buffer)
  }
  const {deps,stored}=setup({decompressor})
  return {state,deps,stored}
}
async function refused(allow){
  const view=editor(),service=permission(allow)
  await importMetaHuman(view.ctx,view.modal,file(compressed()),{deps:service.deps})
  const failure=view.dialogs[1]
  assert.ok(failure.main.textContent.includes(decoderMessages.permission))
  return {...view,...service,failure,button:press(failure,'Allow unpacking')}
}

test('the permission is asked in the click and the same file is imported again',async()=>{
  let button,answer
  const names=[]
  const view=await refused((name,state)=>{
    // Companion is asked before anything else in the click.
    assert.equal(button.disabled,false)
    names.push(name)
    return new Promise(resolve=>{answer=()=>{state.granted=true;resolve(true)}})
  })
  button=view.button
  const done=button.onclick()
  assert.deepEqual(names,['decoder'])
  assert.equal(button.disabled,true)
  answer()
  assert.equal(await done,true)
  assert.equal(view.ctx.s.name,'Hero')
  assert.deepEqual(titles(view.dialogs).slice(1),
    [['Import failed',false],['Import MetaHuman',false],['MetaHuman imported',true]])
})

test('a refused or failed permission keeps the window and tries nothing by itself',async()=>{
  for(const [allow,message] of [[async()=>false,/Unpacking was not allowed/],
    [async()=>{throw Error('Allow pop-ups')},/Allow pop-ups/]]){
    const view=await refused(allow),requests=view.state.requests.length
    await view.button.onclick()
    assert.match(view.failure.main.textContent,message)
    assert.equal(view.button.disabled,false)
    assert.equal(view.dialogs.length,2)
    assert.ok(view.failure.dialog.open)
    assert.equal(view.state.requests.length,requests)
  }
})

test('a window closed while waiting starts nothing',async()=>{
  const view=await refused(async()=>true)
  const done=view.button.onclick()
  view.failure.close()
  await done
  assert.equal(view.dialogs.length,2)
  assert.equal(view.replaced.length,0)
})

// The memory which the browser reports. Node reports none.
async function withMemory(value,run){
  const before=Object.getOwnPropertyDescriptor(navigator,'deviceMemory')
  Object.defineProperty(navigator,'deviceMemory',{configurable:true,value})
  try{await run()}
  finally{
    if(before)Object.defineProperty(navigator,'deviceMemory',before)
    else delete navigator.deviceMemory
  }
}

test('a package which is too large for the device is refused before anything starts',async()=>{
  assert.equal(limits.archive,1024**3)
  const tooLarge='This package is too large. Choose a .mhpkg file up to 1 GiB.'
  const noMemory='This device may not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'
  for(const [memory,size,message] of [[undefined,256e6+1,noMemory],[NaN,256e6+1,noMemory],[8,limits.archive+1,tooLarge],
    [4,256e6+1,noMemory],[4,limits.archive+1,noMemory]])await withMemory(memory,async()=>{
    const {ctx,modal,dialogs,messages}=editor()
    let workers=0
    const deps={createWorker:()=>{workers++;throw Error('not expected')}}
    assert.equal(await importMetaHuman(ctx,modal,{name:'Hero.mhpkg',size},{deps}),false)
    assert.deepEqual(messages,[message],memory+' '+size)
    assert.equal(dialogs.length,0)
    assert.equal(workers,0)
  })
})

test('direct project preparation refuses oversized metadata before creating a worker',async()=>{
  const tooLarge='This package is too large. Choose a .mhpkg file up to 1 GiB.'
  const noMemory='This device may not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'
  for(const [memory,size,message] of [[undefined,256e6+1,noMemory],[NaN,256e6+1,noMemory],[8,limits.archive+1,tooLarge],
    [4,256e6+1,noMemory],[4,limits.archive+1,noMemory]])await withMemory(memory,async()=>{
    let workerCalls=0,reads=0
    const deps={createWorker:()=>{workerCalls++;throw Error('unexpected worker')}}
    const file={name:'Large.mhpkg',size,arrayBuffer:async()=>{reads++;throw Error('unexpected file read')}}
    await assert.rejects(prepareMetaHumanProject(file,{deps}),{message})
    assert.deepEqual([workerCalls,reads],[0,0])
  })
})

test('a package within the limit of the device is read',async()=>{
  for(const [memory,size] of [[undefined,256e6],[8,limits.archive],[32,limits.archive],[4,256e6]])
    await withMemory(memory,async()=>{
      const {ctx,modal,dialogs,messages}=editor()
      let workers=0
      const deps={createWorker:()=>{workers++;throw Error('no worker here')}}
      assert.equal(await importMetaHuman(ctx,modal,{name:'Hero.mhpkg',size},{deps}),false)
      assert.equal(dialogs[0].title,'Import MetaHuman',memory+' '+size)
      assert.equal(workers,1)
      assert.deepEqual(messages,[])
    })
})

test('Import file delegates .mhpkg size checks and still limits other files',async t=>{
  const calls=globalThis.imported=[]
  const stub='export async function importMetaHuman(ctx,modal,file){globalThis.imported.push(file.name)}'
  const hooks=registerHooks({
    resolve(specifier,context,next){
      if(specifier==='./metahuman-import.js'&&context.parentURL?.endsWith('/app/dialogs.js'))
        return {url:'data:text/javascript,'+encodeURIComponent(stub),shortCircuit:true}
      return next(specifier,context)
    },
    // The character runtime and its packages stay out.
    load(url,context,next){
      const source=url.endsWith('.css')?''
        :url.endsWith('/app/runtime.js')?'export const stateFor=()=>({})'
        :url.endsWith('/epic/tables.js')?'export default {}'
        :url.endsWith('/posing/solver-data.js')?'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'
        :undefined
      return source===undefined?next(url,context):{format:'module',source,shortCircuit:true}
    }
  })
  t.after(()=>{hooks.deregister();delete globalThis.imported})
  const {bindDialogs}=await import('../../src/app/dialogs.js')
  const notices=[],ctx={s:{engine:'epic'},notify:message=>notices.push(message)}
  bindDialogs(ctx)
  await ctx.importAny()
  assert.ok(inputs.at(-1).attributes.accept.split(',').includes('.mhpkg'))
  await ctx.importAny({name:'Hero.MHPKG',size:256e6})
  assert.deepEqual(calls,['Hero.MHPKG'])
  await ctx.importAny({name:'Large.mhpkg',size:256e6+1})
  await ctx.importAny({name:'Large.json',size:256e6+1})
  assert.deepEqual(calls,['Hero.MHPKG','Large.mhpkg'])
  assert.deepEqual(notices,['The file exceeds its supported size.'])
})

const shirtPath='/Game/Clothing/WI_PlainShirt.WI_PlainShirt'
const clad=()=>character({records:plain,states:{body:body5(),face:face(1)},selections:{Outfits:shirtPath},
  info:manifest({},{bContainsClothing:true}),
  files:{'Cloth.bin':new Uint8Array(1),'Other.bin':new Uint8Array(1)}})

// An import of a character with clothing. add stands for the step of the page
// which wears it. answers: whether the second Worker gets to answer.
function dressed(add,{answers=true,clothes,decompressor}={}){
  const view=editor(),sent=[]
  const {deps,workers}=setup({
    ...decompressor&&{decompressor},
    createWorker:()=>{
      const second=workers.length>0,w=worker(second?{encode:async()=>assert.fail('encode'),...clothes&&{clothes}}:undefined)
      const post=w.postMessage
      w.postMessage=(message,transfer)=>{
        if(message.file)sent.push({message,opened:view.replaced.length})
        if(!second||answers)post(message,transfer)
      }
      workers.push(w)
      return w
    },
    addClothing:add
  })
  const source=file(clad())
  const done=importMetaHuman(view.ctx,view.modal,source,{deps})
  const summary=()=>view.dialogs[1].main.textContent
  return {...view,done,deps,workers,sent,source,summary}
}
const wearing=async(ctx,items,{read})=>{
  await read(()=>{})
  return {rows:[{part:'Plain shirt',read:'read',use:'applied',reason:'Worn.'}],used:['Cloth.bin']}
}

test('the clothing is read by a second Worker once the character is open, and its rows take their place',async()=>{
  let given
  const view=dressed((ctx,items,options)=>{
    given=items
    return wearing(ctx,items,options)
  })
  assert.equal(await view.done,true)
  assert.deepEqual(given,[{slot:'Outfits',item:shirtPath}])
  assert.deepEqual(view.sent.map(x=>x.opened),[0,1])
  assert.deepEqual(view.sent[1].message,{file:view.source,garments:given})
  assert.ok(view.workers.length===2&&view.workers.every(w=>w.terminated))
  assert.deepEqual(titles(view.dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  const text=view.summary()
  assert.match(text,/Carried over.*Plain shirt: Worn\./)
  assert.match(text,/Other\.bin/)
  assert.doesNotMatch(text,/Cloth\.bin|Outfits/)
  // The manifest says that there is clothing, and it was read.
  assert.doesNotMatch(text,/Clothing inside the package is not read/)
})

test('without clothing one Worker does the import and nothing is added',async()=>{
  const view=editor()
  const {deps,workers}=setup({addClothing:async()=>assert.fail('There is nothing to add.')})
  assert.equal(await importMetaHuman(view.ctx,view.modal,file(good()),{deps}),true)
  assert.equal(workers.length,1)
})

for(const [name,stop] of [
  ['Skip clothing',dialog=>press(dialog,'Skip clothing').onclick()],
  ['X',dialog=>dialog.close()],
  ['Esc',dialog=>{
    assert.equal(dialog.dialog.emit('cancel').prevented,false)
    dialog.dialog.emit('close')
  }]
])test(name+' ends the second Worker and the summary is still shown',async()=>{
  const view=dressed(async(ctx,items,{read,signal,onProgress})=>{
    onProgress('Reading the clothing…')
    const [dialog]=view.dialogs
    assert.equal(press(dialog,'Skip clothing').disabled,false)
    assert.equal(dialog.x.disabled,false)
    assert.match(dialog.main.textContent,/Reading the clothing…/)
    setImmediate(()=>stop(dialog))
    await assert.rejects(read(()=>{}),{name:'AbortError'})
    assert.ok(signal.aborted)
    return {rows:[{part:'Plain shirt',read:'unread',use:'not-applied',reason:'The clothing was skipped.'}],used:[]}
  },{answers:false})
  assert.equal(await view.done,true)
  assert.ok(view.workers.length===2&&view.workers[1].terminated)
  assert.equal(view.ctx.s.name,'Hero')
  assert.match(view.summary(),/Plain shirt: The clothing was skipped\./)
})

test('the window cannot be closed while the character opens or the clothing is put on',async()=>{
  const closed=dialog=>{
    assert.equal(press(dialog,dialog.label).disabled,true)
    assert.equal(dialog.x.disabled,true)
    assert.equal(dialog.dialog.emit('cancel').prevented,true)
  }
  let applied=false
  const view=dressed(async(ctx,items,{signal,onApply})=>{
    const [dialog]=view.dialogs
    onApply()
    dialog.label='Skip clothing'
    closed(dialog)
    assert.ok(!signal.aborted)
    applied=true
    return {rows:[],used:[]}
  })
  const replace=view.ctx.replace
  view.ctx.replace=async(...args)=>{
    const [dialog]=view.dialogs
    dialog.label='Cancel'
    closed(dialog)
    return replace(...args)
  }
  assert.equal(await view.done,true)
  assert.ok(applied)
})

// One buffer as the clothing asks for it.
const buffer=()=>({method:3,compressor:8,rawSize:1,blocks:[{data:new Uint8Array(1),rawSize:1}]})

// A garment as the reader takes it: a square of cloth, one joint and a material
// which names its three textures. packed: its mesh and textures are compressed.
const clothes='/Game/Characters/Hero/'
const inside=(folder,name)=>clothes+folder+'/'+name+'.'+name
const properties=(type,props)=>[['StructProperty',[type]],0,(w,p)=>p.props(w,props)]
const many=values=>list(values)
function meshBytes(){
  const element=(name,number,attributes)=>({name,number,attributes})
  const elements=[
    element('Vertices',4,[['Position ',1,1,[-10,0,100, 10,0,100, 10,0,120, -10,0,120]],
      ['SkinWeights',4,0,[[65535],[65535],[65535],[65535]]]]),
    element('VertexInstances',4,[['VertexIndex',4,1,[0,1,2,3]],['TextureCoordinate',2,1,[0,0, 1,0, 1,1, 0,1]]]),
    element('Triangles',2,[['VertexInstanceIndex',4,3,[0,1,2,0,2,3]]]),
    element('PolygonGroups',1,[])]
  const w=new Out().i32(elements.length)
  for(const {name,number,attributes} of elements){
    w.string(name).i32(1).i32(number).u32(2**number-1).i32(0).i32(number).i32(attributes.length)
    for(const [attribute,type,extent,values] of attributes){
      w.string(attribute).u32(type).u32(extent).i32(number).i32(1)
      const size={1:12,2:8,4:4}[type]
      if(extent){
        w.i32(extent).i32(size).i32(values.length/(type===4?1:size/4))
        for(const x of values)type===4?w.i32(x):w.f32(x)
      }else{
        // One chunk: the values, then where each element starts, its count and
        // its room.
        w.i32(1).i32(values.flat().length)
        for(const x of values.flat())w.u32(x)
        w.i32(values.length)
        let start=0
        for(const own of values){w.i32(start);start+=own.length}
        for(const own of [...values,...values])w.i32(own.length)
        w.i32(values.length).i32(0)
      }
      // The default value and the flags.
      w.raw(new Uint8Array(size)).u32(32)
    }
  }
  return w.done()
}
function meshAsset(method){
  let names
  const keep=[['IntProperty'],0,(w,p)=>{names=p;w.i32(0)}]
  return asset({exports:[
    {cls:'SkeletalMesh',name:'Mesh',props:{Kept:keep,SourceModels:many([properties('SkeletalMeshSourceModel',
      {VertexCount:int(4),TriangleCount:int(2),MeshDescriptionBulkData:[['ObjectProperty'],0,w=>w.i32(2)]})])},
    get tail(){
      const w=new Out().raw(new Uint8Array(58)).i32(0).i32(1)
      names.name(w,'root')
      w.i32(-1).string('root').i32(1)
      for(const x of [0,0,0,1,0,0,0,1,1,1])w.num('setFloat64',8,x)
      return w.done()
    }},
    {cls:'SkeletalMeshDescriptionBulkData',name:'SkeletalMeshDescriptionBulkData_0',
      records:[{raw:meshBytes(),method}],tail:new Uint8Array(20)}
  ]})
}
function garmentFiles(folder,packed){
  const method=packed?3:0
  const texture=(name,pixel,props)=>textureAsset({name,width:4,height:4,payload:{method},props,
    stored:Uint8Array.from({length:64},(_,i)=>pixel[i%4])})
  const named=(name,target)=>properties('TextureParameterValue',{
    ParameterInfo:properties('MaterialParameterInfo',{Name:nameValue(name)}),
    ParameterValue:object(inside(folder,target))})
  const one=(cls,name,props)=>asset({exports:[{cls,name,props}]})
  const files={
    ['WI_'+folder]:one('MetaHumanWardrobeItem','WI_'+folder,{PrincipalAsset:soft(inside(folder,'OA'))}),
    OA:one('ChaosOutfitAsset','OA',{Cloth:many([object(inside(folder,'Mesh'))]),
      Materials:many([properties('SkeletalMaterial',{MaterialInterface:object(inside(folder,'MI'))})])}),
    Mesh:meshAsset(method),
    MI:one('MaterialInstanceConstant','MI',{TextureParameterValues:many([named('Basecolor','D'),
      named('Normal','N'),named('ORM','ORM')])}),
    D:texture('D',[0,0,100,255]),
    N:texture('N',[255,128,128,255],{SRGB:bool(false)}),
    ORM:texture('ORM',[30,60,90,255],{SRGB:bool(false)})
  }
  return Object.fromEntries(Object.entries(files).map(([name,bytes])=>[folder+'/'+name+'.uasset',bytes]))
}
// One stored garment between nothing and two compressed ones. The character
// itself is stored.
const partlyPacked=()=>character({records:plain,states:{body:body5(),face:face(1)},
  selections:{Outfits:inside('Plain','WI_Plain'),Tops:inside('Packed','WI_Packed'),Bottoms:inside('Other','WI_Other')},
  info:manifest({},{bContainsClothing:true}),
  files:{...garmentFiles('Plain',false),...garmentFiles('Packed',true),...garmentFiles('Other',true)}})

// The data of the private character pack, which the wearing step imports.
const packStubs={
  '/src/epic/tables.js':'export default {textiles:[]}',
  '/src/posing/solver-data.js':'export const drivers=[],twists=[],count=0,rows=0,columns=0,basis=[],packed=[],predictor=[]',
  '/src/posing/index.js':'export const createPoser=()=>()=>{throw Error("No poser")},createBindCleanup=()=>{},loadPoseSkin=()=>{}'
}
// A standing box as the body, wound outward.
const box=Float32Array.from([0,1,2,3,4,5,6,7].flatMap(i=>[i&1?.2:-.2,i&2?1.7:0,i&4?.1:-.1]))
const boxFaces=Uint32Array.from([0,3,1,0,2,3, 4,7,6,4,5,7, 0,5,4,0,1,5, 2,7,3,2,6,7, 0,6,2,0,4,6, 1,7,5,1,3,7])

// requests: what reaches the service before and after the refusal.
const refusals={
  library:{message:'library',requests:1},
  permission:{message:'permission',requests:1},
  // Status, the mesh of the first compressed garment, then nothing answers.
  'lost Companion':{message:'companion',requests:3}
}
for(const [name,{message,requests}] of Object.entries(refusals))
test('a '+name+' costs only the compressed garments, the stored one is worn with its maps',async t=>{
  const hooks=registerHooks({load(url,context,next){
    if(url.endsWith('.css'))return {format:'module',shortCircuit:true,source:''}
    const stub=Object.keys(packStubs).find(end=>url.endsWith(end))
    return stub?{format:'module',shortCircuit:true,source:packStubs[stub]}:next(url,context)
  }})
  t.after(()=>hooks.deregister())
  let asked=0,buffer
  const lost={web:false,localFetch:async(_,url)=>{
    if(url===decoderRoute)return new Response('{"available":true}')
    // The first buffer is unpacked, then the connection is gone.
    if(asked>2)throw Error('offline')
    return new Response(decompress(buffer))
  }}
  const answers=missing[name]??lost
  const decompressor=({signal})=>{
    const real=companionDecompressor({signal,deps:{...answers,localFetch:(...args)=>{
      asked++
      return answers.localFetch(...args)
    }}})
    return input=>real(buffer=input)
  }
  const encode=({data,width,height})=>{
    const bytes=new Uint8Array(64)
    bytes.set(png(width,height))
    bytes.set([0,0,0,13],8)
    bytes.set(data.subarray(0,4),40)
    return {bytes,width,height}
  }
  const {ctx,modal,dialogs}=editor()
  Object.assign(ctx,{body:{jointNames:['root'],parents:[-1],triangles:boxFaces},
    model:{restPositions:box,restJoints:Float32Array.of(0,.9,0),restRotations:Float32Array.of(0,0,0,1)},
    origin:{},files:{recovery:{changed:()=>{}}},edit:write=>write(ctx.s)})
  const saved=[]
  const {deps}=setup({decompressor,createWorker:()=>worker({encode}),clothing:{
    fit:async()=>({positions:Float32Array.of(-.1,1,.11, .1,1,.11, .1,1.2,.11, -.1,1.2,.11),category:'top',
      mask:{restored:0},skin:{joints:['root'],bindJoints:[0,.9,0],influences:1,indices:new Uint16Array(4),
        weights:new Float32Array(4).fill(1)}}),
    save:async bytes=>{saved.push(bytes)}
  }})
  assert.equal(await importMetaHuman(ctx,modal,file(partlyPacked()),{deps}),true)
  assert.equal(ctx.s.name,'Hero')
  assert.deepEqual(titles(dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.deepEqual(ctx.s.wardrobe?.items.map(item=>item.name),['Plain'])
  const {material}=ctx.s.wardrobe.items[0].regions.whole
  assert.ok(material.colorMap&&material.normalMap&&material.roughnessMap)
  assert.equal(saved.length,3)
  const text=dialogs[1].main.textContent
  assert.ok(text.includes('Packed, Other: '+decoderMessages[message]),text)
  assert.equal(asked,requests)
})

test('one garment buffer which cannot be unpacked costs only itself',async()=>{
  let garments,asked=0
  const view=dressed(async(ctx,items,{read})=>{
    ({garments}=await read(()=>{}))
    return {rows:[],used:[]}
  },{decompressor:()=>async()=>{
    if(!asked++)throw Error('broken')
    return new Uint8Array(1)
  },clothes:async(pkg,items,{decompress})=>{
    const out=[]
    for(const name of ['first','second'])
      try{out.push({name,length:(await decompress(buffer())).data.length})}
      catch(e){out.push({name,reason:e.message})}
    return out
  }})
  assert.equal(await view.done,true)
  assert.deepEqual(garments,[{name:'first',reason:'broken'},{name:'second',length:1}])
})

test('packages without compressed data ask nothing of the decompressor, with or without clothing',async()=>{
  const deps={web:true,ensureCompanion:noRequest,localFetch:noRequest}
  const decompressor=({signal})=>companionDecompressor({signal,deps})
  const bare=setup({decompressor}),view=editor()
  assert.equal(await importMetaHuman(view.ctx,view.modal,file(good()),{deps:bare.deps}),true)
  let garments
  const clad=dressed(async(ctx,items,{read})=>{
    ({garments}=await read(()=>{}))
    return {rows:[],used:[]}
  },{decompressor})
  assert.equal(await clad.done,true)
  assert.equal(garments.length,1)
})

// A decompressor whose answers wait for the test. posted holds the answers
// which reach a Worker.
function held(){
  const state={signals:[],waiting:[],posted:[]}
  state.decompressor=({signal})=>{
    state.signals.push(signal)
    return input=>new Promise(resolve=>state.waiting.push(()=>resolve(new Uint8Array(input.rawSize))))
  }
  state.watch=create=>()=>{
    const w=create(),post=w.postMessage
    w.postMessage=(message,transfer)=>{
      if(message.id!==undefined)state.posted.push(message.id)
      post(message,transfer)
    }
    return w
  }
  return state
}
const until=async done=>{while(!done())await new Promise(resolve=>setImmediate(resolve))}

test('Skip clothing ends only the clothing, and a late answer goes nowhere',async()=>{
  const hold=held()
  let skipped
  const view=dressed(async(ctx,items,{read})=>{
    const done=read(()=>{})
    await until(()=>hold.waiting.length)
    press(view.dialogs[0],'Skip clothing').onclick()
    await assert.rejects(done,{name:'AbortError'})
    skipped=true
    return {rows:[],used:[]}
  },{decompressor:hold.decompressor,clothes:async(pkg,items,{decompress})=>
    decompress({method:3,compressor:8,rawSize:4,blocks:[{data:new Uint8Array(2),rawSize:4}]})})
  view.deps.createWorker=hold.watch(view.deps.createWorker)
  assert.equal(await view.done,true)
  assert.ok(skipped)
  assert.equal(view.ctx.s.name,'Hero')
  // Each job asked for its own decompressor with its own signal.
  assert.deepEqual(hold.signals.map(signal=>signal.aborted),[false,true])
  assert.notEqual(hold.signals[0],hold.signals[1])
  hold.waiting[0]()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(hold.posted,[])
})

test('Cancel ends the reading and its decompressor, and a late answer goes nowhere',async()=>{
  const hold=held(),{ctx,modal,dialogs,replaced}=editor()
  const {deps,workers,log}=setup({decompressor:hold.decompressor})
  deps.createWorker=hold.watch(deps.createWorker)
  const done=importMetaHuman(ctx,modal,file(compressed()),{deps})
  await until(()=>hold.waiting.length)
  dialogs[0].close()
  assert.equal(await done,false)
  assert.ok(hold.signals.length===1&&hold.signals[0].aborted)
  assert.ok(workers.length===1&&workers[0].terminated)
  hold.waiting[0]()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(hold.posted,[])
  assert.equal(replaced.length,0)
  assert.deepEqual(log,[])
})

test('a step of clothing which does not load names every item and keeps the character',async t=>{
  t.mock.method(console,'error',()=>{})
  const view=dressed(async()=>{throw Error('Failed to fetch a module.')})
  assert.equal(await view.done,true)
  assert.equal(view.ctx.s.name,'Hero')
  assert.deepEqual(titles(view.dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.match(view.summary(),/Plain shirt: The garment could not be worn: Failed to fetch a module\./)
  assert.doesNotMatch(view.summary(),/Outfits/)
})

const hairPath='/Game/Characters/Hero/Hero/WI_H.WI_H'
const hairEntries=['Hero/WI_H.uasset','Hero/Strands.uasset']
const hairReader=read=>({
  files:()=>({used:hairEntries}),
  read:read??(async()=>({bytes:new Uint8Array(3),strands:2,points:4,loose:0}))
})

// An import of a character with a hairstyle, and with clothing unless that is
// turned off. addHair and add stand for the steps of the page, and without
// addHair the real one runs. answers: whether the Worker of the hair answers.
function styled({addHair,add=wearing,clothing=true,answers=true,hair=hairReader(),save,decompressor}={}){
  const view=editor(),sent=[],starts=[]
  const head=width=>{
    const out=new Float32Array(3*vertices)
    out[3*9958]=width
    return out
  }
  Object.assign(view.ctx,{model:{restPositions:head(.3)},origin:{},files:{recovery:{changed:()=>{}}},
    snapshot:()=>structuredClone(view.ctx.s),setup:async state=>{view.ctx.s=state}})
  const {deps,workers}=setup({
    createWorker:()=>{
      const step=workers.length>0,w=worker(step?{hair,encode:async()=>assert.fail('encode')}:undefined)
      const post=w.postMessage
      w.postMessage=(message,transfer)=>{
        if(message.file)sent.push(message)
        if(!message.hair||answers)post(message,transfer)
      }
      workers.push(w)
      return w
    },
    addClothing:(ctx,items,options)=>{
      starts.push(options.start)
      return add(ctx,items,options)
    },
    ...addHair&&{addHair},
    ...decompressor&&{decompressor},
    hair:{skin:async()=>head(.2),save:save??(async entries=>entries.map(([,name])=>({id:name,name})))}
  })
  const source=file(character({records:plain,states:{body:body5(),face:face(1)},
    instance:fullSelections({Hair:hairPath,...clothing&&{Outfits:shirtPath}}),info:manifest({},{bContainsGrooms:true}),
    files:Object.fromEntries(hairEntries.map(name=>[name,new Uint8Array(1)]))}))
  const done=importMetaHuman(view.ctx,view.modal,source,{deps})
  const summary=()=>view.dialogs[1].main.textContent
  return {...view,done,workers,sent,starts,source,summary}
}
const hairRow=reason=>({rows:[{part:'Hair',read:'unread',use:'not-applied',source:hairPath,reason}],used:[]})

test('the hair is added before the clothing, each by its own Worker',async()=>{
  let given
  const view=styled({addHair:async(ctx,item,{read,start})=>{
    assert.equal(start,ctx.s)
    given=item
    await read({item,target:new Float32Array(3),scale:1})
    ctx.s={...ctx.s,haired:true}
    return hairRow('Added.')
  }})
  assert.equal(await view.done,true)
  assert.equal(given,hairPath)
  assert.deepEqual(view.sent.map(message=>Object.keys(message).sort()),
    [['file'],['file','hair'],['file','garments']])
  assert.deepEqual(view.sent[1],{file:view.source,hair:{item:hairPath,target:new Float32Array(3),scale:1}})
  // The clothing is for the project which already has the hair.
  assert.ok(view.starts[0].haired)
  assert.ok(view.workers.length===3&&view.workers.every(w=>w.terminated))
  assert.match(view.summary(),/Hair: Added\./)
  assert.match(view.summary(),/Plain shirt: Worn\./)
})

test('Skip hair ends its Worker and the clothing is still read',async()=>{
  const view=styled({answers:false,addHair:async(ctx,item,{read,signal})=>{
    const [dialog]=view.dialogs
    assert.equal(press(dialog,'Skip hair').disabled,false)
    assert.match(dialog.main.textContent,/Adding hair…/)
    setImmediate(()=>press(dialog,'Skip hair').onclick())
    await assert.rejects(read({item}),{name:'AbortError'})
    assert.ok(signal.aborted)
    return hairRow('The hair was skipped.')
  },add:async(ctx,items,options)=>{
    assert.ok(!options.signal.aborted)
    assert.ok(press(view.dialogs[0],'Skip clothing'))
    return wearing(ctx,items,options)
  }})
  assert.equal(await view.done,true)
  assert.ok(view.workers.length===3&&view.workers[1].terminated)
  assert.match(view.summary(),/Hair: The hair was skipped\./)
  assert.match(view.summary(),/Plain shirt: Worn\./)
})

test('a double click on Skip hair does not skip the clothing',async()=>{
  let second,keyboard
  const view=styled({addHair:async()=>{
    press(view.dialogs[0],'Skip hair').onclick({detail:1})
    return hairRow('The hair was skipped.')
  },add:async(ctx,items,{signal})=>{
    const skip=press(view.dialogs[0],'Skip clothing')
    skip.onclick({detail:2})
    second=signal.aborted
    // A click made by the keyboard has no count.
    skip.onclick({detail:0})
    keyboard=signal.aborted
    return {rows:[],used:[]}
  }})
  assert.equal(await view.done,true)
  assert.deepEqual([second,keyboard],[false,true])
})

for(const [name,stop] of [
  ['X',dialog=>dialog.close()],
  ['Esc',dialog=>{
    assert.equal(dialog.dialog.emit('cancel').prevented,false)
    dialog.dialog.emit('close')
  }]
])test(name+' during the hair skips the clothing too, and the summary is shown',async()=>{
  let skipped
  const view=styled({answers:false,addHair:async(ctx,item,{read,signal})=>{
    setImmediate(()=>stop(view.dialogs[0]))
    await assert.rejects(read({item}),{name:'AbortError'})
    assert.ok(signal.aborted)
    return hairRow('The hair was skipped.')
  },add:async(ctx,items,{signal})=>{
    skipped=signal.aborted
    return {rows:[],used:[]}
  }})
  assert.equal(await view.done,true)
  assert.equal(skipped,true)
  assert.deepEqual(titles(view.dialogs),[['Import MetaHuman',false],['MetaHuman imported',true]])
  assert.match(view.summary(),/Hair: The hair was skipped\./)
})

test('the buttons are off while the hair is applied',async()=>{
  let applied,enabled
  const view=styled({addHair:async(ctx,item,{onApply,signal})=>{
    const [dialog]=view.dialogs
    onApply()
    assert.equal(press(dialog,'Skip hair').disabled,true)
    assert.equal(dialog.x.disabled,true)
    assert.equal(dialog.dialog.emit('cancel').prevented,true)
    assert.ok(!signal.aborted)
    applied=true
    return hairRow('Added.')
  },add:async()=>{
    const [dialog]=view.dialogs
    enabled=!press(dialog,'Skip clothing').disabled&&!dialog.x.disabled
    return {rows:[],used:[]}
  }})
  assert.equal(await view.done,true)
  assert.ok(applied&&enabled)
})

test('hair without clothing',async()=>{
  const view=styled({clothing:false,add:()=>assert.fail('There is nothing to wear.')})
  assert.equal(await view.done,true)
  assert.equal(view.workers.length,2)
  assert.ok(view.ctx.s.attachments.groomHair&&view.ctx.s.attachments.groomSkin)
  assert.match(view.summary(),/Carried over.*Hair: 2 strands, 4 points\./)
})

test('a project switch during the hair step cannot put the clothing on the next project',async()=>{
  const other={name:'Other'}
  const view=styled({save:async()=>{
    view.ctx.s=other
    view.ctx.origin={}
    return {id:'late'}
  }})
  assert.equal(await view.done,false)
  assert.equal(view.ctx.s,other)
  assert.equal(view.starts.length,0)
  assert.match(view.summary(),/open project changed/)
})

test('a failed rollback stops before clothing or a successful import summary',async t=>{
  t.mock.method(console,'error',()=>{})
  const view=styled()
  view.ctx.setup=async(state,{restore})=>{throw Error(restore?'lost wearer':'cannot attach')}
  assert.equal(await view.done,false)
  assert.equal(view.starts.length,0)
  assert.equal(view.dialogs[1].title,'Import failed')
  assert.match(view.summary(),/lost wearer/)
})

// A compressed hairstyle in a package whose character is stored uncompressed.
const packedHair=()=>hairReader(async(files,{decompress})=>{
  const {data}=await decompress({method:3,compressor:8,rawSize:4,blocks:[{data:new Uint8Array([2,5]),rawSize:4}]})
  return {bytes:data,strands:2,points:4,loose:0}
})

test('the hair worker unpacks through the page and uses a separate cancellation signal',async()=>{
  const signals=[],calls=[]
  const view=styled({hair:packedHair(),decompressor:({signal})=>{
    signals.push(signal)
    return async({method,blocks,rawSize})=>{
      calls.push([method,Array.from(blocks[0].data),rawSize,signal])
      return new Uint8Array([1,2,3,4])
    }
  }})
  assert.equal(await view.done,true)
  assert.equal(signals.length,3)
  assert.equal(new Set(signals).size,3)
  assert.deepEqual(calls,[[3,[2,5],4,signals[1]]])
  assert.ok(view.ctx.s.attachments.groomHair&&view.ctx.s.attachments.groomSkin)
  assert.equal(view.starts.length,1)
})

test('skipping a compressed hairstyle aborts its decoder but still fits clothing',async()=>{
  const hold=held(),view=styled({hair:packedHair(),decompressor:hold.decompressor})
  await until(()=>hold.waiting.length)
  press(view.dialogs[0],'Skip hair').onclick()
  assert.equal(await view.done,true)
  assert.deepEqual(hold.signals.map(s=>s.aborted),[false,true,false])
  assert.equal(view.starts.length,1)
  assert.ok(!view.ctx.s.attachments.groomHair&&!view.ctx.s.attachments.groomSkin)
  hold.waiting[0]()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(view.summary(),/Hair: The hair was skipped/)
})

test('a failed hairstyle keeps the character and its clothing',async t=>{
  t.mock.method(console,'error',()=>{})
  for(const [options,reason] of [
    [{hair:hairReader(async()=>{throw Error('broken')})},/Hair: broken/],
    [{hair:packedHair(),decompressor:()=>async()=>{throw Object.assign(Error('Decoder unavailable.'),{code:'decompressor'})}},
      /Hair: Decoder unavailable/],
    [{addHair:async()=>{throw Error('gone')}},/Hair: The hairstyle could not be added: gone/]]){
    const view=styled(options)
    assert.equal(await view.done,true)
    assert.equal(view.ctx.s.name,'Hero')
    assert.ok(!view.ctx.s.attachments.groomHair)
    assert.match(view.summary(),reason)
    assert.match(view.summary(),/Plain shirt: Worn\./)
  }
})

test('the files which were read lose their rows only when the hair was applied',async()=>{
  const added=styled({clothing:false})
  assert.equal(await added.done,true)
  assert.doesNotMatch(added.summary(),/Strands\.uasset|WI_H\.uasset|Hair inside the package/)
  const failed=styled({clothing:false,save:async()=>{throw Error('quota')}})
  assert.equal(await failed.done,true)
  assert.match(failed.summary(),/Hero\/Strands\.uasset/)
  assert.doesNotMatch(failed.summary(),/Hair inside the package/)
  assert.match(failed.summary(),/Hair: Could not store the hairstyle\./)
})
