import {attr,button,div,h,icon,info,pressed,readFile,row,select,slider,span,tool} from '../../app/ui.js'
import {pref,setPref} from '../../app/preferences.js'
import {saveAsset,saveStrands} from '../../app/storage.js'
import {translate} from '../../app/i18n/engine.js'
import {bounded,checkedPageSize,groomTitle,ownName,pageOf,pageSizes,styleId,wornRow} from '../catalog.js'
import {restoreLook,strandLook} from '../looks.js'
import {decodeGroom} from './format.js'
import {groomSkin,groomSlots,hairShape,removeGroom} from './project.js'
import {groomDefaults} from './render.js'

// The limit for a file chosen by hand, lower than the largest the format can
// describe. A hairstyle imported with a MetaHuman does not pass through it.
const maxBytes=40*1024*1024
const colorLabels={hair:'Hair color',brows:'Brow color',lashes:'Lash color'}
// The catalogue and the readers of the files are loaded when tiles are shown.
const wardrobe=()=>import('../../app/metahuman-wardrobe.js')
const drawn=()=>import('./thumbnail.js')

// A new file or a removal replaces the project like applying a hairstyle, so
// undo, redo and restoreAssets keep the buffers in step with the attachments.
// Brows and lashes are judged from the close-up of the eyes.
async function replace(ctx,slot,next,options){
  await ctx.replace(next,{fit:false,id:ctx.saveId,...options})
  ctx.focus(slot==='hair'?'head':'eyes')
}

// Without file, one is asked for.
export async function importGroom(ctx,slot,file){
  const state=ctx.s
  file??=await readFile('.hgr')
  if(!file||state!==ctx.s)return
  await ctx.task('Importing strands…',async()=>{
    if(file.size>maxBytes)throw Error('Choose an .hgr file up to 40 MB.')
    const bytes=new Uint8Array(await file.arrayBuffer())
    // Refuse a bad file before anything reaches the project.
    decodeGroom(bytes)
    const item=await saveAsset(bytes,file.name)
    if(state!==ctx.s)return
    const next=ctx.snapshot()
    // Another file brings its own shading, length and number of strands.
    // Thickness and color stay.
    const settings=next.look.grooms?.[slot]
    if(settings&&next.attachments[groomSlots[slot]]?.id!==item.id){
      for(const key of ['roughness','specular','shadow','length','density'])delete settings[key]
      if(!Object.keys(settings).length)delete next.look.grooms[slot]
      if(!Object.keys(next.look.grooms).length)delete next.look.grooms
    }
    // Only our MetaHuman conversion writes this format, and a file chosen by
    // hand says nothing about where it came from.
    next.attachments[groomSlots[slot]]={...item,epic:true}
    await replace(ctx,slot,next)
  })
}

// change also edits the project in the same step. The view then stays, as the
// change was made from a close-up of its own.
export function removeImported(ctx,slot,change,options){
  return ctx.task('Removing strands…',async()=>{
    const next=ctx.snapshot()
    removeGroom(next,slot)
    if(!change)return replace(ctx,slot,next)
    change(next)
    await ctx.replace(next,{fit:false,id:ctx.saveId,...options})
  })
}

// The illustrated face has its own head, see the figure.
export const animeNote=ctx=>ctx.stage?.figure?.animeFaceActive&&
  info('The Anime face rig has its own head, so imported strands are hidden while it is on.')

