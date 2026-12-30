// Imports a .mhpkg file as a new project and says what was not carried over.
// The package is read in a Worker, the project is put together on the page. The
// clothing is added to the open character, and can be skipped.
import {attr,div,h,info,note,button} from './ui.js'
import {packageSizeRefusal} from '../metahuman/package.js'
import {mapSlots} from '../metahuman/read.js'
import {companionDecompressor} from '../platform/metahuman-decoder.js'
import {currentCompanion} from '../platform/companion.js'

const unreadable='Could not read this package. Close other projects and try again.'
const changed='The open project changed. Import the file again.'

const runtime={
  createWorker:()=>new Worker(new URL('../metahuman/worker.js',import.meta.url),{type:'module',name:'MetaHuman import'}),
  body:async()=>(await (await import('./runtime.js')).engineFor('epic')).root,
  build:async(...args)=>(await import('../metahuman/project.js')).buildMetaHumanProject(...args),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  prepareMigration:async(...args)=>(await import('../character/project-migration.js')).prepareMigration(...args),
  migrate:async(...args)=>(await import('../character/migrate-paint.js')).migrateTextureMaps(...args),
  addClothing:async(...args)=>(await import('./metahuman-clothing.js')).addMetaHumanClothing(...args),
  decompressor:companionDecompressor
}

// Runs the Worker and answers its requests to decompress. Resolves with its
// answer.
function readInWorker(request,{decompress,signal,onProgress,createWorker}){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=createWorker()
    const end=(settle,value)=>{
      signal.removeEventListener('abort',abort)
      worker.terminate()
      settle(value)
    }
    const abort=()=>end(reject,signal.reason)
    signal.addEventListener('abort',abort)
    // The first refusal of the decompressor, which answers for all later buffers.
    let refused
    const answer=async({id,method,compressor,rawSize,rawHash,data,sizes})=>{
      let reply,sent=[]
      try{
        if(refused)throw refused
        let p=0
        const blocks=sizes.map(([length,size])=>({data:data.subarray(p,p+=length),rawSize:size}))
        const out=await decompress({method,compressor,blocks,rawSize,rawHash})
        let bytes=out?.data??out
        if(!(bytes instanceof Uint8Array))throw Error('The decompressor returned no data.')
        // A view is copied, so that only its own bytes are transferred.
        if(bytes.byteOffset||bytes.buffer.byteLength!==bytes.length)bytes=new Uint8Array(bytes)
        reply={id,data:bytes,hashChecked:out?.hashChecked===true}
        sent=[bytes.buffer]
      }catch(e){
        // With this code no other buffer can be unpacked either. The character
        // stops here, and the error itself is passed on with its help page and
        // permission. The clothing goes on: a garment may need no unpacking.
        if(e?.code==='decompressor'){
          if(!request.garments)return end(reject,e)
          refused=e
        }
        reply={id,error:String(e?.message??e).slice(0,300),code:e?.code}
      }
      if(!signal.aborted)worker.postMessage(reply,sent)
    }
    worker.onmessage=({data})=>{
      if(data.progress!==undefined)onProgress?.(data.progress)
      else if(data.id!==undefined)answer(data).catch(e=>end(reject,e))
      else if(data.error!==undefined)end(reject,Object.assign(Error(data.error),{code:data.code}))
      else end(resolve,data)
    }
    worker.onerror=worker.onmessageerror=event=>{
      event?.preventDefault?.()
      end(reject,Error(unreadable))
    }
    worker.postMessage(request)
  })
}

// The maps could not be moved to this body. The import continues without them.
function dropMaps({state,report},reason){
  for(const slot of Object.values(mapSlots))delete state.attachments[slot]
  state.look.textureOverrides=false
  delete state.look.mapFaceDetail
  delete state.look.textureDirectX
  // A replaced row of a map would still say that the other version is used.
  for(const row of report.rows)if(Object.hasOwn(mapSlots,row.part)&&row.use!=='not-applied'){
    row.use='not-applied'
    row.reason=reason
    delete row.deviation
  }
}

