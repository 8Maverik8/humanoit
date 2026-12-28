import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareMetaHumanProject,importMetaHuman} from '../../src/app/metahuman-import.js'
import {createReader} from '../../src/metahuman/worker.js'
import {buildMetaHumanProject} from '../../src/metahuman/project.js'
import {checkedReport} from '../../src/metahuman/report.js'
import {vertices,bones} from '../../src/state/binary.js'
import {character,body5,face,png,decompress,rawHash,asset,container,int,float,bool,struct,enumValue,soft,path} from './fixture.mjs'
import {readLook} from '../../src/app/metahuman-look.js'
import {toneGraph} from '../../src/metahuman/epic-body.js'
import {companionDecompressor,decoderMessages,decoderHelp} from '../../src/platform/metahuman-decoder.js'
import {decoderRoute,decompressRoute} from '../../services/decoder-catalog.mjs'

// The character runtime, the store and the browser are not here. These stand in
// for them.
const runtime={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:gui=>gui.slice(0,1)},fitter:{fitter:{fromRaw:raw=>Float64Array.from(raw)}}}
const bodyState=changes=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools={
  project:key=>({key,name:'Untitled',attachments:{},head:{},look:{shade:'clay'},targets:{},solved:null,bodyDelta:0,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({}),canPlaceMaps:async()=>true
}
const good=()=>character({states:{body:body5(),face:face(1)},synthesized:{Normal:png(32,32),Basecolor:png(32,32)}})
const file=bytes=>({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer})

// A Worker which runs the reader on this thread.
function worker(log){
  const w={terminated:false,terminate(){w.terminated=true;log.push('terminate')}}
  const handle=createReader((message,transfer)=>{
    const data=structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
    // The synthetic packages name their buffers by SHA-256.
  },{hash:rawHash})
  w.postMessage=(message,transfer)=>{
    const data=message.file?message:structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>handle(data))
  }
  return w
}
function setup(changes={}){
  const log=[],saved=[],workers=[]
  const deps={
    createWorker:()=>{const w=worker(log);workers.push(w);return w},
    body:async()=>{log.push('body');return runtime},
    build:(read,{body,save})=>buildMetaHumanProject(read,{body,save,tools:{...tools,...changes.tools}}),
    save:async(bytes,name,meta)=>{saved.push(name);return {id:String(saved.length),name,...meta}},
    read:async()=>new Uint8Array(0),
    migrate:async()=>{log.push('migrate')},
    paintLayout:async()=>{log.push('layout')},
    // The window after the import is tested on its own.
    window:async(ctx,modal)=>{modal('Imported character')},
    ...changes.deps
  }
  return {deps,log,saved,workers}
}

test('a package becomes a project with a report which is kept',async()=>{
  const {deps,log,workers}=setup(),progress=[]
  const {state,report}=await prepareMetaHumanProject(file(good()),{decompress,deps,onProgress:n=>progress.push(n)})
  assert.ok(state.attachments.body&&state.attachments.face&&state.attachments.mapFaceNormal)
  assert.ok(workers[0].terminated)
  assert.ok(!log.includes('migrate'))
  assert.deepEqual(progress,[0])
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
})

test('a view from the decompressor is accepted',async()=>{
  const {deps}=setup()
  const unpack=async input=>{
    const out=decompress(input),wider=new Uint8Array(out.length+8)
    wider.set(out,4)
    return {data:wider.subarray(4,4+out.length),hashChecked:true}
  }
  const {report}=await prepareMetaHumanProject(file(good()),{decompress:unpack,deps})
  assert.ok(report.rows.some(row=>row.part==='face state'&&row.use==='applied'&&!row.deviation))
})

test('maps are moved on a native body, and stay out when that fails',async()=>{
  const native=()=>({body:async()=>({...runtime,nativeOnly:true})})
  const moved=setup({deps:native()})
  await prepareMetaHumanProject(file(good()),{decompress,deps:moved.deps})
  assert.ok(moved.log.includes('migrate'))
  const failed=setup({deps:{...native(),migrate:async()=>{throw Error('no memory')}}})
  const {state,report}=await prepareMetaHumanProject(file(good()),{decompress,deps:failed.deps})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.equal(state.look.textureOverrides,false)
  assert.ok(!('textureDirectX' in state.look))
  for(const part of ['Normal','Basecolor']){
    const rows=report.rows.filter(row=>row.part===part)
    assert.ok(rows.every(row=>row.use==='not-applied'&&row.reason==='The map could not be converted.'),part)
  }
})

test('the maps of an import have their gutters filled',async()=>{
  let options
  const {deps}=setup({deps:{body:async()=>({...runtime,nativeOnly:true}),
    migrate:async(body,state,read,save,given)=>{options=given}}})
  await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.deepEqual(options,{fill:true,least:4096})
})

// A store, and a move of the maps which reads each and saves it again. after is
// called with the number of the map which was just saved.
function nativeStore(after=()=>{}){
  const stored=new Map()
  const deps={
    body:async()=>({...runtime,nativeOnly:true}),
    save:async(bytes,name,meta)=>{
      const id=String(stored.size+1)
      stored.set(id,{bytes,meta})
      return {id,name,...meta}
    },
    read:async id=>stored.get(id).bytes,
    migrate:async(body,state,read,save)=>{
      const updates={}
      let n=0
      for(const [slot,file] of Object.entries(state.attachments))if(slot.startsWith('map')){
        assert.ok((await read(file.id)).length,slot)
        updates[slot]=await save(new Uint8Array([n+1]),file.name,{width:512,height:512,chart:'petite-v1'})
        after(++n)
      }
      Object.assign(state.attachments,updates)
    }
  }
  const kinds=()=>Array.from(stored.values(),({meta})=>meta.format??meta.chart??'source')
  return {...setup({deps}),kinds,stored}
}

test('only the body, the face and the moved maps of a native body are stored',async()=>{
  const {deps,kinds,stored}=nativeStore()
  const {state}=await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.deepEqual(kinds(),['creator-body','creator-face','petite-v1','petite-v1'])
  assert.deepEqual(Object.values(state.attachments).map(a=>a.id).sort(),[...stored.keys()])
})

test('a failed move of the maps stores no source map',async()=>{
  const {deps,kinds}=nativeStore(()=>{throw Error('no memory')})
  const {state}=await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.deepEqual(kinds(),['creator-body','creator-face','petite-v1'])
})

test('a cancelled move of the maps stores no source map',async()=>{
  const control=new AbortController()
  const {deps,kinds}=nativeStore(()=>control.abort())
  await assert.rejects(prepareMetaHumanProject(file(good()),{decompress,deps,signal:control.signal}),{name:'AbortError'})
  assert.deepEqual(kinds(),['creator-body','creator-face','petite-v1'])
})

test('the page passes on only a hash check which was done',async()=>{
  for(const [given,expected] of [[out=>out,false],[out=>({data:out,hashChecked:'yes'}),false],
    [out=>({data:out,hashChecked:true}),true]]){
    const {deps}=setup(),answers=[],create=deps.createWorker
    deps.createWorker=()=>{
      const w=create(),post=w.postMessage
      w.postMessage=(message,transfer)=>{
        if(message.id!==undefined)answers.push(message.hashChecked)
        post(message,transfer)
      }
      return w
    }
    await prepareMetaHumanProject(file(good()),{decompress:input=>given(decompress(input)),deps})
    assert.ok(answers.length&&answers.every(x=>x===expected),String(answers))
  }
})

test('the error answer of the page keeps the code of the decompressor',async()=>{
  const {deps}=setup(),answers=[],create=deps.createWorker
  deps.createWorker=()=>{
    const w=create(),post=w.postMessage
    w.postMessage=(message,transfer)=>{
      if(message.id!==undefined)answers.push(message)
      post(message,transfer)
    }
    return w
  }
  const decompress=async()=>{throw Object.assign(Error('broken'),{code:'busy'})}
  await assert.rejects(prepareMetaHumanProject(file(good()),{decompress,deps}))
  assert.ok(answers.length&&answers.every(x=>x.error==='broken'&&x.code==='busy'))
})

test('without the map layout the character is imported without maps',async()=>{
  const {deps}=setup({tools:{canPlaceMaps:async()=>false}})
  const {state,report}=await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.ok(report.rows.some(row=>row.part==='Normal'&&row.use==='not-applied'))
})

test('a map file above 40 MB is not stored',async()=>{
  const {deps,saved}=setup({deps:{}})
  const build=deps.build
  deps.build=(read,options)=>{
    read.result.synthesized.face.Normal.png=new Uint8Array(40e6+1)
    return build(read,options)
  }
  const {state,report}=await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.ok(!state.attachments.mapFaceNormal&&state.attachments.mapFaceBaseColor)
  assert.equal(saved.length,3)
  assert.match(report.rows.find(row=>row.part==='Normal').reason,/larger than the editor accepts/)
})

test('the changes of an encoded map are named in its report row',async()=>{
  const {deps}=setup()
  const build=deps.build
  deps.build=(read,options)=>{
    read.result.slots.Basecolor={source:'override',texture:'a'}
    read.result.textures.a={name:'T',width:64,height:64}
    read.images.a={bytes:new Uint8Array(8),width:64,height:64,alpha:true,deviation:'reduced from 128×128 to 64×64'}
    read.result.report.push({part:'Basecolor',read:'read',use:'applied',source:'override: a'})
    return build(read,options)
  }
  const {report}=await prepareMetaHumanProject(file(good()),{decompress,deps})
  const row=report.rows.find(row=>row.source==='override: a')
  assert.equal(row.deviation,'alpha is not kept; reduced from 128×128 to 64×64')
})

test('a package which cannot be assembled never loads the character',async()=>{
  const {deps,log,saved}=setup()
  await assert.rejects(prepareMetaHumanProject(file(character({states:{face:face(1)}})),{decompress,deps}),error=>{
    assert.match(error.message,/Cannot import this character/)
    assert.ok(error.report.rows.length)
    return true
  })
  assert.ok(!log.includes('body'))
  assert.equal(saved.length,0)
})

for(const stage of ['start','reading','body','save','migrate'])test('cancel at '+stage+' stops the import',async()=>{
  const control=new AbortController(),stop=()=>control.abort()
  const {deps,saved,workers}=setup()
  if(stage==='body')deps.body=async()=>{stop();return runtime}
  if(stage==='save'){
    const save=deps.save
    deps.save=async(...args)=>{stop();return save(...args)}
  }
  if(stage==='migrate'){
    deps.body=async()=>({...runtime,nativeOnly:true})
    deps.migrate=async()=>{stop();throw Error('late')}
  }
  if(stage==='start')stop()
  const decompressor=stage==='reading'?input=>{stop();return decompress(input)}:decompress
  await assert.rejects(prepareMetaHumanProject(file(good()),{decompress:decompressor,signal:control.signal,deps}),
    {name:'AbortError'})
  assert.ok(workers.every(w=>w.terminated))
  if(stage==='save')assert.equal(saved.length,1)
  if(stage==='body'||stage==='reading')assert.equal(saved.length,0)
})

test('a crashed Worker is reported',async()=>{
  const deps={createWorker:()=>{
    const w={terminate(){},postMessage(){setImmediate(()=>w.onerror({}))}}
    return w
  }}
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps}),/Close other projects/)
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
    set textContent(value){el.children=[String(value)]},
    get textContent(){return el.children.map(kid=>typeof kid==='string'?kid:kid.textContent).join('')}
  }
  return el
}
globalThis.document={createElement:element,createElementNS:(ns,tag)=>element(tag)}
const find=(el,tag)=>[el,...el.children.filter(kid=>typeof kid!=='string').flatMap(kid=>find(kid,tag))]
  .filter(kid=>kid.tag===tag)
