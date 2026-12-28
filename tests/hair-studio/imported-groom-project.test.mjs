import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {build} from 'esbuild'
import {strFromU8,unzipSync} from 'fflate'
import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {groomSlots,groomExportMessage,checkedGrooms,removeGroom,groomExportBlock,hairCovered} from '../../src/hair-studio/groom/project.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {cameraTools} from '../../src/studio/view.js'
import {encodeGroom} from '../../src/hair-studio/groom/format.js'
import {encodeSkin,decodeSkin} from '../../src/hair-studio/groom/skin.js'
import {HEAD} from '../../src/head/archive.js'
import {importedGrooms} from '../../src/hair-studio/groom/index.js'
import {settings as groomSettings} from '../../src/hair-studio/curves.js'
import {restoreTab} from '../../src/app/reset.js'
import {reviewBounds} from '../../src/automation/review-render.js'
import {apparelBindings} from '../../src/wizard/apparel-binding.js'
import {epicExportBlock} from '../../src/metahuman/epic.js'

// Bundle one source module with named stand-ins for the modules that need a
// browser or private character data.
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
const names=list=>list.split(' ').map(n=>'export const '+n+'=(...a)=>globalThis.stub?.("'+n+'",...a)').join('\n')

const file=(name,digit='a')=>({id:digit.repeat(64),name})
const all=()=>({groomHair:file('hair.hgr','1'),groomBrows:file('brows.hgr','2'),groomLashes:file('lashes.hgr','3')})
const settings=()=>({hair:{width:150,color:'#112233'},brows:{width:10},lashes:{color:null}})

test('settings are checked, copied and kept only beside their file',()=>{
  assert.deepEqual(checkedGrooms(settings(),all()),settings())
  assert.deepEqual(checkedGrooms(settings(),{groomBrows:file('b')}),{brows:{width:10}})
  for(const empty of [undefined,null,{},settings()])assert.equal(checkedGrooms(empty,{}),undefined)
  for(const bad of [false,[],'x',{beard:{}},{hair:null},{hair:{gloss:50}},{hair:{width:9}},{hair:{width:301}},
    {hair:{width:'100'}},{hair:{color:'red'}},{hair:{color:1}},{hair:{constructor:1}}])
    assert.throws(()=>checkedGrooms(bad,all()),/Invalid imported groom settings/,JSON.stringify(bad))
})

const shading=()=>({roughness:[60,20],specular:[0,100],shadow:200})

test('shading settings keep their bounds and are copied',()=>{
  const source={hair:shading(),brows:{roughness:[5,100],shadow:0}}
  const copy=checkedGrooms(source,all())
  assert.deepEqual(copy,source)
  copy.hair.roughness[0]=30
  source.hair.specular[1]=40
  assert.deepEqual([source.hair.roughness,copy.hair.specular],[[60,20],[0,100]])
  const bad={
    roughness:[null,40,[40],[40,40,40],[4,40],[40,101],[NaN,40],['40',40],[,40],{0:40,1:40,length:2}],
    specular:[50,[50],[50,50,50],[-1,50],[50,101],[50,NaN],[50,Infinity]],
    shadow:[-1,201,NaN,'65',null,[65]]
  }
  for(const [key,values] of Object.entries(bad))for(const value of values)
    assert.throws(()=>checkedGrooms({hair:{[key]:value}},all()),/Invalid imported groom settings/,key+' '+value)
})

const panelNames='attr button div h icon info pressed readFile row select slider span tool'
const loadPanel=()=>load('src/hair-studio/groom/panel.js',{
  'ui.js':names(panelNames),
  'storage.js':names('saveAsset saveStrands'),
  'format.js':names('decodeGroom')+'\nexport const maxStrands=200000,maxPoints=1<<22'
})

// The panel with stand-ins for the page. It returns every button and control,
// and load takes a chosen file into the hair slot. view is the worn hair.
async function panel(state,next,view){
  const {importGroom,groomControls}=await loadPanel()
  const buttons=[],sliders=[],colors=[],shapes=[],watchers=[],edits=[],texts=[]
  const node=()=>({append(){},addEventListener(type,fn,capture){this[type]={fn,capture}}})
  globalThis.stub=(name,...a)=>{
    if(name==='button')buttons.push({label:a[0],click:a[1]})
    if(name==='slider'){
      const row=node()
      sliders.push(a[3])
      shapes.push({...a[1],read:a[2],write:a[3],row})
      return row
    }
    if(name==='attr'){
      if(a[1].type!=='color')return a[0]
      colors.push({});return colors.at(-1)
    }
    if(name==='info'||name==='span'){texts.push({...node(),text:a.join(' ')});return texts.at(-1)}
    if(name==='readFile')return Promise.resolve({name:'next.hgr',size:1,arrayBuffer:async()=>new ArrayBuffer(1)})
    if(name==='saveAsset')return Promise.resolve(next)
    return node()
  }
  const ctx={s:state,stage:{figure:{grooms:{view:()=>view?.()}}},focus(){},
    watch(fn){watchers.push(fn);fn()},
    edit:(fn,phase)=>{edits.push(phase);fn(ctx.s)},task:(label,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),
    replace:async value=>{ctx.s=value}}
  groomControls(ctx,'hair')
  return {ctx,buttons,sliders,colors,shapes,watchers,edits,texts,load:()=>importGroom(ctx,'hair')}
}

