// Which hairstyle a MetaHuman wears and how its hair looks: the wardrobe item of
// a slot, the binding it names and the colour, roughness and specular which the
// parameters of the hair material give. The parameters and the numbers of the
// material graph come from the user's files, the absorption numbers, which
// Unreal keeps in its code, from the hair section of the user's
// class-defaults.json. None of them are kept here. What is not covered gives a
// reason instead of a value.
import {readPackage,readProperties} from './uasset.js'
import {resolveInstance,assetName} from './material.js'

const slots={hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}
const content=/^\/MetaHumanCharacter\/[\w/]+\.\w+$/
// An asset of a package, at its whole engine path.
const packagePath=/^\/Game\/[^.:]+\.[^./:]+$/
const master='Materials/M_hair_v4.uasset'
// The scalar parameters which this reader uses. An override of any other one
// would change the look unseen.
const overridable=new Set(['hairMelanin','hairRedness','Desat','MelaninVariationFine','MelaninVariationRough',
  'HairRoughness','RoughnessVariation','SpecEdge','SpecFront','Spec0','Spec1','WhiteAmount','RedVariation','Ombre',
  'Highlights','Region'].map(name=>name.toLowerCase()))
const maxNotes=32,maxText=300

const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged hairstyle · '+label)}
// A reason why a value is not read.
const need=(ok,reason)=>{if(!ok)throw Error(reason)}
const clip=text=>text.length>maxText?text.slice(0,maxText-1)+'…':text
const note=(part,reason)=>({part,reason:clip(reason)})

// The object path of the binding of a wardrobe item.
export function readWardrobeItem(bytes){
  const pkg=readPackage(bytes),items=pkg.exports.filter(e=>e.cls==='MetaHumanWardrobeItem')
  check(items.length===1,'one MetaHumanWardrobeItem is expected')
  const binding=readProperties(pkg,items[0]).values.PrincipalAsset?.Asset
  check(typeof binding==='string'&&(content.test(binding)||packagePath.test(binding)),
    'the item names no binding of the shared content or of the package')
  return {binding}
}

// The path of a selected item: a text before 5.8, the Asset of a struct since.
// Anything else is returned as it is.
export const itemPath=item=>typeof item?.Asset==='string'?item.Asset:item

// Whether an element of the overridden instance parameters is a key with the
// value of a property bag. An array of another kind may hold anything.
export const changedValue=entry=>typeof entry?.key==='object'&&entry.key!==null&&typeof entry.value?.value==='number'

// Whether the key of an overridden instance parameter is that of this item.
export const overrides=(key,item)=>!key?.ParentItems?.length&&(key?.Item?.Variation??'None')==='None'&&
  itemPath(key?.Item?.PrincipalAssetOrExternalWardrobeItem)===item

const empty=v=>v===undefined||v===null||v===''||v==='None'||typeof v==='object'&&Object.values(v).every(empty)
const unselected=path=>path===undefined||path==='None'||path==='None.None'

