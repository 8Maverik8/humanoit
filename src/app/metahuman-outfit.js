// The clothing of a character package: every garment which was made on the body
// of the open MetaHuman is worn as it is, all of them together, and added to the
// project without an Undo step. A garment which cannot be had costs only itself.
import {fitClothingInWorker} from './metahuman-clothing-fit.js'
import {breathe,builtGarment,checkBody,garmentMaterial,garmentName,ready,row,same,
  takeEarlier} from './metahuman-clothing.js'
import {addGarment,createWardrobe,moveGarment} from '../clothing/wardrobe.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {replaceRows} from '../metahuman/report.js'

const runtime={
  fit:fitClothingInWorker,
  headVertices:async()=>(await import('../head/archive.js')).HEAD,
  // The layout in which the body maps of Unreal are drawn.
  template:async()=>(await import('../character/migrate-paint.js')).sourceTemplate(),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  read:async id=>(await import('./storage.js')).getAsset(id),
  mapFiles:async(...args)=>(await import('./storage.js')).garmentMapFiles(...args),
  resetPoint:async state=>(await import('./reset.js')).resetPoint(state)
}
const cancelled='The import of clothing was cancelled.'
const failed=e=>('The garment could not be worn: '+(e?.message??e)).slice(0,300)
// The length to which a report keeps the source of a row.
const source=item=>item.slice(0,300)

// The row of an item which is not worn.
const unworn=({item,slot,clothing,reason},why)=>
  ({part:slot,read:clothing?'read':'unread',use:'not-applied',source:item,reason:reason??why})

// The wardrobe with one more garment, within the limits of a project. Nothing is
// hidden for it: the garments of one package are worn together.
// earlier: the items which the project had before this import. Only they are
// replaced, so two garments of the package never take each other's place.
async function add(ctx,wardrobe,{clothing},{earlier,head,template,signal,check,onProgress,tools}){
  const step=async text=>{
    onProgress?.(text)
    await breathe()
    check()
  }
  checkBody(ctx,clothing,head)
  await step('Preparing the character…')
  const fitted=await tools.fit({...clothing,body:null,head:null},
    {body:ctx.body,model:ctx.model,settings:ctx.s,signal,onProgress,check,template})
  check()
  await step('Building the garment…')
  const {geometry,rows}=builtGarment(ctx,clothing,fitted)
  await step('Storing the maps…')
  const left=new Set()
  const material=await garmentMaterial(clothing.maps,rows,left,{save:tools.save,signal,check})
  await step('Wearing the garment…')
  const next=wardrobe?{...wardrobe,items:wardrobe.items.slice()}:createWardrobe()
  const name=garmentName(clothing)
  const {old}=takeEarlier(next.items.filter(item=>earlier.has(item)),name,geometry)??{}
  const at=next.items.indexOf(old)
  if(old)next.items.splice(at,1)
  const item=addGarment(next,'projectGarment',{id:old?.id,name,geometry,baseCoverage:fitted.category,
    regions:{whole:{material},cloth:{material}}})
  if(old){
    moveGarment(next,item.id,at)
    rows.push(row('replaced layer','replaced','The same garment, worn before, was replaced.'))
  }
  checkWardrobeSize(next)
  await tools.mapFiles(next,tools.read)
  check()
  return {next,category:fitted.category,rows:[...clothing.report.filter(line=>!left.has(line.part)),...rows]}
}

// The report with the rows of these items in the place of their earlier ones.
// files: entries of the package which were read, so no longer unread. all:
// whether every garment is worn.
function reported(report,garments,rows,files,all){
  const sources=new Set(garments.map(garment=>source(garment.item)))
  const kept=report.rows.filter(line=>!(line.source==='package'&&
    (files.has(line.part)||all&&line.part==='packaged clothing')))
  return replaceRows({...report,rows:kept},line=>sources.has(line.source),
    garments.flatMap((garment,i)=>rows[i].map(line=>({...line,source:garment.item}))))
}

