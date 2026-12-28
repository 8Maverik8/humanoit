import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import * as T from 'three'
import {bakeEye,eyeBakeSize,eyeMapNames,holdEyeMaps,lookEyeLayout,lookEyeMaps,prepareEyeMaps} from '../../src/portrait/eye-atlas.js'
import {globeUV,irisEditor} from '../../src/portrait/iris.js'
import {defaultEyes,editedPair,materialConstants as mc} from '../../src/portrait/creator-eyes.js'
import {eyeKeys} from '../../src/portrait/eye-settings.js'
import {cornea,lids,portableEye,projectEyeMargins} from '../../src/portrait/cornea.js'
import {channels,createOverrides,eyeSlots,textureSlots} from '../../src/studio/overrides.js'

// A WebGL 2 stand-in that records textures, uniforms and each draw.
const samplers=['picker','base','veins','mask','normalMap']
function fakeGL(){
  // `gpuLimits` is shared: what every context created from now on can do.
  const state={lost:false,textures:[],draws:[],uniforms:{},shaders:[],reads:[],target:0,viewport:null}
  const bound=[]
  let unit=0
  const methods={
    isContextLost:()=>state.lost,
    getParameter:()=>gpuLimits.textureSize,
    getExtension:()=>({loseContext:()=>{state.lost=true}}),
    getError:()=>gpuLimits.error,
    shaderSource:(shader,text)=>{state.shaders.push(text)},
    texStorage2D:(target,levels,format,width)=>{state.target=width},
    viewport:(x,y,width,height)=>{state.viewport=[width,height]},
    readPixels:(x,y,width,height)=>{state.reads.push([width,height])},
    getShaderParameter:()=>true,
    getProgramParameter:()=>true,
    checkFramebufferStatus:()=>'FRAMEBUFFER_COMPLETE',
    getUniformLocation:(program,name)=>name,
    activeTexture:next=>{unit=next},
    createTexture(){
      const texture={params:{},mips:false,deleted:false}
      state.textures.push(texture)
      return texture
    },
    bindTexture:(target,texture)=>{bound[unit]=texture},
    texImage2D(...a){
      Object.assign(bound[unit],{format:a[2],source:a.length===6?a[5]:null})
    },
    texParameteri:(target,key,value)=>{bound[unit].params[key]=value},
    generateMipmap:()=>{bound[unit].mips=true},
    deleteTexture:texture=>{texture.deleted=true},
    drawArrays(){
      if(gpuLimits.loseOnDraw)state.lost=true
      const textures=Object.fromEntries(samplers.map(n=>[n,bound[state.uniforms[n][0]]]))
      state.draws.push({...structuredClone(state.uniforms),textures})
    }
  }
  for(const name of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform4f','uniform2fv'])
    methods[name]=(at,...values)=>{state.uniforms[at]=values}
  const gl=new Proxy(methods,{get(target,key){
    if(key in target)return target[key]
    if(key==='TEXTURE0')return 0
    return /^[A-Z0-9_]+$/.test(key)?key:()=>({})
  }})
  return {gl,state}
}

const contexts=[],gpuLimits={textureSize:16384,error:0,loseOnDraw:false}
globalThis.window={}
globalThis.OffscreenCanvas=class{
  getContext(){
    const context=fakeGL()
    contexts.push(context.state)
    return context.gl
  }
}
const gpu=()=>contexts.at(-1)

// Images are named by their bytes: "palette@512x256".
const images=[],bitmapOptions=[]
globalThis.createImageBitmap=async(source,options)=>{
  bitmapOptions.push(options)
  let spec=source
  if(source instanceof Blob){
    const [name,size]=new TextDecoder().decode((await source.arrayBuffer()).slice(8)).split('@')
    const [width,height]=size.split('x').map(Number)
    spec={name,width,height}
  }
  const image={name:spec.name,width:options.resizeWidth??spec.width,height:options.resizeHeight??spec.height,
    closed:0,close(){this.closed++}}
  images.push(image)
  return image
}
const sizes={palette:'512x256',mask:'1024x1024',normal:'1024x1024',sclera:'2048x2048',veins:'2048x1024'}
const png=spec=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(spec)])
const hex=text=>createHash('sha256').update(text).digest('hex')
// Attachments of one authored set, and the bytes behind their ids.
const assets=new Map()
function eyeSet(label,names=eyeMapNames){
  const attachments={},ids={}
  for(const [i,name] of eyeMapNames.entries()){
    ids[name]=hex(label+name)
    assets.set(ids[name],png(label+'-'+name+'@'+sizes[name]))
    if(names.includes(name))attachments[eyeSlots[i]]={id:ids[name],name:name+'.png',chart:'petite-v1'}
  }
  return {attachments,ids}
}
const getAsset=async id=>assets.get(id)
const lookFor=(set,extra={},values)=>({textureOverrides:true,
  eyeMaps:{pattern:'Iris003',ids:set.ids,...values&&{values}},...extra})
