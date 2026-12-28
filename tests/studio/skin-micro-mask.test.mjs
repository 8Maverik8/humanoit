import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createOverrides,microMaskGLSL,microMaskSlots,microSlots,overrideGLSL,textureSlots} from '../../src/studio/overrides.js'
import {fabricGLSL} from '../../src/studio/fabric.js'
import {authoredMicroGLSL} from '../../src/skin/micro.js'

const size=32
// Flat or per-pixel RGB images and a canvas that keeps their bytes.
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
      const rgb=[1,3,5].map(i=>parseInt(context.fillStyle.slice(i,i+2),16))
      for(let i=0;i<pixels().length;i+=4)pixels().set([...rgb,255],i)
    },
    drawImage(image,x,y,w,h){
      for(let j=0;j<h;j++)for(let i=0;i<w;i++)
        pixels().set([...image.at(i,j),255],4*(c.width*(y+j)+x+i))
    },
    getImageData(x,y,w,h){
      const out=new Uint8ClampedArray(4*w*h)
      for(let j=0;j<h;j++)out.set(pixels().subarray(4*(c.width*(y+j)+x),4*(c.width*(y+j)+x+w)),4*w*j)
      return {data:out}
    },
    putImageData({data},x,y){
      const w=c.width/2
      for(let j=0;j<data.length/4/w;j++)pixels().set(data.subarray(4*w*j,4*w*(j+1)),4*(c.width*(y+j)+x))
    }
  }
  c.getContext=()=>context
  return c
}
const grey=f=>(x,y)=>{const v=f(x,y)%256;return [v,v,v]}
const images={
  normal:(x,y)=>[(3*x+y)%256,(x+5*y)%256,200],
  rough:grey((x,y)=>x+2*y),
  specular:grey((x,y)=>5*x+3*y),
  color:()=>[10,20,30],
  maskA:grey((x,y)=>7*x+11*y),
  maskB:grey((x,y)=>13*x+y+1),
  large:{at:grey((x,y)=>2*x+9*y),size:64}
}
const png=id=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(id)])
const attach=ids=>Object.fromEntries(Object.entries(ids).map(([slot,id])=>[slot,{id,chart:'petite-v1'}]))
const normals={mapFaceNormal:'normal',mapBodyNormal:'normal'}
const surfaceMaps={mapFaceRoughness:'rough',mapFaceSpecular:'specular',mapBodySpecular:'specular'}
const full={...normals,...surfaceMaps}
const masks={mapFaceMicroMask:'maskA',mapBodyMicroMask:'maskB'}

function surface(t){
  const old={document:globalThis.document,bitmap:globalThis.createImageBitmap}
  globalThis.document={createElement:canvas}
  globalThis.createImageBitmap=async blob=>{
    const image=images[new TextDecoder().decode((await blob.arrayBuffer()).slice(8))]
    return {width:image.size??size,height:image.size??size,at:image.at??image,close(){}}
  }
  const overrides=createOverrides(),reads=[]
  t.after(()=>{
    overrides.dispose()
    globalThis.document=old.document;globalThis.createImageBitmap=old.bitmap
  })
  const {uniforms}=overrides
  return {overrides,reads,
    restore:ids=>overrides.restore(attach(ids),async id=>{reads.push(id);return png(id)}),
    flags:()=>uniforms.customMicroMask.value.toArray(),
    sheet:()=>uniforms.customRelief.value?.image??null}
}
const alphaAt=(layer,tile,x,y)=>layer*8*size*size+4*(2*size*y+tile*size+x)+3
// Alpha of one tile of layer 0 against an image.
function packed(sheet,tile,image){
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    assert.equal(sheet.data[alphaAt(0,tile,x,y)],image(x,y)[0],tile+' '+x+' '+y)
}
// Every byte but the alpha of layer 0.
function sameButMask(a,b){
  assert.deepEqual([a.width,a.height,a.depth],[b.width,b.height,b.depth])
  const strip=({data})=>data.map((v,i)=>i<8*size*size&&i%4===3?0:v)
  assert.deepEqual(strip(a),strip(b))
}

