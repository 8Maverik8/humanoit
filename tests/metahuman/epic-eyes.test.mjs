// The eyes from the shared assets of the user's Unreal. Every material, texture,
// mesh and number here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {unzlibSync} from 'fflate'
import {atlasSize,eyeLayout,eyeTextures,eyeValues,materialItem} from '../../src/metahuman/epic-eyes.js'
import {eyeReset} from '../../src/portrait/creator-eyes.js'
import {readLook} from '../../src/app/metahuman-look.js'
import {prepareMetaHumanProject} from '../../src/app/metahuman-import.js'
import {createReader} from '../../src/metahuman/worker.js'
import {buildMetaHumanProject} from '../../src/metahuman/project.js'
import {checkedMaterialSet} from '../../src/studio/material-slots.js'
import {checkedSource} from '../../src/metahuman/source.js'
import {checkedReport} from '../../src/metahuman/report.js'
import {graph} from '../../src/portrait/eye-graph.js'
import {diameter,irisCentre} from '../../src/portrait/iris.js'
import {vertices,bones} from '../../src/state/binary.js'
import {asset,character,body5,face,png,decompress,rawHash,textureAsset,object,color,float,struct,list,nameValue,
  enumValue} from './fixture.mjs'

const mount='/MetaHumanCharacter/'
const eyeFolder='Lookdev_UHM/Eye/Materials/'
const ref=name=>object(mount+name+'.'+name.slice(name.lastIndexOf('/')+1))
const info=name=>struct('MaterialParameterInfo',{Name:nameValue(name)})
const set=(name,property)=>struct('ParameterValue',{ParameterInfo:info(name),ParameterValue:property})
const stem=path=>path.slice(path.lastIndexOf('/')+1)
const instance=(path,parent,scalars={},vectors={})=>asset({exports:[{cls:'MaterialInstanceConstant',name:stem(path),
  props:{Parent:ref(parent),
    ScalarParameterValues:list(Object.entries(scalars).map(([name,value])=>set(name,float(value)))),
    VectorParameterValues:list(Object.entries(vectors).map(([name,value])=>set(name,color(...value))))}}]})
const parameter=(kind,name,value)=>({cls:'MaterialExpression'+kind+'Parameter',name:kind+'_'+name.replace(/ /g,''),
  props:{ParameterName:nameValue(name),DefaultValue:value}})
const master=(path,expressions)=>asset({exports:[{cls:'Material',name:stem(path),props:{}},...expressions]})

const shellMaster=eyeFolder+'M_eye_occlusion_unified',tearMaster=eyeFolder+'M_eye_lacrimal_fluid_unified'
const numbers={'Iris Color Hue Variation':.125,'Iris Color Value Variation':.25,'Pupil Feather Softness':.5}
const shade={'Iris Shadow Details Color':[.0625,.375,.75]}
const materials=(changes={})=>({
  'Materials/M_Test':master('Materials/M_Test',[
    ...Object.keys(numbers).map(name=>parameter('Scalar',name,float(.9))),
    parameter('Vector','Iris Shadow Details Color',color(.9,.9,.9))]),
  'Materials/MI_Eye_Left_MHC':instance('Materials/MI_Eye_Left_MHC','Materials/M_Test',numbers,shade),
  'Materials/MI_Eye_Right_MHC':instance('Materials/MI_Eye_Right_MHC','Materials/M_Test',numbers,shade),
  [shellMaster]:master(shellMaster,[parameter('Scalar','ShadowMultiply',float(.9)),
    parameter('Scalar','Blur Size',float(.9)),parameter('Vector','ShadowTint',color(.9,.9,.9))]),
  [eyeFolder+'MI_eye_occlusion_unified']:instance(eyeFolder+'MI_eye_occlusion_unified',shellMaster,
    {ShadowMultiply:.375,'Not Drawn':1},{ShadowTint:[.25,.5,.75,1]}),
  [tearMaster]:master(tearMaster,[parameter('Scalar','Opacity',float(.9)),parameter('Scalar','Metallic',float(.9))]),
  [eyeFolder+'MI_eye_lacrimal_fluid_unified']:instance(eyeFolder+'MI_eye_lacrimal_fluid_unified',tearMaster,
    {Opacity:.0625,Metallic:.5}),
  ...changes
})

