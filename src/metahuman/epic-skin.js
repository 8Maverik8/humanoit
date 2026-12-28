// The skin relief and gloss of a MetaHuman from the shared assets of the user's
// Unreal: which values are taken from the materials, which combinations are
// refused, the tile of the micro relief and the maps baked in Unreal's layout,
// among them the darkening of the authored color.
// No DOM and no network. Every value of the look comes from the user's files,
// none is kept here.
import {contentName} from './material.js'
import {readPackage,readProperties,readTable} from './uasset.js'
import {paintChart} from '../character/paint-transfer.js'
import {linearPng} from '../platform/linear-png.js'

export const skinMaterials={head:'Materials/MI_Skin_Head_UI_LOD0.uasset',body:'Materials/MI_Skin_Body_MHC.uasset'}
export const skinProfile='Lookdev_UHM/Skin/Materials/SSP_skin_unified.uasset'
// The values which Unreal's editor puts over those of the materials, one row for
// each face texture index which has any.
export const skinTable='Materials/DT_SkinMaterialParameterOverrides.uasset'
const tableRow='MetaHumanCharacterSkinMaterialOverrideRow'

const regular='Lookdev_UHM/Skin/Textures/Skin_Regions/Regular/'
const regionFile=(kind,letter,suffix)=>regular+'T_region_'+kind+'_'+letter+'_'+suffix+'.uasset'
const noiseFile=suffix=>regular+'T_region_noises_'+suffix+'.uasset'
const wetFile=regular+'T_region_face_wet_default.uasset'
const bodyCavity='Optional/BodyTextures/SurfaceDetail/T_Chr0005_Body_Ca.uasset'
const shadowFile='Lookdev_UHM/Skin/Textures/Skin_Regions/T_extra_shadows.uasset'

// The zones of the region masks in the channel order R, G, B, A, as the
// material functions name their parameters.
const face={
  A:['Face Scalp','Face Auricular Main','Face Auricular Inner','Face Auricular Outer'],
  B:['Face Frontal Main','Face Frontal BetweenBrows','Face Nasal Main','Face Nasal Bridge'],
  C:['Face Nasal Creases','Face Nasal Tip','Face Nasal Nostrils','Face Nasal Holes'],
  D:['Face Oral Main','Face Oral Corners','Face Oral Mustache','Face Oral Lip Lower'],
  E:['Face Oral Lip Upper','Face Oral Inner','Face Orbital Main','Face Orbital Eyelids Lower'],
  F:['Face Orbital Eyelids Upper','Face Orbital Eyelids Edge','Face Orbital Carenculas','Face Orbital Crowsfeet'],
  G:['Face Orbital Eyebags','Face Orbital Brows','Face Temporal Main','Face Temporal Beard'],
  H:['Face Temporal Temples','Face Temporal Chin','Face Temporal Cheeks']
}
const body={
  A:['Body','Body Chest','Body Neck Main','Body Neck Throat'],
  B:['Body Neck Back','Body Arms Main','Body Arms Top','Body Hands Main'],
  C:['Body Hands Palm','Body Hands Nails','Body Legs','Body Feet Main'],
  D:['Body Feet Sole','Body Feet Nails']
}
// The masks of each tile. The head takes the face zones and the body zones of
// the neck and arms, the body all of its own.
const sets=[
  [...Object.keys(face).map(letter=>['face',letter,'1',face[letter]]),['body','A','1',body.A],['body','B','1',body.B]],
  Object.keys(body).map(letter=>['body',letter,'2',body[letter]])
]
const tileNames=['head','body']
// The head tile takes the zones where this mask is over half: the frontal main
// zone (B, red) and the temporal cheeks (H, blue).
const tileMask={B:0,H:2}

const refuse=reason=>{throw Error('The skin material is not supported: '+reason)}
const near=(a,b)=>Math.abs(a-b)<1e-6
const channelNames=['MaskA','MaskB','MaskC','MaskD']
const extra=['A Red','A Green','A Blue','A Alpha','B Red','B Green','B Blue','B Alpha']

