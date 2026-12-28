// The body colour of a MetaHuman which has no body colour map of its own: a map
// without a tone, from the package or from the shared assets of the user's
// Unreal, tinted by the skin tone of the character, and the lower part of the
// face map blended to the chest tone. No DOM and no network. Every number of
// the tone comes from the user's files, none is kept here.
import {readPackage,readProperties} from './uasset.js'
import {linearPng} from '../platform/linear-png.js'

// The material function whose graph holds the numbers of the tone.
export const toneGraph='Lookdev_UHM/Skin/Material_Functions/MF_skin_UI_overrides_input.uasset'
const shared='Optional/BodyTextures/'
// The body maps of the editor are no larger than this.
const maxBody=4096

const refuse=reason=>{throw Error('The body color cannot be made: '+reason)}
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const sat=x=>Math.min(1,Math.max(0,x))
const decodeSrgb=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4
const encodeSrgb=x=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))

// Unreal takes the maps of the file as they are when the texture overrides are
// on and name a body colour map. Otherwise it makes the colour from the tone.
// Without the overrides it is not known which of the two holds.
export const toneWanted=result=>['synthesized','absent'].includes(result.slots.Body_Basecolor?.source)

// The maps of the package which the tone starts from, as PNG: nothing when the
// tone is not wanted. result and images: of readMetaHumanProject.
export function packageColours({result,images}){
  if(!toneWanted(result))return
  const png=slot=>{
    const info=result.slots[slot]
    if(info?.source==='synthesized')return result.synthesized[info.group]?.[slot]?.png
    if(info?.source==='override')return images[info.texture]?.bytes
  }
  return {face:png('Basecolor'),body:png('Body_Basecolor'),chest:png('Chest_Basecolor')}
}

// The shared maps of a value of U, under the two versions which Unreal has.
export function sharedColours(u){
  const version=u<.5?'V1':'V2',name=part=>shared+'T_Skin_'+version+'_'+part+'_BC.uasset'
  return {version,body:name('Body'),chest:name('Chest')}
}

// The tone of the character: of the file, else of the user's class defaults. u
// only chooses a shared map, so it is read only when one is needed. from says
// where the numbers came from.
export function toneNumbers(settings,classDefaults,{common}){
  const skin=settings?.SkinSettings?.Skin,given=classDefaults?.skin??{},from=new Set()
  const number=(own,name)=>{
    if(own!==undefined){
      if(!Number.isFinite(own))refuse(name+' of the file is not a number.')
      from.add('the file')
      return own
    }
    if(given[name]===undefined)refuse('the file and class-defaults.json give no '+name+'.')
    if(!Number.isFinite(given[name]))refuse(name+' of class-defaults.json is not a number.')
    from.add('class-defaults.json')
    return given[name]
  }
  const three=key=>{
    const own=skin?.[key]
    if(own!==undefined&&!plain(own))refuse(key+' of the file is not three numbers.')
    return ['X','Y','Z'].map(axis=>number(own?.[axis],key+'.'+axis))
  }
  const bias=three('BodyBias'),gain=three('BodyGain')
  const u=common?number(skin?.U,'U'):undefined
  return {bias,gain,u,from:['the file','class-defaults.json'].filter(source=>from.has(source)).join(' and ')}
}

// The numbers of the graph, by the names of its nodes. The head and the body
// have their own nodes, which have to agree.
export function toneConstants(bytes){
  const other=()=>refuse('the numbers of the material graph are not the expected ones.')
  const pkg=readPackage(bytes)
  const value=(kind,index,field,absent)=>{
    const cls='MaterialExpression'+kind,found=pkg.exports.filter(e=>e.cls===cls&&e.name===cls+'_'+index)
    if(found.length!==1)other()
    const {values,unread,more}=readProperties(pkg,found[0])
    if(more||unread.some(u=>u.path===field))other()
    // A class default is not stored.
    const out=values[field]??absent
    if(!Number.isFinite(out))other()
    return out
  }
  const nodes=(scale,offset,unit)=>[value('Multiply',scale,'ConstB'),value('Multiply',offset,'ConstB'),
    value('Constant',unit,'R')]
  const head=nodes(0,1,1),body=nodes(13,15,11)
  if(head.some((v,i)=>v!==body[i]))other()
  const [gain,offset,unit]=head
  const radius=value('Constant',10,'R'),hardness=value('Constant',4,'R'),centre=value('Constant',2,'R',0)
  if(!(gain>0&&unit>0&&radius>0&&hardness>=0&&hardness<1&&centre===0))other()
  return {gain,offset,unit,radius,hardness}
}