// Textures: a small gradient, the normal map with 16 bits.
const pixels=(size,bytes)=>Uint8Array.from({length:size*size*bytes},(_,i)=>(i*7+3)%251)
const textureFile=(format,size=64)=>textureAsset({width:size,height:size,format,
  stored:pixels(size,format==='TSF_RGBA16'?8:4)})
const iris=letter=>({['t_iris_'+letter+'_m']:textureFile('TSF_BGRA8',1024),['t_iris_'+letter+'_n']:textureFile('TSF_RGBA16')})
const textures=()=>({...iris('c'),t_iris_color_picker:textureFile('TSF_BGRA8'),
  t_eyesclera_d:textureFile('TSF_BGRA8'),t_veins_d:textureFile('TSF_BGRA8')})

// The folder of the user: the catalogue of the test and what is in the files.
function folder({material=materials(),texture=textures(),mark='file',status,defaults,failing={}}={}){
  const files=[...Object.keys(materials()).map(name=>({id:stem(name).toLowerCase(),name:name+'.uasset'})),
    ...Object.keys({...textures(),...iris('a'),...texture}).map(id=>({id,name:'Textures/Map.uasset',
      payload:'0'.repeat(40),format:'TSF_BGRA8',width:0,height:0}))]
  const contents={...Object.fromEntries(Object.entries(material).map(([name,bytes])=>[stem(name).toLowerCase(),bytes])),
    ...texture}
  const asked=[]
  return {asked,files,
    status:async()=>status??{state:'installed',classDefaults:!!defaults},
    defaults:async()=>defaults(),
    file:async id=>{
      asked.push(id)
      if(failing[id])throw failing[id]
      const bytes=contents[id]
      return bytes&&{bytes:bytes.slice(),checked:id.startsWith('t_')&&mark!=='file'?false:mark==='file'&&'file'}
    }}
}

// A Worker which runs the reader on this thread.
function worker(log){
  const w={terminate(){w.terminated=true}}
  const handle=createReader((message,transfer)=>{
    const data=structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
  },{hash:rawHash})
  w.postMessage=(message,transfer)=>{
    log.push(message.textures?'textures '+message.textures.map(item=>item.id).join():message.file?'package':'reply')
    const data=message.file?message:structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>handle(data))
  }
  return w
}

const eye=(pattern='Iris003',size=.165)=>struct('MetaHumanCharacterEyeProperties',{
  Iris:struct('MetaHumanCharacterEyeIrisProperties',pattern?{IrisPattern:enumValue('EMetaHumanCharacterEyesIrisPattern',
    'EMetaHumanCharacterEyesIrisPattern::'+pattern)}:{}),
  Cornea:struct('MetaHumanCharacterEyeCorneaProperties',{Size:float(size)})})
const eyesSettings=(left=eye(),right=eye())=>({EyesSettings:struct('MetaHumanCharacterEyesSettings',
  {EyeLeft:left,EyeRight:right})})
const look=(source,{settings=eyesSettings()}={})=>{
  const log=[]
  return readLook({settings:settings.EyesSettings?plainSettings(settings):settings,
    deps:{...source,decompress,createWorker:()=>worker(log)}}).then(result=>({...result,log}))
}
// The settings as the reader gives them.
const side=(pattern='Iris003',size=.165)=>({Iris:pattern?{IrisPattern:'EAnyEnum::'+pattern}:{},Cornea:{Size:size}})
const plainSettings=()=>({EyesSettings:{EyeLeft:side(),EyeRight:side()}})
const given=(source,left=side(),right=side())=>{
  const log=[]
  return readLook({settings:{EyesSettings:{EyeLeft:left,EyeRight:right}},
    deps:{...source,decompress,createWorker:()=>worker(log)}}).then(result=>
    // This folder has no teeth and no skin, those groups have their own tests.
    ({...result,rows:result.rows.filter(row=>row.part!=='teeth'&&row.part!=='skin material'),log}))
}

