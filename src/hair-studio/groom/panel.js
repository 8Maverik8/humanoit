import {button,div,info,picker,row,section,slider,span} from '../../app/ui.js'
import {groomDefaults,groomSlots,removeGroom} from './project.js'

// A removal replaces the project like applying a hairstyle, so undo, redo and
// restoreAssets keep the buffers in step with the attachments.
function remove(ctx){
  return ctx.task('Removing strands…',async()=>{
    const next=ctx.snapshot()
    removeGroom(next)
    await ctx.replace(next,{fit:false,id:ctx.saveId})
    ctx.focus('head')
  })
}

// Nothing without imported hair. Its color is the ordinary hair color.
// colors: the swatches of the Hair panel.
export function groomPanel(ctx,colors){
  const item=ctx.s.attachments[groomSlots.hair]
  if(!item)return null
  const strands=ctx.stage.figure.grooms?.view('hair')?.groom.strands
  const read=state=>state.look.grooms?.hair?.width??groomDefaults.width
  // Only look settings change here. The loaded buffers stay as they are.
  const write=(width,phase)=>ctx.edit(s=>{
    s.look.grooms={...s.look.grooms,hair:{...s.look.grooms?.hair,width}}
  },phase)
  return section(ctx,'Imported strands',[
    info(item.name),
    // The number stays separate, so the label translates.
    ...strands?[row('Strands',span('',strands.toLocaleString()))]:[],
    picker(ctx,'hairColor','Color',colors),
    slider(ctx,{label:'Thickness',min:10,max:300,unit:'%'},()=>read(ctx.s),write,{saved:read}),
    div('groom-row',button('Remove',()=>remove(ctx),'X','secondary'))
  ],true)
}
