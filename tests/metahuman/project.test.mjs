import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {unzlibSync} from 'fflate'
import {readMetaHumanProject,buildMetaHumanProject} from '../../src/metahuman/project.js'
import {readBodyState,readFaceState,writeBodyState,writeFaceState,vertices,bones} from '../../src/state/binary.js'
import {checkedPair} from '../../src/portrait/creator-eyes.js'
import {int,float,bool,struct,list,object,enumValue,nameValue,character,body5,face,png,path,decompress} from './fixture.mjs'

// The character runtime is not loaded here. These stand in for it.
const body={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:gui=>gui.slice(0,1)},fitter:{fitter:{fromRaw:raw=>Float64Array.from(raw)}}}
const bodyState=(changes={})=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools=(changes={})=>({
  project:key=>({key,name:'Untitled',attachments:{},head:{},look:{shade:'clay',mapFaceDetail:50},targets:{},solved:null,
    bodyDelta:0,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta:.5,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:(b,{targets})=>({0:targets.Height}),
  canPlaceMaps:async()=>true,...changes
})
function store(){
  const files=new Map()
  return {files,save:async(bytes,name,meta)=>{
    const id=createHash('sha256').update(bytes).digest('hex')
    files.set(id,bytes)
    return {id,name,...meta}
  }}
}
async function build(bytes,{change,clone=false,...options}={}){
  const read=await readMetaHumanProject(bytes,{decompress})
  change?.(read)
  const kept=store()
  const out=await buildMetaHumanProject(clone?structuredClone(read):read,{body,tools:tools(),save:kept.save,...options})
  return {...out,files:kept.files}
}
const states=(version=1)=>({body:body5({targets:[['Height',170]]}),face:face(version)})
const changedFace=changes=>writeFaceState({...readFaceState(face(2)),...changes})
const solid=(rgba=[10,20,30,255],size=32)=>({width:size,height:size,
  stored:Uint8Array.from({length:4*size*size},(_,i)=>rgba[[2,1,0,3][i%4]])})
const texture=solid()
const rows=(report,part)=>report.rows.filter(row=>row.part===part)
const settings=(face,index)=>({
  props:{FaceEvaluationSettings:struct('FaceEvaluationSettings',face)},
  skin:index===undefined?{}:{Skin:struct('SkinProperties',{FaceTextureIndex:int(index)})}
})
const withSettings=(values,index)=>character({states:states(),...settings(values,index)})
const firstPixel=bytes=>{
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT')
      return Array.from(unzlibSync(bytes.subarray(p+8,p+8+view.getUint32(p))).subarray(1,4))
}
async function refused(bytes,message,options={}){
  const kept=store()
  await assert.rejects(build(bytes,{...options,save:kept.save}),error=>{
    assert.match(error.message,message)
    assert.ok(error.report.rows.length&&error.report.rows.every(row=>row.use==='not-applied'))
    return true
  })
  assert.equal(kept.files.size,0)
}

for(const version of [1,2])test('body and face '+version+' go into one neutral project with maps',async()=>{
  const {state,report,files}=await build(character({states:states(version),synthesized:{Normal:png(32,32)},
    overrides:{face:{Basecolor:path('T_D'),Basecolor_Animated_CM1:path('T_N')},
      body:{Body_Basecolor:path('T_D'),Body_Normal:path('T_N'),Chest_Basecolor:path('T_D')}},
    textures:{T_D:solid([10,20,30,128]),T_N:texture}}))
  assert.equal(state.key,'neutral')
  assert.equal(state.name,'Hero')
  assert.equal(state.pose,'a')
  // The drawn nail of the source stays: the import switches no nail plates on.
  assert.equal(state.digits,undefined)
  assert.equal(state.bodyDelta,.5)
  assert.equal(state.metahumanReport,report)
  const saved=key=>files.get(state.attachments[key].id)
  assert.equal(readBodyState(saved('body')).version,15)
  assert.equal(readFaceState(saved('face')).version,3)
  assert.equal(state.head.preset,'dna:'+state.attachments.face.id)
  assert.deepEqual(Object.keys(state.attachments).sort(),
    ['body','face','mapBodyBaseColor','mapBodyNormal','mapFaceBaseColor','mapFaceNormal'])
  assert.equal(state.attachments.mapBodyBaseColor,state.attachments.mapFaceBaseColor)
  assert.ok(!state.attachments.mapFaceBaseColor.chart)
  assert.deepEqual([state.attachments.mapFaceBaseColor.width,state.attachments.mapFaceNormal.width],[32,32])
  assert.deepEqual(firstPixel(saved('mapFaceBaseColor')),[10,20,30])
  assert.match(rows(report,'Basecolor')[0].deviation,/alpha is not kept/)
  assert.doesNotMatch(rows(report,'Body_Normal')[0].deviation??'',/alpha/)
  assert.deepEqual(state.look,{shade:'studio',mapFaceDetail:0,textureOverrides:true,textureDirectX:true})
  assert.equal(state.sourceRaw.length,1)
  assert.equal(state.prior.length,1)
  assert.ok(rows(report,'Basecolor_Animated_CM1').every(row=>row.use==='not-applied'))
  assert.equal(rows(report,'Chest_Basecolor')[0].reason,'Not carried over by this import.')
  assert.equal(rows(report,'body measurements')[0].reason,'Not carried over: Height 170.')
  assert.match(rows(report,'head seat')[0].deviation,/head comes from the face state.*neck transition/)
  assert.ok(!rows(report,'body type').length)
})

test('the pictures of the package reach the report',async()=>{
  const pictures={'/Game/x.x':'data:image/jpeg;base64,AAAA'}
  const {report}=await build(character({states:states()}),{change:read=>{read.result.pictures=pictures}})
  assert.deepEqual(report.pictures,pictures)
  assert.ok(!('pictures' in (await build(character({states:states()}),{change:read=>{read.result.pictures={}}})).report))
})

test('without maps the look stays, and a base color alone leaves the normal convention',async()=>{
  const plain=await build(character({states:states()}))
  assert.deepEqual(plain.state.look,{shade:'clay',mapFaceDetail:50})
  const color=await build(character({states:states(),synthesized:{Basecolor:png(32,32)}}))
  assert.equal(color.state.look.textureOverrides,true)
  assert.ok(!('textureDirectX' in color.state.look))
})

test('a current body keeps its measurements, and another type and symmetry are kept or named',async()=>{
  const current=writeBodyState(bodyState({targets:[['Height',170]],delta:.25}))
  const {state}=await build(character({states:{body:current,face:changedFace({symmetry:false})}}))
  assert.deepEqual(state.targets,{0:170})
  assert.equal(state.solved.length,1)
  assert.equal(state.bodyDelta,.25)
  assert.equal(state.head.symmetry,false)
  const other=await build(character({states:{body:body5({type:3}),face:face(1)}}))
  assert.equal(rows(other.report,'body type')[0].reason,'Type 3 is stored as a parametric body.')
  assert.deepEqual(other.state.targets,{})
  assert.equal(other.state.solved,null)
})

test('identity strength, head scale and relief are carried over',async()=>{
  const {state,report}=await build(withSettings({GlobalDelta:float(.5),HeadScale:float(1.25),HighFrequencyDelta:float(.75)},3))
  const {detailScale,globalDelta,scale,hfStrength,hfVariant}=state.head
  assert.deepEqual({detailScale,globalDelta,scale,hfStrength,hfVariant},
    {detailScale:.5,globalDelta:1,scale:1.25,hfStrength:.75,hfVariant:4})
  for(const part of ['GlobalDelta','HeadScale','HighFrequencyDelta','FaceTextureIndex'])
    assert.equal(rows(report,part)[0].use,'applied',part)
  assert.equal(rows(report,'GlobalDelta')[0].deviation,'The face state had 1.')
  assert.ok(!rows(report,'HeadScale')[0].deviation)
})

test('relief is off at strength zero, the first one without an index and refused when missing',async()=>{
  const off=await build(withSettings({HighFrequencyDelta:float(0)},2))
  assert.deepEqual([off.state.head.hfStrength,off.state.head.hfVariant],[0,0])
  assert.equal(rows(off.report,'HighFrequencyDelta')[0].use,'applied')
  assert.equal(rows(off.report,'FaceTextureIndex')[0].use,'not-applied')
  const absent=await build(withSettings({}))
  const {detailScale,scale,hfStrength,hfVariant}=absent.state.head
  assert.deepEqual({detailScale,scale,hfStrength,hfVariant},{detailScale:1,scale:1,hfStrength:1,hfVariant:1})
  assert.ok(!rows(absent.report,'HighFrequencyDelta').length&&!rows(absent.report,'GlobalDelta').length)
  const missing=await build(withSettings({},4))
  assert.equal(missing.state.head.hfVariant,0)
  assert.equal(rows(missing.report,'FaceTextureIndex')[0].reason,'This surface relief is not available.')
  const none=await build(withSettings({},0),{body:{...body,head:undefined}})
  assert.equal(none.state.head.hfVariant,0)
})

test('values outside the range are limited and invalid ones are named',async()=>{
  const {state,report}=await build(withSettings({GlobalDelta:float(5),HeadScale:float(.1),HighFrequencyDelta:float(-1)}))
  assert.deepEqual([state.head.detailScale,state.head.scale,state.head.hfStrength],[2,.75,0])
  assert.match(rows(report,'GlobalDelta')[0].deviation,/^Changed from 5 to 2\./)
  const bad=await build(withSettings({HeadScale:float(NaN)}))
  assert.equal(bad.state.head.scale,1)
  assert.deepEqual([rows(bad.report,'HeadScale')[0].use,rows(bad.report,'HeadScale')[0].reason],
    ['not-applied','The value is not valid.'])
})

test('the other settings are named by kind',async()=>{
  const group=struct('Group',{A:float(1)})
  const {report}=await build(character({states:states(),...settings({Unheard:float(1)},0),
    props:{FaceEvaluationSettings:struct('FaceEvaluationSettings',{Unheard:float(1)}),EyesSettings:group,MakeupSettings:group,
      ViewportSettings:group,ThumbnailAux_Face:nameValue('x'),SynthesizedFaceTexturesInfo:group,HeadModelSettings:group},
    skin:{Skin:struct('SkinProperties',{Roughness:float(1)})}}))
  for(const part of ['skin tone and material','makeup','editor data'])
    assert.equal(rows(report,part).length,1,part)
  assert.equal(rows(report,'skin tone and material')[0].reason,'Humanoit has no matching skin material.')
  assert.equal(rows(report,'makeup')[0].reason,'Not carried over by this import.')
  assert.equal(rows(report,'other settings')[0].reason,'Not carried over: Unheard, HeadModelSettings.')
  const bare=await build(character({states:states()}))
  assert.ok(!rows(bare.report,'skin tone and material').length)
  const unworn=await build(character({states:states(),
    props:{MakeupSettings:struct('Group',{A:float(0),B:nameValue('None')})}}))
  assert.ok(!rows(unworn.report,'makeup').length)
})

test('own teeth settings are named, their values are not read',async()=>{
  const teeth=struct('Teeth',{ToothLength:float(.4375)}),other=struct('Other',{A:float(1)})
  const built=async head=>(await build(character({states:states(),
    props:{HeadModelSettings:struct('HeadModel',head)}}))).report
  const rest=report=>rows(report,'other settings').map(row=>row.reason)
  const alone=await built({Teeth:teeth})
  assert.deepEqual(rows(alone,'teeth settings'),[{part:'teeth settings',read:'read',use:'not-applied',source:'settings',
    reason:'The file has its own settings of the teeth and gums. They are not used.'}])
  assert.deepEqual(rest(alone),[])
  assert.doesNotMatch(JSON.stringify(alone),/ToothLength|4375/)
  const beside=await built({Teeth:teeth,Other:other})
  assert.equal(rows(beside,'teeth settings').length,1)
  assert.deepEqual(rest(beside),['Not carried over: HeadModelSettings.'])
  for(const head of [{Teeth:struct('Teeth',{})},{Teeth:float(.4375)},{Other:other}]){
    const report=await built(head)
    assert.deepEqual(rows(report,'teeth settings'),[])
    assert.deepEqual(rest(report),['Not carried over: HeadModelSettings.'])
  }
})

test('freckles and accents are named only when the skin settings have them',async()=>{
  const given=struct('Group',{Amount:float(.4375)}),none=struct('Group',{})
  const built=async skin=>(await build(character({states:states(),skin}))).report
  const extras=report=>report.rows.filter(row=>row.part==='Freckles'||row.part==='Accents')
  const both=await built({Freckles:given,SkinACCENTS:given})
  assert.deepEqual(extras(both),['Freckles','Accents'].map(part=>({part,read:'read',use:'not-applied',source:'settings',
    reason:'The file has settings for it. They are not used.'})))
  assert.doesNotMatch(JSON.stringify(both),/4375/)
  for(const skin of [{Freckles:none,Accents:none},{Skin:struct('SkinProperties',{Roughness:float(1)})},{}])
    assert.deepEqual(extras(await built(skin)),[])
  const text=value=>[['StrProperty'],0,w=>w.string(value)]
  const zeros={A:float(0),B:int(0),C:bool(false),D:nameValue('None'),E:enumValue('EAny','EAny::None'),F:text(''),
    G:object(''),H:list([float(0),float(0)]),I:struct('Group',{J:struct('Group',{K:float(0)})})}
  for(const value of [float(0),bool(false),nameValue('None'),enumValue('EAny','EAny::None'),struct('Group',zeros)])
    assert.deepEqual(extras(await built({Freckles:value,Accents:value})),[])
  for(const value of [float(.4375),bool(true),nameValue('Mask'),list([float(0),float(1)]),
    struct('Group',{...zeros,L:struct('Group',{M:float(0),N:nameValue('Mask')})})])
    assert.deepEqual(extras(await built({Freckles:value})).map(row=>row.part),['Freckles'])
})

test('the eye settings become the Creator eyes of the project',async()=>{
  const eye=(size,pattern)=>struct('Eye',{
    Iris:struct('Iris',{IrisPattern:enumValue('EAnyEnum','EAnyEnum::'+pattern)}),
    Cornea:struct('Cornea',{Size:float(size)}),
    Sclera:struct('Sclera',{Tint:[['StructProperty',['LinearColor']],8,w=>w.f32(.5).f32(.25).f32(.75).f32(1)]})})
  const bytes=character({states:states(),props:{EyesSettings:struct('Eyes',{EyeLeft:eye(.15,'Iris005'),EyeRight:eye(.18,'Iris008')})}})
  const {state,report}=await build(bytes,{clone:true})
  const {creatorEyes,eyeSource,...rest}=state.look
  assert.equal(eyeSource,'creator')
  assert.deepEqual(rest,{shade:'clay',mapFaceDetail:50})
  assert.deepEqual(checkedPair(creatorEyes),creatorEyes)
  const {EyeLeft:left,EyeRight:right}=creatorEyes
  assert.deepEqual([left.Iris.IrisPattern,right.Iris.IrisPattern],['Iris005','Iris008'])
  assert.ok(Math.abs(left.Cornea.Size-.15)<1e-6&&Math.abs(right.Cornea.Size-.18)<1e-6)
  assert.deepEqual(left.Sclera.Tint,[.5,.25,.75,1])
  assert.ok(left.Sclera.bUseCustomTint)
  // A sentence with "file: " in it is not a local path.
  const lead='The sclera tint of the file is used. Its switch is off or missing in the file: '
  assert.ok(rows(report,'eye settings').some(row=>row.deviation===lead+'Sclera.bUseCustomTint.'),
    JSON.stringify(rows(report,'eye settings')))
  assert.ok(!/local path/.test(JSON.stringify(report)),JSON.stringify(report))
  assert.equal(rows(report,'eye settings')[0].use,'applied')
  assert.equal(rows(report,'settings')[0].use,'applied')
  const none=await build(character({states:states()}))
  assert.ok(!('creatorEyes' in none.state.look)&&!('eyeSource' in none.state.look))
  assert.deepEqual([rows(none.report,'eye settings')[0].read,rows(none.report,'eye settings')[0].use],['absent','replaced'])
})

test('cavity maps are kept in their own layout and not drawn',async()=>{
  const {state,report}=await build(character({states:states(),synthesized:{Cavity:png(32,32)},
    overrides:{body:{Body_Cavity:path('T_C')}},textures:{T_C:texture}}))
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face','metahumanCavityBody','metahumanCavityFace'])
  for(const [part,slot] of [['Cavity','metahumanCavityFace'],['Body_Cavity','metahumanCavityBody']]){
    assert.equal(rows(report,part)[0].use,'not-applied')
    assert.equal(rows(report,part)[0].reason,'Kept for the skin material. Not used yet.')
    assert.equal(state.attachments[slot].format,'metahuman-cavity')
    assert.equal(state.attachments[slot].chart,undefined)
  }
  // Alone it switches no maps on.
  assert.notEqual(state.look.textureOverrides,true)
})

test('maps the editor does not open are left out',async()=>{
  const {state,report}=await build(character({states:states(),synthesized:{Normal:png(16,32),Basecolor:png(8192,8192)},
    overrides:{body:{Body_Basecolor:path('T_S')}},textures:{T_S:solid([1,2,3,255],16)}}))
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  for(const part of ['Normal','Basecolor','Body_Basecolor']){
    assert.equal(rows(report,part)[0].use,'not-applied',part)
    assert.match(rows(report,part)[0].reason,/32 px to 8K/)
  }
})

test('unread overrides become not applied rows',async()=>{
  const {state,report}=await build(character({states:states(),synthesized:{Normal:png(32,32)},
    skin:{TextureOverrides:int(3)}}))
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  for(const part of ['Normal','Body_Normal']){
    assert.ok(rows(report,part).every(row=>row.use==='not-applied'&&row.reason),part)
    assert.equal(rows(report,part).length,1)
  }
})

test('a missing body or face stops with a report and saves nothing',async()=>{
  for(const [kind,given] of [['body',{face:face(1)}],['face',{body:body5()}]])
    await refused(character({states:given}),new RegExp('Cannot import this character\\. '+kind+' state'))
})

test('a face or body the editor refuses stops before saving',async()=>{
  const given=changes=>character({states:{body:body5(),face:face(1),...changes}})
  await refused(given({face:changedFace({factor:3})}),/face detail scale/)
  await refused(given({face:changedFace({markers:Array.from({length:513},(_,i)=>i)})}),/512 landmarks/)
  await refused(given({body:writeBodyState(bodyState({delta:2}))}),/body delta/)
})

test('a failed save carries the report',async()=>{
  const save=async()=>{throw Error("no space in '/Users/someone/store'")}
  await assert.rejects(build(character({states:states()}),{save}),error=>{
    assert.equal(error.message,"Cannot import this character. no space in '[local path]'")
    assert.ok(error.report.rows.length)
    return true
  })
})

test('an Epic texture and a missing template are named',async()=>{
  const bytes=character({states:states(),synthesized:{Normal:png(32,32)},overrides:{face:{Basecolor:'/MetaHuman/Skin/T_D.T_D'}}})
  const {state,report}=await build(bytes,{tools:tools({canPlaceMaps:async()=>false})})
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.equal(rows(report,'Basecolor')[0].read,'needs-epic')
  assert.ok(rows(report,'Basecolor').every(row=>row.use==='not-applied'))
  assert.equal(rows(report,'Normal')[0].use,'not-applied')
  assert.equal(rows(report,'Normal')[0].reason,'The skin maps were left out. The MetaHuman texture layout is not installed.')
})

test('a long report is cut and says so',async()=>{
  const overrides=Object.fromEntries(Array.from({length:260},(_,i)=>['Unknown'+i,path('T'+i)]))
  const {report}=await build(character({states:states(),overrides:{face:overrides}}))
  assert.equal(report.rows.length,200)
  assert.match(report.rows.at(-1).reason,/^\d+ more rows were left out\.$/)
  assert.ok(report.rows.every(row=>Object.values(row).every(value=>value.length<=300)))
})

test('a heavy report is cut by size',async()=>{
  const long='ü'.repeat(400)
  const change=({result})=>{
    for(let i=0;i<150;i++)result.report.push({part:'p'+i,read:'unread',use:'not-applied',source:long,reason:long})
  }
  const full=await build(character({states:states()}))
  const {report}=await build(character({states:states()}),{change})
  const size=value=>Buffer.byteLength(JSON.stringify(value))
  assert.ok(size(report)<=1e5&&size(report)>98000,String(size(report)))
  assert.ok(report.rows.length<200)
  const left=Number(report.rows.at(-1).reason.match(/^(\d+) more rows were left out\.$/)[1])
  assert.equal(report.rows.length-1+left,full.report.rows.length+150)
})

test('local paths do not reach the report, the name or the message',async()=>{
  const local=['C:/Users/someone/a','D:\\someone\\a','/root/someone','/data/someone','/srv/someone','~someone/a','~/someone',
    '/Users/someone/a','file:someone','file:///Users/someone/a','\\\\someone\\a','Users/someone/a','../../home/someone/a']
  const engine=['/Game/home/a','/Game/Users/a','/MetaHumanCharacter/data/a','Hero/T_D.uasset','in the file: EyeLeft',
    'profile: a']
  const change=({result})=>{
    result.name='/srv/someone/Hero'
    for(const [i,source] of [...local,...engine].entries())
      result.report.push({part:'p'+i,read:'unread',use:'not-applied',source:'override: '+source})
  }
  const {state,report}=await build(character({states:states()}),{change})
  assert.equal(state.name,'[local path]')
  assert.ok(!/someone/.test(JSON.stringify(report)),JSON.stringify(report))
  for(const [i,source] of engine.entries())assert.equal(rows(report,'p'+(local.length+i))[0].source,'override: '+source)
  const failing=()=>{throw Error("cannot open '/Users/someone/My Lib/decompressor.dylib'")}
  const read=await readMetaHumanProject(character({states:states()}),{decompress:failing})
  await assert.rejects(buildMetaHumanProject(read,{body,tools:tools(),save:store().save}),error=>{
    const text=error.message+JSON.stringify(error.report)
    assert.ok(!/someone|Users|dylib/.test(text),text)
    assert.match(text,/local path/)
    return true
  })
})

// The body colour group as readLook gives it, with a map of its own for each.
const tone=(changes={})=>({rows:[],bodyColour:{maps:{face:{bytes:png(64,64),width:64,height:64},
  body:{bytes:png(128,128),width:128,height:128}},version:'V2',numbers:'class-defaults.json',
  from:{body:'shared',chest:'file'},...changes}})
// A body map without a tone, as the package has it.
const toneless=(options={})=>character({states:states(),
  synthesized:{Basecolor:png(32,32),Body_Basecolor:png(33,33),Chest_Basecolor:png(34,34)},...options})

test('the maps made from the skin tone take the place of the face and body colour',async()=>{
  const {state,report,files}=await build(toneless(),{look:tone()})
  const map=key=>state.attachments[key]
  assert.deepEqual([map('mapFaceBaseColor').width,map('mapBodyBaseColor').width],[64,128])
  assert.ok(map('mapFaceBaseColor').epic&&map('mapBodyBaseColor').epic)
  assert.ok(![...files.values()].some(bytes=>Buffer.from(bytes).equals(Buffer.from(png(33,33)))))
  assert.equal(state.look.textureOverrides,true)
  const [body]=rows(report,'Body_Basecolor')
  assert.deepEqual([body.use,body.source],['applied','your Unreal Engine'])
  assert.equal(body.reason,'Color: the V2 body color map of your MetaHuman folder. Lower face: the chest color '+
    'map of the file. Skin tone: numbers of class-defaults.json.')
  assert.match(body.deviation,/not compared with a second character; the body relief.*palms and nails/)
  assert.match(rows(report,'Basecolor')[0].deviation,/chest tone/)
  assert.equal(rows(report,'Chest_Basecolor')[0].use,'applied')
  assert.ok(!rows(report,'body colour').length)
})

test('without the maps of the tone the raw body map is never drawn',async()=>{
  const failed={rows:[{part:'body colour',read:'needs-epic',use:'not-applied',reason:'No numbers here.'}]}
  const large=tone()
  large.bodyColour.maps.body.width=16
  for(const [options,reason] of [[{},/not read/],[{look:failed},/No numbers here/],[{look:large},/size is outside/],
    [{look:tone(),tools:tools({canPlaceMaps:async()=>false})},/layout is not installed/]]){
    const {state,report}=await build(toneless(),options)
    assert.equal(state.attachments.mapBodyBaseColor,undefined)
    const [body]=rows(report,'Body_Basecolor')
    assert.equal(body.use,'not-applied')
    assert.match(body.reason,/^The body color was not made from the skin tone: /)
    assert.match(body.reason,reason)
    // The face keeps the map of the file, where there is a place for it.
    assert.equal(state.attachments.mapFaceBaseColor?.width,options.tools?undefined:32)
    assert.ok(!rows(report,'body colour').length)
  }
  const bare=await build(character({states:states()}),{look:tone()})
  assert.deepEqual(Object.keys(bare.state.attachments).sort(),['body','face'])
  assert.match(rows(bare.report,'Body_Basecolor')[0].reason,/face color map is not carried over/)
})

test('a body colour map which the file names is taken as before, read or not',async()=>{
  const own=await build(toneless({overrides:{body:{Body_Basecolor:path('T_D')}},textures:{T_D:texture}}),{look:tone()})
  assert.equal(own.state.attachments.mapBodyBaseColor.width,32)
  assert.ok(!own.state.attachments.mapBodyBaseColor.epic&&!own.state.attachments.mapFaceBaseColor.epic)
  // An asset of Epic is not in the package. No shared map stands for it.
  const unread=await build(toneless({overrides:{body:{Body_Basecolor:'/MetaHumanCharacter/T_X.T_X'}}}),{look:tone()})
  assert.equal(unread.state.attachments.mapBodyBaseColor,undefined)
  assert.ok(rows(unread.report,'Body_Basecolor').every(row=>row.use==='not-applied'))
  // With the overrides switched off the colour is made from the tone.
  const off=await build(toneless({overrides:{body:{Body_Basecolor:path('T_D')}},textures:{T_D:texture},enabled:false}),
    {look:tone()})
  assert.equal(off.state.attachments.mapBodyBaseColor.width,128)
})

test('a named body colour map which is missing leaves the body and the face as they are',async()=>{
  for(const synthesized of [{Basecolor:png(32,32),Body_Basecolor:png(33,33)},{Basecolor:png(32,32)}]){
    const {state,report}=await build(character({states:states(),synthesized,
      overrides:{body:{Body_Basecolor:path('T_Lost')}}}),{look:tone()})
    assert.equal(state.attachments.mapBodyBaseColor,undefined)
    assert.equal(state.attachments.mapFaceBaseColor.width,32)
    const body=rows(report,'Body_Basecolor')
    assert.equal(body.length,synthesized.Body_Basecolor?2:1)
    for(const row of body)assert.deepEqual([row.use,row.reason],['not-applied','The file is not in the package.'])
  }
})

test('the relief of the body is named as lost only without its map',async()=>{
  const {report}=await build(toneless({synthesized:{Basecolor:png(32,32),Body_Normal:png(32,32)}}),{look:tone()})
  const {deviation}=rows(report,'Body_Basecolor')[0]
  assert.match(deviation,/palms and nails/)
  assert.doesNotMatch(deviation,/body relief/)
})

test('the new face map keeps what was said about the old one',async()=>{
  const {report}=await build(toneless(),{look:tone(),change:({result,images})=>{
    // A face map of the package with transparency and a difference of its own.
    result.slots.Basecolor={source:'override',texture:'T'}
    result.textures.T={name:'T'}
    images.T={bytes:png(32,32),width:32,height:32,alpha:true,deviation:'resized'}
  }})
  assert.match(rows(report,'Basecolor')[0].deviation,/alpha is not kept; resized; the lower part/)
})

test('a body colour map which could not be read is named next to the shared one',async()=>{
  const unreadable={raw:new Uint8Array(40),method:0}
  const bytes=character({states:states(),synthesized:{Basecolor:png(32,32)},records:records=>{records[13]=unreadable}})
  const {state,report}=await build(bytes,{look:tone({from:{body:'shared',chest:'shared'}})})
  assert.equal(state.attachments.mapBodyBaseColor.width,128)
  const [body]=rows(report,'Body_Basecolor')
  assert.equal(body.use,'applied')
  assert.match(body.deviation,/the body color map of the file was not read: .*the synthesized texture is not a PNG; not compared/)
})

test('what was read survives a structured clone',async()=>{
  const bytes=character({states:states(),synthesized:{Normal:png(32,32)},
    overrides:{face:{Basecolor:path('T_D')},body:{Body_Basecolor:path('T_D')}},textures:{T_D:texture}})
  const read=await readMetaHumanProject(bytes,{decompress})
  assert.ok(!('dna' in read.result))
  assert.deepEqual(Object.keys(read.images),['Hero/T_D.uasset'])
  const direct=await build(bytes),cloned=await build(bytes,{clone:true})
  assert.deepEqual(cloned.state,direct.state)
  assert.equal(cloned.files.size,direct.files.size)
  assert.equal(cloned.state.attachments.mapFaceBaseColor,cloned.state.attachments.mapBodyBaseColor)
})
