// Imports a .mhpkg file as a new project and shows what was imported. The
// package is read in a Worker, the project is put together on the page.
import {attr,div,h,info,note,button} from './ui.js'
import {companionDecompressor} from '../platform/metahuman-decoder.js'
import {readInWorker,readLook} from './metahuman-look.js'
import {packageCavities} from '../metahuman/epic-skin.js'
import {packageColours} from '../metahuman/epic-body.js'
import {textureSlots} from '../studio/overrides.js'
import {addMetaHumanHair} from './metahuman-hair.js'
import {groomParts} from '../metahuman/grooms.js'

const changed='The open project changed. Import the file again.'
// Attachments which the import fills, and the report rows of their maps.
const maps={mapFaceBaseColor:'Basecolor',mapFaceNormal:'Normal',mapBodyBaseColor:'Body_Basecolor',mapBodyNormal:'Body_Normal'}

const runtime={
  createWorker:()=>new Worker(new URL('../metahuman/worker.js',import.meta.url),{type:'module',name:'MetaHuman import'}),
  decompressor:companionDecompressor,
  look:readLook,
  body:async()=>(await (await import('./runtime.js')).engineFor('epic')).root,
  paintLayout:async options=>(await import('../character/project-migration.js')).paintLayout(options),
  build:async(...args)=>(await import('../metahuman/project.js')).buildMetaHumanProject(...args),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  read:async id=>(await import('./storage.js')).getAsset(id),
  migrate:async(...args)=>(await import('../character/migrate-paint.js')).migrateTextureMaps(...args),
  // The layout in which Unreal's maps are drawn.
  template:async()=>(await import('../character/migrate-paint.js')).sourceTemplate()
}

// After maps were taken away: the switches stay on only for what is left. The
// eye and mouth maps do not use the layout of the skin.
function settleLook(state){
  const colour=Object.keys(maps).some(slot=>state.attachments[slot]),skin=!!state.attachments.mapFaceRoughness
  if(!colour&&!skin&&!state.look.eyeMaps&&!state.look.mouthMaps)state.look.textureOverrides=false
  const normals=state.attachments.mapFaceNormal||state.attachments.mapBodyNormal
  if(!normals&&!skin&&!state.look.mouthMaps)delete state.look.textureDirectX
}

// The maps could not be moved to this body. The import continues without them.
function dropMaps(state){
  const lost=new Set()
  for(const [slot,part] of Object.entries(maps))if(state.attachments[slot]){
    delete state.attachments[slot]
    lost.add(part)
  }
  settleLook(state)
  // The chest map is used through the face map made from the skin tone.
  if(lost.has('Basecolor')&&lost.has('Body_Basecolor'))lost.add('Chest_Basecolor')
  for(const row of state.metahumanReport.rows)if(row.use==='applied'&&lost.has(row.part)){
    row.use='not-applied'
    row.reason='The map could not be converted.'
    if(row.source==='your Unreal Engine'){
      delete row.source
      delete row.deviation
    }
  }
}

// Returns {state, report, groomChoices} of a new project and leaves the open one
// alone. An error from the package carries the report.
export async function prepareMetaHumanProject(file,{decompress,signal=new AbortController().signal,onProgress,deps}={}){
  const tools={...runtime,...deps}
  // The user's own Oodle library through Companion, asked only when needed.
  decompress??=tools.decompressor({signal})
  const read=await readInWorker({file},{decompress,signal,onProgress,createWorker:tools.createWorker})
  signal.throwIfAborted()
  // A package which cannot be assembled stops before the character is needed.
  const body=read.result.cannotAssemble?undefined:await tools.body()
  // What the user's own Unreal adds. Only an abort of it stops the import.
  // The layout of the maps is asked for once, while nothing is stored yet.
  let asked
  const paintLayout=()=>asked??=(async()=>{
    signal.throwIfAborted()
    await tools.paintLayout({signal})
    signal.throwIfAborted()
  })()
  // What the skin import needs beside the settings.
  const template=async()=>{
    if(body.nativeOnly)await paintLayout()
    return tools.template()
  }
  const look=body&&await tools.look({settings:read.result.settings,body,cavities:packageCavities(read),template,signal,
    colours:packageColours(read),
    deps:{decompress,createWorker:tools.createWorker,...tools.lookDeps}})
  signal.throwIfAborted()
  // Without the layout the build leaves the maps out and says so in the report.
  if(body?.nativeOnly&&(Object.keys(read.images).length||
    Object.values(read.result.synthesized).some(group=>Object.keys(group).length)))await paintLayout()
  const save=async(...args)=>{
    signal.throwIfAborted()
    return tools.save(...args)
  }
  // On a native body the maps are moved before the project opens. The originals,
  // which have no format, stay in memory and never reach the store.
  const held=new Map()
  const keep=async(bytes,name,meta)=>{
    // Maps with a format or a layout of their own are not moved.
    if(meta.format||meta.chart)return save(bytes,name,meta)
    const id='held:'+held.size
    held.set(id,bytes)
    return {id,name:name.slice(0,144),...meta}
  }
  let built
  try{built=await tools.build(read,{body,save:body?.nativeOnly?keep:save,look})}
  catch(e){
    signal.throwIfAborted()
    throw e
  }
  signal.throwIfAborted()
  if(body?.nativeOnly){
    const source=async id=>held.get(id)??tools.read(id)
    // The skin maps are moved on their own, so that a failure of theirs does
    // not take the colour and normal maps with it.
    const skin=built.withoutSkin&&(await import('../metahuman/project.js')).movedSkinSlots
    try{
      await tools.migrate(body,built.state,source,save,
        // The face covers less of the new chart than of Unreal's, so a smaller
        // map would lose the folds of the lips.
        {fill:true,least:4096,...skin&&{slots:textureSlots.filter(slot=>!skin.includes(slot))}})
    }catch{
      signal.throwIfAborted()
      dropMaps(built.state)
    }
    signal.throwIfAborted()
    if(skin){
      try{await tools.migrate(body,built.state,source,save,{slots:skin})}
      catch{
        signal.throwIfAborted()
        built.withoutSkin()
        settleLook(built.state)
      }
      signal.throwIfAborted()
    }
  }
  return {state:built.state,report:built.report,groomChoices:read.result.groomChoices,garments:read.garments??[]}
}

