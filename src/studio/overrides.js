import * as T from 'three'
import {posedSlots,validatePoseCharts} from '../skin/posed-settings.js'
import {posedMaps,posedMapsGLSL} from './posed-maps.js'
import {buildLayers,createLayers,layerGLSL,layerSlots} from '../skin/texture-layers.js'
import {eyeMapNames,fitEyeMap,holdEyeMaps} from '../portrait/eye-atlas.js'
import {mouthMapNames,holdMouthMaps} from '../portrait/native-mouth.js'

export const channels=['BaseColor','Normal','Roughness','Cavity','Occlusion','Specular']
export const tiles=['Face','Body']
const atlasSlots=[...layerSlots,...posedSlots]
const primary=tiles.flatMap(t=>channels.map(c=>'map'+t+c))
// A tiled micro normal and its cavity. Not atlas channels: they keep their own
// texture and do not switch the overrides on.
export const microSlots=['mapMicroNormal','mapMicroCavity']
// Authored eye maps in the order of eyeMapNames, selected by look.eyeMaps.
// They do not switch the overrides on either.
export const eyeSlots=['mapEyePalette','mapEyeMask','mapEyeNormal','mapEyeSclera','mapEyeVeins']
// Authored mouth maps in the order of mouthMapNames, selected by look.mouthMaps.
// They do not switch the overrides on either.
export const mouthSlots=['mapMouthColor','mapMouthRoughness','mapMouthSpecular','mapMouthNormal']
// Grey masks in the atlas tiles, 1 where the micro relief is removed. They ride
// in the alpha of the normal layer and do not switch the overrides on.
export const microMaskSlots=['mapFaceMicroMask','mapBodyMicroMask']
// Grey masks in the atlas tiles, how much darker the authored color is, linear.
// They ride in the cavity channel of the roughness layer where the tile has no
// cavity map and do not switch the overrides on.
export const shadeSlots=['mapFaceShade','mapBodyShade']
export const textureSlots=[...primary,...layerSlots,...microSlots,...microMaskSlots,...shadeSlots,...eyeSlots,
  ...mouthSlots]
// A darkening mask belongs to the color of the package, so it goes when that
// color is replaced or removed.
export function dropShade(attachments,slot){
  for(const tile of tiles)if(slot==='map'+tile+'BaseColor')delete attachments['map'+tile+'Shade']
}
// Keep retired expression map attachments on round-trip, without loading them.
export const legacyTextureSlots=['CM1','CM2','CM3','WM1','WM2','WM3'].map(k=>'mapFace'+k)
const sizes={min:32,max:8192,maxArea:4096*4096*2}
export async function bitmap(bytes){
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)
  const is=(i,...p)=>p.every((v,j)=>data[i+j]===v)
  if(!is(0,137,80,78,71,13,10,26,10)&&!is(0,255,216,255)&&!(is(0,82,73,70,70)&&is(8,87,69,66,80)))throw Error('Choose a PNG, JPEG or WebP texture.')
  if(data.length>40e6)throw Error('Choose a texture under 40 MB.')
  const image=await createImageBitmap(new Blob([data]),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  if(Math.min(image.width,image.height)<sizes.min||Math.max(image.width,image.height)>sizes.max||image.width*image.height>sizes.maxArea){
    image.close()
    throw Error('Use a texture from 32 px to 8K, up to 32 megapixels.')
  }
  return image
}
function texture(images,kind,maxTextureSize,forceSize){
  const source=images.flat().filter(Boolean)
  // With a given size an empty sheet is still filled with the neutral values.
  if(!source.length&&!forceSize)return
  const size=forceSize??Math.min(4096,maxTextureSize>>1,Math.max(...source.map(x=>Math.max(x.width,x.height))))
  const target=document.createElement('canvas')
  target.width=2*size;target.height=size
  const g=target.getContext('2d',{alpha:false})
  g.fillStyle=kind===0?'#ffffff':kind===1?'#8080ff':'#80ffff'
  g.fillRect(0,0,target.width,size)
  g.imageSmoothingQuality='high'
  for(let i=0;i<2;i++){
    if(!images[i].some(Boolean))continue
    if(kind<2)g.drawImage(images[i][0],i*size,0,size,size)
    else{
      const combined=g.getImageData(i*size,0,size,size)
      for(let j=0;j<3;j++)if(images[i][j]){
        g.drawImage(images[i][j],i*size,0,size,size)
        const data=g.getImageData(i*size,0,size,size).data
        for(let k=0;k<data.length;k+=4)combined.data[k+j]=data[k]
      }
      g.putImageData(combined,i*size,0)
    }
  }
  const map=new T.CanvasTexture(target)
  map.name=['Custom base color','Custom tangent normal','Custom roughness cavity occlusion'][kind]
  if(kind===0)map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}
