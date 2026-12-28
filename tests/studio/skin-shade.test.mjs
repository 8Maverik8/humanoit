// The darkening masks of the authored color in the sheet and in the shader.
// The images are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createOverrides,dropShade,overrideGLSL,shadeSlots,textureSlots} from '../../src/studio/overrides.js'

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
    // A canvas without alpha starts black and keeps none of a clear texel.
    drawImage(image,x,y,w,h){
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const at=4*(c.width*(y+j)+x+i)
        if(image.clear?.(i,j))continue
        pixels().set([...image.at(i,j),255],at)
      }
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
  normal:{at:(x,y)=>[(3*x+y)%256,(x+5*y)%256,200]},
  rough:{at:grey((x,y)=>x+2*y)},
  cavity:{at:grey((x,y)=>3*x+y+2)},
  specular:{at:grey((x,y)=>5*x+3*y)},
  color:{at:()=>[10,20,30]},
  shadeA:{at:grey((x,y)=>7*x+11*y)},
  shadeB:{at:grey((x,y)=>13*x+y+1)},
  edged:{at:grey(()=>200),clear:x=>x<4},
  large:{at:grey((x,y)=>2*x+9*y),size:64}
}
const png=id=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(id)])
const attach=ids=>Object.fromEntries(Object.entries(ids).map(([slot,id])=>[slot,{id,chart:'petite-v1'}]))
const colors={mapFaceBaseColor:'color',mapBodyBaseColor:'color'}
const full={...colors,mapFaceNormal:'normal',mapBodyNormal:'normal',mapFaceRoughness:'rough',
  mapBodyRoughness:'rough',mapFaceSpecular:'specular',mapBodySpecular:'specular'}
const shades={mapFaceShade:'shadeA',mapBodyShade:'shadeB'}

function surface(t){
  const old={document:globalThis.document,bitmap:globalThis.createImageBitmap}
  globalThis.document={createElement:canvas}
  globalThis.createImageBitmap=async blob=>{
    const image=images[new TextDecoder().decode((await blob.arrayBuffer()).slice(8))]
    return {width:image.size??size,height:image.size??size,at:image.at,clear:image.clear,close(){}}
  }
  const overrides=createOverrides()
  t.after(()=>{
    overrides.dispose()
    globalThis.document=old.document;globalThis.createImageBitmap=old.bitmap
  })
  const {uniforms}=overrides
  const loaded=[]
  return {overrides,loaded,
    restore:ids=>overrides.restore(attach(ids),async id=>{loaded.push(id);return png(id)}),
    flags:()=>uniforms.customShade.value.toArray(),
    sheet:()=>uniforms.customRelief.value?.image??null}
}
// The green of one texel of the roughness layer, the last one.
const greenAt=(depth,tile,x,y)=>(depth-1)*8*size*size+4*(2*size*y+tile*size+x)+1
function packed(sheet,tile,image){
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    assert.equal(sheet.data[greenAt(sheet.depth,tile,x,y)],image.at(x,y)[0],tile+' '+x+' '+y)
}
// Every byte but the green of the roughness layer in the given tiles.
function sameButShade(a,b,tiles){
  assert.deepEqual([a.width,a.height,a.depth],[b.width,b.height,b.depth])
  const strip=({data,depth})=>{
    const out=data.slice()
    for(const tile of tiles)for(let y=0;y<size;y++)for(let x=0;x<size;x++)out[greenAt(depth,tile,x,y)]=0
    return out
  }
  assert.deepEqual(strip(a),strip(b))
}

test('Shade slots are texture slots of their own',()=>{
  assert.deepEqual(shadeSlots,['mapFaceShade','mapBodyShade'])
  for(const slot of shadeSlots)assert.equal(textureSlots.filter(x=>x===slot).length,1)
})

test('Each mask is packed into the green of the roughness layer of its own tile',async t=>{
  const s=surface(t)
  await s.restore(full)
  const before=s.sheet()
  assert.deepEqual(s.flags(),[0,0])
  await s.restore({...full,...shades})
  assert.deepEqual(s.flags(),[1,1])
  packed(s.sheet(),0,images.shadeA);packed(s.sheet(),1,images.shadeB)
  sameButShade(s.sheet(),before,[0,1])
})

test('A mask on one tile leaves the other tile off and its bytes as they were',async t=>{
  const s=surface(t)
  await s.restore(full)
  const before=s.sheet()
  for(const [tile,slot] of shadeSlots.entries()){
    await s.restore({...full,[slot]:'shadeA'})
    assert.deepEqual(s.flags(),tile?[0,1]:[1,0])
    packed(s.sheet(),tile,images.shadeA)
    sameButShade(s.sheet(),before,[tile])
  }
})

test('Clear margins of a moved mask stay 0',async t=>{
  const s=surface(t)
  await s.restore({...full,mapFaceShade:'edged'})
  const sheet=s.sheet()
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)
    assert.equal(sheet.data[greenAt(sheet.depth,0,x,y)],x<4?0:200,x+' '+y)
})