function editor(){
  const dialogs=[],messages=[],replaced=[]
  const ctx={s:{name:'Old'},loading:false,
    notify:message=>messages.push(message),drawer:()=>{},
    task:async(label,fn)=>fn(),
    replace:async(state,options)=>{replaced.push([state,options]);ctx.s=state;ctx.origin={state};return true},
    snapshot:()=>structuredClone(ctx.s),setup:async state=>{ctx.s=state},
    model:{restPositions:new Float32Array(3*vertices).map((x,i)=>i/1e5)},files:{recovery:{changed(){}}},
    error:e=>assert.fail(e)}
  const modal=(title,options={})=>{
    const dialog=element('dialog'),main=element('div'),x=element('button')
    dialog.querySelector=()=>x
    const entry={title,dialog,main,x,open:true,close:()=>{options.onDismiss?.();entry.open=false}}
    dialogs.push(entry)
    return {dialog,main,close:entry.close}
  }
  return {ctx,modal,dialogs,messages,replaced}
}

test('the import opens a new project and shows the window',async()=>{
  const {ctx,modal,dialogs,messages,replaced}=editor()
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps:setup().deps}),true)
  assert.equal(replaced.length,1)
  assert.equal(replaced[0][1].newProject,true)
  assert.equal(ctx.s.name,'Hero')
  // The window says it, so no message does.
  assert.deepEqual(messages,[])
  assert.deepEqual(dialogs.map(d=>[d.title,d.open]),[['Import MetaHuman',false],['Imported character',true]])
  assert.equal(ctx.importingMetaHuman,false)
})

