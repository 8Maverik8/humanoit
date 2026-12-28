// The numbers of the MetaHuman eye settings as the Creator eyes of a project,
// with the report rows about them. Field names, ranges and the values which
// stand in for missing ones are those of the editor.
import {eyeLimits,eyeReset,eyeGroups,checkedPair} from '../portrait/creator-eyes.js'

const sides=['EyeLeft','EyeRight']
const maxText=300
const pattern='Iris.IrisPattern',custom='Sclera.bUseCustomTint'
// A field of Humanoit which the MetaHuman file does not have.
const own='Iris.Relief'
const unreal='Epic keeps these defaults in Unreal\'s code, not in its files. '
// The file of class defaults which the user may write.
const classFile='class-defaults.json'
const channels=['R','G','B','A']

const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const fields=eyeGroups.flatMap(group=>Object.keys(eyeReset[group]).map(key=>[group,key,group+'.'+key]))
const round=v=>+v.toPrecision(6)

// Whether the editor accepts this value in this field.
function accepted(group,key,value){
  const eye={...eyeReset,[group]:{...eyeReset[group],[key]:value}}
  try{checkedPair({EyeLeft:eye,EyeRight:eye})}catch{return false}
  return true
}

// {value} in the form of the editor, with from when it was limited to the range,
// or nothing when the value is not valid.
function converted(group,key,given){
  const limits=eyeLimits[group]?.[key]
  if(limits){
    if(!Number.isFinite(given))return
    const [low,high]=limits
    // The editor itself takes a value which is this close to its range.
    return accepted(group,key,given)?{value:given}:{value:Math.min(high,Math.max(low,given)),from:given}
  }
  const original=eyeReset[group][key]
  let value=given
  if(Array.isArray(original)){
    if(!plain(given))return
    value=channels.map(c=>given[c])
  }else if(typeof original==='string'){
    if(typeof given!=='string')return
    value=given.replace(/^\w+::/,'')
  }
  if(accepted(group,key,value))return {value}
}

// Each text once, with the eye only when it is not the same for both.
function named(entries){
  const found=new Map()
  for(const [side,text] of entries){
    if(!found.has(text))found.set(text,[])
    found.get(text).push(side)
  }
  return Array.from(found,([text,on])=>on.length===1&&on[0]?on[0]+'.'+text:text)
}

// One or more rows which together name every item.
function listed(entries,lead,row){
  const rows=[]
  let text=''
  const flush=()=>{if(text)rows.push(row(lead+text+'.'));text=''}
  for(const item of named(entries)){
    if(text&&lead.length+text.length+item.length+3>maxText)flush()
    text+=(text?', ':'')+item
  }
  flush()
  return rows
}

const settingsRow=(read,use,reason,deviation)=>({part:'eye settings',read,use,source:'settings',reason,deviation})

const numeric=new Set(fields.filter(([group,key,path])=>path!==own&&eyeLimits[group]?.[key]).map(([,,path])=>path))

// The iris pattern which the settings name for each eye, without the eyes of
// which it is missing or not valid.
export function eyePatterns(input){
  const out={}
  if(!plain(input))return out
  for(const [side,key] of [['EyeLeft','left'],['EyeRight','right']]){
    const made=converted('Iris','IrisPattern',input[side]?.Iris?.IrisPattern)
    if(made)out[key]=made.value
  }
  return out
}

