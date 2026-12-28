// The window after an import: the character by its parts, with the hair, brows
// and lashes which can be added to the library. It is made from the stored
// report and from what the character wears now.
import {attr,button,div,h,icon,info,span,titleRow,toggle} from './ui.js'
import {groomTitle,importedCatalog,ownName,wornRow} from '../hair-studio/catalog.js'
import {groomSkin,groomSlots} from '../hair-studio/groom/project.js'

// Loaded when the window opens.
const storage=()=>import('./storage.js'),panel=()=>import('../hair-studio/groom/panel.js'),
  wardrobe=()=>import('./metahuman-wardrobe.js')
const modules={readHairLibrary:storage,readHairMarks:storage,keepStrands:panel,drawWornPicture:panel,
  busy:()=>import('../hair-studio/tile-list.js'),groomStyles:wardrobe,wornStyle:wardrobe,groomFileName:wardrobe,
  thumbnail:wardrobe,photo:()=>import('./photo.js'),paintBackground:()=>import('./photo.js'),
  activePipeline:()=>import('../studio/preview-pipelines.js')}

// [slot, part of the report, name, icon]
const grooms=[['hair','Hair','Hair','Scissors'],['brows','Eyebrows','Brows','Eye'],['lashes','Eyelashes','Lashes','Eye']]
// The pictures of the character: [name, crop, angle].
const shots=[['portrait','head','front'],['body','full','front'],['face','head','threeQuarter'],['eyes','eyes','front']]
// The camera may still be on its way to the character which just opened, ms.
const settle=400
// Around the figure in the Body picture: the margin on each side, and the alpha
// up to which a pixel is not part of it.
const margin=.06,faint=32
// Every other row which names an item of the character is about clothing, its
// part being the slot of the item.
const notClothing=/^(Hair|Eyebrows|Eyelashes|Beard|Mustache|Peachfuzz|makeup)$/
// Reasons which say what was not looked at, not what is wrong with an item.
const unsaid=new Set(['Items stored in the package are not read.','The file is not read.'])

// 'WI_RainOutfit_Top' is 'Rain outfit · top'.
function clothingName(source){
  const words=source.slice(source.lastIndexOf('.')+1).replace(/^WI_/,'').split('_')
    .map(word=>word.replace(/([a-z0-9])(?=[A-Z])/g,'$1 ')).join(' · ').toLowerCase()
  return words.charAt(0).toUpperCase()+words.slice(1)
}

// Returns {offers, has, waiting}. offers are the hair, brows and lashes of the
// file which are worn, style being the shared one among the styles. has and
// waiting are the other parts, which the character has or only the file.
export function importedParts(state,{styles,groomFileName,wornStyle}){
  const {rows,pictures}=state.metahumanReport
  const cut=rows.at(-1)?.part==='report'
  const of=(...parts)=>rows.filter(row=>parts.includes(row.part))
  const applied=list=>list.some(row=>row.use==='applied')
  const offers=[],has=[],waiting=[]
  for(const [slot,part,label,ico] of grooms){
    const own=of(part)
    if(applied(own)){
      const file=state.attachments[groomSlots[slot]]
      const row=file&&state.attachments[groomSkin]&&
        own.find(row=>row.use==='applied'&&row.source&&groomFileName(row.source)===file.name)
      if(!row)continue
      const style=row.source.startsWith('/MetaHumanCharacter/')?wornStyle(state,slot,styles[slot]):undefined
      offers.push({slot,label,icon:ico,name:groomTitle(file.name).label,style})
    }else if(own.length&&!own.every(row=>row.read==='absent'||row.reason==='No item is selected.'))
      waiting.push({name:label,icon:ico})
  }
  for(const [name,parts,ico,picture] of [['Body',['body state'],'PersonStanding','body'],
    ['Face',['face state'],'ScanFace','face'],['Skin',['skin material','Basecolor','Body_Basecolor'],'Palette','skin'],
    ['Eyes',['eyes','eye settings'],'Eye','eyes']]){
    const own=of(...parts)
    // A shortened report may have lost the row of what every character has.
    if(applied(own)||!own.length&&cut&&(picture==='body'||picture==='face'))has.push({name,icon:ico,picture})
  }
  const either=(part,name,ico)=>{
    const own=of(part)
    if(applied(own))has.push({name,icon:ico})
    else if(own.some(row=>row.read!=='absent'))waiting.push({name,icon:ico})
  }
  either('Beard','Beard','UserRound')
  either('Mustache','Mustache','UserRound')
  const clothes=new Map()
  for(const row of rows){
    if(notClothing.test(row.part)||!row.source?.startsWith('/'))continue
    const item=clothes.get(row.source)??{}
    if(row.use==='applied')item.used=true
    else if(row.use==='not-applied'&&row.reason&&!unsaid.has(row.reason))item.reason??=row.reason
    clothes.set(row.source,item)
  }
  for(const [source,{used,reason}] of clothes)(used?has:waiting).push(
    {name:clothingName(source),icon:'Shirt',own:true,url:pictures?.[source],...!used&&reason&&{reason}})
  either('makeup','Makeup','Brush')
  return {offers,has,waiting}
}

