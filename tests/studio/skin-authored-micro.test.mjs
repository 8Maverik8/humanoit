import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DataTexture} from 'three'
import {createOverrides,channels,microSlots,textureSlots} from '../../src/studio/overrides.js'
import {slotSurface,slotSurfaceGLSL} from '../../src/studio/slot-surface.js'
import {checkedInstance,checkedMaterialSet,microFields,newSlotSet} from '../../src/studio/material-slots.js'
import {fabricGLSL} from '../../src/studio/fabric.js'
import {microGLSL,authoredMicroGLSL} from '../../src/skin/micro.js'

const size=32
// Flat or per-pixel RGB images and a canvas that reads them back opaque.
function canvas(){
  const c={width:0,height:0}
  let data
  const pixels=()=>{
    if(data?.length!==4*c.width*c.height)data=new Uint8ClampedArray(4*c.width*c.height)
    return data
  }
  c.getContext=()=>({
    fillRect(){pixels().fill(255)},
    drawImage(image,x,y,w,h){
      for(let j=0;j<h;j++)for(let i=0;i<w;i++)
        pixels().set([...image.at(i,j),255],4*(c.width*(y+j)+x+i))
    },
    getImageData(x,y,w,h){
      const out=new Uint8ClampedArray(4*w*h)
      for(let j=0;j<h;j++)out.set(pixels().subarray(4*(c.width*(y+j)+x),4*(c.width*(y+j)+x+w)),4*w*j)
      return {data:out}
    },
    putImageData(){}
  })
  return c
}
const normalImage=(x,y)=>[(3*x+y)%256,(x+5*y)%256,200]
const cavityImage=(x,y)=>{const v=(7*x+11*y)%256;return [v,v,v]}
const images={mapMicroNormal:normalImage,mapMicroCavity:cavityImage,mapFaceRoughness:()=>[40,40,40],
  other:()=>[9,9,9],small:{at:cavityImage,size:64}}
const png=id=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(id)])
const attach=ids=>Object.fromEntries(Object.entries(ids).map(([slot,id])=>[slot,{id,chart:'petite-v1'}]))
const both={mapMicroNormal:'mapMicroNormal',mapMicroCavity:'mapMicroCavity'}

function surface(t,release){
  const old={document:globalThis.document,bitmap:globalThis.createImageBitmap}
  globalThis.document={createElement:canvas}
  globalThis.createImageBitmap=async blob=>{
    const image=images[new TextDecoder().decode((await blob.arrayBuffer()).slice(8))]
    return {width:image.size??size,height:image.size??size,at:image.at??image,close(){}}
  }
  const overrides=createOverrides(release)
  t.after(()=>{
    overrides.dispose()
    globalThis.document=old.document;globalThis.createImageBitmap=old.bitmap
  })
  const restore=ids=>overrides.restore(attach(ids),async id=>png(id))
  return {overrides,restore}
}
// Counts disposals of one texture.
function watch(texture){
  const count={n:0}
  texture.addEventListener('dispose',()=>count.n++)
  return count
}

test('The micro texture keeps the authored bytes in red, green and blue',async t=>{
  const {overrides,restore}=surface(t)
  for(const slot of microSlots){
    await restore({[slot]:slot})
    assert.equal(overrides.micro,null,'one map of the two is not a micro texture')
  }
  await restore(both)
  const map=overrides.micro
  assert.ok(map instanceof DataTexture)
  assert.equal(map.colorSpace,'')
  assert.equal(map.generateMipmaps,true)
  const {width,height,data}=map.image
  assert.deepEqual([width,height],[size,size])
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    assert.deepEqual([...data.subarray(4*(size*y+x),4*(size*y+x)+4)],
      [...normalImage(x,y).slice(0,2),cavityImage(x,y)[0],255])
  await assert.rejects(restore({mapMicroNormal:'mapMicroNormal',mapMicroCavity:'small'}),/differ in size/)
  assert.equal(overrides.micro,map,'a rejected pair keeps the current texture')
})