test('a window which fails leaves the import done',async()=>{
  const {ctx,modal}=editor(),errors=[]
  ctx.error=e=>errors.push(e.message)
  const {deps}=setup({deps:{window:async()=>{throw Error('no window')}}})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),true)
  assert.equal(ctx.s.name,'Hero')
  assert.deepEqual(errors,['no window'])
})

test('a picture which cannot be unpacked for want of a decompressor costs only the picture',async()=>{
  const item=asset({exports:[{cls:'MetaHumanWardrobeItem',name:'Item',props:{ThumbnailImage:soft(path('Top'))}}]})
  const bytes=character({states:{body:body5(),face:face(1)},selections:{Outfits:path('WI_Top')},
    files:{'Hero/WI_Top.uasset':item},textures:{Top:{width:2,height:1}}})
  let asked=0
  // The thumbnail is the only buffer of eight bytes.
  const unpack=input=>{
    if(input.rawSize!==8)return decompress(input)
    asked++
    throw fatal('library',decoderHelp)
  }
  const {report}=await prepareMetaHumanProject(file(bytes),{decompress:unpack,deps:setup().deps})
  assert.equal(asked,1)
  assert.ok(!report.pictures)
  assert.ok(report.rows.some(row=>row.part==='Outfits'))
})

const fatal=(name,help)=>Object.assign(Error(decoderMessages[name]),{code:'decompressor',help})