// Length and density of hair. A change rebuilds the strands, so a drag is held
// here and written once, on release.
function shapeControls(ctx,read,write){
  const limited=attr(info('This hairstyle is close to the editor limit, so not all hairs could be added.'),{role:'status'})
  const sliders=[['length','Length'],['density','Density']].map(([key,label])=>{
    // held belongs to the project it was dragged in.
    let held
    const value=()=>held&&held.state===ctx.s?held.value:read(ctx.s,key)
    const set=(next,phase)=>{
      if(phase==='drag'){held={state:ctx.s,value:next};return}
      // A release after the project changed, as by Undo, writes nothing.
      const own=held?.state===ctx.s
      held=undefined
      if((phase!=='end'||own)&&next!==read(ctx.s,key))write(key,next,'commit')
    }
    const [min,max]=hairShape[key]
    const control=slider(ctx,{label,min,max,unit:'%'},value,set,{saved:state=>read(state,key)})
    // A held arrow key would rebuild the strands over and over.
    control.addEventListener('keydown',event=>{
      if(!event.repeat||event.target.type!=='range'||!/^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(event.key))return
      event.preventDefault()
      event.stopPropagation()
    },true)
    return control
  })
  ctx.watch(()=>{limited.hidden=!ctx.stage.figure.grooms.view('hair')?.groom.limited})
  return [...sliders,limited]
}

// The worn strands of a slot: their count, for hair their length and density,
// then thickness and color with the resets.
export function groomControls(ctx,slot){
  const list=[]
  const strands=()=>ctx.stage.figure.grooms.view(slot)?.groom.strands
  // The number stays separate, so the label translates.
  if(strands()){
    const count=span('')
    ctx.watch(()=>{
      const number=strands()
      if(number)count.textContent=number.toLocaleString()
    })
    list.push(row('Strands',count))
  }
  const read=(state,key)=>state.look.grooms?.[slot]?.[key]??groomDefaults[key]
  // Only look settings change here. The figure rebuilds the hair from them.
  const write=(key,value,phase)=>ctx.edit(s=>{
    const grooms=s.look.grooms??={}
    ;(grooms[slot]??={})[key]=value
  },phase)
  if(slot==='hair')list.push(...shapeControls(ctx,read,write))
  const color=attr(h('input'),{type:'color','aria-label':colorLabels[slot]})
  color.oninput=()=>write('color',color.value,'drag')
  color.onchange=()=>write('color',color.value,'end')
  const reset=button('Reset color',()=>write('color',null,'commit'),'RotateCcw','link')
  ctx.watch(()=>{
    const value=read(ctx.s,'color')
    color.value=value??ctx.s.look.hairColor
    reset.disabled=!value
  })
  list.push(slider(ctx,{label:'Thickness',min:10,max:300,unit:'%'},()=>read(ctx.s,'width'),
    (value,phase)=>write('width',value,phase),{saved:state=>read(state,'width')}),
    row('Color',color),reset)
  return list
}

// The skin which the strands of this project are fitted to: the saved one, or
// else the head as it is.
async function fittedSkin(ctx){
  const saved=ctx.s.attachments[groomSkin]
  const {captureSkin,decodeSkin}=await import('./skin.js')
  if(!saved)return captureSkin(ctx)
  const {getAsset}=await import('../../app/storage.js')
  return decodeSkin(await getAsset(saved.id))
}

// A picture of the worn hair strands with the look, from the groom which is
// already decoded. Nothing where none is loaded.
export async function strandPicture(ctx,look){
  const groom=ctx.stage.figure.grooms.shaped('hair',look)
  if(!groom)return
  const [{drawGroomPicture},head]=await Promise.all([drawn(),fittedSkin(ctx)])
  return drawGroomPicture(ctx.stage.renderer,groom,head,{look})
}

// Puts the picture of the worn strands of a slot into box, drawn from them.
export function drawWornPicture(ctx,slot,box,signal){
  const load=async(item,options)=>(await drawn()).attachedPicture(item,{...options,
    renderer:ctx.stage.renderer,loading:()=>ctx.loading,skin:()=>fittedSkin(ctx)})
  pictureLoader(signal,load)(box,ctx.s.attachments[groomSlots[slot]])
}

// The tile which takes a slot off.
export function noneTile(label,worn,remove){
  const pick=pressed(attr(h('button','hair-none',div('hair-preview',icon('X',22)),span('',label)),
    {'aria-label':label,title:label}),worn)
  pick.type='button'
  pick.onclick=remove
  return div('hair-tile',pick)
}

