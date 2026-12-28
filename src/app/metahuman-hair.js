// The second step of a MetaHuman import: the hairstyles of the character, read
// from the user's own Unreal files and added to the open project without an Undo
// step.
import {readGrooms} from './metahuman-grooms.js'
import {groomParts} from '../metahuman/grooms.js'
import {replaceRows} from '../metahuman/report.js'
import {groomSlots} from '../hair-studio/groom/project.js'

const runtime={
  grooms:readGrooms,
  skin:async ctx=>(await import('../hair-studio/groom/skin.js')).captureSkin(ctx),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  resetPoint:async state=>(await import('./reset.js')).resetPoint(state)
}
const cancelled='The import of hair was cancelled.'
const failed=e=>('The hairstyle could not be added: '+(e?.message??e)).slice(0,300)

// The distance of the two head vertices which give the head its scale.
const width=p=>Math.hypot(...[0,1,2].map(k=>p[3*9958+k]-p[3*15954+k]))

// The head the strands are moved to: the skin which they are bound to, in metres.
export async function headTarget(ctx,tools){
  const skin=await tools.skin(ctx)
  const scale=width(ctx.model.restPositions)/width(skin)
  return {target:skin.map(v=>v*scale),scale}
}

// The entries of the package which were read are no longer unread files.
function withoutRead(report,taken){
  const used=new Set(Object.values(taken).flatMap(groom=>groom.used??[]))
  if(!used.size)return report
  return {...report,rows:report.rows.filter(row=>
    !(row.source==='package'&&(used.has(row.part)||row.part==='packaged hair')))}
}

// Puts the hairstyles which were taken and the rows of all three into state.
// taken: {slot: {file, settings, checked, used}}.
function addTo(state,taken,rows){
  // Rows which go do not count towards the cut of replaceRows.
  state.metahumanReport=replaceRows(withoutRead(state.metahumanReport,taken),Object.values(groomParts),rows)
  const source=state.metahumanSource
  const look={...source?.look}
  for(const slot of Object.keys(groomParts)){
    const groom=taken[slot]
    look[slot]=groom?{state:'applied',checked:groom.checked}:{state:'not-applied',checked:false}
    if(!groom)continue
    state.attachments={...state.attachments,[groomSlots[slot]]:groom.file}
    state.look={...state.look,grooms:{...state.look.grooms,[slot]:groom.settings}}
  }
  if(source)state.metahumanSource={...source,look}
  return state
}

// choices: groomChoices of readMetaHuman, of the project which is open. file:
// its package, for the items which are in it. signal: the user skips the hair.
// onApply is called when it is too late for that. A hairstyle which cannot be
// had is left out with its reason. The reset point gets the same as the project.
// Returns the report of the project.
export async function addMetaHumanHair(ctx,choices,{file,signal,decompress,onProgress,onApply,deps}){
  const tools={...runtime,...deps}
  const start=ctx.s,slots=Object.keys(groomParts)
  const row=(slot,reason)=>({part:groomParts[slot],read:'unread',use:'not-applied',
    ...choices?.[slot]?.item&&{source:choices[slot].item},reason:choices?.[slot]?.reason??reason})
  let rows,taken={}
  try{
    // Without an item there is nothing to move, so the head is not needed.
    const head=slots.some(slot=>choices?.[slot]?.item)?await headTarget(ctx,tools):{}
    signal.throwIfAborted()
    const out=await tools.grooms({choices,...head,file,signal,onProgress,deps:decompress&&{decompress}})
    for(const [slot,{bytes,settings,checked,used}] of Object.entries(out.grooms)){
      signal.throwIfAborted()
      const {item}=choices[slot]
      const name=item.slice(item.lastIndexOf('.')+1).slice(0,140)+'.hgr'
      // Of the package: its name does not tell the shared style from it.
      taken[slot]={file:await tools.save(bytes,name,{epic:true,...choices[slot].folder&&{packaged:true}}),
        settings,checked,used}
    }
    signal.throwIfAborted()
    rows=out.rows
  }catch(e){
    taken={}
    const reason=signal.aborted?cancelled:failed(e)
    rows=slots.map(slot=>row(slot,reason))
  }
  if(ctx.s!==start)return start.metahumanReport
  if(Object.keys(taken).length){
    onApply?.()
    const before=ctx.snapshot()
    const options=()=>({origin:ctx.origin,id:ctx.saveId,fit:false,keep:true})
    try{await ctx.setup(addTo(ctx.snapshot(),taken,rows),options())}
    catch(e){
      console.error(e)
      const lost=Object.keys(taken)
      rows=[...rows.filter(item=>!lost.some(slot=>groomParts[slot]===item.part)),
        ...lost.map(slot=>row(slot,failed(e)))]
      taken={}
      await ctx.setup(before,{...options(),restore:true})
    }
  }
  // Without a hairstyle only the report and the record of the source change.
  if(!Object.keys(taken).length){
    const {metahumanReport,metahumanSource}=addTo(ctx.snapshot(),taken,rows)
    ctx.s.metahumanReport=metahumanReport
    if(metahumanSource)ctx.s.metahumanSource=metahumanSource
  }
  // Reset returns to the character with its hair.
  ctx.origin.state=(await tools.resetPoint(ctx.s)).state
  ctx.files.recovery.changed()
  return ctx.s.metahumanReport
}
