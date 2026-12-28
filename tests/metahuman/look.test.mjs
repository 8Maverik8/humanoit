import test from 'node:test'
import assert from 'node:assert/strict'
import {readEyes,eyePatterns} from '../../src/metahuman/look.js'
import {eyeLimits,eyeReset,eyeGroups,checkedPair} from '../../src/portrait/creator-eyes.js'

const unreal=/Epic keeps these defaults in Unreal's code, not in its files\./
const counted=count=>count+' of 54 values come from the file. The iris, sclera and veins are drawn with Humanoit\'s own maps.'
const colour=(R,G,B,A=1)=>({R,G,B,A})
// Invented numbers, all inside the ranges and unlike the stand-in values.
const eye=(shift=0)=>({
  Iris:{IrisRotation:.2+shift,PrimaryColorU:.3,PrimaryColorV:.4,SecondaryColorU:.5,SecondaryColorV:.6,
    ColorBlend:.25,ColorBlendSoftness:.35,ShadowDetails:.45,LimbalRingSize:.65,LimbalRingSoftness:.05,
    GlobalSaturation:2.5,LimbalRingColor:colour(.1,.2,.3),GlobalTint:colour(.9,.8,.7),
    IrisPattern:'EAnyEnum::Iris007',BlendMethod:'EAnyEnum::Structural'},
  Pupil:{Dilation:1.1,Feather:.6},
  Cornea:{Size:.17,LimbusSoftness:.09,LimbusColor:colour(.4,.5,.6)},
  Sclera:{Rotation:.7,TransmissionSpread:.15,VascularityIntensity:1.5,VascularityCoverage:.3,
    Tint:colour(.6,.7,.8),TransmissionColor:colour(.2,.3,.4),bUseCustomTint:true}
})
const pair=(left=eye(),right=eye(.1))=>({EyeLeft:left,EyeRight:right})
const text=rows=>rows.map(row=>(row.reason??'')+' '+(row.deviation??'')).join(' ')
const iris=rows=>rows.filter(row=>row.part==='iris pattern')
const all=eyeGroups.flatMap(g=>Object.keys(eyeReset[g]).map(k=>g+'.'+k)).filter(p=>p!=='Iris.Relief')

test('every given field of each eye is carried over',()=>{
  const {eyes,absent,rows}=readEyes(pair())
  assert.deepEqual(absent,[])
  assert.deepEqual(rows,[{part:'eye settings',read:'read',use:'applied',source:'settings',
    reason:counted(54),deviation:undefined}])
  for(const [side,given] of [['EyeLeft',eye()],['EyeRight',eye(.1)]])for(const group of eyeGroups)
    for(const [key,value] of Object.entries(given[group])){
      const expected=typeof value==='object'?[value.R,value.G,value.B,value.A]
        :typeof value==='string'?value.split('::')[1]:value
      assert.deepEqual(eyes[side][group][key],expected,side+'.'+group+'.'+key)
    }
  assert.equal(eyes.EyeLeft.Iris.Relief,1)
  assert.notEqual(eyes.EyeLeft.Iris.IrisRotation,eyes.EyeRight.Iris.IrisRotation)
  assert.deepEqual(checkedPair(eyes),eyes)
})

test('the input is not changed and the result is a copy',()=>{
  const input=pair(),before=structuredClone(input)
  const {eyes}=readEyes(input)
  eyes.EyeLeft.Iris.GlobalTint[0]=5
  assert.deepEqual(input,before)
  assert.deepEqual(readEyes({}).eyes.EyeLeft,eyeReset)
})