// saved is the look of a preset, put on in the same step. The panel then keeps
// its place, as further presets are tried from it.
async function wearStyle(ctx,slot,style,saved){
  await ctx.task('Loading strands…',async()=>{
    const look=strandLook(slot)
    if(saved&&!look.valid(saved))throw Error('This preset cannot be used.')
    const worn=await bounded(async signal=>{
      const {wearGroom,wearStrands}=await wardrobe()
      // A style of the library carries its strands, a shared one names them.
      return (style.strands?wearStrands:wearGroom)(ctx,slot,style,{signal})
    })
    if(!worn)return
    if(saved)look.apply(worn.state,saved)
    await replace(ctx,slot,worn.state,saved&&{keep:true})
  })
}

// The catalog under a tile or the worn style: mostly a name of the user, which is
// not translated.
export const catalogText=name=>!name?null:ownName(name)?attr(span('',name),{translate:'no'}):span('',name)
// The same words for an attribute which the locale layer leaves as it is.
export const catalogWords=name=>ownName(name)?name:translate(name)

// The strands of a slot which the library keeps, as entries of its grid. rows are
// those of the hair library, answered counts its reads, for the key of a tile.
export function libraryStrands(ctx,slot,rows,answered){
  const attached=wornRow(rows,slot,ctx.s.attachments[groomSlots[slot]],ctx.s.attachments[groomSkin]?.id)
  // As with the shared styles, brows and lashes which are hidden are not worn.
  const shown=slot==='hair'||strandsShown(ctx,slot)
  return rows.filter(row=>row.strands?.slot===slot).map(row=>{
    const on=row===attached,worn=on&&shown
    return {id:styleId(row),key:'strands:'+row.id+':'+worn+':'+answered,name:row.name,row,
      catalog:row.catalog,audience:row.type,thumb:row.thumb,icon:slot==='hair'?undefined:'Eye',
      worn,look:on?strandLook(slot):undefined,
      // What is attached already is not loaded again.
      wear:saved=>{if(!on)return wearStyle(ctx,slot,row,saved)}}
  })
}

// Saves the worn strands of a slot as a style of the library and gives its row.
export async function keepStrands(ctx,slot,folder){
  const {strandPair}=await wardrobe()
  const pair=await strandPair(ctx,slot)
  // Not awaited: saveStrands asks for the folder before it waits for the picture.
  // A picture which cannot be drawn leaves the icon.
  const thumb=slot==='hair'?strandPicture(ctx,strandLook(slot).original()).catch(()=>undefined):undefined
  const name=groomTitle(pair.item.name).label
  // The style keeps the strands of the file, and is worn in full.
  const {length,density,...settings}=pair.settings
  return saveStrands({...pair,settings,name,thumb},folder)
}

// take() may claim a click, as the library does while styles are being selected.
// A click on the worn style puts its own look back.
function styleTile(ctx,slot,style,{worn,attached,block,catalog,take}){
  const text=()=>block?.caption??catalogText(catalog)
  const caption=span('hint',text())
  const pick=pressed(attr(h('button','hair-card',div('hair-preview',icon('Scissors',22)),span('',style.label),caption),
    {'aria-label':'Apply '+style.label+(block?' · '+block.caption:''),title:block?.reason??'Apply '+style.label,
      ...catalog&&{'aria-description':catalogWords(catalog)}}),worn)
  pick.type='button'
  pick.disabled=!!block
  pick.onclick=async()=>{
    if(take?.())return
    if(worn)return restoreLook(ctx,strandLook(slot))
    if(attached||pick.getAttribute('aria-busy')==='true')return
    pick.setAttribute('aria-busy','true')
    caption.textContent='Loading strands…'
    try{await wearStyle(ctx,slot,style)}
    finally{
      pick.setAttribute('aria-busy','false')
      caption.replaceChildren(...[text()].filter(Boolean))
    }
  }
  return div('hair-tile',pick)
}