// values and unread are those of the character instance, see readProperties.
// slot: 'hair', 'brows' or 'lashes'. folder is that of openPackage, if any.
// Returns {item}, the object path of the one wardrobe item of the slot, or
// {reason}. An item of the package also has the folder, an item with parameters
// of its own has overrides, their values by lower case name. An item which was
// changed in any other way in Unreal also has custom and a note: its shape is
// used, its material is not read.
export function groomChoice(values,unread,slot,folder){
  check(Object.hasOwn(slots,slot),'unknown slot')
  const no=reason=>({reason:clip(reason)})
  const list=values?.SlotSelections
  if(!Array.isArray(list))return no(unread.some(u=>u.path.startsWith('SlotSelections'))?
    'The choice of items was not read.':'No item is selected.')
  const chosen=list.flatMap((element,i)=>element?.Selection?.SlotName===slots[slot]&&
    !unselected(itemPath(element.Selection.SelectedItem?.PrincipalAssetOrExternalWardrobeItem))?[i]:[])
  if(chosen.length!==1)return no(chosen.length?'More than one item is selected.':'No item is selected.')
  const [index]=chosen,element=list[index],{SelectedItem,ParentItemPath}=element.Selection
  const variation=SelectedItem.Variation??'None',item=itemPath(SelectedItem.PrincipalAssetOrExternalWardrobeItem)
  if(variation!=='None')return no('The variation '+variation+' is not read.')
  const packaged=!!folder&&typeof item==='string'&&packagePath.test(item)&&item.toLowerCase().startsWith(folder)
  if(typeof item!=='string'||!content.test(item)&&!packaged)return no('The selected item is not part of the shared content.')
  if(ParentItemPath?.ParentItems?.length)return no('The selected item is part of another item, which is not read.')
  // True means that the path leads to a separate wardrobe item, otherwise it
  // leads to the asset of an item which is stored inside the character.
  if(SelectedItem.bReferencesExternalWardrobeItem!==true)
    return no('The selected item is stored inside the character, which is not read.')
  // Anything this reader does not know may change the look.
  const changed=(object,known)=>Object.entries(object).some(([key,value])=>!known.includes(key)&&!empty(value))
  const own='SlotSelections['+index+']'
  // Since 5.8 the changed parameters of an item are a list, see readProperties.
  const changes=values.OverriddenInstanceParameters,parameters={}
  let unknown=false
  for(const entry of Array.isArray(changes)?changes:[]){
    // What is not understood may change this item.
    if(!changedValue(entry)){unknown=true;continue}
    const {key,value}=entry
    if(!overrides(key,item))continue
    const name=value.param?.toLowerCase?.()
    if(!overridable.has(name)||Object.hasOwn(parameters,name)&&parameters[name]!==value.value)unknown=true
    else parameters[name]=value.value
  }
  const listed=Array.isArray(changes)?['OverriddenInstanceParameters']:[]
  const custom=unknown||changed(values,['SlotSelections','Collection',...listed])||changed(element,['Selection'])||
    changed(element.Selection,['SlotName','SelectedItem','ParentItemPath'])||
    // The last one is checked above.
    changed(SelectedItem,['Variation','PrincipalAssetOrExternalWardrobeItem','bReferencesExternalWardrobeItem'])||
    unread.some(({path})=>path.startsWith('SlotSelections[')?path.startsWith(own):!/^Collection\b/.test(path))
  const out={item,...packaged&&{folder}}
  if(custom)return {...out,custom,note:note(slot+' colour',
    'The hairstyle was customised in Unreal. Its own colour, roughness and specular are not read.')}
  return {...out,...Object.keys(parameters).length&&{overrides:parameters}}
}

// ---- numbers of the graph

const fields=['ConstA','ConstB','ConstExponent','R']
// The numbers which each function of the hair colour must hold, by expression
// and field. With any other set the graph is not the one which is computed here.
const graph={
  MF_Hair_Color:['Multiply_3.ConstB','Power_0.ConstExponent'],
  MF_RedHairBoost:['Power_2.ConstExponent'],
  MF_RGB2YCbCr:['Multiply_0.ConstA','Multiply_1.ConstA','Multiply_2.ConstA','Multiply_3.ConstB','Multiply_4.ConstB',
    'Add_2.ConstB','Add_3.ConstB'],
  MF_YCbCrAdjustments_BoostRedness:['Multiply_0.ConstB','Multiply_1.ConstB'],
  MF_YCbCr2RGB:['Multiply_0.ConstB','Multiply_1.ConstB','Multiply_2.ConstB','Multiply_3.ConstB',
    'Subtract_0.ConstB','Subtract_1.ConstB','Subtract_2.ConstB','Subtract_5.ConstB']
}