// Two made up eye meshes: a disc with a pole in front and one at the back.
function surface(x){
  const points=new Float32Array(3*770),index=[]
  for(let i=2;i<770;i++){
    const a=i*2.399,r=.012*Math.sqrt((i-2)/768)
    points.set([x+r*Math.cos(a),r*Math.sin(a),Math.sqrt(Math.max(0,.012**2-r*r))],3*i)
  }
  points.set([x,0,.012],0)
  points.set([x,0,-.012],3)
  for(let k=0;k<20;k++)index.push(0,2+k,3+k,1,700+k,701+k)
  return {points,index:Uint16Array.from(index)}
}
const surfaces=()=>({right:surface(-.032),left:surface(.032)})
const decoded=text=>{
  const bytes=Uint8Array.from(atob(text.join('')),c=>c.charCodeAt(0)),view=new DataView(bytes.buffer)
  return Array.from({length:bytes.length/4},(_,i)=>view.getFloat32(4*i,true))
}

test('each iris pattern names its own two maps and the three shared ones',()=>{
  assert.deepEqual(eyeTextures('Iris001'),{palette:'t_iris_color_picker',mask:'t_iris_a_m',normal:'t_iris_a_n',
    sclera:'t_eyesclera_d',veins:'t_veins_d'})
  assert.equal(eyeTextures('Iris009').mask,'t_iris_i_m')
  for(const bad of ['Iris010','Iris000',undefined])assert.throws(()=>eyeTextures(bad),/Unknown iris pattern/)
})

test('the atlas keeps the texels of the iris mask, for the smaller cornea',()=>{
  const needed=cornea=>64*Math.ceil(1024*diameter*.165/(12.08*cornea)/64)
  assert.equal(atlasSize(1024,[.165,.165]),needed(.165))
  assert.equal(atlasSize(1024,[.2,.15]),needed(.15))
  assert.equal(atlasSize(64,[.165,.165]),768)
  assert.equal(atlasSize(8192,[.165,.165]),4096)
})

test('the layout puts the iris centre on the pole in front',()=>{
  const layout=eyeLayout(surfaces())
  for(const [name,sign] of [['right',-1],['left',1]]){
    assert(layout[name].every(piece=>piece.length<=2048))
    const uv=decoded(layout[name])
    assert.equal(uv.length,2*770)
    assert(uv.every(v=>v>=0&&v<=1))
    const centre=irisCentre(sign)
    for(const k of [0,1])assert(Math.abs(uv[k]-(.5+centre[k]/diameter))<1e-6,name)
  }
  assert.notDeepEqual(layout.right,layout.left)
  assert.throws(()=>eyeLayout({...surfaces(),left:{points:new Float32Array(9),index:[0,1,2]}}),/eye mesh/)
})

test('the layout does not lose precision high above the origin',()=>{
  const near=surfaces(),high=surfaces()
  for(const eye of Object.values(high))for(let i=1;i<eye.points.length;i+=3)eye.points[i]+=1.5
  const [a,b]=[eyeLayout(near),eyeLayout(high)]
  for(const name of ['right','left']){
    const other=decoded(b[name])
    // The 32 bit points themselves are coarser up there, by under .002 mm.
    assert(Math.max(...decoded(a[name]).map((v,i)=>Math.abs(v-other[i])))<5e-6,name)
  }
})