test('A cavity map keeps its channel and its tile gets no darkening',async t=>{
  const s=surface(t)
  await s.restore({...full,mapFaceCavity:'cavity'})
  const before=s.sheet()
  await s.restore({...full,...shades,mapFaceCavity:'cavity'})
  assert.deepEqual(s.flags(),[0,1])
  packed(s.sheet(),0,images.cavity);packed(s.sheet(),1,images.shadeB)
  sameButShade(s.sheet(),before,[1])
})

test('A mask of a tile with a cavity map is not even loaded',async t=>{
  const s=surface(t)
  await s.restore({...full,...shades,mapFaceCavity:'cavity'})
  assert.ok(!s.loaded.includes('shadeA'))
  assert.ok(s.loaded.includes('shadeB'))
  // Without the cavity map it is read and packed again.
  await s.restore({...full,...shades})
  assert.deepEqual(s.flags(),[1,1])
  packed(s.sheet(),0,images.shadeA)
})

test('A replaced or removed skin color takes the mask of its own tile with it',()=>{
  for(const [tile,other] of [['Face','Body'],['Body','Face']]){
    const attachments=attach({...full,...shades})
    dropShade(attachments,'map'+tile+'BaseColor')
    assert.equal(attachments['map'+tile+'Shade'],undefined)
    assert.ok(attachments['map'+other+'Shade'])
    assert.ok(attachments['map'+tile+'BaseColor'])
  }
  const attachments=attach({...full,...shades})
  for(const slot of ['mapFaceNormal','mapBodyRoughness',null])dropShade(attachments,slot)
  assert.deepEqual(attachments,attach({...full,...shades}))
})

// The shipped texture panel on stand-ins for the interface and the storage: its
// buttons keep their callbacks, a picked file and a saved asset are made up.
async function texturePanelModule(){
  const stubs={
    './texture-panel.css':'',
    './material-panel.js':'export const materialNav=()=>null,materialPanel=()=>null',
    './storage.js':'export const saveAsset=async(bytes,name)=>({id:"saved",name})',
    './ui.js':`const node=(children=[])=>({children,append(...more){this.children.push(...more)}})
      export const div=(_,...children)=>node(children),span=div,section=(ctx,title,rows)=>node(rows)
      export const button=(label,click)=>({label,click}),tool=(icon,label,click)=>({label,click})
      export const attr=(target,values)=>Object.assign(target,values)
      export const info=()=>node(),toggle=info,component=info
      export const readFile=async()=>globalThis.pickedFile`
  }
  const hooks=registerHooks({resolve(specifier,context,next){
    if(context.parentURL?.endsWith('texture-panel.js?change')&&Object.hasOwn(stubs,specifier))
      return {url:'data:text/javascript,'+encodeURIComponent(stubs[specifier]),shortCircuit:true}
    return next(specifier,context)
  }})
  try{return await import('../../src/app/texture-panel.js?change')}
  finally{hooks.deregister()}
}
const nodes=node=>node?[node,...(node.children??[]).flatMap(nodes)]:[]

test('Replacing and removing a base color in the panel drops its mask',async t=>{
  surface(t)
  const {texturePanel}=await texturePanelModule()
  globalThis.pickedFile={name:'new.png',arrayBuffer:async()=>png('color').buffer}
  t.after(()=>delete globalThis.pickedFile)
  const press=async label=>{
    let replaced
    const ctx={s:{attachments:attach({...full,...shades}),look:{textureOverrides:true}},
      body:{},runtime:{root:{nativeOnly:true}},
      snapshot:()=>structuredClone(ctx.s),replace:async state=>{replaced=state},
      task:(_,run)=>run(),notify(){}}
    const found=nodes(texturePanel(ctx)).find(node=>(node['aria-label']??node.label)===label)
    assert.ok(found,label)
    await found.click()
    return replaced.attachments
  }
  for(const [tile,other] of [['Face','Body'],['Body','Face']]){
    for(const action of ['Choose ','Remove ']){
      const attachments=await press(action+tile.toLowerCase()+' base color')
      assert.equal(attachments['map'+tile+'BaseColor']?.id,action==='Choose '?'saved':undefined,action+tile)
      assert.equal(attachments['map'+tile+'Shade'],undefined,action+tile)
      assert.ok(attachments['map'+other+'Shade'],action+tile)
    }
    // Another map of the tile keeps the mask.
    assert.ok((await press('Remove '+tile.toLowerCase()+' roughness'))['map'+tile+'Shade'])
  }
})

test('Without a roughness layer the masks are ignored and no layer is added',async t=>{
  const s=surface(t)
  const ids={...colors,mapFaceNormal:'normal'}
  await s.restore(ids)
  const before=s.sheet()
  assert.equal(before.depth,1)
  await s.restore({...ids,...shades})
  assert.deepEqual(s.flags(),[0,0])
  assert.equal(s.sheet().depth,1)
  assert.deepEqual(s.sheet().data,before.data)
  await s.restore({...colors,...shades})
  assert.equal(s.sheet(),null)
  assert.deepEqual(s.flags(),[0,0])
})

