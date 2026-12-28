// Builds a new neutral project from a MetaHuman package, in two steps. The first
// reads the package and can run in a Worker. The second needs the body runtime
// and a way to save files, which the caller gives.
import {readMetaHuman} from './read.js'
import {convertBody,convertFace} from './convert.js'
import {readEyes,eyePatterns} from './look.js'
import {atlasSize,eyeLayout} from './epic-eyes.js'
import {skinLook} from './epic-skin.js'
import {toneWanted} from './epic-body.js'
import {sourceRecord} from './source.js'
import {readBodyState,readFaceState} from '../state/binary.js'
import {faceSettings} from '../head/catalog.js'
import {linearPng} from '../platform/linear-png.js'

const maxRows=200,maxText=300,maxReport=1e5
// What the editor accepts for one texture.
const minSide=32,maxSide=8192,maxPixels=4096*4096*2,maxMap=40e6
// Texture slots of the character with a place in the project.
export const mapSlots={Basecolor:'mapFaceBaseColor',Normal:'mapFaceNormal',
  Body_Basecolor:'mapBodyBaseColor',Body_Normal:'mapBodyNormal'}
// Kept in the original layout for a later skin material, not drawn yet.
export const cavitySlots={Cavity:'metahumanCavityFace',Body_Cavity:'metahumanCavityBody'}
// Evaluation settings with an equivalent: [setting, head field, lowest, highest].
const headSettings=[['GlobalDelta','detailScale',0,2],['HeadScale','scale',.75,1.3],['HighFrequencyDelta','hfStrength',0,2]]
// Settings groups which are named in the report on their own.
const settingGroups={SkinSettings:['skin tone and material','Humanoit has no matching skin material.'],
  MakeupSettings:['makeup']}
const editorData=/^(ViewportSettings|Thumbnail|InternalCollection|Preview|Synthesized.*Info$)/
const textureSettings=['bEnableTextureOverrides','TextureOverrides','TextureMaterialOverrides','FaceTextureIndex']
const dropped='Not carried over by this import.',invalid='The value is not valid.'
// Local paths do not belong in a saved project. Engine paths stay.
const localPath=/(\bfile:(?=\S)|\\\\|\b[A-Za-z]:[\\/]|(?<![\w/.-])(~[\w.-]*\/|\/(Users|home|root|data|srv|Volumes|private|tmp|var|opt|mnt|Applications|Library)(?![\w.-]))|(?<![\w/\\.-])([\w.-]+[\\/])*(Users|home)[\\/])[^'"\n]*/g
const clean=v=>String(v).replace(localPath,'[local path]').slice(0,maxText)
const row=(part,read,use,source,reason,deviation)=>({part,read,use,source,reason,deviation})
const object=v=>v!==null&&typeof v==='object'?v:{}
const filled=v=>v!==undefined&&v!==null&&v!==''&&(typeof v!=='object'||Object.keys(v).length>0)
// Fields of the skin settings which are named when the file has them.
const skinExtras=[['Freckles',/freckle/i],['Accents',/accent/i]]
// Whether such a field sets anything: at some depth a value other than zero,
// false, an empty string or the name None.
const sets=v=>typeof v==='string'?!/^$|(^|::)None$/.test(v)
  :v!==null&&typeof v==='object'?Object.values(v).some(sets):!!v||Number.isNaN(v)
const short=x=>+x.toFixed(3)

// One or more rows which together hold the whole list.
function listRows(part,items){
  const rows=[]
  let text=''
  const flush=()=>{if(text)rows.push(row(part,'read','not-applied','character','Not carried over: '+text+'.'));text=''}
  for(const item of items){
    if(text.length+item.length>maxText-30)flush()
    text+=(text?', ':'')+item
  }
  flush()
  return rows
}

// The report is stored in the project, so it is limited in rows and in bytes.
function finish(result,rows){
  const list=rows.map(item=>Object.fromEntries(Object.entries(item).filter(([,v])=>v).map(([k,v])=>[k,clean(v)])))
  const head={version:1,name:clean(result.name),engineVersion:clean(result.engineVersion)}
  let kept=list.length>maxRows?maxRows-1:list.length
  const cut=()=>({...head,rows:kept===list.length?list:[...list.slice(0,kept),
    {part:'report',read:'read',use:'not-applied',reason:list.length-kept+' more rows were left out.'}]})
  let report=cut()
  while(new TextEncoder().encode(JSON.stringify(report)).length>maxReport){kept--;report=cut()}
  return report
}

function stop(result,reason){
  const error=Error(clean('Cannot import this character. '+reason))
  error.report=finish(result,result.report.map(item=>({...item,use:'not-applied'})))
  throw error
}

// Why the editor would not open a map of this size.
const unfit=(width,height)=>Math.min(width,height)<minSide||Math.max(width,height)>maxSide||width*height>maxPixels
  ?'The map size is outside what the editor accepts: 32 px to 8K, up to 32 megapixels.':undefined

// Decoded RGBA pixels as a PNG the editor can store.
function mapPng({data,width,height}){
  const refused=unfit(width,height)
  if(refused)return {refused}
  const rgb=new Uint8Array(width*height*3)
  let alpha=false
  for(let i=0,j=0;i<data.length;i+=4){
    rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2]
    if(data[i+3]!==255)alpha=true
  }
  return {bytes:linearPng(rgb,width,height,3),width,height,alpha}
}

