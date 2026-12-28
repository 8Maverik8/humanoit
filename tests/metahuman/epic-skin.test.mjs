// The skin from the shared assets of the user's Unreal, and the groups beside
// each other. Every material, texture, shape and number here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {unzlibSync} from 'fflate'
import {bakeSkin,faceTextureIndex,packageCavities,roughnessGain,skinGeometry,skinLobes,skinLook,skinNumbers,
  skinOverrides,skinSlots} from '../../src/metahuman/epic-skin.js'
import {readLook} from '../../src/app/metahuman-look.js'
import {translate,useLocale} from '../../src/app/i18n/engine.js'
import {loadLocale} from '../../src/app/i18n/locales.js'
import {prepareMetaHumanProject} from '../../src/app/metahuman-import.js'
import {createReader} from '../../src/metahuman/worker.js'
import {buildMetaHumanProject} from '../../src/metahuman/project.js'
import {checkedSource} from '../../src/metahuman/source.js'
import {checkedReport} from '../../src/metahuman/report.js'
import {checkedMaterialSet} from '../../src/studio/material-slots.js'
import {vertices,bones} from '../../src/state/binary.js'
import {asset,character,body5,face,png,decompress,rawHash,container,object,color,float,int,bool,struct,list,map,
  nameValue,enumValue,Out} from './fixture.mjs'

const mount='/MetaHumanCharacter/'
const regular='Lookdev_UHM/Skin/Textures/Skin_Regions/Regular/'
const faceLetters='ABCDEFGH',bodyLetters='ABCD'
const faceZones=['Face Scalp','Face Auricular Main','Face Auricular Inner','Face Auricular Outer',
  'Face Frontal Main','Face Frontal BetweenBrows','Face Nasal Main','Face Nasal Bridge','Face Nasal Creases',
  'Face Nasal Tip','Face Nasal Nostrils','Face Nasal Holes','Face Oral Main','Face Oral Corners','Face Oral Mustache',
  'Face Oral Lip Lower','Face Oral Lip Upper','Face Oral Inner','Face Orbital Main','Face Orbital Eyelids Lower',
  'Face Orbital Eyelids Upper','Face Orbital Eyelids Edge','Face Orbital Carenculas','Face Orbital Crowsfeet',
  'Face Orbital Eyebags','Face Orbital Brows','Face Temporal Main','Face Temporal Beard','Face Temporal Temples',
  'Face Temporal Chin','Face Temporal Cheeks']
const bodyZones=['Body','Body Chest','Body Neck Main','Body Neck Throat','Body Neck Back','Body Arms Main',
  'Body Arms Top','Body Hands Main','Body Hands Palm','Body Hands Nails','Body Legs','Body Feet Main',
  'Body Feet Sole','Body Feet Nails']
const extra=['A Red','A Green','A Blue','A Alpha','B Red','B Green','B Blue','B Alpha']
const microTextures={'Micro Skin Details Normal':'Micro/Normal','Micro Skin Details Cavity':'Micro/Cavity',
  'Micro Skin Details Mask':'Micro/Mask'}

// The parameters of one skin material as maps of names.
function parameters(tile){
  const head=tile==='head'
  const scalars={'Micro Skin Tiling':head?4:8,'Micro MaskA Strength':head?0:1,'Micro MaskB Strength':0,
    'Micro MaskC Strength':0,'Micro MaskD Strength':head?1:0,'Micro Skin Normal Strength':.75,
    'Micro Skin Cavity Specular Multiply':.5,'Micro Skin Roughess':1.25,'Ruler Min':-.125,'Ruler Max':.25,
    'Wet Roughness Value':.125,'Wet Specular Value':.875,'Eyelashes Shadow':head?.5:0}
  // Neutral greys: the darkening of the color is 0 unless a test changes one.
  const vectors=Object.fromEntries(['Basecolor Concavity','Basecolor Convexity','Basecolor Micro Cavity','Wet']
    .map(name=>[name+' Color Multiply',[1,1,1,1]]))
  for(const prefix of ['Roughness','Specular']){
    for(const suffix of ['',' Post-Bake']){
      scalars[prefix+' Global Multiply'+suffix]=1
      scalars[prefix+' Global Offset'+suffix]=0
    }
    for(const name of extra)scalars[prefix+' Extra '+name]=1
    for(const zone of [...faceZones,...bodyZones])scalars[prefix+' '+zone]=prefix==='Roughness'?.8:.4
    for(const name of ['Noise Low','Noise Mid','Noise High','Concavity','Convexity','Micro Cavity'])
      scalars[prefix+' '+name+' Multiply']=1
  }
  const switches={'Use Region Adjustments':true,'Use Cavity':true,'Use Micro Skin Details':true,
    'Use Face Region Masks':head,'Use Wet':head,'Basecolor Cavity Adjustments':true,'Use Extra Shadowing':head}
  for(const prefix of ['Roughness','Specular'])
    for(const name of [' Region Adjustments',' Extra Region Adjustments',' Cavity Adjustments'])switches[prefix+name]=true
  return {scalars,switches,vectors,textures:{...microTextures}}
}
const material=(tile,changes={})=>{
  const set=parameters(tile)
  Object.assign(set.scalars,changes.scalars)
  Object.assign(set.switches,changes.switches)
  Object.assign(set.textures,changes.textures)
  Object.assign(set.vectors,changes.vectors)
  const found=value=>value===undefined?undefined:{value}
  const colour=([R,G,B,A])=>({value:{R,G,B,A}})
  return {scalar:name=>found(set.scalars[name]),switch:name=>found(set.switches[name]),
    vector:name=>set.vectors[name]&&colour(set.vectors[name]),
    texture:name=>found(set.textures[name]&&mount+set.textures[name]+'.x')}
}
const numbers=(head,body)=>skinNumbers(material('head',head),material('body',body))

test('the numbers of the two tiles come from their materials',()=>{
  const {head,body}=numbers()
  assert.deepEqual([head.tiling,body.tiling,head.channel,body.channel],[4,8,3,0])
  assert.deepEqual(head.micro,{microNormal:.75,microCavitySpecular:.5,microRoughness:1.25,microRulerMin:-.125,
    microRulerMax:.25})
  assert.equal(head.roughness.wet,.125)
  assert.equal(body.roughness.wet,undefined)
  assert.ok(Object.hasOwn(head.roughness.zones,'Body Neck Main'))
  assert.equal(head.textures.mask,'Micro/Mask.uasset')
})

