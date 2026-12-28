import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {ShaderLib} from 'three'
import {layerGLSL} from '../../src/skin/texture-layers.js'
import {makeupGLSL} from '../../src/portrait/makeup-material.js'
import {channels,textureSlots,createOverrides,overrideGLSL} from '../../src/studio/overrides.js'
import {slotSurface,slotSurfaceGLSL} from '../../src/studio/slot-surface.js'
import {checkedInstance,checkedMaterialSet,newSlotSet} from '../../src/studio/material-slots.js'
import {diffusionGLSL} from '../../src/skin/diffusion.js'
import {fabricGLSL} from '../../src/studio/fabric.js'

const size=32
// A canvas with flat or per-pixel RGBA, nearest sampling. Like the real one
// with alpha off, it always reads back opaque.
function canvas(){
  const c={width:0,height:0}
  let data
  const pixels=()=>{
    if(data?.length!==4*c.width*c.height)data=new Uint8ClampedArray(4*c.width*c.height)
    return data
  }
  const context={
    fillStyle:'#000000',
    fillRect(){
      const rgb=[1,3,5].map(i=>parseInt(context.fillStyle.slice(i,i+2),16)),d=pixels()
      for(let i=0;i<d.length;i+=4)d.set([...rgb,255],i)
    },
    drawImage(image,x,y,w,h){
      const d=pixels()
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const v=image.at(Math.floor(i*image.width/w),Math.floor(j*image.height/h))
        d.set([v,v,v,255],4*(c.width*(y+j)+x+i))
      }
    },
    getImageData(x,y,w,h){
      const d=pixels(),out=new Uint8ClampedArray(4*w*h)
      for(let j=0;j<h;j++)out.set(d.subarray(4*(c.width*(y+j)+x),4*(c.width*(y+j)+x+w)),4*w*j)
      return {data:out}
    },
    putImageData(image,x,y){
      const d=pixels(),w=c.width/2
      for(let j=0;j<c.height;j++)d.set(image.data.subarray(4*w*j,4*w*(j+1)),4*(c.width*(y+j)+x))
    }
  }
  c.getContext=()=>context
  return c
}
// Attachment id -> gray value function of x, y.
async function restored(t,maps){
  const old={document:globalThis.document,bitmap:globalThis.createImageBitmap}
  globalThis.document={createElement:canvas}
  globalThis.createImageBitmap=async blob=>{
    const id=new TextDecoder().decode((await blob.arrayBuffer()).slice(8))
    const value=maps[id]
    return {width:size,height:size,at:typeof value==='function'?value:()=>value,close(){}}
  }
  const overrides=createOverrides()
  t.after(()=>{
    overrides.dispose()
    globalThis.document=old.document;globalThis.createImageBitmap=old.bitmap
  })
  await overrides.restore(Object.fromEntries(Object.keys(maps).map(id=>[id,{id}])),
    async id=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(id)]))
  return overrides
}
const texel=(map,layer,tile,x,y)=>{
  const {width,height,data}=map.image,i=4*(layer*width*height+width*y+tile*size+x)
  return [...data.subarray(i,i+4)]
}

test('Specular is an attachment slot for both tiles',()=>{
  assert.equal(channels.at(-1),'Specular')
  for(const slot of ['mapFaceSpecular','mapBodySpecular'])assert.ok(textureSlots.includes(slot))
})

test('A Specular-only project packs the mask alpha and follows tile strength',async t=>{
  const o=await restored(t,{mapFaceSpecular:(x,y)=>x+y,mapBodySpecular:200})
  const map=o.uniforms.customRelief.value
  assert.equal(map.image.depth,1)
  assert.equal(o.uniforms.customMaskIndex.value,0)
  assert.deepEqual(texel(map,0,0,3,7),[128,255,255,10])
  assert.deepEqual(texel(map,0,1,3,7),[128,255,255,200])
  o.update({shade:'studio',textureOverrides:true,mapBodyStrength:25})
  assert.deepEqual(o.uniforms.customSpecular.value.toArray(),[1,.25])
  assert.deepEqual(o.uniforms.customFace.value.toArray(),[0,0,0,0])
  assert.deepEqual(o.uniforms.customAO.value.toArray(),[0,0])
  o.update({shade:'studio',textureOverrides:false})
  assert.deepEqual(o.uniforms.customSpecular.value.toArray(),[0,0])
})