// Shows the picture of a tile once it scrolls into view. load(id,{signal,wanted})
// may wait while wanted() says that the tile is out of view. A picture which
// cannot be had leaves the placeholder.
function pictureLoader(signal,load){
  const waiting=new Map(),shown=new Set()
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting){shown.delete(target);continue}
      shown.add(target)
      if(!waiting.has(target))continue
      const {id,own}=waiting.get(target)
      waiting.delete(target)
      load(id,{signal:own,wanted:()=>shown.has(target)}).then(blob=>{
        observer.unobserve(target)
        if(!blob||own.aborted)return
        const url=URL.createObjectURL(blob)
        own.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true})
        target.querySelector('.hair-preview')?.replaceWith(attr(h('img'),{alt:'',src:url}))
      }).catch(()=>observer.unobserve(target))
    }
  })
  signal.addEventListener('abort',()=>{observer.disconnect();waiting.clear();shown.clear()},{once:true})
  // own ends the reading for one tile, which signal does for all of them.
  return (tile,id,own=signal)=>{
    waiting.set(tile,{id,own})
    observer.observe(tile)
    own.addEventListener('abort',()=>{waiting.delete(tile);shown.delete(tile);observer.unobserve(tile)},{once:true})
  }
}

// The number of tiles on a page is one choice for the hair library, brows and
// lashes. The grids on the page follow it together.
const sizeKey='hairPageSize'
// A choice which the storage refuses holds here until a reload.
let unsaved=null
export const pageSize=()=>unsaved??checkedPageSize(pref(sizeKey,pageSizes[0]))
const grids=new Set()

// A grid which holds one page of tiles, and its pager. show(items, page, first)
// mounts the items {key, tile(signal)} of that page. A tile which stays on it
// keeps its picture, one which leaves is released by its signal. first is the
// tile which takes the hair off and leads the first page. turn(page) keeps the
// page and calls show again.
export function pagedTiles(signal,turn){
  const grid=div('hair-library'),count=attr(span('hint'),{role:'status'})
  let at=0,counted
  const previous=tool('ChevronLeft','Previous page',()=>turn(at-1))
  const next=tool('ChevronRight','Next page',()=>turn(at+1))
  const sizes=select('Tiles per page',pageSizes.map(n=>[n,String(n)]),pageSize(),value=>{
    const size=checkedPageSize(Number(value))
    setPref(sizeKey,size)
    unsaved=pref(sizeKey,null)===size?null:size
    // This grid keeps its first style in view, the others only stay in range.
    for(const resized of grids)resized(resized===resize?size:0)
  })
  const field=sizes.querySelector('select')
  const pager=div('hair-pager',previous,count,sizes,next)
  let shown={items:[],lead:0,start:0}
  function resize(kept){
    const {items,lead,start}=shown,page=kept?Math.floor((start+lead)/kept):at
    turn(pageOf(items,page,lead,pageSize()).page)
  }
  grids.add(resize)
  signal.addEventListener('abort',()=>grids.delete(resize),{once:true})
  const mounted=new Map()
  const release=key=>{mounted.get(key).abort.abort();mounted.delete(key)}
  signal.addEventListener('abort',()=>{for(const key of [...mounted.keys()])release(key)},{once:true})
  // Tiles which stay keep their place in the page, so that the focus and a click
  // which has begun are not lost when more entries arrive.
  function mount(wanted){
    const present=[...grid.children]
    if(present.length===wanted.length&&present.every((node,i)=>node===wanted[i]))return
    const focused=grid.contains(document.activeElement)?document.activeElement:null
    const label=focused?.getAttribute('aria-label')
    for(const node of present)if(!wanted.includes(node))node.remove()
    wanted.forEach((node,i)=>{if(grid.children[i]!==node)grid.insertBefore(node,grid.children[i]??null)})
    if(!focused||document.activeElement===focused)return
    const again=grid.contains(focused)?focused:
      [...grid.querySelectorAll('button')].find(node=>node.getAttribute('aria-label')===label)
    again?.focus()
  }
  function show(items,page,first){
    if(signal.aborted)return
    const lead=first?1:0,size=pageSize(),view=pageOf(items,page,lead,size)
    at=view.page
    shown={items,lead,start:Math.max(0,view.from-1)}
    field.value=String(size)
    const keys=new Set(view.items.map(item=>item.key))
    for(const key of [...mounted.keys()])if(!keys.has(key))release(key)
    const tiles=view.items.map(item=>{
      let kept=mounted.get(item.key)
      if(!kept){
        const abort=new AbortController()
        kept={abort,tile:item.tile(abort.signal)}
        mounted.set(item.key,kept)
      }
      return kept.tile
    })
    mount([...first&&!at?[first]:[],...tiles])
    // Written only when it changes, so that it is announced once. The word
    // stays separate, so that it translates.
    const numbers=view.from+'–'+view.to+'/'+view.total
    if(numbers!==counted){
      counted=numbers
      count.replaceChildren(span('',view.from+'–'+view.to),' ',span('','of'),' ',span('',String(view.total)))
    }
    previous.disabled=!at
    next.disabled=at>=view.pages-1
    previous.hidden=next.hidden=view.pages<2
    // Every style fits the smallest page: there is nothing to choose.
    sizes.hidden=view.total+lead<=pageSizes[0]
    // A shelf with no styles at all has no pages to show.
    pager.hidden=!view.total
  }
  return {grid,pager,show}
}