test('Micro maps are their own slots and do not switch the overrides on',async t=>{
  assert.deepEqual(microSlots,['mapMicroNormal','mapMicroCavity'])
  for(const slot of microSlots)assert.ok(textureSlots.includes(slot))
  assert.deepEqual(channels,['BaseColor','Normal','Roughness','Cavity','Occlusion','Specular'])
  const {overrides,restore}=surface(t)
  const attachments=attach(both),kept=structuredClone(attachments)
  await overrides.restore(attachments,async id=>png(id))
  assert.deepEqual(attachments,kept,'the chart stays on the attachment')
  overrides.update({shade:'studio',textureOverrides:true})
  assert.equal(overrides.enabled,false)
  assert.equal(overrides.uniforms.customRelief.value,null)
  assert.equal(overrides.uniforms.customAlbedo.value,null)
  await restore({...both,mapFaceRoughness:'mapFaceRoughness'})
  const relief=overrides.uniforms.customRelief.value,micro=overrides.micro
  assert.equal(relief.name,'Custom tangent and surface detail')
  // Changing only the micro maps leaves the atlas, and the reverse.
  await restore({mapMicroNormal:'mapMicroNormal',mapMicroCavity:'other',mapFaceRoughness:'mapFaceRoughness'})
  assert.equal(overrides.uniforms.customRelief.value,relief)
  assert.notEqual(overrides.micro,micro)
  const replaced=overrides.micro
  await restore({mapMicroNormal:'mapMicroNormal',mapMicroCavity:'other'})
  assert.equal(overrides.micro,replaced)
  assert.equal(overrides.uniforms.customRelief.value,null)
})

test('Each surface releases its own micro texture once',async t=>{
  const released=[]
  const a=surface(t,texture=>released.push(texture)),b=surface(t)
  await a.restore(both);await b.restore(both)
  const first=a.overrides.micro,other=b.overrides.micro
  assert.notEqual(first,other)
  const firstCount=watch(first),otherCount=watch(other)
  await a.restore(both)
  assert.equal(a.overrides.micro,first)
  await a.restore({})
  assert.equal(a.overrides.micro,null)
  assert.deepEqual([firstCount.n,released.length,released[0]===first],[1,1,true])
  await a.restore(both)
  const second=a.overrides.micro,secondCount=watch(second)
  a.overrides.dispose();a.overrides.dispose()
  assert.deepEqual([firstCount.n,secondCount.n,otherCount.n,released.length],[1,1,0,2])
  assert.equal(b.overrides.micro,other)
})

const fields={microTile:.0091,microNormal:.7,microCavitySpecular:.6,microRoughness:1.05,microRulerMin:-.05,microRulerMax:.5}
test('Micro fields are checked together',()=>{
  assert.deepEqual(Object.keys(microFields),Object.keys(fields))
  const item=checkedInstance({name:'skin',...fields})
  for(const [k,v] of Object.entries(fields))assert.equal(item[k],v)
  assert.equal('microTile' in checkedInstance({name:'skin'}),false)
  for(const [key,[min,max]] of Object.entries(microFields)){
    for(const bad of [min-1e-3,max+1e-3,NaN,Infinity,String(fields[key]),undefined])
      assert.throws(()=>checkedInstance({name:'skin',...fields,[key]:bad}),/range/,key+' '+bad)
  }
  for(const microRulerMax of [fields.microRulerMin,fields.microRulerMin-.1])
    assert.throws(()=>checkedInstance({name:'skin',...fields,microRulerMax}),/range/)
  const set=newSlotSet()
  set.items.Body={name:'b',...fields}
  assert.equal(checkedMaterialSet(set).items.Body.microTile,.0091)
})

test('Face and body switch on together, or not at all',()=>{
  const slots=slotSurface(),m=newSlotSet()
  const {microFace,microBody,microRulerFace,microRulerBody}=slots.uniforms
  const read=()=>[microFace,microBody,microRulerFace,microRulerBody].map(u=>u.value.toArray())
  const off=[[0,0,0,0],[0,0,0,0],[0,0,0],[0,0,0]]
  const face={name:'f',strength:1,...fields},body={name:'b',strength:.5,...fields,microTile:.022}
  const look={shade:'studio',creatorMaterials:m}
  const check=(items,extra={})=>{
    m.enabled=true;m.items=items
    slots.update({...look,...extra})
    return slots.micro
  }
  assert.equal(check({LOD0:face,Body:body}),true)
  assert.deepEqual(read(),[[.0091,.7,.6,1.05],[.022,.7,.6,1.05],[-.05,.5,1],[-.05,.5,.5]])
  for(const items of [{LOD0:face},{Body:body},{LOD0:face,Body:{name:'b',strength:1}},
    {LOD0:{...face,strength:0},Body:body},{LOD0:face,Body:{...body,strength:0}}]){
    assert.equal(check(items),false)
    assert.deepEqual(read(),off)
  }
  assert.equal(check({LOD0:face,Body:body},{shade:'clay'}),false)
  m.enabled=false;slots.update(look)
  assert.equal(slots.micro,false)
  check({LOD0:face,Body:body})
  slots.microOff()
  assert.equal(slots.micro,false)
  assert.deepEqual(read(),off)
})