test('Specular sits beside the other maps without changing their bytes',async t=>{
  const others={mapFaceNormal:90,mapFaceRoughness:40,mapBodyCavity:50,mapBodyOcclusion:60}
  const before=(await restored(t,others)).uniforms.customRelief.value.image.data.slice()
  const o=await restored(t,{...others,mapBodySpecular:70})
  const map=o.uniforms.customRelief.value
  assert.equal(map.image.depth,2)
  assert.deepEqual(texel(map,1,0,5,5),[40,255,255,255])
  assert.deepEqual(texel(map,1,1,5,5),[128,50,60,70])
  const changed=[...map.image.data.keys()].filter(i=>map.image.data[i]!==before[i])
  assert.equal(changed.length,size*size)
  assert.ok(changed.every(i=>i%4===3&&i>=before.length/2))
  o.update({shade:'studio',textureOverrides:true})
  assert.deepEqual(o.uniforms.customSpecular.value.toArray(),[0,1])
})

const lobes={lobeRough0:.8,lobeRough1:1.1,lobeMix:.5}
test('Lobe fields are checked together and default to off',()=>{
  const item=checkedInstance({name:'skin',...lobes})
  for(const [k,v] of Object.entries(lobes))assert.equal(item[k],v)
  assert.equal('lobeMix' in checkedInstance({name:'skin'}),false)
  for(const bad of [{lobeRough0:-.1},{lobeRough1:4.1},{lobeMix:1.1},{lobeMix:NaN},{lobeRough0:'1'}])
    assert.throws(()=>checkedInstance({name:'skin',...lobes,...bad}),/range/)
  for(const k of Object.keys(lobes))
    assert.throws(()=>checkedInstance({name:'skin',...lobes,[k]:undefined}),/range/)
  const set=newSlotSet()
  set.items.Body={name:'b',...lobes}
  assert.equal(checkedMaterialSet(set).items.Body.lobeRough1,1.1)
})

test('Slot uniforms carry the lobes per tile and fade with strength',()=>{
  const surface=slotSurface(),m=newSlotSet(),{lobesFace,lobesBody}=surface.uniforms
  const read=()=>[lobesFace.value.toArray(),lobesBody.value.toArray()]
  const off=[-1,-1,-1]
  m.enabled=true
  m.items.LOD0={name:'f',strength:1,...lobes}
  m.items.Body={name:'b',strength:1}
  const look={shade:'studio',creatorMaterials:m}
  surface.update(look)
  assert.deepEqual(read(),[[.8,1.1,.5],off])
  m.items.LOD0.strength=.5
  surface.update(look)
  assert.deepEqual(read()[0].map(v=>+v.toFixed(6)),[.9,1.05,.5])
  m.items.LOD0.strength=0
  surface.update(look)
  assert.deepEqual(read(),[off,off])
  m.items.LOD0.strength=1;m.enabled=false
  surface.update(look)
  assert.deepEqual(read(),[off,off])
})

// applyMakeup has already weighted its own specular by coverage.
const mapLine='paint.specular+=(mapped.specular.x*2.-.5)*mapped.specular.y*(1.-paint.coverage);'

