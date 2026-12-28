import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import * as T from 'three'
import {detailGLSL,fiberLightGLSL} from '../../src/hair-studio/strand-detail.js'
import {createStrandShadows} from '../../src/hair-studio/strand-shadow.js'
import {bakeStrandLight} from '../../src/hair-studio/strand-light.js'
import {encodeGroom,decodeGroom} from '../../src/hair-studio/groom/format.js'
import {groomDensity} from '../../src/hair-studio/groom/density.js'
import {groomOrder,orderBins} from '../../src/hair-studio/groom/order.js'
import {groomDefaults,groomView,strandSeed,textureWidth} from '../../src/hair-studio/groom/render.js'
import {importedGrooms} from '../../src/hair-studio/groom/index.js'
import {keyDiskReceiver} from '../../src/studio/key-disk.js'
import {clearKeyFlag,updateKeyFlag} from '../../src/studio/key-flag.js'
import {fiberState} from '../../src/portrait/fiber-light.js'
import {groomVisibility} from '../../src/portrait/fiber-visibility.js'

// Synthetic strands on a small cap, with the given point counts.
function synthetic(counts=[2,5,26],{colors=false,radius=.00005}={}){
  const offsets=new Uint32Array(counts.length+1)
  counts.forEach((n,i)=>offsets[i+1]=offsets[i]+n)
  const points=offsets[counts.length]
  const positions=new Float32Array(3*points)
  for(let s=0;s<counts.length;s++)for(let p=offsets[s],j=0;p<offsets[s+1];p++,j++)
    positions.set([.001*(s%97)+.0001*Math.sin(j),1.68+.0007*j,.02+.0005*(s%53)+.0002*Math.cos(s+j)],3*p)
  return {offsets,positions,radii:new Float32Array(points).fill(radius),
    group:Uint16Array.from(counts,(_,i)=>i%3),
    ...(colors&&{colors:Uint8Array.from({length:3*points},(_,i)=>i%256)})}
}
const decoded=(counts,options)=>decodeGroom(encodeGroom(synthetic(counts,options)))
const look={shade:'studio',hairColor:'#523120'}

test('the format keeps every value, with and without colors and from an unaligned buffer',()=>{
  for(const colors of [false,true]){
    const source=synthetic([2,5,26],{colors}),bytes=encodeGroom(source)
    const shifted=new Uint8Array(bytes.length+1)
    shifted.set(bytes,1)
    for(const input of [bytes,shifted.subarray(1)]){
      const groom=decodeGroom(input)
      assert.deepEqual([groom.strands,groom.points,groom.segments],[3,33,30])
      for(const key of ['offsets','positions','radii','group'])assert.deepEqual(groom[key],source[key],key)
      assert.deepEqual(groom.colors,colors?source.colors:null)
    }
  }
})

test('zero and largest radii are accepted',()=>{
  for(const radius of [0,.005])assert.equal(decoded([2],{radius}).radii[0],Math.fround(radius))
})

test('encoding refuses each broken rule',()=>{
  const refuse=(change,message)=>{
    const source=synthetic([3,3])
    change(source)
    assert.throws(()=>encodeGroom(source),message)
  }
  refuse(s=>{s.offsets=Uint32Array.of(0);s.positions=new Float32Array();s.radii=new Float32Array();s.group=new Uint16Array()},/strand count/)
  refuse(s=>{s.offsets=new Uint32Array(200002)},/strand count/)
  refuse(s=>{s.positions=new Float32Array(3*(1<<22))},/point count/)
  refuse(s=>{s.radii=new Float32Array(5)},/do not match/)
  refuse(s=>{s.group=new Uint16Array(3)},/do not match/)
  refuse(s=>{s.colors=new Uint8Array(3)},/do not match/)
  refuse(s=>{s.offsets[0]=1},/offsets/)
  refuse(s=>{s.offsets[2]=5},/offsets/)
  refuse(s=>{s.offsets[1]=1},/two points/)
  refuse(s=>{s.offsets[1]=7},/two points/)
  for(const value of [NaN,Infinity,10.5])refuse(s=>{s.positions[4]=value},/position/)
  for(const value of [NaN,-1e-6,.0051])refuse(s=>{s.radii[2]=value},/radius/)
})

test('encoding refuses groups and colors that would wrap or truncate',()=>{
  const source=synthetic([3]),colors=Array.from({length:9},()=>0)
  for(const value of [70000,-1,1.5]){
    assert.throws(()=>encodeGroom({...source,group:[value]}),/groom group/,String(value))
    assert.throws(()=>encodeGroom({...source,colors:colors.with(8,value===70000?256:value)}),/groom color/,String(value))
  }
  const groom=decodeGroom(encodeGroom({...source,group:[65535],colors:colors.with(8,255)}))
  assert.equal(groom.group[0],65535)
  assert.equal(groom.colors[8],255)
})

test('decoding refuses a damaged header, length or data',()=>{
  const bytes=encodeGroom(synthetic([3,3]))
  const refuse=(offset,value,message,type='setUint32')=>{
    const copy=bytes.slice()
    new DataView(copy.buffer)[type](offset,value,true)
    assert.throws(()=>decodeGroom(copy),message)
  }
  refuse(0,0,/groom file/)
  refuse(4,2,/version/)
  refuse(8,0,/strand count/)
  refuse(8,200001,/strand count/)
  refuse(12,1<<22,/point count/)
  refuse(16,2,/flags/)
  refuse(16,1,/length/)
  refuse(20,1,/offsets/)
  refuse(24,1,/two points/)
  refuse(32,NaN,/position/,'setFloat32')
  refuse(32+12*6,.006,/radius/,'setFloat32')
  assert.throws(()=>decodeGroom(bytes.subarray(0,bytes.length-1)),/length/)
  assert.throws(()=>decodeGroom(new Uint8Array([...bytes,0])),/length/)
  assert.throws(()=>decodeGroom(bytes.subarray(0,12)),/groom file/)
})