test('a missing library ends the import at once with its message and help link',async()=>{
  const {ctx,modal,dialogs,replaced}=editor(),before=ctx.s
  let asked=0
  const {deps,workers,saved,log}=setup({deps:{decompressor:()=>async()=>{asked++;throw fatal('library',decoderHelp)}}})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
  assert.equal(ctx.s,before)
  assert.equal(replaced.length+saved.length,0)
  // No other buffer is asked for and the character is never loaded.
  assert.equal(asked,1)
  assert.ok(workers[0].terminated&&!log.includes('body'))
  assert.equal(dialogs[1].title,'Import failed')
  assert.ok(dialogs[1].main.textContent.includes(decoderMessages.library))
  const [link]=find(dialogs[1].main,'a')
  assert.equal(link.attributes.href,decoderHelp)
  assert.equal(link.attributes.target,'_blank')
})

test('other texts by code have no link, and a failure of one buffer does not end the import',async()=>{
  const {ctx,modal,dialogs}=editor()
  const {deps}=setup({deps:{decompressor:()=>async()=>{throw fatal('update')}}})
  await importMetaHuman(ctx,modal,file(good()),{deps})
  assert.ok(dialogs[1].main.textContent.includes(decoderMessages.update))
  assert.equal(find(dialogs[1].main,'a').length,0)
  let asked=0
  const failing=setup({deps:{decompressor:()=>async()=>{asked++;throw Error(decoderMessages.failed)}}})
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps:failing.deps}),error=>{
    assert.ok(error.report.rows.length&&!error.code)
    return true
  })
  assert.ok(asked>1)
})

test('without a given function the import asks for one, with its own cancel',async()=>{
  const control=new AbortController(),made=[]
  const {deps}=setup({deps:{decompressor:options=>{made.push(options);return decompress}}})
  await prepareMetaHumanProject(file(good()),{deps,signal:control.signal})
  assert.deepEqual(made,[{signal:control.signal}])
  await prepareMetaHumanProject(file(good()),{decompress,deps})
  assert.equal(made.length,1)
})

// The real decompress function against a service which answers like Companion.
function service(answer){
  const requests=[]
  const localFetch=async(key,url,options)=>{
    requests.push(url)
    if(url===decoderRoute)return new Response('{"available":true}')
    const body=new Uint8Array(await options.body.arrayBuffer()),view=new DataView(body.buffer)
    let p=8+8*view.getUint32(4,true)
    const blocks=Array.from({length:view.getUint32(4,true)},(_,i)=>{
      const data=body.subarray(p,p+=view.getUint32(8+8*i,true))
      return {data,rawSize:view.getUint32(12+8*i,true)}
    })
    return answer({blocks,rawSize:blocks.reduce((n,b)=>n+b.rawSize,0)},options)
  }
  const decompressor=({signal})=>companionDecompressor({signal,deps:{web:false,localFetch}})
  return {requests,decompressor}
}

