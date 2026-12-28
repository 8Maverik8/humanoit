// One library for hairstyles, brows and lashes: the catalog filter, the paged
// grid of tiles with their menus, the selection, and the dialogs which change or
// delete a catalog. A section brings its own styles and what wearing one does.
import {removeHairstyle,updateHairstyle,updateMarks} from '../app/storage.js'
import {attr,button,div,h,icon,info,pressed,row as line,span,titleRow,tool} from '../app/ui.js'
import {animeNote,catalogText,catalogWords,groomEntries,keepStrands,libraryStrands,noneTile,strandsShown} from './groom/panel.js'
import {groomSlots} from './groom/project.js'
import {catalogKey,catalogNames,libraryView,markSlot,ownName,styleId,uncover} from './catalog.js'
import {catalogFields} from './catalog-fields.js'
import {restoreLook,strandLook} from './looks.js'
import {busy,confirmDialog,lackingBox,menuOn,placeholder,tileCard,tileCount,tileList,tilePicture} from './tile-list.js'

// The worn style on top of a section, without remove where nothing takes it
// off. The library fills the picture once its list holds the style. The presets
// fill title, catalog and image.
export function wornCard(name,remove){
  const picture=div('hair-worn-picture',placeholder()),image=div('hair-worn-picture'),catalog=span('hint')
  const title=h('h3','',name)
  const element=div('hair-worn',picture,image,div('hair-worn-text',title,catalog),
    remove&&button('Remove',remove,'X','secondary small'))
  image.hidden=true
  return {element,name,picture,image,title,catalog}
}

// Recent styles, folder files and packages still to be set up take no marks.
const selectable=entry=>!!entry?.id&&!entry.offer

