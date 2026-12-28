import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import * as T from 'three'
import {holdMouthMaps,lookMouthMaps,mouthMapNames} from '../../src/portrait/native-mouth.js'
import {dentition} from '../../src/portrait/dentition.js'
import {articulation} from '../../src/portrait/articulation.js'
import {lipSeam} from '../../src/lips/seam.js'
import {createOverrides,mouthSlots,textureSlots} from '../../src/studio/overrides.js'

// Images are named by their bytes.
const images=[]
globalThis.createImageBitmap=async source=>{
  const name=new TextDecoder().decode((await source.arrayBuffer()).slice(8))
  const image={name,width:64,height:64,closed:0,close(){this.closed++}}
  images.push(image)
  return image
}
const png=text=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(text)])
const hex=text=>createHash('sha256').update(text).digest('hex')
const assets=new Map()
function mouthSet(label,names=mouthMapNames){
  const attachments={},ids={}
  for(const [i,name] of mouthMapNames.entries()){
    ids[name]=hex(label+name)
    assets.set(ids[name],png(label+'-'+name))
    if(names.includes(name))attachments[mouthSlots[i]]={id:ids[name],name:name+'.png',chart:'petite-v1'}
  }
  return {attachments,ids}
}
const getAsset=async id=>assets.get(id)
const lookFor=(set,extra={})=>({textureOverrides:true,mouthMaps:{enabled:true,ids:set.ids},...extra})
const opened=label=>images.filter(i=>i.name.startsWith(label+'-'))
const open=label=>opened(label).filter(i=>!i.closed)
function surface(t){
  const overrides=createOverrides()
  t.after(()=>overrides.dispose())
  return {overrides,restore:(set,read=getAsset)=>overrides.restore(set.attachments,read)}
}

// Nine points: three rigid ones on each jaw and one triangle of soft tissue.
const mirror=id=>id+14000
function mouth(){
  const teeth=new Float64Array(27)
  const jaws=[1.55,1.526].map((y,i)=>{
    teeth.set([-.024,y,.079,.024,y,.079,0,y,.111],9*i)
    return {ids:[3*i,3*i+1,3*i+2],width:.048,depth:.032,inverse:new T.Matrix4().makeTranslation(0,-y,-.111).elements}
  })
  teeth.set([-.004,1.54,.10,.004,1.54,.10,0,1.542,.101],18)
  const toothUV=Float32Array.from({length:18},(_,i)=>i%2?.5:i/36)
  const anchor=new Float32Array(3*28000)
  for(const [side,path] of lipSeam.entries())for(const [j,id] of path.entries())for(const dir of [-1,1])
    anchor.set([dir*.026*j/(path.length-1),1.536+(side?-.004:.004),.12],3*(dir<0&&j?mirror(id):id))
  const layout={jaws,teethBase:teeth.slice(),teeth:new Uint16Array([0,1,2,3,4,5,6,7,8]),toothUV}
  return {layout,teeth,anchor,dentition:{}}
}
function view(t,head=mouth(),mirrorVertex=mirror){
  const group=new T.Group(),parts=dentition(group,head,mirrorVertex)
  t.after(()=>parts.dispose())
  const named=()=>{
    const found=[]
    group.traverse(o=>{if(o.name==='Teeth')found.push(o)})
    assert.equal(found.length,1,'one Teeth mesh')
    return found[0]
  }
  return {head,group,parts,draw(look,current=head){parts.update(current,look);return named()}}
}
const native=mesh=>mesh.userData.nativeMouth===true
function compile(material){
  const shader={uniforms:{},vertexShader:T.ShaderLib.physical.vertexShader,fragmentShader:T.ShaderLib.physical.fragmentShader}
  material.onBeforeCompile(shader)
  return shader
}