test('the tile which takes hair off is pressed when none is worn, the worn block removes the slot',async t=>{
  t.after(()=>delete globalThis.stub)
  const {noneTile,removeImported}=await loadPanel()
  const states=[],tiles=[]
  globalThis.stub=(name,...a)=>{
    if(name!=='pressed')return {}
    states.push(a[1])
    tiles.push({})
    return tiles.at(-1)
  }
  let removed=0
  noneTile('No hair',true,()=>removed++)
  noneTile('Default',false,()=>removed++)
  assert.deepEqual(states,[true,false])
  tiles[1].onclick()
  assert.equal(removed,1)
  // Default takes one slot off through a replacement, which Undo goes back from.
  const replaced=[]
  const ctx={s:{look:{grooms:settings()},attachments:all()},focus(){},task:(label,fn)=>fn(),
    snapshot:()=>structuredClone(ctx.s),replace:async(next,options)=>{replaced.push([ctx.s,options]);ctx.s=next}}
  await removeImported(ctx,'brows')
  assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair','groomLashes'])
  assert.deepEqual(Object.keys(ctx.s.look.grooms),['hair','lashes'])
  assert.deepEqual(replaced[0][0].attachments,all())
  assert.equal(replaced.length,1)
})

test('a brow or lash change shows the eyes, a hair change the head',async t=>{
  t.after(()=>delete globalThis.stub)
  const {importGroom,removeImported}=await loadPanel()
  globalThis.stub=name=>{
    if(name==='readFile')return Promise.resolve({name:'next.hgr',size:1,arrayBuffer:async()=>new ArrayBuffer(1)})
    if(name==='saveAsset')return Promise.resolve({id:'f'.repeat(64),name:'next.hgr'})
    return {}
  }
  const views=[]
  const ctx={s:{look:{},attachments:all()},focus:view=>views.push(view),task:(label,fn)=>fn(),
    snapshot:()=>structuredClone(ctx.s),replace:async next=>{ctx.s=next}}
  for(const slot of ['brows','lashes','hair']){
    await importGroom(ctx,slot)
    await removeImported(ctx,slot)
  }
  assert.deepEqual(views,['eyes','eyes','eyes','eyes','head','head'])
})

test('thickness and color edits keep the shading settings',async t=>{
  t.after(()=>delete globalThis.stub)
  const {ctx,sliders,colors}=await panel({look:{grooms:{hair:shading()}},attachments:all()})
  sliders[2](180,'commit')
  colors[0].value='#445566'
  colors[0].onchange()
  assert.deepEqual(ctx.s.look.grooms,{hair:{...shading(),width:180,color:'#445566'}})
})

test('another file in a slot drops its shading and keeps thickness and color',async t=>{
  t.after(()=>delete globalThis.stub)
  const importInto=async(grooms,item)=>{
    const {ctx,load}=await panel({look:{grooms},attachments:all()},item)
    await load()
    assert.deepEqual(ctx.s.attachments.groomHair,{...item,epic:true})
    return ctx.s.look
  }
  const brows={roughness:[30,30]},other=file('next.hgr','9')
  const kept={width:150,color:'#112233'}
  assert.deepEqual(await importInto({hair:{...kept,...shading()},brows},other),{grooms:{hair:kept,brows}})
  assert.deepEqual(await importInto({hair:shading(),brows},other),{grooms:{brows}})
  assert.deepEqual(await importInto({hair:shading()},other),{})
  // Length and density belong to the file as well.
  const shaped={length:60,density:150}
  assert.deepEqual(await importInto({hair:{...kept,...shaped}},other),{grooms:{hair:kept}})
  assert.deepEqual(await importInto({hair:shaped},other),{})
  // The same file keeps everything.
  assert.deepEqual(await importInto({hair:{...shaped,...shading()}},all().groomHair),
    {grooms:{hair:{...shaped,...shading()}}})
})

test('strands loaded from a file by hand are not exported',async t=>{
  t.after(()=>delete globalThis.stub)
  const {ctx,load}=await panel({look:{},attachments:{}},file('next.hgr','9'))
  assert.equal(epicExportBlock(ctx.s,'glb'),undefined)
  await load()
  assert.match(epicExportBlock(ctx.s,'glb'),/wears imported hair, brows or lashes/)
  // A file saved without the mark is refused as well, until it is removed.
  delete ctx.s.attachments.groomHair.epic
  assert.match(epicExportBlock(ctx.s,'glb'),/wears imported hair, brows or lashes/)
  delete ctx.s.attachments.groomHair
  assert.equal(epicExportBlock(ctx.s,'glb'),undefined)
})

test('length and density have their ranges, for hair only',()=>{
  for(const hair of [{length:20,density:50},{length:100,density:200},{length:62.5}])
    assert.deepEqual(checkedGrooms({hair},all()),{hair})
  for(const [key,values] of [['length',[19,101,NaN,'50',null]],['density',[49,201,Infinity,'100',null]]])
    for(const value of values)
      assert.throws(()=>checkedGrooms({hair:{[key]:value}},all()),/Invalid imported groom settings/,key+' '+value)
  for(const slot of ['brows','lashes'])for(const key of ['length','density'])
    assert.throws(()=>checkedGrooms({[slot]:{[key]:100}},all()),/Invalid imported groom settings/,slot+' '+key)
})