// What the material darkens the authored color with: the tint of the cavities
// and, on the head, that of the wet parts and the shadow of the lashes. Each
// works only with its switch, and a switch which the material turns off is
// neutral as it should be. One which cannot be taken stays neutral and is
// named in skipped: it does not refuse the skin.
function shading(material,tile){
  const head=tile==='head',skipped=[]
  const skip=(name,what)=>{skipped.push(name+' of the '+tile+' '+what+'.')}
  const on=name=>{
    const found=material.switch(name)?.value
    if(found!==true&&found!==false)skip(name,'was not read')
    return found===true
  }
  const colour=name=>material.vector(name)?.value
  const grey=name=>{
    const {R,G,B}=colour(name)??{}
    if(Number.isFinite(R)&&near(R,G)&&near(R,B)&&R>=0&&R<=1)return R
    skip(name,'is not a grey from 0 to 1')
    return 1
  }
  const out={concavity:1,...head&&{wet:1,lash:0},skipped}
  if(on('Basecolor Cavity Adjustments')){
    out.concavity=grey('Basecolor Concavity Color Multiply')
    for(const part of ['Convexity','Micro Cavity']){
      const name='Basecolor '+part+' Color Multiply',found=colour(name)
      if(found&&![found.R,found.G,found.B].every(v=>near(v,1)))skip(name,'is not 1')
    }
  }
  if(!head)return out
  if(on('Use Wet'))out.wet=grey('Wet Color Multiply')
  if(on('Use Extra Shadowing')){
    const found=material.scalar('Eyelashes Shadow')?.value
    if(Number.isFinite(found)&&found>=0&&found<=1)out.lash=found
    else skip('Eyelashes Shadow','is not from 0 to 1')
  }
  return out
}

function instance(material,tile){
  const head=tile==='head'
  const value=(kind,name)=>{
    const found=material[kind](name)?.value
    if(found===undefined||found===null)refuse('the '+tile+' material has no value of '+name+'.')
    return found
  }
  const number=name=>{
    const found=value('scalar',name)
    if(!Number.isFinite(found))refuse(name+' is not a number.')
    return found
  }
  const flag=name=>material.switch(name)?.value===true
  // The multiplier of a whole map, which works only with the global adjustments on.
  const multiply=prefix=>{
    const found=number(prefix+' Global Multiply')
    if(near(found,1))return 1
    if(!(found>=0))refuse(prefix+' Global Multiply is negative.')
    if(!flag('Use Global Adjustments'))refuse(prefix+' Global Multiply is not 1 and Use Global Adjustments is off.')
    return found
  }
  for(const prefix of ['Roughness','Specular']){
    if(!near(number(prefix+' Global Multiply Post-Bake'),1))refuse(prefix+' Global Multiply Post-Bake is not 1.')
    for(const suffix of ['',' Post-Bake'])
      if(!near(number(prefix+' Global Offset'+suffix),0))refuse(prefix+' Global Offset'+suffix+' is not 0.')
    for(const name of [' Region Adjustments',' Extra Region Adjustments',' Cavity Adjustments'])
      if(!flag(prefix+name))refuse(prefix+name+' is off.')
    // The masks of these are not read.
    for(const name of extra){
      const found=material.scalar(prefix+' Extra '+name)?.value
      if(found!==undefined&&!near(found,1))refuse(prefix+' Extra '+name+' is not 1.')
    }
  }
  for(const name of ['Use Region Adjustments','Use Cavity','Use Micro Skin Details'])
    if(!flag(name))refuse(name+' is off.')
  if(flag('Use Single Channel Cavity Map'))refuse('it uses a single channel cavity map.')
  if(flag('Use Roughness Map as Base'))refuse('it takes the roughness from a map.')
  if(flag('Use Baked Material'))refuse('it uses a baked material.')
  for(const name of ['Use Face Region Masks','Use Wet'])
    if(flag(name)!==head)refuse(name+' is '+(head?'off on the head.':'on on the body.'))
  const strengths=channelNames.map(name=>number('Micro '+name+' Strength'))
  if(strengths.filter(v=>near(v,1)).length!==1||strengths.filter(v=>near(v,0)).length!==3)
    refuse('exactly one Micro Mask Strength has to be 1.')
  const textures={}
  for(const [key,name] of Object.entries({normal:'Micro Skin Details Normal',cavity:'Micro Skin Details Cavity',
    mask:'Micro Skin Details Mask'})){
    textures[key]=contentName(material.texture(name)?.value)
    if(!textures[key])refuse('it has no texture '+name+'.')
  }
  const zones=Object.values(head?face:body).flat()
  if(head)zones.push(...body.A,...body.B)
  const map=(prefix,wet)=>({
    zones:Object.fromEntries(zones.map(zone=>[zone,number(prefix+' '+zone)])),
    noise:['Low','Mid','High'].map(k=>number(prefix+' Noise '+k+' Multiply')),
    cavity:['Concavity','Convexity','Micro Cavity'].map(k=>number(prefix+' '+k+' Multiply')),
    multiply:multiply(prefix),
    ...head&&{wet:number(wet)}})
  return {roughness:map('Roughness','Wet Roughness Value'),specular:map('Specular','Wet Specular Value'),
    shade:shading(material,tile),
    tiling:number('Micro Skin Tiling'),channel:strengths.findIndex(v=>near(v,1)),textures,
    micro:{microNormal:number('Micro Skin Normal Strength'),
      microCavitySpecular:number('Micro Skin Cavity Specular Multiply'),
      // The name is misspelled in the material itself.
      microRoughness:number('Micro Skin Roughess'),
      microRulerMin:number('Ruler Min'),microRulerMax:number('Ruler Max')}}
}