test('what the bake does not draw is refused',()=>{
  const cases=[
    ...['Roughness','Specular'].flatMap(prefix=>[
      [{scalars:{[prefix+' Global Multiply']:.5}},new RegExp(prefix+' Global Multiply is')],
      [{scalars:{[prefix+' Global Multiply Post-Bake']:.5}},/Post-Bake is not 1/],
      [{scalars:{[prefix+' Global Offset']:.5}},new RegExp(prefix+' Global Offset is')],
      [{scalars:{[prefix+' Global Offset Post-Bake']:.5}},/Post-Bake is not 0/],
      ...[' Region Adjustments',' Extra Region Adjustments',' Cavity Adjustments'].map(name=>
        [{switches:{[prefix+name]:false}},new RegExp(prefix+name+' is off')]),
      [{scalars:{[prefix+' Extra A Red']:.5}},/Extra A Red is not 1/]]),
    ...['Use Region Adjustments','Use Cavity','Use Micro Skin Details'].map(name=>
      [{switches:{[name]:false}},new RegExp(name+' is off')]),
    [{switches:{'Use Single Channel Cavity Map':true}},/single channel/],
    [{switches:{'Use Roughness Map as Base':true}},/from a map/],
    [{switches:{'Use Baked Material':true}},/baked/],
    [{scalars:{'Micro MaskB Strength':1}},/exactly one/],
    [{scalars:{'Micro MaskB Strength':.5}},/exactly one/],
    [{scalars:{'Roughness Face Scalp':undefined}},/no value of Roughness Face Scalp/],
    [{textures:{'Micro Skin Details Mask':undefined}},/no texture/],
    [{scalars:{'Micro Skin Tiling':0}},/Tiling is not positive/]
  ]
  for(const [changes,reason] of cases)assert.throws(()=>numbers(changes),reason)
  for(const name of ['Use Face Region Masks','Use Wet']){
    assert.throws(()=>numbers({switches:{[name]:false}}),new RegExp(name+' is off on the head'))
    assert.throws(()=>numbers({},{switches:{[name]:true}}),new RegExp(name+' is on on the body'))
  }
  assert.throws(()=>numbers({},{textures:{'Micro Skin Details Normal':'Micro/Other'}}),/different micro maps/)
})

const profile=(settings={Roughness0:float(.5),Roughness1:float(1.5),LobeMix:float(.25)})=>asset({exports:[
  {cls:'SubsurfaceProfile',name:'SSP_skin_unified',props:{Settings:struct('SubsurfaceProfileStruct',settings)}}]})

test('the lobes are those of the profile file',()=>{
  assert.deepEqual(skinLobes(profile()),{lobeRough0:.5,lobeRough1:1.5,lobeMix:.25})
  assert.throws(()=>skinLobes(profile({Roughness0:float(.5)})),/two lobes/)
})

test('the roughness gain comes from the file, the class defaults or is 1',()=>{
  const settings={SkinSettings:{Skin:{Roughness:1.5}}},defaults={skin:{'Skin.Roughness':.75}}
  assert.deepEqual(roughnessGain(settings,defaults),{value:1.5,from:'the file'})
  assert.deepEqual(roughnessGain({},defaults),{value:.75,from:'class-defaults.json'})
  assert.deepEqual(roughnessGain({},{}),{value:1})
  assert.deepEqual(roughnessGain({SkinSettings:{Skin:{Roughness:99}}},undefined),{value:1})
})

test('the face texture index is a whole number, 0 when the file has none',()=>{
  const at=index=>faceTextureIndex({SkinSettings:{Skin:{FaceTextureIndex:index}}})
  assert.deepEqual([at(3),at(-1),at(5000),faceTextureIndex({}),faceTextureIndex(undefined)],[3,-1,5000,0,0])
  for(const index of [1.5,'3',NaN])assert.equal(at(index),undefined,String(index))
})

// A made up table of skin overrides. rows: [name, {parameter: value}, other properties].
const table=(rows,{kind='MetaHumanCharacterSkinMaterialOverrideRow',cls='DataTable'}={})=>{
  let names
  const rowStruct=[['ObjectProperty'],0,(w,p)=>{names=p;w.i32(p.object('/Script/Editor.'+kind))}]
  return asset({exports:[{cls,name:'DT_SkinMaterialParameterOverrides',props:{RowStruct:rowStruct},get tail(){
    const w=new Out().i32(rows.length)
    for(const [key,values,other={}] of rows){
      names.name(w,key)
      names.props(w,{ScalarParameterValues:map(['NameProperty'],['FloatProperty'],
        Object.entries(values).map(([name,value])=>[name,float(value)])),...other})
    }
    return w.done()
  }}]})
}
const rowOf=(values,other)=>skinOverrides(table([['7',values,other]])).get('7')

test('the table gives the rows by name, anything else in it refuses it',()=>{
  const rows=skinOverrides(table([['3',{'Roughness Body':.5}],['4',{},{Other:int(1)}]]))
  assert.deepEqual([...rows],[['3',{values:[['Roughness Body',.5]],other:[]}],['4',{values:[],other:['Other']}]])
  assert.throws(()=>skinOverrides(table([],{cls:'Thing'})),/no data table/)
  assert.throws(()=>skinOverrides(table([],{kind:'OtherRow'})),/another kind/)
  assert.throws(()=>skinOverrides(table([['3',{'Roughness Body':NaN}]])),/not a number/)
  assert.throws(()=>skinOverrides(table([['3',{}],['3',{}]])),/repeated table row/)
})

test('a row is over the values of both materials, without regard to case',()=>{
  const out=skinNumbers(material('head'),material('body'),rowOf({'roughness body neck main':.25,
    'Roughness Noise Low Multiply':.5,'Roughness Face Scalp':.125}))
  for(const tile of ['head','body']){
    assert.equal(out[tile].roughness.zones['Body Neck Main'],.25,tile)
    assert.equal(out[tile].roughness.noise[0],.5,tile)
    assert.equal(out[tile].specular.zones['Body Neck Main'],.4,tile)
  }
  assert.equal(out.head.roughness.zones['Face Scalp'],.125)
  assert.deepEqual(out.unused,[])
  // Without a row the numbers are those of the materials.
  assert.deepEqual(skinNumbers(material('head'),material('body'),undefined),
    skinNumbers(material('head'),material('body')))
})

test('a value which the bake does not ask for is named unless both materials have it',()=>{
  const head=material('head',{scalars:{'Made Same':2,'Made Body':2}}),body=material('body',{scalars:{'Made Same':2,'Made Body':3}})
  const {unused}=skinNumbers(head,body,rowOf({'Made Same':2,'Made Body':2,'Made Missing':1},{Extra:int(1)}))
  assert.deepEqual(unused,['Made Body','Made Missing','Extra'])
})

test('a global multiplier needs the global adjustments and is not negative',()=>{
  const on={switches:{'Use Global Adjustments':true}}
  const at=(value,changes)=>skinNumbers(material('head',changes),material('body',changes),
    rowOf({'Roughness Global Multiply':value}))
  assert.equal(at(1).head.roughness.multiply,1)
  assert.throws(()=>at(.5),/Use Global Adjustments is off/)
  assert.throws(()=>at(-1,on),/is negative/)
  assert.deepEqual([at(.5,on).head.roughness.multiply,at(.5,on).body.roughness.multiply,
    at(.5,on).body.specular.multiply],[.5,.5,1])
})

test('the global multiplier applies to the whole map before the wetness',async()=>{
  const half={scalars:{'Roughness Global Multiply':.5},switches:{'Use Global Adjustments':true}}
  const out=await bake({head:half,body:half})
  assert.equal(value(out,'mapFaceRoughness',6,5),byte(.4))
  assert.equal(value(out,'mapBodyRoughness',1,5),byte(.4))
  assert.equal(value(out,'mapFaceSpecular',6,5),byte(.4))
  const wet={T_region_face_wet_default:solid(255)}
  assert.equal(value(await bake({head:half,changes:wet}),'mapFaceRoughness',6,5),byte(.125))
  // Above 1 only the end is clamped.
  const more={scalars:{'Roughness Global Multiply':2},switches:{'Use Global Adjustments':true}}
  assert.equal(value(await bake({head:more}),'mapFaceRoughness',6,5),255)
  const one={scalars:{'Roughness Global Multiply':1},switches:{'Use Global Adjustments':true}}
  assert.deepEqual((await bake({head:one,body:one})).maps,(await bake()).maps)
})