test('the order holds every segment once, far bins first and stable, past 2^20 points',()=>{
  const groom=decoded(Array.from({length:65600},()=>16))
  assert.ok(groom.points>1<<20)
  const order=groomOrder(groom),out=new Uint32Array(groom.segments)
  const axis=[.36,-.48,.8]
  order.sort(...axis,out)
  const strand=new Uint32Array(groom.points)
  for(let s=0;s<groom.strands;s++)strand.fill(s,groom.offsets[s],groom.offsets[s+1])
  const p=groom.positions
  const depth=Float32Array.from({length:groom.points},(_,i)=>axis[0]*p[3*i]+axis[1]*p[3*i+1]+axis[2]*p[3*i+2])
  const source=order.segments,keys=Float64Array.from(source,i=>depth[i]+depth[i+1])
  let low=Infinity,high=-Infinity
  for(const key of keys){low=Math.min(low,key);high=Math.max(high,key)}
  const bin=Uint16Array.from(keys,key=>(key-low)*((orderBins-1)/(high-low)))
  const expected=Array.from(source.keys()).sort((a,b)=>bin[a]-bin[b]||a-b)
  assert.ok(out.every((point,i)=>point===source[expected[i]]))
  const seen=new Uint8Array(groom.points)
  for(const point of out){
    seen[point]++
    assert.ok(strand[point]===strand[point+1])
  }
  assert.equal(seen.reduce((a,b)=>a+b,0),groom.segments)
  assert.ok(source.every(point=>seen[point]===1))
})

test('a flat depth range keeps the source order',()=>{
  const groom=decoded([4,3]),order=groomOrder(groom)
  assert.deepEqual(order.sort(0,0,0,new Uint32Array(5)),Uint32Array.of(0,1,2,4,5))
})

test('density follows the diameter, follows segment length and limits the peak',()=>{
  const mass=({data})=>data.reduce((a,b)=>a+b,0)
  const thin=groomDensity(decoded([5,9],{radius:.00001})),thick=groomDensity(decoded([5,9],{radius:.00002}))
  assert.equal(thin.gain,1)
  assert.ok(Math.abs(mass(thick)/mass(thin)-2)<1e-4)
  // One 80 mm strand, split unevenly, holds length * diameter / cell^2.
  const positions=Float32Array.of(0,1.6,0,.001,1.6,0,.05,1.6,0,.08,1.6,0)
  const line={strands:1,offsets:Uint32Array.of(0,4),positions,radii:new Float32Array(4).fill(.0001)}
  const field=groomDensity(line)
  assert.ok(Math.abs(mass(field)-.08*.0002*field.scale**2)<1e-4)
  assert.ok(Math.min(field.w,field.h,field.l)>=32)
  const dense=groomDensity(decoded(Array.from({length:4000},()=>6),{radius:.001}))
  assert.ok(dense.gain<1)
  const occupied=dense.data.filter(v=>v>0).sort()
  assert.ok(Math.abs(occupied[Math.floor(.95*(occupied.length-1))]-.9)<1e-5)
  assert.equal(bakeStrandLight(dense).length,4*dense.data.length)
})

test('the shared light text leaves the editor shader byte for byte the same',()=>{
  assert.equal(detailGLSL.length,9956)
  assert.equal(createHash('sha256').update(detailGLSL).digest('hex'),
    '8159ff6beb6ef5cfe816f8966c013a553d331549da14913c1908af29da19fbc9')
  assert.ok(fiberLightGLSL.startsWith('float density(vec3 q){'))
  assert.ok(fiberLightGLSL.endsWith('(rgb-vec3(y))*gain);\n}'))
})

test('the textures hold the source points bit for bit, with arc, strand and colors',t=>{
  const groom=decoded([2,textureWidth,3],{colors:true}),view=groomView(groom)
  t.after(view.dispose)
  const u=view.mesh.material.uniforms
  const points=u.strandPoints.value.image,meta=u.strandMeta.value.image.data
  assert.deepEqual([points.width,points.height],[textureWidth,2])
  for(let p=0;p<groom.points;p++){
    for(let d=0;d<3;d++)assert.ok(Object.is(points.data[4*p+d],groom.positions[3*p+d]))
    assert.equal(points.data[4*p+3],groom.radii[p])
    for(let d=0;d<3;d++)assert.equal(u.pointColors.value.image.data[4*p+d],groom.colors[3*p+d])
  }
  assert.equal(meta[0],0)
  assert.equal(meta[1],0)
  assert.equal(meta[2*2+1],1)
  assert.equal(u.strandInfo.value.image.data[0],meta[2])
  assert.equal(u.segmentOrder.value.image.data.length,2*textureWidth)
  assert.equal(view.mesh.geometry.instanceCount,groom.segments)
  assert.equal(view.mesh.geometry.boundingBox.min.y,groom.positions.reduce((m,v,i)=>i%3===1?Math.min(m,v):m,Infinity))
  assert.equal(view.mesh.visible,false)
  assert.equal(view.mesh.userData.portraitPreview,true)
})

