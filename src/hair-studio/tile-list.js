// What the sections of styles and of presets share: the tile, its menu, the
// filtered and paged grid, and the dialogs which hold while their writes run.
import {attr,button,choose,div,h,icon,info,pressed,select,span,tool} from '../app/ui.js'
import {pagedTiles} from './groom/panel.js'
import {audiences,catalogKey,catalogNames,filterHair,lengths,ownName,unfiltered} from './catalog.js'

// While the writes of a dialog run, it stays, as in the preset dialogs. The
// result frees it again.
export function busy(dialog,controls){
  const held=[...controls,dialog.querySelector('.modal-top button')]
  const set=on=>{
    dialog.setAttribute('aria-busy',String(on))
    dialog.oncancel=on?e=>e.preventDefault():null
    for(const control of held)control.disabled=on
  }
  set(true)
  return ()=>set(false)
}

// Asks before what Undo does not cover. name is the one of the user, content
// what follows it, and run() handles its own errors.
export function confirmDialog(ctx,title,{name,content,action,cls='primary'},run,closed){
  const {main,dialog,close}=ctx.modal(title,{cls:'hair-dialog'})
  dialog.addEventListener('close',closed)
  const confirm=button(action,async()=>{
    busy(dialog,[confirm,cancel])
    await run()
    close()
  },'',cls)
  const cancel=button('Cancel',close,'','secondary')
  main.append(attr(h('p','',name),{translate:'no'}),...content,div('modal-bottom',cancel,confirm))
}

export const placeholder=(name='Scissors')=>div('hair-preview',icon(name,22))

// The picture of a tile. A built-in one which fails to load gives way to the icon.
export function tilePicture({thumb,icon:name,builtIn}){
  if(!thumb)return placeholder(name)
  const image=attr(h('img'),{alt:'',src:thumb})
  if(builtIn)image.onerror=()=>image.replaceWith(placeholder(name))
  return image
}

export function tileCard(image,name,second,attrs,worn){
  const pick=pressed(attr(h('button','hair-card',image,name,span('hint',second)),attrs),worn)
  pick.type='button'
  return {pick,box:div('hair-tile',pick)}
}

// choices() lists the menu of a tile. held() keeps a right click from opening it.
export function menuOn(ctx,box,name,choices,{cls='',held}={}){
  const menu=tool('Ellipsis','Manage '+name,()=>ctx.showMenu(menu,choices()),'hair-options '+cls)
  menu.setAttribute('aria-haspopup','menu')
  box.append(menu)
  box.oncontextmenu=e=>{e.preventDefault();if(!held?.())menu.click()}
  return menu
}

// Why the MetaHuman styles cannot be offered, and the way to set them up.
export function lackingBox(ctx){
  const reason=info(''),element=div('stack hair-missing',reason,
    button('Open Packages',()=>ctx.preferences('packages'),'Folder','secondary fill'))
  element.hidden=true
  return {element,show(text){
    reason.textContent=text??''
    element.hidden=!text
  }}
}

// The number of tiles beside the title of a section, empty until it is known.
export function tileCount(){
  const element=span('hint')
  return {element,show(number){
    const text=number===undefined?'':String(number)
    if(element.textContent!==text)element.textContent=text
  }}
}

const labelled=(name,control)=>h('label','hair-filter',span('hint',name),control)

// The filters, grid and pager of a section, which view remembers. Only typed
// styles have an audience and a length. redraw() calls show again. A catalog
// which has gone is forgotten only where lasting. first is the tile which leads
// an unfiltered first page. show(entries,pending) draws the entries which pass
// the filters and returns them, with the chosen catalog.
export function tileList(ctx,view,{signal,typed,redraw,lasting,first}){
  if(typed){
    view.audience??='all'
    view.length??='all'
  }
  const set=(key,value)=>{
    view[key]=value
    view.page=0
    redraw()
  }
  const pages=pagedTiles(signal,page=>{view.page=page;redraw()})
  const who=typed&&choose('Audience',[['all','All'],...audiences],view.audience,value=>set('audience',value))
  const from=select('Catalog',[['','All']],'',value=>set('catalog',value))
  const origin=labelled('Catalog',from),field=from.querySelector('select')
  const size=typed&&select('Length',[['all','All'],...lengths],view.length,value=>set('length',value))
  const unfilter=()=>Object.assign(view,typed&&{audience:'all',length:'all'},{catalog:'',page:0})
  const clear=button('Clear filters',()=>{
    unfilter()
    redraw()
  },'X','secondary')
  const empty=div('stack hair-empty',info('No styles match these filters.'),clear)
  let listed=''
  // Only catalogs with a style are offered, and no choice between fewer than
  // two. While styles are still arriving the chosen catalog is kept.
  function chooseCatalog(entries,pending){
    const names=catalogNames(entries.map(entry=>entry.catalog))
    view.catalogs=names
    const offered=pending?catalogNames([...names,view.catalog]):names
    const wanted=catalogKey(view.catalog)
    const kept=offered.find(name=>catalogKey(name)===wanted)
    const chosen=kept&&(offered.length>1||pending)?kept:''
    // A catalog which has gone is forgotten. Strands of another character are not.
    if(!pending&&lasting&&chosen!==view.catalog){
      view.catalog=chosen
      view.page=0
    }
    const stamp=JSON.stringify(offered)
    if(stamp!==listed){
      listed=stamp
      field.replaceChildren(new Option('All',''),
        ...offered.map(name=>ownName(name)?attr(new Option(name,name),{translate:'no'}):new Option(name,name)))
    }
    field.value=chosen
    origin.hidden=offered.length<2
    return chosen
  }
  function show(entries,pending){
    const catalog=chooseCatalog(entries,pending)
    const chosen={...typed&&{audience:view.audience,length:view.length},catalog}
    const shown=filterHair(entries,chosen)
    pages.show(shown,view.page,unfiltered(chosen)&&first)
    if(who)for(const choice of who.children)pressed(choice,choice.dataset.id===view.audience)
    if(size)size.querySelector('select').value=view.length
    empty.hidden=shown.length>0||pending
    return {shown,catalog}
  }
  return {who,origin,length:size&&labelled('Length',size),grid:pages.grid,empty,pager:pages.pager,set,unfilter,show}
}
