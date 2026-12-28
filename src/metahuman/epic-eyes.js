// The eyes of a MetaHuman from the shared assets of the user's Unreal: which
// files they need, what is taken from the materials, and the size and UV layout
// of the atlas. No DOM and no network. Every value of the look comes from the
// user's files, none is kept here.
import {diameter,irisCentre,globeUV} from '../portrait/iris.js'
import {irisNumber} from '../portrait/creator-eyes.js'
import {eyeGraph} from '../portrait/eye-graph.js'
import {resolveInstance as slotItem} from '../studio/material-slots.js'

export const eyeMaterials={left:'Materials/MI_Eye_Left_MHC.uasset',right:'Materials/MI_Eye_Right_MHC.uasset'}
const folder='Lookdev_UHM/Eye/Materials/'
export const eyeItems={EyeShell:folder+'MI_eye_occlusion_unified.uasset',
  LacrimalFluid:folder+'MI_eye_lacrimal_fluid_unified.uasset'}
// The mount of the content folder, as in material paths.
const mount='/MetaHumanCharacter/'

// The catalogue ids of the textures of one iris pattern, under the names of
// Humanoit's eye maps. Iris001 to Iris009 are the patterns A to I.
export function eyeTextures(pattern){
  const letter='abcdefghi'[irisNumber(pattern)-1]
  if(!letter)throw Error('Unknown iris pattern.')
  return {palette:'t_iris_color_picker',mask:'t_iris_'+letter+'_m',normal:'t_iris_'+letter+'_n',
    sclera:'t_eyesclera_d',veins:'t_veins_d'}
}

// look.eyeMaps.values from an eye material, as resolveInstance of material.js
// returns it. The editor takes numbers from 0 to 1 only.
export function eyeValues(material){
  const found=(kind,name)=>{
    const value=material[kind](name)?.value
    if(value===undefined)throw Error('The eye material has no value of '+name+'.')
    return value
  }
  const unit=(value,name,low=0)=>{
    if(!(value>=low&&value<=1))throw Error('The editor does not take the eye material value of '+name+'.')
    return value
  }
  const scalar=(name,low)=>unit(found('scalar',name),name,low)
  const shadow='Iris Shadow Details Color',color=found('vector',shadow)
  return {variation:[scalar('Iris Color Hue Variation'),scalar('Iris Color Value Variation')],
    shade:[color.R,color.G,color.B].map(value=>unit(value,shadow)),
    softness:scalar('Pupil Feather Softness',.001)}
}

// The eye shell or tear film of a project. name is the file of the instance.
// Only what the instance or one of its parents sets is taken, of the parameters
// which Humanoit draws; the defaults of the master material are Humanoit's.
export function materialItem(key,material,name){
  const stem=path=>path.slice(path.lastIndexOf('/')+1,-'.uasset'.length)
  const master=material.chain.at(-1)
  const parent=mount+master.slice(0,-'.uasset'.length)+'.'+stem(master)
  const graph=eyeGraph(key,{parent})
  if(!graph)throw Error('The master of '+stem(name)+' is not the one expected.')
  const parameters={}
  for(const [parameter,own] of Object.entries(graph)){
    if(parameter==='Metallic')continue
    const colour=Array.isArray(own),found=material[colour?'vector':'scalar'](parameter)
    if(!found||found.default)continue
    parameters[parameter]=colour?['R','G','B','A'].map(channel=>found.value[channel]):found.value
  }
  return slotItem(key,{asset:stem(name),parent,parameters,textures:{}}).item
}

// mm: the iris across, at the cornea size which this belongs to.
const irisAcross=12.08,corneaReference=.165
const sizes={min:768,max:4096,step:64}
// Side of the eye atlas at which one texel of the iris mask stays one texel,
// for the smaller of the two corneas.
export function atlasSize(maskWidth,corneaSizes){
  const needed=maskWidth*diameter*corneaReference/(irisAcross*Math.min(...corneaSizes))
  return Math.min(sizes.max,Math.max(sizes.min,sizes.step*Math.ceil(needed/sizes.step)))
}

const vertices=770
// mm: the radius left unchanged and the distance kept from the atlas edge.
const keep=10.5,margin=.05

// The pole of the radial eye mesh which faces forward.
function cornealApex(points,index){
  const fan=new Map()
  for(const v of index)fan.set(v,(fan.get(v)??0)+1)
  const most=Math.max(...fan.values())
  if(most<16)throw Error('The eye mesh is not the expected one.')
  return [...fan].filter(([,n])=>n===most).map(([v])=>v).reduce((a,b)=>points[3*b+2]>points[3*a+2]?b:a)
}

// Base64 of little-endian floats in pieces, a project takes no longer string.
function pieces(values){
  const bytes=new Uint8Array(4*values.length),view=new DataView(bytes.buffer)
  values.forEach((value,i)=>view.setFloat32(4*i,value,true))
  let text=''
  for(let i=0;i<bytes.length;i+=4096)text+=String.fromCharCode(...bytes.subarray(i,i+4096))
  return btoa(text).match(/.{1,2048}/g)
}

// The present planar layout of one eye, moved so that the iris centre of the
// atlas lands on the corneal apex. side is -1 for the right eye, 1 for the left.
function eyeUV({points,index},side){
  if(points?.length!==3*vertices)throw Error('The eye mesh is not the expected one.')
  // Projected from the apex: far from the origin the 32 bit results are coarse.
  const pole=cornealApex(points,index)
  const uv=globeUV(points,{x:points[3*pole],y:points[3*pole+1],z:0},false)
  const at=i=>[(uv[2*i]-.5)*diameter,(uv[2*i+1]-.5)*diameter]
  const centre=irisCentre(side),shift=at(pole).map((v,k)=>v-centre[k])
  const out=new Float32Array(2*vertices)
  for(let i=0;i<vertices;i++){
    const d=at(i).map((v,k)=>v-shift[k]-centre[k]),r=Math.hypot(...d)
    let scale=1
    if(r>keep){
      // Distance from the iris centre to the atlas edge along this direction.
      const limit=Math.min(...d.map((v,k)=>v?(diameter/2-margin-Math.sign(v)*centre[k])/Math.abs(v/r):Infinity))
      scale=(keep+(limit-keep)*(1-Math.exp(-(r-keep)/(limit-keep))))/r
    }
    for(const k of [0,1])out[2*i+k]=.5+(centre[k]+d[k]*scale)/diameter
  }
  if(!out.every(v=>v>=0&&v<=1))throw Error('The eye layout leaves the atlas.')
  return pieces(out)
}

// surfaces: {right:{points,index},left:{points,index}} of head.eyeSurfaces().
export function eyeLayout(surfaces){
  return {right:eyeUV(surfaces.right,-1),left:eyeUV(surfaces.left,1)}
}
