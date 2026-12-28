import * as T from 'three'
import {fiberLightGLSL} from '../strand-detail.js'
import {bakeStrandLight} from '../strand-light.js'
import {rootDefaults,rootPigmentGLSL} from '../root-pigment.js'
import {defaultAccent} from '../curves.js'
import {groomDensity} from './density.js'
import {fiberGLSL} from './fiber.js'
import {groomOrder} from './order.js'
import {strandSeed} from './shape.js'
export {strandSeed}

// One instance draws one source segment through its two stored points. There
// is no smoothing, decimation, draping or scalp push.
export const textureWidth=2048
// roughness and specular are percentages for strand seed 0 and 1.
export const groomDefaults={width:100,color:null,roughness:[40,40],specular:[50,50],shadow:65,length:100,density:100}
const clayColor='#aaa8ae'

const vertexShader=`
uniform highp sampler2D strandPoints,strandMeta,strandInfo;
uniform highp usampler2D segmentOrder;
#ifdef GROOM_COLORS
uniform sampler2D pointColors;
uniform bool fileTint;
uniform vec3 hairTint;
vec3 tint;
#else
uniform vec3 tint;
#endif
uniform vec3 accent;
uniform vec4 finish;
uniform vec2 roughness,specular;
uniform float viewportHeight,widthScale;
${rootPigmentGLSL}
uniform highp sampler3D extinction;
uniform sampler2D rootLengths;
uniform vec3 gridOrigin,rootDye;
uniform float gridScale,shadowDepth,rootFeather;
uniform vec2 chromaResponse;
vec4 strand;
float accentWeight;
${fiberLightGLSL}
${fiberGLSL}
varying vec3 fiberColor;
varying vec2 hair;
ivec2 texel(int i){return ivec2(i%${textureWidth},i/${textureWidth});}
vec3 unit(vec3 v){
  float len=length(v);
  return len>1.e-9?v/len:vec3(0.);
}
void main(){
  int first=int(texelFetch(segmentOrder,texel(gl_InstanceID),0).r);
  int end=gl_VertexID/2,i=first+end;
  vec4 point=texelFetch(strandPoints,texel(i),0);
  vec2 meta=texelFetch(strandMeta,texel(i),0).xy;
  vec4 info=texelFetch(strandInfo,texel(int(meta.y+.5)),0);
  vec3 other=texelFetch(strandPoints,texel(first+1-end),0).xyz;
  vec3 chord=unit(end==0?other-point.xyz:point.xyz-other);
  // Add the neighbouring chord of the same strand, so both segments at a
  // joint share one edge. The arc length tells whether there is a neighbour.
  vec3 along=chord;
  if(end==0){
    if(meta.x>0.)along+=unit(point.xyz-texelFetch(strandPoints,texel(i-1),0).xyz);
  }else if(meta.x<info.x)along+=unit(texelFetch(strandPoints,texel(i+1),0).xyz-point.xyz);
  // A full reversal has no mean direction. Keep this segment's own chord.
  if(length(along)<1.e-4)along=length(chord)>0.?chord:vec3(0.,-1.,0.);
  vec4 mv=modelViewMatrix*vec4(point.xyz,1.);
  // The lamps light the strand's axis, before the ribbon is widened.
  vec3 at=mv.xyz;
  vec3 T=normalize(mat3(modelViewMatrix)*along+vec3(1.e-8));
  vec3 V=isOrthographic?vec3(0.,0.,1.):normalize(-mv.xyz);
  vec3 lateral=normalize(cross(T,V)+vec3(1.e-8));
  float px=.5*viewportHeight*projectionMatrix[1][1]/(isOrthographic?1.:max(.001,-mv.z));
  float radius=point.w*widthScale*px;
  float edge=(gl_VertexID%2==0?-1.:1.)*(radius+1.12);
  mv.xyz+=lateral*(edge/px);
  hair=vec2(edge,radius);
  gl_Position=projectionMatrix*mv;
  #ifdef GROOM_COLORS
  tint=fileTint?texelFetch(pointColors,texel(i),0).rgb:hairTint;
  #endif
  // One color varies in value per strand. File colors carry their own.
  vec3 pigment=tint*(.72+.56*info.y);
  #ifdef GROOM_COLORS
  if(fileTint)pigment=tint;
  #endif
  fiberColor=shadeStrand(at,point.xyz,T,V,pigment,
    mix(roughness.x,roughness.y,info.y),mix(specular.x,specular.y,info.y));
}
`