test('missing fields take the value of Humanoit and are named',()=>{
  const left=eye(),right=eye()
  delete left.Pupil.Feather
  delete right.Pupil.Feather
  delete right.Cornea
  const {eyes,absent,rows}=readEyes(pair(left,right))
  assert.equal(eyes.EyeLeft.Pupil.Feather,eyeReset.Pupil.Feather)
  assert.deepEqual(eyes.EyeRight.Cornea,eyeReset.Cornea)
  assert.deepEqual(absent,['EyeLeft.Pupil.Feather','EyeRight.Pupil.Feather',
    'EyeRight.Cornea.Size','EyeRight.Cornea.LimbusSoftness','EyeRight.Cornea.LimbusColor'])
  const row=rows.find(r=>r.read==='absent')
  assert.equal(row.use,'replaced')
  assert.match(row.reason,unreal)
  assert.equal(rows[0].reason,counted(49))
  assert.match(row.reason,/Humanoit's values are used: Pupil\.Feather, EyeRight\.Cornea\.Size, EyeRight\.Cornea\.LimbusSoftness, EyeRight\.Cornea\.LimbusColor\.$/)
  assert.ok(!iris(rows).length)
})

test('many missing fields are all named within the row limit',()=>{
  const {eyes,absent,rows}=readEyes(pair(eye(),{}))
  assert.deepEqual(eyes.EyeRight,eyeReset)
  assert.deepEqual(absent,all.map(path=>'EyeRight.'+path))
  assert.ok(rows.every(row=>Object.values(row).every(v=>(v?.length??0)<=300)))
  for(const path of all.filter(p=>p!=='Iris.IrisPattern'))assert.ok(text(rows).includes('EyeRight.'+path),path)
})

test('a missing iris pattern has its own row',()=>{
  const left=eye()
  delete left.Iris.IrisPattern
  const one=readEyes(pair(left,eye()))
  assert.equal(one.eyes.EyeLeft.Iris.IrisPattern,eyeReset.Iris.IrisPattern)
  assert.deepEqual(one.absent,['EyeLeft.Iris.IrisPattern'])
  assert.equal(iris(one.rows).length,1)
  assert.match(iris(one.rows)[0].reason,unreal)
  assert.match(iris(one.rows)[0].reason,/^EyeLeft: .*Humanoit's Iris00\d is shown, so the iris is not the authored one\.$/)
  assert.ok(!one.rows.some(r=>r.part==='eye defaults'))
  const right=eye()
  delete right.Iris.IrisPattern
  assert.doesNotMatch(iris(readEyes(pair(left,right)).rows)[0].reason,/^Eye/)
})

test('with maps an eye without a valid pattern takes theirs and says so',()=>{
  const none=()=>{const made=eye();delete made.Iris.IrisPattern;return made}
  const bad=()=>{const made=eye();made.Iris.IrisPattern='EAnyEnum::Iris099';return made}
  const chose='Humanoit chose Iris004, so the iris can differ from the one in Unreal.'
  const read=(left,right,maps='Iris004')=>{
    const out=readEyes(pair(left,right),{maps})
    return {patterns:[out.eyes.EyeLeft.Iris.IrisPattern,out.eyes.EyeRight.Iris.IrisPattern],
      reasons:iris(out.rows).map(row=>row.reason),absent:out.absent}
  }
  assert.deepEqual(read(none(),none()),{patterns:['Iris004','Iris004'],
    reasons:['The file names no iris pattern. '+chose],
    absent:['EyeLeft.Iris.IrisPattern','EyeRight.Iris.IrisPattern']})
  assert.deepEqual(read(bad(),bad()),{patterns:['Iris004','Iris004'],
    reasons:['The value is not valid. '+chose],absent:[]})
  // The maps of the other eye's pattern.
  assert.deepEqual(read(eye(),none(),'Iris007'),{patterns:['Iris007','Iris007'],
    reasons:['EyeRight: The file names no iris pattern. Humanoit chose Iris007, so the iris can differ from the one in Unreal.'],
    absent:['EyeRight.Iris.IrisPattern']})
  assert.deepEqual(read(bad(),eye(),'Iris007').reasons,
    ['EyeLeft: The value is not valid. Humanoit chose Iris007, so the iris can differ from the one in Unreal.'])
  // A pattern of the file stays, also when the maps are those of the other eye.
  const other=eye()
  other.Iris.IrisPattern='EAnyEnum::Iris002'
  assert.deepEqual(read(eye(),other,'Iris007'),{patterns:['Iris007','Iris002'],reasons:[],absent:[]})
  // Without maps the pattern is the stand-in, as before.
  assert.deepEqual(read(none(),none(),false).patterns,[eyeReset.Iris.IrisPattern,eyeReset.Iris.IrisPattern])
  assert.match(read(none(),none(),false).reasons[0],/is shown, so the iris is not the authored one\.$/)
})

test('values are limited at both ends of every range',()=>{
  for(const [group,limits] of Object.entries(eyeLimits))for(const [key,[low,high]] of Object.entries(limits)){
    if(key==='Relief')continue
    for(const [given,kept] of [[low-1,low],[high+1,high]]){
      const left=eye()
      left[group][key]=given
      const {eyes,rows}=readEyes(pair(left,eye()))
      assert.equal(eyes.EyeLeft[group][key],kept,key)
      assert.equal(rows.find(r=>r.deviation).deviation,
        'Changed EyeLeft.'+group+'.'+key+' from '+ +given.toPrecision(6)+' to '+kept+'.')
    }
  }
  const near=eye()
  near.Pupil.Dilation=eyeLimits.Pupil.Dilation[0]-1e-7
  const out=readEyes(pair(near,eye()))
  assert.equal(out.eyes.EyeLeft.Pupil.Dilation,near.Pupil.Dilation)
  assert.equal(out.rows.length,1)
})

test('values which the editor does not take are named and replaced',()=>{
  const bad=[['Iris','ColorBlend',NaN],['Iris','ColorBlend','0.5'],['Pupil','Feather',Infinity],
    ['Iris','BlendMethod','EAnyEnum::Other'],['Iris','BlendMethod',1],['Iris','GlobalTint',[1,1,1,1]],
    ['Iris','GlobalTint',{R:1,G:1,B:1}],['Cornea','LimbusColor',colour(-1,0,0)],['Sclera','TransmissionColor',colour(NaN,0,0)],
    ['Sclera','Tint',colour(99,0,0)],['Sclera','bUseCustomTint',1]]
  for(const [group,key,value] of bad){
    const left=eye()
    left[group][key]=value
    const {eyes,absent,rows}=readEyes(pair(left,eye()))
    assert.deepEqual(eyes.EyeLeft[group][key],key==='bUseCustomTint'?true:eyeReset[group][key],key)
    assert.deepEqual(absent,[])
    const row=rows.find(r=>r.use==='not-applied')
    assert.equal(row.reason,'The value is not valid. Humanoit\'s value is used: EyeLeft.'+group+'.'+key+'.')
    assert.equal(eyes.EyeLeft.Pupil.Dilation,1.1)
  }
})

test('an unknown iris pattern is named on its own row',()=>{
  const left=eye()
  left.Iris.IrisPattern='EAnyEnum::Iris099'
  const {eyes,absent,rows}=readEyes(pair(left,eye()))
  assert.equal(eyes.EyeLeft.Iris.IrisPattern,eyeReset.Iris.IrisPattern)
  assert.equal(eyes.EyeRight.Iris.IrisPattern,'Iris007')
  assert.deepEqual(absent,[])
  assert.match(iris(rows)[0].reason,/^EyeLeft: The value is not valid\. .*not the authored one/)
})

test('a tint switches the custom tint on and says so',()=>{
  const off=eye(),none=eye()
  off.Sclera.bUseCustomTint=false
  delete none.Sclera.bUseCustomTint
  const {eyes,absent,rows}=readEyes(pair(off,none))
  assert.ok(eyes.EyeLeft.Sclera.bUseCustomTint&&eyes.EyeRight.Sclera.bUseCustomTint)
  assert.deepEqual(absent,[])
  const lead='The sclera tint of the file is used. Its switch is off or missing in the file: '
  assert.equal(rows.at(-1).deviation,lead+'Sclera.bUseCustomTint.')
  assert.equal(rows.at(-1).use,'applied')
  // Neither switch is taken from the file.
  assert.equal(rows[0].reason,counted(52))
  assert.equal(readEyes(pair(eye(),none)).rows.at(-1).deviation,lead+'EyeRight.Sclera.bUseCustomTint.')
})

test('a relief in the file is not counted',()=>{
  const left=eye()
  left.Iris.Relief=eyeReset.Iris.Relief
  assert.equal(readEyes(pair(left,eye())).rows[0].reason,counted(54))
})

test('rows go from taken and changed to replaced, invalid and unknown',()=>{
  const left=eye(),right=eye()
  left.Sclera.bUseCustomTint=false
  left.Pupil.Dilation=99
  delete left.Iris.IrisPattern
  delete left.Pupil.Feather
  right.Iris.ColorBlend='x'
  right.Iris.Sparkle=1
  const {rows}=readEyes(pair(left,right))
  const starts=[/^\d+ of 54 values/,/^The sclera tint/,/^Changed /,/^EyeLeft: Epic keeps these defaults/,
    /values are used: EyeLeft\.Pupil\.Feather/,/^The value is not valid/,/^Not carried over/]
  assert.equal(rows.length,starts.length)
  starts.forEach((start,i)=>assert.match(rows[i].reason??rows[i].deviation,start))
})

test('without a tint the switch stays as it is',()=>{
  const off=eye(),none=eye()
  delete off.Sclera.Tint
  off.Sclera.bUseCustomTint=false
  delete none.Sclera.Tint
  delete none.Sclera.bUseCustomTint
  const {eyes,absent,rows}=readEyes(pair(off,none))
  assert.ok(!eyes.EyeLeft.Sclera.bUseCustomTint&&!eyes.EyeRight.Sclera.bUseCustomTint)
  assert.deepEqual(absent,['EyeLeft.Sclera.Tint','EyeRight.Sclera.Tint','EyeRight.Sclera.bUseCustomTint'])
  assert.doesNotMatch(text(rows),/sclera tint/)
})

test('unknown names and values of another kind are named',()=>{
  const left=eye()
  left.Iris.Sparkle=1
  left.Lens={}
  left.Pupil=3
  const {eyes,absent,rows}=readEyes({EyeLeft:left,EyeRight:null,EyeThird:{}})
  assert.deepEqual(eyes.EyeLeft.Pupil,eyeReset.Pupil)
  const all=text(rows)
  assert.match(all,/Not carried over: EyeThird, EyeLeft\.Lens, EyeLeft\.Iris\.Sparkle\./)
  assert.match(all,/value is used: EyeLeft\.Pupil, EyeRight\./)
  assert.ok(absent.includes('EyeRight.Cornea.Size'))
})

test('no settings keep the eyes of the project and name every field as missing',()=>{
  const none=readEyes(undefined)
  assert.equal(none.eyes,undefined)
  assert.deepEqual(none.absent,['EyeLeft','EyeRight'].flatMap(side=>all.map(path=>side+'.'+path)))
  assert.deepEqual([none.rows.length,none.rows[0].read,none.rows[0].use],[1,'absent','replaced'])
  assert.match(none.rows[0].reason,unreal)
  for(const value of [null,3,[]]){
    const out=readEyes(value)
    assert.equal(out.eyes,undefined)
    assert.deepEqual(out.absent,[])
    assert.match(out.rows[0].reason,/not valid/)
  }
})

test('the class defaults fill only missing numbers, within the ranges',()=>{
  const left=eye(),right=eye()
  delete left.Cornea.Size
  delete right.Cornea.Size
  delete right.Pupil.Feather
  const [,high]=eyeLimits.Cornea.Size
  const {eyes,absent,rows}=readEyes(pair(left,right),{maps:'Iris007',
    defaults:{'Cornea.Size':high+1,'Pupil.Feather':.5,'Sclera.Tint':1,'Iris.Relief':1}})
  assert.deepEqual([eyes.EyeLeft.Cornea.Size,eyes.EyeRight.Cornea.Size],[high,high])
  // The file wins over the default.
  assert.deepEqual([eyes.EyeLeft.Pupil.Feather,eyes.EyeRight.Pupil.Feather],[.6,.5])
  // The file still does not hold them.
  assert.deepEqual([...absent].sort(),['EyeLeft.Cornea.Size','EyeRight.Cornea.Size','EyeRight.Pupil.Feather'])
  assert.match(rows[0].reason,/drawn with the maps of your Unreal Engine\.$/)
  assert.match(text(rows),/Not used from class-defaults\.json: Sclera\.Tint, Iris\.Relief\./)
  // Without settings in the file the eyes of the project stay.
  const none=readEyes(undefined,{defaults:{'Cornea.Size':high}})
  assert.equal(none.eyes,undefined)
  assert.match(none.rows[0].reason,unreal)
})

test('values which no file holds are listed as replaced, not as applied',()=>{
  const left=eye(),right=eye()
  delete left.Sclera.TransmissionSpread
  delete right.Sclera.TransmissionSpread
  const rowsOf=options=>readEyes(pair(left,right),options).rows
  const parts=rows=>rows.map(row=>row.part+' '+row.use)
  const found=rowsOf()
  assert.deepEqual(parts(found),['eye settings applied','eye defaults replaced'])
  assert.match(found[1].reason,
    /class-defaults\.json has no value for them either\. Humanoit's values are used: Sclera\.TransmissionSpread\.$/)
  // With a value in the file there is nothing to replace.
  const given=rowsOf({defaults:{'Sclera.TransmissionSpread':.125}})
  assert.ok(given.length&&given.every(row=>row.part==='eye settings'&&row.use==='applied'))
})

test('the iris patterns of the eyes are named only when they are valid',()=>{
  assert.deepEqual(eyePatterns(pair()),{left:'Iris007',right:'Iris007'})
  const other=eye()
  other.Iris.IrisPattern='EAnyEnum::Iris044'
  assert.deepEqual(eyePatterns(pair(eye(),other)),{left:'Iris007'})
  assert.deepEqual(eyePatterns(undefined),{})
})

test('eyes with nothing to take are not reported as applied',()=>{
  const {rows}=readEyes({})
  assert.equal(rows[0].use,'replaced')
  assert.equal(rows[0].reason,counted(0))
})