// The rows of the table, by name: each a list of [parameter, value]. The names
// of other properties of a row, which are not scalar parameters, go with it.
export function skinOverrides(bytes){
  const bad=reason=>{throw Error('The table of skin overrides is not supported: '+reason)}
  const pkg=readPackage(bytes)
  const item=pkg.exports.find(e=>e.cls==='DataTable')
  if(!item)bad('the file has no data table.')
  if(readProperties(pkg,item).values.RowStruct!==tableRow)bad('its rows are of another kind.')
  const rows=new Map()
  for(const [key,{ScalarParameterValues={},...other}] of readTable(pkg,item)){
    const values=Object.entries(ScalarParameterValues)
    if(typeof ScalarParameterValues!=='object'||Array.isArray(ScalarParameterValues)||
      !values.every(([,value])=>Number.isFinite(value)))bad('a value of row '+key+' is not a number.')
    rows.set(key,{values,other:Object.keys(other)})
  }
  return rows
}

// The face texture index of the settings, the engine default 0 when they have
// none. Undefined when it is not a whole number.
export function faceTextureIndex(settings){
  const index=settings?.SkinSettings?.Skin?.FaceTextureIndex??0
  return Number.isInteger(index)?index:undefined
}

// What the bake needs of the two materials, as resolveInstance of material.js
// returns them, with the values of a row of skinOverrides over those of both.
// unused names what of the row the bake does not ask for although a material has
// another value.
export function skinNumbers(head,bodyMaterial,row){
  const over=new Map(row?.values.map(([name,value])=>[name.toLowerCase(),value])),asked=new Set()
  const overridden=material=>({...material,scalar:name=>{
    const id=name.toLowerCase()
    asked.add(id)
    return over.has(id)?{value:over.get(id)}:material.scalar(name)
  }})
  const numbers={head:instance(overridden(head),'head'),body:instance(overridden(bodyMaterial),'body')}
  if(!(numbers.head.tiling>0&&numbers.body.tiling>0))refuse('Micro Skin Tiling is not positive.')
  // One micro texture and one set of numbers serve both tiles.
  for(const key of ['normal','cavity'])if(numbers.head.textures[key]!==numbers.body.textures[key])
    refuse('the head and the body use different micro maps.')
  const same=(material,name,value)=>{
    const found=material.scalar(name)?.value
    return Number.isFinite(found)&&near(found,value)
  }
  const unused=[...(row?.values??[]).filter(([name,value])=>!asked.has(name.toLowerCase())&&
    !(same(head,name,value)&&same(bodyMaterial,name,value))).map(([name])=>name),...row?.other??[]]
  return {...numbers,unused}
}