// Whether the strands of a slot show: the figure takes them, the Anime face does
// not hide them, and the project holds a file for the slot.
export function strandsShown(ctx,slot){
  const figure=ctx.stage?.figure
  return !!(figure?.grooms&&!figure.animeFaceActive&&ctx.s.attachments[groomSlots[slot]])
}

// The styles of a slot as entries of a paged grid, or the reason why they cannot
// be offered. signal ends the reading of their pictures. picture puts the
// picture of a style into a box. worn holds the id and look of the worn style,
// which is worn also while the styles cannot be offered.
export async function groomEntries(ctx,slot,signal){
  const {groomShelf,styleBlock,thumbnail,wornStyle}=await wardrobe()
  const {styles,reasons}=await groomShelf()
  // Brows and lashes have pictures of the engine. Hairstyles are drawn.
  const hair=slot==='hair'
  // Hidden brow or lash strands leave the built-in form as the worn one. Their
  // style is attached all the same, and picking it again would load it anew.
  const attached=wornStyle(ctx.s,slot,styles[slot])
  const worn=hair||strandsShown(ctx,slot)?attached:undefined
  const look=strandLook(slot),epicId=style=>'metahuman:'+style.set
  const on=worn&&{id:epicId(worn),look}
  if(reasons[slot]||signal.aborted)return {reason:reasons[slot],entries:[],worn:on}
  const picture=pictureLoader(signal,hair?async(style,options)=>(await drawn()).groomPicture(style,
    {...options,renderer:ctx.stage.renderer,loading:()=>ctx.loading}):
    (id,options)=>thumbnail(id,{...options,scope:signal}))
  return {worn:on,entries:styles[slot].map(style=>{
    const block=styleBlock(style)
    const draw=(tile,own)=>{if(hair?!block:style.thumbnail)picture(tile,hair?style:style.thumbnail,own)}
    const id=epicId(style)
    return {id,key:id,name:style.label,length:style.length,audience:style.audience,
      catalog:'MetaHuman',worn:style===worn,look:style===worn||style===attached?look:undefined,
      blocked:!!block,reason:block?.reason,picture:draw,
      wear:saved=>wearStyle(ctx,slot,style,saved),
      // The library passes its own catalog and click handler.
      tile(own,shown){
        const tile=styleTile(ctx,slot,style,{...shown,worn:style===worn,attached:style===attached,block})
        draw(tile,own)
        return tile
      }}
  })}
}