test('compressed data goes to the service and comes back into the project',async()=>{
  const {requests,decompressor}=service(input=>new Response(decompress(input)))
  const {deps}=setup({deps:{decompressor}})
  const {state,report}=await prepareMetaHumanProject(file(good()),{deps})
  assert.ok(state.attachments.body&&state.attachments.mapFaceNormal)
  assert.equal(requests[0],decoderRoute)
  assert.ok(requests.length>2&&requests.slice(1).every(url=>url===decompressRoute))
  // Companion gives bytes only: the Worker compared them with their hash.
  assert.equal(report.rows.find(row=>row.part==='face state').deviation,undefined)
})

test('a package without compressed data makes no request',async()=>{
  const {requests,decompressor}=service(()=>assert.fail())
  const plain=records=>records.forEach(record=>{if(record)record.method=0})
  const {deps}=setup({deps:{decompressor}})
  const {state}=await prepareMetaHumanProject(file(character({states:{body:body5(),face:face(1)},records:plain})),{deps})
  assert.ok(state.attachments.body)
  assert.deepEqual(requests,[])
})

test('cancel during a decompression request stops the request and the Worker',async()=>{
  const control=new AbortController()
  let sent
  const {requests,decompressor}=service((input,{signal})=>new Promise((resolve,reject)=>{
    sent=signal
    signal.addEventListener('abort',()=>reject(signal.reason))
    control.abort()
  }))
  const {deps,workers,saved}=setup({deps:{decompressor}})
  await assert.rejects(prepareMetaHumanProject(file(good()),{deps,signal:control.signal}),{name:'AbortError'})
  assert.ok(sent.aborted&&workers[0].terminated)
  assert.equal(requests.length,2)
  assert.equal(saved.length,0)
})

test('the map layout is asked for only for maps on a native body, before anything is stored',async()=>{
  const native={body:async()=>({...runtime,nativeOnly:true})}
  const run=async(bytes,deps,options={})=>{
    const set=setup({deps})
    await prepareMetaHumanProject(file(bytes),{decompress,deps:set.deps,...options})
    return set
  }
  const control=new AbortController()
  let given
  const paintLayout=async options=>{given=options.signal}
  await run(good(),{...native,paintLayout},{signal:control.signal})
  assert.equal(given,control.signal)
  const order=await run(good(),native)
  assert.deepEqual(order.log.filter(x=>x!=='terminate'),['layout','migrate'])
  assert.ok(!(await run(good(),{})).log.includes('layout'))
  assert.ok(!(await run(character({states:{body:body5(),face:face(1)}}),native)).log.includes('layout'))
  const stopped=new AbortController()
  const cancelled=setup({deps:{...native,paintLayout:async()=>stopped.abort()}})
  await assert.rejects(prepareMetaHumanProject(file(good()),{decompress,deps:cancelled.deps,signal:stopped.signal}),
    {name:'AbortError'})
  assert.equal(cancelled.saved.length,0)
})

test('a package which cannot be assembled shows the reason only',async()=>{
  const {ctx,modal,dialogs,replaced}=editor()
  await importMetaHuman(ctx,modal,file(character({states:{face:face(1)}})),{decompress,deps:setup().deps})
  assert.equal(replaced.length,0)
  assert.match(dialogs[1].main.textContent,/Cannot import this character.*body state/)
  assert.equal(dialogs[1].title,'Import failed')
  assert.equal(find(dialogs[1].main,'details').length,0)
})

test('a project which changed during the import is not replaced',async()=>{
  const {ctx,modal,dialogs,replaced}=editor()
  const {deps}=setup()
  deps.body=async()=>{ctx.s={name:'Other'};return runtime}
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(replaced.length,0)
  assert.equal(ctx.s.name,'Other')
  assert.match(dialogs[1].main.textContent,/open project changed/)
})

for(const how of ['button','escape'])test('cancel by '+how+' closes the window without a report',async()=>{
  const {ctx,modal,dialogs,replaced}=editor()
  const {deps,saved}=setup()
  deps.body=async()=>{
    if(how==='button')find(dialogs[0].main,'button')[0].onclick()
    else dialogs[0].dialog.emit('cancel')
    return runtime
  }
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(replaced.length+saved.length,0)
  assert.equal(dialogs.length,1)
})

test('a second import during an import does nothing',async()=>{
  const {ctx,modal,dialogs,messages,replaced}=editor(),{deps}=setup()
  const first=importMetaHuman(ctx,modal,file(good()),{decompress,deps})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(dialogs.length,1)
  assert.deepEqual(messages,[])
  assert.equal(await first,true)
  assert.equal(replaced.length,1)
})

