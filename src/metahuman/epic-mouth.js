// The teeth, gums and tongue of a MetaHuman from the shared assets of the user's
// Unreal: which values are taken from the material, which combinations are
// refused, and the four maps baked from the textures. No DOM and no network.
// Every value of the look comes from the user's files, none is kept here.
import {contentName} from './material.js'
import {linearPng} from '../platform/linear-png.js'

export const mouthMaterial='Materials/MI_Teeth_MHC_UI.uasset'
const teeth='Lookdev_UHM/Teeth/Textures/'
// Textures which the material graph samples without a parameter of their own.
const fixed={sharp:teeth+'T_Teeth_SharpNormal.uasset',masks1:teeth+'T_Teeth_Masks_001.uasset',
  masks2:teeth+'T_Teeth_Masks_002.uasset',micro:'Lookdev_UHM/Common/Textures/T_MicroDetail001_N.uasset'}
const parameters={base:'BaseColor',normal:'Normal',detail:'Detail Normal'}

const refuse=reason=>{throw Error('The teeth material is not supported: '+reason)}
const near=(a,b)=>Math.abs(a-b)<1e-6

// What the bake needs of the material, as resolveInstance of material.js returns it.
export function mouthNumbers(material){
  const found=(kind,name)=>{
    const value=material[kind](name)?.value
    if(value===undefined||value===null)refuse('it has no value of '+name+'.')
    return value
  }
  const number=name=>{
    const value=found('scalar',name)
    if(!Number.isFinite(value))refuse(name+' is not a number.')
    return value
  }
  const vector=name=>{
    const {R,G,B}=found('vector',name)
    if(![R,G,B].every(Number.isFinite))refuse(name+' is not a colour.')
    return [R,G,B]
  }
  const flag=name=>material.switch(name)?.value===true
  if(!near(number('Plaque Amount'),0))refuse('it has plaque.')
  if(flag('Use Baked Material'))refuse('it uses a baked material.')
  for(const name of ['Use Detail Normal','Use Micro Normal','Use Mouth Occlusion','Use Gum Line Adjustments'])
    if(!flag(name))refuse(name+' is off.')
  if(!near(number('Tongue Basecolor Hue'),0)||!near(number('Tongue Basecolor Saturation'),0)||
    !near(number('Tongue Basecolor Value'),1)||!vector('Tongue Basecolor Multiply').every(v=>near(v,1)))
    refuse('it changes the colour of the tongue.')
  for(const part of ['Gums','Teeth','Tongue'])if(!near(number(part+' Normal Strength'),1))
    refuse(part+' Normal Strength is not 1.')
  const colour=prefix=>({hue:number(prefix+' Basecolor Hue'),saturation:number(prefix+' Basecolor Saturation'),
    value:number(prefix+' Basecolor Value'),multiply:vector(prefix+' Basecolor Multiply')})
  const part=(prefix,tiling)=>({roughness:number(prefix+' Roughness'),specular:number(prefix+' Specular'),
    detail:number(prefix+' Detail Normal Strength'),micro:number(prefix+' Micro Normal Strength'),
    tiling:number(tiling)})
  const textures={...fixed}
  for(const [key,name] of Object.entries(parameters)){
    const file=contentName(material.texture(name)?.value)
    if(!file)refuse('it has no texture '+name+'.')
    textures[key]=file
  }
  return {textures,numbers:{
    gums:colour('Gums'),teeth:colour('Teeth'),edge:vector('Teeth Edge Color Multiply'),
    gumLine:{...colour('Gum Line'),roughness:number('Gum Line Roughness Offset')},
    occlusion:number('Mouth Occlusion Amount'),sharp:number('Teeth Sharp Normal Strength'),
    parts:{gums:part('Gums','Gums Micro Normal Tiling'),teeth:part('Teeth','Teeth Micro Normal Tiling'),
      // The name is misspelled in the material itself.
      tongue:part('Tongue','Tongue Micro Normal Tiliing')}}}
}

const clamp=x=>Math.min(1,Math.max(0,x))
const lerp=(a,b,t)=>a+(b-a)*t
const toLinear=c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4
const toSrgb=c=>c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055

// Bilinear and repeating. Writes the channels, 0 to 1, into out.
function sample(t,u,v,out){
  const {width:n,height:m,channels,data}=t,scale=t.depth===16?65535:255
  const x=((u%1)+1)%1*n-.5,y=((v%1)+1)%1*m-.5
  const x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0
  const column=i=>((i%n)+n)%n,row=j=>((j%m)+m)%m
  const a=(row(y0)*n+column(x0))*channels,b=(row(y0)*n+column(x0+1))*channels
  const c=(row(y0+1)*n+column(x0))*channels,d=(row(y0+1)*n+column(x0+1))*channels
  for(let k=0;k<channels;k++)
    out[k]=lerp(lerp(data[a+k]/scale,data[b+k]/scale,fx),lerp(data[c+k]/scale,data[d+k]/scale,fx),fy)
  return out
}