const opened=label=>images.filter(i=>i.name?.startsWith(label+'-'))
const open=label=>opened(label).filter(i=>!i.closed)

let pair=editedPair(defaultEyes,'both','Iris',{IrisPattern:'Iris003'})
const other=editedPair(pair,'both','Iris',{IrisPattern:'Iris004'})
await prepareEyeMaps(pair)
await prepareEyeMaps(other)
function bake(look,eyes=pair,size=768){
  const buffer=new Uint8Array(4)
  assert.equal(bakeEye(eyes.EyeLeft,[0,0],buffer,buffer,[1,1,1],false,lookEyeMaps(look),size),true)
  // The context of this size. Each size has its own.
  return contexts.findLast(c=>c.target===size&&!c.lost).draws.at(-1)
}
const authoredNames=draw=>samplers.map(n=>draw.textures[n].source?.name??null)
const all=label=>['palette','sclera','veins','mask','normal'].map(n=>label+'-'+n)
const procedural=[null,null,null,null,null]
function assertProceduralNumbers(draw){
  assert.deepEqual(draw.variation,[mc['Iris Color Hue Variation'],-mc['Iris Color Value Variation']])
  assert.deepEqual(draw.shade,mc['Iris Shadow Details Color'])
  assert.deepEqual(draw.softness,[mc['Pupil Feather Softness']])
  assert.deepEqual(draw.levelHeight,[0])
}
function surface(t){
  const overrides=createOverrides()
  t.after(()=>overrides.dispose())
  return {overrides,restore:(set,read=getAsset)=>overrides.restore(set.attachments,read)}
}

// Bundle one source module with stand-ins for the modules that need a browser
// or private character data.
async function load(entry,mocks){
  const out=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/.*/},({path,kind})=>{
        if(kind==='entry-point')return
        const key=Object.keys(mocks).find(k=>path.endsWith(k))
        if(key)return {path:key,namespace:'fixture'}
        if(kind==='dynamic-import')return {path,namespace:'unused'}
      })
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path]}))
      b.onLoad({filter:/.*/,namespace:'unused'},()=>({contents:''}))
    }}]})
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
}

test('A saved project keeps the eye maps, their attachments and numbers',async t=>{
  const rows=new Map(),old=globalThis.indexedDB
  t.after(()=>{globalThis.indexedDB=old})
  globalThis.indexedDB={open(){
    const request={result:{transaction(){
      const tx={objectStore:()=>({get:key=>({result:rows.get(key)}),put:(value,key)=>{rows.set(key,value);return {}}})}
      queueMicrotask(()=>tx.oncomplete())
      return tx
    }}}
    queueMicrotask(()=>request.onsuccess())
    return request
  }}
  const {bundle,readProject,normalizeProject,saveAsset}=await load('src/app/storage.js',{
    './models.js':`export const names={},faceSettings=()=>({}),lookFor=()=>({}),presetsFor=()=>[]
      export const project=(preset,engine='epic')=>({preset,engine,name:'Fixture',pose:'a',targets:{},detail:{},
        look:{hair:'bun',hairColor:'#523120'},angles:{},translations:{},head:{},digits:{left:{},right:{}},ranges:{},
        blend:{amount:0},material:{},attachments:{},layers:[]})`,
    'epic/index.js':'export const presets=[],poses={a:"A"}'
  })
  const state={preset:'neutral',engine:'epic',name:'Fixture',look:{hair:'bun'},attachments:{}},ids={}
  for(const [i,name] of eyeMapNames.entries()){
    const full=name==='sclera'||name==='veins'
    state.attachments[eyeSlots[i]]=await saveAsset(png('saved-'+name+'@64x64'),name+'.png',{chart:'petite-v1',...full&&{source:true}})
    ids[name]=state.attachments[eyeSlots[i]].id
  }
  state.look.textureOverrides=true
  const one=Buffer.from(new Float32Array(1540).fill(.25).buffer).toString('base64').match(/.{1,2048}/g)
  state.look.eyeMaps={pattern:'Iris003',ids,values:{variation:[.1,.1],shade:[.231,.134,.0068],softness:.2},
    size:2240,layout:{right:one,left:one}}
  const archive=await bundle(normalizeProject(state))
  rows.clear()
  const copy=await readProject(archive)
  assert.deepEqual(copy.attachments,state.attachments)
  assert.deepEqual(copy.look.eyeMaps,state.look.eyeMaps)
  assert.equal(rows.size,5)
  assert.ok(eyeKeys.includes('eyeMaps'))
})