test('Mask slots are texture slots of their own',()=>{
  assert.deepEqual(microMaskSlots,['mapFaceMicroMask','mapBodyMicroMask'])
  for(const slot of microMaskSlots)assert.equal(textureSlots.filter(x=>x===slot).length,1)
  assert.deepEqual(microSlots,['mapMicroNormal','mapMicroCavity'])
})

test('Without masks the sheet holds the maps and an opaque normal layer',async t=>{
  const s=surface(t)
  await s.restore(full)
  const {width,height,depth,data}=s.sheet()
  assert.deepEqual([width,height,depth,s.flags()],[2*size,size,2,[0,0]])
  const expected=new Uint8Array(data.length)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)for(let tile=0;tile<2;tile++){
    const i=4*(2*size*y+tile*size+x)
    expected.set([...images.normal(x,y),255],i)
    // Roughness sits on the face only; specular is in the alpha of both.
    expected.set([tile?128:images.rough(x,y)[0],255,255,images.specular(x,y)[0]],8*size*size+i)
  }
  assert.deepEqual(data,expected)
})

test('Each mask is packed into the normal alpha of its own tile',async t=>{
  const s=surface(t)
  await s.restore(full)
  const before=s.sheet()
  await s.restore({...full,...masks})
  assert.deepEqual(s.flags(),[1,1])
  packed(s.sheet(),0,images.maskA);packed(s.sheet(),1,images.maskB)
  sameButMask(s.sheet(),before)
})

test('A mask on one tile leaves the other tile off',async t=>{
  const s=surface(t)
  for(const [tile,slot] of microMaskSlots.entries()){
    await s.restore({...full,[slot]:'maskA'})
    assert.deepEqual(s.flags(),tile?[0,1]:[1,0])
    packed(s.sheet(),tile,images.maskA)
  }
})

test('Without a normal layer the masks are ignored and Specular stays',async t=>{
  const s=surface(t)
  await s.restore(surfaceMaps)
  const before=s.sheet()
  assert.equal(before.depth,1)
  await s.restore({...surfaceMaps,...masks})
  assert.deepEqual(s.flags(),[0,0])
  assert.equal(s.sheet().depth,1)
  assert.deepEqual(s.sheet().data,before.data)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    assert.equal(s.sheet().data[alphaAt(0,0,x,y)],images.specular(x,y)[0])
})

test('A normal on one tile carries the mask of the other',async t=>{
  const s=surface(t)
  await s.restore({mapFaceNormal:'normal',mapBodyMicroMask:'maskB'})
  assert.deepEqual(s.flags(),[0,1])
  assert.equal(s.sheet().depth,1)
  packed(s.sheet(),1,images.maskB)
  assert.deepEqual(s.overrides.uniforms.customBody.value.toArray(),[0,0,0,0])
})

test('Masks alone enable nothing',async t=>{
  const s=surface(t)
  await s.restore(masks)
  s.overrides.update({shade:'studio',textureOverrides:true})
  assert.equal(s.overrides.enabled,false)
  assert.equal(s.sheet(),null)
  assert.equal(s.overrides.uniforms.customAlbedo.value,null)
  assert.deepEqual(s.flags(),[0,0])
})

test('A larger mask does not resize the sheet',async t=>{
  const s=surface(t)
  await s.restore({...full,mapFaceMicroMask:'large'})
  assert.deepEqual([s.sheet().width,s.sheet().height],[2*size,size])
  packed(s.sheet(),0,images.large.at)
})