// The two specular lobes of the subsurface profile file.
export function skinLobes(bytes){
  const pkg=readPackage(bytes)
  const item=pkg.exports.find(e=>e.cls==='SubsurfaceProfile')
  if(!item)refuse('the skin profile has no settings.')
  const settings=readProperties(pkg,item).values.Settings??{}
  const out={lobeRough0:settings.Roughness0,lobeRough1:settings.Roughness1,lobeMix:settings.LobeMix}
  if(!Object.values(out).every(Number.isFinite))refuse('the skin profile does not say its two lobes.')
  return out
}

// The roughness gain: of the file, then of the user's class defaults, else 1.
export function roughnessGain(settings,classDefaults){
  const valid=v=>Number.isFinite(v)&&v>=0&&v<=4
  const own=settings?.SkinSettings?.Skin?.Roughness
  if(valid(own))return {value:own,from:'the file'}
  const given=classDefaults?.skin?.['Skin.Roughness']
  if(valid(given))return {value:given,from:'class-defaults.json'}
  return {value:1}
}

const corners=9
// body: anchor, triangles (or chartSource) and headEnd of the editor. template:
// the layout in which Unreal's maps are drawn. One row for each triangle: its
// tile, form length per UV length, form area and the three UV corners.
export function skinGeometry(body,template){
  const {anchor,headEnd}=body,{triangles}=body.chartSource??body
  const out=new Float32Array(triangles.length/3*corners)
  let row=0
  for(const tile of [0,1]){
    const start=tile?headEnd:0,end=tile?triangles.length:headEnd
    const chart=paintChart(template,triangles,start,end,tile)
    for(let i=start;i<end;i+=3){
      const p=[0,1,2].map(k=>3*triangles[i+k])
      const a=[0,1,2].map(k=>anchor[p[1]+k]-anchor[p[0]+k]),b=[0,1,2].map(k=>anchor[p[2]+k]-anchor[p[0]+k])
      const form=Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])/2
      const uv=[0,1,2].flatMap(k=>[chart.uv[2*chart.indices[i-start+k]],chart.uv[2*chart.indices[i-start+k]+1]])
      const area=Math.abs((uv[2]-uv[0])*(uv[5]-uv[1])-(uv[4]-uv[0])*(uv[3]-uv[1]))/2
      if(!(area>0))continue
      out.set([tile,Math.sqrt(form/area),form,...uv],row)
      row+=corners
    }
  }
  return out.slice(0,row)
}

// The package's own cavity maps as PNG bytes, under face and body.
export function packageCavities({result,images}){
  const out={}
  for(const [slot,tile] of [['Cavity','face'],['Body_Cavity','body']]){
    const info=result.slots[slot]
    const png=info?.source==='synthesized'?result.synthesized[info.group]?.[slot]?.png
      :info?.source==='override'?images[info.texture]?.bytes:undefined
    if(png)out[tile]=png
  }
  return out
}

function weightedMedian(entries){
  entries.sort((a,b)=>a[0]-b[0])
  const total=entries.reduce((n,e)=>n+e[1],0)
  let seen=0
  for(const [value,weight] of entries){
    seen+=weight
    if(seen>=total/2)return value
  }
}

// Coverage of the triangles of one tile, one byte per texel.
function islands(geometry,tile,size){
  const mask=new Uint8Array(size*size)
  for(let row=0;row<geometry.length;row+=corners){
    if(geometry[row]!==tile)continue
    const [x0,x1,x2]=[3,5,7].map(k=>geometry[row+k]*size-.5)
    const [y0,y1,y2]=[4,6,8].map(k=>(1-geometry[row+k])*size-.5)
    const det=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
    if(!det)continue
    const endY=Math.min(size-1,Math.floor(Math.max(y0,y1,y2))),endX=Math.min(size-1,Math.floor(Math.max(x0,x1,x2)))
    for(let y=Math.max(0,Math.ceil(Math.min(y0,y1,y2)));y<=endY;y++)
      for(let x=Math.max(0,Math.ceil(Math.min(x0,x1,x2)));x<=endX;x++){
        const a=((x-x0)*(y2-y0)-(x2-x0)*(y-y0))/det,b=((x1-x0)*(y-y0)-(x-x0)*(y1-y0))/det
        if(a>=-1e-6&&b>=-1e-6&&a+b<=1+1e-6)mask[y*size+x]=1
      }
  }
  return mask
}