test('Wrong ids, pattern or numbers give procedural eyes without an error',async t=>{
  const set=eyeSet('checked'),a=surface(t)
  await a.restore(set)
  const good={variation:[.1,.1],shade:[.231,.134,.0068],softness:.2}
  const found=lookEyeMaps(lookFor(set,{},good))
  assert.deepEqual(found.values,good)
  assert.equal(found.pattern,'Iris003')
  // Each number is optional and falls back to the procedural one.
  assert.deepEqual(lookEyeMaps(lookFor(set,{},{softness:.2})).values.shade,mc['Iris Shadow Details Color'])
  const eyeMaps=lookFor(set).eyeMaps
  const bad=[5,'x',{},{...eyeMaps,pattern:'Iris010'},{...eyeMaps,pattern:undefined},{...eyeMaps,ids:undefined},
    {...eyeMaps,ids:{...set.ids,veins:undefined}},{...eyeMaps,ids:{...set.ids,veins:'x'}},
    {...eyeMaps,ids:{...set.ids,veins:hex('never loaded')}}]
  for(const values of [{variation:[.1]},{variation:[-.1,.1]},{variation:[.1,'.1']},{shade:[.2,.1,1.1]},
    {shade:[.2,.1,NaN]},{shade:.2},{softness:0},{softness:1.1},{softness:'.2'},{softness:null},{shadow:[0,0,0]}])
    bad.push({...eyeMaps,values})
  for(const value of bad){
    const look={textureOverrides:true,eyeMaps:value}
    assert.equal(lookEyeMaps(look),null,JSON.stringify(value))
    const draw=bake(look)
    assert.deepEqual(authoredNames(draw),procedural)
    assertProceduralNumbers(draw)
  }
})

test('Four maps of five leave the eyes procedural and close the images',async t=>{
  for(const [i,missing] of eyeMapNames.entries()){
    const set=eyeSet('four'+i,eyeMapNames.filter(n=>n!==missing)),a=surface(t)
    await a.restore(set)
    assert.equal(lookEyeMaps(lookFor(set)),null,missing)
    assert.deepEqual(authoredNames(bake(lookFor(set))),procedural)
    assert.ok(opened('four'+i).length>=4&&!open('four'+i).length)
  }
})

test('Each figure draws its own set',async t=>{
  const one=eyeSet('one'),two=eyeSet('two'),a=surface(t),b=surface(t)
  await a.restore(one);await b.restore(two)
  const first=bake(lookFor(one,{},{softness:.2})),second=bake(lookFor(two))
  assert.deepEqual(authoredNames(first),all('one'))
  assert.deepEqual(authoredNames(second),all('two'))
  assert.deepEqual(first.softness,[.2])
  assert.deepEqual(second.softness,[mc['Pupil Feather Softness']])
  a.overrides.dispose()
  assert.equal(lookEyeMaps(lookFor(one)),null)
  assert.deepEqual(authoredNames(bake(lookFor(two))),all('two'))
  assert.equal(open('one').length,0)
  assert.equal(open('two').length,5)
  // A figure without maps of its own stays procedural.
  assert.deepEqual(authoredNames(bake({textureOverrides:true})),procedural)
})

test('A shared set lives until its last owner lets go',async t=>{
  const set=eyeSet('shared'),a=surface(t),b=surface(t)
  await a.restore(set)
  const mine=open('shared')
  await b.restore(set)
  assert.deepEqual(open('shared'),mine,'the second copies are closed at once')
  const draw=bake(lookFor(set)),textures=Object.values(draw.textures)
  a.overrides.dispose();a.overrides.dispose()
  assert.equal(open('shared').length,5)
  assert.ok(textures.every(x=>!x.deleted))
  await b.restore({attachments:{}})
  assert.equal(open('shared').length,0)
  assert.ok(mine.every(i=>i.closed===1))
  assert.ok(textures.every(x=>x.deleted))
  assert.equal(lookEyeMaps(lookFor(set)),null)
  const release=holdEyeMaps(set.ids,Object.fromEntries(eyeMapNames.map(n=>[n,{close(){}}])))
  release();release()
  assert.equal(lookEyeMaps(lookFor(set)),null)
})