async function constants(name,load,folder){
  const file=folder+name+'.uasset',bytes=await load(file)
  need(bytes,'missing file '+file)
  const pkg=readPackage(bytes),found=new Map(),other='the numbers of '+name+' are not the expected ones'
  for(const item of pkg.exports){
    if(!item.cls.startsWith('MaterialExpression'))continue
    const {values,unread,more}=readProperties(pkg,item)
    need(!more&&!unread.some(u=>fields.includes(u.path)),other)
    for(const field of fields)
      if(typeof values[field]==='number')found.set(item.name.slice('MaterialExpression'.length)+'.'+field,values[field])
  }
  need(found.size===graph[name].length&&graph[name].every(key=>Number.isFinite(found.get(key))),other)
  return key=>found.get(key)
}

// ---- the formula

const sat=x=>Math.min(1,Math.max(0,x)),lerp=(a,b,t)=>a+(b-a)*t
// The spread of a value over the strands: seed 0.5 has the value itself.
const vary=(x,q,s)=>lerp(lerp(x**(1+q),x,sat(2*s)),x**(1/(1+q)),sat(2*s-1))
const encode=x=>Math.round(255*sat(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))

function parameters(material){
  const read=(kind,name,valid)=>{
    const found=material[kind](name)
    need(found,'the material has no parameter '+name)
    need(valid(found.value),name+' has no usable value')
    return found.value
  }
  return {
    scalar:(name,min=-Infinity,max=Infinity)=>read('scalar',name,v=>Number.isFinite(v)&&v>=min&&v<=max),
    vector:name=>read('vector',name,v=>[v?.R,v?.G,v?.B].every(x=>Number.isFinite(x)&&x>=0)),
    switch:name=>read('switch',name,v=>typeof v==='boolean')
  }
}

// Seed of a strand to its colour in sRGB bytes.
async function hairColour(material,load,folder,defaults,noDefaults){
  const p=parameters(material)
  for(const name of ['WhiteAmount','RedVariation','Ombre','Highlights','Region'])
    need(p.scalar(name)===0,name+' is used, which is not read')
  for(const name of ['ColorMask','IsHelmet','bIsHairCards'])need(!p.switch(name),name+' is on, which is not read')
  need(defaults,noDefaults??'class-defaults.json has no hair section')
  const numbers=(name,length,min=-Infinity)=>{
    need(defaults[name]!==undefined,'class-defaults.json has no hair.'+name)
    const list=[defaults[name]].flat()
    need(list.length===length&&list.every(x=>Number.isFinite(x)&&x>=min),
      'hair.'+name+' in class-defaults.json needs '+length+' usable numbers')
    return list
  }
  const eumelanin=numbers('AbsorptionEumelanin',3,0),pheomelanin=numbers('AbsorptionPheomelanin',3,0)
  const [beta]=numbers('AbsorptionRoughness',1),luma=numbers('DesaturationLuminance',3,0)
  // From the lowest power.
  const K=numbers('AbsorptionPolynomial',6).reduce((sum,c,i)=>sum+c*beta**i,0)
  need(K>0&&Number.isFinite(K),'class-defaults.json gives no usable absorption')

  const functions=name=>constants(name,load,folder)
  const hair=await functions('MF_Hair_Color'),boost=await functions('MF_RedHairBoost')
  const to=await functions('MF_RGB2YCbCr'),adjust=await functions('MF_YCbCrAdjustments_BoostRedness')
  const back=await functions('MF_YCbCr2RGB')
  const melaninPower=hair('Power_0.ConstExponent'),redPower=boost('Power_2.ConstExponent')
  need(melaninPower>0&&redPower>0,'a power of the graph is not positive')

  const melanin=p.scalar('hairMelanin',0),redness=p.scalar('hairRedness',0,1),desat=p.scalar('Desat',0,1)
  const spread=lerp(p.scalar('MelaninVariationFine',0),p.scalar('MelaninVariationRough',0),
    sat(hair('Multiply_3.ConstB')*p.scalar('HairRoughness',0)))
  const {R,G,B}=p.vector('hairDye'),dye=[R,G,B]

  const colour=seed=>{
    // EPSILON only guards the logarithm: all melanin would give an endless depth.
    const amount=vary(melanin,spread,seed)**melaninPower,depth=-Math.log(Math.max(1-sat(amount),Number.EPSILON))
    let c=dye.map((tint,k)=>Math.exp(-Math.sqrt(depth*(1-redness)*eumelanin[k]+depth*redness*pheomelanin[k]+
      (Math.log(sat(tint))/K)**2)*K))
    const Y=c.reduce((sum,x,i)=>sum+x*to('Multiply_'+i+'.ConstA'),0)
    const Cb=((c[2]-Y)*to('Multiply_3.ConstB')+to('Add_2.ConstB'))*adjust('Multiply_0.ConstB')
    const Cr=((c[0]-Y)*to('Multiply_4.ConstB')+to('Add_3.ConstB'))*adjust('Multiply_1.ConstB')
    // Each use of Cb and Cr has its own offset in the graph.
    const less=(x,i)=>x-back('Subtract_'+i+'.ConstB')
    const red=[Y+back('Multiply_0.ConstB')*less(Cr,0),
      Y-back('Multiply_2.ConstB')*less(Cb,1)-back('Multiply_1.ConstB')*less(Cr,2),
      Y+back('Multiply_3.ConstB')*less(Cb,5)]
    const share=sat(redness**redPower)
    c=c.map((x,k)=>lerp(x,sat(red[k]),share))
    const grey=c.reduce((sum,x,i)=>sum+x*luma[i],0)
    return c.map(x=>lerp(x,grey,desat))
  }
  for(const seed of [0,.5,1])need(colour(seed).every(Number.isFinite),'the numbers give no colour')
  return seed=>colour(seed).map(encode)
}

