import {nightDesigns} from './night.js'
import {includedAccessories,conflicts,displaces,layerSlot,layerType} from './definitions.js'
import {starter} from '../content/starter.js'
import {addGarment,createGarment,createWardrobe,editRegion,moveGarment,placeNewLayer,setFabric} from './wardrobe.js'
import {sewnPreset,sewnRegions} from './sewn-presets.js'
import {applySheerKnit} from './stocking-material.js'
import {dyeNightTights} from './night-hosiery.js'
import {applyKnifePleats} from './pleated-skirt.js'

// Fit each preset to its wearer with fresh garment IDs and drape.
export function accessoryPresets(pack){
  return pack.designs.map(design=>({
    id:design.id,type:pack===includedAccessories?design.id:'accessory',name:design.name,
    accessory:{packageId:pack.id,version:pack.version,design}
  }))
}
const jewelryPresets=accessoryPresets(includedAccessories)
export const garmentPresets=[...starter.garments,...jewelryPresets]
// Keep old outfits and Reset working without a second card for the same knit.
const findPreset=id=>garmentPresets.find(p=>p.id===(id==='knitTuck'?'knitCrew':id))

export function wearAccessorySet(state,pack){
  // Stage the additions together so a full wardrobe cannot leave a partial set.
  const wardrobe=state.wardrobe??createWardrobe()
  const next={look:{...state.look},wardrobe:{...wardrobe,items:wardrobe.items.slice()}}
  for(const preset of accessoryPresets(pack).reverse())addAccessory(next,preset)
  state.wardrobe=next.wardrobe
  Object.assign(state.look,next.look)
}
export const wearSilverSet=state=>wearAccessorySet(state,includedAccessories)

export function addAccessory(state,preset){
  const item=addGarment(state.wardrobe??=createWardrobe(),preset.type,{accessory:preset.accessory})
  state.look.clothing=true
  state.look.shade='studio'
  return item
}
const alternatives={
  sweater:['sandTop','dressShirt'],pleats:['sandShorts'],
  // Fitted coats are cut close to the skin and leave no room for loose cloth.
  dressShirt:['sandTop','sweater','jacket','motoJacket','checkShirt'],motoJacket:['dressShirt'],checkShirt:['dressShirt'],
  sandTop:['sandTop','sweater','jacket','dressShirt'],sandShorts:['sandShorts','skirt']
}

function hideUnder(items,item,kind){
  for(const other of items){
    const name=layerType(other)===other.type?other.type:other.preset
    if(other!==item&&(alternatives[kind]?.includes(name)||conflicts(layerType(item),layerType(other))||displaces(item,other)))
      other.visible=false
  }
}

function showStudio(look,kind,preset){
  look.clothing=true
  look.shade='studio'
  if(kind==='tights')look.stockings=0
  if(kind==='pleats'||preset.slot==='bottom'||preset.slot==='dress')look.skirt=false
}

// The layer a Library card stands for: a visible one first, else the outermost.
export function wornPreset(wardrobe,kind){
  const preset=findPreset(kind)
  if(!preset)return
  const worn=wardrobe?.items.filter(i=>i.type===preset.type&&findPreset(i.preset??i.type)?.id===preset.id)??[]
  return worn.find(i=>i.visible)??worn[0]
}

// Wearing a piece again keeps its layer, edits and place in the stack.
export function wearGarmentPreset(state,kind,wearer){
  const item=wornPreset(state.wardrobe,kind)
  if(!item)return addGarmentPreset(state,kind,wearer)
  if(!item.visible){
    item.visible=true
    if(!wearer?.stack)hideUnder(state.wardrobe.items,item,kind)
  }
  state.wardrobe.selected=item.id
  showStudio(state.look,kind,findPreset(kind))
  return item
}

