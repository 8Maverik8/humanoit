// The hairstyle of an imported character: its strands are moved onto the head of
// the open character and added without an Undo step.
import {resetPoint} from './reset.js'
import {clothingName} from './metahuman-import.js'
import {captureSkin,encodeSkin} from '../hair-studio/groom/skin.js'
import {groomSlots,groomSkin,groomDefaults} from '../hair-studio/groom/project.js'
import {headLandmarks} from '../epic/head-landmarks.js'

const runtime={
  skin:captureSkin,
  save:async(...args)=>(await import('./storage.js')).saveGroomAssets(...args)
}

const skipped='The hair was skipped.'
// An error whose message is the whole reason of the row.
const plain=message=>Object.assign(Error(message),{plain:true})
const failed=e=>e?.plain?e.message:'The hairstyle could not be added: '+(e?.message??e)

// The distance of the two cheeks, which gives a head its scale.
const width=p=>{
  const a=3*headLandmarks.left.cheek,b=3*headLandmarks.right.cheek
  return Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])
}

// item: the hairItem of the package. start: the project which is to wear it,
// taken by the caller while it is open. read({item,target,scale}) resolves with
// {hair}, what the Worker gives for them. signal: the user skips the hair.
// onApply is called when it is too late for that. Resolves with {rows,used}: the
// row of the summary and the entries of the package which the hair came from. It
// rejects only when the character could not be given back.
export async function addMetaHumanHair(ctx,item,{start=ctx.s,read,signal=new AbortController().signal,onApply,deps}={}){
  const tools={...runtime,...deps}
  const row=(read,use,reason)=>({part:'Hair',read,use,source:item.slice(0,300),reason:reason.slice(0,300)})
  const none=reason=>({rows:[row('unread','not-applied',reason)],used:[]})
  let out=none(failed(Error('Another task is running.'))),broken
  // The task keeps the editor as it is while the hair is read.
  await ctx.task('Adding hair…',async()=>{
    try{
      const check=()=>{
        signal.throwIfAborted()
        if(ctx.s!==start)throw Error('The open project changed.')
      }
      check()
      const skin=await tools.skin(ctx)
      check()
      const scale=width(ctx.model.restPositions)/width(skin)
      let hair
      try{({hair}=await read({item,target:skin.map(v=>v*scale),scale}))}
      catch(e){
        check()
        throw plain(e.message)
      }
      check()
      // The panel shows the first name.
      const entries=[[hair.bytes,clothingName(item)],[encodeSkin(skin),'skin.hgsk']]
      let files
      try{files=await tools.save(entries,signal)}
      catch{
        check()
        throw plain('Could not store the hairstyle. Check browser storage space.')
      }
      check()
      onApply?.()
      const before=ctx.snapshot(),next=ctx.snapshot()
      next.attachments={...next.attachments,[groomSlots.hair]:files[0],[groomSkin]:files[1]}
      next.look={...next.look,grooms:{hair:{...groomDefaults}}}
      const options=()=>({origin:ctx.origin,id:ctx.saveId,fit:false,keep:true})
      try{await ctx.setup(next,options())}
      catch(e){
        console.error(e)
        // The task would only report a failed return, so it is passed on.
        try{await ctx.setup(before,{...options(),restore:true})}
        catch(lost){broken=lost}
        throw e
      }
      // Reset returns to the character with its hair.
      ctx.origin.state=resetPoint(ctx.s).state
      ctx.files.recovery.changed()
      const {strands,points,loose}=hair
      out={rows:[row('read','applied',strands+' strands, '+points+
        ' points. The color is the one set in Hair, not that of the package.'+
        (loose?' '+loose+' of '+strands+' strands start more than 5 mm from the head, as in gathered hair.':''))],used:hair.used}
    }catch(e){out=none(signal.aborted?skipped:failed(e))}
  })
  // A failed rollback leaves no known wearer for the clothing stage.
  if(broken)throw Object.assign(Error('Could not restore the imported character. '+broken.message,{cause:broken}),
    {code:'hair-restore'})
  return out
}