// problem says why there is no new project, help is a page which tells what to
// do about it.
function showImportFailure(modal,{problem,help}){
  const {main,close}=modal('Import failed')
  // Asset paths have no spaces and would widen the window.
  main.style.overflowWrap='anywhere'
  main.append(note(problem))
  if(help){
    const link=attr(h('a','','Setup instructions'),{href:help,target:'_blank',rel:'noreferrer'})
    link.style.color='inherit'
    main.append(info(link))
  }
  main.append(div('modal-bottom',button('Close',close,'','secondary')))
}

// Returns true when the character is open as a new project. decompress: see
// metahuman/compressed.js.
export async function importMetaHuman(ctx,modal,file,{decompress,deps}={}){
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
  const start=ctx.s,control=new AbortController(),skip=new AbortController(),undress=new AbortController()
  // Closing the window cancels the reading, and skips all which is left once
  // the character is open. In between and at the end it cannot be closed.
  let phase='reading',closed=false,garments=[]
  const stoppable={reading:control,hair:skip,clothing:undress}
  const abort=()=>{
    if(phase==='done')return
    closed=true
    if(phase==='reading')control.abort()
    else{
      skip.abort()
      undress.abort()
    }
  }
  const {main,dialog,close}=modal('Import MetaHuman',{onDismiss:abort})
  // A click beside the window does not cancel the import.
  dialog.setAttribute('aria-busy','true')
  dialog.addEventListener('cancel',e=>{
    if(!stoppable[phase])e.preventDefault()
    else abort()
  })
  dialog.addEventListener('close',abort)
  const status=attr(info('Reading the package…'),{role:'status','aria-live':'polite'})
  // With clothing to follow, the button skips one step and leaves the window.
  const press=e=>{
    // The second click of a double one would skip the next step too.
    if(e?.detail>1)return
    if(!garments.length||phase!=='hair'&&phase!=='clothing')return close()
    stoppable[phase].abort()
    cancel.disabled=true
  }
  const cancel=button('Cancel',press,'','secondary')
  main.append(info(file.name),status,div('modal-bottom',cancel))
  const sameProject=()=>{if(ctx.s!==start)throw Error(changed)}
  ctx.importingMetaHuman=control
  try{
    const prepared=await prepareMetaHumanProject(file,{decompress,signal:control.signal,deps,
      onProgress:n=>{if(n)status.textContent='Preparing map '+n+'…'}})
    const {state,groomChoices}=prepared
    garments=prepared.garments
    sameProject()
    if(ctx.loading)throw Error('Another task is running. Import the file again.')
    const x=dialog.querySelector('.modal-top button')
    const stopButtons=off=>{
      cancel.disabled=off
      if(x)x.disabled=off
    }
    phase='opening'
    stopButtons(true)
    status.textContent='Opening the character…'
    const opened=await ctx.task('Opening the character…',async()=>{
      sameProject()
      if(!await ctx.replace(state,{newProject:true,tab:'Body',sub:'Params'}))return false
      phase='hair'
      cancel.textContent='Skip hair'
      stopButtons(false)
      status.textContent='Adding hair…'
      // The character stays open whatever happens to its hair.
      try{
        await addMetaHumanHair(ctx,groomChoices,{file,signal:skip.signal,decompress,deps:deps?.hair,
          onProgress:slot=>{status.textContent='Adding hair… '+groomParts[slot]},
          onApply:()=>{
            phase='applying'
            stopButtons(true)
          }})
      }catch(e){ctx.error(e)}
      // After the hair, which reads the whole project again.
      if(garments.length){
        if(!closed){
          phase='clothing'
          cancel.textContent='Skip clothing'
          stopButtons(false)
          status.textContent='Adding clothing…'
        }
        try{
          const {addMetaHumanClothing}=await import('./metahuman-outfit.js')
          await addMetaHumanClothing(ctx,garments,{signal:undress.signal,deps:deps?.clothing,
            onProgress:text=>{status.textContent='Adding clothing… '+text},
            onApply:()=>{
              phase='applying'
              stopButtons(true)
            }})
        }catch(e){ctx.error(e)}
      }
      return true
    })
    phase='done'
    close()
    if(!opened)return false
    ctx.drawer(null)
    // The character is open whatever happens to the window.
    try{
      const show=deps?.window??(await import('./imported-character.js')).showImportedCharacter
      await show(ctx,modal)
    }catch(e){ctx.error(e)}
    return true
  }catch(e){
    // The dialog is gone after Cancel.
    if(control.signal.aborted)return false
    phase='done'
    close()
    showImportFailure(modal,{problem:e.message,help:e.help})
    return false
  }finally{ctx.importingMetaHuman=false}
}