// A quad on each tile. The head is twice as large in space as the body.
const template={faces:[0,1,2,3,4,5,6,7],vertex:[0,1,2,3,4,5,6,7],tex:[0,1,2,3,4,5,6,7],
  uv:Float32Array.of(0,0,.5,0,.5,.5,0,.5, 1,0,1.5,0,1.5,.5,1,.5)}
const shape=()=>({headEnd:6,triangles:Uint32Array.of(0,1,2,0,2,3,4,5,6,4,6,7),
  anchor:Float32Array.of(0,0,0,.2,0,0,.2,.2,0,0,.2,0, 0,0,1,.1,0,1,.1,.1,1,0,.1,1)})

test('each triangle has its length per UV length and the area of its form',()=>{
  const geometry=skinGeometry(shape(),template)
  assert.equal(geometry.length,4*9)
  const close=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-6,v+' '+b[i]))
  close(Array.from(geometry.subarray(0,3)),[0,.4,.02])
  close(Array.from(geometry.subarray(18,21)),[1,.2,.005])
  // The second tile has its own UV square.
  close(Array.from(geometry.subarray(21,27)),[0,0,.5,0,.5,.5])
})

test('the cavity maps of the package are those of the slots',()=>{
  assert.deepEqual(packageCavities({result:{slots:{Cavity:{source:'synthesized',group:'face'},
    Body_Cavity:{source:'override',texture:'t'}},synthesized:{face:{Cavity:{png:{bytes:'f'}}}}},
    images:{t:{bytes:'b'}}}),{face:{bytes:'f'},body:'b'})
  assert.deepEqual(packageCavities({result:{slots:{},synthesized:{}},images:{}}),{})
})

// Decoded textures of 8 texels in a row and column.
const size=8
const image=(at,channels=4)=>({width:size,height:size,channels,depth:8,
  data:Uint8Array.from({length:size*size*channels},(_,i)=>{
    const texel=Math.floor(i/channels)
    return at(texel%size,Math.floor(texel/size))[i%channels]
  })})
const solid=(...colour)=>image(()=>colour,colour.length)
const shadowPath='Lookdev_UHM/Skin/Textures/Skin_Regions/T_extra_shadows'
const textures=(changes={})=>{
  const out=new Map()
  for(const letter of faceLetters)out.set(regular+'T_region_face_'+letter+'_1.uasset',solid(0,0,0,0))
  for(const letter of 'AB')out.set(regular+'T_region_body_'+letter+'_1.uasset',solid(0,0,0,0))
  for(const letter of bodyLetters)out.set(regular+'T_region_body_'+letter+'_2.uasset',solid(0,0,0,0))
  // The zone Face Scalp everywhere, the frontal main zone on the left half.
  out.set(regular+'T_region_face_A_1.uasset',solid(255,0,0,0))
  out.set(regular+'T_region_face_B_1.uasset',image(x=>[x<4?255:0,0,0,0]))
  out.set(regular+'T_region_body_A_2.uasset',solid(0,255,0,0))
  for(const n of '12')out.set(regular+'T_region_noises_'+n+'.uasset',solid(0,0,0,255))
  out.set(regular+'T_region_face_wet_default.uasset',solid(0))
  out.set(shadowPath+'.uasset',solid(0,0,0,255))
  out.set('Optional/BodyTextures/SurfaceDetail/T_Chr0005_Body_Ca.uasset',solid(255,0,0,255))
  out.set('Micro/Normal.uasset',solid(10,20,30,40))
  out.set('Micro/Cavity.uasset',solid(50,60,70,80))
  out.set('Micro/Mask.uasset',solid(11,22,33,44))
  for(const [name,value] of Object.entries(changes))out.set(name.includes('/')?name:regular+name+'.uasset',value)
  return out
}
// Rows of the geometry: tile, length, area and three corners in UV.
const triangle=(tile,length,area,u,v=.25)=>[tile,length,area,u-.1,v-.1,u+.1,v-.1,u,v+.2]
// Two triangles which cover the whole square of a tile.
const whole=(tile,length)=>[[tile,length,1,0,0,1,0,1,1],[tile,length,1,0,0,1,1,0,1]]
const geometry=(...rows)=>Float32Array.from((rows.length?rows:[...whole(0,2),...whole(1,3)]).flat())
const bake=async({changes={},head,body,rows=[],cavity=async()=>undefined}={})=>{
  const loaded=[],files=textures(changes)
  const out=await bakeSkin(numbers(head,body),geometry(...rows),{cavity,load:async name=>{
    loaded.push(name)
    assert.ok(files.has(name),name)
    return files.get(name)
  }})
  return {...out,loaded}
}
// Reads a texel of a PNG without filters.
function decode({bytes}){
  const view=new DataView(bytes.buffer),width=view.getUint32(16),channels=bytes[25]===0?1:3
  const idat=[]
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT')idat.push(...bytes.subarray(p+8,p+8+view.getUint32(p)))
  const rows=unzlibSync(Uint8Array.from(idat))
  return (x=1,y=5,k=0)=>rows[y*(width*channels+1)+1+x*channels+k]
}
const value=(out,slot,x,y)=>decode(out.maps[slot])(x,y)
const byte=v=>Math.round(255*v)

test('the zones add up, then the noises, the cavity and the wetness apply',async()=>{
  const plain=await bake()
  assert.equal(value(plain,'mapFaceRoughness',6,5),byte(.8))
  assert.equal(value(plain,'mapBodyRoughness',1,5),byte(.8))
  assert.equal(value(plain,'mapFaceSpecular',6,5),byte(.4))
  // The left half has a second zone: the sum is not normalized, only clamped.
  assert.equal(value(plain,'mapFaceRoughness',1,5),255)
  const head={scalars:{'Roughness Noise Low Multiply':.5,'Roughness Noise Mid Multiply':.25,
    'Roughness Noise High Multiply':2,'Roughness Concavity Multiply':.5,'Roughness Convexity Multiply':.25,
    'Roughness Micro Cavity Multiply':2}}
  const noisy=async(colour,cavity)=>value(await bake({head,
    changes:{T_region_noises_1:solid(...colour,255)},cavity:async()=>cavity}),'mapFaceRoughness',6,5)
  // The low noise is green, the mid one red, the high one blue.
  assert.equal(await noisy([0,255,0]),byte(.4))
  assert.equal(await noisy([255,0,0]),byte(.2))
  assert.equal(await noisy([0,0,255]),255)
  // Concavity is red, convexity green, micro cavity blue.
  assert.equal(await noisy([0,0,0],solid(255,0,0,255)),byte(.4))
  assert.equal(await noisy([0,0,0],solid(0,255,0,255)),byte(.2))
  assert.equal(await noisy([0,0,0],solid(0,0,255,255)),255)
  // The wetness is last: it replaces what the noise made.
  const wet=await bake({head,changes:{T_region_face_wet_default:solid(255),T_region_noises_1:solid(0,255,0,255)}})
  assert.equal(value(wet,'mapFaceRoughness',6,5),byte(.125))
  assert.equal(value(wet,'mapFaceSpecular',6,5),byte(.875))
})

test('the head takes the cavity of the package only, the body names the one it chose',async()=>{
  const head={scalars:{'Roughness Concavity Multiply':.5}},body={scalars:{'Roughness Concavity Multiply':.25}}
  const none=await bake({head,body})
  assert.equal(value(none,'mapFaceRoughness',6,5),byte(.8))
  assert.equal(value(none,'mapBodyRoughness',1,5),byte(.2))
  assert.equal(none.cavityChosen,true)
  const own=await bake({head,body,cavity:async()=>solid(0,0,0,255)})
  assert.equal(value(own,'mapBodyRoughness',1,5),byte(.8))
  assert.equal(own.cavityChosen,false)
  assert.ok(!own.loaded.some(name=>/Body_Ca/.test(name)))
})