test('a drag of length or density writes nothing, and the release writes once',async t=>{
  t.after(()=>delete globalThis.stub)
  const {ctx,shapes,edits}=await panel({look:{},attachments:all()})
  const [length,density,thickness]=shapes
  assert.deepEqual(shapes.map(s=>s.label),['Length','Density','Thickness'])
  assert.deepEqual([length.min,length.max,density.min,density.max,length.unit,density.unit],[20,100,50,200,'%','%'])
  for(const [control,key] of [[length,'length'],[density,'density']]){
    edits.length=0
    control.write(80,'drag')
    control.write(70,'drag')
    assert.deepEqual([edits,control.read(),ctx.s.look.grooms?.hair?.[key]],[[],70,undefined])
    control.write(70,'end')
    assert.deepEqual([edits,control.read(),ctx.s.look.grooms.hair[key]],[['commit'],70,70])
    // The same value again is no edit, and neither is a drag back to it.
    control.write(70,'commit')
    control.write(90,'drag')
    control.write(70,'end')
    assert.deepEqual(edits,['commit'])
    control.write(100,'commit')
    assert.deepEqual([edits.length,ctx.s.look.grooms.hair[key]],[2,100])
    // A release after the project changed writes nothing.
    control.write(60,'drag')
    ctx.s=structuredClone(ctx.s)
    assert.equal(control.read(),100)
    control.write(60,'end')
    control.write(100,'end')
    assert.deepEqual([edits.length,control.read(),ctx.s.look.grooms.hair[key]],[2,100,100])
  }
  // Thickness follows the drag as before.
  edits.length=0
  thickness.write(150,'drag')
  assert.deepEqual(edits,['drag'])
})

test('a held arrow key is stopped on the track, not in the number field',async t=>{
  t.after(()=>delete globalThis.stub)
  const {shapes}=await panel({look:{},attachments:all()})
  for(const {row} of shapes.slice(0,2)){
    assert.equal(row.keydown.capture,true)
    const stopped=(key,type,repeat)=>{
      const calls=[]
      row.keydown.fn({key,repeat,target:{type},preventDefault:()=>calls.push(1),stopPropagation:()=>calls.push(2)})
      return calls.length===2
    }
    for(const key of ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown']){
      assert.equal(stopped(key,'range',true),true,key)
      assert.equal(stopped(key,'range',false),false,key)
      assert.equal(stopped(key,'number',true),false,key)
    }
    assert.equal(stopped('Tab','range',true),false)
  }
  assert.equal(shapes[2].row.keydown,undefined)
})

test('the strand count and the limit hint follow the worn hair',async t=>{
  t.after(()=>delete globalThis.stub)
  let groom={strands:1200}
  const {watchers,texts}=await panel({look:{},attachments:all()},undefined,()=>({groom}))
  const hint=texts.find(node=>node.text.startsWith('This hairstyle is close'))
  const count=texts.find(node=>node.textContent!==undefined)
  assert.deepEqual([count.textContent,hint.hidden],[(1200).toLocaleString(),true])
  groom={strands:2400,limited:true}
  for(const watch of watchers)watch()
  assert.deepEqual([count.textContent,hint.hidden],[(2400).toLocaleString(),false])
})

test('after a change and back to 100 the hair is built from the file again',async t=>{
  t.after(()=>delete globalThis.stub)
  const grooms=importedGrooms(new T.Group())
  t.after(grooms.dispose)
  grooms.attach('hair','a',strands())
  const source=grooms.view('hair').groom
  const {ctx,shapes}=await panel({look:{},attachments:all()})
  const drawn=()=>{
    grooms.update({shade:'studio',hairColor:'#523120',...ctx.s.look},{hair:true})
    return grooms.view('hair').groom
  }
  shapes[0].write(50,'commit')
  assert.notEqual(drawn(),source)
  shapes[0].write(100,'commit')
  assert.equal(drawn(),source)
  assert.deepEqual([source.share,source.seeds],[undefined,undefined])
})

test('removing a slot leaves the others and drops an empty record',()=>{
  const state={attachments:all(),look:{grooms:settings()}}
  removeGroom(state,'hair')
  assert.deepEqual(Object.keys(state.attachments),['groomBrows','groomLashes'])
  assert.deepEqual(Object.keys(state.look.grooms),['brows','lashes'])
  removeGroom(state,'brows');removeGroom(state,'lashes')
  assert.deepEqual(state,{attachments:{},look:{}})
  assert.deepEqual(Object.keys(groomSlots),['hair','brows','lashes'])
})

const saved=()=>({look:{hair:'bun'},head:{},attachments:{}})
const changed=()=>({look:{hair:'bun',grooms:settings()},head:{},attachments:all()})

test('each Hair reset restores only its own strands',()=>{
  const hair=changed()
  restoreTab(hair,saved(),'Hair','Hairstyle')
  assert.deepEqual(Object.keys(hair.attachments),['groomBrows','groomLashes'])
  assert.deepEqual(Object.keys(hair.look.grooms),['brows','lashes'])
  const facial=changed()
  restoreTab(facial,saved(),'Hair','Brows & lashes')
  assert.deepEqual(Object.keys(facial.attachments),['groomHair'])
  assert.deepEqual(facial.look.grooms,{hair:settings().hair})
  restoreTab(facial,saved(),'Hair','Hairstyle')
  assert.deepEqual(facial,saved())
  const back=saved()
  restoreTab(back,changed(),'Hair','Hairstyle')
  assert.deepEqual(back.attachments,{groomHair:all().groomHair})
  assert.deepEqual(back.look.grooms,{hair:settings().hair})
})