test('The map enters before the slot, and lobes replace only the ordinary skin term',()=>{
  assert.match(overrideGLSL,/c\.specular\.x=channels\.a/)
  assert.ok(fabricGLSL.indexOf(mapLine)>fabricGLSL.indexOf('lipstickFinish(tissue,paint,p);'))
  assert.ok(fabricGLSL.indexOf(mapLine)<fabricGLSL.indexOf('materialInstance(tissue,paint);'))
  assert.match(diffusionGLSL,/lobes\.x<0\.\?BRDF_GGX_Multiscatter\(L,V,N,mat\):dualLobe\(L,V,N,mat,lobes\)/)
  assert.match(diffusionGLSL,/oilMat\.roughness=min\(mat\.roughness,skinFilmWidth\)/)
  assert.doesNotMatch(diffusionGLSL.slice(diffusionGLSL.indexOf('vec3 dualLobe'),diffusionGLSL.indexOf('void RE_Direct_Dermal')),/skinFilmWidth/)
  assert.deepEqual(diffusionGLSL.match(/uniform sampler\w+ \w+/g),['uniform sampler2D skinDiffusion'])
  assert.doesNotMatch(slotSurfaceGLSL+diffusionGLSL,/sampler2DArray|varying /)
})

test('Hair and fiber shadow anchors stay single and literal',()=>{
  const added=fabricGLSL+diffusionGLSL
  const count=(text,part)=>text.split(part).length-1
  for(const part of ['#include <project_vertex>','#include <lights_fragment_begin>','#include <lights_fragment_end>',
    '#include <lights_physical_fragment>','#include <opaque_fragment>','#include <shadowmap_pars_fragment>','void main()']){
    assert.equal(count(added,part),0,part)
    assert.equal(count(ShaderLib.standard.vertexShader+ShaderLib.standard.fragmentShader,part),
      part==='void main()'?2:1,part)
  }
  assert.equal(count(added,'uniform bool makeupOn;'),1)
  // strand-shadow looks for this one; the layer shader declares it in a list.
  assert.equal(count(added,'uniform float customBlend;'),0)
  for(const part of ['getSpotLightInfo( spotLight, geometryPosition, directLight );',
    'getPointLightInfo( pointLight, geometryPosition, directLight );'])assert.equal(count(added,part),0,part)
})

test('Sized lamps stay behind their define',()=>{
  // The shader as the preprocessor sees it without the define.
  let depth=0
  const plain=diffusionGLSL.split('\n').filter(line=>{
    const word=line.trim().split(/\s/)[0]
    if(depth){
      if(word.startsWith('#if'))depth++
      else if(word==='#endif')depth--
      return false
    }
    if(line.trim()==='#ifdef USE_SKIN_LAMPS'){depth=1;return false}
    return true
  }).join('\n')
  assert.equal(depth,0)
  assert.ok(plain.includes('void RE_Direct_Dermal'))
  assert.doesNotMatch(plain,/lamp(Key|Points|Gain|Half|D\b|SpotInfo|PointInfo|DirectionalInfo)|skinLamp/)
})

const between=(text,from,to)=>{
  const a=text.indexOf(from),b=text.indexOf(to,a)
  assert.ok(a>=0&&b>a,from)
  return text.slice(a,b)
}
const near=(got,want,tolerance,label)=>assert.ok(Math.abs(got-want)<=tolerance,label+': '+got+' != '+want)