const source=file=>readFileSync(new URL('../../src/studio/'+file,import.meta.url),'utf8')
const fabric=source('fabric.js')
const at=text=>{
  const i=fabric.indexOf(text)
  assert.ok(i>=0,text)
  assert.equal(fabric.indexOf(text,i+1),-1,text+' once')
  return i
}

test('The procedural pores vanish only while authored maps are on',()=>{
  const body=microGLSL.slice(microGLSL.indexOf('MicroSample skinNormals'))
  const off=body.indexOf('if(microFace.x>0.)amount=0.;')
  assert.ok(off>0&&off<body.indexOf('m.variance=.00865*amount*amount;'))
  assert.equal(microGLSL.match(/amount=0\./g).length,1)
})

test('The viewport material applies the maps between the dorsal block and the seal clamp',()=>{
  const dorsal=at('skinMacroNormal=normalize(mix(skinMacroNormal,normal,response*dorsal));')
  const block=at('if(microFace.x>0.){')
  const seal=at('if(atSeal && dot(normal,facet)<.12)')
  assert.ok(dorsal<block&&block<seal)
  const rough=at('roughnessFactor*=mix(1.,numbers.w,strength);')
  assert.ok(at('roughnessFactor=mix(roughnessFactor,studioClayRoughness,clayMode);')<rough)
  assert.ok(rough<at(".replace('#include <lights_physical_fragment>'"))
  at('skinCavitySpecular=mix(1.,mix(1.,numbers.z,detail.w),strength);')
  // The nail factor of skinMask() is part of the strength.
  const nail='(1.-smoothstep(.09,.8,vFeatures.w))'
  at('float strength=skinExposure*'+nail+'*microStrength(')
  assert.ok(readFileSync(new URL('../../src/skin/material.js',import.meta.url),'utf8').includes(nail+';'))
  assert.ok(at('vec3(skinLight.w*surface.paint.specular*2.*skinCavitySpecular)')>at(".replace('#include <lights_physical_fragment>'"))
  assert.match(slotSurfaceGLSL,/float skinCavitySpecular=1\.;/)
  // Not in the strings that the UV baker compiles.
  for(const text of [fabricGLSL,source('bake.js')])
    assert.doesNotMatch(text,/authoredMicro|microStrength|microRuler|numbers\.w/)
  assert.deepEqual(authoredMicroGLSL.match(/uniform sampler\w+/g),null)
  assert.deepEqual(microGLSL.match(/uniform sampler\w+ \w+/g),['uniform sampler2D skinMicro'])
  for(const part of ['#include','void main()'])assert.ok(!authoredMicroGLSL.includes(part),part)
})