test('A read error keeps the current set, and a stale restore registers nothing',async t=>{
  const kept=eyeSet('kept'),failed=eyeSet('failed'),stale=eyeSet('stale'),latest=eyeSet('latest')
  const a=surface(t)
  await a.restore(kept)
  await assert.rejects(a.restore(failed,async id=>{
    if(id===failed.ids.sclera)throw Error('gone')
    return assets.get(id)
  }),/gone/)
  assert.ok(opened('failed').length&&!open('failed').length)
  assert.equal(open('kept').length,5)
  assert.ok(lookEyeMaps(lookFor(kept)))
  let resume,reached
  const waiting=new Promise(resolve=>{resume=resolve}),last=new Promise(resolve=>{reached=resolve})
  const slow=a.restore(stale,async id=>{
    if(id===stale.ids.veins){reached();await waiting}
    return assets.get(id)
  })
  await last
  await a.restore(latest)
  resume()
  await slow
  assert.ok(opened('stale').length&&!open('stale').length)
  assert.equal(lookEyeMaps(lookFor(stale)),null)
  assert.ok(lookEyeMaps(lookFor(latest)))
  assert.equal(open('kept').length,0)
  assert.equal(open('latest').length,5)
})

test('The eyes are baked again when the maps arrive or leave, and not otherwise',async t=>{
  const set=eyeSet('late'),a=surface(t),eye=irisEditor(1)
  t.after(()=>eye.dispose())
  const look={...lookFor(set),eyeSource:'creator',creatorEyes:pair}
  const bakes=()=>gpu().draws.length,before=bakes()
  eye.update(look);eye.update(look)
  assert.equal(bakes()-before,1)
  assert.deepEqual(authoredNames(gpu().draws.at(-1)),procedural)
  await a.restore(set)
  eye.update(look);eye.update(structuredClone(look))
  assert.equal(bakes()-before,2)
  assert.deepEqual(authoredNames(gpu().draws.at(-1)),all('late'))
  look.eyeMaps.values={softness:.2}
  eye.update(look);eye.update(look)
  assert.equal(bakes()-before,3)
  await a.restore(set)
  eye.update(look)
  assert.equal(bakes()-before,3)
  await a.restore({attachments:{}})
  eye.update(look);eye.update(look)
  assert.equal(bakes()-before,4)
  assert.deepEqual(authoredNames(gpu().draws.at(-1)),procedural)
})

test('A lost context uploads the kept images again',async t=>{
  const set=eyeSet('lost'),a=surface(t)
  await a.restore(set)
  bake(lookFor(set))
  const old=gpu(),count=contexts.length
  old.lost=true
  const draw=bake(lookFor(set))
  assert.equal(contexts.length,count+1)
  assert.notEqual(gpu(),old)
  assert.deepEqual(authoredNames(draw),all('lost'))
  assert.equal(open('lost').length,5)
  a.overrides.dispose()
  assert.ok(Object.values(draw.textures).every(x=>x.deleted))
})

test('Another iris pattern keeps its mask and normals, and disabled maps are not used',async t=>{
  const set=eyeSet('pattern'),a=surface(t)
  await a.restore(set)
  const values={variation:[.1,.1],shade:[.231,.134,.0068],softness:.2}
  const draw=bake(lookFor(set,{},values),other)
  assert.deepEqual(authoredNames(draw),['pattern-palette','pattern-sclera','pattern-veins',null,null])
  assert.deepEqual(draw.levelHeight,[0])
  assert.deepEqual(draw.variation,[.1,-.1])
  for(const textureOverrides of [false,undefined,1]){
    const off=bake(lookFor(set,{textureOverrides},values))
    assert.deepEqual(authoredNames(off),procedural)
    assertProceduralNumbers(off)
  }
})