test('Masks alone enable nothing',async t=>{
  const s=surface(t)
  await s.restore(shades)
  s.overrides.update({shade:'studio',textureOverrides:true})
  assert.equal(s.overrides.enabled,false)
  assert.equal(s.sheet(),null)
  assert.deepEqual(s.flags(),[0,0])
})

test('A larger mask does not resize the sheet',async t=>{
  const s=surface(t)
  await s.restore({...full,mapFaceShade:'large'})
  assert.deepEqual([s.sheet().width,s.sheet().height],[2*size,size])
  packed(s.sheet(),0,images.large)
})

test('Replacing and removing a mask rebuilds the sheet, dispose clears the flags',async t=>{
  const s=surface(t)
  await s.restore(full)
  const plain=s.sheet().data.slice()
  await s.restore({...full,...shades})
  const first=s.overrides.uniforms.customRelief.value
  await s.restore({...full,...shades,mapFaceShade:'shadeB'})
  assert.notEqual(s.overrides.uniforms.customRelief.value,first)
  packed(s.sheet(),0,images.shadeB)
  await s.restore(full)
  assert.deepEqual(s.flags(),[0,0])
  assert.deepEqual(s.sheet().data,plain)
  await s.restore({...full,...shades})
  // The strength of the maps is already in the flags of the color.
  s.overrides.update({shade:'studio',textureOverrides:true,mapFaceStrength:0,mapBodyStrength:50})
  assert.deepEqual(s.flags(),[1,1])
  s.overrides.dispose()
  assert.deepEqual(s.flags(),[0,0])
})

test('The shader darkens the authored color only, after the layer is read',()=>{
  const at=text=>{
    const i=overrideGLSL.indexOf(text)
    assert.ok(i>=0,text)
    assert.equal(overrideGLSL.indexOf(text,i+1),-1,text+' once')
    return i
  }
  const color=at('color=mix(color,authored,flags.x)')
  const strength=at('float shade=flags.x*mix(customShade.x,customShade.y,body);')
  const read=at('if(flags.z+flags.w+amount+c.specular.y+shade>0.)')
  const channels=at('vec4 channels=texture(customRelief,')
  const darken=at('if(shade>0.)color-=authored*channels.g*shade;')
  assert.ok(color<strength&&strength<read&&read<channels&&channels<darken)
  // The masks ride in the sheet: no sampler of their own.
  const own=overrideGLSL.slice(0,overrideGLSL.indexOf('struct CustomChannels'))
  assert.deepEqual(own.match(/sampler\w+ \w+/g),['sampler2D customAlbedo','sampler2DArray customRelief'])
})

// Runs the shipped GLSL, so it needs a local Chrome.
test('Without a flag no pixel changes, with one the authored color darkens',{skip:!process.env.SKIN_BROWSER},async t=>{
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const applyMaps=overrideGLSL.slice(overrideGLSL.indexOf('CustomChannels applyMaps'),
    overrideGLSL.indexOf('// A custom map holds'))
  const got=await page.evaluate(body=>{
    const target=document.createElement('canvas')
    target.width=target.height=1
    const gl=target.getContext('webgl2')
    const program=gl.createProgram()
    for(const [type,text] of [[gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      precision highp sampler2DArray;
      #define texture2D texture
      uniform sampler2D customAlbedo;
      uniform sampler2DArray customRelief;
      uniform vec2 vTileUV,customAO,customSpecular,customShade;
      uniform float customMaskIndex,customGreen,customFaceDetail;
      uniform vec4 customFace,customBody;
      struct CustomChannels{vec4 bodySlope;float normalAmount;float detailOver;vec3 ts;float clothNormal;
        vec3 clothDirection;vec2 specular;};
      out vec4 result;
      ${body}
      void main(){
        vec3 color=vec3(.4);float roughness=.5,cavity=1.,ao=1.;
        applyMaps(color,roughness,cavity,ao);
        result=vec4(color.r,cavity,0.,1.);
      }`]]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,text);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const at=name=>gl.getUniformLocation(program,name),pixel=new Uint8Array(4)
    for(const [unit,type] of [[0,gl.TEXTURE_2D],[1,gl.TEXTURE_2D_ARRAY]]){
      gl.activeTexture(gl.TEXTURE0+unit)
      gl.bindTexture(type,gl.createTexture())
      gl.texParameteri(type,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      gl.texParameteri(type,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([204,204,204,255]))
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([128,51,255,255]))
    gl.uniform1i(at('customAlbedo'),0);gl.uniform1i(at('customRelief'),1)
    gl.uniform2f(at('vTileUV'),.25,.5)
    return [[1,0],[1,1],[.5,1],[0,1]].map(([strength,shade])=>{
      gl.uniform4f(at('customFace'),strength,0,0,0)
      gl.uniform2f(at('customShade'),shade,0)
      gl.drawArrays(gl.POINTS,0,1)
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      return [pixel[0]/255,pixel[1]/255]
    })
  },applyMaps)
  // Authored .8 and a darkening of .2 over a color of .4.
  for(const [i,want] of [.8,.64,.52,.4].entries()){
    assert.ok(Math.abs(got[i][0]-want)<.005,i+' '+got[i][0])
    assert.equal(got[i][1],1)
  }
})