test('the tile is the weighted median of the length under the two zones of the mask',async()=>{
  const under=[triangle(0,2,1,.25),triangle(0,6,3,.25),triangle(0,7,3.5,.25),triangle(1,3,1,.25)]
  const one=await bake({rows:under})
  assert.deepEqual(one.tile,{head:6/4,body:3/8})
  // Head triangles outside the mask do not count, however large.
  const two=await bake({rows:[...under,triangle(0,100,1000,.75)]})
  assert.equal(two.tile.head,one.tile.head)
  // Those under the second zone, the blue of H, count.
  const three=await bake({rows:[...under,triangle(0,100,1000,.75)],
    changes:{T_region_face_H_1:image(x=>[0,0,x<4?0:255,0])}})
  assert.equal(three.tile.head,100/4)
  await assert.rejects(bake({rows:[triangle(0,2,1,.75),triangle(1,3,1,.25)]}),/tile of the head/)
})

test('the gutters take the values of the islands and nothing from outside them',async()=>{
  // Outside the island, in the lower left quarter, the zone is different.
  const out=await bake({rows:[triangle(0,2,1,.25),triangle(1,3,1,.25)],
    changes:{T_region_face_A_1:image((x,y)=>[y<4?0:255,0,0,0]),
      T_region_face_B_1:image(x=>[x<4?255:0,0,0,0])},head:{scalars:{'Roughness Face Frontal Main':0}}})
  const read=decode(out.maps.mapFaceRoughness)
  for(const [x,y] of [[1,6],[1,0],[7,0],[7,7]])assert.equal(read(x,y),byte(.8),x+' '+y)
})

test('each tile takes its channel of the micro mask, the micro maps stay as they are',async()=>{
  const {maps,loaded}=await bake()
  assert.equal(decode(maps.mapFaceMicroMask)(),44)
  assert.equal(decode(maps.mapBodyMicroMask)(),11)
  assert.equal(maps.mapFaceMicroMask.width,size)
  assert.deepEqual([0,1,2].map(k=>decode(maps.mapMicroNormal)(1,1,k)),[10,20,30])
  assert.deepEqual([0,1,2].map(k=>decode(maps.mapMicroCavity)(1,1,k)),[50,60,70])
  assert.equal(loaded.filter(name=>name==='Micro/Mask.uasset').length,1)
})

const tints=(cavity,wet)=>({vectors:{'Basecolor Concavity Color Multiply':[cavity,cavity,cavity,1],
  'Wet Color Multiply':[wet,wet,wet,1]}})
const folds=async()=>solid(255,0,0,255)
const wetAll={T_region_face_wet_default:solid(255)}
const lashAll=(...colour)=>({[shadowPath+'.uasset']:solid(...colour.length?colour:[255,0,0,255])})
const shadeOf=(out,tile='Face')=>value(out,'map'+tile+'Shade',6,5)
const noLash={scalars:{'Eyelashes Shadow':0}}

test('each multiplier darkens on its own and together they multiply what stays',async()=>{
  assert.equal(shadeOf(await bake()),0)
  assert.equal(shadeOf(await bake({head:{...tints(.5,1),...noLash},cavity:folds})),byte(.5))
  // The share of the red of the cavity map, none without a map.
  assert.equal(shadeOf(await bake({head:{...tints(.5,1),...noLash},cavity:async()=>solid(51,255,255,255)})),byte(.1))
  assert.equal(shadeOf(await bake({head:{...tints(.5,1),...noLash}})),0)
  assert.equal(shadeOf(await bake({head:{...tints(1,.75),...noLash},changes:wetAll})),byte(.25))
  assert.equal(shadeOf(await bake({changes:lashAll()})),byte(.5))
  const all=await bake({head:tints(.5,.75),cavity:folds,changes:{...wetAll,...lashAll()}})
  assert.equal(shadeOf(all),byte(1-.5*.75*.5))
  assert.deepEqual(all.shade,[])
  assert.equal(all.maps.mapFaceShade.width,size)
})

test('the extra shadows are the red channel, linear, from sRGB when the file says so',async()=>{
  assert.equal(shadeOf(await bake({changes:lashAll(0,255,0,255)})),0)
  assert.equal(shadeOf(await bake({changes:lashAll(128,0,0,255)})),byte(128/255*.5))
  const stored={[shadowPath+'.uasset']:{...solid(128,0,0,255),srgb:true,changed:[]}}
  assert.equal(shadeOf(await bake({changes:stored})),byte(((128/255+.055)/1.055)**2.4*.5))
})

test('the body has the cavity tint only',async()=>{
  const everything={...tints(.5,.5),scalars:{'Eyelashes Shadow':1},switches:{'Use Extra Shadowing':true}}
  const out=await bake({body:everything,changes:{...wetAll,...lashAll()}})
  // Its cavity is the chosen one, red everywhere.
  assert.equal(shadeOf(out,'Body'),byte(.5))
  assert.deepEqual(out.shade,[])
})

test('an effect which is not taken is named and leaves the rest of the skin',async()=>{
  const changes={...wetAll,...lashAll()}
  const usual=await bake({head:tints(.5,.75),cavity:folds,changes})
  const skinMaps=['mapFaceRoughness','mapBodyRoughness','mapFaceSpecular','mapBodySpecular','mapFaceMicroMask',
    'mapBodyMicroMask','mapMicroNormal','mapMicroCavity']
  // What stays of the three: all, without the cavity, the wetness or the lashes.
  const noCavity=1-.75*.5,noWet=1-.5*.5,noShadow=1-.5*.75
  const vector=(name,v)=>({vectors:{[name]:v}})
  const cases=[
    [vector('Basecolor Concavity Color Multiply',[.5,.6,.5,1]),noCavity,/Concavity Color Multiply of the head is not a grey/],
    [vector('Basecolor Concavity Color Multiply',[1.5,1.5,1.5,1]),noCavity,/Concavity Color Multiply of the head is not a grey/],
    [vector('Wet Color Multiply',[.75,.75,.5,1]),noWet,/Wet Color Multiply of the head is not a grey/],
    [vector('Wet Color Multiply',[-.5,-.5,-.5,1]),noWet,/Wet Color Multiply of the head is not a grey/],
    [vector('Wet Color Multiply',undefined),noWet,/Wet Color Multiply of the head is not a grey/],
    [{switches:{'Basecolor Cavity Adjustments':undefined}},noCavity,/Cavity Adjustments of the head was not read/],
    [{switches:{'Use Extra Shadowing':undefined}},noShadow,/Use Extra Shadowing of the head was not read/],
    [{scalars:{'Eyelashes Shadow':1.5}},noShadow,/Eyelashes Shadow of the head is not from 0 to 1/],
    [{scalars:{'Eyelashes Shadow':-.5}},noShadow,/Eyelashes Shadow of the head is not from 0 to 1/]]
  for(const [change,expected,why] of cases){
    const own=tints(.5,.75)
    const head={...own,...change,vectors:{...own.vectors,...change.vectors}}
    const out=await bake({head,cavity:folds,changes})
    assert.equal(shadeOf(out),byte(expected),String(why))
    assert.equal(out.shade.length,1,String(why))
    assert.match(out.shade[0],why)
    for(const slot of skinMaps)assert.deepEqual(out.maps[slot],usual.maps[slot],slot+' '+why)
  }
  for(const part of ['Convexity','Micro Cavity']){
    const name='Basecolor '+part+' Color Multiply'
    const out=await bake({body:{vectors:{[name]:[.5,1,1,1]}}})
    assert.deepEqual(out.shade,[name+' of the body is not 1.'])
  }
})