// material: the object path readGroom gives for a group, or null. load(name)
// returns the bytes of a file of the content folder, or nothing when it is not
// there; its own errors are passed on. defaults: the hair section of the user's
// class-defaults.json, if any. slot names the parts of the notes. Returns
// {colour, roughness, specular, notes}: colour(seed) gives [r,g,b] in sRGB
// bytes, roughness and specular are in the form of look.grooms. Each is null
// when it is not read. overrides is that of groomChoice. noDefaults says why
// there are no defaults, when the file of them was not looked at.
export async function readHairLook({material,load,defaults,noDefaults,slot='hair',overrides:changes={}}){
  const out={colour:null,roughness:null,specular:null,notes:[]}
  const lost=(part,reason)=>out.notes.push(note(slot+' '+part,reason))
  const sentence=e=>e.message.replace(/\.?$/,'.')
  const noColour=e=>lost('colour','The hair colour was not read: '+sentence(e)+' Humanoit\'s colour is used.')
  const noMaterial=e=>lost('material','The hair material was not read: '+sentence(e))
  let thrown
  const guarded=async name=>{
    try{return await load(name)}catch(e){throw thrown=e}
  }
  const caught=(e,report)=>{
    if(e===thrown)throw e
    report(e)
  }

  let resolved,folder
  try{
    const file=assetName(material)
    need(file,'the strands name no material of the shared content')
    resolved=await resolveInstance(file,guarded)
    const top=resolved.chain.at(-1),stem=top.toLowerCase()
    need(stem===master.toLowerCase()||top.startsWith('/')&&stem.endsWith('/m_hair_v4.uasset'),
      'its master material is not M_hair_v4')
    // The functions of the colour are beside the master material which was found.
    folder=top.slice(0,top.lastIndexOf('/')+1)
  }catch(e){
    caught(e,error=>{noColour(error);noMaterial(error)})
    return out
  }

  // A changed value of the item stands in place of that of the material.
  const changed={...resolved,scalar:name=>{
    const found=resolved.scalar(name),value=changes[name.toLowerCase()]
    return found&&value!==undefined?{...found,value}:found
  }}
  const p=parameters(changed)
  // To a tenth, within the limits of checkedGrooms.
  const pair=(name,values,min,max)=>{
    need(values.every(Number.isFinite),'the numbers give no '+name)
    const rounded=values.map(x=>Math.round(1000*x)/10),kept=rounded.map(x=>Math.min(max,Math.max(min,x)))
    if(kept.some((x,i)=>x!==rounded[i]))lost('material','The hair '+name+' was limited to '+min+'–'+max+'.')
    return kept
  }
  try{
    const roughness=p.scalar('HairRoughness',0),spread=p.scalar('RoughnessVariation',0)
    out.roughness=pair('roughness',[vary(roughness,spread,0),vary(roughness,spread,1)],5,100)
  }catch(e){caught(e,noMaterial)}
  try{
    const edge=p.scalar('SpecEdge')
    need(p.scalar('SpecFront')===edge,'SpecFront differs from SpecEdge, which is not read')
    out.specular=pair('specular',[p.scalar('Spec1')*edge,p.scalar('Spec0')*edge],0,100)
  }catch(e){caught(e,noMaterial)}
  try{out.colour=await hairColour(changed,guarded,folder,defaults,noDefaults)}catch(e){caught(e,noColour)}
  return out
}