test('Style reset keeps imported strands',()=>{
  const s=changed()
  restoreTab(s,saved(),'Style')
  assert.deepEqual(s,changed())
})

test('a chosen hairstyle removes only the imported hair',async()=>{
  const {setHairStyle}=await load('src/hair-studio/library.js',{
    'preferences.js':names('preference pref setPref'),
    'export-terms.js':names('researchHair'),
    'storage.js':names('readHairLibrary saveHairstyle removeHairstyle updateHairstyle updateMarks readPresets readPresetLook savePreset updatePreset removePreset saveAsset listRecentHairstyles removeRecentHairstyle saveRecentHairstyle'),
    'ui.js':names('select choose section attr h div span info button tool titleRow row pressed icon'),
    'platform/hairstyles.js':names('validHairstyle hairstyleLimit'),
    'mannequin.js':names('hairThumbnail'),
    'groom/panel.js':names('animeNote catalogText catalogWords drawWornPicture groomControls groomEntries keepStrands libraryStrands noneTile pagedTiles pageSize strandPicture strandsShown'),
    'character-library.js':'export const hairPackages=[];'+names('installed readLibraryFile'),
    'looks.js':names('hairLook restoreLook strandLook')
  })
  const state={look:{grooms:settings()},attachments:all()}
  setHairStyle(state,{groom:groomSettings('lob'),color:'#523120',name:'Lob'})
  assert.equal(state.look.hair,'studio')
  assert.deepEqual(Object.keys(state.attachments),['groomBrows','groomLashes'])
  assert.deepEqual(Object.keys(state.look.grooms),['brows','lashes'])
})

const worn=(attachments,look={},engine='epic')=>({engine,attachments,look})
const geometry=['glb','obj','assembly','animation','game','voice']

test('only the facial hair curves stop for imported brows and lashes',()=>{
  for(const kind of [...geometry,'csv','maps','faceMaps','bodyState','faceState','templates'])
    assert.equal(groomExportBlock(worn(all()),kind),null,kind)
  assert.equal(groomExportBlock(worn({groomHair:file('h')}),'faceCurves'),null)
  for(const slot of ['groomBrows','groomLashes']){
    const attachments={[slot]:file('f')}
    assert.equal(groomExportBlock(worn(attachments,{showHair:false,head:'scarf'}),'faceCurves'),groomExportMessage)
    assert.equal(groomExportBlock(worn(attachments,{},'momentum'),'faceCurves'),null)
  }
  assert.equal(groomExportBlock(worn({}),'faceCurves'),null)
})

test('headwear and a visible beanie cover imported hair',()=>{
  const beanie=createGarment('beanie'),hidden={...createGarment('beanie'),visible:false}
  assert.equal(hairCovered({head:'scarf'}),true)
  assert.equal(hairCovered({head:'none'}),false)
  assert.equal(hairCovered({}),false)
  assert.equal(hairCovered({},[beanie]),true)
  assert.equal(hairCovered({},[hidden]),false)
  assert.equal(hairCovered({clothing:false,head:'scarf'},[beanie]),false)
  // A preview look carries the flag and may come without items.
  assert.equal(hairCovered({hairCover:beanie.regions.whole.fit}),true)
  assert.equal(hairCovered({clothing:false,hairCover:beanie.regions.whole.fit}),false)
})

test('the assistant removes imported hair with the hairstyle and keeps brows and lashes',async()=>{
  const {run}=await load('src/automation/groom.js',{
    'project-catalog.js':'export const projectStore=null',
    'preferences.js':names('preference'),
    'character-library.js':'export const hairPackages=[];'+names('installed'),
    'export-terms.js':names('researchHair'),
    'hair-studio/library.js':names('readPackageHair readHairFile setHairStyle'),
    'platform/hairstyles.js':names('validHairstyle'),
    'platform/web/projects.js':names('digest')
  })
  const ctx={
    s:{engine:'epic',look:{hair:'bun',hairColor:'#523120',grooms:settings()},attachments:all()},
    stage:{figure:{studio:{root:{visible:false}}}},
    snapshot:()=>structuredClone(ctx.s),
    task:(label,fn)=>fn(),
    replace:async next=>{ctx.s=next;return true}
  }
  const options={signal:new AbortController().signal,guard(){},progress(){}}
  const {current}=await run(ctx,'humanoit_list_hairstyles',{},options)
  await run(ctx,'humanoit_apply_hairstyle',{expected:current.revision,id:'none'},options)
  assert.equal(ctx.s.look.hair,'none')
  assert.deepEqual(ctx.s.attachments,{groomBrows:all().groomBrows,groomLashes:all().groomLashes})
  assert.deepEqual(ctx.s.look.grooms,{brows:settings().brows,lashes:settings().lashes})
})