test('a switch which the material turns off is neutral and is not named',async()=>{
  const changes={...wetAll,...lashAll()}
  for(const [name,expected] of [['Basecolor Cavity Adjustments',1-.75*.5],['Use Extra Shadowing',1-.5*.75]]){
    const out=await bake({head:{...tints(.5,.75),switches:{[name]:false}},cavity:folds,changes})
    assert.equal(shadeOf(out),byte(expected),name)
    assert.deepEqual(out.shade,[],name)
  }
  // Use Wet has to be on for the head, so only the two others can be off there.
  const body=await bake({body:{switches:{'Basecolor Cavity Adjustments':false}}})
  assert.equal(shadeOf(body,'Body'),0)
  assert.deepEqual(body.shade,[])
})

test('without usable extra shadows the other tints stay and the reason is named',async()=>{
  const flipped={[shadowPath+'.uasset']:{...solid(255,0,0,255),changed:['AdjustBrightness']}}
  const out=await bake({head:tints(.5,1),cavity:folds,changes:flipped})
  assert.equal(shadeOf(out),byte(.5))
  assert.deepEqual(out.shade,['T_extra_shadows is changed by its settings AdjustBrightness.'])
  const loaded=textures()
  loaded.delete(shadowPath+'.uasset')
  const gone=await bakeSkin(numbers(),geometry(),{cavity:async()=>undefined,load:async name=>{
    if(!loaded.has(name))throw Error('No '+name)
    return loaded.get(name)
  }})
  assert.equal(shadeOf(gone),0)
  assert.match(gone.shade.join(),/^T_extra_shadows was not read: No Lookdev_UHM/)
  // Without a shadow of the lashes the file is not asked for.
  assert.ok(!(await bake({head:noLash})).loaded.includes(shadowPath+'.uasset'))
})

test('every reason about the darkening is shown in Chinese',async()=>{
  const reasons=[]
  const off={switches:{'Basecolor Cavity Adjustments':undefined}}
  const broken={vectors:Object.fromEntries(['Basecolor Concavity','Basecolor Convexity','Basecolor Micro Cavity','Wet']
    .map(name=>[name+' Color Multiply',[.5,.6,.5,1]]))}
  // The switches which are not read hide the tints of the cavity, so there are two bakes.
  for(const [head,body] of [[{switches:{...off.switches,'Use Extra Shadowing':undefined}},off],
    [{...broken,scalars:{'Eyelashes Shadow':1.5}},broken]])reasons.push(...(await bake({head,body})).shade)
  const flipped={[shadowPath+'.uasset']:{...solid(255,0,0,255),changed:['AdjustBrightness','AdjustCurve']}}
  reasons.push(...(await bake({changes:flipped})).shade)
  const folder='The MetaHuman folder was not found or cannot be opened. Connect its disk and try again.'
  for(const cause of ['The file is not in your MetaHuman folder: '+shadowPath+'.uasset',folder,'no memory']){
    const loaded=textures()
    const out=await bakeSkin(numbers(),geometry(),{cavity:async()=>undefined,load:async name=>{
      if(name===shadowPath+'.uasset')throw Error(cause)
      return loaded.get(name)
    }})
    reasons.push(...out.shade)
  }
  const chinese=[
    '未读取头部的 Basecolor Cavity Adjustments。',
    '未读取头部的 Use Extra Shadowing。',
    '未读取身体的 Basecolor Cavity Adjustments。',
    '头部的 Basecolor Concavity Color Multiply 不是 0 到 1 之间的灰色。',
    '头部的 Basecolor Convexity Color Multiply 不等于 1。',
    '头部的 Basecolor Micro Cavity Color Multiply 不等于 1。',
    '头部的 Wet Color Multiply 不是 0 到 1 之间的灰色。',
    '头部的 Eyelashes Shadow 不在 0 到 1 之间。',
    '身体的 Basecolor Concavity Color Multiply 不是 0 到 1 之间的灰色。',
    '身体的 Basecolor Convexity Color Multiply 不等于 1。',
    '身体的 Basecolor Micro Cavity Color Multiply 不等于 1。',
    'T_extra_shadows 已被其设置修改：AdjustBrightness, AdjustCurve。',
    '未读取 T_extra_shadows：您的 MetaHuman 文件夹中没有该文件：'+shadowPath+'.uasset',
    '未读取 T_extra_shadows：找不到或无法打开 MetaHuman 文件夹。请连接它所在的磁盘后重试。',
    '未读取 T_extra_shadows：no memory']
  // Strings which only look alike are left to others.
  const others=['Use Extra Shadowing of the body was not read.','Wet Color Multiply of the body is not a grey from 0 to 1.',
    'Roughness Global Multiply of the head is not 1.']
  useLocale(await loadLocale('zh-CN'))
  try{
    assert.deepEqual(reasons.map(translate),chinese)
    assert.deepEqual(others.map(translate),others)
  }finally{useLocale()}
})

test('the darkening changes no other map',async()=>{
  const changes={...wetAll,...lashAll()}
  const plain=await bake({head:noLash,changes}),dark=await bake({head:tints(.5,.5),cavity:folds,changes})
  const same=await bake({head:noLash,cavity:folds,changes})
  for(const slot of Object.keys(plain.maps).filter(slot=>!slot.endsWith('Shade')))
    assert.deepEqual(dark.maps[slot],same.maps[slot],slot)
})

test('the slots carry the numbers, and Humanoit\'s own effects are off',()=>{
  const slots=skinSlots(numbers(),skinLobes(profile()),{head:.01,body:.02},1.5)
  assert.deepEqual(Object.keys(slots),['LOD0','Body'])
  assert.deepEqual([slots.LOD0.microTile,slots.Body.microTile,slots.LOD0.roughGain,slots.LOD0.specGain,
    slots.LOD0.strength,slots.Body.lobeMix],[.01,.02,1.5,.5,1,.25])
  const effects=['Texture','Flush','Freckles','BodyDefinition','Joint','Eye','Mottle','Oil','Gloss','Zone','Fuzz',
    'Sweat','CheekOil','OilBreak','MapSheen','Normal','Crevice','Lines','Dry','Grain','PoreZone','Sun','Spots',
    'BodySpots','TileBump','TileRough','TileColor','TileTint'].map(name=>'skin'+name)
  for(const key of [...effects,'lipTint','lipGloss','lipWetness','lipFine','nailTint'])assert.equal(skinLook[key],0,key)
  assert.equal(skinLook.skinIOR,1.5)
  assert.ok(Math.abs(skinLook.skinSpecular-100/1.56)<1e-9)
  assert.ok(!Object.hasOwn(skinLook,'skinRoughness'))
})

// The folder of the user with made up assets, for the page side.
const info=name=>struct('MaterialParameterInfo',{Name:nameValue(name)})
const stem=path=>path.slice(path.lastIndexOf('/')+1)
const ref=name=>object(mount+name+'.'+stem(name))
const expression=(kind,name,props)=>({cls:'MaterialExpression'+kind,name:kind+'_'+name.replace(/[ -]/g,''),
  props:{ParameterName:nameValue(name),...props}})