test('A complete enabled set draws the character mouth, anything else the generated one',async t=>{
  const set=mouthSet('full'),a=surface(t),v=view(t)
  await a.restore(set)
  assert.ok(native(v.draw(lookFor(set))))
  for(const look of [{},{textureOverrides:true},lookFor(set,{textureOverrides:false}),lookFor(set,{textureOverrides:1}),
    {textureOverrides:true,mouthMaps:{ids:set.ids}},{textureOverrides:true,mouthMaps:{enabled:false,ids:set.ids}},
    {textureOverrides:true,mouthMaps:{enabled:1,ids:set.ids}},{textureOverrides:true,mouthMaps:{enabled:true}}]){
    assert.equal(lookMouthMaps(look),null,JSON.stringify(look))
    const mesh=v.draw(look)
    assert.ok(!native(mesh)&&mesh.geometry.userData.dental)
  }
  for(const name of mouthMapNames)for(const id of [undefined,'x',hex('never loaded'),hex('other'+name)]){
    const ids={...set.ids,[name]:id}
    assert.ok(!native(v.draw(lookFor({ids}))),name+' '+id)
  }
  assert.ok(!native(view(t,mouth(),null).draw(lookFor(set))),'no mirrored vertices')
  const made=mouth()
  made.layout.proceduralMouth=true
  assert.ok(!native(view(t,made).draw(lookFor(set))),'a generated character mouth')
})

test('Three maps of four leave the generated mouth and close the images',async t=>{
  for(const [i,missing] of mouthMapNames.entries()){
    const set=mouthSet('three'+i,mouthMapNames.filter(n=>n!==missing)),a=surface(t)
    await a.restore(set)
    assert.equal(lookMouthMaps(lookFor(set)),null,missing)
    assert.ok(!native(view(t).draw(lookFor(set))))
    assert.ok(opened('three'+i).length===3&&!open('three'+i).length)
  }
})