// The maps are stored in the original MetaHuman layout. Opening the project
// moves them with migrateTextureMaps, which needs this template on native bodies.
async function canPlaceMaps(body){
  if(!body.nativeOnly)return true
  try{
    const {nativeTemplates}=await import('../character/components.js')
    if(nativeTemplates)await (await import('../character/compatibility.js')).converted('layout-combined')
    else await (await import('../conform/topology.js')).layout('combined')
    return true
  }catch{return false}
}

async function editorTools(){
  const [{project},{encodeBody},{residuals,savedTargets}]=await Promise.all([
    import('../app/models.js'),import('../state/body.js'),import('../presets/epic.js')])
  return {project,encodeBody,residuals,savedTargets,canPlaceMaps}
}

// head receives the values for the project. factor is the detail scale of the
// face state, reliefs the number of surface reliefs of this editor.
function headRows(settings,head,factor,reliefs){
  const values=object(settings.FaceEvaluationSettings),rows=[]
  for(const [key,field,low,high] of headSettings){
    // The package omits settings which are at the engine default.
    const given=values[key]!==undefined,value=values[key]??1,valid=Number.isFinite(value),changes=[]
    head[field]=valid?Math.min(high,Math.max(low,value)):1
    if(valid&&Math.abs(head[field]-value)>1e-6)changes.push('Changed from '+value+' to '+head[field]+'.')
    if(field==='detailScale'&&Math.abs(factor-head[field])>1e-6)changes.push('The face state had '+short(factor)+'.')
    if(given||changes.length)rows.push(row(key,given?'read':'absent',!valid?'not-applied':given?'applied':'replaced',
      'settings',valid?undefined:invalid,changes.join(' ')||undefined))
  }
  const index=object(object(settings.SkinSettings).Skin).FaceTextureIndex,wanted=index??0
  const reason=!Number.isInteger(wanted)||wanted<0?invalid:!head.hfStrength?'The surface relief is switched off.'
    :wanted>=reliefs?'This surface relief is not available.':undefined
  head.hfVariant=reason?0:wanted+1
  rows.push(row('FaceTextureIndex',index===undefined?'absent':'read',reason?'not-applied':'applied','settings',
    reason??(index===undefined?'The file has no value. The engine default 0 is used.':undefined)))
  const used=new Set(headSettings.map(x=>x[0]))
  const rest=Object.keys(values).filter(key=>!used.has(key)),data=[]
  for(const [key,value] of Object.entries(settings)){
    // The eyes have their own rows, see look.js.
    if(key==='FaceEvaluationSettings'||key==='EyesSettings')continue
    // Named on their own. Their values are not read.
    const teeth=key==='HeadModelSettings'?object(value).Teeth:undefined
    if(filled(teeth)&&typeof teeth==='object'&&!Array.isArray(teeth)){
      rows.push(row('teeth settings','read','not-applied','settings',
        'The file has its own settings of the teeth and gums. They are not used.'))
      if(Object.keys(value).length===1)continue
    }
    if(key==='SkinSettings')for(const [part,name] of skinExtras)
      if(Object.entries(object(value)).some(([field,given])=>name.test(field)&&sets(given)))
        rows.push(row(part,'read','not-applied','settings','The file has settings for it. They are not used.'))
    if(editorData.test(key))data.push(key)
    else if(!Object.hasOwn(settingGroups,key))rest.push(key)
    else if(key==='MakeupSettings'?sets(value):Object.keys(object(value)).some(name=>!textureSettings.includes(name))){
      const [part,reason=dropped]=settingGroups[key]
      rows.push(row(part,'read','not-applied','settings',reason))
    }
  }
  if(data.length)rows.push(row('editor data','read','not-applied','settings',dropped))
  return [...rows,...listRows('other settings',rest)]
}

