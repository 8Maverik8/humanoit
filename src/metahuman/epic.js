// Maps and hairstyles made from Epic's assets stay with the user who has Unreal.
// This block of exports is temporary, until it is settled which exports may hold
// them.
import {groomSlots} from '../hair-studio/groom/project.js'

const slot=/^(mapEye|mapMouth|mapMicro)|^map\w*(MicroMask|Shade)$/
const strands=Object.values(groomSlots)
const always=['assembly']
// A voice take is a GLB of the face, with its mouth, eyes and skin.
const withMaps=['glb','obj','animation','game','maps','faceMaps','voice']
// Strands are geometry or curves of these, whatever the maps are set to. A file
// saved before the epic mark has none and its origin is unknown, so any
// imported strands count.
const withStrands=['assembly','glb','obj','animation','game','faceCurves','voice']
const message=what=>'This character uses '+what+' of your Unreal Engine. Exporting them is not available yet. '+
  'Save the editable project instead.'

// Why this kind of export is not possible, or nothing when it is.
export function epicExportBlock(state,kind){
  const files=Object.entries(state.attachments??{}).filter(([,file])=>file)
  if(withStrands.includes(kind)&&files.some(([key,file])=>strands.includes(key)))
    return message('hairstyles')
  const marked=files.some(([key,file])=>!strands.includes(key)&&(file.epic===true||slot.test(key)))
  if(marked&&(always.includes(kind)||withMaps.includes(kind)&&state.look?.textureOverrides===true))
    return message('maps')
}
