// The presets section: the buttons which save the worn styles, and a tile for
// every preset of the styles of a tab, one click each. It also fills the worn
// cards of those styles. The sections of the styles hand their entries over, see
// libraryShelf.
import {readPresetLook,readPresets,removePreset,savePreset,updatePreset} from '../app/storage.js'
import {attr,button,div,h,info,pressed,span} from '../app/ui.js'
import {catalogText,pageSize} from './groom/panel.js'
import {markSlot,setLabel,styleId,uncover} from './catalog.js'
import {busy,confirmDialog,lackingBox,menuOn,tileCard,tileCount,tileList,tilePicture} from './tile-list.js'

const slotNames={brows:'Brows',lashes:'Lashes'}
const saveNames={hair:'Save preset',brows:'Save brows',lashes:'Save lashes'}

// A save button and, under it, why it is dimmed, which offer() writes into
// text. label names the kind where one place holds two of them.
function saveControls(name,label){
  const save=button(name,null,'Plus','secondary fill'),why=info(''),text=span('')
  why.replaceChildren(...label?[span('',label),' · ',text]:[text])
  save.disabled=why.hidden=true
  return {save,why,text}
}

// view keeps the filters, the last list and the looks, as the panel is built
// anew. slots are those of the tab, whose styles source() receives:
// {entries,pending,missing,worn,card,bare,folder,read,ready}, bare when nothing
// is worn. typed styles are filtered by audience and length too. draw(look)
// makes the picture of a new preset, where a style can show one.
export function presetShelf(ctx,{view,signal,slots,typed,draw}){
  let disk=view.answer??{presets:[],read:false}
  // Looks by the ID of their preset. A new panel names the worn one at once.
  const looks=view.looks??=new Map()
  // Only the answer to the latest question counts. listed: it reached the disk.
  let asked=0,answered=0,version=0,listed=false
  // The latest click wins.
  let turn=0
  const sources={},matched={}
  let items=[]
  const list=tileList(ctx,view,{signal,typed,redraw:render,lasting:!!ctx.stage?.figure?.grooms})
  const hint=info('No presets yet.')
  hint.hidden=true
  const lacking=lackingBox(ctx),total=tileCount()
  const own=Object.fromEntries(slots.map(slot=>[slot,saveControls(saveNames[slot],slots.length>1&&slotNames[slot])]))
  const saves=slots.map(slot=>own[slot].save)
  const filters=div('groom-row hair-filters',list.origin,list.length)

  // The worn strands take presets also while their files are missing.
  function find(style){
    const source=sources[markSlot(style)]
    return source?.entries.find(entry=>entry.id===style)??(source?.worn?.id===style?source.worn:undefined)
  }

  // What the tile of a preset shows. reason tells why it cannot be worn, which
  // is unknown while its style is still on the way.
  function item(row){
    const slot=markSlot(row.style),source=sources[slot],entry=find(row.style)
    let name,reason,missing
    if(entry?.offer)name=reason='Not installed'
    else if(entry){
      name=entry.name??setLabel(row.style.replace(/^metahuman:/,''))
      // A style which is on the character needs no loading.
      reason=entry.presetBlock??(!entry.look&&entry.blocked?entry.reason:undefined)
    }else if(row.style.startsWith('metahuman:')&&source?.missing){
      name=setLabel(row.style.slice('metahuman:'.length))
      reason=missing=source.missing
    // Gone only once everything has answered.
    }else if(answered&&source&&!source.pending&&source.read&&source.ready){
      name='Unavailable'
      reason='The style of this preset is not available.'
    }
    return {row,slot,entry,name,reason,missing}
  }

  function tile({row,slot,entry,name,reason},own){
    // A name of the user is never translated.
    const title=attr(span('',row.name),{translate:'no'})
    const style=name&&span('',name)
    const second=slots.length>1?[span('',slotNames[slot]),style&&' · ',style].filter(Boolean):style
    const {pick,box}=tileCard(tilePicture(row.thumb?row:entry??{}),title,second,
      {'aria-label':'Apply '+row.name,title:reason??'Apply '+row.name,...reason&&{'aria-description':reason}})
    box.dataset.preset=row.id
    pick.disabled=!entry||!!reason
    pick.onclick=()=>wear(row)
    // Without a picture of its own the preset shows the one of its style, which
    // claims no color, and its color beside it.
    if(!row.thumb){
      entry?.picture?.(box,own)
      if(row.color){
        const swatch=span('swatch')
        swatch.style.background=row.color
        box.append(swatch)
      }
    }
    menuOn(ctx,box,row.name,()=>{
      // The menu outlives a redraw, so its choices keep the folder of its opening.
      const {folder}=disk
      return [
        ['Rename','FileText',()=>rename(row,folder)],
        ['Delete','Trash2',()=>discard(row,folder),'','danger']
      ]
    },{cls:'hair-more'}).dataset.manage=row.id
    return box
  }

  function render(){
    if(signal.aborted)return
    const rows=disk.presets.filter(row=>slots.includes(markSlot(row.style)))
    items=rows.map(row=>{
      const made=item(row),{entry}=made
      // A missing style shows only where all are.
      return {...made,id:row.id,catalog:entry?.catalog,audience:entry?.audience,length:entry?entry.length:'unknown',
        key:JSON.stringify([row.id,version,made.name,made.reason,row.thumb?'':entry?.key]),
        tile:own=>tile(made,own)}
    })
    // Presets which fit on one page need no filters, and hidden ones hide nothing.
    const few=rows.length<=pageSize()
    if(few)list.unfilter()
    list.show(items,!answered||slots.some(slot=>!sources[slot]||sources[slot].pending))
    // No presets is not a matter of the filters.
    if(!rows.length)list.empty.hidden=true
    filters.hidden=few
    if(list.who)list.who.hidden=few
    total.show(disk.read?rows.length:undefined)
    lacking.show(items.find(made=>made.missing)?.missing)
    readLooks()
    mark()
    // A reason under a button says more than that there are none.
    hint.hidden=!(answered&&disk.read&&!rows.length&&slots.every(slot=>own[slot].why.hidden))
  }

  // ---- the worn presets

  // Only the looks of presets of a worn style are read, to tell which one is
  // worn. The look of an ID never changes, so it is read once, also while the
  // panel is built anew. true: on its way, false: failed, to be tried again
  // after the next list.
  const reading=view.reading??=new Map()
  // The newest panel shows a look which arrives.
  view.mark=()=>{if(!signal.aborted)mark()}
  // Nobody asked for these reads, so they report nothing and never ask for the folder.
  function readLooks(){
    if(!listed||answered!==asked)return
    const {folder}=disk
    for(const slot of slots){
      const worn=sources[slot]?.worn
      if(!worn?.look)continue
      for(const {id,style} of disk.presets){
        if(style!==worn.id||looks.has(id)||reading.has(id))continue
        reading.set(id,true)
        readPresetLook(id,folder,false).then(look=>{
          reading.delete(id)
          looks.set(id,look)
          view.mark()
        },()=>reading.set(id,false))
      }
    }
  }

  // A recipe can be large, so each look is compared once per style. null: it
  // cannot be used.
  const keys=new WeakMap()
  function keyOf(look,style,saved){
    let made=keys.get(saved)
    if(made?.style!==style)keys.set(saved,made={style,key:look.valid(saved)?look.key(saved):null})
    return made.key
  }

  // The worn card of a style, which shows the name and picture of its preset.
  function card(slot,match){
    const {card,worn}=sources[slot]
    const stamp=JSON.stringify(match?[match.id,match.name,match.thumb]:[null,worn?.catalog])
    if(card.stamp!==stamp){
      card.stamp=stamp
      card.title.textContent=match?match.name:card.name
      card.title.setAttribute('translate',match?'no':'yes')
      card.catalog.replaceChildren(...[match?span('',card.name):catalogText(worn?.catalog)].filter(Boolean))
      card.picture.hidden=!!match?.thumb
      card.image.hidden=!match?.thumb
      if(match?.thumb)card.image.replaceChildren(attr(h('img'),{alt:'',src:match.thumb}))
    }
  }

  // Whether the worn style takes a preset, and if not why.
  function offer(slot){
    const {worn,bare,folder,read,ready,pending}=sources[slot],controls=own[slot]
    // A reason is told only once every source has answered, so that nothing
    // flickers, and not of a saved hairstyle while the folder which may hold it is
    // unread. A known block of the worn style is told all the same.
    const unknown=!read&&slot==='hair'&&!ctx.s.attachments.groomHair&&ctx.s.look.groom?.libraryId
    const reason=pending?undefined:bare?'Choose a style first.':worn?.look?undefined:
      worn?.presetBlock??(unknown?undefined:'Presets belong to styles in the library. This one is not in it yet.')
    // The last reason is kept here, as translation replaces the text.
    if(controls.reason!==reason){
      controls.reason=reason
      controls.text.textContent=reason??''
      controls.save.setAttribute('title',reason??'')
    }
    controls.why.hidden=!reason
    controls.save.disabled=!worn?.look||!(answered&&ready&&folder===disk.folder)
    controls.save.onclick=()=>save(slot)
  }

  // The number of brush strokes in a look. Looks which differ in it never match.
  const strokes=look=>look?.groom?.edits?.length??0

  // The worn preset is the first in the list which shows as the worn style does.
  // This runs after every change, also after each stroke, and writing out a large
  // recipe takes long, so the worn one is written only where a preset can match.
  function mark(){
    if(signal.aborted||ctx.pending)return
    for(const slot of slots){
      const source=sources[slot]
      if(!source)continue
      const {worn}=source,look=worn?.look
      let match
      if(look){
        const now=look.read(ctx.s),count=strokes(now)
        let current
        match=disk.presets.find(row=>{
          if(row.style!==worn.id||!looks.has(row.id))return false
          const saved=looks.get(row.id)
          return strokes(saved)===count&&keyOf(look,worn.id,saved)===(current??=look.key(now))
        })
      }
      matched[slot]=match?.id
      if(source.card)card(slot,match)
      offer(slot)
    }
    const on=new Set(Object.values(matched))
    for(const box of list.grid.children){
      pressed(box.querySelector('button'),on.has(box.dataset.preset))
      box.querySelector('.hair-more').disabled=!answered
    }
  }
  ctx.watch(mark)

  // ---- wearing

  // One step, also from another style, so that one Undo returns what was worn.
  async function wear(row){
    // An edit or Undo made while the look is on its way wins.
    const mine=++turn,state=ctx.s,step=ctx.undo.at(-1),{folder}=disk
    let saved
    try{saved=await readPresetLook(row.id,folder)}
    catch(e){
      if(mine!==turn||signal.aborted)return
      // Removed elsewhere in the meantime.
      if(e.status===404||e.status===410){looks.delete(row.id);mark()}
      ctx.error(e)
      return
    }
    // What a click read marks the preset too, unless it left the list meanwhile.
    const {presets,folder:now}=view.answer
    if(now===folder&&presets.some(kept=>kept.id===row.id)){
      looks.set(row.id,saved)
      view.mark()
    }
    if(mine!==turn||signal.aborted||ctx.s!==state||ctx.undo.at(-1)!==step||ctx.loading||ctx.pending)return
    const {entry,reason}=item(row)
    if(!entry||reason)return
    const {look}=entry
    // Only a style which is not on the character has to be loaded.
    if(!look)return entry.wear(saved)
    if(!look.valid(saved))return ctx.error(Error('This preset cannot be used.'))
    if(look.key(saved)!==look.key(look.read(ctx.s)))ctx.edit(s=>look.apply(s,saved),'commit',{panel:true})
  }

  // ---- changes

  const section=()=>list.grid.closest('details')
  // To the menu of the tile of a preset, else to the title of the section.
  function toMenu(id){
    const menu=[...list.grid.querySelectorAll('button')].find(node=>node.dataset.manage===id)
    const target=menu&&!menu.disabled?menu:section().querySelector('summary')
    target.focus()
  }
  // A new preset is shown: filters which would hide it are cleared and its tile
  // comes into view. The section is open, as the button stands in it.
  function reveal(id){
    const made=items.find(found=>found.id===id)
    if(!made)return
    uncover(view,made)
    render()
    ;[...list.grid.children].find(node=>node.dataset.preset===id)?.scrollIntoView({block:'nearest'})
  }

  // A change of the list is shown at once. A list which is still on its way may
  // not know of it.
  function changed(presets){
    disk=view.answer={...disk,presets}
    version++
    render()
    if(answered!==asked)read()
  }

  function naming(title,action,value,write,closed){
    const {main,dialog,close}=ctx.modal(title,{cls:'hair-dialog'})
    dialog.addEventListener('close',closed)
    const name=attr(h('input','catalog-name'),{'aria-label':'Preset name',maxlength:64,placeholder:'Preset name'})
    name.value=value
    const apply=button(action,async()=>{
      const text=name.value.trim()
      if(!text)return name.focus()
      const free=busy(dialog,[name,apply,cancel])
      try{
        await write(text)
        close()
      }catch(e){
        ctx.error(e)
        free()
      }
    },'Check','primary')
    name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();apply.click()}}
    const cancel=button('Cancel',close,'','secondary')
    main.append(name,div('modal-bottom',cancel,apply))
    name.focus()
  }

  function save(slot){
    // The dialog outlives a redraw, so it keeps what it was opened with.
    const {folder}=disk,{worn}=sources[slot],state=ctx.s
    // None while the worn strands are still to be put into the library. It is
    // kept once they are, so that another try saves no second style.
    let added,style=worn.id
    naming('Save preset','Save preset','',async name=>{
      if(ctx.s!==state)throw Error('Project changed')
      // Taken now, before anything can change the character. A picture which
      // cannot be drawn leaves the one of the style.
      const look=structuredClone(worn.look.read(ctx.s)),color=worn.look.color(look)
      const picture=(async()=>draw?.(look))().catch(()=>undefined)
      style??=await worn.add(folder)
      const row=await savePreset({name,style,look,thumb:await picture,color},folder)
      added=row.id
      looks.set(row.id,look)
      changed([row,...disk.presets])
    },()=>{
      own[slot].save.focus()
      if(added)reveal(added)
    })
  }

  function rename(preset,folder){
    naming('Rename preset','Rename',preset.name,async name=>{
      await updatePreset(preset.id,{name},folder)
      changed(disk.presets.map(row=>row.id===preset.id?{...row,name}:row))
    },()=>toMenu(preset.id))
  }

  function discard(preset,folder){
    confirmDialog(ctx,'Delete preset?',{name:preset.name,content:[info('Characters keep their current look.')],
      action:'Delete',cls:'primary danger'},async()=>{
      try{
        await removePreset(preset.id,folder)
        looks.delete(preset.id)
        changed(disk.presets.filter(row=>row.id!==preset.id))
      }catch(e){ctx.error(e)}
    },()=>toMenu(preset.id))
  }

  // ---- the list

  function read(){
    const current=++asked
    readPresets().then(found=>{
      if(signal.aborted||current!==asked)return
      answered=current
      listed=found.read
      if(listed)for(const [id,coming] of reading)if(!coming)reading.delete(id)
      // A failed read of the same folder keeps what it gave before.
      if(found.read||!disk.read||found.folder!==disk.folder){
        disk=view.answer=found
        version++
        for(const id of [...looks.keys()])if(!found.presets.some(row=>row.id===id))looks.delete(id)
      }
      render()
    }).catch(e=>{if(!signal.aborted)ctx.error(e)})
  }
  function start(){
    read()
    window.addEventListener('humanoit-projects-changed',read,{signal})
    render()
  }

  return {
    nodes:[saves.length>1?div('groom-row',...saves):saves[0],...slots.map(slot=>own[slot].why),hint,list.who,filters,
      list.grid,list.empty,list.pager,lacking.element].filter(Boolean),
    total:total.element,
    start,
    source(slot,found){
      sources[slot]=found
      render()
    },
    // A click on a style tile wins over a preset which is still on its way.
    cancel(){turn++},
    // How many presets go with these hairstyles, nothing while that is unknown.
    count:rows=>answered&&disk.read?disk.presets.filter(preset=>rows.some(row=>styleId(row)===preset.style)).length:undefined,
    // Hairstyles which were removed take their presets. The folder tells which
    // of those could not be removed.
    removed(ids){
      disk=view.answer={...disk,presets:disk.presets.filter(preset=>!ids.includes(preset.style))}
      version++
      render()
      read()
    }
  }
}