test('settings, clay and file colors choose the tint',t=>{
  const view=groomView(decoded([3],{colors:true})),plain=groomView(decoded([3]))
  t.after(()=>{view.dispose();plain.dispose()})
  const u=view.mesh.material.uniforms,color=hex=>new T.Color(hex).getHex()
  assert.equal(view.mesh.material.defines.GROOM_COLORS,true)
  assert.ok(!plain.mesh.material.defines.GROOM_COLORS)
  view.update(look)
  assert.equal(u.fileTint.value,true)
  assert.equal(u.hairTint.value.getHex(),color('#523120'))
  assert.equal(u.widthScale.value,1)
  assert.equal(u.finish.value.z,0)
  view.update(look,{color:'#ff0000',width:150})
  assert.equal(u.fileTint.value,false)
  assert.equal(u.hairTint.value.getHex(),color('#ff0000'))
  assert.equal(u.widthScale.value,1.5)
  for(const shade of ['clay','rig']){
    view.update({...look,shade},{color:'#ff0000'})
    assert.equal(u.fileTint.value,false)
    for(const key of ['hairTint','accent','rootDye'])assert.equal(u[key].value.getHex(),color('#aaa8ae'),key)
    assert.equal(u.chromaResponse.value.x,0)
  }
  plain.update(look)
  assert.equal(plain.mesh.material.uniforms.tint.value.getHex(),color('#523120'))
})