export function addClassicTrousers(s,pattern){
  const wardrobe=s.wardrobe??=createWardrobe()
  const current=wardrobe.items.find(i=>i.visible&&i.baseCoverage==='bottom')
  const material=current?.regions.suiting?.material??current?.regions.whole?.material??
    {shader:'fineWoven',color:'#38383a',roughness:.81}
  const physical={weight:260,bend:62,warp:94,weft:90,shear:70,damping:43}
  const added=addGarment(wardrobe,'custom',{name:'Classic trousers',baseCoverage:'bottom',pattern,regions:{whole:{material,physical}}})
  // Keep the waistband under both the shirt and its outer jacket.
  const top=wardrobe.items.findLastIndex(i=>i.visible&&(i.pattern?.shirt||i.pattern?.jacket))
  if(top>0)moveGarment(wardrobe,added.id,top)
  // The starter shorts and fitted bottoms use a slot instead of baseCoverage.
  for(const item of wardrobe.items){
    if(item!==added&&item.visible&&(item.baseCoverage==='bottom'||layerSlot(item)==='bottom'))item.visible=false
  }
  s.look.skirt=false
  return added
}

export function addGarmentPreset(state,kind,wearer){
  const preset=findPreset(kind)
  if(!preset)throw Error('Choose a valid garment preset.')
  if(preset.accessory)return addAccessory(state,preset)
  const w=state.wardrobe??=createWardrobe()
  // Keep the starter pieces as editable alternatives when changing looks.
  const item=addGarment(w,preset.type,preset.sewn?sewnPreset(preset,wearer):{name:preset.name,preset:kind})
  if(!wearer?.stack)hideUnder(w.items,item,kind)
  showStudio(state.look,kind,preset)
  configure(item,kind)
  if(kind==='lockChain'&&w.items.some(i=>i.type==='tourTee'&&i.visible))item.regions.whole.fit.offset=40
  if(kind==='crossChain'&&w.items.some(i=>i.type==='laceTie'&&i.visible))Object.assign(item.regions.whole.fit,{offset:0,fine:true})
  placeNewLayer(w,item)
  return item
}

// Stage a complete look independently so a failed addition cannot alter a project.
export function makeLook({ids},body){
  const state={look:{},wardrobe:createWardrobe()}
  for(const id of ids)addGarmentPreset(state,id)
  for(const item of state.wardrobe.items){
    if(item.preset==='tights')dyeNightTights(item,ids,body)
    if(item.type==='crossChain'&&ids.includes('laceTie'))Object.assign(item.regions.whole.fit,{offset:0,fine:true})
    if(item.type==='lockChain'&&ids.includes('tourTee'))item.regions.whole.fit.offset=40
  }
  return state.wardrobe
}

function configure(item,kind,knitVersion=2){
  if(kind==='knitTuck')item.regions.whole.fit.height=100
  else if(kind==='plaidInk')nightDesigns.plaidMini.inkPlaid(item)
  else if(kind==='garter'){
    setFabric(item,'whole','satin')
    editRegion(item,'whole','material','shader','woven')
    editRegion(item,'whole','material','color','#b1b2b0')
    const {band,bow}=item.regions
    band.fit.height=100
    Object.assign(band.contact,{width:16,ratio:78,stiffness:105,depth:1.5,bulge:65})
    Object.assign(bow.fit,{fan:true,turn:10})
    item.region='whole'
  }else if(kind==='tights'){
    item.damageProfile='staged'
    applySheerKnit(item,knitVersion)
    item.regions.band.fit.highTop=true
    item.regions.band.contact.enabled=false
    item.region='leg'
  }else if(kind==='pleats'){
    applyKnifePleats(item)
    editRegion(item,'whole','material','color','#6d8356')
    editRegion(item,'whole','material','weaveTiling',14.5)
  }
}

// Keep Reset tied to the design after renaming, duplicating or reopening it.
// Legacy garments without a preset still use their original template defaults.
export function presetRegions(item){
  if(item.accessory)return createGarment(item.type,{id:item.id,accessory:item.accessory}).regions
  const preset=findPreset(item.preset)
  if(preset?.type!==item.type)return
  if(preset.sewn)return item.pattern&&sewnRegions(item)
  const base=createGarment(item.type,{id:item.id})
  // A reset retains each region's chosen response, including legacy tights.
  configure(base,item.preset,key=>item.regions[key].material.knitVersion??1)
  return base.regions
}