// ---- one groom. looks holds the result of readHairLook for each group.

// The seed the renderer gives a strand, see hair-studio/groom/render.js.
export const strandSeed=i=>(Math.imul(i+1,2654435761)>>>0)/4294967296

// The colour of every point, or null unless every group has one.
export function groomColours({offsets,group},looks){
  if(!group.every(id=>looks[id]?.colour))return null
  const out=new Uint8Array(3*offsets[group.length])
  for(let s=0;s<group.length;s++){
    const colour=looks[group[s]].colour(strandSeed(s))
    for(let p=offsets[s];p<offsets[s+1];p++)out.set(colour,3*p)
  }
  return out
}

// The groups which have strands, the one with the most strands first.
function used(group){
  const strands=new Map()
  for(const id of group)strands.set(id,(strands.get(id)??0)+1)
  return [...strands.keys()].sort((a,b)=>strands.get(b)-strands.get(a)||a-b)
}

// The look whose roughness and specular stand for the whole groom.
export const mainLook=({group},looks)=>looks[used(group)[0]]??null

const shadowLimit=200
const percent=shadow=>Math.round(1000*shadow)/10

// The entry of look.grooms. look is that of mainLook, or null for a changed
// item. shadow is the one readGroom gives.
export function groomSettings(look,shadow){
  check(Number.isFinite(shadow),'no usable shadow')
  return {...look?.roughness&&{roughness:[...look.roughness]},...look?.specular&&{specular:[...look.specular]},
    shadow:Math.min(shadowLimit,Math.max(0,percent(shadow)))}
}

// Everything about a groom of readGroom which the report must say. looks is
// empty for a changed item.
export function groomNotes(groom,looks,slot){
  const out=[],seen=new Set()
  const add=(part,reason)=>{
    if(!seen.has(part+'\n'+reason))out.push(note(part,reason))
    seen.add(part+'\n'+reason)
  }
  const {negativeWidths}=groom.counts
  if(negativeWidths)add(slot+' strands',negativeWidths+' points had a negative width and were drawn with none.')
  const [main,...others]=used(groom.group)
  if(groom.hasColors&&![main,...others].every(id=>looks[id]?.colour))
    add(slot+' strands','Colours stored in the strands are not used.')
  if(percent(groom.shadow)>shadowLimit)add(slot+' material','The hair shadow was limited to '+shadowLimit+'.')
  const shine=id=>JSON.stringify([looks[id]?.roughness??null,looks[id]?.specular??null])
  if(others.some(id=>shine(id)!==shine(main)))
    add(slot+' material','The groups of this hairstyle differ. The roughness and specular of the largest one are used.')
  const largest=looks[main]?.notes??[]
  for(const {part,reason} of largest)add(part,reason)
  // What the largest group already says is not said again for a smaller one.
  for(const id of others)for(const {part,reason} of looks[id]?.notes??[])
    if(!largest.some(n=>n.part===part&&n.reason===reason))add(part,'A smaller group: '+reason)
  if(out.length<=maxNotes)return out
  return [...out.slice(0,maxNotes-1),note(slot+' strands',out.length-maxNotes+1+' more notes are not shown.')]
}