test('Replacing and removing a mask rebuilds the sheet, a failed read keeps it',async t=>{
  const s=surface(t)
  await s.restore({...full,...masks})
  const first=s.overrides.uniforms.customRelief.value
  s.reads.length=0
  await s.restore({...full,...masks})
  assert.deepEqual(s.reads,[])
  assert.equal(s.overrides.uniforms.customRelief.value,first)
  await s.restore({...full,...masks,mapFaceMicroMask:'maskB'})
  const replaced=s.overrides.uniforms.customRelief.value
  assert.notEqual(replaced,first)
  packed(s.sheet(),0,images.maskB)
  await assert.rejects(s.overrides.restore(attach({...full,mapFaceMicroMask:'maskA'}),async id=>{
    if(id==='maskA')throw Error('Missing asset')
    return png(id)
  }),/Missing asset/)
  assert.equal(s.overrides.uniforms.customRelief.value,replaced)
  assert.deepEqual(s.flags(),[1,1])
  await s.restore(full)
  assert.deepEqual(s.flags(),[0,0])
  assert.equal(s.sheet().data[alphaAt(0,0,3,4)],255)
  await s.restore({...full,...masks})
  s.overrides.dispose()
  assert.deepEqual(s.flags(),[0,0])
})

test('Map strength and the texture switch leave the mask flags alone',async t=>{
  const s=surface(t)
  await s.restore({...full,...masks})
  for(const look of [{textureOverrides:true,mapFaceStrength:0,mapBodyStrength:0},{textureOverrides:false},
    {textureOverrides:true}]){
    s.overrides.update({shade:'studio',...look})
    assert.deepEqual(s.flags(),[1,1])
  }
})

const source=file=>readFileSync(new URL('../../src/studio/'+file,import.meta.url),'utf8')

test('The mask scales the authored strength in the viewport only',()=>{
  const fabric=source('fabric.js')
  const at=text=>{
    const i=fabric.indexOf(text)
    assert.ok(i>=0,text)
    assert.equal(fabric.indexOf(text,i+1),-1,text+' once')
    return i
  }
  const strength=at('float strength=skinExposure*'),keep=at('strength*=microKeep(onBody);')
  assert.ok(strength<keep&&keep<at('vec2 rise=strength*'))
  at('+fabricGLSL+microMaskGLSL+authoredMicroGLSL+')
  for(const text of [fabricGLSL,overrideGLSL,authoredMicroGLSL,source('bake.js')])
    assert.doesNotMatch(text,/microKeep|customMicroMask|microMaskGLSL/)
  assert.doesNotMatch(microMaskGLSL,/uniform\s+\w*\s*sampler/)
})

// Runs the shipped GLSL, so it needs a local Chrome.
test('The kept share is one minus the mask, and one without a flag',{skip:!process.env.SKIN_BROWSER},async t=>{
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const got=await page.evaluate(glsl=>{
    const target=document.createElement('canvas')
    target.width=target.height=1
    const gl=target.getContext('webgl2')
    const program=gl.createProgram()
    for(const [type,text] of [[gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      precision highp sampler2DArray;
      uniform sampler2DArray customRelief;
      uniform vec2 vTileUV;
      uniform bool body;
      out vec4 color;
      ${glsl}
      void main(){color=vec4(vec3(microKeep(body)),1.);}`]]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,text);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const at=name=>gl.getUniformLocation(program,name),pixel=new Uint8Array(4)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
    gl.uniform2f(at('vTileUV'),.5,.5)
    const run=(alpha,flags,body)=>{
      gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([128,128,255,alpha]))
      gl.uniform2f(at('customMicroMask'),...flags)
      gl.uniform1i(at('body'),body)
      gl.drawArrays(gl.POINTS,0,1)
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      return pixel[0]/255
    }
    return {masked:[0,128,255].map(a=>[run(a,[1,1],false),run(a,[1,1],true)]),
      off:[run(255,[0,0],false),run(255,[0,0],true),run(255,[0,1],false),run(255,[1,0],true)],
      on:[run(255,[1,0],false),run(255,[0,1],true)]}
  },microMaskGLSL)
  for(const [i,want] of [1,.5,0].entries())
    for(const value of got.masked[i])assert.ok(Math.abs(value-want)<.004,i+' '+value)
  assert.deepEqual(got.off,[1,1,1,1])
  assert.deepEqual(got.on,[0,0])
})