// The library of one slot. read() gives the saved styles and marks of the
// folder, list({rows,answered}) the entries of the section without the MetaHuman
// ones and the saved strands, which join them when strands is true. An entry is {id, key, name,
// label, catalog, audience, length, worn, blocked, reason, presetBlock, thumb,
// icon, picture, draw, wear, row, look}. wear(look) puts the style on, with the
// look of a preset when one is given. look reads and writes the style while it
// is on the character. none is the tile which takes the slot off, worn the card
// above. worn.change(entry,pending) is told what is worn, and whether a source
// may still bring it. presets is told the entries, see presetShelf. actions
// stand before Select, visible(row) tells which saved rows are offered. start()
// begins to read, after which the list follows the folder. Without tiles the
// entries only reach the presets and the worn card, and nothing is drawn.
export function libraryShelf(ctx,slot,{signal,strands,read,list,none,worn,presets,actions=[],visible=()=>true,tiles=true}){
  const view=libraryView(ctx,slot),hair=slot==='hair'
  // Only hairstyles are offered to women or men, so only they have a type.
  const naming=hair?'Catalog and type':'Catalog'
  // The answer which saved and marks come from: also its folder, which changes
  // of them name, and whether the disk was read. A new panel starts from the one
  // before, to draw at once, and changes nothing until the folder answers.
  let disk=view.answer??{read:false}
  let saved=disk.rows??[],marks=disk.marks??{},strandEntries=[],missing=''
  // The worn strands of before count while the same file is attached and shown.
  const strandFile=()=>{
    const item=ctx.s.attachments[groomSlots[slot]]
    return item&&(hair||strandsShown(ctx,slot))?item.id+' '+item.name:undefined
  }
  let wornStrands=strands&&view.strands?.file===strandFile()?view.strands?.worn:undefined
  // Saved styles and marks belong to the folder, which can change while the
  // panel is open. Only the answer to the latest question counts.
  let asked=0,answered=0
  // Sources which have not answered yet, and whether more may still come.
  let waiting=0,listing=false
  // The shared styles have answered, so worn strands which none of them holds
  // are known not to be one.
  let styled=false
  // Why they could not be read, which leaves that unknown.
  let failure
  // While selecting, a click marks a tile instead of wearing it.
  let selecting=false
  const selected=new Set()
  // The catalog which the list shows.
  let chosen=''
  const addMenu=(box,name,choices,cls)=>menuOn(ctx,box,name,choices,{cls,held:()=>selecting})
  // A tile of the library.
  function card(entry,own){
    const {pick,box}=tileCard(tilePicture(entry),span('',entry.label??entry.name),catalogText(entry.catalog),
      {'aria-label':'Apply '+entry.name,title:entry.reason??'Apply '+entry.name,
        ...entry.catalog&&{'aria-description':catalogWords(entry.catalog)}},entry.worn)
    pick.onclick=()=>{
      if(selecting)return toggle(entry.id)
      presets.cancel()
      if(!entry.worn)return entry.wear()
      // The worn style gets its own look back. Where it has none to give, it
      // stays as it is: a fresh copy of it would be a new load.
      if(entry.look)restoreLook(ctx,entry.look)
    }
    entry.extra?.(box)
    entry.picture?.(box,own)
    return box
  }
  const worded=(label,count)=>line(label,span('',String(count)))
  function discard(row,folder){
    const count=presets.count([row])
    confirmDialog(ctx,hair?'Delete hairstyle?':'Delete style?',{name:row.name,action:'Delete',cls:'primary danger',
      content:[info('Projects keep their copies.'),
        // No number while the presets are not known.
        ...count===0?[]:[info('Its presets are deleted too.')],...count?[worded('Presets',count)]:[]]},async()=>{
      try{
        await removeHairstyle(row.id,folder)
        saved=saved.filter(kept=>kept.id!==row.id)
        presets.removed([styleId(row)])
        render()
        recheck()
      }catch(e){ctx.error(e)}
    },()=>refocus(styleId(row)))
  }
  function manage(box,entry){
    const menu=addMenu(box,entry.name,()=>{
      // The menu outlives a redraw, so its choices keep the folder of its opening.
      const {folder}=disk
      return [
        [naming,'Folder',()=>markDialog([entry],entry.id,undefined,folder)],
        ...entry.row?[['Delete','Trash2',()=>discard(entry.row,folder),'','danger']]:[]
      ]
    },'hair-more')
    menu.dataset.manage=entry.id
  }
  // Marks of the user override the catalog and type of built-in and Epic styles.
  // Both are part of a tile's key, so that a change draws the tile anew, as is
  // a look which arrives for the worn style.
  function entries(){
    const found=[...strands?libraryStrands(ctx,slot,saved,answered).map(entry=>({...entry,draw:card})):[],
      ...list({rows:saved.filter(row=>!row.strands),answered}),
      ...strandEntries.map(strand=>({...strand,draw:(entry,own)=>strand.tile(own,{catalog:entry.catalog,
        take:()=>{
          if(!selecting){presets.cancel();return false}
          toggle(entry.id)
          return true
        }})}))]
    return found.map(entry=>{
      const mark=entry.row?undefined:marks[entry.id]
      // In the spelling of the list, so that a tile, the worn card and the filter
      // know the editor's own catalog.
      const catalog=catalogNames([(mark?.catalog??entry.catalog)||''])[0]
      const audience=(mark?.type??entry.audience)||undefined
      const listed={...entry,catalog,audience,key:entry.key+':'+JSON.stringify([catalog,audience,!!entry.look])}
      listed.tile=own=>{
        const box=listed.draw(listed,own)
        box.dataset.key=listed.key
        if(selectable(listed))manage(box,listed)
        return box
      }
      return listed
    })
  }

  // ---- changes of catalog and type

  // A failure does not stop the other writes, and the list is read once at the
  // end. writes holds [number of styles, write]. True when all succeeded.
  async function writeAll(writes){
    let failed=0,reason
    for(const [count,write] of writes)try{await write()}catch(e){failed+=count;reason??=e.message}
    await readSaved()
    if(failed)ctx.error(Error('Could not update '+failed+' style'+(failed>1?'s':'')+'. '+reason))
    return !failed
  }
  // One request marks all built-in and Epic styles.
  const markWrites=(changes,folder)=>{
    const count=Object.keys(changes).length
    return count?[[count,()=>updateMarks(changes,folder)]]:[]
  }
  // To the menu of the tile id, which may have been drawn anew, or to what
  // opened the dialog, while that can take the focus.
  function refocus(id,opener){
    const menu=!selecting&&[...filtered.grid.querySelectorAll('button')].find(node=>id&&node.dataset.manage===id)
    const target=menu||(opener?.isConnected&&!opener.disabled&&!opener.hidden?opener:selector)
    target.focus()
  }
  function markDialog(items,id,opener,folder=disk.folder){
    const {main,dialog,close}=ctx.modal(naming,{cls:'hair-dialog'})
    dialog.addEventListener('close',()=>refocus(id,opener))
    const fields=catalogFields({catalogs:view.catalogs,type:hair,
      values:items.map(entry=>({catalog:entry.catalog,type:entry.audience})),submit:()=>apply.click()})
    const apply=button('Save',async()=>{
      const change=fields.read()
      if(!change)return
      busy(dialog,[apply,cancel])
      if(Object.keys(change).length){
        // A record drops an empty field, a mark keeps it as explicitly none.
        const patch=Object.fromEntries(Object.entries(change).map(([key,value])=>[key,value||null]))
        await writeAll([
          ...markWrites(Object.fromEntries(items.filter(entry=>!entry.row).map(entry=>[entry.id,change])),folder),
          // The disk knows a style by the ID of its record, not by its key.
          ...items.filter(entry=>entry.row).map(entry=>[1,()=>updateHairstyle(entry.row.id,patch,folder)])
        ])
      }
      close()
    },'Check','primary')
    const cancel=button('Cancel',close,'','secondary')
    main.append(fields.element,div('modal-bottom',cancel,apply))
  }
  function deleteCatalog(){
    const name=chosen,key=catalogKey(name)
    const inside=value=>!!value&&catalogKey(value)===key
    // Also the styles which are hidden here lose the catalog, but only those in
    // view can be deleted with it.
    // Brows and lashes keep their strands, so that only the catalog goes.
    const own=saved.filter(row=>inside(row.catalog))
    const shown=hair?own.filter(row=>row.strands?strands:visible(row)):[]
    const {folder}=disk
    const {main,dialog,close}=ctx.modal('Delete catalog?',{cls:'hair-dialog'})
    dialog.addEventListener('close',()=>refocus(undefined,remover))
    async function drop(removed){
      busy(dialog,[cancel,...choices])
      // Built-in and Epic styles, and marks of styles which are not listed here.
      // The marks of the other sections keep their catalog.
      const marked=[...entries().filter(entry=>!entry.row&&entry.id&&inside(entry.catalog)).map(entry=>entry.id),
        ...Object.keys(marks).filter(id=>markSlot(id)===slot&&inside(marks[id].catalog))]
      const done=await writeAll([
        ...removed.map(row=>[1,()=>removeHairstyle(row.id,folder)]),
        ...own.filter(row=>!removed.includes(row)).map(row=>[1,()=>updateHairstyle(row.id,{catalog:null},folder)]),
        ...markWrites(Object.fromEntries(marked.map(id=>[id,{catalog:''}])),folder)
      ])
      if(removed.length)presets.removed(removed.map(styleId))
      if(done)filtered.set('catalog','')
      close()
    }
    const choices=[button('Delete catalog',()=>drop([]),'','primary')]
    const cancel=button('Cancel',close,'','secondary')
    main.append(ownName(name)?attr(h('p','',name),{translate:'no'}):h('p','',name))
    if(shown.length){
      choices.push(button('Delete catalog and its hairstyles',()=>drop(shown),'Trash2','primary danger'))
      const count=presets.count(shown)
      main.append(info('“Delete catalog” keeps the hairstyles in the library.'),
        worded('Your hairstyles',shown.length),
        ...count===0?[]:[count?worded('Presets',count):info('Presets of deleted hairstyles are deleted too.')],
        info('If you delete them too, projects keep their copies.'))
    }else main.append(info('The styles stay in the library.'))
    main.append(div('modal-bottom',cancel,...choices))
  }

  // ---- filters, grid and pager

  function setSelecting(on){
    selecting=on
    selected.clear()
    render()
  }
  function toggle(id){
    if(!selected.delete(id))selected.add(id)
    render()
  }
  const selector=button('Select',()=>setSelecting(!selecting),'','link hair-select')
  const number=span('')
  const total=attr(span('hint',number,' ',span('','selected')),{role:'status'})
  const marking=button(naming,
    ()=>markDialog(entries().filter(entry=>selected.has(entry.id)),undefined,marking),'Folder','secondary small')
  // A built-in style is not marked while the marks of the folder are unknown.
  const changeable=entry=>!!entry?.row||disk.read
  const markable=entry=>selectable(entry)&&changeable(entry)
  const selection=div('hair-selection',total,marking,button('Done',()=>{setSelecting(false);selector.focus()},'Check','secondary small'))
  // Taking the slot off wins over a preset on its way, also when nothing is worn.
  const bare=none&&noneTile(none.label,none.worn,()=>{
    presets.cancel()
    return none.remove()
  })
  if(none?.blocked)bare.querySelector('button').title=none.reason
  // Without tiles the filters work on a copy, so that the library keeps its page.
  const filtered=tileList(ctx,tiles?view:{...view},{signal,typed:hair,redraw:render,lasting:strands,first:bare})
  const remover=tool('Trash2','Delete catalog',deleteCatalog)
  const lacking=lackingBox(ctx),size=tileCount()
  // Worn strands of a hairstyle draw their own picture.
  let painted=worn?.painted
  // The picture of the worn style is the one of its tile.
  function paintWorn(entry){
    if(!worn||painted||!entry)return
    painted=true
    if(entry.thumb){
      const image=attr(h('img'),{alt:'',src:entry.thumb})
      image.onerror=()=>image.replaceWith(placeholder(entry.icon))
      worn.picture.replaceChildren(image)
    }else if(entry.picture)entry.picture(worn.picture,signal)
    else worn.picture.replaceChildren(placeholder(entry.icon))
  }
  // Selection is not part of a tile's key, so the mounted tiles are told here.
  function mark(shown){
    const byKey=new Map(shown.map(entry=>[entry.key,entry]))
    for(const box of filtered.grid.children){
      const entry=byKey.get(box.dataset.key),pick=box.querySelector('button')
      pick.disabled=selecting?!markable(entry):!!(entry?entry.blocked:none?.blocked)
      pressed(pick,selecting?selected.has(entry?.id):entry?entry.worn:!!none?.worn)
      const menu=box.querySelector('.hair-more')
      if(menu)menu.disabled=!answered||!changeable(entry)
    }
  }
  function showTiles(list,pending){
    filtered.grid.className='hair-library'+(selecting?' selecting':'')
    const found=filtered.show(list,pending)
    chosen=found.catalog
    remover.hidden=!chosen||catalogKey(chosen)==='humanoit'
    // Epic styles which are not loaded would keep their catalog.
    remover.disabled=pending||!answered||!disk.read||catalogKey(chosen)==='metahuman'&&!strandEntries.length
    // What the filters hide is no longer selected, so the count matches the view.
    const kept=new Set(found.shown.filter(markable).map(entry=>entry.id))
    for(const id of selected)if(!kept.has(id))selected.delete(id)
    mark(found.shown)
    pressed(selector,selecting)
    selector.disabled=!answered
    selection.hidden=!selecting
    if(number.textContent!==String(selected.size))number.textContent=String(selected.size)
    marking.disabled=!selected.size
    // Without MetaHuman styles the reason is all that tells of them.
    lacking.show(missing)
    size.show(answered&&!pending?list.length:undefined)
  }
  function render(){
    if(signal.aborted)return
    if(answered)view.answer={...disk,rows:saved}
    const list=entries(),pending=waiting>0||listing
    if(tiles)showTiles(list,pending)
    const current=list.find(entry=>entry.worn)
    paintWorn(current)
    // Worn strands which the library does not have yet: their first preset puts
    // them into it. Hidden ones are not worn.
    const fresh=styled&&answered&&strandFile()?{look:strandLook(slot),add:keep}:undefined
    const unread=failure&&strandFile()?{presetBlock:failure}:undefined
    // Worn strands are not listed while their files are missing.
    presets.source(slot,{entries:list,pending,missing,worn:current??wornStrands??fresh??unread,card:worn,
      bare:!!none?.worn,folder:disk.folder,read:disk.read,ready:!!answered})
    worn?.change?.(current,pending)
  }
  const ask=(promise,take)=>{
    waiting++
    return promise.then(answer=>{
      waiting--
      if(signal.aborted)return
      take(answer)
      render()
    }).catch(e=>{
      waiting--
      if(signal.aborted)return
      ctx.error(e)
      render()
    })
  }
  function readSaved(){
    const current=++asked
    return ask(read(),found=>{
      if(current!==asked)return
      answered=current
      // A failed read of the same folder keeps what it gave before.
      if(!found.read&&disk.read&&found.folder===disk.folder)return
      disk=found
      saved=found.rows
      marks=found.marks
    })
  }
  // A list which is still on its way may not know of a change made here.
  function recheck(){
    if(answered!==asked)readSaved()
  }
  // While a source of the section may still bring entries.
  function hold(more){
    listing=more
    if(!more&&!signal.aborted)render()
  }
  // A row which was just saved is listed at once, first.
  function add(row){
    saved=[row,...saved.filter(kept=>kept.id!==row.id)]
    render()
    recheck()
  }
  // Puts the worn strands into the library and gives the key of their style.
  async function keep(folder){
    const row=await keepStrands(ctx,slot,folder)
    add(row)
    const made=tiles&&entries().find(entry=>entry.id===styleId(row))
    if(made){
      uncover(view,made)
      render()
    }
    return styleId(row)
  }
  function start(){
    readSaved()
    window.addEventListener('humanoit-projects-changed',readSaved,{signal})
    if(strands)ask(groomEntries(ctx,slot,signal).catch(e=>{
      failure=e.message
      throw e
    }),answer=>{
      missing=answer.reason??''
      strandEntries=answer.entries
      wornStrands=answer.worn
      styled=true
      view.strands={file:strandFile(),worn:answer.worn}
    })
    render()
  }

  const nodes=[titleRow('Library',...actions,selector),strands&&animeNote(ctx),filtered.who,
    div('groom-row hair-filters',filtered.origin,remover,filtered.length),
    filtered.grid,selection,filtered.empty,filtered.pager,lacking.element].filter(Boolean)
  return {nodes,total:size.element,start,render,ask,hold,add,card,menuOn:addMenu}
}