const placeholder=name=>div('hair-preview',icon(name,22))
const untranslated=el=>attr(el,{translate:'no'})
const image=url=>attr(h('img','hair-preview'),{alt:'',src:url})

// The body, framed by the figure itself, so that it fills the picture in a canvas
// of any shape. The floor is left out, or it would be framed too. Nothing when
// the photo is empty.
function wholeBody(ctx,{photo,paintBackground}){
  const floors=ctx.stage.floors||[],show=floors.map(floor=>floor.visible)
  let taken
  try{
    for(const floor of floors)floor.visible=false
    taken=photo(ctx,800,false,true)
  }finally{floors.forEach((floor,i)=>floor.visible=show[i])}
  const {width,height}=taken
  const {data}=taken.getContext('2d').getImageData(0,0,width,height)
  let left=width,right=0,top=height,bottom=0
  for(let y=0,i=3;y<height;y++)for(let x=0;x<width;x++,i+=4)if(data[i]>faint){
    left=Math.min(left,x);right=Math.max(right,x+1)
    top=Math.min(top,y);bottom=y+1
  }
  if(!bottom)return
  const side=Math.max(right-left,bottom-top)*(1+2*margin),out=document.createElement('canvas')
  out.width=out.height=240
  const g=out.getContext('2d')
  paintBackground(ctx,g,out)
  g.drawImage(taken,(left+right-side)/2,(top+bottom-side)/2,side,side,0,0,240,240)
  return out
}

// One picture of the character, taken and put back in one task, so that nothing
// of it is seen. Nothing when the stage did not draw.
async function shoot(ctx,tools,name,crop,angle,stopped){
  let picture
  const run=()=>{
    if(stopped())return
    const {stage,view}=ctx
    let drawn=false
    const mark=()=>drawn=true
    const spin=view.spin
    view.stop()
    const saved=view.save(ctx.crop,ctx.side)
    const restoreGroom=ctx.groomInspection?.suspend()
    stage.onRender.add(mark)
    try{
      view.focus(crop,angle,false)
      drawn=false
      const taken=name==='body'?wholeBody(ctx,tools):tools.photo(ctx,240,true)
      if(drawn)picture=taken
    }finally{
      stage.onRender.delete(mark)
      restoreGroom?.()
      view.restore(saved)
      if(spin)view.turntable()
    }
  }
  await (ctx.motion?ctx.motion.still(run):run())
  return picture
}

// The skin of the cheek, out of the picture of the face.
function cheek(face){
  const side=face.width/4,out=document.createElement('canvas')
  out.width=out.height=side
  out.getContext('2d').drawImage(face,face.width*.5-side/2,face.height*.56-side/2,side,side,0,0,side,side)
  return out
}

// places: the placeholder which each picture takes the place of, by its name.
async function takePictures(ctx,tools,places,stopped){
  let pause=settle
  for(const [name,crop,angle] of shots){
    const skin=name==='face'&&places.skin
    if(!places[name]&&!skin)continue
    await new Promise(done=>setTimeout(done,pause))
    pause=0
    if(stopped())return
    try{
      const picture=await shoot(ctx,tools,name,crop,angle,stopped)
      if(!picture)continue
      for(const [place,made] of [[skin,skin&&cheek(picture)],[places[name],picture]])if(place){
        made.className='hair-preview'
        place.replaceWith(made)
      }
    }catch{/* The icon stays. */}
  }
}