function bodyRows(data){
  if(data.version!==5)return []
  const rows=[
    row('body controls','read','replaced','character',
      'The '+data.gui.length+' controls of model '+data.model+' have no known mapping. New controls were estimated from the surface.'),
    row('body offsets','read','replaced','character','Recalculated for this editor. The surface and joints are unchanged.'),
    row('body surface offset scale','read','not-applied','character','Value '+data.scale+'.'),
    row('body floor offset','read','replaced','character','Grounding is on. The file had it '+(data.floor?'on.':'off.')),
    row('body joint axes','absent','replaced','template','The file has none.'),
    row('body translation','read','not-applied','character',
      'Already part of the surface: '+Array.from(data.translation,short).join(', ')+' cm.')
  ]
  if(data.type!==18)rows.push(row('body type','read','replaced','character','Type '+data.type+' is stored as a parametric body.'))
  return [...rows,...listRows('body measurements',data.targets.map(([name,value])=>name+' '+short(value)))]
}

const noPlace=slot=>slot.startsWith('Chest_')?dropped:'Humanoit has no place for this map.'
const cavityKept='Kept for the skin material. Not used yet.'

// Stores the eye maps of the user's Unreal and sets the eyes of the project to
// use them. eyes is the eye group of readLook, layout and size belong to it.
async function placeEyes(state,{eyes,layout,size},save){
  const names={palette:'mapEyePalette',mask:'mapEyeMask',normal:'mapEyeNormal',
    sclera:'mapEyeSclera',veins:'mapEyeVeins'}
  // The ids of the maps are those of the stored files.
  const ids={}
  for(const [key,target] of Object.entries(names)){
    const {bytes,name,width,height}=eyes.textures[key]
    state.attachments[target]=await save(bytes,name,{width,height,chart:'petite-v1',epic:true,
      ...(key==='sclera'||key==='veins')&&{source:true}})
    ids[key]=state.attachments[target].id
  }
  const {pattern,values}=eyes,materials=state.look.creatorMaterials
  state.look={...state.look,eyeMaps:{pattern,ids,values,size,layout},textureOverrides:true,shade:'studio',
    creatorMaterials:{...materials,enabled:true,inherit:true,lod:'LOD0',items:{...materials?.items,...eyes.items}}}
}

const mark=checked=>checked==='file'?'checked 5.9 files':checked==='pixels'?'pixels match engine version 5.9'
  :'not compared with engine version 5.9'

// The entry of the report about a group of the shared assets, after they were
// asked. made is the group when it was applied, otherwise failure says why not.
function groupReport(item,made,failure,applied){
  if(!made)return failure?{...item,reason:failure}:item
  return {part:item.part,read:'read',use:'applied',source:'your Unreal Engine',...applied}
}
const eyeReport=(item,eyes,failure)=>groupReport(item,eyes,failure,eyes&&{
  reason:'The iris, sclera and veins maps, their numbers and the eye shell come from your MetaHuman folder.',
  deviation:mark(eyes.checked)})
const mouthReport=(item,mouth,failure)=>groupReport(item,mouth,failure,mouth&&{
  reason:'The teeth, gums and tongue maps are baked from your MetaHuman folder.',
  deviation:mark(mouth.checked)+'; occlusion is baked in, there is no scattering and no depth offset'})

// Puts the colour maps made from the skin tone among the maps of the project,
// both or none. made: the body colour group of readLook, failure: why there is
// none. Returns why nothing was put there.
function placeTone(maps,made,failure){
  const face=maps.findIndex(map=>map.slot==='Basecolor')
  if(face<0)return 'The face color map is not carried over.'
  if(!made)return failure??'The MetaHuman shared assets were not read.'
  const reason=Object.values(made.maps).map(png=>unfit(png.width,png.height)??
    (png.bytes.length>maxMap?'The map file is larger than the editor accepts.':undefined)).find(Boolean)
  if(reason)return reason
  // What the report says about the map of the face still holds for the new one.
  const {image:{name},png:{alpha,deviation}}=maps[face]
  maps[face]={slot:'Basecolor',target:'mapFaceBaseColor',image:{name},png:{...made.maps.face,alpha,deviation},epic:true}
  maps.push({slot:'Body_Basecolor',target:'mapBodyBaseColor',image:{name:'body-color'},png:made.maps.body,epic:true})
}