// The linear colour of one channel for a value 0..1 of a map.
export const toneColour=(value,channel,{bias,gain},tone)=>
  sat(value*gain[channel]*tone.gain*tone.unit+(bias[channel]-tone.offset*gain[channel])*tone.unit)

function checkImage({data,width,height,channels}){
  if(!(channels>=3&&width>0&&height>0&&data.length===width*height*channels))refuse('a color map is not usable.')
}
const scaleOf=image=>image.depth===16?65535:255

// The body colour of a map without a tone. Its values are taken as they are.
// A larger map than the editor takes is averaged down first.
export function tintBody(image,numbers,tone){
  checkImage(image)
  const {data,width,channels}=image,step=Math.ceil(Math.max(width,image.height)/maxBody)
  const w=Math.floor(width/step),h=Math.floor(image.height/step),scale=scaleOf(image)
  if(!(w&&h))refuse('a color map is not usable.')
  const tables=[0,1,2].map(c=>Uint8Array.from({length:scale+1},(_,v)=>encodeSrgb(toneColour(v/scale,c,numbers,tone))))
  const out=new Uint8Array(w*h*3)
  for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<3;c++){
    let sum=0
    for(let j=y*step;j<(y+1)*step;j++)for(let i=x*step;i<(x+1)*step;i++)sum+=data[channels*(j*width+i)+c]
    out[k++]=tables[c][Math.round(sum/(step*step))]
  }
  return {bytes:linearPng(out,w,h,3),width:w,height:h}
}

// The face map with its lower part blended, in linear colour, to the tone of the
// chest map at the same place. Where the mask is full the bytes stay.
export function tintFace(face,chest,numbers,tone){
  checkImage(face)
  checkImage(chest)
  const {data,width,height,channels}=face
  if(face.depth===16)refuse('the face color map has 16 bits.')
  // A canvas has already changed the colours under a transparent pixel.
  if(channels===4)for(let i=3;i<data.length;i+=4)if(data[i]!==255)refuse('the face color map has transparency.')
  const scale=scaleOf(chest),out=new Uint8Array(width*height*3)
  // Bilinear value 0..1 of the chest map.
  const at=(x,y,c)=>chest.data[chest.channels*(Math.min(chest.height-1,Math.max(0,y))*chest.width+
    Math.min(chest.width-1,Math.max(0,x)))+c]/scale
  const linear=Float64Array.from({length:256},(_,v)=>decodeSrgb(v/255))
  for(let y=0,k=0;y<height;y++){
    const down=(y+.5)/height
    const mask=1-sat((down/tone.radius-tone.hardness)/(1-tone.hardness))
    const row=down*chest.height-.5,y0=Math.floor(row),fy=row-y0
    for(let x=0;x<width;x++){
      const i=channels*(y*width+x)
      const column=(x+.5)/width*chest.width-.5,x0=Math.floor(column),fx=column-x0
      for(let c=0;c<3;c++){
        if(mask===1){out[k++]=data[i+c];continue}
        const value=(at(x0,y0,c)*(1-fx)+at(x0+1,y0,c)*fx)*(1-fy)+(at(x0,y0+1,c)*(1-fx)+at(x0+1,y0+1,c)*fx)*fy
        const below=toneColour(value,c,numbers,tone)
        out[k++]=encodeSrgb(below+(linear[data[i+c]]-below)*mask)
      }
    }
  }
  return {bytes:linearPng(out,width,height,3),width,height}
}

// The bake, one map at a time. images: PNG of the package, names: the shared
// maps for those which it has not. load(name) returns a decoded texture of the
// content folder, decode(png) the pixels of a PNG.
export async function bakeBody({tone,numbers,images,names},{load,decode,progress}){
  const common=async name=>{
    const image=await load(name)
    if(image.srgb)refuse('the shared color map is marked as sRGB.')
    return image
  }
  let chest=images.chest?await decode(images.chest):await common(names.chest)
  const mapFaceBaseColor=tintFace(await decode(images.face),chest,numbers,tone)
  chest=null
  progress?.()
  const body=images.body?await decode(images.body):await common(names.body)
  const mapBodyBaseColor=tintBody(body,numbers,tone)
  progress?.()
  return {mapFaceBaseColor,mapBodyBaseColor}
}