export async function showImportedCharacter(ctx,modal,{deps}={}){
  const start=ctx.s
  if(!start.metahumanReport)return
  const tools={...deps}
  await Promise.all(Object.entries(modules).map(async([name,load])=>tools[name]??=(await load())[name]))
  if(ctx.s!==start)return
  const {offers,has,waiting}=importedParts(start,{styles:tools.groomStyles(),groomFileName:tools.groomFileName,
    wornStyle:tools.wornStyle})
  const control=new AbortController(),{signal}=control
  const end=()=>control.abort()
  const {main,dialog,close}=modal('Imported character',{cls:'hair-dialog',onDismiss:end})
  dialog.addEventListener('close',end)
  main.style.overflowWrap='anywhere'

  const places={portrait:placeholder('UserRound')}
  const portrait=div('hair-worn-picture',places.portrait)
  portrait.style.width='96px'
  main.append(div('hair-worn',portrait,div('hair-worn-text',untranslated(attr(h('h3','',start.name),{title:start.name})))))

  const action=button('Close',null,'','secondary')
  const chosen=()=>offers.filter(offer=>offer.input?.checked)
  const update=()=>{
    const add=chosen().length>0
    action.className=add?'primary':'secondary'
    action.replaceChildren(span('',add?'Add to library':'Close'))
  }

  if(offers.length)main.append(titleRow('Can be used on other characters'))
  for(const offer of offers){
    const id='imported-'+offer.slot
    offer.place=placeholder(offer.icon)
    offer.picture=div('hair-worn-picture',offer.place)
    offer.catalog=h('p','hint')
    offer.showCatalog=catalog=>{
      offer.catalog.hidden=!catalog
      offer.catalog.replaceChildren(...catalog?[span('','Catalog'),' · ',
        ownName(catalog)?untranslated(span('',catalog)):span('',catalog)]:[])
    }
    offer.showCatalog(offer.style?'MetaHuman':importedCatalog)
    offer.text=div('hair-worn-text',untranslated(attr(h('h3','',offer.name),{title:offer.name,id})),
      info(offer.label),offer.catalog)
    offer.side=div('',offer.style&&info('In library'))
    main.append(div('hair-worn',offer.picture,offer.text,offer.side))
  }
  const saved=(offer,row)=>{
    offer.input=undefined
    offer.showCatalog(row.catalog)
    offer.side.replaceChildren(info('In library'))
  }
  // Reads the library of an offer. The folder is kept for the save, the row is
  // what is worn from the library already.
  const look=async offer=>{
    const answer=await(offer.slot==='hair'?tools.readHairLibrary():tools.readHairMarks(offer.slot))
    offer.folder=answer.folder
    return wornRow(answer.rows,offer.slot,start.attachments[groomSlots[offer.slot]],start.attachments[groomSkin].id)
  }

  for(const [heading,list] of [['This character has',has],['In the file, not added yet',waiting]]){
    if(!list.length)continue
    main.append(titleRow(heading),div('hair-library',...list.map(part=>{
      let place=placeholder(part.icon)
      if(part.url){
        const icon=place
        place=image(part.url)
        place.onerror=()=>place.replaceWith(icon)
      }else if(part.picture)places[part.picture]=place
      if(part.reason){
        // A row of the whole width, so that the reason can be read.
        const row=div('hair-worn',div('hair-worn-picture',place),
          div('hair-worn-text',untranslated(info(part.name)),info(part.reason)))
        row.style.gridColumn='1/-1'
        return row
      }
      const name=info(part.name)
      return div('hair-tile',place,part.own?untranslated(name):name)
    })))
  }

  let notice
  const stale=()=>{
    notice?.remove()
    notice=attr(info('Project changed'),{role:'alert'})
    main.append(notice)
  }
  action.onclick=async()=>{
    const picked=chosen()
    if(!picked.length)return close()
    if(ctx.s!==start)return stale()
    const free=tools.busy(dialog,[action,...offers.map(offer=>offer.input).filter(Boolean)])
    for(const offer of picked)offer.reason?.remove()
    let done=0
    for(const offer of picked){
      if(ctx.s!==start){
        stale()
        break
      }
      const folder=offer.folder,keep=()=>tools.keepStrands(ctx,offer.slot,offer.folder)
      let row,reason
      try{row=await keep()}
      catch(e){
        reason=e
        // The save may have got there before it failed, or the folder changed.
        try{row=await look(offer)}
        catch{/* The next try reads again. */}
        if(!row&&offer.folder!==folder&&ctx.s===start)
          try{row=await keep()}
          catch(again){reason=again}
      }
      if(row){
        saved(offer,row)
        done++
      }else{
        offer.reason=attr(info(String(reason?.message??reason)),{role:'alert'})
        offer.text.append(offer.reason)
      }
    }
    free()
    if(done&&ctx.tab==='Hair')ctx.panel(true)
    if(done===picked.length)close()
    else{
      update()
      action.focus()
    }
  }
  main.append(div('modal-bottom',action))

  // The switches come all at once, so that the button does not change under a
  // click. A read which fails finds nothing.
  const unread=offers.filter(offer=>!offer.style)
  action.disabled=unread.length>0
  if(unread.length)Promise.all(unread.map(offer=>look(offer).catch(()=>undefined))).then(rows=>{
    if(signal.aborted)return
    action.disabled=false
    if(ctx.s!==start)return
    unread.forEach((offer,i)=>{
      if(rows[i])return saved(offer,rows[i])
      const add=toggle('Add',true,update),id='imported-add-'+offer.slot
      attr(add.children[2],{id})
      offer.input=attr(add.children[0],{'aria-labelledby':id+' imported-'+offer.slot})
      offer.side.replaceChildren(add)
    })
    update()
  }).catch(e=>ctx.error(e))

  for(const offer of offers){
    if(offer.slot==='hair'){
      try{tools.drawWornPicture(ctx,'hair',offer.picture,signal)}
      catch{/* The icon stays. */}
    }else if(offer.style?.thumbnail)tools.thumbnail(offer.style.thumbnail,{signal}).then(blob=>{
      if(!blob||signal.aborted)return
      const url=URL.createObjectURL(blob)
      signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true})
      offer.place.replaceWith(image(url))
    }).catch(()=>{})
  }
  // The cheek of the Anime face shows an eye, so Skin keeps its icon.
  if(start.look.animeFace&&tools.activePipeline(start.look).id==='anime')delete places.skin
  takePictures(ctx,tools,places,
    ()=>signal.aborted||ctx.s!==start||ctx.loading||ctx.comparing||ctx.stage.reference).catch(()=>{})
}