// Says in the rows of the reader how the body colour was made, or why it was
// not. parts are the parts of the rows before they were rewritten.
function toneRows(rows,parts,made,failure){
  const at=part=>parts.findLastIndex(item=>item.part===part)
  const body=at('Body_Basecolor')
  if(body<0)return
  if(failure){
    rows[body]={...rows[body],use:'not-applied',reason:'The body color was not made from the skin tone: '+failure}
    return
  }
  const map=(from,part)=>from==='file'?'the '+part+' color map of the file'
    :'the '+made.version+' '+part+' color map of your MetaHuman folder'
  // A map of the body which is there but was not read keeps its reason here.
  const {read,reason,deviation}=rows[body]
  const lost=read==='unread'&&reason&&'the body color map of the file was not read: '+reason
  const relief=rows.some(item=>item.part==='Body_Normal'&&item.use==='applied')
  rows[body]=row('Body_Basecolor','read','applied','your Unreal Engine',
    'Color: '+map(made.from.body,'body')+'. Lower face: '+map(made.from.chest,'chest')+
      '. Skin tone: numbers of '+made.numbers+'.',
    [deviation,lost,'not compared with a second character; '+(relief?'the tint of the palms and nails is not added'
      :'the body relief and the tint of the palms and nails are not added')].filter(Boolean).join('; '))
  const face=parts.findIndex(item=>item.part==='Basecolor'&&item.use==='applied')
  if(face>=0)rows[face]={...rows[face],
    deviation:[rows[face].deviation,'the lower part takes the chest tone of the skin'].filter(Boolean).join('; ')}
  const chest=at('Chest_Basecolor')
  if(made.from.chest==='file'&&chest>=0)
    rows[chest]={...rows[chest],use:'applied',reason:'Its color is used for the lower part of the face.'}
}

// Stores the maps of the mouth and selects them.
async function placeMouth(state,{textures},save){
  const ids={}
  for(const [slot,{bytes,width,height}] of Object.entries(textures)){
    const key=slot.slice('mapMouth'.length).toLowerCase()
    state.attachments[slot]=await save(bytes,'mouth-'+key+'.png',{width,height,chart:'petite-v1',epic:true})
    ids[key]=state.attachments[slot].id
  }
  state.look={...state.look,mouthMaps:{enabled:true,ids},textureOverrides:true,shade:'studio'}
}

// The maps of the skin. The micro normal and cavity tile in Humanoit's own
// layout, the others are moved from Unreal's when the project opens.
const tiledSkin=['mapMicroNormal','mapMicroCavity']
const skinNames={mapFaceRoughness:'face-roughness',mapBodyRoughness:'body-roughness',
  mapFaceSpecular:'face-specular',mapBodySpecular:'body-specular',mapFaceMicroMask:'face-micro-mask',
  mapBodyMicroMask:'body-micro-mask',mapFaceShade:'face-shade',mapBodyShade:'body-shade',
  mapMicroNormal:'micro-normal',mapMicroCavity:'micro-cavity'}
export const movedSkinSlots=Object.keys(skinNames).filter(slot=>!tiledSkin.includes(slot))
const skinPart='skin material'
// The rows which say something only about an applied skin.
const restPart='skin material not carried over',faceCavity='face cavity',bodyCavity='body cavity'
const overridesPart='face texture skin values'

// Stores the maps of the skin and sets the slots and effects. Returns the call
// which takes all of it back.
async function placeSkin(state,{textures,slots},save){
  for(const [slot,name] of Object.entries(skinNames)){
    const {bytes,width,height}=textures[slot]
    state.attachments[slot]=await save(bytes,name+'.png',
      {width,height,epic:true,...tiledSkin.includes(slot)&&{chart:'petite-v1'}})
  }
  const before=state.look,materials=before.creatorMaterials
  state.look={...before,...skinLook,textureOverrides:true,shade:'studio',mapFaceDetail:0,
    creatorMaterials:{...materials,enabled:true,inherit:true,lod:'LOD0',items:{...materials?.items,...slots}}}
  const changed=[...Object.keys(skinLook),'creatorMaterials','textureOverrides','shade','mapFaceDetail']
  return ()=>{
    for(const slot of Object.keys(skinNames))delete state.attachments[slot]
    const look={...state.look}
    for(const key of changed)if(Object.hasOwn(before,key))look[key]=before[key]
    else delete look[key]
    state.look=look
  }
}