const master=(path,{scalars={},switches={},vectors={},textures:maps={}})=>asset({exports:[
  {cls:'Material',name:stem(path),props:{}},
  ...Object.entries(scalars).map(([name,v])=>expression('ScalarParameter',name,{DefaultValue:float(v)})),
  ...Object.entries(switches).map(([name,v])=>expression('StaticSwitchParameter',name,{DefaultValue:bool(v)})),
  ...Object.entries(vectors).map(([name,v])=>expression('VectorParameter',name,{DefaultValue:color(...v)})),
  ...Object.entries(maps).map(([name,v])=>expression('TextureSampleParameter2D',name,{Texture:ref(v)}))]})
const instance=(path,parent,{scalars={},switches={}}={})=>asset({exports:[{cls:'MaterialInstanceConstant',
  name:stem(path),props:{Parent:ref(parent),
    ScalarParameterValues:list([['Unused',0],...Object.entries(scalars)].map(([name,v])=>
      struct('ParameterValue',{ParameterInfo:info(name),ParameterValue:float(v)}))),
    StaticParametersRuntime:struct('StaticParameterSet',{StaticSwitchParameters:list(
      [['Unused',false],...Object.entries(switches)].map(([name,v])=>struct('StaticSwitchParameter',
        {Value:bool(v),ParameterInfo:info(name),bOverride:bool(true)})))})}}]})

const teethScalars={'Plaque Amount':0,'Mouth Occlusion Amount':1,'Teeth Sharp Normal Strength':1,
  'Gum Line Roughness Offset':0,'Gums Micro Normal Tiling':1,'Teeth Micro Normal Tiling':1,
  'Tongue Micro Normal Tiliing':1}
for(const name of ['Gums','Teeth','Gum Line','Tongue'])Object.assign(teethScalars,
  {[name+' Basecolor Hue']:0,[name+' Basecolor Saturation']:0,[name+' Basecolor Value']:1})
for(const part of ['Gums','Teeth','Tongue'])Object.assign(teethScalars,{[part+' Normal Strength']:1,
  [part+' Roughness']:.5,[part+' Specular']:.25,[part+' Detail Normal Strength']:.5,[part+' Micro Normal Strength']:.5})
const teeth={scalars:teethScalars,
  vectors:Object.fromEntries(['Gums Basecolor Multiply','Teeth Basecolor Multiply','Teeth Edge Color Multiply',
    'Gum Line Basecolor Multiply','Tongue Basecolor Multiply'].map(name=>[name,[1,1,1,1]])),
  switches:{'Use Detail Normal':true,'Use Micro Normal':true,'Use Mouth Occlusion':true,'Use Gum Line Adjustments':true},
  textures:{BaseColor:'Teeth/Base',Normal:'Teeth/Normal','Detail Normal':'Teeth/Detail'}}

// A texture asset with the name of its file, stored as BGRA.
const packed=(path,at,channels=4)=>{
  const stored=Uint8Array.from({length:size*size*channels},(_,i)=>{
    const texel=Math.floor(i/channels),colour=at(texel%size,Math.floor(texel/size))
    return channels===1?colour[0]:colour[[2,1,0,3][i%4]]
  })
  const format=enumValue('ETextureSourceFormat',channels===1?'TSF_G8':'TSF_BGRA8')
  return asset({exports:[{cls:'Texture2D',name:stem(path),props:{Source:struct('TextureSource',{SizeX:int(size),
    SizeY:int(size),Format:format,CompressionFormat:enumValue('ETextureSourceCompressionFormat','TSCF_None')})}}],
    extraPayloads:[{id:rawHash(stored).subarray(0,20),data:container(stored),size:stored.length}]})
}
const teethTextures=['Teeth/Base','Teeth/Normal','Teeth/Detail','Lookdev_UHM/Teeth/Textures/T_Teeth_SharpNormal',
  'Lookdev_UHM/Teeth/Textures/T_Teeth_Masks_001','Lookdev_UHM/Teeth/Textures/T_Teeth_Masks_002',
  'Lookdev_UHM/Common/Textures/T_MicroDetail001_N']
function contents(){
  const head=parameters('head')
  const files={
    'Materials/MI_Teeth_MHC_UI':instance('Materials/MI_Teeth_MHC_UI','Materials/M_teeth'),
    'Materials/M_teeth':master('Materials/M_teeth',teeth),
    'Materials/MI_Skin_Head_UI_LOD0':instance('Materials/MI_Skin_Head_UI_LOD0','Materials/M_skin'),
    'Materials/MI_Skin_Body_MHC':instance('Materials/MI_Skin_Body_MHC','Materials/MI_Skin_Head_UI_LOD0',{
      scalars:{'Micro Skin Tiling':8,'Micro MaskA Strength':1,'Micro MaskD Strength':0},
      switches:{'Use Face Region Masks':false,'Use Wet':false}}),
    'Materials/M_skin':master('Materials/M_skin',{scalars:head.scalars,vectors:head.vectors,
      switches:{...head.switches,'Use Global Adjustments':true},textures:head.textures}),
    'Materials/DT_SkinMaterialParameterOverrides':table([['1',{'Roughness Global Multiply':.5,'Made Other':2}]]),
    'Lookdev_UHM/Skin/Materials/SSP_skin_unified':profile()}
  for(const name of teethTextures)files[name]=packed(name,()=>[128,128,255,255])
  for(const [name,made] of textures()){
    const path=name.slice(0,-7)
    files[path]=packed(path,(x,y)=>Array.from(
      made.data.subarray(made.channels*(y*size+x),made.channels*(y*size+x+1))),made.channels)
  }
  return files
}
const made=contents()
function folder({changes={},defaults,failing={}}={}){
  const all={...made,...changes}
  const files=Object.keys(all).map(path=>({id:path.toLowerCase(),name:path+'.uasset',payload:'0'.repeat(40),
    format:'TSF_BGRA8',width:0,height:0}))
  const asked=[]
  return {asked,files,
    status:async()=>({state:'installed',classDefaults:!!defaults}),
    defaults:async()=>defaults(),
    file:async id=>{
      asked.push(id)
      if(failing[id])throw failing[id]
      const bytes=all[files.find(file=>file.id===id)?.name.slice(0,-7)]
      return bytes&&{bytes:bytes.slice(),checked:'file'}
    }}
}
function worker(log){
  const w={terminate(){w.terminated=true}}
  const handle=createReader((message,transfer)=>{
    if(message.need)log.push(message.need)
    const data=structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>{if(!w.terminated)w.onmessage({data})})
  },{hash:rawHash,decodePng:async()=>solid(0,0,0,255)})
  w.postMessage=(message,transfer)=>{
    if(message.provided!==undefined)log.push('given')
    const data=message.file?message:structuredClone(message,{transfer:transfer??[]})
    setImmediate(()=>handle(data))
  }
  return w
}
const ask=async(source,{settings={},signal,body=shape(),onWorker}={})=>{
  const log=[]
  const result=await readLook({settings,body,cavities:{},template:async()=>template,signal,
    deps:{...source,decompress,createWorker:()=>{onWorker?.();return worker(log)}}})
  return {...result,log}
}
const reason=(rows,part)=>rows.find(row=>row.part===part)?.reason