// The mask layer's alpha holds Specular. A canvas without alpha would drop
// it, so the bytes go straight into the array. The canvas of each image is
// black where the image is clear, so no hidden color comes along.
export function packAlpha(data,offset,images,size,channel=3){
  for(const [tile,image] of images.entries()){
    if(!image)continue
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=size
    const g=canvas.getContext('2d',{alpha:false})
    g.imageSmoothingQuality='high'
    g.drawImage(image,0,0,size,size)
    const pixels=g.getImageData(0,0,size,size).data
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)
      data[offset+4*(2*size*y+tile*size+x)+channel]=pixels[4*(size*y+x)]
    canvas.width=canvas.height=1
  }
}
// The masks neither size the sheet nor add a layer.
function reliefMaps(groups,masks,shades,maxTextureSize){
  const layers=[groups.map(r=>r.slice(1,2)),groups.map(r=>r.slice(2,5))]
  const specular=groups.map(r=>r[5])
  const images=[...layers.flat(2),...specular].filter(Boolean)
  if(!images.length)return {}
  const size=Math.min(4096,maxTextureSize>>1,Math.max(...images.map(x=>Math.max(x.width,x.height))))
  const supported=layers.map(rows=>rows.flat().some(Boolean))
  supported[1]||=specular.some(Boolean)
  const depth=supported.filter(Boolean).length
  const data=new Uint8Array(8*size*size*depth)
  // A cavity map keeps its channel, the darkening of its tile is left out.
  const shaded=shades.map((x,tile)=>supported[1]&&!groups[tile][3]?x:undefined)
  for(const [i,rows] of layers.entries()){
    if(!supported[i])continue
    const layer=texture(rows,i+1,maxTextureSize,size)
    const canvas=layer.image
    const offset=i&&supported[0]?8*size*size:0
    data.set(canvas.getContext('2d').getImageData(0,0,2*size,size).data,offset)
    if(i){
      packAlpha(data,offset,specular,size)
      packAlpha(data,offset,shaded,size,1)
    }else packAlpha(data,offset,masks,size)
    canvas.width=canvas.height=1
    layer.dispose()
  }
  const map=new T.DataArrayTexture(data,2*size,size,depth)
  map.name='Custom tangent and surface detail'
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.anisotropy=4;map.needsUpdate=true
  // Without a normal layer, layer 0 is the roughness one and its alpha holds
  // Specular. The masks are then left out and have no effect.
  const microMask=masks.map(x=>supported[0]&&x?1:0)
  return {map,maskIndex:depth-1,microMask,shade:shaded.map(x=>x?1:0)}
}
// Normal XY in red and green, cavity in blue, the bytes as authored.
function microTexture(normal,cavity){
  const {width,height}=normal
  if(cavity.width!==width||cavity.height!==height)throw Error('The micro normal and cavity maps differ in size.')
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
  const read=image=>{
    g.drawImage(image,0,0,width,height)
    return g.getImageData(0,0,width,height).data
  }
  const data=read(normal),blue=read(cavity)
  for(let i=0;i<data.length;i+=4){data[i+2]=blue[i];data[i+3]=255}
  canvas.width=canvas.height=1
  const map=new T.DataTexture(new Uint8Array(data.buffer),width,height,T.RGBAFormat)
  map.name='Authored micro normal and cavity'
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.anisotropy=4;map.needsUpdate=true
  return map
}
// releaseMicro is told before this surface's micro texture is disposed.
export function createOverrides(releaseMicro){
  const names=['customAlbedo','customRelief']
  const uniforms=Object.fromEntries(names.map(k=>[k,{value:null}]))
  // Vector4 defaults w to 1. That would enable an empty cavity tile when
  // a delta or a garment map is the first texture applied to a new project.
  const flags=Array.from({length:2},()=>new T.Vector4(0,0,0,0))
  for(let i=0;i<2;i++)uniforms['custom'+tiles[i]]={value:new T.Vector4(0,0,0,0)}
  uniforms.customAO={value:new T.Vector2()}
  uniforms.customSpecular={value:new T.Vector2()}
  uniforms.customGreen={value:1}
  uniforms.customFaceDetail={value:0}
  uniforms.customMaskIndex={value:0}
  // Face and body: 1 where a micro mask is packed into the sheet.
  uniforms.customMicroMask={value:new T.Vector2()}
  // Face and body: 1 where a darkening mask is packed into the sheet.
  uniforms.customShade={value:new T.Vector2()}
  const layers=createLayers(),posed=posedMaps()
  Object.assign(uniforms,layers.uniforms,posed.uniforms)
  let revision=0,pending=false
  let key='',primaryKey='',active=false,enabled=false,ao=[0,0],specular=[0,0]
  function clearMain(){
    for(const k of names){
      const item=uniforms[k].value
      if(item){item.dispose();if(item.isCanvasTexture)item.image.width=item.image.height=1}
      uniforms[k].value=null
    }
    uniforms.customMicroMask.value.set(0,0)
    uniforms.customShade.value.set(0,0)
  }
  let micro=null,microKey=''
  function useMicro(next){
    if(micro){releaseMicro?.(micro);micro.dispose()}
    micro=next
  }
  let releaseEyes=null,eyeKey='',releaseMouth=null,mouthKey=''
  // The images of a complete set move to its holder, which closes them.
  function holdSet(slots,names,hold,attachments,items){
    if(!slots.every(id=>items[id]))return null
    const byName=value=>Object.fromEntries(names.map((name,i)=>[name,value(slots[i])]))
    const release=hold(byName(id=>attachments[id].id),byName(id=>items[id]))
    for(const id of slots)delete items[id]
    return release
  }
  // A set counts as full size only when both of its shrinkable maps are.
  const fullEyes=attachments=>['mapEyeSclera','mapEyeVeins'].every(id=>attachments[id]?.source===true)
  // The new set is held before the old one is let go.
  function useEyes(attachments,items){
    const next=holdSet(eyeSlots,eyeMapNames,(ids,images)=>holdEyeMaps(ids,images,fullEyes(attachments)),
      attachments,items)
    releaseEyes?.()
    releaseEyes=next
  }
  function useMouth(attachments,items){
    const next=holdSet(mouthSlots,mouthMapNames,holdMouthMaps,attachments,items)
    releaseMouth?.()
    releaseMouth=next
  }
  function dispose(){
    revision++
    pending=false
    clearMain();layers.dispose();posed.use();useMicro(null);useEyes({},{});useMouth({},{})
    active=enabled=false;key=primaryKey=microKey=eyeKey=mouthKey=''
  }
  async function restore(attachments,getAsset,maxTextureSize=8192){
    const job=++revision
    pending=true
    const pack=ids=>ids.filter(id=>attachments[id]).map(id=>id+'='+attachments[id].id).join(',')
    const sheet=[...primary,...microMaskSlots,...shadeSlots]
    const main=pack(sheet),next=pack(atlasSlots),fine=pack(microSlots),mouth=pack(mouthSlots)
    const eyes=pack(eyeSlots)+(fullEyes(attachments)?'source':'')
    const slots=[...(main!==primaryKey?sheet:[]),...(next!==key?atlasSlots:[]),
      ...(fine!==microKey?microSlots:[]),...(eyes!==eyeKey?eyeSlots:[]),
      ...(mouth!==mouthKey?mouthSlots:[])].filter(id=>attachments[id]&&
      // A cavity map takes the channel of its tile's mask, which is then not read.
      !tiles.some(tile=>id==='map'+tile+'Shade'&&attachments['map'+tile+'Cavity']))
    const items={},maps=[]
    try{
      for(const id of slots){
        const bytes=await getAsset(attachments[id].id)
        if(job!==revision)return
        items[id]=await bitmap(bytes)
        if(job!==revision)return
        if(eyeSlots.includes(id)){
          items[id]=await fitEyeMap(eyeMapNames[eyeSlots.indexOf(id)],items[id],fullEyes(attachments))
          if(job!==revision)return
        }
        if(posedSlots.includes(id)){
          validatePoseCharts(items)
          const {width,height}=attachments[id]
          if(width!=null&&(width!==items[id].width||height!==items[id].height))
            throw Error('The expression map does not match its saved dimensions.')
        }
      }
      // One map of the two is not a micro texture.
      const [normal,cavity]=microSlots.map(id=>items[id])
      const detail=normal&&cavity?microTexture(normal,cavity):null
      maps.push(detail)
      const groups=main!==primaryKey?tiles.map(tile=>channels.map(c=>items['map'+tile+c])):null
      let relief
      if(groups){
        maps.push(texture(groups.map(row=>row.slice(0,1)),0,maxTextureSize))
        relief=reliefMaps(groups,microMaskSlots.map(id=>items[id]),shadeSlots.map(id=>items[id]),maxTextureSize)
        maps.push(relief.map)
      }
      if(next!==key){
        const atlas=buildLayers(items,maxTextureSize,attachments)
        layers.use(atlas)
        posed.use(atlas.indices,atlas.grid)
      }
      if(groups){
        clearMain()
        uniforms.customMaskIndex.value=relief.maskIndex??0
        uniforms.customMicroMask.value.fromArray(relief.microMask??[0,0])
        uniforms.customShade.value.fromArray(relief.shade??[0,0])
        // The first entry of maps is the micro texture.
        for(const [i,k] of names.entries())uniforms[k].value=maps[i+1]??null
        for(const [i,row] of groups.entries())flags[i].fromArray(row.map(x=>x?1:0))
        ao=groups.map(r=>r[4]?1:0)
        specular=groups.map(r=>r[5]?1:0)
      }
      if(fine!==microKey)useMicro(detail)
      if(eyes!==eyeKey)useEyes(attachments,items)
      if(mouth!==mouthKey)useMouth(attachments,items)
      active=!!(pack(primary)||pack(layerSlots));key=next;primaryKey=main;microKey=fine;eyeKey=eyes;mouthKey=mouth
    }catch(e){
      for(const map of maps)map?.dispose()
      if(job===revision)throw e
    }finally{
      if(job===revision)pending=false
      for(const image of Object.values(items))image.close()
    }
  }
  function update(look,footMap){
    enabled=active&&look.textureOverrides===true&&look.shade==='studio'
    const strength=tile=>enabled?T.MathUtils.clamp((look['map'+tile+'Strength']??100)/100,0,1):0
    for(const [i,tile] of tiles.entries()){
      const blend=strength(tile)
      uniforms['custom'+tile].value.copy(flags[i]).multiplyScalar(blend)
      uniforms.customAO.value.setComponent(i,blend*ao[i])
      uniforms.customSpecular.value.setComponent(i,blend*specular[i])
    }
    layers.update(strength('Body'),footMap)
    uniforms.customGreen.value=look.textureDirectX?-1:1
    uniforms.customFaceDetail.value=enabled?T.MathUtils.clamp((look.mapFaceDetail??0)/100,0,1):0
  }
  return {restore,update,dispose,uniforms,posed,
    get micro(){return micro},
    get pending(){return pending},
    get enabled(){return enabled||uniforms.footLayer.value>=0}}
}