test('Formats, filters and wrapping of the authored textures, without a 2D canvas',async t=>{
  assert.equal(globalThis.document,undefined)
  const set=eyeSet('format'),a=surface(t),options=bitmapOptions.length
  await a.restore(set)
  for(const used of bitmapOptions.slice(options)){
    assert.equal(used.premultiplyAlpha,'none')
    assert.equal(used.colorSpaceConversion,'none')
  }
  const draw=bake(lookFor(set,{},{variation:[.1,.1],shade:[.231,.134,.0068],softness:.2}))
  const expected={picker:['SRGB8_ALPHA8',false,'CLAMP_TO_EDGE',[512,256]],
    base:['SRGB8_ALPHA8',true,'REPEAT',[1024,1024]],veins:['SRGB8_ALPHA8',true,'REPEAT',[1024,512]],
    mask:['RGBA8',true,'CLAMP_TO_EDGE',[1024,1024]],normalMap:['RGBA8',true,'CLAMP_TO_EDGE',[1024,1024]]}
  for(const [name,[format,mips,wrap,size]] of Object.entries(expected)){
    const {source,params,...texture}=draw.textures[name]
    assert.deepEqual([texture.format,texture.mips],[format,mips],name)
    assert.deepEqual([source.width,source.height],size,name)
    assert.deepEqual(params,{TEXTURE_MAG_FILTER:'LINEAR',TEXTURE_MIN_FILTER:mips?'LINEAR_MIPMAP_LINEAR':'LINEAR',
      TEXTURE_WRAP_S:wrap,TEXTURE_WRAP_T:wrap},name)
  }
  assert.equal(open('format').length,5,'the full size sclera and vessels are closed')
  assert.deepEqual(draw.levelHeight,[1])
  assert.deepEqual(draw.variation,[.1,-.1])
  assert.deepEqual(draw.shade,[.231,.134,.0068])
  assert.deepEqual(draw.softness,[.2])
  // The same textures are reused by the next bake.
  const count=gpu().textures.length
  assert.deepEqual(bake(lookFor(set)).textures,draw.textures)
  assert.equal(gpu().textures.length,count)
})

test('Without eye maps the shader gets the previous numbers and procedural textures',()=>{
  for(const look of [{},{textureOverrides:true}]){
    const draw=bake(look)
    assert.deepEqual(authoredNames(draw),procedural)
    assertProceduralNumbers(draw)
    assert.equal(draw.textures.picker.format,'SRGB8_ALPHA8')
    assert.equal(draw.textures.base.format,'SRGB8')
    assert.equal(draw.textures.normalMap.format,'RGB8')
  }
})

test('Eye maps are their own slots and do not switch the overrides on',async t=>{
  assert.deepEqual(eyeSlots,['mapEyePalette','mapEyeMask','mapEyeNormal','mapEyeSclera','mapEyeVeins'])
  for(const slot of eyeSlots)assert.ok(textureSlots.includes(slot))
  assert.deepEqual(channels,['BaseColor','Normal','Roughness','Cavity','Occlusion','Specular'])
  const set=eyeSet('slots'),a=surface(t),kept=structuredClone(set.attachments)
  await a.restore(set)
  assert.deepEqual(set.attachments,kept,'the chart stays on the attachment')
  a.overrides.update({shade:'studio',textureOverrides:true})
  assert.equal(a.overrides.enabled,false)
  assert.equal(a.overrides.uniforms.customRelief.value,null)
  assert.equal(a.overrides.uniforms.customAlbedo.value,null)
})

test('Eyes with authored maps export an opaque material with relief and gloss',async t=>{
  const set=eyeSet('portable'),a=surface(t)
  await a.restore(set)
  const anchor=new Float32Array(3*24049)
  for(const [j,id] of lids[1][0].entries())anchor.set([.015+j*.0014,1.615,.11],3*id)
  const {material,update}=cornea({anchor},1,new T.Vector3(.032,1.61,.095))
  t.after(()=>material.dispose())
  const shader={...T.ShaderLib.standard,uniforms:{}}
  material.onBeforeCompile(shader)
  const look={...lookFor(set),eyeSource:'creator',creatorEyes:pair}
  update(look)
  const lid=shader.uniforms.eyeLids.value,before=lid.slice()
  // The live lid margins stay where they were: these eyes are not registered.
  projectEyeMargins(material,anchor.map((v,i)=>i%3===1?v+.01:v))
  assert.deepEqual(lid,before)
  const {version}=material.map,pixels=material.map.image.data.slice()
  const portable=portableEye(material)
  t.after(()=>portable.dispose())
  const {mat}=portable
  assert.ok(mat.isMeshPhysicalMaterial&&mat.map!==material.map)
  assert.ok(mat.map.image.data.every((v,i)=>i%4!==3||v===255))
  assert.ok(mat.normalMap&&mat.roughness>0&&mat.clearcoat>0&&mat.clearcoatRoughness<mat.roughness)
  assert.equal(material.map.version,version)
  assert.deepEqual(material.map.image.data,pixels)
  // Without the maps, and outside face fidelity, the live material goes out.
  for(const other of [{...look,textureOverrides:false},{...look,eyeSource:'studio'},{}]){
    update(other)
    assert.equal(portableEye(material),null)
  }
  update(look)
  assert.ok(portableEye(material))
  material.dispose()
  assert.equal(portableEye(material),null)
})

