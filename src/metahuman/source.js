// What a project keeps about the MetaHuman file it was made from, so that Epic
// assets can be added to it later. No paths of the disk, no values of Epic.
const maxBytes=16384,maxEyeFields=200
const sources=['override','synthesized','absent','unread']
const groups=['eyes','mouth','skin']
const grooms=['hair','brows','lashes']
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const slotName=/^[A-Za-z]\w{0,63}$/
const version=/^[\w.+-]{0,32}$/
const pattern=/^Iris00[1-9]$/
const eyeField=/^Eye(Left|Right)(\.[A-Za-z]{1,32}){1,2}$/
const groomPath=/^\/MetaHumanCharacter\/[\w/]+\.\w+$/

// The record with its known entries only, or nothing when it is damaged.
export function checkedSource(input){
  if(!plain(input)||input.version!==1)return
  let bad=false
  const require=ok=>{if(!ok)bad=true;return ok}
  const object=value=>require(plain(value))?value:{}
  const out={version:1}
  if(require(typeof input.engineVersion==='string'&&version.test(input.engineVersion)))out.engineVersion=input.engineVersion
  const iris=object(input.iris)
  out.iris={}
  for(const side of ['left','right'])if(iris[side]!==undefined&&require(pattern.test(iris[side])))out.iris[side]=iris[side]
  out.slots=Object.fromEntries(Object.entries(object(input.slots))
    .filter(([name,source])=>require(slotName.test(name)&&sources.includes(source))))
  if(require(typeof input.faceOverrides==='boolean'))out.faceOverrides=input.faceOverrides
  if(input.roughness!==undefined&&require(Number.isFinite(input.roughness)))out.roughness=input.roughness
  if(require(Array.isArray(input.absentEyes)&&input.absentEyes.length<=maxEyeFields&&
    input.absentEyes.every(name=>typeof name==='string'&&eyeField.test(name))))out.absentEyes=[...input.absentEyes]
  const hair=object(input.grooms)
  out.grooms={}
  for(const key of grooms)if(hair[key]!==undefined&&require(typeof hair[key]==='string'&&hair[key].length<=256&&
    groomPath.test(hair[key])))out.grooms[key]=hair[key]
  const look=object(input.look)
  out.look={}
  // The hairstyles are added after the character, so a record may lack them.
  for(const group of [...groups,...grooms.filter(key=>look[key]!==undefined)]){
    const {state,checked}=object(look[group])
    if(require(['applied','not-applied'].includes(state)&&['file','pixels',false].includes(checked)))
      out.look[group]={state,checked}
  }
  if(!bad&&new TextEncoder().encode(JSON.stringify(out)).length<=maxBytes)return out
}

// result: that of readMetaHuman. patterns and absentEyes: of the eye settings.
// eyes, mouth and skin: the groups of readLook, or nothing when not applied.
export function sourceRecord(result,{patterns,absentEyes,eyes,mouth,skin}){
  const slots=Object.fromEntries(Object.entries(result.slots).map(([name,slot])=>[name,slot.source]))
  const roughness=result.settings.SkinSettings?.Skin?.Roughness
  const unused={state:'not-applied',checked:false}
  return checkedSource({version:1,
    engineVersion:version.test(result.engineVersion??'')?result.engineVersion??'':'',
    iris:{...patterns},slots,
    faceOverrides:Object.entries(slots).some(([name,source])=>source==='override'&&!/^(Body|Chest)_/.test(name)),
    ...Number.isFinite(roughness)&&{roughness},
    absentEyes,grooms:{...result.grooms},
    look:{eyes:eyes?{state:'applied',checked:eyes.checked}:unused,
      mouth:mouth?{state:'applied',checked:mouth.checked}:unused,
      skin:skin?{state:'applied',checked:skin.checked}:unused}})
}
