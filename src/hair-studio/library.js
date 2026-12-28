import {preference} from '../app/preferences.js'
import {hairLook} from './looks.js'
import {researchHair} from './export-terms.js'
import {readHairLibrary,saveHairstyle,saveAsset,listRecentHairstyles,removeRecentHairstyle,saveRecentHairstyle} from '../app/storage.js'
import {section,attr,h,div,span,info,button,tool,icon} from '../app/ui.js'
import {validHairstyle,hairstyleLimit} from '../platform/hairstyles.js'
import {cuts,settings,retiredCut,validateGroom} from './curves.js'
import {hairCovered,removeGroom} from './groom/project.js'
import {drawWornPicture,groomControls,strandPicture} from './groom/panel.js'
import {bounded,cutTraits,groomTitle,libraryView,sameHairstyle} from './catalog.js'
import {catalogFields} from './catalog-fields.js'
import {hairThumbnail} from './mannequin.js'
import {hairPackages,installed,readLibraryFile} from '../content/character-library.js'
import {libraryShelf,wornCard} from './shelf.js'
import {presetShelf} from './presets.js'

async function readHairBytes(name,bytes){
  const {readStyle}=await import('./bake.js')
  // readStyle wraps an ArrayBuffer without copying and validates the solved
  // wig. Preserve the exact range if an adapter returned a partial view.
  const source=bytes instanceof Uint8Array&&bytes.byteLength===bytes.buffer.byteLength?bytes.buffer:bytes
  const {groom,color,asset}=readStyle(source)
  const item=asset?await saveAsset(asset,name):null
  return {groom,color,item,name:name.replace(/\.hair$/i,'')}
}

export async function readHairFile(file){
  return readHairBytes(file.name,await file.arrayBuffer())
}

// A package supplies the initial recipe. Project edits and exports use a
// local copy of the solved curves, just like a manually opened .hair file.
export async function readPackageHair(item,signal){
  const bytes=await readLibraryFile(item.keys[1],signal)
  if(signal?.aborted)return
  const style=await readHairBytes(item.title+'.hair',bytes)
  if(!signal?.aborted)return {...style,id:'library:'+item.id}
}

// A click on a worn package style puts back the look of its file, which is read
// once for the page.
const packageStyles=new Map()
function packageStyle(item){
  let read=packageStyles.get(item.id)
  if(!read){
    packageStyles.set(item.id,read=readPackageHair(item))
    read.catch(()=>packageStyles.delete(item.id))
  }
  return read
}

export function setHairStyle(state,{groom,color,item,name,id,recentId}){
  validateGroom(groom,!!item)
  Object.assign(state.look,{hair:'studio',groom:{...structuredClone(groom),title:name,libraryId:id||'',recentId:id?'':recentId||''},
    hairColor:color,showHair:true,head:'none',shade:'studio'})
  // Imported hair would cover the chosen style. Brows and lashes stay.
  removeGroom(state,'hair')
  if(item)state.attachments.groom=item
  else delete state.attachments.groom
}

// Capture the finished preview while its strand mesh is still mounted.
// Color changes update that same row. A refit gets its own row on completion.
export function rememberPreview(ctx,draft){
  const {renderer,figure}=ctx.stage
  const thumb=hairThumbnail(renderer,figure.studio,draft.color)
  return saveRecentHairstyle(ctx.s.hairHistoryId,{...draft,thumb})
}

// Restoring attachments through setup keeps undo/redo, the fitted source
// mesh and the current project's other assets in sync. saved is the look of a
// preset, put on in the same step. The panel then keeps its place, as further
// presets are tried from it.
export function applyStyle(ctx,entry,saved){
  return ctx.task('Applying hairstyle…',async()=>{
    // Large workspace archives are opened only on demand. Read through the
    // ordinary importer so undo and saved projects own a copy of the asset.
    const state=ctx.s
    const style=entry.load?await bounded(signal=>entry.load(signal)):entry
    if(!style||state!==ctx.s)return
    const next=ctx.snapshot()
    setHairStyle(next,style)
    if(saved){
      // What a preset may hold is known only from the loaded style.
      const look=hairLook({cut:style.groom.cut,mesh:!!style.item})
      if(!look.valid(saved))throw Error('This preset cannot be used.')
      look.apply(next,saved)
    }
    await ctx.replace(next,{fit:false,id:ctx.saveId,...saved&&{keep:true}})
    ctx.focus('head')
  })
}