test('only values which the editor takes are read from the eye material',()=>{
  const material=(changes={})=>({scalar:name=>({value:{...numbers,...changes}[name]}),
    vector:()=>({value:changes.shade??{R:.1,G:.2,B:.3,A:1}})})
  assert.deepEqual(eyeValues(material()),{variation:[.125,.25],shade:[.1,.2,.3],softness:.5})
  for(const [changes,reason] of [[{'Iris Color Hue Variation':2},/Hue Variation/],
    [{'Pupil Feather Softness':0},/Softness/],[{'Iris Color Value Variation':undefined},/has no value/],
    [{shade:{R:2,G:0,B:0}},/Shadow/]])assert.throws(()=>eyeValues(material(changes)),reason)
})

test('an eye shell keeps what the instance sets and Humanoit draws',()=>{
  const found={ShadowMultiply:{value:.5,default:false},'Blur Size':{value:.9,default:true},
    Metallic:{value:1,default:false},ShadowTint:{value:{R:1,G:.5,B:.25,A:1},default:false}}
  const material={chain:['a/MI_x.uasset',shellMaster+'.uasset'],scalar:name=>found[name],vector:name=>found[name]}
  const item=materialItem('EyeShell',material,'a/MI_x.uasset')
  assert.deepEqual(item.source,{asset:'MI_x',parent:mount+shellMaster+'.M_eye_occlusion_unified',
    parameters:{ShadowMultiply:.5,ShadowTint:[1,.5,.25,1]},textures:{}})
  assert.ok(item.graph&&Object.hasOwn(graph.shell,'ShadowTint'))
  assert.throws(()=>materialItem('LacrimalFluid',material,'a/MI_x.uasset'),/not the one expected/)
})

test('the eyes are read as one group, each file once and each texture alone',async()=>{
  const source=folder()
  const {eyes,rows,log}=await given(source)
  assert.deepEqual(rows,[])
  assert.equal(eyes.pattern,'Iris003')
  assert.deepEqual(eyes.values,{variation:[.125,.25],shade:[.0625,.375,.75],softness:.5})
  assert.deepEqual(eyes.items.EyeShell.source.parameters,{ShadowMultiply:.375,ShadowTint:[.25,.5,.75,1]})
  assert.deepEqual(eyes.items.LacrimalFluid.source.parameters,{Opacity:.0625})
  assert.equal(eyes.checked,'file')
  assert.equal(new Set(source.asked).size,source.asked.length)
  assert.deepEqual(log.filter(entry=>entry.startsWith('textures')),['t_iris_color_picker','t_iris_c_m','t_iris_c_n',
    't_eyesclera_d','t_veins_d'].map(id=>'textures '+id))
  assert.deepEqual(Object.keys(eyes.textures),['palette','mask','normal','sclera','veins'])
  // The normal map keeps its 16 bits, without alpha.
  const bytes=eyes.textures.normal.bytes,view=new DataView(bytes.buffer)
  assert.deepEqual([view.getUint32(16),bytes[24],bytes[25]],[64,16,2])
  const idat=[]
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT')idat.push(...bytes.subarray(p+8,p+8+view.getUint32(p)))
  const row=unzlibSync(Uint8Array.from(idat)),raw=pixels(64,8)
  assert.equal(row.length,64*(64*6+1))
  // The first pixel: little-endian BGRA of 16 bits in, big-endian RGB out.
  assert.deepEqual(Array.from(row.subarray(1,7)),[raw[1],raw[0],raw[3],raw[2],raw[5],raw[4]])
})

