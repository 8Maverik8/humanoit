// One hairstyle of a MetaHuman, from its wardrobe item to a groom on the head of
// the character: item, binding, hairstyle, the head which the binding names, the
// move onto the new head and the look. A slot is taken whole or not at all, the
// colour being the one exception, and every refusal has its reason.
import {readGroom,readGroomHead,readBinding} from './groom.js'
import {moveStrands,rootGap,maxRootGap} from './groom-move.js'
import {readWardrobeItem,readHairLook,groomColours,mainLook,groomSettings,groomNotes} from './groom-look.js'
import {assetName} from './material.js'
import {decodeGroom,encodeGroom} from '../hair-studio/groom/format.js'

export const groomParts={hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}
// The rings of the skin patch which turns a strand. Lashes sit on a narrow rim.
const rings={hair:3,brows:3,lashes:9}
// Its file holds several meshes, so no one head can be taken from it. Another
// head is not put in its place.
const unsupportedHead=/(^|\/)MH_Groom_Head\.uasset$/i
const maxText=300
const clip=text=>text.length>maxText?text.slice(0,maxText-1)+'…':text
const message=e=>String(e?.message??e)

// Strands which were fitted to one head, moved to another: the file of a style
// kept in the library. skin: the head they are bound to, local and at scale.
// target: the head of the character in metres, at the scale to. bytes is returned
// as it is for that very head, so that the file keeps its name in the project.
export function refitGroom({slot,bytes,skin,scale,triangles,target,to}){
  // In single precision, as headTarget has its target.
  const rest=skin.map(v=>v*scale)
  if(Math.abs(scale-to)<1e-6&&rest.every((v,i)=>Math.abs(v-target[i])<1e-6))return bytes
  const groom=decodeGroom(bytes)
  const head=rest.length/3,kept=[]
  // The body has triangles below the head too.
  for(let i=0;i<triangles.length;i+=3){
    const corners=[triangles[i],triangles[i+1],triangles[i+2]]
    if(corners.every(v=>v<head))kept.push(...corners)
  }
  // A new array: the decoded one is a view into bytes.
  const positions=moveStrands({groom:{...groom,positions:groom.positions.map(v=>v*scale)},
    rest,triangles:kept,target,rings:rings[slot]})
  for(let i=0;i<positions.length;i++)positions[i]/=to
  const {offsets,radii,group,colors}=groom
  return encodeGroom({offsets,positions,radii,group,colors})
}

// choice is that of groomChoice. load(name) returns the bytes of a file of the
// content folder or of the package, see assetName, or nothing when there is no
// such file; it may refuse a file with an error. defaults: the hair section of
// class-defaults.json, and noDefaults says why it was not asked for, when it was
// not. target: the head vertices of the character in the frame
// of the portrait group times scale, the scale of that group, so in metres.
// The stored positions are divided by it again, the radii are not. Returns
// {slot, bytes, settings, rows}, with used, the names of the files of the
// package which were read, if any, or {slot, rows} when the slot is not taken.
export async function readGroomSlot({slot,choice,load,defaults,noDefaults,target,scale,decompress,hash}){
  const part=groomParts[slot]
  const row=(read,use,reason)=>({part,read,use,...choice.item&&{source:choice.item},reason:clip(reason)})
  const refused=(read,reason)=>({slot,rows:[row(read,'not-applied',reason)]})
  if(choice.reason)return refused(choice.reason==='No item is selected.'?'absent':'unread',choice.reason)

  const used=new Set()
  const fetch=async name=>{
    const bytes=await load(name)
    if(bytes&&name.startsWith('/'))used.add(name)
    return bytes
  }
  const open=async(path,what)=>{
    const name=assetName(path)
    if(!name)throw Error('The '+what+' is not part of the shared content: '+path)
    const bytes=await fetch(name)
    if(!bytes)throw Error('The '+what+' file is not in '+
      (name.startsWith('/')?'the package: ':'your MetaHuman folder: ')+name)
    return bytes
  }
  try{
    if(!(Number.isFinite(scale)&&scale>0))throw Error('The scale of the head is not usable.')
    const {binding}=readWardrobeItem(await open(choice.item,'item'))
    const bound=readBinding(await open(binding,'binding'))
    // Before the head and the hairstyle, which are large, are asked for.
    if(unsupportedHead.test(assetName(bound.head)??''))throw Error(
      'This hairstyle was made on MH_Groom_Head. Its file holds 8 meshes, which Humanoit does not read.')
    const groom=await readGroom(await open(bound.groom,'hairstyle'),decompress,{hash})
    const {strands,points}=groom.counts
    if(bound.roots!==strands)throw Error('The binding has '+bound.roots+' roots, the hairstyle '+strands+' strands.')
    const {positions:rest,triangles}=await readGroomHead(await open(bound.head,'head'),decompress,{triangles:true,hash})
    const gap=rootGap({groom,rest,triangles}).median
    if(gap>maxRootGap)throw Error('The roots are '+(1000*gap).toFixed(1)+' mm from the head of the binding, more than '+
      1000*maxRootGap+' mm. It is not the head of this hairstyle.')
    const positions=moveStrands({groom,rest,triangles,target,rings:rings[slot]})
    for(let i=0;i<positions.length;i++)positions[i]/=scale

    const looks=[]
    // A changed item keeps its shape only, see groomChoice.
    if(!choice.custom){
      const asked=new Map()
      const once=name=>{
        if(!asked.has(name))asked.set(name,fetch(name))
        return asked.get(name)
      }
      for(const id of new Set(groom.group)){
        try{looks[id]=await readHairLook({material:groom.materials[id],load:once,defaults,noDefaults,slot,
          overrides:choice.overrides})}
        catch(e){
          // A material file which cannot be had costs the colour, not the shape.
          looks[id]={colour:null,roughness:null,specular:null,notes:[{part:slot+' colour',
            reason:clip('The hair colour was not read: '+message(e).replace(/\.$/,'')+'. Humanoit\'s colour is used.')}]}
        }
      }
    }
    const colors=groomColours(groom,looks)
    const settings=groomSettings(mainLook(groom,looks),groom.shadow)
    const bytes=encodeGroom({offsets:groom.offsets,positions,radii:groom.radii,group:groom.group,colors})
    const notes=[...choice.note?[choice.note]:[],...groomNotes(groom,looks,slot)].map(({reason})=>
      /\bnot (read|used)\b/.test(reason)?row('unread','not-applied',reason):row('read','applied',reason))
    // A colour of one group only is not used either, see groomColours.
    if(!colors&&looks.some(look=>look?.colour))
      notes.push(row('read','replaced','The whole hairstyle uses Humanoit\'s colour.'))
    return {slot,bytes,settings,...used.size&&{used:[...used]},
      rows:[row('read','applied',strands+' strands, '+points+' points.'),...notes]}
  }catch(e){return refused('unread',message(e))}
}