test('an import after Cancel waits for the move of the maps to end',async()=>{
  const {ctx,modal,dialogs,messages}=editor(),{deps}=setup()
  let release,moving
  const started=new Promise(resolve=>{moving=resolve})
  deps.body=async()=>({...runtime,nativeOnly:true})
  deps.migrate=()=>new Promise(resolve=>{release=resolve;moving()})
  const first=importMetaHuman(ctx,modal,file(good()),{decompress,deps})
  await started
  find(dialogs[0].main,'button')[0].onclick()
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(dialogs.length,1)
  assert.deepEqual(messages,['The previous import is still stopping. Try again in a moment.'])
  release()
  assert.equal(await first,false)
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps:setup().deps}),true)
})

test('an open hairstyle preview refuses the import before anything is read',async()=>{
  const {ctx,modal,dialogs,messages}=editor(),{deps,workers}=setup()
  ctx.hairPreview={}
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(dialogs.length+workers.length,0)
  assert.deepEqual(messages,['Apply or leave the hairstyle preview before importing a character.'])
})

test('a task which started during the reading keeps the project',async()=>{
  const {ctx,modal,dialogs,replaced}=editor(),{deps}=setup()
  deps.body=async()=>{ctx.loading=true;return runtime}
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(replaced.length,0)
  assert.match(dialogs[1].main.textContent,/Another task is running/)
})

test('a project which changed before the replace is not replaced',async()=>{
  const {ctx,modal,dialogs,replaced}=editor(),{deps}=setup()
  ctx.task=async(label,fn)=>{ctx.s={name:'Other'};return fn()}
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),false)
  assert.equal(replaced.length,0)
  assert.match(dialogs[1].main.textContent,/open project changed/)
})

test('cancel is off while the project is replaced',async()=>{
  const {ctx,modal,dialogs}=editor()
  ctx.replace=async()=>{
    assert.equal(find(dialogs[0].main,'button')[0].disabled,true)
    assert.equal(dialogs[0].x.disabled,true)
    assert.equal(dialogs[0].dialog.emit('cancel').prevented,true)
    return false
  }
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps:setup().deps}),false)
  assert.equal(dialogs.length,1)
})

// A package which chooses hair, and a second step whose reading is given.
function haired(grooms,changes={}){
  const set=setup(changes),build=set.deps.build
  set.deps.build=async(read,options)=>{
    read.result.groomChoices={hair:{item:'/MetaHumanCharacter/Made/WI.WI'}}
    return build(read,options)
  }
  set.deps.hair={grooms,skin:async()=>new Float32Array(3*vertices).map((x,i)=>i/1e5),
    save:async(bytes,name,meta)=>({id:'hair',name,...meta})}
  return set.deps
}
const oneGroom={grooms:{hair:{bytes:Uint8Array.of(1),settings:{shadow:5},checked:false}},
  rows:[{part:'Hair',read:'read',use:'applied',reason:'2 strands.'}]}
const skipButton=dialog=>find(dialog.main,'button')[0]

test('the hair follows the open character, with a window which can skip it',async()=>{
  const {ctx,modal,dialogs}=editor()
  const chosen=file(good())
  let handed
  const deps=haired(async({onProgress,file:given})=>{
    handed=given
    onProgress('brows')
    assert.equal(ctx.s.name,'Hero')
    assert.ok(dialogs[0].open)
    assert.deepEqual([skipButton(dialogs[0]).textContent,skipButton(dialogs[0]).disabled,dialogs[0].x.disabled],
      ['Skip hair',false,false])
    assert.match(dialogs[0].main.textContent,/Adding hair… Eyebrows/)
    return oneGroom
  })
  const setUp=ctx.setup
  ctx.setup=async state=>{
    assert.equal(skipButton(dialogs[0]).disabled,true)
    assert.equal(dialogs[0].x.disabled,true)
    assert.equal(dialogs[0].dialog.emit('cancel').prevented,true)
    return setUp(state)
  }
  assert.equal(await importMetaHuman(ctx,modal,chosen,{decompress,deps}),true)
  // The hair step reads the items of the package from the same file.
  assert.equal(handed,chosen)
  assert.equal(ctx.s.attachments.groomHair.epic,true)
  assert.ok(ctx.s.metahumanReport.rows.some(row=>row.reason?.includes('2 strands.')))
})