// Fills the texels outside the islands from the nearest island values
// (pull-push), in place.
function pad(values,mask,size){
  const levels=[{w:size,v:values,m:mask}]
  for(let w=size/2;w>=1;w/=2){
    const fine=levels.at(-1),v=new Float32Array(w*w),m=new Uint8Array(w*w)
    for(let y=0;y<w;y++)for(let x=0;x<w;x++){
      let sum=0,n=0
      for(const k of [0,1,2*w,2*w+1]){
        const p=4*y*w+2*x+k
        if(fine.m[p]){sum+=fine.v[p];n++}
      }
      if(n){v[y*w+x]=sum/n;m[y*w+x]=1}
    }
    levels.push({w,v,m})
  }
  for(let i=levels.length-2;i>=0;i--){
    const fine=levels[i],coarse=levels[i+1],w=fine.w
    for(let y=0;y<w;y++)for(let x=0;x<w;x++)
      if(!fine.m[y*w+x])fine.v[y*w+x]=coarse.v[(y>>1)*(w>>1)+(x>>1)]
  }
}

// Bilinear sample of channel c at texel (x, y) of a square of the given size.
function sample(image,x,y,c,size){
  const {width,height,channels,data}=image,scale=image.depth===16?65535:255
  if(width===size&&height===size)return data[channels*(size*y+x)+c]/scale
  const u=(x+.5)*width/size-.5,v=(y+.5)*height/size-.5
  const x0=Math.floor(u),y0=Math.floor(v),fx=u-x0,fy=v-y0
  const at=(i,j)=>data[channels*(Math.min(height-1,Math.max(0,j))*width+Math.min(width-1,Math.max(0,i)))+c]/scale
  return (at(x0,y0)*(1-fx)+at(x0+1,y0)*fx)*(1-fy)+(at(x0,y0+1)*(1-fx)+at(x0+1,y0+1)*fx)*fy
}

const lerp=(a,b,t)=>a+(b-a)*t
const quantize=values=>{
  const out=new Uint8Array(values.length)
  for(let i=0;i<values.length;i++)out[i]=Math.round(255*values[i])
  return out
}
const gray=(pixels,size)=>({bytes:linearPng(pixels,size,size,1),width:size,height:size})

const fromSrgb=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4

// The darkening of the authored color in one tile, linear, 0 where it stays:
// 1 − (1 − C·(1−concavity)) · (1 − W·(1−wet)) · (1 − E·lash). C is the red of
// the cavity map which the roughness takes too, W the wet mask and E the red of
// the extra shadows, W and E on the head only. Without a usable file of the
// extra shadows the mask is made without them and skipped says why.
async function bakeShade({concavity,wet=1,lash=0},{folds,water,load,cover,size}){
  let shadows,skipped
  if(lash>0)try{
    shadows=await load(shadowFile)
    if(shadows.changed?.length){
      skipped='T_extra_shadows is changed by its settings '+shadows.changed.join(', ')+'.'
      shadows=undefined
    }
  }catch(e){skipped='T_extra_shadows was not read: '+String(e?.message??e)}
  const values=new Float32Array(size*size)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const fold=folds?sample(folds,x,y,0,size):0,damp=water?sample(water,x,y,0,size):0
    let under=shadows?sample(shadows,x,y,0,size):0
    if(under&&shadows.srgb)under=fromSrgb(under)
    values[y*size+x]=1-(1-fold*(1-concavity))*(1-damp*(1-wet))*(1-under*lash)
  }
  shadows=null
  pad(values,cover,size)
  return {map:gray(quantize(values),size),skipped}
}