test('The mesh has the character points, UVs from the top and the authored material',async t=>{
  const set=mouthSet('mesh'),a=surface(t),v=view(t)
  await a.restore(set)
  const mesh=v.draw(lookFor(set,{faceFidelity:false})),g=mesh.geometry,m=mesh.material,{toothUV,teeth}=v.head.layout
  assert.equal(g.index.array,teeth)
  assert.equal(g.userData.dental,undefined)
  assert.deepEqual(g.attributes.position.array,Float32Array.from(v.head.teeth),'the soft tissue is not fitted')
  for(let i=0;i<toothUV.length;i+=2){
    assert.equal(g.attributes.uv.array[i],toothUV[i])
    assert.ok(Math.abs(g.attributes.uv.array[i+1]-1+toothUV[i+1])<1e-7)
  }
  assert.ok(g.attributes.normal.array.every(Number.isFinite)&&g.boundingSphere.radius>0)
  const maps=[m.map,m.roughnessMap,m.specularIntensityMap,m.normalMap]
  assert.deepEqual(maps.map(x=>x.image.name),mouthMapNames.map(n=>'mesh-'+n))
  assert.ok(maps.every(x=>x.flipY===false&&x.anisotropy===8&&x.generateMipmaps))
  assert.deepEqual(maps.map(x=>x.colorSpace),[T.SRGBColorSpace,T.NoColorSpace,T.NoColorSpace,T.NoColorSpace])
  assert.deepEqual(m.normalScale.toArray(),[1,1])
  assert.deepEqual([m.ior,m.metalness,m.roughness,m.specularIntensity,m.side],[1.5,0,1,1,T.DoubleSide])
  assert.equal(m.aoMap,null)
  assert.ok(mesh.receiveShadow&&!mesh.castShadow)
  // The lip margins are traced without face fidelity.
  const shader=compile(m)
  assert.ok(shader.uniforms.oralSpan.value>.02)
  assert.ok(shader.uniforms.oralRim.value.some(x=>x!==0))
  const text=shader.fragmentShader
  // Point, spot and directional lamps: each keeps its shadow aside and takes
  // the darker of it and the lips. A changed line in three fails here.
  const count=pattern=>text.match(pattern)?.length??0
  const lamps=T.ShaderChunk.lights_fragment_begin.match(/RE_Direct\( directLight,/g).length
  assert.equal(lamps,3)
  assert.equal(count(/lampShadow=\( directLight\.visible && receiveShadow \) \? get(Point)?Shadow\(/g),lamps)
  assert.equal(count(/directLight\.color\*=min\(lampShadow,oralLight\(directLight\.direction\)\); lampShadow=1\.; RE_Direct\( directLight,/g),lamps)
  assert.equal(count(/float lampShadow=1\.;/g),1)
  assert.equal(count(/directLight\.color \*= \( directLight\.visible/g),0)
  assert.equal(count(/oralLight\(directLight\.direction\)/g),lamps)
  assert.ok(text.includes('indirectDiffuse*=mix(.287,.80,')&&text.includes('indirectSpecular*=mix(.25,.80,'))
  assert.ok(!/blocked|shine|soft\+=/.test(text))
  assert.ok(shader.vertexShader.includes('localMouth=position-lipCentre;'))
  // A new pose moves the same buffers.
  const moved={...v.head,teeth:v.head.teeth.map((x,i)=>i%3===1?x-.01:x)}
  assert.equal(v.draw(lookFor(set),moved).geometry,g)
  assert.deepEqual(g.attributes.position.array,Float32Array.from(moved.teeth))
})

test('The shader text of the generated mouth did not change with the shared lamp code',t=>{
  const chunk=T.ShaderChunk.lights_fragment_begin
  t.after(()=>{T.ShaderChunk.lights_fragment_begin=chunk})
  T.ShaderChunk.lights_fragment_begin='RE_Direct( directLight, x );'
  const mesh=view(t).draw({})
  const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:['color_fragment',
    'roughnessmap_fragment','normal_fragment_maps','lights_physical_fragment','lights_fragment_begin',
    'lights_fragment_end'].map(n=>'#include <'+n+'>').join('\n')}
  mesh.material.onBeforeCompile(shader)
  assert.equal(createHash('sha256').update(shader.vertexShader+shader.fragmentShader).digest('hex'),
    '881235c759b182d914c606e19b51e6a85b4afba632aeb8bf393da23d94e2ce8c')
  assert.deepEqual(Object.keys(shader.uniforms).sort(),
    ['crowns','lipCentre','opening','oralFinish','oralRim','oralSpan','toothWear'])
})

test('A saved project keeps the mouth maps, their attachments and the switch',async t=>{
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
  const mocks={
    './models.js':`export const names={},faceSettings=()=>({}),lookFor=()=>({}),presetsFor=()=>[]
      export const project=(preset,engine='epic')=>({preset,engine,name:'Fixture',pose:'a',targets:{},detail:{},
        look:{hair:'bun',hairColor:'#523120'},angles:{},translations:{},head:{},digits:{left:{},right:{}},ranges:{},
        blend:{amount:0},material:{},attachments:{},layers:[]})`,
    'epic/index.js':'export const presets=[],poses={a:"A"}'
  }
  // Stand-ins for the modules that need a browser or private character data.
  const out=await build({entryPoints:['src/app/storage.js'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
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
  const {bundle,readProject,normalizeProject,saveAsset}=
    await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
  const state={preset:'neutral',engine:'epic',name:'Fixture',look:{hair:'bun'},attachments:{}},ids={}
  for(const [i,name] of mouthMapNames.entries()){
    state.attachments[mouthSlots[i]]=await saveAsset(png('saved-'+name),name+'.png',{chart:'petite-v1'})
    ids[name]=state.attachments[mouthSlots[i]].id
  }
  state.look.textureOverrides=true
  state.look.mouthMaps={enabled:true,ids}
  const archive=await bundle(normalizeProject(state))
  rows.clear()
  const copy=await readProject(archive)
  assert.deepEqual(copy.attachments,state.attachments)
  assert.deepEqual(copy.look.mouthMaps,state.look.mouthMaps)
  assert.equal(rows.size,4)
})

test('Mouth maps are their own slots and do not switch the overrides on',async t=>{
  assert.deepEqual(mouthSlots,['mapMouthColor','mapMouthRoughness','mapMouthSpecular','mapMouthNormal'])
  for(const slot of mouthSlots)assert.ok(textureSlots.includes(slot))
  const set=mouthSet('slots'),a=surface(t),kept=structuredClone(set.attachments)
  await a.restore(set)
  assert.deepEqual(set.attachments,kept)
  a.overrides.update({shade:'studio',textureOverrides:true})
  assert.equal(a.overrides.enabled,false)
  assert.equal(a.overrides.uniforms.customRelief.value,null)
})

test('Each figure draws its own set, and a shared one lives until its last owner lets go',async t=>{
  const one=mouthSet('one'),two=mouthSet('two'),a=surface(t),b=surface(t),x=view(t),y=view(t)
  await a.restore(one);await b.restore(two)
  assert.equal(x.draw(lookFor(one)).material.map.image.name,'one-color')
  assert.equal(y.draw(lookFor(two)).material.map.image.name,'two-color')
  await b.restore(one)
  assert.equal(open('one').length,4,'the second copies are closed at once')
  assert.equal(y.draw(lookFor(one)).material.map,x.draw(lookFor(one)).material.map,'one texture for both')
  assert.equal(open('two').length,0)
  a.overrides.dispose()
  assert.ok(native(x.draw(lookFor(one))))
  b.overrides.dispose()
  assert.equal(lookMouthMaps(lookFor(one)),null)
  assert.equal(open('one').length,4)
  x.draw(lookFor(one))
  assert.equal(open('one').length,4,'the other figure still uses it')
  y.parts.dispose()
  assert.equal(open('one').length,0)
  assert.ok(opened('one').every(i=>i.closed===1))
})

test('Released attachments keep the images open until the live mesh is replaced',async t=>{
  const set=mouthSet('live'),a=surface(t),v=view(t)
  await a.restore(set)
  const mesh=v.draw(lookFor(set)),maps=[mesh.material.map,mesh.material.normalMap]
  let disposed=0
  for(const map of maps)map.addEventListener('dispose',()=>disposed++)
  await a.restore({attachments:{}})
  assert.equal(open('live').length,4)
  assert.equal(lookMouthMaps(lookFor(set)),null,'a set without an owner cannot be chosen')
  assert.equal(disposed,0)
  assert.ok(!native(v.draw(lookFor(set))))
  assert.equal(disposed,2)
  assert.ok(opened('live').every(i=>i.closed===1))
  // The same ids load again.
  await a.restore(set)
  assert.ok(native(v.draw(lookFor(set))))
  assert.equal(open('live').length,4)
  // Loaded again while a mesh still draws it, the set is not built twice.
  const map=v.draw(lookFor(set)).material.map
  await a.restore({attachments:{}})
  await a.restore(set)
  assert.equal(v.draw(lookFor(set)).material.map,map)
  assert.equal(open('live').length,4)
})

test('A failed or stale restore registers nothing and closes its images',async t=>{
  const kept=mouthSet('kept'),failed=mouthSet('failed'),stale=mouthSet('stale'),latest=mouthSet('latest'),a=surface(t)
  await a.restore(kept)
  await assert.rejects(a.restore(failed,async id=>{
    if(id===failed.ids.normal)throw Error('gone')
    return assets.get(id)
  }),/gone/)
  assert.ok(opened('failed').length===3&&!open('failed').length)
  assert.ok(lookMouthMaps(lookFor(kept)))
  let resume,reached
  const waiting=new Promise(resolve=>{resume=resolve}),last=new Promise(resolve=>{reached=resolve})
  const slow=a.restore(stale,async id=>{
    if(id===stale.ids.normal){reached();await waiting}
    return assets.get(id)
  })
  await last
  await a.restore(latest)
  resume()
  await slow
  assert.ok(opened('stale').length&&!open('stale').length)
  assert.equal(lookMouthMaps(lookFor(stale)),null)
  assert.ok(lookMouthMaps(lookFor(latest)))
  assert.equal(open('kept').length,0)
  assert.equal(open('latest').length,4)
  const release=holdMouthMaps(kept.ids,Object.fromEntries(mouthMapNames.map(n=>[n,{close(){}}])))
  release();release()
  assert.equal(lookMouthMaps(lookFor(kept)),null)
})

test('The mouth changes when the maps arrive, leave or are switched, on the same head',async t=>{
  const set=mouthSet('late'),a=surface(t),head=mouth(),group=new T.Group()
  for(const name of ['Right eye','Left eye','Lashes']){
    const mesh=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial())
    mesh.name=name
    group.add(mesh)
  }
  const none=new Uint16Array(),eye=new Float32Array(9)
  Object.assign(head.layout,{eyeRight:new Uint16Array([0,1,2]),eyeRightBase:eye,eyeLeft:new Uint16Array([0,1,2]),
    eyeLeftBase:eye,strips:none,stripCounts:none,stripTop:none,lashCurve:none})
  Object.assign(head,{eyeRight:eye,eyeLeft:eye,lashes:eye,lashStyle:'none'})
  const parts=articulation(group,{head:{mirrorVertex:mirror}})
  t.after(()=>parts.dispose())
  const look=lookFor(set)
  const teeth=(options=look)=>{
    parts.update(head,options)
    return group.getObjectByName('Teeth')
  }
  assert.ok(!native(teeth()))
  await a.restore(set)
  const mesh=teeth()
  assert.ok(native(mesh)&&mesh.visible)
  assert.equal(teeth({...look}),mesh)
  assert.ok(!native(teeth({...look,textureOverrides:false})))
  assert.ok(native(teeth()))
  await a.restore({attachments:{}})
  assert.ok(!native(teeth()))
})