// SKIN_BROWSER=1 node --test tests/studio/skin-specular-lobes.test.mjs
// No server, model or saved project. The shipped GLSL runs under WebGL 2.
if(process.env.SKIN_BROWSER==='1')test('F0 and the two lobes compute the expected numbers on the GPU',async t=>{
  const {build}=await import('esbuild'),{chromium}=await import('playwright-core')
  const script=await build({stdin:{resolveDir:process.cwd(),contents:`
    import * as T from 'three'
    import {getDFGLUT} from './node_modules/three/src/renderers/shaders/DFGLUTData.js'
    import {createOverrides} from './src/studio/overrides.js'
    import {slotSurface} from './src/studio/slot-surface.js'
    import {newSlotSet} from './src/studio/material-slots.js'
    window.fixture={T,getDFGLUT,createOverrides,slotSurface,newSlotSet}
  `},bundle:true,write:false,define:{'import.meta':'{}'}})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[]
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID/.test(m.text()))errors.push(m.text())})
  page.on('pageerror',e=>errors.push(e.message))
  await page.addScriptTag({content:script.outputFiles[0].text})

  // The two statements of the material that are not exported on their own.
  const f0Line=readFileSync(new URL('../../src/studio/fabric.js',import.meta.url),'utf8')
    .match(/material\.specularColor=mix\(material\.specularColor,vec3\(skinLight\.w\*surface\.paint\.specular[^;]*;/)[0]
  const mapped=fabricGLSL.match(/paint\.specular\+=[^;]*;/)[0]
  const glsl={
    channels:overrideGLSL.slice(0,overrideGLSL.indexOf(layerGLSL)),
    applyMaps:between(overrideGLSL,'CustomChannels applyMaps','// A custom map holds'),
    makeup:makeupGLSL,slot:slotSurfaceGLSL,mapped,f0Line,
    lobes:between(diffusionGLSL,'uniform vec3 lobesFace','void RE_Direct_Dermal')
  }

  const cases=[
    {label:'map .5',map:128,slot:{specGain:.5}},
    {label:'map .9, gain .5',map:230,slot:{specGain:.5}},
    {label:'map .9, gain 1',map:230,slot:{specGain:1}},
    {label:'slot .6 over map',map:230,slot:{specular:.6,specGain:.5}},
    {label:'half map strength',map:230,strength:50},
    {label:'makeup over map',map:230,paint:true},
    {label:'no map weight',map:230,strength:0},
    {label:'makeup, no map weight',map:230,strength:0,paint:true}
  ]
  const f0=await page.evaluate(async({glsl,cases})=>{
    const {T,createOverrides,slotSurface,newSlotSet}=window.fixture
    const renderer=new T.WebGLRenderer(),target=new T.WebGLRenderTarget(1,1,{type:T.FloatType})
    const scene=new T.Scene(),camera=new T.Camera()
    // Foundation at half coverage, with a specular of zero on flat skin.
    const mask=new T.DataArrayTexture(new Uint8Array([128,0]),1,1,1)
    mask.format=T.RGFormat;mask.needsUpdate=true
    const results=[]
    for(const c of cases)for(const tile of ['Face','Body']){
      const overrides=createOverrides(),slots=slotSurface()
      const canvas=new OffscreenCanvas(32,32),g=canvas.getContext('2d')
      g.fillStyle=`rgb(${c.map},${c.map},${c.map})`;g.fillRect(0,0,32,32)
      const png=new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer())
      const key='map'+tile+'Specular'
      await overrides.restore({[key]:{id:key}},async()=>png)
      overrides.update({shade:'studio',textureOverrides:true,['map'+tile+'Strength']:c.strength??100})
      const set=newSlotSet()
      set.enabled=!!c.slot
      if(c.slot)set.items[tile==='Face'?set.lod:'Body']={name:'s',strength:1,...c.slot}
      slots.update({shade:'studio',creatorMaterials:set})
      const vector=(x=0,y=0,z=0,w=0)=>({value:new T.Vector4(x,y,z,w)})
      const uniforms={...overrides.uniforms,...slots.uniforms,
        makeupOn:{value:!!c.paint},paintMasks:{value:mask},paintShape:{value:new T.Vector2(.5,1)},
        paintSlices:vector(),paintScale:vector(1,1,1,1),paintFlags:vector(1),paintOpacity:vector(1),
        paintFinish:vector(.5,.5,.5,.5),paintExtra:vector(),lipFilm:vector(),lipControls:vector(),
        skinLight:vector(0,0,0,.04),uTile:{value:tile==='Face'?.25:.75}}
      for(const name of ['Base','Conceal','Cheek','Primary','Secondary','Lip'])uniforms['paint'+name]={value:new T.Color()}
      const material=new T.ShaderMaterial({uniforms,
        // The shipped string declares these two varyings itself.
        vertexShader:`
          uniform float uTile;
          varying vec2 vTileUV,vNativeUV;
          void main(){vTileUV=vec2(uTile,.5);vNativeUV=vec2(.25,.5);gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader:`
          uniform vec4 lipFilm,lipControls,skinLight;
          vec3 vLipBand;
          float lipBorder(vec3 p){return 0.;}
          struct SkinSample{vec3 pigment;float rough;float oil;vec2 fold;};
          ${glsl.channels}
          ${glsl.applyMaps}
          ${glsl.makeup}
          ${glsl.slot}
          struct Surface{MakeupSample paint;};
          struct Material{vec3 specularColor;};
          void main(){
            vLipBand=vec3(0.);
            SkinSample tissue=SkinSample(vec3(.5),.5,0.,vec2(0.));
            vec3 color=vec3(.5),p=vec3(0.);float rough=.5,cavity=0.,ao=1.;
            CustomChannels mapped=applyMaps(color,rough,cavity,ao);
            MakeupSample paint=applyMakeup(tissue.pigment,tissue.rough,cavity);
            lipstickFinish(tissue,paint,p);
            ${glsl.mapped}
            materialInstance(tissue,paint);
            Surface surface=Surface(paint);
            Material material=Material(vec3(.04));
            float skinWeight=1.,metalnessFactor=0.;
            ${glsl.f0Line}
            gl_FragColor=vec4(material.specularColor.r,paint.specular,paint.coverage,1.);
          }`})
      const mesh=new T.Mesh(new T.PlaneGeometry(2,2),material)
      scene.add(mesh)
      renderer.setRenderTarget(target);renderer.render(scene,camera)
      const pixel=new Float32Array(4)
      renderer.readRenderTargetPixels(target,0,0,1,1,pixel)
      results.push({label:c.label+' · '+tile,f0:pixel[0],coverage:pixel[2]})
      scene.remove(mesh);mesh.geometry.dispose();material.dispose();overrides.dispose()
    }
    mask.dispose();target.dispose();renderer.dispose()
    return results
  },{glsl,cases})
  assert.deepEqual(errors,[])
  const map9=2*230/255,half=128/255
  const want={'map .5':.04*128/255*2,'map .9, gain .5':.04*map9,'map .9, gain 1':.08*map9,
    'slot .6 over map':.048,'half map strength':.08*(.5+(map9-.5)*.5),
    'makeup over map':.08*(.5*(1-half)+(map9-.5)*(1-half)),'no map weight':.04,
    'makeup, no map weight':.04*(1-half)}
  assert.equal(f0.length,2*cases.length)
  for(const r of f0){
    const [name]=r.label.split(' · ')
    near(r.f0,want[name],1e-5,r.label)
    near(r.coverage,name.startsWith('makeup')?half:0,1e-5,r.label+' coverage')
  }
  t.diagnostic(JSON.stringify(f0.map(r=>[r.label,+r.f0.toFixed(5)])))

  const points=[]
  for(const [a,b,phi] of [[0,0,0],[.4,0,0],[.7,.9,Math.PI],[1.2,.5,2],[1.35,1.35,Math.PI]])
    for(const rough of [.0525,.2,.45,.8,1])
      for(const [lobe,weight] of [[[.8,1.1,.5],1],[[.8,1.1,.5],.1],[[.8,1.1,.5],.05],[[.8,1.1,.5],1e-4],
        [[.8,1.1,.5],0],[[1,1,.5],1],[[.5,2,.25],1]])points.push({a,b,phi,rough,lobe,weight})
  const lobed=await page.evaluate(({glsl,points})=>{
    const {T,getDFGLUT}=window.fixture
    const renderer=new T.WebGLRenderer(),target=new T.WebGLRenderTarget(1,1,{type:T.FloatType})
    const scene=new T.Scene(),camera=new T.Camera()
    const uniforms={dfgLUT:{value:getDFGLUT()},light:{value:new T.Vector3()},view:{value:new T.Vector3()},
      lobe:{value:new T.Vector3()},rough:{value:0},meanRough:{value:0},weight:{value:0}}
    const material=new T.ShaderMaterial({uniforms,
      vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        #include <common>
        #include <lights_physical_pars_fragment>
        uniform vec3 light,view,lobe;
        uniform float rough,meanRough,weight;
        float skinWeight;
        ${glsl.lobes}
        void main(){
          skinWeight=weight;
          PhysicalMaterial m;
          m.roughness=rough;m.specularColor=vec3(.04);m.specularF90=1.;
          PhysicalMaterial mean=m;mean.roughness=meanRough;
          vec3 n=vec3(0.,0.,1.);
          gl_FragColor=vec4(dualLobe(light,view,n,m,lobe).r,
            BRDF_GGX_Multiscatter(light,view,n,mean).r,BRDF_GGX(light,view,n,mean).r,
            BRDF_GGX_Multiscatter(light,view,n,m).r);
        }`})
    scene.add(new T.Mesh(new T.PlaneGeometry(2,2),material))
    renderer.setRenderTarget(target)
    const out=points.map(p=>{
      uniforms.light.value.set(Math.sin(p.a),0,Math.cos(p.a))
      uniforms.view.value.set(Math.sin(p.b)*Math.cos(p.phi),Math.sin(p.b)*Math.sin(p.phi),Math.cos(p.b))
      uniforms.lobe.value.fromArray(p.lobe)
      uniforms.rough.value=p.rough;uniforms.weight.value=p.weight
      const t=Math.min(1,p.weight/.15),fade=t*t*(3-2*t)
      const [r0,r1]=[0,1].map(i=>Math.min(1,Math.max(.0525,p.rough*(1+(p.lobe[i]-1)*fade))))
      uniforms.meanRough.value=r0+(r1-r0)*p.lobe[2]
      renderer.render(scene,camera)
      const pixel=new Float32Array(4)
      renderer.readRenderTargetPixels(target,0,0,1,1,pixel)
      return [...pixel]
    })
    material.dispose();target.dispose();renderer.dispose()
    return out
  },{glsl,points})
  assert.deepEqual(errors,[])
  let worst=0
  for(const [i,p] of points.entries()){
    const [dual,meanMulti,meanSingle,single]=lobed[i],label=JSON.stringify(p)
    // The same specular term, computed here.
    const L=[Math.sin(p.a),0,Math.cos(p.a)]
    const V=[Math.sin(p.b)*Math.cos(p.phi),Math.sin(p.b)*Math.sin(p.phi),Math.cos(p.b)]
    const sum=L.map((x,k)=>x+V[k]),length=Math.hypot(...sum),H=sum.map(x=>x/length)
    const nl=L[2],nv=V[2],nh=H[2],vh=V[0]*H[0]+V[1]*H[1]+V[2]*H[2]
    const fade=Math.min(1,10*p.weight)
    const [r0,r1]=[0,1].map(k=>Math.min(1,Math.max(.0525,p.rough*(1+(p.lobe[k]-1)*fade))))
    const D=r=>{const a2=r**4,d=nh*nh*(a2-1)+1;return a2/(Math.PI*d*d)}
    const a2=(r0+(r1-r0)*p.lobe[2])**4
    const G=.5/(nl*Math.sqrt(a2+(1-a2)*nv*nv)+nv*Math.sqrt(a2+(1-a2)*nl*nl))
    const fr=2**((-5.55473*vh-6.98316)*vh),F=.04*(1-fr)+fr
    const want=F*G*(D(r0)*(1-p.lobe[2])+D(r1)*p.lobe[2])
    // Peaks of a smooth surface reach thousands, so compare relative to them.
    // Near the roughness floor, float32 loses digits in the GGX denominator.
    const tolerance=(p.rough<.1?1e-2:2e-3)*Math.max(want,Math.abs(meanMulti),.01)
    near(dual-(meanMulti-meanSingle),want,tolerance,label)
    worst=Math.max(worst,Math.abs(dual-(meanMulti-meanSingle)-want)/tolerance)
    if(p.weight===0||(p.lobe[0]===1&&p.lobe[1]===1))near(dual,single,2e-5*Math.max(single,1),label+' single lobe')
    if(p.weight===1e-4)near(dual,single,.01*Math.max(single,.01),label+' near the edge')
  }
  // The fade ends at a mask weight of .1, so ordinary skin is unchanged.
  for(const [i,p] of points.entries())if(p.weight===.1)assert.deepEqual(lobed[i],lobed[i-1],JSON.stringify(p))
  t.diagnostic(points.length+' lobe points, worst error '+worst.toFixed(3)+' of the tolerance')
})