// Made-up layouts of the two eye meshes, 770 points each.
const base64=values=>Buffer.from(Float32Array.from(values).buffer).toString('base64')
const floats=values=>base64(values).match(/.{1,2048}/g)
const layoutOf=shift=>floats(Array.from({length:1540},(_,i)=>shift+i%100/400))
const layout={right:layoutOf(.125),left:layoutOf(.5)}
const sized=(set,size,extra={})=>{
  const look=lookFor(set,{eyeSource:'creator',creatorEyes:pair,...extra})
  look.eyeMaps.size=size
  return look
}
const fullSize=set=>({...set,attachments:Object.fromEntries(Object.entries(set.attachments).map(([slot,item])=>
  [slot,slot==='mapEyeSclera'||slot==='mapEyeVeins'?{...item,source:true}:item]))})

test('One source flag of the two keeps the set at the usual size',async t=>{
  for(const flagged of ['mapEyeSclera','mapEyeVeins']){
    const set=eyeSet('one-flag-'+flagged),a=surface(t),b=surface(t)
    const one={...set,attachments:{...set.attachments,[flagged]:{...set.attachments[flagged],source:true}}}
    const widths=()=>{
      const {base,veins}=bake(lookFor(set)).textures
      return [base.source.width,veins.source.width]
    }
    await a.restore(one)
    assert.deepEqual(widths(),[1024,1024],flagged)
    await b.restore(set)
    assert.equal(open('one-flag-'+flagged).length,5,'the owner without flags shares the set')
    a.overrides.dispose()
    assert.deepEqual(widths(),[1024,1024],flagged)
  }
})

test('An invalid size or layout gives procedural eyes and the usual layout',async t=>{
  const set=eyeSet('keys'),a=surface(t)
  await a.restore(set)
  const look=extra=>({...lookFor(set,{eyeSource:'creator',creatorEyes:pair}),eyeMaps:{...lookFor(set).eyeMaps,...extra}})
  assert.equal(lookEyeMaps(look({})).size,undefined)
  assert.equal(lookEyeLayout(look({})),null)
  for(const size of [768,832,2240,4096])assert.equal(lookEyeMaps(look({size})).size,size)
  const own=lookEyeLayout(look({layout}))
  assert.equal(own.right.length,1540)
  assert.equal(own.right[1],Math.fround(.125+1/400))
  assert.equal(own.left[0],.5)
  const bad=[{size:704},{size:4160},{size:2000},{size:2240.5},{size:'2240'},{size:null},{size:NaN},
    ...[null,'x',{},layout.right,{right:layout.right},{...layout,middle:layout.right},{...layout,left:5},
      {...layout,left:layout.left.map(x=>'!'.repeat(x.length))},{...layout,left:layout.left.slice(1)},
      {...layout,left:layout.left.join('')},{...layout,left:[layout.left.join('')]},{...layout,left:[5]},
      {...layout,left:floats(Array(1538).fill(.5))},{...layout,left:floats(Array(1540).fill(1.01))},
      {...layout,left:floats(Array(1540).fill(-.01))},{...layout,left:floats(Array(1540).fill(NaN))}].map(layout=>({layout}))]
  for(const extra of bad){
    const value=look(extra)
    assert.equal(lookEyeMaps(value),null,JSON.stringify(extra).slice(0,60))
    assert.equal(lookEyeLayout(value),null)
    assert.equal(eyeBakeSize(lookEyeMaps(value)),768)
    assert.deepEqual(authoredNames(bake(value)),procedural)
  }
  // A layout belongs to the Creator eyes drawn with the loaded maps.
  assert.equal(lookEyeLayout({...look({layout}),eyeSource:'studio'}),null)
  assert.equal(lookEyeLayout({...look({layout}),textureOverrides:false}),null)
  assert.equal(lookEyeLayout(undefined),null)
})