test('a head close-up takes the long frame for visible imported hair',t=>{
  globalThis.cancelAnimationFrame=()=>{}
  globalThis.matchMedia=()=>({matches:true})
  const camera=new T.PerspectiveCamera(29,.6,.01,80),orbit=new OrbitControls(camera)
  // The move scales from the current distance, which must not be zero.
  camera.position.set(0,0,2)
  const native={visible:false},imported={visible:false}
  const stage={camera,orbit,model:{joints:[0,1.6,0]},padding:()=>.8,render(){},look:{groom:{cut:'cascade'}},
    figure:{body:{engine:'epic',jointNames:['head']},group:{position:new T.Vector3()},
      geometry:{boundingBox:new T.Box3(new T.Vector3(-.4,0,-.2),new T.Vector3(.4,1.8,.2))},
      studio:{root:native},grooms:{view:slot=>slot==='hair'?{mesh:imported}:undefined}}}
  const view=cameraTools(stage,{clientWidth:920,clientHeight:800})
  t.after(()=>{
    view.dispose()
    delete globalThis.cancelAnimationFrame
    delete globalThis.matchMedia
  })
  // Frame height in metres and the drop below the head close-up's aim.
  const frame=()=>{
    view.focus('head','front',false)
    return [orbit.getDistance()*2*Math.tan(camera.fov*Math.PI/360),1.6+.052-orbit.target.y]
  }
  const near=(size,drop)=>frame().forEach((v,i)=>assert.ok(Math.abs(v-[size,drop][i])<1e-9,v+' '+[size,drop][i]))
  near(.3/.6,0)
  imported.visible=true
  // A hidden native cascade does not lengthen the frame further.
  near(.37/.6,.053)
  native.visible=true
  near(.43/.6,.123)
})

// The head points which the portrait follower reads, on an empty head.
function headAnchor(){
  const anchor=new Float32Array(3*HEAD)
  for(const [i,point] of [[9958,[.05,1.6,0]],[15954,[-.05,1.6,0]],[2949,[0,1.7,0]],[2970,[0,1.55,0]]])
    anchor.set(point,3*i)
  return anchor
}

const loadRuntime=()=>load('src/app/runtime.js',{
    'face-recipe.js':names('setFaceIdentity'),
    'studio-presets.js':names('bodyPreset donorsFor'),
    'preview-styles.js':names('applyRecommendedFill copyPreviewStyle'),
    'identity-files.js':names('dnaKind readIdentity fingerprint'),
    'eye-accessories.js':names('prepareEyeSurfaces'),
    'makeup-material.js':names('prepareMakeup'),
    'eye-atlas.js':names('prepareLookEyes'),
    'clothing/atelier.js':names('addGarmentPreset'),
    'petite-fit.js':names('petiteCard'),
    'head/regions.js':names('hasRegions'),
    './models.js':names('calculate getEngine project presetsFor faceSettings'),
    'presets/epic.js':names('loadEpicPresets athleticFrame'),
    'epic/definition.js':names('athleticKey loadAthleticBody'),
    'studio/overrides.js':names('textureSlots'),
    './storage.js':names('normalizeProject getAsset saveAsset labelOf nativeProject'),
    'studio/stage.js':names('comparisonLook keepFrame')
  })

// A figure with a skin capture and a store, around the real restore.
async function skinEditor(t,attachments){
  const {bindRuntime}=await loadRuntime()
  const store=new Map(),events=[],anchor=headAnchor()
  let saved=0
  globalThis.stub=(name,a)=>{
    if(name==='getAsset'){
      events.push(['read',a[0]])
      return Promise.resolve(store.get(a)??'strands')
    }
    assert.equal(name,'saveAsset')
    const item=file('skin.hgsk',String(7+saved++))
    store.set(item.id,a)
    events.push(['save',item.id[0]])
    return Promise.resolve(item)
  }
  t.after(()=>delete globalThis.stub)
  const held=new Map(),grooms={id:slot=>held.get(slot),
    attach(slot,id){
      events.push(['attach',slot])
      if(id)held.set(slot,id)
      else held.delete(slot)
    },
    setSkin(id,positions){
      events.push(['skin',id?.[0]])
      this.skinId=id;this.positions=positions
    }}
  const ctx={s:{head:{},attachments},stage:{renderer:{capabilities:{maxTextureSize:8}},
    figure:{grooms,surface:{overrides:{restore:async()=>{events.push(['figure'])}}}}}}
  bindRuntime(ctx)
  ctx.body={anchor}
  ctx.fitIdentity=()=>{
    events.push(['fit'])
    return {positions:anchor.slice(),head:{anchor}}
  }
  const restore=async()=>{
    events.length=0
    await ctx.restoreAssets()
    return events
  }
  return {ctx,grooms,store,restore}
}

test('one reference skin is captured before the figure changes, and kept with the strands',async t=>{
  const {ctx,grooms,restore}=await skinEditor(t,{groomHair:file('h','1')})
  const record=ctx.s.attachments
  assert.deepEqual(await restore(),[['read','1'],['fit'],['save','7'],['figure'],['attach','hair'],['skin','7']])
  assert.equal(grooms.positions.length,3*HEAD)
  assert.equal(ctx.s.attachments.groomSkin.id[0],'7')
  assert.equal(record.groomSkin,undefined)
  // Another file in a slot keeps the skin.
  ctx.s.attachments={...ctx.s.attachments,groomHair:file('other','4')}
  assert.deepEqual(await restore(),[['read','4'],['figure'],['attach','hair']])
  assert.equal(ctx.s.attachments.groomSkin.id[0],'7')

  // Removing the last set removes the skin. A reset of Hair restores the set
  // and finds its skin again, past states without one.
  const before=structuredClone(ctx.s)
  ctx.undo=[{s:before},{s:{attachments:{}}}]
  ctx.s={head:{},attachments:{groomSkin:before.attachments.groomSkin}}
  assert.deepEqual(await restore(),[['figure'],['attach','hair'],['skin',undefined]])
  assert.deepEqual(ctx.s.attachments,{})
  ctx.s={head:{},attachments:{groomHair:file('other','4')}}
  assert.deepEqual(await restore(),[['read','4'],['read','7'],['figure'],['attach','hair'],['skin','7']])
  assert.deepEqual(ctx.s.attachments.groomSkin,before.attachments.groomSkin)
  // Another file, or the same file in another slot, has no earlier skin.
  ctx.s={head:{},attachments:{groomBrows:file('other','4')}}
  assert.ok((await restore()).some(([kind])=>kind==='fit'))
})