// Runs the shipped GLSL, so it needs a local Chrome.
test('Strength follows the size on screen in both cameras',{skip:!process.env.SKIN_BROWSER},async t=>{
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const fn=authoredMicroGLSL.match(/float microStrength\([^]*?\n\}/)[0]
  const rulers=[.064,.163,.285]
  const got=await page.evaluate(({fn,rulers})=>{
    // One pixel, so the point covers the pixel that is read.
    const target=document.createElement('canvas')
    target.width=target.height=1
    const gl=target.getContext('webgl2')
    const program=gl.createProgram()
    for(const [type,text] of [[gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      uniform mat4 projectionMatrix;
      uniform bool isOrthographic;
      uniform float depth;
      uniform vec3 ruler;
      out vec4 color;
      ${fn}
      void main(){color=vec4(vec3(microStrength(ruler,depth)),1.);}`]]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,text);gl.compileShader(shader)
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const at=name=>gl.getUniformLocation(program,name),pixel=new Uint8Array(4)
    const run=(ortho,scale,depth,strength=1)=>{
      gl.uniformMatrix4fv(at('projectionMatrix'),false,[scale,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1])
      gl.uniform1i(at('isOrthographic'),ortho)
      gl.uniform1f(at('depth'),depth)
      gl.uniform3f(at('ruler'),-.05,.5,strength)
      gl.drawArrays(gl.POINTS,0,1)
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      return pixel[0]/255
    }
    return rulers.map(r=>[
      // Perspective: scale over the depth in centimetres.
      run(false,r*300,3),
      // Orthographic: the depth has no part.
      run(true,r*100,3),run(true,r*100,30),
      run(false,r*300,3,.5),
      // Closer than a centimetre counts as one.
      run(false,r,.001)
    ])
  },{fn,rulers})
  for(const [i,want] of [.207,.387,.609].entries()){
    for(const value of [got[i][0],got[i][1],got[i][2],got[i][4]])assert.ok(Math.abs(value-want)<.004,rulers[i]+' '+value)
    assert.ok(Math.abs(got[i][3]-want/2)<.004)
  }
})

test('The maps slope three planes of the rest shape and replace the pores',{skip:!process.env.SKIN_BROWSER},async t=>{
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  // Red, green, blue and alpha of a flat map: one tilted, one neutral.
  const tilted=[180,100,200,150],neutral=[128,128,77,150],blend=.7
  const got=await page.evaluate(({glsl,tilted,neutral,blend})=>{
    const target=document.createElement('canvas')
    target.width=target.height=2
    const gl=target.getContext('webgl2')
    if(!gl.getExtension('EXT_color_buffer_float'))throw Error('No float target')
    const program=gl.createProgram()
    for(const [type,text] of [[gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      uniform bool isOrthographic;
      uniform int mode;
      uniform vec3 alongX,alongY;
      uniform float blend;
      out vec4 color;
      ${glsl}
      void main(){
        if(mode==0)color=authoredMicro(vec3(.3,.2,.1),alongX,alongY,.0091,blend);
        else{
          // A footprint small enough that the pores are not faded out.
          MicroSample m=skinNormals(vec3(gl_FragCoord.xy*1.e-4,0.),1.,1.);
          color=mode==1?vec4(m.slope,m.cavity):vec4(m.variance);
        }
      }`]]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,text);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const at=name=>gl.getUniformLocation(program,name)
    const texture=(unit,format,type,data)=>{
      gl.activeTexture(gl.TEXTURE0+unit)
      const tex=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,tex)
      gl.texImage2D(gl.TEXTURE_2D,0,format,1,1,0,gl.RGBA,type,data)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
      return tex
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer())
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture(1,gl.RGBA32F,gl.FLOAT,null),0)
    const map=data=>texture(0,gl.RGBA8,gl.UNSIGNED_BYTE,new Uint8Array(data))
    gl.uniform1i(at('skinMicro'),0)
    gl.uniform1f(at('blend'),blend)
    const read=mode=>{
      gl.uniform1i(at('mode'),mode)
      gl.drawArrays(gl.TRIANGLES,0,3)
      const pixel=new Float32Array(4)
      gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,pixel)
      return [...pixel]
    }
    const planes=[[[0,1,0],[0,0,1]],[[1,0,0],[0,0,1]],[[1,0,0],[0,1,0]]]
    const gradients=data=>{
      map(data)
      return planes.map(([x,y])=>{
        gl.uniform3f(at('alongX'),...x.map(v=>v*1e-3))
        gl.uniform3f(at('alongY'),...y.map(v=>v*1e-3))
        return read(0)
      })
    }
    const out={tilted:gradients(tilted),neutral:gradients(neutral)}
    map(tilted)
    for(const [name,tile] of [['pores',0],['authored',.0091]]){
      gl.uniform4f(at('microFace'),tile,.7,.6,1.05)
      out[name]=[...read(1),read(2)[0]]
    }
    return out
  },{glsl:microGLSL+authoredMicroGLSL,tilted,neutral,blend})

  // Height gradient along the texture axes, worked out here from the bytes.
  const x=tilted[0]/255*2-1,y=tilted[1]/255*2-1
  const n=[blend*x,blend*y,1-blend+blend*Math.sqrt(1-x*x-y*y)]
  const u=-n[0]/n[2],v=-n[1]/n[2],cavity=tilted[2]/255
  assert.ok(u<-.1&&v>.1)
  // Texture axes of the planes across x, y and z of the rest shape.
  const want=[[0,v,u],[u,0,v],[u,v,0]]
  for(const [plane,gradient] of want.entries()){
    for(const [i,value] of [...gradient,cavity].entries())
      assert.ok(Math.abs(got.tilted[plane][i]-value)<1e-4,plane+' '+i+' '+got.tilted[plane][i]+' '+value)
    for(let i=0;i<3;i++)assert.ok(Math.abs(got.neutral[plane][i])<.004,plane+' '+got.neutral[plane][i])
    assert.ok(Math.abs(got.neutral[plane][3]-neutral[2]/255)<1e-4)
  }
  // Slope xyz, cavity and variance. The pores slope x and y of this plane
  // across z; with authored maps on, nothing of them is left.
  for(const i of [0,1,3,4])assert.ok(Math.abs(got.pores[i])>.01,String(got.pores))
  assert.deepEqual(got.authored,[0,0,0,0,0])
})