// Share of the authored micro relief that stays here. For the live material
// only, after overrideGLSL: the UV baker has no micro relief.
export const microMaskGLSL=`
uniform vec2 customMicroMask;
float microKeep(bool body){
  if(customMicroMask.x+customMicroMask.y<=0.)return 1.;
  float mask=texture(customRelief,vec3(vTileUV.x,1.-vTileUV.y,0.)).a;
  return 1.-mask*(body?customMicroMask.y:customMicroMask.x);
}
`

export const overrideGLSL=`
varying vec2 vTileUV,vNativeUV;
uniform sampler2D customAlbedo;
uniform highp sampler2DArray customRelief;
uniform float customMaskIndex;
uniform vec4 customFace,customBody;
uniform vec2 customAO,customSpecular;
uniform float customGreen,customFaceDetail;
uniform vec2 customShade;
struct CustomChannels {
  vec4 bodySlope;
  float normalAmount;
  float detailOver;
  vec3 ts;
  float clothNormal;
  vec3 clothDirection;
  vec2 specular; // Mapped Epic Specular and its weight.
};
${layerGLSL}
${posedMapsGLSL}
CustomChannels applyMaps(inout vec3 color,inout float roughness,inout float cavity,inout float ao){
  float body=step(.5,vTileUV.x);
  vec4 flags=mix(customFace,customBody,body);
  float amount=mix(customAO.x,customAO.y,body);
  CustomChannels c;
  c.bodySlope=vec4(0.);
  c.ts=vec3(0.,0.,1.);
  c.clothNormal=0.;
  c.clothDirection=c.ts;
  c.normalAmount=flags.y;
  c.detailOver=customFaceDetail*(1.-body);
  c.specular=vec2(0.,mix(customSpecular.x,customSpecular.y,body));
  vec3 authored=vec3(0.);
  if(flags.x>0.){authored=texture2D(customAlbedo,vTileUV).rgb;color=mix(color,authored,flags.x);}
  // The darkening belongs to the authored color and goes with its strength.
  float shade=flags.x*mix(customShade.x,customShade.y,body);
  if(flags.y>0.){
    vec3 ts=texture(customRelief,vec3(vTileUV.x,1.-vTileUV.y,0.)).xyz*2.-1.;
    ts.y*=customGreen;
    c.ts=normalize(vec3(ts.xy,max(.001,ts.z)));
  }
  if(flags.z+flags.w+amount+c.specular.y+shade>0.){
    vec4 channels=texture(customRelief,vec3(vTileUV.x,1.-vTileUV.y,customMaskIndex));
    c.specular.x=channels.a;
    roughness=mix(roughness,channels.r,flags.z);
    cavity=mix(cavity,channels.g,flags.w);
    ao=mix(ao,channels.b,amount);
    if(shade>0.)color-=authored*channels.g*shade;
  }
  return c;
}
// A custom map holds the resting face. Layer pores and moving folds over it
// on request, measured from the smooth normal, instead of replacing them.
vec3 blendSurfaceNormal(vec3 procedural,vec3 mapped,vec3 garment,vec3 smoothNormal,CustomChannels c,float skin,float cloth){
  mapped=normalize(mapped+(procedural-smoothNormal)*c.detailOver);
  vec3 surface=mix(procedural,mapped,c.normalAmount*skin);
  return normalize(mix(surface,garment,c.clothNormal*cloth));
}
vec3 mapNormal(vec3 dx,vec3 dy,inout vec3 origin,vec3 procedural,CustomChannels c,float skin,float cloth){
  vec2 u=dFdx(vTileUV),v=dFdy(vTileUV);
  float signD=sign(u.x*v.y-u.y*v.x);
  vec3 t=(dx*v.y-dy*u.y)*signD;
  vec3 b=(dy*u.x-dx*v.x)*signD;
  t-=origin*dot(t,origin);
  float mixAmount=c.normalAmount*skin+c.clothNormal*cloth;
  if((mixAmount<.00001&&dot(c.bodySlope,c.bodySlope)==0.)||dot(t,t)<1.e-23)return procedural;
  t=normalize(t);
  vec3 ortho=cross(origin,t)*sign(dot(b,cross(origin,t)));
  // The broad forms affect diffuse scattering too. Keep the small-scale
  // grain in the surface normal, below any custom normal map.
  vec3 broad=t*c.bodySlope.x+ortho*c.bodySlope.y;
  procedural=normalize(procedural+broad+t*c.bodySlope.z+ortho*c.bodySlope.w);
  vec3 detail=normalize(t*c.ts.x+ortho*c.ts.y+origin*c.ts.z);
  vec3 garment=normalize(mat3(t,ortho,origin)*c.clothDirection);
  vec3 smoothNormal=normalize(origin+broad);
  origin=normalize(origin+broad*(1.-mixAmount));
  return blendSurfaceNormal(procedural,detail,garment,smoothNormal,c,skin,cloth);
}`