test('another skin reaches the same strands, and a damaged one stops the restore',async t=>{
  const {ctx,grooms,store,restore}=await skinEditor(t,{groomHair:file('h','1')})
  await restore()
  const moved=decodeSkin(store.get(ctx.s.attachments.groomSkin.id))
  moved[0]=.25
  store.set('b'.repeat(64),encodeSkin(moved))
  ctx.s.attachments={groomHair:file('h','1'),groomSkin:file('skin.hgsk','b')}
  assert.deepEqual(await restore(),[['read','b'],['figure'],['skin','b']])
  assert.equal(grooms.positions[0],.25)
  for(const [bytes,message] of [[new Uint8Array(20),/Invalid groom skin file/],
    [encodeSkin(new Float32Array(6)),/does not match this head/]]){
    store.set('c'.repeat(64),bytes)
    ctx.s.attachments={groomHair:file('h','5'),groomSkin:file('skin.hgsk','c')}
    await assert.rejects(restore(),message)
    assert.equal(grooms.id('hair'),'1'.repeat(64))
    assert.equal(grooms.skinId,'b'.repeat(64))
  }
})

test('asset restore reads every changed strand file before attaching any',async t=>{
  const {bindRuntime}=await load('src/app/runtime.js',{
    'face-recipe.js':names('setFaceIdentity'),
    'studio-presets.js':names('bodyPreset donorsFor'),
    'preview-styles.js':names('applyRecommendedFill copyPreviewStyle'),
    'identity-files.js':names('dnaKind readIdentity fingerprint'),
    'eye-accessories.js':names('prepareEyeSurfaces'),
    'makeup-material.js':names('prepareMakeup'),
    'eye-atlas.js':names('prepareLookEyes'),
    'clothing/atelier.js':names('addGarmentPreset'),
    'petite-fit.js':names('petiteCard'),
    'head/regions.js':names('hasRegions'),
    './models.js':names('calculate getEngine project presetsFor faceSettings'),
    'presets/epic.js':names('loadEpicPresets athleticFrame'),
    'epic/definition.js':names('athleticKey loadAthleticBody'),
    'studio/overrides.js':names('textureSlots'),
    './storage.js':names('normalizeProject getAsset saveAsset labelOf nativeProject'),
    'studio/stage.js':names('comparisonLook keepFrame')
  })
  const reads=[],attached=[],held=new Map()
  let broken
  globalThis.stub=(name,id)=>{
    if(name==='saveAsset')return Promise.resolve(file('skin.hgsk','e'))
    assert.equal(name,'getAsset')
    reads.push(id)
    // Fail after the other reads have finished.
    if(id===broken)return new Promise((done,fail)=>setTimeout(()=>fail(Error('unreadable')),10))
    return Promise.resolve('bytes '+id)
  }
  t.after(()=>delete globalThis.stub)
  // The settings of each slot reach attach, as the fourth argument.
  const given={}
  const grooms={id:slot=>held.get(slot),attach(slot,id,bytes,settings){
    attached.push([slot,id,bytes])
    given[slot]=settings
    if(id)held.set(slot,id)
    else held.delete(slot)
  },setSkin(id){this.skinId=id}}
  const ctx={s:{attachments:all()},stage:{renderer:{capabilities:{maxTextureSize:8}},
    figure:{grooms,surface:{overrides:{restore:async()=>{}}}}}}
  bindRuntime(ctx)
  const anchor=headAnchor()
  ctx.body={anchor}
  ctx.fitIdentity=()=>({positions:anchor.slice(),head:{anchor}})
  const restore=async()=>{
    reads.length=attached.length=0
    await ctx.restoreAssets()
  }
  const id=digit=>digit.repeat(64),read=digit=>[id(digit),'bytes '+id(digit)]
  await restore()
  assert.deepEqual(attached,[['hair',...read('1')],['brows',...read('2')],['lashes',...read('3')]])
  assert.deepEqual(given,{hair:undefined,brows:undefined,lashes:undefined})
  ctx.s.attachments.groomHair=file('other.hgr','4')
  ctx.s.look={grooms:{hair:{length:60,density:150}}}
  await restore()
  assert.deepEqual(reads,[id('4')])
  assert.deepEqual(attached,[['hair',...read('4')]])
  assert.deepEqual(given.hair,{length:60,density:150})
  delete ctx.s.attachments.groomBrows
  await restore()
  assert.deepEqual(reads,[])
  assert.deepEqual(attached,[['brows',undefined,null]])
  await restore()
  assert.deepEqual([reads,attached],[[],[]])
  ctx.s.attachments={groomHair:file('a.hgr','5'),groomLashes:file('b.hgr','6')}
  broken=id('6')
  await assert.rejects(restore(),/unreadable/)
  assert.deepEqual(reads,[id('5'),id('6')])
  assert.deepEqual(attached,[])
  assert.deepEqual([...held],[['hair',id('4')],['lashes',id('3')]])
})