test('imported strands are lit as fibers, with no surface normal',t=>{
  const view=groomView(decoded([3],{colors:true}))
  t.after(view.dispose)
  const shader=view.mesh.material.vertexShader,main=shader.slice(shader.indexOf('void main(){'))
  assert.match(main,/fiberColor=shadeStrand\(/)
  assert.doesNotMatch(main,/shadeFiber|secondary\(/)
  const light=shader.slice(shader.indexOf('vec3 scatterFiber('),shader.indexOf('void main(){'))
  assert.match(light,/vec3 shadeStrand\(/)
  assert.doesNotMatch(light,/dot\(n,|2\.38|1\.31|chromaResponse/)
  // The head screens the key, direct and scattered, and every other source.
  assert.match(light,/vec3 key=normalize\(transpose\(mat3\(modelViewMatrix\)\)\*l\);\s*float reach=transmittance\(uv,cell\*key\);/)
  assert.match(light,/return power\*headShade\(rest,key\)\*\(reach\*scatterFiber\(T,l,[^;]*\+\(sqrt\(max\(0\.,reach\)\)-reach\)\*ct\*\.3183\*C\);/)
  assert.match(light,/open=headShade\(rest,normalize\(transpose\(mat3\(modelViewMatrix\)\)\*l\)\);\s*return power\*sky\*open\*scatterFiber\(T,l,/)
  // Every source goes through one of the two screened functions.
  const body=light.slice(light.indexOf('vec3 shadeStrand('))
  assert.equal(body.match(/rgb\+=/g).length,4)
  for(const call of [
    'rgb+=keyLight(directionalLights[0].color,directionalLights[0].direction,',
    'rgb+=sideLight(directionalLights[i].color,directionalLights[i].direction,',
    'rgb+=i==0?keyLight(power,l,',
    'sideLight(power,normalize(to),'])assert.ok(body.includes(call),call)
  // Lamps reach the strand's axis, taken before the ribbon is widened.
  assert.match(body,/vec3 to=spotLights\[i\]\.position-at,/)
  assert.match(body,/vec3 to=pointLights\[i\]\.position-at;/)
  assert.match(main,/vec3 at=mv\.xyz;[\s\S]*mv\.xyz\+=lateral[\s\S]*shadeStrand\(at,point\.xyz,/)
  // The sky has no direction, so the head does not screen it.
  assert.match(light,/vec3 rgb=dome\*sky\*\.3183\*\(vec3\(\.0465\*2\.\*specular\)\+C\);/)
  assert.equal(light.match(/headShade\(rest,/g).length,2)
  // Both guards keep the lobes finite.
  assert.match(light,/float cd=max\(cos\(\.5\*abs\(asin\(sv\)-asin\(sl\)\)\),\.05\);/)
  assert.match(light,/C=clamp\(C,1\.e-4,1\.\);/)
  // The per strand value change applies to one color only.
  assert.match(main,/if\(fileTint\)pigment=tint;/)
})

test('roughness, specular and shadow reach the shader, and clay keeps the default shine',t=>{
  const view=groomView(decoded([3,4]))
  t.after(view.dispose)
  const u=view.mesh.material.uniforms,close=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-9,a+' '+b))
  const values=()=>[...u.roughness.value,...u.specular.value,u.shadowDepth.value]
  view.update(look)
  close(values(),[.4,.4,.5,.5,.65])
  const native={roughness:[60,20],specular:[10,90],shadow:150}
  view.update(look,native)
  close(values(),[.6,.2,.1,.9,1.5])
  view.update({...look,shade:'clay'},native)
  close(values(),[.4,.4,.5,.5,1.5])
  assert.deepEqual(groomDefaults,{width:100,color:null,roughness:[40,40],specular:[50,50],shadow:65,length:100,density:100})
  // The strand texture carries the exported seed.
  for(let s=0;s<2;s++)assert.equal(u.strandInfo.value.image.data[4*s+1],Math.fround(strandSeed(s)))
})

test('degenerate strands produce no NaN',t=>{
  // A zero chord, a full reversal and a strand of zero length.
  const source={offsets:Uint32Array.of(0,3,6,8),group:new Uint16Array(3),radii:new Float32Array(8),
    positions:Float32Array.of(0,1.6,0, 0,1.6,0, 0,1.61,0,  .01,1.6,0, .01,1.61,0, .01,1.6,0,  .02,1.6,0, .02,1.6,0)}
  const groom=decodeGroom(encodeGroom(source)),view=groomView(groom)
  t.after(view.dispose)
  const u=view.mesh.material.uniforms
  for(const key of ['strandPoints','strandMeta','strandInfo'])assert.ok(u[key].value.image.data.every(Number.isFinite),key)
  assert.ok(groomDensity(groom).data.every(Number.isFinite))
  assert.equal(view.stats.gain,1)
  const point={...source,positions:new Float32Array(24)}
  const flat=groomDensity(decodeGroom(encodeGroom(point)))
  assert.ok(flat.data.every(v=>v===0))
  assert.equal(flat.gain,1)
})

const renderer={getCurrentViewport:v=>v.set(0,0,800,600),shadowMap:{enabled:true},capabilities:{maxTextures:16}}
function camera(x,z){
  const c=new T.PerspectiveCamera()
  c.position.set(x,1.65,z)
  c.lookAt(0,1.65,0)
  c.updateMatrixWorld()
  return c
}

test('the view sorts again only when the view axis turns',t=>{
  const view=groomView(decoded([2,5,26]))
  t.after(view.dispose)
  const texture=view.mesh.material.uniforms.segmentOrder.value
  const draw=c=>view.mesh.onBeforeRender(renderer,null,c)
  draw(camera(0,1))
  const version=texture.version
  assert.equal(view.mesh.material.uniforms.viewportHeight.value,600)
  draw(camera(0,2))
  assert.equal(texture.version,version)
  draw(camera(1,0))
  assert.equal(texture.version,version+1)
  const expected=groomOrder(view.groom).sort(1,0,0,new Uint32Array(view.stats.segments))
  assert.deepEqual(texture.image.data.slice(0,view.stats.segments),expected)
})

test('shadow receivers borrow the volume of an imported groom',t=>{
  const view=groomView(decoded([4,8])),group=new T.Group()
  const body=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial())
  body.receiveShadow=true
  group.add(view.mesh,body)
  view.mesh.visible=true
  group.updateMatrixWorld()
  const shadows=createStrandShadows(group,{view})
  t.after(()=>{shadows.dispose();view.dispose();body.material.dispose()})
  shadows.prepare(renderer,camera(0,1))
  const shader={...T.ShaderLib.standard,uniforms:{}}
  body.material.onBeforeCompile(shader,renderer)
  shadows.restore()
  assert.equal(shader.uniforms.strandDensity.value,view.mesh.material.uniforms.extinction.value)
})

// A skin receiver under a switchable hair view, as the figure reads it.
function receiver(t,source=new T.MeshStandardMaterial(),surface){
  const view=groomView(decoded([4,8])),group=new T.Group(),studio={view}
  const body=new T.Mesh(new T.BufferGeometry(),source)
  body.receiveShadow=true
  view.mesh.visible=true
  view.update(look)
  group.add(view.mesh,body)
  const shadows=createStrandShadows(group,studio,surface)
  t.after(()=>{shadows.dispose();view.dispose();source.dispose()})
  const compile=()=>{
    group.updateMatrixWorld()
    shadows.prepare(renderer,camera(0,1))
    const shader={...T.ShaderLib.standard,uniforms:{}}
    body.material.onBeforeCompile(shader,renderer)
    const key=body.material.customProgramCacheKey()
    shadows.restore()
    return {...shader,key}
  }
  return {view,group,studio,body,compile}
}
const lampCalls=[['Spot','spot','x','y'],['Point','point','z','w']]
function assertLampsScreened(fragment){
  for(const [type,name,first,second] of lampCalls){
    const call=new RegExp(`get${type}LightInfo\\( ${name}Light, geometryPosition, directLight \\);\\s*#if UNROLLED_LOOP_INDEX == 0\\s*`+
      `directLight\\.color\\*=vStrandNear\\.${first};\\s*#elif UNROLLED_LOOP_INDEX == 1\\s*`+
      `directLight\\.color\\*=vStrandNear\\.${second};\\s*#else\\s*directLight\\.color\\*=vStrandLight\\.z;`,'g')
    assert.equal(fragment.match(call)?.length,1,type)
  }
  assert.equal(fragment.match(/getDirectionalLightInfo\( directionalLight, directLight \);\s*#if UNROLLED_LOOP_INDEX == 0\s*directLight\.color\*=vStrandLight\.x;/g)?.length,1)
}

test('two spot and two point lamps each keep their own visibility',t=>{
  const chunk=T.ShaderChunk.lights_fragment_begin
  const {vertexShader,fragmentShader,key}=receiver(t).compile()
  assert.ok(key.endsWith('-strand-shadow-near'))
  assertLampsScreened(fragmentShader)
  assert.equal(T.ShaderChunk.lights_fragment_begin,chunk)
  // Once with the studio rays and once without them.
  for(const [part,type,array,i] of [['x','SPOT','spotLights',0],['y','SPOT','spotLights',1],
    ['z','POINT','pointLights',0],['w','POINT','pointLights',1]]){
    const lines=[...vertexShader.matchAll(new RegExp(`#if NUM_${type}_LIGHTS > ${i}\\s*vStrandNear\\.${part}=([^;]*);`,'g'))]
    assert.equal(lines.length,2,part)
    for(const [,value] of lines)assert.ok(value.includes(`${array}[${i}].position-p`),value)
    assert.match(lines[0][1],/^strandLamp\(/)
    // Only the first spot takes the key's weights.
    assert.ok(lines[1][1].startsWith(part==='x'?'(.13+.87*strandBeam(':'(.24+.76*strandBeam('),lines[1][1])
    assert.ok(lines[1][1].endsWith(part==='x'?'mix(1.,access,.22)':'mix(1.,access,.38)'),lines[1][1])
  }
  // Without lamps the varying does not exist, and it starts fully open.
  const guard='#if NUM_SPOT_LIGHTS > 0 || NUM_POINT_LIGHTS > 0'
  for(const text of [vertexShader,fragmentShader])assert.ok(text.includes(guard+'\n  varying vec4 vStrandNear;'))
  const body=vertexShader.slice(vertexShader.indexOf('vec3 strandVisibility('))
  assert.ok(body.indexOf('vStrandNear=vec4(1.);')>0)
  assert.ok(body.indexOf('vStrandNear=vec4(1.);')<body.indexOf('return vec3(1.);'))
  assert.equal(vertexShader.match(/2\.\*strandDepth\*textureLod\(/g).length,2)
  assert.doesNotMatch(vertexShader,/2\.\*textureLod\(/)
})

test('lamps are screened after the key disk and the flag expand the lighting',t=>{
  const spot=new T.SpotLight()
  updateKeyFlag(spot,{keyFlag:true},'#000000')
  t.after(()=>clearKeyFlag(spot))
  for(const [disk,key] of [[1,null],[0,spot],[1,spot]]){
    const source=new T.MeshStandardMaterial(),lit=keyDiskReceiver(source)
    lit.update(disk,key)
    source.onBeforeCompile=shader=>lit.compile(shader)
    const {fragmentShader}=receiver(t,source).compile()
    assert.doesNotMatch(fragmentShader,/#include <lights_fragment_begin>/)
    assert.equal(/keyDiskShadow\( spotShadowMap/.test(fragmentShader),!!disk)
    assert.equal(/studioKeyFlag\(spotLightCoord/.test(fragmentShader),!!key)
    assertLampsScreened(fragmentShader)
  }
})

test('a full texture budget keeps the inactive cutouts on the lamp program',t=>{
  const source=new T.MeshStandardMaterial()
  source.defines.JEWELRY_SLOTS=1
  source.onBeforeCompile=shader=>{
    shader.fragmentShader='uniform float customBlend;\nuniform bool makeupOn;\n'+shader.fragmentShader
  }
  const uniforms={customBlend:{value:1},makeupOn:{value:true}}
  const {compile,body}=receiver(t,source,{material:source,uniforms})
  assert.equal(compile().uniforms.strandDensity,undefined)
  assert.equal(body.material,source)
  uniforms.customBlend.value=0
  let shader=compile()
  assert.ok(shader.key.endsWith('-strand-shadow-near-layers'))
  assert.match(shader.fragmentShader,/const float customBlend=0\.;/)
  assertLampsScreened(shader.fragmentShader)
  uniforms.customBlend.value=1;uniforms.makeupOn.value=false
  shader=compile()
  assert.ok(shader.key.endsWith('-strand-shadow-near-makeup'))
  assert.match(shader.fragmentShader,/const bool makeupOn=false;/)
  assert.match(shader.fragmentShader,/uniform float customBlend;/)
  assertLampsScreened(shader.fragmentShader)
})

test('the shadow density follows the slot setting without a new volume',t=>{
  const {view,compile}=receiver(t)
  view.update(look,{shadow:70})
  const first=compile(),density=first.uniforms.strandDensity.value
  assert.ok(Math.abs(first.uniforms.strandDepth.value-.7)<1e-9)
  view.update(look,{shadow:100})
  const second=compile()
  assert.equal(second.uniforms.strandDepth,first.uniforms.strandDepth)
  assert.equal(second.uniforms.strandDepth.value,1)
  assert.equal(second.uniforms.strandDensity.value,density)
})

test('switching between imported and grown hair switches the program',t=>{
  const {view,group,studio,compile}=receiver(t)
  const grid=new T.Data3DTexture(new Uint8Array(8),2,2,2),hair=new T.Object3D()
  hair.material={visible:true,defines:{FINE_STRANDS:true},uniforms:{extinction:{value:grid},
    gridOrigin:{value:new T.Vector3()},gridScale:{value:1},offsetMode:{value:0},shadowDepth:{value:.3}}}
  group.add(hair)
  const grown={mesh:hair,fibers:{ids:[0]},motion:{version:0,image:{data:new Float32Array(4)}}}
  const imported=compile()
  assert.equal(imported.uniforms.strandDensity.value,view.mesh.material.uniforms.extinction.value)
  studio.view=grown
  const native=compile()
  assert.ok(native.key.endsWith('-strand-shadow'))
  assert.equal(native.uniforms.strandDensity.value,grid)
  assert.equal(native.uniforms.strandDepth,undefined)
  assert.doesNotMatch(native.vertexShader+native.fragmentShader,/vStrandNear|strandDepth/)
  studio.view=view
  const back=compile()
  assert.ok(back.key.endsWith('-strand-shadow-near'))
  assert.equal(back.vertexShader,imported.vertexShader)
  assert.equal(back.uniforms.strandDensity.value,view.mesh.material.uniforms.extinction.value)
  grid.dispose()
})

test('slots attach, show, replace and dispose',t=>{
  const parent=new T.Group(),grooms=importedGrooms(parent)
  const bytes=encodeGroom(synthetic([3,4]))
  assert.throws(()=>grooms.attach('beard','a',bytes),/slot/)
  grooms.attach('hair','a',bytes)
  grooms.attach('brows','b',bytes)
  const hair=grooms.view('hair'),brows=grooms.view('brows')
  assert.equal(hair.mesh.visible,false)
  assert.deepEqual([grooms.has('hair'),grooms.has('lashes'),grooms.id('brows')],[true,false,'b'])
  grooms.update(look,{hair:false,face:true})
  assert.deepEqual([hair.mesh.visible,brows.mesh.visible],[false,true])
  grooms.update({...look,grooms:{hair:{width:200}}},{hair:true,face:false})
  assert.deepEqual([hair.mesh.visible,brows.mesh.visible],[true,false])
  assert.equal(hair.mesh.material.uniforms.widthScale.value,2)
  assert.equal(grooms.stats.hair.segments,5)
  assert.throws(()=>grooms.attach('hair','c',bytes.subarray(1)),/groom/)
  assert.equal(grooms.view('hair'),hair)
  assert.equal(hair.suspended,false)
  let released=0
  hair.mesh.material.uniforms.strandPoints.value.addEventListener('dispose',()=>released++)
  grooms.attach('hair','c',bytes)
  assert.deepEqual([released,hair.suspended,hair.mesh.parent,grooms.id('hair')],[1,true,null,'c'])
  grooms.attach('brows',null,null)
  assert.equal(grooms.has('brows'),false)
  const last=grooms.view('hair')
  grooms.dispose()
  assert.equal(last.suspended,true)
  assert.equal(parent.children.length,0)
})

test('imported brows alone put a shadow ribbon on the face',t=>{
  const parent=new T.Group(),face=new T.Group(),grooms=importedGrooms(parent,face)
  t.after(grooms.dispose)
  const counts=[3,4],bytes=encodeGroom(synthetic(counts))
  grooms.attach('hair','a',bytes)
  grooms.attach('lashes','a',bytes)
  assert.equal(face.children.length,0)
  grooms.attach('brows','b',bytes)
  assert.equal(face.children.length,1)
  const mesh=face.children[0],{position,color,uv}=mesh.geometry.attributes
  assert.equal(mesh.name,'Imported brow shadow')
  assert.deepEqual([position.count,color.count,color.itemSize],[14,14,4])
  for(let v=0;v<color.count;v++)assert.equal(color.getW(v),1)
  assert.deepEqual([0,4,6,12].map(v=>uv.getY(v)),[0,1,0,1])
  for(let v=0;v<position.count;v+=2){
    assert.ok(Math.abs(position.getX(v+1)-position.getX(v)-.0001)<1e-6)
    assert.equal(position.getY(v+1),position.getY(v))
    assert.equal(position.getZ(v+1),position.getZ(v))
  }
  assert.equal(mesh.userData.portraitPreview,true)
  assert.equal(mesh.userData.faceFibers,undefined)
  assert.deepEqual([mesh.castShadow,mesh.receiveShadow,mesh.frustumCulled],[false,false,false])
  const hits=[]
  mesh.raycast(new T.Raycaster(),hits)
  assert.equal(hits.length,0)
  assert.equal(mesh.visible,false)

  const settings={brows:{shadow:80,width:150}},shown={...look,grooms:settings}
  for(let i=0;i<2;i++){
    grooms.update(shown,{face:true})
    assert.ok(Math.abs(fiberState(mesh).fiberRoot.value-1.2)<1e-9)
    assert.deepEqual([mesh.visible,mesh.material.visible,mesh.receiveShadow],[true,true,false])
    assert.equal(fiberState(mesh).fiberShadowOnly.value,true)
  }
  grooms.update({...shown,[groomVisibility]:{shadow:false}},{face:true})
  assert.equal(mesh.visible,false)
  grooms.update(shown,{face:true})
  assert.equal(mesh.visible,true)
  grooms.update(shown,{face:false})
  assert.equal(mesh.visible,false)
  grooms.update({...look,grooms:{brows:{shadow:0}}},{face:true})
  assert.equal(mesh.visible,false)

  assert.throws(()=>grooms.attach('brows','c',bytes.subarray(1)),/groom/)
  assert.deepEqual(face.children,[mesh])
  let released=0
  for(const source of [mesh.geometry,mesh.material])source.addEventListener('dispose',()=>released++)
  grooms.attach('brows','c',bytes)
  assert.deepEqual([released,face.children.length,mesh.parent],[2,1,null])
  const next=face.children[0]
  next.geometry.addEventListener('dispose',()=>released++)
  next.material.addEventListener('dispose',()=>released++)
  grooms.attach('brows',null,null)
  assert.deepEqual([released,face.children.length],[4,0])
  grooms.attach('brows','d',bytes)
  grooms.dispose()
  assert.equal(face.children.length,0)

  const alone=importedGrooms(parent)
  alone.attach('brows','b',bytes)
  alone.update(look,{face:true})
  assert.equal(alone.view('brows').mesh.visible,true)
  alone.dispose()
})

test('a failed shadow ribbon keeps the current groom and frees the new view',t=>{
  const parent=new T.Group(),face=new T.Group(),grooms=importedGrooms(parent,face)
  t.after(grooms.dispose)
  const bytes=encodeGroom(synthetic([3,4]))
  grooms.attach('brows','a',bytes)
  const view=grooms.view('brows'),root=view.mesh.parent,[ribbon]=face.children
  let released=0
  for(const source of [view.mesh.geometry,view.mesh.material,ribbon.geometry,ribbon.material])
    source.addEventListener('dispose',()=>released++)
  // Only the ribbon computes a bounding sphere while attaching.
  const broken=t.mock.method(T.BufferGeometry.prototype,'computeBoundingSphere',()=>{throw Error('no sphere')})
  const freed=[T.BufferGeometry,T.Material].map(type=>t.mock.method(type.prototype,'dispose'))
  assert.throws(()=>grooms.attach('brows','b',bytes),/no sphere/)
  const gone=freed.map(spy=>spy.mock.calls.map(call=>call.this))
  for(const spy of [broken,...freed])spy.mock.restore()
  assert.equal(gone[0].filter(source=>source.isInstancedBufferGeometry).length,1)
  assert.equal(gone[1].filter(source=>source.isShaderMaterial).length,1)
  assert.equal(released,0)
  assert.equal(grooms.view('brows'),view)
  assert.equal(grooms.id('brows'),'a')
  assert.equal(view.suspended,false)
  assert.deepEqual(root.children,[view.mesh])
  assert.deepEqual(face.children,[ribbon])
})

// A flat skin under the synthetic strands, 2 mm between vertices.
function skin(){
  const side=20,reference=new Float32Array(3*side*side),triangles=[]
  for(let j=0;j<side;j++)for(let i=0;i<side;i++){
    reference.set([-.015+.002*i,1.679,.005+.002*j],3*(j*side+i))
    if(i+1<side&&j+1<side){
      const a=j*side+i
      triangles.push(a,a+side,a+1,a+1,a+side,a+side+1)
    }
  }
  const lifted=d=>reference.map((v,i)=>i%3===1?v+d:v)
  return {reference,lifted,body:{triangles:Uint32Array.from(triangles)}}
}
const still=new T.Matrix4()
const disposals=(...textures)=>{
  const counts=textures.map(()=>0)
  textures.forEach((texture,i)=>texture.addEventListener('dispose',()=>counts[i]++))
  return counts
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' '+b)

test('strands follow the skin in the portrait frame and hand back the source bytes',t=>{
  const {reference,lifted,body}=skin(),parent=new T.Group(),grooms=importedGrooms(parent,undefined,body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.update(look,{hair:true})
  const view=grooms.view('hair'),u=view.mesh.material.uniforms
  const points=u.strandPoints.value,source=points.image.data.slice(),box=view.mesh.geometry.boundingBox
  const bottom=box.min.y,sorted=u.segmentOrder.value
  // Without a skin nothing moves.
  grooms.follow(lifted(.01),still,true)
  assert.equal(points.version,1)
  grooms.setSkin('s',reference)
  grooms.follow(reference,still,true)
  assert.equal(points.version,1)
  view.mesh.onBeforeRender(renderer,null,camera(0,1))
  const order=sorted.version
  // The live skin comes in figure space, under the portrait group's matrix.
  const matrix=new T.Matrix4().makeRotationY(.3).setPosition(.1,.2,.3),world=lifted(.001)
  const v=new T.Vector3()
  for(let i=0;i<world.length;i+=3)v.fromArray(world,i).applyMatrix4(matrix).toArray(world,i)
  grooms.follow(world,matrix,true)
  for(let p=0;p<view.groom.points;p++){
    near(points.image.data[4*p],source[4*p])
    near(points.image.data[4*p+1],source[4*p+1]+.001)
    assert.equal(points.image.data[4*p+3],source[4*p+3])
  }
  assert.equal(view.groom.positions[1],source[1])
  near(box.min.y,bottom+.001)
  near(view.mesh.geometry.boundingSphere.center.y,(box.min.y+box.max.y)/2)
  // The same camera sorts again.
  view.mesh.onBeforeRender(renderer,null,camera(0,1))
  assert.equal(sorted.version,order+1)
  grooms.follow(reference,still,true)
  assert.deepEqual(new Uint8Array(points.image.data.buffer),new Uint8Array(source.buffer))
  assert.deepEqual(view.positions,view.groom.positions)
})

test('a hair volume waits for a settled shape, and each shape has its own texture',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),undefined,body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  grooms.update(look,{hair:true})
  const u=grooms.view('hair').mesh.material.uniforms
  const first=u.extinction.value,origin=u.gridOrigin.value.y,freed=disposals(first)
  grooms.follow(lifted(.001),still)
  assert.equal(u.extinction.value,first)
  // The release of a drag moves nothing, and builds what was put off.
  grooms.follow(lifted(.001),still,true)
  const second=u.extinction.value,dropped=disposals(second)
  assert.notEqual(second,first)
  near(u.gridOrigin.value.y,origin+.001)
  grooms.follow(lifted(.001),still,true)
  assert.equal(u.extinction.value,second)
  // A playback frame keeps the last volume.
  grooms.follow(lifted(.002),still)
  assert.equal(u.extinction.value,second)
  grooms.follow(lifted(.002),still,true)
  const third=u.extinction.value,last=disposals(third)
  assert.notEqual(third,second)
  assert.deepEqual([freed[0],dropped[0]],[0,1])
  grooms.follow(reference,still,true)
  assert.equal(u.extinction.value,first)
  assert.equal(u.gridOrigin.value.y,origin)
  assert.deepEqual([freed[0],last[0]],[0,1])
  grooms.follow(lifted(.001),still,true)
  const held=disposals(u.extinction.value)
  grooms.dispose()
  assert.deepEqual([freed[0],held[0]],[1,1])
})

test('hidden strands catch up when shown, and another skin binds the same file anew',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),undefined,body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  const view=grooms.view('hair'),u=view.mesh.material.uniforms,original=u.extinction.value
  const source=view.groom.positions[1],live=lifted(.001)
  grooms.update(look,{hair:false})
  grooms.follow(live,still,true)
  assert.equal(view.positions[1],source)
  grooms.update(look,{hair:true})
  grooms.follow(live,still,true)
  near(view.positions[1],source+.001)
  // A new skin returns the source shape, then binds to it.
  grooms.setSkin('other',lifted(-.001))
  assert.equal(view.positions[1],source)
  assert.equal(u.extinction.value,original)
  grooms.follow(live,still,true)
  near(view.positions[1],source+.002)
  grooms.setSkin(undefined,null)
  grooms.follow(live,still,true)
  assert.equal(view.positions[1],source)
})

// Strands of unequal length, long enough for a cut to show.
const uneven=()=>encodeGroom(synthetic([4,8,12,26,26,26]))
const shaped=(grooms,settings,shown={hair:true})=>{
  grooms.update({...look,grooms:{hair:settings}},shown)
  return grooms.view('hair')
}

test('hair is built anew once per change of length or density, and only hair',t=>{
  const parent=new T.Group(),grooms=importedGrooms(parent)
  t.after(grooms.dispose)
  grooms.attach('hair','a',uneven())
  grooms.attach('brows','b',uneven())
  const first=grooms.view('hair'),brows=grooms.view('brows'),root=first.mesh.parent
  const source=first.groom
  assert.equal(shaped(grooms,{width:150,color:'#112233'}),first)
  assert.equal(shaped(grooms,{length:100,density:100}),first)
  let released=0
  first.mesh.material.uniforms.strandPoints.value.addEventListener('dispose',()=>released++)
  const half=shaped(grooms,{density:50})
  assert.notEqual(half,first)
  assert.deepEqual([released,first.suspended,first.mesh.parent,half.mesh.parent],[1,true,null,root])
  assert.equal(half.mesh.visible,true)
  assert.deepEqual([half.groom.strands,grooms.id('hair')],[4,'a'])
  // The kept strands are drawn with their own seeds, not those of their places.
  const info=half.mesh.material.uniforms.strandInfo.value.image.data,seeds=[...half.groom.seeds]
  assert.deepEqual(seeds.map((_,s)=>info[4*s+1]),seeds)
  assert.notDeepEqual(seeds,seeds.map((_,s)=>Math.fround(strandSeed(s))))
  assert.equal(shaped(grooms,{density:50,color:'#ffffff',width:20}),half)
  const short=shaped(grooms,{length:20,density:50})
  assert.notEqual(short,half)
  // Back at 100 of both, the strands of the file are drawn.
  assert.equal(shaped(grooms,undefined).groom,source)
  assert.equal(grooms.shaped('hair',{}),source)
  assert.equal(grooms.shaped('hair',{density:50}).strands,4)
  assert.equal(grooms.shaped('brows',{density:50}),brows.groom)
  assert.equal(grooms.shaped('lashes',{}),undefined)
  grooms.update({...look,grooms:{brows:{width:50}}},{face:true})
  assert.equal(grooms.view('brows'),brows)
  // Hidden hair is rebuilt too.
  const hidden=shaped(grooms,{density:50},{hair:false})
  assert.deepEqual([hidden.groom.strands,hidden.mesh.visible],[4,false])
})

test('attach builds hair with its settings at once, and a failed rebuild keeps the view',t=>{
  const parent=new T.Group(),grooms=importedGrooms(parent)
  t.after(grooms.dispose)
  grooms.attach('hair','a',uneven(),{density:50,width:150})
  const view=grooms.view('hair')
  assert.equal(view.groom.strands,4)
  assert.equal(shaped(grooms,{density:50}),view)
  let released=0
  view.mesh.geometry.addEventListener('dispose',()=>released++)
  const broken=t.mock.method(T.BufferGeometry.prototype,'setIndex',()=>{throw Error('no memory')})
  assert.throws(()=>shaped(grooms,{density:75}),/no memory/)
  broken.mock.restore()
  assert.equal(grooms.view('hair'),view)
  assert.deepEqual([released,view.suspended,view.mesh.parent?.name],[0,false,'Imported grooms'])
  assert.equal(shaped(grooms,{density:50}),view)
  assert.equal(shaped(grooms,{density:75}).groom.strands,5)
})

test('rebuilt hair follows the moved skin in the same pass',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),undefined,body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',uneven())
  grooms.setSkin('s',reference)
  shaped(grooms,undefined)
  grooms.follow(lifted(.001),still,true)
  const view=shaped(grooms,{length:50})
  grooms.follow(lifted(.001),still,true)
  near(view.positions[1],view.groom.positions[1]+.001)
})

test('the brow ribbon and volume move with every transfer',t=>{
  const {reference,lifted,body}=skin(),face=new T.Group()
  const grooms=importedGrooms(new T.Group(),face,body)
  t.after(grooms.dispose)
  grooms.attach('brows','b',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  grooms.update(look,{face:true})
  const [mesh]=face.children,u=grooms.view('brows').mesh.material.uniforms
  const volume=u.extinction.value,y=fiberState(mesh).points[1]
  const tangent=mesh.geometry.attributes.fiberTangent,version=tangent.version
  const centre=mesh.geometry.boundingSphere.center.y
  grooms.follow(lifted(.001),still)
  near(fiberState(mesh).points[1],y+.001)
  assert.ok(tangent.version>version)
  near(mesh.geometry.boundingSphere.center.y,centre+.001)
  assert.notEqual(u.extinction.value,volume)
  grooms.setSkin(undefined,null)
  near(fiberState(mesh).points[1],y)
  assert.equal(u.extinction.value,volume)
})