// Returns {state, report} of a new project and leaves the open one alone.
// decompress: see metahuman/compressed.js. onLayout is called before the layout
// of the maps is asked for.
export async function prepareMetaHumanProject(file,{signal=new AbortController().signal,onProgress,onLayout,decompress,deps}={}){
  const refused=packageSizeRefusal(file.size)
  if(refused)throw Error(refused)
  const tools={...runtime,...deps}
  // The user's own Oodle library through Companion, asked only when needed.
  decompress??=tools.decompressor({signal})
  const read=await readInWorker({file},{decompress,signal,onProgress,createWorker:tools.createWorker})
  signal.throwIfAborted()
  // A package which cannot be assembled stops before the character is needed.
  const body=read.result.cannotAssemble?undefined:await tools.body()
  signal.throwIfAborted()
  const save=async(...args)=>{
    signal.throwIfAborted()
    return tools.save(...args)
  }
  // A native body has its own map layout, so the maps are moved before the
  // project opens. The originals, which have no format, stay in memory and
  // never reach the store.
  const held=new Map()
  const hold=async(bytes,name,meta)=>{
    if(meta.format)return save(bytes,name,meta)
    const id='held:'+held.size
    held.set(id,bytes)
    return {id,name,...meta}
  }
  let built
  try{built=await tools.build(read,{body,save:body?.nativeOnly?hold:save})}
  catch(e){
    signal.throwIfAborted()
    throw e
  }
  signal.throwIfAborted()
  if(body?.nativeOnly&&Object.values(mapSlots).some(slot=>built.state.attachments[slot])){
    onLayout?.()
    let failed='The map layout was not loaded.'
    try{
      await tools.prepareMigration(built.state,{},true)
      signal.throwIfAborted()
      failed='The map could not be converted.'
      // The face covers fewer texels of the new chart, so a small map would lose
      // fine folds.
      await tools.migrate(body,built.state,id=>held.get(id),save,{fill:true,least:4096})
    }catch{
      // A declined layout is an AbortError too, so only the own signal tells a
      // cancelled import apart.
      signal.throwIfAborted()
      dropMaps(built,failed)
    }
    signal.throwIfAborted()
  }
  return {...built,garments:read.result.garmentItems??[]}
}

// The name of an item as people read it: 'WI_SportOutfit_Top' is
// 'Sport outfit · top'.
export function clothingName(source){
  const words=source.slice(source.lastIndexOf('.')+1).replace(/^WI_/,'').split('_')
    .map(word=>word.replace(/([a-z0-9])(?=[A-Z])/g,'$1 ')).join(' · ').toLowerCase()
  return words.charAt(0).toUpperCase()+words.slice(1)
}

// The rows of the clothing take the place of those which the reading of the
// character gave about it. used: entries of the package which were read since.
function withClothing(report,items,{rows,used}){
  const read=new Set(used)
  const gone=row=>items.some(({slot,item})=>row.part===slot&&row.source===item.slice(0,300))||
    row.source==='package'&&read.has(row.part)||row.part==='packaged clothing'
  return {...report,rows:[...report.rows.filter(row=>!gone(row)),...rows]}
}

// Parts of the report which have a plainer name.
const partNames={'face state':'Face','body state':'Body',Basecolor:'Face color map',Normal:'Face normal map',
  Body_Basecolor:'Body color map',Body_Normal:'Body normal map'}
const headings={applied:'Carried over',replaced:'Replaced or recalculated','not-applied':'Not carried over'}

// The names come from the file and are inserted as text only.
function showSummary(modal,report){
  const {main,close}=modal('MetaHuman imported')
  main.style.overflowWrap='anywhere'
  main.append(note('Mouth and skin materials, hair, brows and lashes are not part of this import.'))
  for(const [use,heading] of Object.entries(headings)){
    // Parts with the same explanation share one line.
    const groups=new Map()
    for(const row of report.rows){
      if(row.use!==use||row.read==='absent')continue
      const why=[row.reason,row.deviation].filter(Boolean).join(' ')
      if(!groups.has(why))groups.set(why,new Set())
      groups.get(why).add(partNames[row.part]??row.part)
    }
    if(groups.size)main.append(h('h4','',heading),
      ...Array.from(groups,([why,parts])=>h('p','',[...parts].join(', ')+(why?': '+why:''))))
  }
  main.append(div('modal-bottom',button('Close',close,'','secondary')))
}

// error.help is a page which tells what to do, error.permission what Companion
// has to allow first.
function showFailure(ctx,modal,file,error,options){
  const {main,dialog,close}=modal('Import failed')
  // Asset paths have no spaces and would widen the window.
  main.style.overflowWrap='anywhere'
  main.append(note(error.message))
  if(error.help){
    const link=attr(h('a','','Setup instructions'),{href:error.help,target:'_blank',rel:'noreferrer'})
    link.style.color='inherit'
    main.append(info(link))
  }
  const actions=[button('Close',close,'','secondary')]
  if(error.permission==='decoder'){
    const status=attr(info(''),{role:'status','aria-live':'polite'})
    const allow=button('Allow unpacking',async()=>{
      // Companion opens its window from this click, before anything else.
      const asked=currentCompanion().allow('decoder')
      allow.disabled=true
      status.textContent=''
      let problem='Unpacking was not allowed.'
      try{
        if(await asked){
          if(!dialog.open)return
          close()
          return importMetaHuman(ctx,modal,file,options)
        }
      }catch(e){problem=e.message}
      allow.disabled=false
      status.textContent=problem
    },'','primary')
    main.append(status)
    actions.push(allow)
  }
  main.append(div('modal-bottom',...actions))
}