// Roughness and specular of one tile, in the order of the material functions:
// zones, noises, cavity, wet. Returns the two PNGs, the mask of the darkening
// and, for the head, the triangles which its tile length is measured on.
async function bakeTile(tile,numbers,geometry,{load,cavity,progress}){
  const name=tileNames[tile],own=numbers[name]
  const measured=[]
  for(let row=0;row<geometry.length;row+=corners)if(geometry[row]===tile)measured.push(row)
  const centre=tile?null:new Float32Array(measured.length)
  let size,rough,spec
  for(const [kind,letter,suffix,zones] of sets[tile]){
    const image=await load(regionFile(kind,letter,suffix))
    size??=image.width
    // The gutters are filled level by level, down to one texel.
    if(size&(size-1))refuse('the side of the region masks is not a power of two.')
    rough??=new Float32Array(size*size)
    spec??=new Float32Array(size*size)
    for(const [c,zone] of zones.entries()){
      if(c>=image.channels)refuse('the region mask '+letter+' has too few channels.')
      const r=own.roughness.zones[zone],s=own.specular.zones[zone]
      for(let y=0;y<size;y++)for(let x=0;x<size;x++){
        const m=sample(image,x,y,c,size)
        if(!m)continue
        rough[y*size+x]+=m*r
        spec[y*size+x]+=m*s
      }
    }
    if(centre&&kind==='face'&&letter in tileMask){
      const c=tileMask[letter]
      measured.forEach((row,i)=>{
        const u=(geometry[row+3]+geometry[row+5]+geometry[row+7])/3,v=(geometry[row+4]+geometry[row+6]+geometry[row+8])/3
        const x=Math.min(image.width-1,Math.max(0,Math.floor(u*image.width)))
        const y=Math.min(image.height-1,Math.max(0,Math.floor((1-v)*image.height)))
        centre[i]+=image.data[image.channels*(y*image.width+x)+c]/(image.depth===16?65535:255)
      })
    }
    progress?.()
  }
  const entries=[]
  measured.forEach((row,i)=>{
    if(tile||centre[i]>.5)entries.push([geometry[row+1],geometry[row+2]])
  })
  const length=weightedMedian(entries)
  if(!(length>0))refuse('the tile of the '+name+' cannot be measured.')

  const noise=await load(noiseFile(tile?'2':'1'))
  let folds=await cavity(name)
  const chosen=tile&&!folds
  if(chosen)folds=await load(bodyCavity)
  const wet=tile?null:await load(wetFile)
  const maps=[[rough,own.roughness],[spec,own.specular]]
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=y*size+x
    const low=sample(noise,x,y,1,size),mid=sample(noise,x,y,0,size),high=sample(noise,x,y,2,size)
    const red=folds?sample(folds,x,y,0,size):0,green=folds?sample(folds,x,y,1,size):0
    const blue=folds?sample(folds,x,y,2,size):0
    const water=wet?sample(wet,x,y,0,size):0
    for(const [values,n] of maps){
      let v=values[i]
      v=lerp(v,v*n.noise[0],low)
      v=lerp(v,v*n.noise[1],mid)
      v=lerp(v,v*n.noise[2],high)
      v=lerp(v,v*n.cavity[0],red)
      v=lerp(v,v*n.cavity[1],green)
      v=lerp(v,v*n.cavity[2],blue)
      v*=n.multiply??1
      if(wet)v=lerp(v,n.wet,water)
      values[i]=Math.min(1,Math.max(0,v))
    }
  }
  const cover=islands(geometry,tile,size)
  pad(rough,cover,size)
  const roughness=gray(quantize(rough),size)
  rough=null
  pad(spec,cover,size)
  const specular=gray(quantize(spec),size)
  spec=null
  // After both PNGs, so that their values, which this list holds too, do not
  // take memory beside the mask.
  maps.length=0
  const shade=await bakeShade(own.shade,{folds,water:wet,load,cover,size})
  folds=null
  progress?.()
  return {roughness,specular,shade,length,chosen,size}
}