export function saveRow(ctx,entry,done){
  const name=attr(h('input','hair-name'),{'aria-label':'Hairstyle name',maxlength:64,placeholder:'Name this hairstyle'})
  name.value=entry.name||''
  const save=button('Save to library',async()=>{
    if(!name.value.trim()){name.focus();return}
    const marks=fields.read()
    if(!marks)return
    save.disabled=true
    try{
      const {renderer,figure}=ctx.stage
      const item=entry.item
      const color=entry.color
      const thumb=entry.thumb||hairThumbnail(renderer,figure.studio,color)
      const row=await saveHairstyle({name:name.value,thumb,groom:structuredClone(entry.groom),color,item,...marks})
      if(save.isConnected)done(row)
      ctx.notify('Saved '+row.name+' to the hair library')
    }catch(e){ctx.error(e)}
    finally{save.disabled=false}
  },'Save','primary fill')
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
  const fields=catalogFields({catalogs:libraryView(ctx).catalogs,values:[{}],submit:()=>save.click()})
  const box=div('stack',div('groom-row hair-save',name),fields.element,save)
  if(!entry.thumb)ctx.watch(()=>{box.hidden=!ctx.stage.figure.studio.root.visible})
  return box
}

// The pictures of the procedural cuts, drawn once from the cuts themselves.
const cutPicture=cut=>'./thumbs/hair/'+cut+'.webp'