const fragmentShader=`
varying vec3 fiberColor;
varying vec2 hair;
void main(){
  // The same parabolic pixel filter as the editor's fine strands.
  float r=hair.y;
  vec2 u=clamp(.5+vec2(hair.x+r,hair.x-r)/2.24,0.,1.);
  vec2 integral=u*u*(3.-2.*u);
  gl_FragColor=vec4(fiberColor,integral.x-integral.y);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function rows(count){
  return Math.ceil(count/textureWidth)
}
function dataTexture(data,count,format,type){
  const texture=new T.DataTexture(data,textureWidth,rows(count),format,type)
  texture.needsUpdate=true
  return texture
}
function strandTextures({strands,points,offsets,positions,radii,group,colors,seeds}){
  const at=new Float32Array(rows(points)*textureWidth*4)
  const meta=new Float32Array(rows(points)*textureWidth*2)
  const info=new Float32Array(rows(strands)*textureWidth*4)
  const rgba=colors&&new Uint8Array(rows(points)*textureWidth*4)
  for(let s=0;s<strands;s++){
    let arc=0
    for(let p=offsets[s];p<offsets[s+1];p++){
      const k=3*p
      if(p>offsets[s])arc+=Math.hypot(positions[k]-positions[k-3],positions[k+1]-positions[k-2],positions[k+2]-positions[k-1])
      at.set([positions[k],positions[k+1],positions[k+2],radii[p]],4*p)
      meta[2*p]=arc
      meta[2*p+1]=s
      if(rgba)rgba.set([colors[k],colors[k+1],colors[k+2],255],4*p)
    }
    // A reshaped groom keeps the seeds of its source strands.
    info.set([arc,seeds?.[s]??strandSeed(s),group[s],0],4*s)
  }
  const result={
    strandPoints:dataTexture(at,points,T.RGBAFormat,T.FloatType),
    strandMeta:dataTexture(meta,points,T.RGFormat,T.FloatType),
    strandInfo:dataTexture(info,strands,T.RGBAFormat,T.FloatType)
  }
  if(rgba){
    result.pointColors=dataTexture(rgba,points,T.RGBAFormat,T.UnsignedByteType)
    result.pointColors.colorSpace=T.SRGBColorSpace
  }
  return result
}

// The volume which the strands and the shadow receivers read.
function shadowVolume(groom){
  const {gain,...field}=groomDensity(groom)
  const grid=new T.Data3DTexture(bakeStrandLight(field),field.w,field.h,field.l)
  grid.format=T.RGBAFormat
  grid.magFilter=T.LinearFilter
  grid.minFilter=T.LinearMipmapLinearFilter
  grid.generateMipmaps=true
  grid.needsUpdate=true
  // Only the placement is kept beside the texture.
  field.data=null
  return {grid,field,gain}
}

export function groomView(groom){
  // The strands as drawn, which follow the skin. groom keeps the source.
  const positions=groom.positions.slice(),posed={...groom,positions}
  const order=groomOrder(posed),count=order.segments.length
  const sorted=new Uint32Array(rows(count)*textureWidth)
  sorted.set(order.segments)
  const textures=strandTextures(groom)
  textures.segmentOrder=dataTexture(sorted,count,T.RedIntegerFormat,T.UnsignedIntType)

  const {grid,field,gain}=shadowVolume(groom)
  textures.extinction=grid
  // No regrown roots. shadeFiber still reads one length.
  textures.rootLengths=new T.DataTexture(new Float32Array(1),1,1,T.RedFormat,T.FloatType)
  textures.rootLengths.needsUpdate=true

  const tint={value:new T.Color()}
  const uniforms={
    ...T.UniformsUtils.clone(T.UniformsLib.lights),
    ...Object.fromEntries(Object.entries(textures).map(([key,value])=>[key,{value}])),
    gridOrigin:{value:new T.Vector3(field.ox,field.oy,field.oz)},gridScale:{value:field.scale},
    tint,accent:{value:new T.Color()},rootDye:{value:new T.Color()},
    // fiberLightGLSL declares shadeFiber too. Its inputs stay neutral here.
    finish:{value:new T.Vector4()},
    roughness:{value:new T.Vector2()},specular:{value:new T.Vector2()},
    viewportHeight:{value:1},widthScale:{value:1},shadowDepth:{value:1},
    rootFeather:{value:rootDefaults.rootFeather*.001},chromaResponse:{value:new T.Vector2(0,1)},
    ...(groom.colors&&{hairTint:tint,fileTint:{value:true}})
  }
  const material=new T.ShaderMaterial({side:T.DoubleSide,uniforms,lights:true,
    // The shadow receivers look for FINE_STRANDS before borrowing the volume.
    defines:{FINE_STRANDS:true,...(groom.colors&&{GROOM_COLORS:true})},
    transparent:true,depthWrite:false,forceSinglePass:true,vertexShader,fragmentShader})

  const geometry=new T.InstancedBufferGeometry()
  geometry.setIndex([0,1,2,1,3,2])
  geometry.instanceCount=count
  geometry.boundingBox=new T.Box3().setFromArray(groom.positions)
  geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new T.Sphere())
  const mesh=new T.Mesh(geometry,material)
  mesh.name='Imported groom'
  mesh.userData.portraitPreview=true
  mesh.frustumCulled=false
  mesh.renderOrder=3
  mesh.castShadow=mesh.receiveShadow=false
  mesh.raycast=()=>{}
  mesh.visible=false

  // Grooms have no simulation. The shadow receivers watch the volume itself.
  const motion=new T.DataTexture(new Float32Array(4),1,1,T.RGBAFormat,T.FloatType)
  const stats={strands:groom.strands,points:groom.points,segments:count,sortMs:0,gain}
  const direction=new T.Vector3(),axis=new T.Vector3()
  const orientation=new T.Matrix4(),viewport=new T.Vector4()
  mesh.onBeforeRender=(renderer,scene,camera)=>{
    uniforms.viewportHeight.value=renderer.getCurrentViewport(viewport).w
    // Camera translation changes every depth by the same amount.
    const m=orientation.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld).elements
    axis.set(m[2],m[6],m[10]).normalize()
    if(direction.distanceToSquared(axis)<=1e-10)return
    direction.copy(axis)
    const start=performance.now()
    order.sort(axis.x,axis.y,axis.z,sorted)
    stats.sortMs=performance.now()-start
    textures.segmentOrder.needsUpdate=true
  }

  function update(look,settings){
    const s={...groomDefaults,...settings}
    const clay=look.shade==='clay'||look.shade==='rig'
    tint.value.set(clay?clayColor:s.color??look.hairColor)
    if(uniforms.fileTint)uniforms.fileTint.value=!clay&&!s.color
    uniforms.accent.value.set(clay?clayColor:defaultAccent)
    uniforms.rootDye.value.set(clay?clayColor:rootDefaults.rootColor)
    uniforms.widthScale.value=s.width*.01
    const shine=clay?groomDefaults:s
    uniforms.roughness.value.fromArray(shine.roughness).multiplyScalar(.01)
    uniforms.specular.value.fromArray(shine.specular).multiplyScalar(.01)
    uniforms.shadowDepth.value=s.shadow*.01
  }
  // The drawn positions have a version, and so does the shape the volume was
  // built from. A hair volume waits for the end of a drag.
  let version=0,shaded=0,atRest=true,derived
  const box=geometry.boundingBox
  // Call after writing new positions. rest marks the source shape again.
  function moved(rest){
    atRest=rest
    version++
    const data=textures.strandPoints.image.data
    for(let p=0,k=0;k<positions.length;p+=4,k+=3){
      data[p]=positions[k]
      data[p+1]=positions[k+1]
      data[p+2]=positions[k+2]
    }
    textures.strandPoints.needsUpdate=true
    box.setFromArray(positions)
    box.getBoundingSphere(geometry.boundingSphere)
    direction.set(0,0,0)
  }
  function shade(){
    if(shaded===version)return
    shaded=version
    // Back at rest the first volume returns. Each other shape gets a new
    // texture, which is how the shadow receivers notice it.
    const next=atRest?{grid,field,gain}:shadowVolume(posed)
    derived?.dispose()
    derived=atRest?undefined:next.grid
    uniforms.extinction.value=next.grid
    uniforms.gridOrigin.value.set(next.field.ox,next.field.oy,next.field.oz)
    uniforms.gridScale.value=next.field.scale
    stats.gain=next.gain
  }
  function reset(){
    if(atRest&&!derived)return
    positions.set(groom.positions)
    moved(true)
    shade()
  }
  let disposed=false
  function dispose(){
    disposed=true
    mesh.removeFromParent()
    derived?.dispose()
    for(const texture of Object.values(textures))texture.dispose()
    motion.dispose()
    geometry.dispose()
    material.dispose()
  }
  return {mesh,motion,exact:true,nearLamps:true,groom,positions,stats,update,moved,shade,reset,dispose,
    get suspended(){return disposed}}
}