test('A larger atlas has its own context, arrays and texture, and goes back to 768',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const set=eyeSet('wide'),a=surface(t),eye=irisEditor(1),second=irisEditor(-1)
  t.after(()=>{eye.dispose();second.dispose()})
  await a.restore(set)
  const plain={...lookFor(set),eyeSource:'creator',creatorEyes:pair}
  eye.update(plain)
  const small=gpu(),count=contexts.length,data=eye.map.image.data
  assert.equal(eye.map.image.width,768)
  let disposed=0
  eye.map.addEventListener('dispose',()=>disposed++)
  eye.normal.addEventListener('dispose',()=>disposed++)
  const version=eye.map.version
  eye.update(sized(set,2240));second.update(sized(set,2240))
  assert.equal(contexts.length,count+1,'the two eyes share the context')
  const wide=gpu()
  assert.equal(disposed,2)
  assert.ok(eye.map.version>version)
  assert.equal(wide.target,2240)
  assert.deepEqual(wide.viewport,[2240,2240])
  assert.deepEqual(wide.reads,Array(4).fill([2240,2240]))
  for(const image of [eye.map.image,eye.normal.image])
    assert.deepEqual([image.width,image.height,image.data.length],[2240,2240,2240*2240*4])
  // Only the pixel size of the shader differs.
  assert.ok(wide.shaders[1]!==small.shaders[1])
  assert.equal(wide.shaders[1].replace('/2240.','/768.'),small.shaders[1])
  assert.equal(small.target,768)
  assert.equal(small.viewport,null)
  assert.equal(wide.lost,false)
  t.mock.timers.tick(1000)
  assert.equal(wide.lost,true,'the context is released when idle')
  assert.equal(small.lost,false)
  eye.update(plain)
  assert.deepEqual([eye.map.image.width,eye.normal.image.width],[768,768])
  assert.equal(eye.map.image.data,data)
  eye.update(sized(set,2240))
  assert.equal(eye.map.image.width,2240)
  assert.notEqual(gpu(),wide)
  // The procedural eye paints its own array again.
  eye.update({})
  assert.equal(eye.map.image.width,768)
  assert.equal(eye.map.image.data,data)
  assert.equal(eye.normal,null)
  t.mock.timers.tick(1000)
})

test('A GPU that cannot draw the size bakes at 768',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  t.mock.method(console,'warn',()=>{})
  t.after(()=>{gpuLimits.textureSize=16384;gpuLimits.error=0})
  const set=eyeSet('small-gpu'),a=surface(t),eye=irisEditor(1)
  t.after(()=>eye.dispose())
  await a.restore(set)
  // A refused size is remembered, so these sizes are used by no other test.
  gpuLimits.textureSize=2048
  eye.update(sized(set,3008))
  assert.equal(eye.map.image.width,768)
  assert.ok(eye.normal)
  assert.equal(gpu().lost,true,'the refused context is released')
  // A GPU that reports an error after drawing, such as out of memory.
  gpuLimits.textureSize=16384;gpuLimits.error=0x505
  eye.update(sized(set,3072))
  assert.equal(eye.map.image.width,768)
  assert.ok(eye.normal)
  t.mock.timers.tick(1000)
})

test('A failed size is not tried again, with one warning, and another size still bakes',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const warn=t.mock.method(console,'warn',()=>{})
  t.after(()=>{gpuLimits.textureSize=16384;gpuLimits.error=0})
  const set=eyeSet('failed-size'),a=surface(t),eye=irisEditor(1)
  t.after(()=>eye.dispose())
  await a.restore(set)
  // Two slider steps.
  const step=(size,softness)=>{
    const look=sized(set,size)
    look.eyeMaps.values={softness}
    eye.update(look)
    assert.ok(eye.normal)
    return eye.map.image.width
  }
  step(768,.5)
  for(const [size,limit] of [[3136,{textureSize:2048}],[3200,{error:0x505}]]){
    Object.assign(gpuLimits,limit)
    const count=contexts.length,warnings=warn.mock.callCount()
    assert.equal(step(size,.2),768)
    // The GPU recovers, but the size is not asked again.
    gpuLimits.textureSize=16384;gpuLimits.error=0
    assert.equal(step(size,.3),768)
    assert.equal(contexts.length,count+1,String(size))
    assert.equal(warn.mock.callCount(),warnings+1,String(size))
  }
  assert.equal(step(3264,.4),3264)
  t.mock.timers.tick(1000)
})

test('Another size or a lost context replaces the large baker at once',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const warn=t.mock.method(console,'warn',()=>{})
  t.after(()=>{gpuLimits.loseOnDraw=false})
  const set=eyeSet('replaced'),a=surface(t),eye=irisEditor(1)
  t.after(()=>eye.dispose())
  await a.restore(set)
  eye.update(sized(set,2240))
  const first=gpu()
  eye.update(sized(set,2304))
  const second=gpu()
  assert.notEqual(second,first)
  assert.equal(first.lost,true,'the old context is released')
  assert.equal(second.target,2304)
  assert.deepEqual(second.viewport,[2304,2304])
  assert.deepEqual(second.reads,Array(2).fill([2304,2304]))
  assert.equal(eye.map.image.width,2304)
  second.lost=true
  const look=sized(set,2304)
  look.eyeMaps.values={softness:.2}
  eye.update(look)
  assert.notEqual(gpu(),second)
  assert.equal(gpu().draws.length,1)
  assert.equal(eye.map.image.width,2304)
  // A context lost while drawing does not count against the size.
  gpuLimits.loseOnDraw=true
  look.eyeMaps.values={softness:.3}
  eye.update(look)
  assert.equal(eye.map.image.width,768)
  gpuLimits.loseOnDraw=false
  look.eyeMaps.values={softness:.4}
  eye.update(look)
  assert.equal(eye.map.image.width,2304)
  assert.equal(warn.mock.callCount(),0)
  t.mock.timers.tick(1000)
})

