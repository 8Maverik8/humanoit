import test from 'node:test'
import assert from 'node:assert/strict'
import {readItemPictures} from '../../src/metahuman/item-pictures.js'
import {asset,character,textureAsset,soft,path,decompress} from './fixture.mjs'

// Tiny made up pictures. The JPEG has only its headers: a first segment and the
// frame header with the size.
const header=(width,height)=>Uint8Array.of(255,216,255,224,0,4,1,2,
  255,192,0,11,8,height>>8,height&255,width>>8,width&255,1,1,17,0)
const jpeg=header(2,1)
// Two pixels in the order blue, green, red, alpha.
const pixels=Uint8Array.of(1,2,3,4,11,12,13,14)
const item=(thumb)=>asset({exports:[{cls:'MetaHumanWardrobeItem',name:'Item',props:{ThumbnailImage:soft(path(thumb))}}]})
const bytes=textures=>character({files:{
  'Hero/WI_Top.uasset':item('Top'),
  ...Object.fromEntries(Object.entries(textures).map(([name,options])=>['Hero/'+name+'.uasset',textureAsset(options)]))}})
const rows=(...sources)=>sources.map(source=>({part:'Outfits',read:'unread',use:'not-applied',source}))
const draw=async image=>image
const read=(textures,options={})=>readItemPictures(bytes(textures),rows(path('WI_Top')),{decompress,draw,...options})

test('a JPEG thumbnail is handed on as it is',async()=>{
  const out=await read({Top:{width:2,height:1,stored:jpeg,compression:'TSCF_JPEG',payload:{method:0}}})
  assert.deepEqual([...out[path('WI_Top')].jpeg],[...jpeg])
})

test('pixels turn to red, green, blue and become opaque, also from differences',async()=>{
  for(const compression of ['TSCF_None','TSCF_UEDELTA']){
    const out=await read({Top:{width:2,height:1,stored:pixels.slice(),compression}})
    const made=out[path('WI_Top')]
    assert.deepEqual([made.width,made.height,[...made.data]],[2,1,[3,2,1,255,13,12,11,255]],compression)
  }
})

test('a picture which cannot be had is left out',async()=>{
  const fine={width:2,height:1,stored:pixels}
  for(const [name,textures,options] of [
    ['missing file',{}],
    ['bad header',{Top:{width:2,height:1,stored:pixels,compression:'TSCF_JPEG'}}],
    ['too large',{Top:{width:2048,height:1,stored:new Uint8Array(8192)}}],
    ['no decompressor',{Top:fine},{decompress:()=>{throw Error('none')}}],
    ['not drawn',{Top:fine},{draw:async()=>{throw Error('no canvas')}}]])
    assert.deepEqual(await read(textures,options),{},name)
})

test('a JPEG whose header names a huge side is not decoded',async()=>{
  for(const stored of [header(32767,1),header(2,1025),header(0,1),jpeg.slice(0,8)]){
    let drawn=0
    const out=await read({Top:{width:2,height:1,stored,compression:'TSCF_JPEG',payload:{method:0}}},
      {draw:async()=>{drawn++;return 'picture'}})
    assert.deepEqual([out,drawn],[{},0])
  }
})

test('only clothing of the package is read, and one failure costs one picture',async()=>{
  const data=character({files:{'Hero/WI_Top.uasset':item('Top'),'Hero/WI_Gone.uasset':item('Gone'),
    'Hero/Top.uasset':textureAsset({width:2,height:1,stored:pixels})}})
  let drawn=0
  const out=await readItemPictures(data,[...rows(path('WI_Gone'),path('WI_Top'),path('WI_Top'),
    '/MetaHumanCharacter/WI_Shared.WI_Shared'),{part:'Hair',source:path('WI_Top')},{part:'packaged clothing',source:'package'}],
  {decompress,draw:async()=>{drawn++;return 'picture'}})
  assert.deepEqual([out,drawn],[{[path('WI_Top')]:'picture'},1])
})

test('a report without clothing does not open the package',async()=>{
  assert.deepEqual(await readItemPictures(Uint8Array.of(1),[{part:'Hair',source:'/Game/x.x'}]),{})
})