for(const how of ['button','escape','cross'])test('skipping the hair by '+how+' keeps the character',async()=>{
  const {ctx,modal,dialogs,messages}=editor()
  const deps=haired(async({signal})=>{
    if(how==='button')skipButton(dialogs[0]).onclick()
    else if(how==='escape')assert.equal(dialogs[0].dialog.emit('cancel').prevented,false)
    else dialogs[0].close()
    signal.throwIfAborted()
    return oneGroom
  })
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),true)
  assert.equal(ctx.s.name,'Hero')
  assert.ok(!('groomHair' in ctx.s.attachments))
  assert.deepEqual(messages,[])
  assert.equal(dialogs[1].title,'Imported character')
  assert.ok(ctx.s.metahumanReport.rows.some(row=>row.reason==='The import of hair was cancelled.'))
})

test('the report keeps both a failed move of the skin maps and the hair',async()=>{
  const {ctx,modal}=editor()
  const skinRow={part:'skin material',read:'read',use:'not-applied',reason:'The maps could not be converted.'}
  const deps=haired(async()=>oneGroom,{deps:{body:async()=>({...runtime,nativeOnly:true}),
    migrate:async(body,state,read,save,{slots})=>{if(!slots.includes('mapFaceBaseColor'))throw Error('no memory')}}})
  const build=deps.build
  deps.build=async(read,options)=>{
    const built=await build(read,options)
    return {...built,withoutSkin:()=>built.report.rows.push(skinRow)}
  }
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{decompress,deps}),true)
  const rows=ctx.s.metahumanReport.rows
  assert.deepEqual(rows.find(row=>row.part==='skin material'),skinRow)
  assert.ok(rows.some(row=>row.part==='Hair'&&row.use==='applied'))
})

// The body colour group as readLook gives it.
const toned=()=>({rows:[],bodyColour:{maps:{face:{bytes:png(64,64),width:64,height:64},
  body:{bytes:png(64,64),width:64,height:64}},version:'V1',numbers:'the file',from:{body:'shared',chest:'file'}}})
const withLook=(read,{body,save,look})=>buildMetaHumanProject(read,{body,save,tools,look})
const toneless=()=>character({states:{body:body5(),face:face(1)},
  synthesized:{Basecolor:png(32,32),Body_Basecolor:png(32,32),Chest_Basecolor:png(32,32)}})

test('the look is given the maps which the body colour starts from',async()=>{
  const given=[]
  const {deps}=setup({deps:{build:withLook,look:async({colours})=>{given.push(colours);return toned()}}})
  const {state}=await prepareMetaHumanProject(file(toneless()),{decompress,deps})
  assert.deepEqual(Object.keys(given[0]),['face','body','chest'])
  assert.ok(Object.values(given[0]).every(bytes=>bytes instanceof Uint8Array&&bytes.length))
  assert.ok(state.attachments.mapBodyBaseColor.epic)
})

test('a failed move of the maps made from the skin tone takes their rows back',async()=>{
  const {deps}=setup({deps:{build:withLook,body:async()=>({...runtime,nativeOnly:true}),look:async()=>toned(),
    migrate:async()=>{throw Error('no memory')}}})
  const {state,report}=await prepareMetaHumanProject(file(toneless()),{decompress,deps})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  for(const part of ['Basecolor','Body_Basecolor','Chest_Basecolor']){
    const row=report.rows.findLast(row=>row.part===part)
    assert.deepEqual([row.use,row.reason],['not-applied','The map could not be converted.'],part)
  }
  assert.ok(report.rows.every(row=>row.source!=='your Unreal Engine'))
})

// A material function with the nodes of the tone, and a shared colour map.
const graph=()=>asset({exports:Object.entries({Multiply_0:{ConstB:float(1)},Multiply_1:{ConstB:float(1)},
  Multiply_13:{ConstB:float(1)},Multiply_15:{ConstB:float(1)},Constant_1:{R:float(.01)},Constant_11:{R:float(.01)},
  Constant_10:{R:float(1)},Constant_4:{R:float(.5)},Constant_2:{}}).map(([name,props])=>
  ({cls:'MaterialExpression'+name.split('_')[0],name:'MaterialExpression'+name,props}))})