// The chosen channel of the micro mask at the size of the other maps.
function microMask(image,channel,size){
  const out=new Uint8Array(size*size)
  if(channel>=image.channels)refuse('the micro mask has no such channel.')
  const {width,height,channels,data}=image,scale=image.depth===16?65535:255
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=((x+.5)/size)*width-.5,v=((y+.5)/size)*height-.5
    const x0=Math.floor(u),y0=Math.floor(v),fx=u-x0,fy=v-y0
    const at=(i,j)=>data[channels*(((j+height)%height)*width+(i+width)%width)+channel]/scale
    out[y*size+x]=Math.round(255*lerp(lerp(at(x0,y0),at(x0+1,y0),fx),lerp(at(x0,y0+1),at(x0+1,y0+1),fx),fy))
  }
  return gray(out,size)
}

// The colors of a decoded image as an exact PNG.
function exact({data,width,height,channels}){
  const rgb=new Uint8Array(3*width*height)
  for(let i=0,j=0;i<data.length;i+=channels){rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2]}
  return {bytes:linearPng(rgb,width,height,3),width,height}
}

// numbers: of skinNumbers. geometry: of skinGeometry. load(name) returns a
// decoded texture of the content folder, cavity(tile) the package's own cavity
// map or nothing, progress() is called between maps. Returns the maps as PNG,
// the tile of the micro relief and whether the body cavity was chosen here.
export async function bakeSkin(numbers,geometry,{load,cavity,progress}){
  const maps={},lengths={},skipped=tileNames.flatMap(tile=>numbers[tile].shade.skipped)
  let chosen=false,size
  for(const tile of [0,1]){
    const made=await bakeTile(tile,numbers,geometry,{load,cavity,progress})
    const prefix=tile?'mapBody':'mapFace'
    maps[prefix+'Roughness']=made.roughness
    maps[prefix+'Specular']=made.specular
    maps[prefix+'Shade']=made.shade.map
    if(made.shade.skipped)skipped.push(made.shade.skipped)
    lengths[tileNames[tile]]=made.length
    chosen||=made.chosen
    size=made.size
  }
  const micro=new Map()
  const once=async name=>{
    if(!micro.has(name))micro.set(name,await load(name))
    return micro.get(name)
  }
  for(const tile of tileNames){
    const own=numbers[tile]
    maps[tile==='body'?'mapBodyMicroMask':'mapFaceMicroMask']=microMask(await once(own.textures.mask),own.channel,size)
    progress?.()
  }
  maps.mapMicroNormal=exact(await once(numbers.head.textures.normal))
  maps.mapMicroCavity=exact(await once(numbers.head.textures.cavity))
  return {maps,cavityChosen:chosen,shade:skipped,
    tile:{head:lengths.head/numbers.head.tiling,body:lengths.body/numbers.body.tiling}}
}

// The two skin slots. names: of the material files. Humanoit's F0 is .16 times
// the specular map times specGain, Unreal's .08 times the map.
export function skinSlots(numbers,lobes,tile,gain){
  const item=(name,own,length)=>({name,strength:1,roughGain:gain,specGain:.5,...lobes,...own.micro,microTile:length})
  return {LOD0:item('MI_Skin_Head_UI_LOD0',numbers.head,tile.head),
    Body:item('MI_Skin_Body_MHC',numbers.body,tile.body)}
}

// Humanoit's own skin effects, off where the maps of Unreal take over. The IOR
// and specular values give the reflection of Unreal's skin in Humanoit's units.
const off=['skinTexture','skinFlush','skinFreckles','skinBodyDefinition','skinJoint','skinEye','skinMottle',
  'skinOil','skinGloss','skinZone','skinFuzz','skinSweat','skinCheekOil','skinOilBreak','skinMapSheen','skinNormal',
  'skinCrevice','skinLines','skinDry','skinGrain','skinPoreZone','skinSun','skinSpots','skinBodySpots',
  'skinTileBump','skinTileRough','skinTileColor','skinTileTint','lipTint','lipGloss','lipWetness','lipFine','nailTint']
export const skinLook={...Object.fromEntries(off.map(key=>[key,0])),skinIOR:1.5,skinSpecular:100/1.56}