// The row about the values which the face texture of the file has of its own.
// reason: why they were not looked up.
function overridesRow({index,found,reason,unused}){
  const part=overridesPart
  if(index===undefined)return {part,read:'read',use:'not-applied',reason:reason+' The values of the materials are used.'}
  if(reason)return {part,read:'unread',use:'not-applied',
    reason:'The values of the face texture were not read, those of the materials are used. '+reason}
  if(!found)return {part,read:'read',use:'applied',source:'your Unreal Engine',
    reason:'Face texture index '+index+' has no values of its own, those of the materials are used.'}
  return {part,read:'read',use:'applied',source:'your Unreal Engine',
    reason:'The skin values of face texture index '+index+' come from your MetaHuman folder.',
    deviation:unused.length?'Not carried over: '+unused.join(', ')+'.':undefined}
}

// The rows about the applied skin.
function skinRows({checked,gain,cavity,cavityChosen,shade=[],overrides}){
  const source=gain.from?' The roughness multiplier '+short(gain.value)+' comes from '+gain.from+'.'
    :' The file and class-defaults.json give no roughness multiplier, so it is 1.'
  const rows=[{part:skinPart,read:'read',use:'applied',source:'your Unreal Engine',
    reason:'Roughness, specular, micro relief, color shading and the two reflection lobes come from your MetaHuman folder.'+source,
    deviation:mark(checked)},
  overridesRow(overrides),
  {part:restPart,read:'read',use:'not-applied',reason:'Wet Normal Strength, the mip adjustments, '+
    'the fade of the cavity towards the neck, the shading of the mouth cavity and the ambient occlusion '+
    'are not read. The micro relief is drawn through three projections.'},
  // What of the darkening of the color was not taken, one row each.
  ...shade.map(reason=>({part:restPart,read:'read',use:'not-applied',reason}))]
  if(!cavity.face)rows.push({part:faceCavity,read:'absent',use:'not-applied',reason:'The file has no face cavity map, none is used.'})
  if(cavityChosen)rows.push({part:bodyCavity,read:'absent',use:'replaced',source:'your Unreal Engine',
    reason:'The body cavity is chosen by Humanoit, the file does not name it.'})
  return rows
}

// decompress: see compressed.js. Returns {result, images} for
// buildMetaHumanProject, which a structured clone keeps intact. images holds the
// encoded maps under the keys of slots[slot].texture. The DNA is not returned.
// encode turns one decoded texture into {bytes, width, height, alpha,
// deviation} or {refused}.
export async function readMetaHumanProject(bytes,{decompress,encode=mapPng}={}){
  const images={}
  const result=await readMetaHuman(bytes,{decompress,onTexture:async image=>{images[image.entry]=await encode(image)}})
  delete result.dna
  return {result,images}
}