test('how far the files were compared is said',async()=>{
  assert.equal((await given(folder({mark:'none'}))).eyes.checked,false)
  // The file differs, its pixels are those of the catalogue.
  const source=folder({mark:'pixels'})
  const first=await readSharedInfo()
  for(const file of source.files)if(file.id.startsWith('t_'))Object.assign(file,first[file.id])
  const inner=source.file
  source.file=async id=>{
    const found=await inner(id)
    return found&&{...found,checked:id.startsWith('t_')?false:'file'}
  }
  assert.equal((await given(source)).eyes.checked,'pixels')
})
// The pixel ids of the textures of the test, as the reader finds them.
async function readSharedInfo(){
  const {readSharedTexture}=await import('../../src/metahuman/texture.js')
  const out={}
  for(const [id,bytes] of Object.entries(textures())){
    const {payload,format,width,height}=await readSharedTexture(bytes,{name:'Map',decompress,hash:rawHash})
    out[id]={payload,format,width,height}
  }
  return out
}

test('anything missing or wrong leaves the eyes, with the reason',async()=>{
  const without=id=>{const all=textures();delete all[id];return folder({texture:all})}
  const cases=[
    [folder({status:{state:'missing'}}),/not installed/],
    [folder({status:{state:'companion'}}),/Companion is not connected/],
    [folder({status:{state:'update'}}),/Update Humanoit Companion/],
    [folder({status:{state:'folder'}}),/Connect its disk/],
    [without('t_veins_d'),/not in your MetaHuman folder/],
    [folder({material:materials({'Materials/MI_Eye_Right_MHC':undefined})}),/missing file Materials\/MI_Eye_Right_MHC/],
    [folder({failing:{t_iris_c_n:Error('Too many requests. Try again in a minute.')}}),/Too many requests/],
    [folder({texture:{...textures(),t_iris_c_m:textureFile('TSF_BGRA8').slice(0,-40)}}),/./]
  ]
  for(const [source,reason] of cases){
    const {eyes,rows}=await given(source)
    assert.equal(eyes,undefined)
    assert.equal(rows.length,1)
    assert.deepEqual([rows[0].part,rows[0].read,rows[0].use],['eyes','needs-epic','not-applied'])
    assert.match(rows[0].reason,reason)
  }
  // A folder which is missing only for some groups is still tried.
  assert.ok((await given(folder({status:{state:'incomplete'}}))).eyes)
})

// Every pattern with maps of its own size, so that they can be told apart.
const letters=[...'abcdefghi']
const everyIris=()=>({...textures(),...Object.fromEntries(letters.flatMap((letter,i)=>[
  ['t_iris_'+letter+'_m',textureFile('TSF_BGRA8',64+4*i)],['t_iris_'+letter+'_n',textureFile('TSF_RGBA16',64+4*i)]]))})
const chosen=eyeReset.Iris.IrisPattern
const letterOf=pattern=>letters[Number(pattern.slice(4))-1]
const irisAsked=source=>source.asked.filter(id=>id.startsWith('t_iris_')&&id!=='t_iris_color_picker')

test('each of the nine patterns takes its own two maps',async()=>{
  for(const [i,letter] of letters.entries()){
    const pattern='Iris00'+(i+1),source=folder({texture:everyIris()})
    const {eyes,rows}=await given(source,side(pattern),side(pattern))
    assert.deepEqual(rows,[])
    assert.equal(eyes.pattern,pattern)
    assert.deepEqual(irisAsked(source),['t_iris_'+letter+'_m','t_iris_'+letter+'_n'])
    assert.equal(eyes.textures.mask.width,64+4*i)
  }
})

test('an eye without a valid pattern still gets maps, of the other eye or of Humanoit\'s choice',async()=>{
  // A pattern which is not Humanoit's choice.
  const own=chosen==='Iris005'?'Iris006':'Iris005'
  for(const [left,right,pattern] of [[null,null,chosen],['Iris044','Iris044',chosen],
    [own,null,own],[null,own,own],['Iris044',own,own]]){
    const source=folder({texture:everyIris()}),out=await given(source,side(left),side(right))
    assert.equal(out.eyes.pattern,pattern,left+' '+right)
    assert.deepEqual(irisAsked(source),['m','n'].map(map=>'t_iris_'+letterOf(pattern)+'_'+map))
    // The report rows about the choice come from readEyes.
    assert.deepEqual(out.rows,[])
  }
})