// Returns true when the character is open as a new project. options are those
// of prepareMetaHumanProject.
export async function importMetaHuman(ctx,modal,file,options={}){
  const refused=packageSizeRefusal(file.size)
  if(refused){
    ctx.notify(refused,true)
    return false
  }
  if(ctx.loading)return false
  if(ctx.importingMetaHuman){
    // After Cancel a move of the maps still runs to its end.
    if(ctx.importingMetaHuman.signal.aborted)ctx.notify('The previous import is still stopping. Try again in a moment.')
    return false
  }
  if(ctx.hairPreview){
    ctx.notify('Apply or leave the hairstyle preview before importing a character.')
    return false
  }
  const start=ctx.s,control=new AbortController()
  // Closing the window cancels the reading, or skips the clothing. The opening
  // and the adding of the clothing cannot be stopped.
  let stop=control
  const abort=()=>stop?.abort()
  const {main,dialog,close}=modal('Import MetaHuman',{onDismiss:abort})
  // A click beside the window does not cancel the import.
  dialog.setAttribute('aria-busy','true')
  dialog.addEventListener('cancel',e=>{
    if(stop)abort()
    else e.preventDefault()
  })
  dialog.addEventListener('close',abort)
  const status=attr(info('Reading the package…'),{role:'status','aria-live':'polite'})
  const cancel=button('Cancel',close,'','secondary')
  main.append(info(file.name),status,div('modal-bottom',cancel))
  const sameProject=()=>{if(ctx.s!==start)throw Error(changed)}
  const x=dialog.querySelector('.modal-top button')
  const stopWith=controller=>{
    stop=controller
    cancel.disabled=!controller
    if(x)x.disabled=!controller
  }
  ctx.importingMetaHuman=control
  try{
    let {state,report,garments}=await prepareMetaHumanProject(file,{...options,signal:control.signal,
      onProgress:n=>{if(n)status.textContent='Preparing map '+n+'…'},
      onLayout:()=>{status.textContent='The map layout is needed. Companion may ask for it under the title “Open older project”.'}})
    control.signal.throwIfAborted()
    sameProject()
    if(ctx.loading)throw Error('Another task is running. Import the file again.')
    stopWith(null)
    status.textContent='Opening the character…'
    // The task reports its own errors, so they are kept for the window here.
    let failure
    const opened=await ctx.task('Opening the character…',async()=>{
      try{
        sameProject()
        return await ctx.replace(state,{newProject:true,tab:'Body',sub:'Params'})
      }catch(e){failure=e}
    })
    if(failure)throw failure
    if(opened&&garments.length){
      const skip=new AbortController(),tools={...runtime,...options.deps}
      stopWith(skip)
      cancel.textContent='Skip clothing'
      // A second Worker reads the same file again. The character stays open
      // whatever happens to its clothing.
      // Skip clothing also ends what this job asks of the decompressor.
      const read=onProgress=>readInWorker({file,garments},{signal:skip.signal,onProgress,createWorker:tools.createWorker,
        decompress:options.decompress??tools.decompressor({signal:skip.signal})})
      let made
      try{
        made=await tools.addClothing(ctx,garments,{read,signal:skip.signal,deps:options.deps?.clothing,start:ctx.s,
          onProgress:text=>{status.textContent=text},onApply:()=>stopWith(null)})
      }catch(e){
        console.error(e)
        made={used:[],rows:garments.map(({item})=>({part:clothingName(item),read:'unread',use:'not-applied',
          reason:('The garment could not be worn: '+e.message).slice(0,300)}))}
      }
      report=withClothing(report,garments,made)
      stop=null
    }
    close()
    // The user declined to leave the open project.
    if(!opened)return false
    ctx.drawer(null)
    showSummary(modal,report)
    return true
  }catch(e){
    // The dialog is gone after Cancel.
    if(control.signal.aborted)return false
    stop=null
    close()
    showFailure(ctx,modal,file,e,options)
    return false
  }finally{ctx.importingMetaHuman=false}
}