// input is settings.EyesSettings. defaults holds numbers of the user's class
// defaults, {"Group.field":number}, for the fields which the file leaves out.
// maps is false, or the iris pattern of the maps of the user's Unreal with which
// the eyes are drawn. An eye without a valid pattern then takes it. Returns
// {eyes, absent, rows}. eyes is a pair which the editor accepts, or undefined
// when the eyes of the project stay. absent holds the full names of the fields
// for which Unreal uses its own default, which the file does not hold.
export function readEyes(input,{defaults={},maps=false}={}){
  const everyField=()=>sides.flatMap(side=>fields.filter(([,,path])=>path!==own).map(([,,path])=>side+'.'+path))
  const badDefaults=[]
  const usable={}
  for(const [path,value] of Object.entries(defaults)){
    if(numeric.has(path)&&Number.isFinite(value))usable[path]=value
    else badDefaults.push(['',path])
  }
  const defaultRows=()=>listed(badDefaults,'Not used from '+classFile+': ',
    text=>({...settingsRow('read','not-applied',text),source:classFile}))
  // Without settings the eyes of the project stay, whatever the user's defaults say.
  if(input===undefined)return {absent:everyField(),
    rows:[settingsRow('absent','replaced',unreal+'Humanoit\'s eyes are shown.'),...defaultRows()]}
  if(!plain(input))return {absent:[],
    rows:[settingsRow('read','not-applied','The value is not valid. Humanoit\'s eyes are shown.')]}

  const absent=[],missing=[],limited=[],invalid=[],switched=[],unknown=[],given=[]
  const noPattern={absent:[],invalid:[]}
  let taken=0
  // A missing object leaves its fields missing. Another value in its place is named.
  const object=(value,side,path)=>{
    if(plain(value))return value
    if(value!==undefined)invalid.push([side,path])
    return {}
  }
  for(const key of Object.keys(input))if(!sides.includes(key))unknown.push(['',key])

  const eyes={}
  for(const side of sides){
    const eye=plain(input[side])?input[side]:{}
    if(!plain(input[side])&&input[side]!==undefined)invalid.push(['',side])
    for(const key of Object.keys(eye))if(!eyeGroups.includes(key))unknown.push([side,key])
    const groups=Object.fromEntries(eyeGroups.map(group=>[group,object(eye[group],side,group)]))
    for(const group of eyeGroups)for(const key of Object.keys(groups[group]))
      if(!Object.hasOwn(eyeReset[group],key))unknown.push([side,group+'.'+key])
    const out=eyes[side]=structuredClone(eyeReset)
    // A pattern of the file replaces it below.
    if(maps)out.Iris.IrisPattern=maps
    const read=new Set()
    for(const [group,key,path] of fields){
      if(!Object.hasOwn(groups[group],key)){
        // The tint switch follows the tint below.
        if(path===own||path===custom&&Object.hasOwn(groups.Sclera,'Tint'))continue
        absent.push(side+'.'+path)
        if(path===pattern)noPattern.absent.push(side)
        else if(Object.hasOwn(usable,path)){
          const made=converted(group,key,usable[path])
          out[group][key]=made.value
          given.push([side,path])
          if(made.from!==undefined)limited.push([side,path+' from '+round(made.from)+' to '+made.value])
        }else missing.push([side,path])
        continue
      }
      const made=converted(group,key,groups[group][key])
      if(!made){
        if(path===pattern)noPattern.invalid.push(side)
        else invalid.push([side,path])
        continue
      }
      out[group][key]=made.value
      read.add(path)
      if(path!==own)taken++
      if(made.from!==undefined)limited.push([side,path+' from '+round(made.from)+' to '+made.value])
    }
    // Unreal's tint has an effect only with this switch.
    if(read.has('Sclera.Tint')&&!out.Sclera.bUseCustomTint){
      out.Sclera.bUseCustomTint=true
      // A switch which the file has off is not taken from it.
      if(read.has(custom))taken--
      switched.push([side,custom])
    }
  }

  const total=sides.length*fields.filter(([,,path])=>path!==own).length
  const rows=[settingsRow('read',taken?'applied':'replaced',taken+' of '+total+
    ' values come from the file. The iris, sclera and veins are drawn with '+
    (maps?'the maps of your Unreal Engine.':'Humanoit\'s own maps.')),
    ...listed(given,'Not in the file, taken from your class defaults: ',
      text=>({...settingsRow('absent','applied',text),source:classFile})),
    ...defaultRows(),
    ...listed(switched,'The sclera tint of the file is used. Its switch is off or missing in the file: ',
      text=>settingsRow('read','applied',undefined,text)),
    ...listed(limited,'Changed ',text=>settingsRow('read','applied',undefined,text))]
  const irisRow=(read,on,reason)=>{
    if(on.length)rows.push({part:'iris pattern',read,use:'replaced',source:'settings',
      reason:(on.length===1?on[0]+': ':'')+reason})
  }
  // With maps the pattern may be that of the other eye, still Humanoit's choice.
  const chosen=maps?'Humanoit chose '+maps+', so the iris can differ from the one in Unreal.'
    :'Humanoit\'s '+eyeReset.Iris.IrisPattern+' is shown, so the iris is not the authored one.'
  irisRow('absent',noPattern.absent,(maps?'The file names no iris pattern. ':unreal)+chosen)
  irisRow('read',noPattern.invalid,'The value is not valid. '+chosen)
  rows.push(
    // Their own part, so that the report does not list them among the applied ones.
    ...listed(missing,unreal+classFile+' has no value for them either. Humanoit\'s values are used: ',
      text=>({...settingsRow('absent','replaced',text),part:'eye defaults'})),
    ...listed(invalid,'The value is not valid. Humanoit\'s value is used: ',text=>settingsRow('read','not-applied',text)),
    ...listed(unknown,'Not carried over: ',text=>settingsRow('read','not-applied',text)))
  return {eyes:checkedPair(eyes),absent,rows}
}
