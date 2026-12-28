// Brows and lashes in the same library as hairstyles: the worn form on top, its
// settings under Adjust, then every form as a tile.
import {attr,button,div,section,tool} from '../app/ui.js'
import {readHairMarks} from '../app/storage.js'
import {lashLabel,setLashes} from '../app/dental-panel.js'
import {lashTypes} from '../portrait/head-properties.js'
import {isRigged,lockMessage} from '../rig/schema.js'
import {groomControls,importGroom,removeImported,strandsShown} from './groom/panel.js'
import {groomSlots} from './groom/project.js'
import {groomTitle,libraryView} from './catalog.js'
import {browLook,lashLook} from './looks.js'
import {libraryShelf,wornCard} from './shelf.js'
import {presetShelf} from './presets.js'

function faceLibrary(ctx,slot,settings,signal,presets){
  const lashes=slot==='lashes'
  const strands=!!ctx.stage?.figure?.grooms
  const item=ctx.s.attachments[groomSlots[slot]]
  const shown=strandsShown(ctx,slot)
  const rigged=isRigged(ctx.s)
  // The built-in form which is in effect while no strands show.
  const native=lashes&&ctx.s.head.lashes||'default'
  // Picking a lash shape changes the neutral head, which a rig does not allow.
  const shape=value=>lashes&&!rigged?s=>setLashes(s,value):undefined
  // Without their settings, as with Face fidelity, built-in brows take no preset.
  const kind=lashes?lashLook():settings.length?browLook():undefined
  // saved is the look of a preset, put on in the same step. Shown strands come
  // off in it too, so that Undo returns them.
  const wear=(value,saved)=>{
    if(saved&&!kind.valid(saved))return ctx.error(Error('This preset cannot be used.'))
    const shaped=shape(value)
    const change=saved?s=>{shaped?.(s);kind.apply(s,saved)}:shaped
    // A preset keeps the place of the panel, as further presets are tried from it.
    return shown?removeImported(ctx,slot,change,saved&&{keep:true}):ctx.edit(change,'commit',{panel:true})
  }
  const off=()=>wear('none')
  // Removing brows leaves the natural ones, removing lashes leaves none.
  let worn
  if(shown)worn=wornCard(groomTitle(item.name).label,off)
  else if(native!=='none')
    worn=wornCard(native==='default'?'Natural':lashLabel(native),lashes&&!rigged?off:undefined)
  // The Anime face has its own head: strands stay in the project, unseen.
  const hidden=strands&&!shown&&item&&wornCard(groomTitle(item.name).label,()=>removeImported(ctx,slot))
  const adjust=[...shown?groomControls(ctx,slot):[],...settings]
  const forms=lashes?[...lashTypes.filter(type=>type!=='none'),'default']:['default']
  const entries=forms.map(form=>{
    const id=slot+':'+form,blocked=lashes&&rigged&&form!==native,on=!shown&&form===native
    const picture=form==='default'?slot+'-natural':form
    return {id,key:id,name:form==='default'?'Natural':lashLabel(form),catalog:'Humanoit',builtIn:true,
      thumb:'./thumbs/features/'+picture+'.webp',
      worn:on,look:on?kind:undefined,blocked,reason:blocked?lockMessage:undefined,
      presetBlock:kind?undefined:'Built-in brows take no presets while Face fidelity is on.',
      wear:saved=>wear(form,saved)}
  })
  const shelf=libraryShelf(ctx,slot,{signal,strands,read:()=>readHairMarks(slot),worn,presets,
    list:()=>entries.map(entry=>({...entry,draw:shelf.card})),
    none:lashes&&{label:'None',worn:!shown&&native==='none',blocked:rigged&&native!=='none',reason:lockMessage,
      remove:()=>{if(shown||native!=='none')return off()}},
    actions:[lashes&&tool('Focus','Frame eyelashes',()=>ctx.focus('eyes')),
      strands&&button('Import',()=>importGroom(ctx,slot),'Upload','link','Load MetaHuman strands (.hgr)')].filter(Boolean)})
  const name=lashes?'Lashes':'Brows'
  const settingsBox=adjust.length>0&&section(ctx,'Adjust',adjust,false,null,slot)
  // "Filter controls" knows a row by its nearest section, here Adjust, so the
  // rows name their own section too.
  if(settingsBox)for(const row of settingsBox.querySelectorAll('.param,.axes,.sk-row,.read-row,.color-row'))
    row.dataset.search=[row.dataset.search,name].filter(Boolean).join(' ')
  const root=attr(div('groom-studio stack',worn?.element,hidden?.element,settingsBox,shelf.nodes),
    {role:'group','aria-label':name})
  shelf.start()
  return {root,total:shelf.total}
}

// What the sections of brows, lashes and their presets hold, {brows, lashes,
// presets}, and totals, the number of tiles of each. brows and lashes given are
// the settings of the built-in form. They end with the panel.
export function faceLibraries(ctx,{brows,lashes}){
  const abort=new AbortController(),previous=ctx.clearHairPanel
  ctx.clearHairPanel=()=>{abort.abort();previous?.()}
  const presets=presetShelf(ctx,{view:libraryView(ctx,'facePresets'),signal:abort.signal,slots:['brows','lashes']})
  presets.start()
  const made={brows:faceLibrary(ctx,'brows',brows,abort.signal,presets),
    lashes:faceLibrary(ctx,'lashes',lashes,abort.signal,presets)}
  return {brows:made.brows.root,lashes:made.lashes.root,presets:div('groom-studio stack',presets.nodes),
    totals:{brows:made.brows.total,lashes:made.lashes.total,presets:presets.total}}
}