test('a chosen pattern without its maps keeps the eyes of Humanoit, and an abort stops',async()=>{
  const all=everyIris()
  delete all['t_iris_'+letterOf(chosen)+'_m']
  const {eyes,rows}=await given(folder({texture:all}),side(null),side(null))
  assert.equal(eyes,undefined)
  assert.equal(rows.length,1)
  assert.match(rows[0].reason,/not in your MetaHuman folder/)
  const control=new AbortController(),source=folder({texture:everyIris()})
  source.file=async()=>{control.abort();throw Error('lost')}
  await assert.rejects(readLook({settings:{EyesSettings:{EyeLeft:side(null),EyeRight:side(null)}},
    signal:control.signal,deps:{...source,decompress}}),{name:'AbortError'})
})

test('different iris patterns and iris numbers are named',async()=>{
  const other=await given(folder(),side(),side('Iris001'))
  assert.equal(other.eyes.pattern,'Iris003')
  assert.match(other.rows[0].reason,/right eye shows Humanoit's pattern/)
  const right=instance('Materials/MI_Eye_Right_MHC','Materials/M_Test',{...numbers,'Pupil Feather Softness':.75},shade)
  const changed=await given(folder({material:materials({'Materials/MI_Eye_Right_MHC':right})}))
  assert.equal(changed.eyes.values.softness,.5)
  assert.match(changed.rows[0].reason,/iris numbers differ/)
  for(const settings of [{},{EyesSettings:3}]){
    const source=folder(),out=await readLook({settings,deps:source})
    assert.match(out.rows[0].reason,/no valid eye settings/)
    assert.deepEqual(source.asked,[])
  }
})

test('a wrong file of class defaults has its own row and does not stop the maps',async()=>{
  const {eyes,rows,defaults}=await given(folder({defaults:()=>{throw Error('class-defaults.json · the file is not JSON.')}}))
  assert.ok(eyes)
  assert.deepEqual(defaults,{})
  assert.deepEqual([rows[0].part,rows[0].source],['class defaults','class-defaults.json'])
  const fine=await given(folder({defaults:async()=>({eyes:{'Sclera.TransmissionSpread':.25}})}))
  assert.deepEqual(fine.defaults,{'Sclera.TransmissionSpread':.25})
})

test('only an abort stops the reading',async()=>{
  const control=new AbortController()
  const source=folder()
  source.file=async()=>{control.abort();throw Error('lost')}
  await assert.rejects(readLook({settings:plainSettings(),signal:control.signal,
    deps:{...source,decompress}}),{name:'AbortError'})
})

// The whole import. The character runtime, the store and the browser are not here.
const runtime={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4,eyeSurfaces:surfaces},native:{archiveRaw:gui=>gui.slice(0,1)},
  fitter:{fitter:{fromRaw:raw=>Float64Array.from(raw)}}}