async function assemble({result,images},{body,save,tools,look}){
  if(result.cannotAssemble)stop(result,result.cannotAssemble)
  const {body:shape,face}=result.states
  if(shape.data.delta>1)stop(result,'The body delta is out of range.')
  tools??=await editorTools()
  const faceBytes=convertFace(face)
  const {symmetry,factor,markers}=readFaceState(faceBytes)
  // The editor does not open a face outside these limits.
  if(!(factor>=0&&factor<=2))stop(result,'The face detail scale is outside the supported range.')
  if(markers.length>512)stop(result,'The face has more than 512 landmarks.')
  const bodyBytes=convertBody(shape,body,tools),written=readBodyState(bodyBytes)
  const targets=written.targets.length
    ?tools.savedTargets(body,{targets:Object.fromEntries(written.targets),scale:written.scale}):{}

  const maps=[],cavities=[],unused=new Map()
  const tinted=toneWanted(result)
  for(const [slot,info] of Object.entries(result.slots)){
    if(info.source==='absent'||info.source==='unread')continue
    // A body map without a tone is never drawn as it is.
    if(tinted&&slot==='Body_Basecolor')continue
    const made=info.source==='synthesized'
    const image=made?result.synthesized[info.group]?.[slot]:result.textures[info.texture]
    const png=made?image&&{bytes:image.png,width:image.width,height:image.height}:images[info.texture]
    const target=mapSlots[slot]??cavitySlots[slot]
    const reason=!target?noPlace(slot):!image||!png?'The map was not read.':png.refused??unfit(png.width,png.height)??
      (png.bytes.length>maxMap?'The map file is larger than the editor accepts.':undefined)
    if(reason)unused.set(slot,reason)
    else if(cavitySlots[slot]){
      // The layout of the maps does not concern it.
      cavities.push({slot,target,image,png})
      unused.set(slot,cavityKept)
    }else maps.push({slot,target,image,png})
  }
  const layout=(maps.length||look?.skin||look?.bodyColour)?await tools.canPlaceMaps(body):true
  const noTemplate='The skin maps were left out. The MetaHuman texture layout is not installed.'
  if(!layout)for(const {slot} of maps.splice(0))unused.set(slot,noTemplate)
  const toneFailure=!tinted?undefined:!layout?noTemplate
    :placeTone(maps,look?.bodyColour,look?.rows.find(item=>item.part==='body colour')?.reason)
  const noLayout=look?.skin&&!layout
  const skin=layout?look?.skin:undefined

  const head={}
  // The eyes of the user's Unreal. They do not depend on the skin maps.
  let eyeLook,lookRows=look?.rows??[]
  if(look?.eyes)try{
    eyeLook={eyes:look.eyes,layout:eyeLayout(body.head.eyeSurfaces())}
  }catch(e){lookRows=[...lookRows,{part:'eyes',read:'needs-epic',use:'not-applied',reason:String(e?.message??e)}]}
  const {eyes,absent,rows:eyeRows}=readEyes(result.settings.EyesSettings,{defaults:look?.defaults,maps:eyeLook?.eyes.pattern??false})
  if(eyeLook){
    const {mask}=eyeLook.eyes.textures
    eyeLook.size=atlasSize(mask.width,[eyes.EyeLeft.Cornea.Size,eyes.EyeRight.Cornea.Size])
  }
  const eyeFailure=lookRows.find(item=>item.part==='eyes')?.reason
  const mouthFailure=lookRows.find(item=>item.part==='teeth')?.reason
  if(noLayout)lookRows=[...lookRows,{part:skinPart,read:'needs-epic',use:'not-applied',
    reason:'The MetaHuman texture layout is not installed.'}]
  const settingRows=[...headRows(result.settings,head,factor,body.head?.reliefCount??0),...eyeRows]
  const toneRow=settingGroups.SkinSettings[0]
  if(skin)for(const item of settingRows)if(item.part===toneRow)
    item.reason='Only the roughness, specular, micro relief and color shading of the skin material are carried over.'
  // The cavity maps of the package are drawn into the roughness and specular.
  if(skin)for(const {slot} of cavities)unused.delete(slot)
  const placed=new Map(maps.map(map=>[map.slot,map]))
  const applied=new Set(['face state','body state',...placed.keys(),...skin?cavities.map(c=>c.slot):[]])
  if(settingRows.some(item=>item.use==='applied'))applied.add('settings')
  // The reader says what was chosen. Only here is it known what is used.
  const read=result.report.map(item=>{
    if(item.part==='eyes')return eyeReport(item,eyeLook?.eyes,eyeFailure)
    if(item.part==='teeth')return mouthReport(item,look?.mouth,mouthFailure)
    if(unused.has(item.part))return {...item,use:'not-applied',reason:item.reason??unused.get(item.part)}
    if(item.part==='settings')return {...item,use:applied.has('settings')?'applied':'not-applied',
      reason:'Only the settings named as applied are carried over.'}
    if(item.use==='replaced')return {...item,reason:item.reason??'The override is used instead.'}
    if(item.use!=='applied')return item
    if(!applied.has(item.part))return {...item,use:'not-applied',reason:item.reason??'Not carried over.'}
    const png=placed.get(item.part)?.png
    const changes=[png?.alpha&&'alpha is not kept',png?.deviation].filter(Boolean)
    if(changes.length)return {...item,deviation:[item.deviation,...changes].filter(Boolean).join('; ')}
    return item
  })
  if(tinted)toneRows(read,result.report,look?.bodyColour,toneFailure)
  const report=finish(result,[...bodyRows(shape.data),
    row('head seat','read','applied','character',undefined,
      'The head comes from the face state. Unreal also corrects it by the body, Humanoit does not, so it can differ by a few millimetres. '+
      'The neck transition is calculated by Humanoit and can differ from Creator.'),
    ...settingRows,...lookRows.filter(item=>!['eyes','teeth','body colour'].includes(item.part)),
    ...skin?skinRows(skin):[],...read])

  const state=tools.project('neutral')
  state.name=clean(result.name.trim()).slice(0,80)||state.name
  const raw=body.native.archiveRaw(written.gui.subarray(0,444))
  state.prior=Array.from(body.fitter.fitter.fromRaw(raw))
  state.sourceRaw=Array.from(raw)
  state.bodyDelta=written.delta
  state.pose='a'
  state.targets={...targets}
  if(Object.keys(targets).length)state.solved=Array.from(raw)
  // Files which are saved before a later failure stay in the store.
  state.attachments.body=await save(bodyBytes,state.name+'.body',{format:'creator-body'})
  const faceFile=await save(faceBytes,state.name+'.face',{format:'creator-face'})
  state.attachments.face=faceFile
  state.head={...faceSettings('dna:'+faceFile.id),symmetry,...head}
  const saved=new Map()
  for(const {slot,target,image,png,epic} of maps){
    if(!saved.has(image))saved.set(image,await save(png.bytes,(image.name??slot)+'.png',
      {width:png.width,height:png.height,...epic&&{epic}}))
    state.attachments[target]=saved.get(image)
  }
  if(maps.length)state.look={...state.look,textureOverrides:true,shade:'studio',mapFaceDetail:0}
  // Unreal stores normal maps in the DirectX convention.
  if(maps.some(map=>map.target.endsWith('Normal')))state.look.textureDirectX=true
  if(eyes)state.look={...state.look,creatorEyes:eyes,eyeSource:'creator'}
  if(eyeLook)await placeEyes(state,eyeLook,save)
  if(look?.mouth)await placeMouth(state,look.mouth,save)
  const takeBack=skin&&await placeSkin(state,skin,save)
  // Unreal stores normal maps in the DirectX convention.
  if(look?.mouth||skin)state.look.textureDirectX=true
  for(const {slot,target,image,png} of cavities){
    state.attachments[target]=await save(png.bytes,(image.name??slot)+'.png',
      {width:png.width,height:png.height,format:'metahuman-cavity'})
  }
  if(Object.keys(result.pictures??{}).length)report.pictures=result.pictures
  state.metahumanReport=report
  const source=sourceRecord(result,{patterns:eyePatterns(result.settings.EyesSettings),absentEyes:absent,
    eyes:eyeLook?.eyes,mouth:look?.mouth,skin})
  if(source)state.metahumanSource=source
  if(!skin)return {state,report}
  // The move of the skin maps can fail after the project is built.
  const withoutSkin=()=>{
    takeBack()
    const unused={state:'not-applied',checked:false}
    if(state.metahumanSource)state.metahumanSource.look.skin=unused
    // These rows describe the skin which is no longer there.
    report.rows=report.rows.filter(item=>![overridesPart,restPart,faceCavity,bodyCavity].includes(item.part))
    for(const item of report.rows){
      if(item.part===toneRow)item.reason=settingGroups.SkinSettings[1]
      else if(item.part===skinPart){
        item.use='not-applied'
        item.reason='The maps could not be converted.'
        delete item.source
        delete item.deviation
      }else if(cavities.some(c=>c.slot===item.part)&&item.use==='applied'){
        item.use='not-applied'
        item.reason=cavityKept
      }
    }
  }
  return {state,report,withoutSkin}
}

// read: the {result, images} of readMetaHumanProject. body: the Creator body
// runtime. save(bytes, name, metadata) returns an attachment reference. tools
// replaces the runtime functions. look: the result of readLook, what the
// user's Unreal adds. Returns {state, report}. An error carries the report of
// what was read.
export async function buildMetaHumanProject(read,{body,save,tools,look}){
  try{return await assemble(read,{body,save,tools,look})}
  catch(e){
    if(e?.report)throw e
    stop(read.result,e?.message??e)
  }
}