test('the editor refuses before any export notice',async t=>{
  const {exportAsset}=await load('src/app/export.js',{
    'package-writer.js':names('editableFace isCharacterFile writeCharacterFile writeRecords'),
    'export-source.js':names('characterNotice usesCharacterPackage'),
    'epic/export-terms.js':'export const epicExportNotice=[]',
    'hair-studio/export-terms.js':names('confirmHairExport exportGroom includeHairNotice'),
    './download.js':names('confirmExport'),
    'rig/schema.js':names('isRigged'),
    'bone-names.js':'export const boneNames={}',
    'preferences.js':names('preference'),
    'ui.js':names('download slug'),
    'storage.js':names('assemblyProjectFiles'),
    'photo.js':names('capture'),
    'compatibility.js':names('hasConversion'),
    'measurement-report.js':names('measurementRows'),
    'face-capabilities.js':names('faceCapabilities')
  })
  const calls=[]
  globalThis.stub=name=>{calls.push(name);return name==='confirmHairExport'?false:undefined}
  t.after(()=>delete globalThis.stub)
  await assert.rejects(exportAsset({s:worn(all())},'faceCurves'),{message:groomExportMessage})
  // Only the format check and the bone name preference run first.
  assert.deepEqual(calls.filter(n=>n!=='preference'&&n!=='isCharacterFile'),[])
  for(const kind of ['glb','obj','assembly','animation','game'])
    await assert.rejects(exportAsset({s:worn(all())},kind),/wears imported hair, brows or lashes/,kind)
  assert.ok(!calls.includes('confirmHairExport'))
  for(const kind of ['glb','obj','assembly','animation','game'])
    assert.equal(await exportAsset({s:worn({})},kind),false,kind)
  assert.ok(calls.includes('confirmHairExport'))
})

const exportModules={
  'package-writer.js':names('editableFace isCharacterFile writeCharacterFile writeRecords'),
  'export-source.js':names('characterNotice usesCharacterPackage'),
  'epic/export-terms.js':'export const epicExportNotice=[];'+names('createExportConsent'),
  'hair-studio/export-terms.js':names('confirmHairExport exportGroom includeHairNotice hairExportConsent'),
  'rig/schema.js':names('isRigged'),
  'bone-names.js':'export const boneNames={}',
  'preferences.js':names('preference'),
  'ui.js':names('download slug'),
  'storage.js':names('assemblyProjectFiles'),
  'photo.js':names('capture'),
  'compatibility.js':names('hasConversion'),
  'measurement-report.js':names('measurementRows'),
  'face-capabilities.js':names('faceCapabilities'),
  'rig-export.js':names('glb'),
  'face-curves.js':names('faceCurveFiles')
}

test('both export paths tell the hair terms about imported hair',async t=>{
  const asked=[]
  globalThis.stub=(name,...args)=>{
    if(name==='createExportConsent')return Object.assign(()=>true,{accepted:()=>true})
    if(name==='exportGroom')asked.push([args[2],args[3]])
    return name==='confirmHairExport'?false:undefined
  }
  t.after(()=>delete globalThis.stub)
  const {exportAsset}=await load('src/app/export.js',{...exportModules,'./download.js':names('confirmExport')})
  const {pendingExportTerms}=await load('src/app/download.js',exportModules)
  for(const [attachments,imported] of [[all(),true],[{groomBrows:file('b')},false],[undefined,false]]){
    asked.length=0
    const ctx={s:{engine:'epic',look:{},attachments}}
    // Imported strands stop the export itself before the hair terms.
    if(attachments)await assert.rejects(exportAsset(ctx,'game'),/wears imported hair, brows or lashes/)
    else await exportAsset(ctx,'game')
    pendingExportTerms(ctx,'animation')
    assert.deepEqual(asked,[...(attachments?[]:[['game',imported]]),['animation',imported]])
  }
})

test('the assembly guide says that the curves lack imported brows and lashes',async t=>{
  globalThis.stub=name=>({
    glb:Uint8Array.of(1),
    writeRecords:{body:Uint8Array.of(1),face:Uint8Array.of(1)},
    assemblyProjectFiles:{},
    faceCurveFiles:{'groom.abc':Uint8Array.of(1)},
    measurementRows:[],
    faceCapabilities:{},
    capture:{arrayBuffer:async()=>new ArrayBuffer(1)},
    slug:'fixture'
  })[name]
  t.after(()=>delete globalThis.stub)
  const {packAssembly}=await load('src/app/export.js',{...exportModules,'./download.js':names('confirmExport')})
  const line='FaceHair/ does not contain the imported brows and lashes. They are in the GLB files only.'
  const guide=async(attachments,look={})=>{
    const s={name:'Fixture',engine:'epic',attachments,look:{faceFidelity:true,clothing:false,...look}}
    const ctx={s,snapshot:()=>({look:{}}),runtime:{},stage:{figure:{}}}
    const files=unzipSync((await packAssembly(ctx)).archive)
    return [strFromU8(files['README.txt']).split('\n').includes(line),!!files['FaceHair/character/groom.abc']]
  }
  for(const attachments of [all(),{groomBrows:file('b')},{groomLashes:file('l')}])
    assert.deepEqual(await guide(attachments),[true,true])
  // Imported hair alone leaves the curves complete, and the illustrated face
  // shows no imported sets.
  assert.deepEqual(await guide({groomHair:file('h')}),[false,true])
  assert.deepEqual(await guide({}),[false,true])
  assert.deepEqual(await guide(all(),{renderStyle:'anime',animeFace:true}),[false,true])
  // Without curves the folder is not written.
  assert.deepEqual(await guide(all(),{fiberOutput:'none'}),[false,false])
})