const bodyState=changes=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools={
  project:key=>({key,name:'Untitled',attachments:{},head:{},look:{shade:'clay'},targets:{},solved:null,bodyDelta:0,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({}),canPlaceMaps:async()=>true
}
const hero=(props=eyesSettings())=>character({states:{body:body5(),face:face(1)},
  synthesized:{Normal:png(32,32),Cavity:png(32,32)},props})
const file=bytes=>({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer})
async function load(source,{props,build={},deps={}}={}){
  const saved=[],log=[]
  const out=await prepareMetaHumanProject(file(hero(props)),{decompress,deps:{
    createWorker:()=>worker(log),body:async()=>runtime,lookDeps:source,
    build:(read,{body,save,look})=>buildMetaHumanProject(read,{body,save,look,tools:{...tools,...build}}),
    save:async(bytes,name,meta)=>{
      const id=Buffer.from(rawHash(bytes)).toString('hex')
      saved.push({name,meta})
      return {id,name,...meta}
    },
    read:async()=>new Uint8Array(0),migrate:async()=>{},paintLayout:async()=>{},...deps}})
  return {...out,saved}
}
const rows=(report,part)=>report.rows.filter(row=>row.part===part)
const maps=['mapEyeMask','mapEyeNormal','mapEyePalette','mapEyeSclera','mapEyeVeins']

test('an import draws the eyes with the maps of the user and keeps its origin',async()=>{
  const {state,report}=await load(folder())
  for(const slot of maps){
    const attachment=state.attachments[slot]
    assert.deepEqual([attachment.chart,attachment.epic,!!attachment.source],
      ['petite-v1',true,slot==='mapEyeSclera'||slot==='mapEyeVeins'],slot)
  }
  const {eyeMaps,creatorMaterials}=state.look
  assert.equal(eyeMaps.pattern,'Iris003')
  assert.deepEqual(eyeMaps.ids,{palette:state.attachments.mapEyePalette.id,mask:state.attachments.mapEyeMask.id,
    normal:state.attachments.mapEyeNormal.id,sclera:state.attachments.mapEyeSclera.id,veins:state.attachments.mapEyeVeins.id})
  assert.equal(eyeMaps.size,atlasSize(1024,[.165,.165]))
  assert.deepEqual(eyeMaps.layout,eyeLayout(surfaces()))
  assert.deepEqual([state.look.textureOverrides,state.look.shade,state.look.eyeSource],[true,'studio','creator'])
  assert.deepEqual([creatorMaterials.enabled,creatorMaterials.inherit,creatorMaterials.lod,
    Object.keys(creatorMaterials.items)],[true,true,'LOD0',['EyeShell','LacrimalFluid']])
  const [eyes]=rows(report,'eyes')
  assert.deepEqual([eyes.read,eyes.use,eyes.source,eyes.deviation],
    ['read','applied','your Unreal Engine','checked 5.9 files'])
  assert.match(rows(report,'eye settings')[0].reason,/drawn with the maps of your Unreal Engine/)
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
  assert.deepEqual(state.metahumanSource,{version:1,engineVersion:state.metahumanSource.engineVersion,
    iris:{left:'Iris003',right:'Iris003'},slots:state.metahumanSource.slots,faceOverrides:false,
    absentEyes:state.metahumanSource.absentEyes,grooms:{},
    look:{eyes:{state:'applied',checked:'file'},mouth:{state:'not-applied',checked:false},
      skin:{state:'not-applied',checked:false}}})
  assert.equal(state.metahumanSource.slots.Normal,'synthesized')
  assert.ok(state.metahumanSource.absentEyes.includes('EyeLeft.Sclera.TransmissionSpread'))

  // What the project checks when it is opened again. The whole project is
  // opened by the editor, whose tables are not here.
  const written=JSON.parse(JSON.stringify(state))
  assert.deepEqual(checkedMaterialSet(written.look.creatorMaterials).items.EyeShell.source,
    creatorMaterials.items.EyeShell.source)
  assert.deepEqual(checkedSource(written.metahumanSource),state.metahumanSource)
})

test('an import without an iris pattern shows one of Humanoit\'s choice and records only the file',async()=>{
  const own=chosen==='Iris005'?'Iris006':'Iris005'
  for(const [left,right,pattern,recorded] of [[null,null,chosen,{}],['Iris044','Iris044',chosen,{}],
    [null,own,own,{right:own}],[own,null,own,{left:own}]]){
    const {state,report}=await load(folder({texture:everyIris()}),{props:eyesSettings(eye(left),eye(right))})
    assert.equal(state.look.eyeMaps.pattern,pattern,left+' '+right)
    const {EyeLeft,EyeRight}=state.look.creatorEyes
    assert.deepEqual([EyeLeft.Iris.IrisPattern,EyeRight.Iris.IrisPattern],[pattern,pattern])
    assert.deepEqual(state.metahumanSource.iris??{},recorded)
    assert.equal(rows(report,'eyes')[0].use,'applied')
    assert.ok(rows(report,'iris pattern').every(row=>row.reason.includes('Humanoit chose '+pattern+',')))
    assert.ok(rows(report,'iris pattern').length)
  }
})

test('the class defaults fill a number which the file leaves out',async()=>{
  const spread=state=>state.look.creatorEyes.EyeLeft.Sclera.TransmissionSpread
  const plain=await load(folder()),given=await load(folder({
    defaults:async()=>({eyes:{'Sclera.TransmissionSpread':.125,'Sclera.Unknown':1}})}))
  assert.notEqual(spread(plain.state),.125)
  assert.equal(spread(given.state),.125)
  assert.equal(given.state.look.creatorEyes.EyeRight.Sclera.TransmissionSpread,.125)
  const taken=rows(given.report,'eye settings').filter(row=>row.source==='class-defaults.json')
  assert.deepEqual(taken.map(row=>[row.read,row.use]),[['absent','applied'],['read','not-applied']])
  assert.match(taken[1].reason,/Sclera\.Unknown/)
  // What neither file holds is listed apart, under the replaced values.
  const replaced=report=>rows(report,'eye defaults').filter(row=>row.use==='replaced').map(row=>row.reason).join(' ')
  assert.match(replaced(plain.report),/class-defaults\.json .*Sclera\.TransmissionSpread/)
  assert.doesNotMatch(replaced(given.report),/Sclera\.TransmissionSpread/)
})

test('without the shared assets the import finishes with the eyes of Humanoit',async()=>{
  for(const source of [folder({status:{state:'missing'}}),folder({status:{state:'folder'}}),
    folder({texture:{}})]){
    const {state,report,saved}=await load(source)
    assert.ok(maps.every(slot=>!state.attachments[slot]))
    assert.equal(state.look.eyeMaps,undefined)
    assert.equal(state.look.creatorMaterials,undefined)
    assert.equal(state.look.eyeSource,'creator')
    assert.ok(saved.every(item=>!item.meta.epic))
    const [eyes]=rows(report,'eyes')
    assert.deepEqual([eyes.read,eyes.use],['needs-epic','not-applied'])
    assert.ok(eyes.reason&&eyes.reason!=='Meshes and textures are Epic assets. The file only has settings.')
    assert.match(rows(report,'eye settings')[0].reason,/Humanoit's own maps/)
    assert.equal(state.metahumanSource.look.eyes.state,'not-applied')
    assert.ok(state.attachments.metahumanCavityFace)
  }
})

test('a body without eye meshes keeps the eyes and names the reason',async()=>{
  const {state,report}=await load(folder(),{deps:{body:async()=>({...runtime,head:{reliefCount:4}})}})
  assert.equal(state.look.eyeMaps,undefined)
  assert.equal(rows(report,'eyes')[0].use,'not-applied')
})

test('the eyes do not depend on the layout of the skin maps',async()=>{
  const native={body:async()=>({...runtime,nativeOnly:true})}
  const cases={
    'no layout installed':{build:{canPlaceMaps:async()=>false},deps:native},
    'the maps cannot be moved':{deps:{...native,migrate:async()=>{throw Error('no memory')}}}
  }
  for(const [label,options] of Object.entries(cases)){
    const {state}=await load(folder(),options)
    assert.equal(state.attachments.mapFaceNormal,undefined,label)
    assert.ok(maps.every(slot=>state.attachments[slot]?.epic),label)
    assert.equal(state.look.textureOverrides,true,label)
    assert.ok(state.look.eyeMaps,label)
    assert.ok(state.attachments.metahumanCavityFace,label)
  }
  // On a native body the eye maps are stored at once, not held for the move.
  const moved=await load(folder(),{deps:native})
  assert.ok(maps.every(slot=>/^[0-9a-f]{64}$/.test(moved.state.attachments[slot].id)))
})