// Hue, saturation and value shifted, then multiplied, as the engine does it.
function hsv([r,g,b],{hue,saturation,value,multiply},out){
  const max=Math.max(r,g,b),d=max-Math.min(r,g,b)
  let h=!d?0:max===r?(g-b)/d/6:max===g?(2+(b-r)/d)/6:(4+(r-g)/d)/6
  h=(h+hue+2)%1
  const s=clamp((max?d/max:0)+saturation),v=max*value
  for(const [i,offset] of [1,2/3,1/3].entries())out[i]=v*lerp(1,clamp(Math.abs(((h+offset)%1)*6-3)-1),s)*multiply[i]
  return out
}

function normalOf(texel,out){
  const x=2*texel[0]-1,y=2*texel[1]-1
  out[0]=x;out[1]=y;out[2]=Math.sqrt(Math.max(0,1-x*x-y*y))
  return out
}
function strengthen(n,s,out){
  out[0]=n[0]*s;out[1]=n[1]*s;out[2]=lerp(1,n[2],s)
  return out
}
// BlendAngleCorrectedNormals. out may be base.
function blend(base,add,out){
  const tx=base[0],ty=base[1],tz=base[2]+1,ux=-add[0],uy=-add[1],uz=add[2]
  const k=(tx*ux+ty*uy+tz*uz)/tz
  const x=tx*k-ux,y=ty*k-uy,z=tz*k-uz,length=Math.hypot(x,y,z)
  out[0]=x/length;out[1]=y/length;out[2]=z/length
  return out
}

// numbers: of mouthNumbers. textures: the decoded textures under their keys.
// Returns the four maps of the mouth as PNG: colour with the occlusion baked in,
// roughness in green, specular in alpha and the tangent normal.
export function bakeMouth(numbers,textures){
  const {base,masks1,masks2,normal,detail,sharp,micro}=textures
  const size=base.width,n=size*size
  const color=new Uint8Array(3*n),rough=new Uint8Array(3*n),spec=new Uint8Array(4*n),bump=new Uint8Array(3*n)
  const texel=()=>[0,0,0,0]
  const m1=texel(),m2=texel(),src=texel(),sn=texel(),sh=texel(),dt=texel(),mc=texel()
  const gums=[0,0,0],tooth=[0,0,0],lined=[0,0,0],c=[0,0,0],flat=[0,0,0],nv=[0,0,0],work=[0,0,0],other=[0,0,0]
  const {gums:g,teeth:t,tongue:o}=numbers.parts
  const line=numbers.gumLine
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)/size,v=(y+.5)/size,i=y*size+x,p=3*i
    sample(masks1,u,v,m1)
    const isTeeth=m1[0],tongue=m1[3]
    sample(masks2,u,v,m2)
    const occ=m2[0],edge=m2[1],gumLine=m2[2]
    sample(base,u,v,src)
    for(let k=0;k<3;k++)src[k]=toLinear(src[k])
    hsv(src,numbers.gums,gums)
    hsv(src,numbers.teeth,tooth)
    for(let k=0;k<3;k++)c[k]=lerp(lerp(gums[k],lerp(tooth[k],tooth[k]*numbers.edge[k],edge),isTeeth),src[k],tongue)
    hsv(c,line,lined)
    const ao=occ**numbers.occlusion
    for(let k=0;k<3;k++)color[p+k]=Math.round(255*toSrgb(clamp(lerp(c[k],lined[k],gumLine)*ao)))
    const roughness=lerp(lerp(g.roughness,t.roughness,isTeeth),o.roughness,tongue)+line.roughness*gumLine
    rough[p+1]=Math.round(255*clamp(roughness))
    spec[4*i]=spec[4*i+1]=spec[4*i+2]=255
    // F0 of UE is .08 of Specular, of three with ior 1.5 it is .04 of the intensity.
    spec[4*i+3]=Math.round(255*clamp(2*lerp(lerp(g.specular,t.specular,isTeeth),o.specular,tongue)*ao))
    normalOf(sample(normal,u,v,sn),flat)
    // Teeth: the sharp normal over the flat one where the edge mask says so.
    normalOf(sample(sharp,u,v,sh),nv)
    strengthen(nv,edge*numbers.sharp,work)
    blend(flat,work,other)
    for(let k=0;k<3;k++)nv[k]=lerp(lerp(flat[k],other[k],isTeeth),flat[k],tongue)
    normalOf(sample(detail,u,v,dt),work)
    strengthen(work,lerp(lerp(g.detail,t.detail,isTeeth),o.detail,tongue),work)
    blend(nv,work,nv)
    const wrap=lerp(lerp(g.tiling,t.tiling,isTeeth),o.tiling,tongue)
    normalOf(sample(micro,u*wrap,v*wrap,mc),work)
    strengthen(work,lerp(lerp(g.micro,t.micro,isTeeth),o.micro,tongue),work)
    blend(nv,work,nv)
    for(let k=0;k<3;k++)bump[p+k]=Math.round(255*clamp(nv[k]*.5+.5))
  }
  const png=(pixels,channels)=>({bytes:linearPng(pixels,size,size,channels),width:size,height:size})
  return {mapMouthColor:png(color,3),mapMouthRoughness:png(rough,3),mapMouthSpecular:png(spec,4),
    mapMouthNormal:png(bump,3)}
}