test('the assistant refuses imported strands and exports without them',async t=>{
  const {run}=await load('src/automation/files.js',{
    'project-catalog.js':'export const projectStore={id:"root"}',
    'download.js':names('pendingExportTerms'),
    'rig/modes.js':'export const isRigged=()=>false',
    'project-file.js':names('validAsset')
  })
  const calls=[]
  globalThis.stub=name=>{calls.push(name);return []}
  t.after(()=>delete globalThis.stub)
  const ctx={s:worn(all()),origin:{},task:async()=>({file:'a.glb'})}
  const send=()=>run(ctx,'humanoit_export',{preset:'rigged'},{signal:new AbortController().signal,progress(){}})
  await assert.rejects(send(),/wears imported hair, brows or lashes/)
  assert.deepEqual(calls,[])
  ctx.s=worn({})
  assert.deepEqual(await send(),{file:'a.glb'})
  assert.deepEqual(calls,['pendingExportTerms'])
})

// The hash was taken from the module before imported strands existed.
test('the apparel fingerprint changes only when strands are present',async()=>{
  const stamp=async(attachments,grooms)=>{
    const s={engine:'epic',preset:'neutral',attachments,
      look:{clothing:false,hair:'bun',hairColor:'#523120',...(grooms&&{grooms})},wardrobe:{items:[]}}
    const binding=apparelBindings({s},{previews:{outputs:{'dressed-front':'f','dressed-side':'s'}}})
    return (await binding({id:'clothing'})).stamp
  }
  const plain=await stamp({})
  assert.equal(plain,'3230d867cb0a57b23fc66f7046f251850d05c5521ba4bf153c9bcfcfe1cc3547')
  const hair=await stamp({groomHair:file('h')})
  assert.notEqual(hair,plain)
  assert.notEqual(await stamp({groomHair:file('h','b')}),hair)
  assert.notEqual(await stamp({groomHair:file('h')},{hair:{width:120}}),hair)
})

const strands=()=>encodeGroom({offsets:Uint32Array.of(0,2),positions:Float32Array.of(0,1.7,0,.3,2.4,.1),
  radii:Float32Array.of(.0001,.0001),group:Uint16Array.of(0)})

test('review framing includes visible imported hair',t=>{
  const group=new T.Group(),portrait=new T.Group()
  group.add(portrait)
  const grooms=importedGrooms(portrait)
  t.after(()=>grooms.dispose())
  grooms.attach('hair','1'.repeat(64),strands())
  const figure={group,portrait:{group:portrait},grooms}
  for(const hair of [true,false]){
    grooms.update({shade:'studio',hairColor:'#523120'},{hair})
    group.updateMatrixWorld()
    for(const node of ['hair','clothing'])assert.equal(reviewBounds(figure,node).max.y>2.39,hair,node)
    assert.ok(reviewBounds(figure,'head').isEmpty())
  }
})

test('a saved project keeps the strands, their settings and their hashes',async()=>{
  const rows=new Map()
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
  const fixture=()=>({preset:'neutral',engine:'epic',name:'Fixture',look:{hair:'bun'},attachments:{}})
  assert.equal(Object.hasOwn(normalizeProject(fixture()).look,'grooms'),false)
  const orphan=fixture()
  orphan.look.grooms={hair:{width:120}}
  assert.equal(Object.hasOwn(normalizeProject(orphan).look,'grooms'),false)
  assert.throws(()=>normalizeProject({...fixture(),look:{grooms:{hair:{gloss:1}}}}),/groom settings/)
  const bytes=strands(),state=fixture()
  state.attachments.groomHair=await saveAsset(bytes,'hair.hgr')
  // The reference skin travels with the project, and it has no settings.
  const skin=encodeSkin(Float32Array.of(0,1.6,0))
  state.attachments.groomSkin=await saveAsset(skin,'skin.hgsk')
  state.look.grooms={hair:{width:120,color:'#112233',length:60,density:150,...shading()}}
  const id=createHash('sha256').update(bytes).digest('hex')
  assert.deepEqual(state.attachments.groomHair,{id,name:'hair.hgr'})
  const skinId=state.attachments.groomSkin.id
  const archive=await bundle(normalizeProject(state))
  rows.clear()
  const copy=await readProject(archive)
  assert.deepEqual(copy.attachments,state.attachments)
  assert.deepEqual(copy.look.grooms,state.look.grooms)
  assert.deepEqual(new Uint8Array(rows.get(id)),bytes)
  assert.deepEqual(new Uint8Array(rows.get(skinId)),skin)
})