test('the groups are read on their own, textures one at a time and materials once',async()=>{
  const source=folder({defaults:async()=>({eyes:{a:1},skin:{'Skin.Roughness':.5},hair:{b:2}})})
  const {mouth,skin,eyes,classDefaults,defaults,log,rows}=await ask(source)
  assert.deepEqual(rows.filter(item=>item.part!=='eyes'),[])
  assert.equal(eyes,undefined)
  assert.deepEqual(classDefaults,{eyes:{a:1},skin:{'Skin.Roughness':.5},hair:{b:2}})
  assert.deepEqual(defaults,{a:1})
  assert.deepEqual(Object.keys(mouth.textures),['mapMouthColor','mapMouthRoughness','mapMouthSpecular','mapMouthNormal'])
  assert.equal(Object.keys(skin.textures).length,10)
  assert.deepEqual(skin.shade,[])
  assert.deepEqual([skin.slots.LOD0.roughGain,skin.gain.from,skin.checked,mouth.checked],
    [.5,'class-defaults.json','file','file'])
  // One request for a texture, one answer, then the next.
  assert.ok(log.length>20)
  log.forEach((entry,i)=>assert.equal(entry==='given',i%2===1,i+' '+entry))
  for(const name of ['materials/m_skin','materials/mi_skin_head_ui_lod0','materials/m_teeth'])
    assert.equal(source.asked.filter(id=>id===name).length,1,name)
})

test('a group which fails leaves the others',async()=>{
  const noSkin=await ask(folder({changes:{'Materials/MI_Skin_Body_MHC':undefined}}))
  assert.ok(noSkin.mouth&&!noSkin.skin)
  assert.match(reason(noSkin.rows,'skin material'),/missing file Materials\/MI_Skin_Body_MHC/)
  const noMouth=await ask(folder({failing:{'teeth/base':Error('Too many requests.')}}))
  assert.ok(noMouth.skin&&!noMouth.mouth)
  assert.match(reason(noMouth.rows,'teeth'),/Too many requests/)
  const gone=await ask(folder({changes:{[regular+'T_region_noises_2']:undefined}}))
  assert.match(reason(gone.rows,'skin material'),/not in your MetaHuman folder/)
  // Bad eye settings do not stop the mouth and the skin.
  for(const settings of [{},{EyesSettings:3}]){
    const out=await ask(folder(),{settings})
    assert.ok(out.mouth&&out.skin)
    assert.match(reason(out.rows,'eyes'),/no valid eye settings/)
  }
  assert.match(reason((await ask(folder(),{body:{}})).rows,'skin material'),/layout/)
})

const atIndex=index=>({settings:{SkinSettings:{Skin:{FaceTextureIndex:index}}}})
const tablePath='Materials/DT_SkinMaterialParameterOverrides'

test('the row of the face texture index goes over the materials, any index keeps the skin',async()=>{
  // A texel of the face where two zones add up to more than 1.
  const roughness=out=>value({maps:out.skin.textures},'mapFaceRoughness',1,5)
  const plain=await ask(folder()),changed=await ask(folder(),atIndex(1))
  assert.deepEqual([roughness(plain),roughness(changed)],[255,byte(.8)])
  assert.equal(value({maps:changed.skin.textures},'mapBodyRoughness',1,5),byte(.4))
  assert.deepEqual(plain.skin.overrides,{index:0,found:false,reason:undefined,unused:[]})
  assert.deepEqual(changed.skin.overrides,{index:1,found:true,reason:undefined,unused:['Made Other']})
  for(const index of [-1,99999]){
    const out=await ask(folder(),atIndex(index))
    assert.deepEqual([out.skin.overrides.found,roughness(out)],[false,255],String(index))
  }
  const part=await ask(folder(),atIndex(1.5))
  assert.match(part.skin.overrides.reason,/not a whole number/)
  assert.equal(roughness(part),255)
  assert.ok(!part.log.includes(tablePath+'.uasset'))
})

test('without a usable table the skin keeps the values of the materials and says why',async()=>{
  const cases=[[folder({changes:{[tablePath]:undefined}}),/not in your MetaHuman folder/],
    [folder({changes:{[tablePath]:profile()}}),/no data table/],
    // What a server which was started before the file was listed answers.
    [folder({failing:{[tablePath.toLowerCase()]:Error('The shared look file could not be read.')}}),/could not be read/]]
  for(const [source,why] of cases){
    const out=await ask(source,atIndex(1))
    assert.ok(out.skin&&!reason(out.rows,'skin material'))
    assert.match(out.skin.overrides.reason,why)
    assert.equal(value({maps:out.skin.textures},'mapFaceRoughness',1,5),255)
    assert.equal(out.skin.checked,'file')
  }
  const control=new AbortController(),source=folder(),file=source.file
  source.file=async id=>{
    if(id!==tablePath.toLowerCase())return file(id)
    control.abort()
    throw control.signal.reason
  }
  await assert.rejects(ask(source,{signal:control.signal}),{name:'AbortError'})
})

test('the report says what came from the table',async()=>{
  const at=async(index,source=folder())=>(await load(source,{
    skin:{Skin:struct('SkinProperties',{FaceTextureIndex:int(index)})}})).report
  const part='face texture skin values'
  const found=row(await at(1),part)
  assert.deepEqual([found.use,found.deviation],['applied','Not carried over: Made Other.'])
  assert.match(found.reason,/index 1 come from/)
  assert.match(row(await at(2),part).reason,/index 2 has no values of its own/)
  const none=row(await at(1,folder({changes:{[tablePath]:undefined}})),part)
  assert.deepEqual([none.read,none.use],['unread','not-applied'])
  assert.match(none.reason,/materials are used\. The file is not in your MetaHuman folder/)
})

test('an abort while a group is read stops everything',async()=>{
  const control=new AbortController()
  await assert.rejects(ask(folder(),{signal:control.signal,onWorker:()=>queueMicrotask(()=>control.abort())}),{name:'AbortError'})
})

// The whole import.
const runtime={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:gui=>gui.slice(0,1)},
  fitter:{fitter:{fromRaw:raw=>Float64Array.from(raw)}},...shape()}
const bodyState=changes=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
  j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
  axes:new Float32Array(9*bones),delta:1,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,evaluatePose:false,type:18,...changes})
