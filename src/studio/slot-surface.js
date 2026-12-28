import {Vector3,Vector4} from 'three'
import {materialSlot,setSlot,slotUniforms} from './material-slots.js'

export function slotSurface(){
  const uniforms={...slotUniforms('Face','Body'),slotGains:{value:new Vector4(1,1,1,1)},
    // Roughness scales of two specular lobes and their mix; negative is off.
    lobesFace:{value:new Vector3(-1,-1,-1)},lobesBody:{value:new Vector3(-1,-1,-1)},
    // Authored micro relief of each tile; a zero tile is off.
    microFace:{value:new Vector4(0,0,0,0)},microBody:{value:new Vector4(0,0,0,0)},
    microRulerFace:{value:new Vector3()},microRulerBody:{value:new Vector3()}}
  let micro=false
  function setMicro(numbers,ruler,item){
    if(!micro){
      numbers.set(0,0,0,0);ruler.set(0,0,0)
      return
    }
    numbers.set(item.microTile,item.microNormal,item.microCavitySpecular,item.microRoughness)
    ruler.set(item.microRulerMin,item.microRulerMax,item.strength??1)
  }
  function microOff(){
    micro=false
    setMicro(uniforms.microFace.value,uniforms.microRulerFace.value)
    setMicro(uniforms.microBody.value,uniforms.microRulerBody.value)
  }
  // Slot strength fades each scale towards the single unscaled lobe.
  function setLobes(value,item){
    const strength=item?.strength??1
    if(item?.lobeMix==null||!strength)value.set(-1,-1,-1)
    else value.set(1+(item.lobeRough0-1)*strength,1+(item.lobeRough1-1)*strength,item.lobeMix)
  }
  function update(look){
    setSlot(uniforms,'Face',look)
    setSlot(uniforms,'Body',look)
    const a=materialSlot(look,'Face'),b=materialSlot(look,'Body')
    uniforms.slotGains.value.set(a?.roughGain??1,a?.specGain??1,b?.roughGain??1,b?.specGain??1)
    setLobes(uniforms.lobesFace.value,a)
    setLobes(uniforms.lobesBody.value,b)
    // Face and body together, or neither: they replace the same pores.
    const complete=item=>item?.microTile!=null&&(item.strength??1)>0
    micro=look.shade==='studio'&&complete(a)&&complete(b)
    setMicro(uniforms.microFace.value,uniforms.microRulerFace.value,a)
    setMicro(uniforms.microBody.value,uniforms.microRulerBody.value,b)
  }
  return {uniforms,update,microOff,get micro(){return micro}}
}
// Applied before the opaque outfit and after optional UI inputs, both in the
// viewport and during UV bake. No extra texture samples are required.
export const slotSurfaceGLSL=`
uniform vec4 tintFace,tintBody,finishFace,finishBody,slotGains;
// Specular left by the cavity of an authored micro map.
float skinCavitySpecular=1.;
void materialInstance(inout SkinSample s,inout MakeupSample m){
  bool body=vTileUV.x>=.5;
  vec4 tint=body?tintBody:tintFace;
  if(tint.a<=0.)return;
  vec4 param=body?finishBody:finishFace;
  vec2 gain=body?slotGains.zw:slotGains.xy;
  if(tint.x>=0.)s.pigment=mix(s.pigment,tint.xyz*mix(vec3(1.),s.pigment,param.w),tint.a);
  float rough=param.x<0.?s.rough:param.x;
  s.rough=mix(s.rough,clamp(rough*gain.x,.025,1.),tint.a);
  if(param.y>=0.)m.metal=mix(m.metal,param.y,tint.a);
  float spec=param.z<0.?m.specular:param.z*2.;
  m.specular=mix(m.specular,clamp(spec*gain.y,0.,4.),tint.a);
}
`