const sharedMap=name=>{
  const stored=new Uint8Array(16).fill(100)
  return asset({exports:[{cls:'Texture2D',name,props:{SRGB:bool(false),Source:struct('TextureSource',{SizeX:int(2),
    SizeY:int(2),Format:enumValue('ETextureSourceFormat','TSF_BGRA8'),
    CompressionFormat:enumValue('ETextureSourceCompressionFormat','TSCF_None')})}}],
    extraPayloads:[{id:rawHash(stored).subarray(0,20),data:container(stored),size:stored.length}]})
}
const skin={'BodyBias.X':1,'BodyBias.Y':1,'BodyBias.Z':1,'BodyGain.X':1,'BodyGain.Y':1,'BodyGain.Z':1,U:.9}
const shared=name=>'Optional/BodyTextures/T_Skin_V2_'+name+'_BC.uasset'
// A folder of the shared look which holds only these files.
function folder(files,changes={}){
  const list=Object.keys(files).map(name=>({id:name,name,payload:'',format:'',width:0,height:0}))
  return {files:list,status:async()=>({state:'installed',classDefaults:true}),defaults:async()=>({skin}),
    file:async id=>({file:list.find(item=>item.id===id),bytes:files[id].slice(),checked:false}),...changes}
}
const tones=()=>({[toneGraph]:graph(),[shared('Body')]:sharedMap('T_Skin_V2_Body_BC'),
  [shared('Chest')]:sharedMap('T_Skin_V2_Chest_BC')})
const pixel={data:Uint8Array.of(9,9,9,255),width:1,height:1,channels:4,depth:8}
function looking(source,colours,{signal}={}){
  const createWorker=()=>{
    const w={terminate(){w.terminated=true}}
    const handle=createReader((message,transfer)=>{
      const data=structuredClone(message,{transfer:transfer??[]})
      setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
    },{hash:rawHash,decodePng:async()=>pixel})
    w.postMessage=(message,transfer)=>{
      const data=structuredClone(message,{transfer:transfer??[]})
      setImmediate(()=>handle(data))
    }
    return w
  }
  return readLook({settings:{},colours,signal,deps:{...source,createWorker,decompress}})
}
const reason=(out,part)=>out.rows.find(row=>row.part===part)?.reason

test('the body colour is read on its own, the package keeps its maps',async()=>{
  const colours={face:png(1,1)},size=colours.face.length
  const out=await looking(folder(tones()),colours)
  // The other groups of this folder fail and do not take the colour with them.
  assert.ok(!out.mouth&&!out.skin&&reason(out,'skin material'))
  assert.equal(reason(out,'body colour'),undefined)
  assert.deepEqual([out.bodyColour.version,out.bodyColour.numbers,out.bodyColour.from],
    ['V2','class-defaults.json',{body:'shared',chest:'shared'}])
  assert.deepEqual([out.bodyColour.maps.face.width,out.bodyColour.maps.body.width],[1,2])
  assert.equal(colours.face.length,size)
})

test('a folder without the body maps, or without numbers, says why',async()=>{
  const {[shared('Body')]:body,...rest}=tones()
  for(const [source,expected] of [[folder(rest),/not in your MetaHuman folder: .*T_Skin_V2_Body_BC/],
    [folder({[shared('Body')]:body}),/not in your MetaHuman folder: .*MF_skin_UI_overrides_input/],
    [folder(tones(),{defaults:async()=>({})}),/give no BodyBias\.X/],
    [folder(tones(),{status:async()=>({state:'missing'})}),/not installed/]]){
    const out=await looking(source,{face:png(1,1)})
    assert.equal(out.bodyColour,undefined)
    assert.match(reason(out,'body colour'),expected)
  }
  // Without a face map, or when the file has its own colour, nothing is asked.
  for(const colours of [undefined,{body:png(1,1)}]){
    const out=await looking(folder(tones()),colours)
    assert.equal(out.bodyColour,undefined)
    assert.equal(reason(out,'body colour'),undefined)
  }
})

test('an abort of the body colour stops the import',async()=>{
  const control=new AbortController()
  const source=folder(tones()),give=source.file
  // While the bake asks for its first map.
  source.file=async id=>{
    if(id===shared('Chest'))control.abort()
    return give(id)
  }
  await assert.rejects(looking(source,{face:png(1,1)},{signal:control.signal}),{name:'AbortError'})
})

test('the reason of a failed import is shown as text',async()=>{
  const {ctx,modal,dialogs}=editor()
  const markup='<img src=x onerror=alert(1)>'
  const {deps}=setup({deps:{decompressor:()=>async()=>{throw Object.assign(Error(markup),{code:'decompressor'})}}})
  assert.equal(await importMetaHuman(ctx,modal,file(good()),{deps}),false)
  assert.equal(find(dialogs[1].main,'img').length,0)
  assert.ok(dialogs[1].main.textContent.includes(markup))
})