const fields=['wardrobe','look','attachments','metahumanReport']

// garments: what readCharacterClothing returns, for the project which is open.
// The caller may be the running task. signal: the user skips the clothing.
// onApply is called when it is too late for that. The reset point gets the same
// as the project. Returns the report of the project.
export async function addMetaHumanClothing(ctx,garments,{signal=new AbortController().signal,onProgress,onApply,deps}={}){
  const tools={...runtime,...deps}
  const start=ctx.s
  if(!garments?.length)return start.metahumanReport
  let wardrobe=start.wardrobe,worn=[],rows=[],files=new Set()
  const before=JSON.stringify(start.wardrobe??null)
  try{
    signal.throwIfAborted()
    ready(ctx,{inTask:true})
    const body=ctx.body,rest=Float32Array.from(ctx.model.restPositions)
    const check=()=>{
      signal.throwIfAborted()
      if(ctx.s!==start||ctx.body!==body||!same(ctx.model?.restPositions,rest)||
        JSON.stringify(start.wardrobe??null)!==before)
        throw Error('The open project changed. Import the clothing again.')
    }
    const head=await tools.headVertices()
    check()
    // Without the layout the map of an author cannot be carried over.
    const template=garments.some(garment=>garment.clothing?.bodyMask)?
      await tools.template().catch(e=>console.error(e)):undefined
    check()
    const earlier=new Set(start.wardrobe?.items)
    for(const garment of garments){
      if(!garment.clothing){
        rows.push([unworn(garment)])
        continue
      }
      for(const file of garment.used??[])files.add(file)
      try{
        const made=await add(ctx,wardrobe,garment,{earlier,head,template,signal,check,onProgress,tools})
        wardrobe=made.next
        worn.push({at:rows.length,category:made.category})
        rows.push(made.rows)
      }catch(e){
        check()
        rows.push([unworn(garment,failed(e))])
      }
    }
    await breathe()
    check()
  }catch(e){
    const why=signal.aborted?cancelled:failed(e)
    rows=garments.map(garment=>[unworn(garment,why)])
    worn=[]
    files=new Set()
  }
  if(ctx.s!==start)return start.metahumanReport
  const report=()=>reported(start.metahumanReport,garments,rows,files,worn.length===garments.length)
  if(worn.length){
    // The outer layer of the built-in wardrobe would cover a garment.
    const covering=worn.find(garment=>garment.category!=='none')
    const outer=covering&&!!start.look.outer&&start.look.outer!=='none'
    if(outer)rows[covering.at].push(row('outer layer','replaced','The outer layer was taken off.'))
    const old=Object.fromEntries(fields.filter(key=>Object.hasOwn(start,key)).map(key=>[key,start[key]]))
    const draw=()=>{
      ctx.draw(false)
      ctx.panel(true)
      ctx.repaint()
    }
    onApply?.()
    try{
      start.wardrobe=wardrobe
      start.look={...start.look,clothing:true,shade:'studio',...outer&&{outer:'none'}}
      // A new body takes the place of the imported one, which the clothing was made on.
      if(start.attachments?.body)start.attachments={...start.attachments,metahumanClothingBody:start.attachments.body}
      start.metahumanReport=report()
      draw()
    }catch(e){
      console.error(e)
      for(const key of fields)if(Object.hasOwn(old,key))start[key]=old[key]
      else delete start[key]
      for(const {at} of worn)rows[at]=[unworn(garments[at],failed(e))]
      worn=[]
      files=new Set()
      try{draw()}catch(again){console.error(again)}
    }
  }
  // Without a garment only the report changes.
  if(!worn.length)start.metahumanReport=report()
  // Reset returns to the character with its clothing.
  ctx.origin.state=(await tools.resetPoint(start)).state
  ctx.files.recovery.changed()
  return start.metahumanReport
}