test('Projects with the same maps and another size keep their own images',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const set=eyeSet('both'),full=fullSize(set),a=surface(t),b=surface(t)
  await a.restore(set)
  assert.equal(open('both').find(i=>i.name==='both-sclera').width,1024)
  await b.restore(full)
  assert.equal(open('both').length,10)
  const sources=draw=>[draw.textures.base.source.width,draw.textures.veins.source.width]
  const small=bake(lookFor(set)),large=bake(sized(full,2240),pair,2240)
  assert.deepEqual(sources(small),[1024,1024])
  assert.deepEqual(sources(large),[2048,2048])
  b.overrides.dispose()
  assert.equal(open('both').length,5)
  assert.ok(Object.values(large.textures).every(x=>x.deleted))
  assert.ok(Object.values(small.textures).every(x=>!x.deleted))
  assert.deepEqual(sources(bake(sized(set,2240),pair,2240)),[1024,1024],'a size alone takes the loaded set')
  // The attachment flag alone loads the set again.
  await a.restore(full)
  assert.equal(open('both').length,5)
  assert.deepEqual(sources(bake(lookFor(set))),[2048,2048])
  a.overrides.dispose()
  assert.equal(open('both').length,0)
})

// The articulation with the real layout choice and stand-ins around it.
const articulated=await load('src/portrait/articulation.js',{
  './dentition.js':'export const dentition=()=>({update(){},dispose(){}})',
  './native-mouth.js':'export const lookMouthMaps=()=>null',
  './head-material.js':'export const hasHeadMaps=()=>false,lashTint=0,lashCards=0,showLashCards=()=>false',
  './lash-fibers.js':'export const lashStrands=0',
  './lash-attachment.js':'export const movingLids=()=>()=>undefined',
  './cornea.js':'export const lashRoot=0,projectEyeMargins=()=>{}',
  'character/lash-layout.js':'export const seededLashRows=()=>[]',
  'studio/material-slots.js':'export const applyLashSlot=()=>{}',
  './eye-atlas.js':`export const eyeTile=768,bakeEye=0,eyeBakeSize=0,lookEyeMaps=0
    export const lookEyeLayout=look=>globalThis.eyeLayoutOf(look)`
})

test('The eye meshes take the project layout when its maps arrive and drop it',async t=>{
  globalThis.eyeLayoutOf=lookEyeLayout
  const set=eyeSet('mesh'),a=surface(t),group=new T.Group()
  for(const name of ['Right eye','Left eye','Lashes','Teeth']){
    const mesh=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial())
    mesh.name=name
    group.add(mesh)
  }
  const points=Float32Array.from({length:2310},(_,i)=>.012*Math.sin(i))
  const head={raw:[],lashes:points,lashStyle:'none',eyeRight:points,eyeLeft:points,
    layout:{strips:[],eyeRight:new Uint16Array([0,1,2]),eyeRightBase:points,eyeLeft:new Uint16Array([0,1,2]),eyeLeftBase:points}}
  const view=articulated.articulation(group,{})
  t.after(()=>view.dispose())
  const look=sized(set,1024)
  look.eyeMaps.layout=layout
  const planar=globeUV(points,new T.Vector3(),false),curved=globeUV(points,new T.Vector3(),true)
  const uv=(name,options)=>{
    view.update(head,options)
    return group.getObjectByName(name).geometry.attributes.uv.array.slice()
  }
  assert.deepEqual(uv('Right eye',look),planar)
  await a.restore(set)
  const own=lookEyeLayout(look)
  assert.deepEqual(uv('Right eye',look),own.right)
  assert.deepEqual(uv('Left eye',look),own.left)
  assert.deepEqual(uv('Right eye',{...look,faceFidelity:true}),own.right)
  assert.deepEqual(uv('Right eye',{...look,faceFidelity:true,textureOverrides:false}),curved)
  assert.deepEqual(uv('Right eye',{...look,textureOverrides:false}),planar)
  assert.deepEqual(uv('Right eye',look),own.right)
  const bad={...look,eyeMaps:{...look.eyeMaps,layout:{...layout,left:'x'}}}
  assert.deepEqual(uv('Right eye',bad),planar)
  await a.restore({attachments:{}})
  assert.deepEqual(uv('Right eye',look),planar)
})