// The hairstyle which is worn, its presets, then the library of all others as
// one paged and filtered list. open is the Import button, generate opens the
// Create screen. strands is true when the figure takes imported and MetaHuman
// strands. editing gives the presets section alone, for the screen which edits
// the worn hairstyle: the styles are still read, as they give the presets their
// names and are what a preset puts on.
export function libraryPanel(ctx,{open,generate,edit,remove,forget,signal,strands,editing=false}){
  const state=ctx.s,{look,attachments}=state,groom=look.groom
  const area=div('stack')
  const hideResearch=preference('hideResearchHair')
  // Imported strands stand in place of the hairstyle below them.
  const imported=!!attachments.groomHair
  const active=look.hair==='studio'&&groom&&!groom.pending
  // Takes off whichever hair is worn, also a hairstyle below imported strands.
  const bare=()=>{
    if(!imported)return remove()
    return ctx.task('Removing strands…',async()=>{
      const next=ctx.snapshot()
      removeGroom(next,'hair')
      Object.assign(next.look,{hair:'none',showHair:true})
      delete next.look.groom
      delete next.attachments.groom
      await ctx.replace(next,{fit:false,id:ctx.saveId})
      ctx.focus('head')
    })
  }
  // The picture of a new preset. Worn strands draw their own. Hidden or covered
  // hair, and hair in Clay or Rig shading, would not show what a preset keeps.
  // Its tile then shows the style and the color.
  const draw=imported&&strands?saved=>strandPicture(ctx,saved):saved=>{
    const {renderer,figure}=ctx.stage,now=ctx.s.look
    if(figure.studio.root.visible&&(now.shade??'studio')==='studio'&&!hairCovered(now,ctx.s.wardrobe?.items))
      return hairThumbnail(renderer,figure.studio,saved.color)
  }
  if(!editing&&look.hair==='none'&&retiredCut(groom?.cut))
    area.append(info('The saved hairstyle is no longer available. This project keeps its edits until you choose another style.'))

  // ---- the worn hairstyle

  let onTop
  if(!editing&&(imported&&strands||look.hair!=='none')){
    const current=active?(groom.title||attachments.groom?.name||cuts[groom.cut]||'Current hairstyle'):'Current hairstyle'
    const strand=imported&&strands&&groomTitle(attachments.groomHair.name)
    onTop=wornCard(strand?strand.label:current,strand?bare:remove)
    area.append(onTop.element)
    if(strand){
      // Worn strands draw their own picture.
      onTop.painted=true
      drawWornPicture(ctx,'hair',onTop.picture,signal)
      area.append(section(ctx,'Adjust',groomControls(ctx,'hair')))
    }else{
      const studio=ctx.stage?.figure?.studio
      if(active&&researchHair(groom,studio?.asset,studio?.assetId??attachments.groom?.id))
        area.append(info('SAFE-Hair · Internal noncommercial research only.'))
      if(active){
        area.append(button('Edit hairstyle',edit,'Scissors','secondary fill'))
        // A style of the library keeps its changes as presets instead. The
        // button waits until it is known whether the worn one is such a style.
        const save=button('Save to library',()=>{
          const editor=saveRow(ctx,{groom,item:attachments.groom,get color(){return look.hairColor}},row=>{
            ctx.edit(st=>Object.assign(st.look.groom,{title:row.name,libraryId:row.id}),'commit',{panel:true,scene:false})
          })
          save.replaceWith(editor)
          const input=editor.querySelector('input')
          input.value=current==='Current hairstyle'?'':current
          input.select()
        },'Save','secondary fill')
        ctx.watch(()=>{save.disabled=!ctx.stage.figure.studio.root.visible})
        save.hidden=true
        onTop.change=(entry,pending)=>{save.hidden=pending||!!entry?.look}
        area.append(save)
      }
    }
  }

  // ---- the entries, in the order in which they are listed

  let recent=[],files=[]
  const packages=[]
  const isWorn=({id,recentIds=[],workspace})=>{
    if(!active||imported)return false
    if(!groom.libraryId&&recentIds.includes(groom.recentId))return true
    if(id&&groom.libraryId===id)return true
    // A native project has no browser folder ID. Resolve its relative style
    // only inside the workspace that supplied the open project file.
    return !!workspace?.folderId&&!!ctx.origin?.file&&workspace.folderId===ctx.origin.folderId&&
      groom.libraryId==='folder:local:'+workspace.file
  }
  const available=row=>!retiredCut(row.groom?.cut)&&(!hideResearch||!researchHair(row.groom,undefined,row.item?.id))
  // A saved or recent style, saved by name or kept from the Create screen.
  // answered counts the folder reads, for the key of a saved one.
  function stored(row,kind,worn,answered){
    const label=researchHair(row.groom,undefined,row.item?.id)?'Research only · '+row.name:row.name
    // A saved row reads from the folder which listed it, so a new list gets new tiles.
    // A worn saved style takes presets, unless its mesh was swapped.
    const look=worn&&kind==='saved'&&attachments.groom?.id===row.item?.id&&
      hairLook({cut:row.groom.cut,mesh:!!row.item,original:()=>({groom:row.groom,color:row.color})})
    return {key:kind+':'+(row.id??row.recentId)+':'+worn+(kind==='saved'?':'+answered:''),name:row.name,label,worn,
      wear:saved=>applyStyle(ctx,row,saved),thumb:row.thumb,draw:shelf.card,
      ...kind==='saved'?{id:row.id,row,look,catalog:row.catalog,audience:row.type}:{extra:box=>options(box,row)}}
  }
  function promote(row){
    const {main,close}=ctx.modal('Add to library')
    const editor=saveRow(ctx,row,added=>{
      close()
      shelf.add(added)
    })
    main.append(info('Name this copy to use it across projects. The original stays in Recent.'),editor)
    editor.querySelector('input').select()
  }
  function options(box,row){
    shelf.menuOn(box,row.name,()=>[
      ['Add to library','Library',()=>promote(row)],
      ['Remove from project','Trash2',async()=>{
        if(!window.confirm('Remove “'+row.name+'” from Recent? This keeps the current hairstyle and any library copies.'))return
        try{
          await removeRecentHairstyle(state.hairHistoryId,row.recentId)
          forget(row.recentId)
          recent=recent.filter(kept=>kept!==row)
          shelf.render()
        }catch(e){ctx.error(e)}
      },'','danger']
    ])
  }
  const procedural=Object.entries(cuts).map(([cut,name])=>()=>{
    const worn=!!active&&!imported&&!groom.libraryId&&!groom.recentId&&groom.cut===cut
    // A cut has no color of its own and keeps the one which is worn.
    const look=worn&&hairLook({cut,mesh:false,
      original:state=>({groom:settings(cut),color:state.look.hairColor})})
    return {id:'preset:'+cut,key:'cut:'+cut+':'+worn,name,catalog:'Humanoit',...cutTraits[cut],worn,look,builtIn:true,
      thumb:cutPicture(cut),draw:shelf.card,
      // Fresh editable guides in the colour which is worn now.
      wear:saved=>applyStyle(ctx,{load:async()=>({name,groom:settings(cut),color:ctx.s.look.hairColor})},saved)}
  })
  function found({rows,answered}){
    const shown=[],aliases=new Map(),mine=rows.filter(available)
    for(const row of recent){
      const same=mine.find(kept=>sameHairstyle(kept,row))
      if(!same)shown.push(row)
      else aliases.set(same,[...aliases.get(same)??[],row.recentId])
    }
    return [
      ...mine.map(row=>stored(row,'saved',isWorn({id:row.id,recentIds:aliases.get(row)}),answered)),
      ...shown.map(row=>stored(row,'recent',isWorn({recentIds:[row.recentId]}))),
      ...files.map(file=>{
        const worn=isWorn({id:file.id,workspace:file.row})
        return {key:file.key+':'+worn,name:file.name,worn,wear:()=>applyStyle(ctx,file.style),picture:file.picture,draw:shelf.card}
      }),
      ...packages.filter(Boolean),
      ...procedural.map(make=>make())
    ]
  }

  const presets=presetShelf(ctx,{view:libraryView(ctx,'presets'),signal,slots:['hair'],typed:true,draw})
  const shelf=libraryShelf(ctx,'hair',{signal,strands,read:readHairLibrary,list:found,visible:available,worn:onTop,presets,
    tiles:!editing,
    none:{label:'No hair',worn:look.hair==='none'&&!imported,remove:()=>{
      if(look.hair!=='none'||imported)return bare()
    }},
    actions:[button('Create new',generate,'Plus','link'),...open?[open]:[]]})

  // Only the small mannequin portrait is loaded while browsing. Applying
  // the cut follows the same editable, project-owned path as a .hair file.
  hairPackages.forEach((item,index)=>shelf.ask((async()=>installed(item,signal))(),ready=>{
    const entry={id:'package:'+item.id,name:item.title,catalog:'Humanoit'}
    if(!ready){
      packages[index]={...entry,offer:true,key:'offer:'+item.id,draw:()=>{
        const pick=attr(h('button','hair-card',div('hair-preview',icon('Download',22)),span('',item.title),span('hint','Packages')),
          {'aria-label':item.title+' · Packages',title:item.title+' · Packages'})
        pick.type='button'
        pick.onclick=()=>ctx.preferences('packages')
        return div('hair-tile',pick)
      }}
      return
    }
    let url
    const read=async()=>{
      const bytes=await readLibraryFile(item.keys[0],signal).catch(()=>null)
      if(!bytes||signal.aborted)return
      const made=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}))
      signal.addEventListener('abort',()=>URL.revokeObjectURL(made),{once:true})
      return made
    }
    const picture=async(box,own)=>{
      const made=await (url??=read())
      if(made&&!own.aborted)box.querySelector('.hair-preview')?.replaceWith(attr(h('img'),{alt:'',src:made}))
    }
    const worn=isWorn({id:'library:'+item.id})
    packages[index]={...entry,key:entry.id,worn,picture,draw:shelf.card,
      wear:saved=>applyStyle(ctx,{load:late=>readPackageHair(item,AbortSignal.any([signal,late]))},saved)}
    // A file which cannot be read leaves its reason under Save preset.
    if(worn)shelf.ask(packageStyle(item).catch(e=>{
      packages[index].presetBlock='The file of this style could not be read.'
      throw e
    }),style=>{
      if(attachments.groom?.id===style.item?.id)
        packages[index].look=hairLook({cut:style.groom.cut,mesh:!!style.item,original:()=>style})
    })
  }))

  const presetBox=section(ctx,'Presets',div('stack',presets.nodes),true,presets.total)
  const workspace=div('stack hair-workspace')
  workspace.hidden=true
  if(!editing)area.append(presetBox,
    section(ctx,'Hairstyles',div('stack',shelf.nodes,workspace,info('Saved hairstyles are available to all projects.')),
      true,shelf.total))
  presets.start()
  // The workspace folder may still bring files, none of which takes presets.
  if(!editing)shelf.hold(true)
  shelf.start()
  shelf.ask(listRecentHairstyles(state.hairHistoryId),rows=>{recent=rows.filter(available)})
  if(editing)return presetBox
  workspaceStyles(workspace,taken=>{files=taken;shelf.render()},shelf.hold,signal)
  return area
}

