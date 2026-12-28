// The saved form of imported grooms. Keep this module free of three.js:
// storage, reset, the panel and export checks all read it.
import {underLayer} from '../../clothing/definitions.js'

export const groomSlots={hair:'groomHair',brows:'groomBrows',lashes:'groomLashes'}
// The reference skin shared by them. Not a slot: it has no settings or panel.
export const groomSkin='groomSkin'

export const groomExportMessage='Imported brows and lashes can’t be exported as curves yet. Export GLB instead, or remove them in Hair.'

const plain=x=>x!=null&&typeof x==='object'&&!Array.isArray(x)
const within=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max
// One value for strand seed 0 and one for 1, in either order.
const pair=(v,min,max)=>Array.isArray(v)&&v.length===2&&within(v[0],min,max)&&within(v[1],min,max)
const checks={
  width:v=>within(v,10,300),
  color:v=>v===null||typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v),
  roughness:v=>pair(v,5,100),
  specular:v=>pair(v,0,100),
  shadow:v=>within(v,0,200)
}

// How long and how many the strands of hair are drawn, in percent of the file.
// Brows and lashes have neither.
export const hairShape={length:[20,100],density:[50,200]}

// Settings live only beside their file. Returns a copy, or nothing when no
// setting is left, so projects without grooms never gain the property.
export function checkedGrooms(grooms,attachments={}){
  if(grooms==null)return
  const invalid=()=>Error('Invalid imported groom settings')
  if(!plain(grooms))throw invalid()
  const result={}
  for(const [slot,settings] of Object.entries(grooms)){
    if(!Object.hasOwn(groomSlots,slot)||!plain(settings))throw invalid()
    for(const [key,value] of Object.entries(settings)){
      const range=slot==='hair'&&Object.hasOwn(hairShape,key)&&hairShape[key]
      if(range?!within(value,...range):!Object.hasOwn(checks,key)||!checks[key](value))throw invalid()
    }
    if(attachments[groomSlots[slot]])result[slot]=structuredClone(settings)
  }
  if(Object.keys(result).length)return result
}

export function removeGroom(state,slot){
  delete state.attachments[groomSlots[slot]]
  const {[slot]:removed,...rest}=state.look.grooms??{}
  if(Object.keys(rest).length)state.look.grooms=rest
  else delete state.look.grooms
}

// Whether headwear hides imported hair. A preview look already carries the
// beanie flag. underLayer drops it, so read the look before the items.
export function hairCovered(look,items=[]){
  if(look.clothing===false)return false
  if(look.head&&look.head!=='none')return true
  return !!(look.hairCover??underLayer(look,items).hairCover)
}

// Why an export has to stop, or null. Geometry carries imported strands, but
// the facial hair curves are written from the native brows and lashes only.
export function groomExportBlock(state,kind){
  if(state?.engine!=='epic'||kind!=='faceCurves')return null
  const {attachments={}}=state
  return attachments[groomSlots.brows]||attachments[groomSlots.lashes]?groomExportMessage:null
}
