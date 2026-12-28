// Light of a single fiber, with no surface normal: the R, TT and TRT lobes of
// Marschner et al. 2003, as approximated in the Karis 2016 SIGGRAPH course
// notes. The including shader places fiberLightGLSL first, for the scene
// lights and the volume visibility.
export const fiberGLSL=`float lobe(float b,float x){return exp(-.5*x*x/(b*b))/(sqrt(6.2831853)*b);}
float schlick(float c){return .0465+.9535*pow(max(0.,1.-c),5.);}
// Outgoing radiance per unit irradiance on a plane facing the light.
vec3 scatterFiber(vec3 T,vec3 l,vec3 v,vec3 C,float rough,float specular){
  float sl=clamp(dot(T,l),-1.,1.),sv=clamp(dot(T,v),-1.,1.),vl=dot(v,l);
  float cd=max(cos(.5*abs(asin(sv)-asin(sl))),.05);
  C=clamp(C,1.e-4,1.);
  vec3 lp=l-sl*T,vp=v-sv*T;
  float cp=dot(lp,vp)*inversesqrt(max(0.,dot(lp,lp)*dot(vp,vp))+1.e-4),ch=sqrt(clamp(.5+.5*cp,0.,1.));
  float b=rough*rough,x=sl+sv,shift=.035;
  float r=lobe(b,x+2.*shift)*.25*ch*schlick(sqrt(clamp(.5+.5*vl,0.,1.)))*specular*2.;
  float np=1.19/cd+.36*cd,a=1./np,h=ch*(1.+a*(.6-.8*cp)),f=schlick(cd*sqrt(clamp(1.-h*h,0.,1.)));
  vec3 tt=lobe(.5*b,x-shift)*exp(-3.65*cp-3.98)*(1.-f)*(1.-f)*pow(C,vec3(.5*sqrt(max(0.,1.-h*h*a*a))/cd));
  float g=schlick(cd*.5);
  vec3 trt=lobe(2.*b,x-4.*shift)*exp(17.*cp-16.78)*(1.-g)*(1.-g)*g*pow(C,vec3(.8/cd));
  return vec3(r)+tt+trt;
}
// The head blocks light from behind. This is the shared scalp ellipsoid of the
// head skin from curves.js, not the fitted head.
const vec3 headCenter=vec3(0.,1.61,.01),headAxes=vec3(.084,.111,.105);
// l is a unit vector in the portrait rest frame.
float headShade(vec3 rest,vec3 l){
  vec3 q=(rest-headCenter)/headAxes,d=normalize(l/headAxes);
  float b=dot(q,d);
  if(b>=0.)return 1.;
  float miss=sqrt(max(0.,dot(q,q)-b*b));
  // The soft rim covers the shape error; the fade by b avoids a step at b=0.
  return mix(1.,smoothstep(.85,1.05,miss),smoothstep(0.,.25,-b));
}
// The key towards l, in view space. It integrates the volume and also
// scatters inside it.
vec3 keyLight(vec3 power,vec3 l,vec3 rest,vec3 uv,vec3 cell,vec3 T,vec3 v,vec3 C,float rough,float specular){
  vec3 key=normalize(transpose(mat3(modelViewMatrix))*l);
  float reach=transmittance(uv,cell*key);
  float tl=dot(T,l),ct=sqrt(max(0.,1.-tl*tl));
  return power*headShade(rest,key)*(reach*scatterFiber(T,l,v,C,rough,specular)
    +(sqrt(max(0.,reach))-reach)*ct*.3183*C);
}
// Any other source uses the sky term instead of the volume.
vec3 sideLight(vec3 power,vec3 l,vec3 rest,float sky,vec3 T,vec3 v,vec3 C,float rough,float specular){
  float open=headShade(rest,normalize(transpose(mat3(modelViewMatrix))*l));
  return power*sky*open*scatterFiber(T,l,v,C,rough,specular);
}
// Spot and point lamps as in Three's lights_pars_begin, placed in view space.
#if NUM_SPOT_LIGHTS > 0
struct SpotLight { vec3 position; vec3 direction; vec3 color; float distance; float decay; float coneCos; float penumbraCos; };
uniform SpotLight spotLights[NUM_SPOT_LIGHTS];
#endif
#if NUM_POINT_LIGHTS > 0
struct PointLight { vec3 position; vec3 color; float distance; float decay; };
uniform PointLight pointLights[NUM_POINT_LIGHTS];
#endif
float lampFalloff(float d,float cutoff,float decay){
  float falloff=1./max(pow(d,decay),.01);
  if(cutoff>0.){
    float r=d/cutoff,fade=clamp(1.-r*r*r*r,0.,1.);
    falloff*=fade*fade;
  }
  return falloff;
}
// All lights and a uniform sky, screened by the groom's volume. T and v are
// unit vectors and at is the point, all in view space. C is the linear pigment.
vec3 shadeStrand(vec3 at,vec3 rest,vec3 T,vec3 v,vec3 C,float rough,float specular){
  C=clamp(C,1.e-4,1.);
  vec3 cell=1./vec3(textureSize(extinction,0));
  vec3 uv=((rest-gridOrigin)*gridScale+.5)*cell;
  vec4 env=textureLod(extinction,uv,0.);
  float sky=exp(-1.9*shadowDepth*env.g/max(.002,1.-env.g));
  vec3 dome=ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
  dome+=hemisphereLights[0].skyColor;
  #endif
  // The sky term and the scattered light below are approximations.
  vec3 rgb=dome*sky*.3183*(vec3(.0465*2.*specular)+C);
  #if NUM_DIR_LIGHTS > 0
  rgb+=keyLight(directionalLights[0].color,directionalLights[0].direction,rest,uv,cell,T,v,C,rough,specular);
  #endif
  #if NUM_DIR_LIGHTS > 1
  for(int i=1;i<NUM_DIR_LIGHTS;i++)
    rgb+=sideLight(directionalLights[i].color,directionalLights[i].direction,rest,sky,T,v,C,rough,specular);
  #endif
  // The first spotlight is the close-up key, as in the skin's shadow.
  #if NUM_SPOT_LIGHTS > 0
  for(int i=0;i<NUM_SPOT_LIGHTS;i++){
    vec3 to=spotLights[i].position-at,l=normalize(to);
    float cone=smoothstep(spotLights[i].coneCos,spotLights[i].penumbraCos,dot(l,spotLights[i].direction));
    vec3 power=spotLights[i].color*cone*lampFalloff(length(to),spotLights[i].distance,spotLights[i].decay);
    rgb+=i==0?keyLight(power,l,rest,uv,cell,T,v,C,rough,specular):
      sideLight(power,l,rest,sky,T,v,C,rough,specular);
  }
  #endif
  #if NUM_POINT_LIGHTS > 0
  for(int i=0;i<NUM_POINT_LIGHTS;i++){
    vec3 to=pointLights[i].position-at;
    vec3 power=pointLights[i].color*lampFalloff(length(to),pointLights[i].distance,pointLights[i].decay);
    rgb+=sideLight(power,normalize(to),rest,sky,T,v,C,rough,specular);
  }
  #endif
  return rgb;
}`