// A malformed row must not prevent neighboring styles from loading.
function validWorkspaceRow(row){
  return validHairstyle(row?.file)&&typeof row.name==='string'&&row.name.trim()&&
    typeof row.version==='string'&&row.version&&Number.isFinite(row.updated)&&
    Number.isSafeInteger(row.size)&&row.size>0&&row.size<=hairstyleLimit(false)&&
    (row.folderId===undefined||typeof row.folderId==='string'&&row.folderId)
}

// Files in Projects/Hairstyles belong to the workspace, separately from
// library saves. Never delete a file or implicitly overwrite a library row.
// show takes them as entries of the library, busy whether more may come.
async function workspaceStyles(area,show,busy,signal){
  const {projectStore}=await import('../app/project-catalog.js')
  if(!projectStore?.listHairstyles||signal.aborted)return busy(false)
  const description=attr(info(''),{role:'status'})
  const refresh=tool('RefreshCw','Refresh workspace hairstyles',list)
  area.append(div('hair-workspace-row',description,refresh))
  const connect=projectStore.choose?button('',connectFolder,'FolderOpen','secondary fill'):null
  const label=span('')
  if(connect){connect.append(label);area.append(connect)}
  const previews=new Map()
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue
      observer.unobserve(target)
      const found=previews.get(target)
      previews.delete(target)
      if(found)preview(target,...found)
    }
  })
  signal.addEventListener('abort',()=>{observer.disconnect();previews.clear()},{once:true})
  window.addEventListener('humanoit-projects-changed',list,{signal})
  let generation=0
  async function connectFolder(){
    if(signal.aborted||projectStore.connected)return
    const current=generation
    connect.disabled=true
    try{
      // The store announces a successful choice or permission change.
      if(projectStore.projectsName)await projectStore.authorize()
      else await projectStore.choose()
    }catch(error){
      if(!signal.aborted&&current===generation&&error.name!=='AbortError')
        description.textContent=error.message||'Could not open the Projects folder.'
    }finally{connect.disabled=false}
  }
  async function preview(target,row,own){
    try{
      const bytes=await projectStore.readHairstyle(row,true)
      if(!target.isConnected||own.aborted)return
      const image=attr(h('img'),{alt:''})
      const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}))
      try{
        image.src=url
        await image.decode()
        if(!own.aborted)target.querySelector('.hair-preview')?.replaceWith(image)
      }finally{URL.revokeObjectURL(url)}
    }catch{
      // A missing or damaged sidecar leaves the style and its icon usable.
    }
  }
  // Watches a mounted tile until own ends.
  function picture(row,target,own){
    if(row.hasThumbnail!==true)return
    previews.set(target,[row,own])
    observer.observe(target)
    own.addEventListener('abort',()=>{previews.delete(target);observer.unobserve(target)},{once:true})
  }
  async function list(){
    const current=++generation
    const active=()=>current===generation&&!signal.aborted
    refresh.disabled=true
    busy(true)
    show([])
    try{
      if(connect){
        connect.hidden=projectStore.connected
        refresh.hidden=!connect.hidden
        if(!connect.hidden){
          const folder=projectStore.projectsName
          area.hidden=false
          label.textContent=folder?'Allow access':'Choose Projects folder'
          description.textContent=folder?'Reconnect “'+folder+'” to see its hairstyles.':
            'Choose your Humanoit projects folder to see its hairstyles.'
          return
        }
      }
      const listed=await projectStore.listHairstyles()
      if(!active())return
      if(!Array.isArray(listed))throw Error('Could not read Projects/Hairstyles.')
      const rows=listed.filter(validWorkspaceRow)
      show(rows.map(row=>{
        const id='folder:'+(row.folderId??'local')+':'+row.file
        return {id,row,name:row.name,key:'file:'+current+':'+id,picture:(box,own)=>picture(row,box,own),
          style:{async load(){
            if(!active())return
            const bytes=await projectStore.readHairstyle(row)
            if(!active())return
            const entry=await readHairBytes(row.file,bytes)
            if(active())return {...entry,id}
          }}}
      }))
      area.hidden=!connect&&!rows.length
      const path=(projectStore.projectsName||'Projects')+'/Hairstyles'
      description.textContent=rows.length?'From '+path+'. Save edits to the library to keep a separate copy.':
        'Put .hair files in '+path+', then refresh.'
    }catch(error){
      if(!active())return
      area.hidden=false
      description.textContent=error.message||'Could not read Projects/Hairstyles.'
    }finally{
      if(current===generation){
        refresh.disabled=false
        busy(false)
      }
    }
  }
  await list()
}
