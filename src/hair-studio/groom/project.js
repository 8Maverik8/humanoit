// The saved form of imported hair. Keep this module free of three.js:
// storage, reset, the panel and export checks all read it.
import {underLayer} from '../../clothing/definitions.js'
import {bodyOnly} from '../../clothing/own-skin.js'

export const groomSlots={hair:'groomHair'}
// The reference skin of the strands. The two files exist only together.
export const groomSkin='groomSkin'
export const groomDefaults={width:100}

// Keep these inputs local when checking pending edits and review evidence.
// The same strands can sit differently on a different reference skin.
export function importedGroomInputs({attachments,look}){
  const id=attachments?.[groomSlots.hair]?.id
  if(id)return [id,attachments[groomSkin]?.id,look?.grooms]
}

export const groomExportMessage=
  'Imported hair cannot be exported in a model yet. Turn off Show hair, remove it in Hair, or save the project.'

const plain=x=>x!=null&&typeof x==='object'&&!Array.isArray(x)
const checks={width:v=>Number.isFinite(v)&&v>=10&&v<=300}

// Settings live only beside their file. Returns a copy, or nothing when no
// setting is left, so projects without grooms never gain the property.
export function checkedGrooms(grooms,attachments={}){
  if(grooms==null)return
  const invalid=()=>Error('Invalid imported groom settings')
  if(!plain(grooms))throw invalid()
  const result={}
  for(const [slot,settings] of Object.entries(grooms)){
    if(!Object.hasOwn(groomSlots,slot)||!plain(settings))throw invalid()
    for(const [key,value] of Object.entries(settings))
      if(!Object.hasOwn(checks,key)||!checks[key](value))throw invalid()
    if(attachments[groomSlots[slot]])result[slot]=structuredClone(settings)
  }
  if(Object.keys(result).length)return result
}

export function removeGroom(state){
  delete state.attachments[groomSlots.hair]
  delete state.attachments[groomSkin]
  delete state.look.grooms
}

// Whether headwear hides imported hair. A preview look already carries the
// beanie flag, so read it before the items.
export function hairCovered(look,items=[]){
  if(look.clothing===false)return false
  if(look.head&&look.head!=='none')return true
  return !!(look.hairCover??underLayer(look,items).hairCover)
}

// Whether the look asks for the Anime face rig. Its head has no imported hair.
export const animeFaceRig=look=>look.renderStyle==='anime'&&look.animeFace===true&&look.shade==='studio'

// Why the chosen hair is not on screen, or an empty string.
export function hairNotice({look,attachments,wardrobe}){
  const imported=attachments[groomSlots.hair]
  if(look.hair==='none'&&!imported)return ''
  if(hairCovered(look,imported?wardrobe?.items:[]))return 'Headwear covers this hairstyle. Remove it in Clothing.'
  if(look.showHair===false)return 'Check Show hair above the viewport to see this hairstyle.'
  if(look.shade==='wire')return 'Switch out of Wire to preview hair.'
  return imported&&animeFaceRig(look)?'The Anime face rig hides imported hair. Turn off Anime face rig to see it.':''
}

// Why an export has to stop, or null. A model file never has the strands, so
// with visible hair it would be bald without saying so. Hair which is switched
// off or under headwear is left out as it looks. An unknown kind stops too.
export function groomExportBlock(state,kind){
  if(bodyOnly.has(kind)||!state?.attachments?.[groomSlots.hair])return null
  if(state.look.showHair===false||hairCovered(state.look,state.wardrobe?.items))return null
  return groomExportMessage
}