const tools={
  project:key=>({key,name:'Untitled',attachments:{},head:{},look:{shade:'clay',skinMottle:.5,skinRoughness:.75},targets:{},
    solved:null,bodyDelta:0,pose:'relaxed'}),
  encodeBody:(b,frame,{delta,type})=>bodyState({delta,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:()=>({}),canPlaceMaps:async()=>true
}
const hero=(synthesized={Normal:png(32,32),Cavity:png(32,32)},skin)=>
  character({states:{body:body5(),face:face(1)},synthesized,props:{},skin})
async function load(source,{deps={},build={},synthesized,skin}={}){
  const bytes=hero(synthesized,skin),log=[]
  return prepareMetaHumanProject({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer},
    {decompress,deps:{createWorker:()=>worker(log),body:async()=>runtime,lookDeps:source,template:async()=>template,
      build:(read,{body,save,look})=>buildMetaHumanProject(read,{body,save,look,tools:{...tools,...build}}),
      save:async(made,name,meta)=>({id:Buffer.from(rawHash(made)).toString('hex'),name,...meta}),
      read:async()=>new Uint8Array(0),migrate:async()=>{},paintLayout:async()=>{},...deps}})
}
const skinSlotNames=['mapFaceRoughness','mapBodyRoughness','mapFaceSpecular','mapBodySpecular','mapFaceMicroMask',
  'mapBodyMicroMask','mapFaceShade','mapBodyShade','mapMicroNormal','mapMicroCavity']
const mouthSlotNames=['mapMouthColor','mapMouthRoughness','mapMouthSpecular','mapMouthNormal']
const row=(report,part)=>report.rows.find(item=>item.part===part)

test('an import takes the mouth and the skin and keeps its origin',async()=>{
  const {state,report}=await load(folder())
  for(const slot of [...skinSlotNames,...mouthSlotNames])assert.equal(state.attachments[slot]?.epic,true,slot)
  assert.deepEqual(skinSlotNames.filter(slot=>state.attachments[slot].chart==='petite-v1'),
    ['mapMicroNormal','mapMicroCavity'])
  assert.ok(mouthSlotNames.every(slot=>state.attachments[slot].chart==='petite-v1'))
  assert.deepEqual(state.look.mouthMaps,{enabled:true,ids:{color:state.attachments.mapMouthColor.id,
    roughness:state.attachments.mapMouthRoughness.id,specular:state.attachments.mapMouthSpecular.id,
    normal:state.attachments.mapMouthNormal.id}})
  const {look}=state
  assert.deepEqual([look.textureOverrides,look.textureDirectX,look.shade,look.mapFaceDetail,look.skinMottle,
    look.skinIOR,look.skinRoughness],[true,true,'studio',0,0,1.5,.75])
  assert.equal(checkedMaterialSet(JSON.parse(JSON.stringify(look.creatorMaterials))).items.Body.microTile,
    look.creatorMaterials.items.Body.microTile)
  assert.equal(row(report,'skin material').use,'applied')
  assert.match(row(report,'skin material').reason,/no roughness multiplier, so it is 1/)
  assert.ok(row(report,'body cavity')&&!row(report,'face cavity'))
  assert.equal(row(report,'Cavity').use,'applied')
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
  assert.deepEqual(state.metahumanSource.look,{eyes:{state:'not-applied',checked:false},
    mouth:{state:'applied',checked:'file'},skin:{state:'applied',checked:'file'}})
  assert.deepEqual(checkedSource(JSON.parse(JSON.stringify(state.metahumanSource))),state.metahumanSource)
})

test('what of the darkening was not taken is a row, and the skin stays applied',async()=>{
  const {state,report}=await load(folder({changes:{[shadowPath]:undefined}}))
  for(const slot of skinSlotNames)assert.ok(state.attachments[slot],slot)
  const rows=report.rows.filter(item=>item.part==='skin material not carried over')
  assert.equal(row(report,'skin material').use,'applied')
  assert.doesNotMatch(rows[0].reason,/Wet Color Multiply/)
  assert.match(rows[0].reason,/mouth cavity and the ambient occlusion/)
  assert.equal(rows.length,2)
  assert.match(rows[1].reason,/^T_extra_shadows was not read: The file is not in your MetaHuman folder/)
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
})

test('without the skin the project keeps Humanoit\'s own effects',async()=>{
  const {state,report}=await load(folder({changes:{'Materials/MI_Skin_Body_MHC':undefined}}))
  assert.ok(skinSlotNames.every(slot=>!state.attachments[slot]))
  assert.deepEqual([state.look.skinMottle,state.look.creatorMaterials,state.look.mouthMaps.enabled],[.5,undefined,true])
  assert.equal(row(report,'skin material').use,'not-applied')
  assert.equal(row(report,'Cavity').use,'not-applied')
  assert.equal(state.metahumanSource.look.skin.state,'not-applied')
})

const native=migrate=>({body:async()=>({...runtime,nativeOnly:true}),migrate})

test('on a native body the skin maps are moved on their own',async()=>{
  const calls=[]
  await load(folder(),{deps:native(async(body,state,read,save,options)=>calls.push(options))})
  assert.equal(calls.length,2)
  assert.ok(calls[0].fill&&!calls[0].slots.includes('mapFaceRoughness')&&calls[0].slots.includes('mapFaceNormal'))
  assert.deepEqual(calls[1].slots,skinSlotNames.slice(0,8))
  assert.deepEqual([calls[0].least,calls[1].least],[4096,undefined])
})

test('skin maps which cannot be moved are taken back, colour and normals stay',async()=>{
  // No cavity of the face, and a skin setting which is named on its own.
  const options={synthesized:{Normal:png(32,32)},
    skin:{Skin:struct('SkinProperties',{Roughness:float(1)})}}
  const rows=['face texture skin values','skin material not carried over','face cavity','body cavity']
  const applied=(await load(folder(),options)).report
  for(const part of rows)assert.ok(row(applied,part),part)
  assert.match(row(applied,'skin tone and material').reason,/^Only the roughness.* micro relief and color shading of/)
  // Both fixed rows of the skin have their translation.
  const chinese=JSON.parse(await readFile(new URL('../../src/app/i18n/zh-CN.json',import.meta.url),'utf8'))
  for(const part of ['skin tone and material','skin material not carried over'])
    assert.ok(chinese[row(applied,part).reason],part)
  // The row of the applied skin is composed by a rule and names the darkening.
  const {reason}=row(applied,'skin material')
  assert.match(reason,/^Roughness, specular, micro relief, color shading and /)
  useLocale(await loadLocale('zh-CN'))
  try{assert.match(translate(reason),/^粗糙度、高光、微观起伏、颜色暗化和两个反射瓣来自/)}
  finally{useLocale()}
  const {state,report}=await load(folder(),{...options,deps:native(async(body,state,read,save,{slots})=>{
    if(!slots.includes('mapFaceNormal'))throw Error('no memory')
  })})
  for(const part of rows)assert.equal(row(report,part),undefined,part)
  assert.equal(row(report,'skin tone and material').reason,'Humanoit has no matching skin material.')
  assert.equal(state.metahumanReport,report)
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(report))),report)
  assert.ok(skinSlotNames.every(slot=>!state.attachments[slot]))
  assert.ok(state.attachments.mapFaceNormal&&state.attachments.mapMouthColor)
  assert.deepEqual([state.look.skinMottle,state.look.skinIOR,state.look.creatorMaterials,state.look.textureOverrides,
    state.look.textureDirectX],[.5,undefined,undefined,true,true])
  assert.deepEqual([row(report,'skin material').use,row(report,'Cavity').use,row(report,'Normal').use],
    ['not-applied','not-applied','applied'])
  assert.equal(state.metahumanSource.look.skin.state,'not-applied')
  assert.equal(state.metahumanSource.look.mouth.state,'applied')
})

test('the switches stay only for what is left',async()=>{
  const failing=slot=>native(async(body,state,read,save,{slots})=>{
    if(!slot||slots.includes(slot))throw Error('no memory')
  })
  const skinOnly=(await load(folder(),{deps:failing('mapFaceNormal')})).state
  assert.equal(skinOnly.attachments.mapFaceNormal,undefined)
  assert.deepEqual([skinOnly.look.textureOverrides,skinOnly.look.textureDirectX],[true,true])
  const bare=folder({changes:{'Materials/MI_Teeth_MHC_UI':undefined}})
  const none=(await load(bare,{deps:failing()})).state
  assert.deepEqual([none.look.textureOverrides,none.look.textureDirectX],[false,undefined])
})

test('the mouth alone brings the normal convention of Unreal with it',async()=>{
  const bare=folder({changes:{'Materials/MI_Skin_Body_MHC':undefined}})
  const {state}=await load(bare,{synthesized:{Cavity:png(32,32)}})
  assert.equal(state.attachments.mapFaceNormal,undefined)
  assert.deepEqual([state.look.textureOverrides,state.look.textureDirectX],[true,true])
})

test('without the map layout the skin stays Humanoit\'s',async()=>{
  const {state,report}=await load(folder(),{build:{canPlaceMaps:async()=>false}})
  assert.ok(skinSlotNames.every(slot=>!state.attachments[slot]))
  assert.equal(state.look.creatorMaterials,undefined)
  assert.match(row(report,'skin material').reason,/layout is not installed/)
})
