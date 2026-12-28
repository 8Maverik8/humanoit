// What a project keeps about its MetaHuman file. All values are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {checkedSource,sourceRecord} from '../../src/metahuman/source.js'
import {readMetaHuman} from '../../src/metahuman/read.js'
import {character,decompress,selection,list} from './fixture.mjs'

const result=(changes={})=>({engineVersion:'9.9.0',settings:{SkinSettings:{Skin:{Roughness:.5}}},
  slots:{Basecolor:{source:'override'},Body_Normal:{source:'synthesized'},Cavity:{source:'absent'}},
  grooms:{hair:'/MetaHumanCharacter/Hair/One.One'},...changes})
const eyes={patterns:{left:'Iris002',right:'Iris004'},absentEyes:['EyeLeft.Sclera.Tint'],eyes:{checked:'pixels'}}

test('the record holds where each part came from',()=>{
  assert.deepEqual(sourceRecord(result(),eyes),{version:1,engineVersion:'9.9.0',iris:{left:'Iris002',right:'Iris004'},
    slots:{Basecolor:'override',Body_Normal:'synthesized',Cavity:'absent'},faceOverrides:true,roughness:.5,
    absentEyes:['EyeLeft.Sclera.Tint'],grooms:{hair:'/MetaHumanCharacter/Hair/One.One'},
    look:{eyes:{state:'applied',checked:'pixels'},mouth:{state:'not-applied',checked:false},
      skin:{state:'not-applied',checked:false}}})
  const bare=sourceRecord(result({settings:{},slots:{Body_Normal:{source:'override'}},grooms:undefined}),
    {patterns:{},absentEyes:[]})
  assert.deepEqual([bare.faceOverrides,'roughness' in bare,bare.iris,bare.grooms,bare.look.eyes],
    [false,false,{},{},{state:'not-applied',checked:false}])
})

test('the hairstyles in the record are optional, and kept when they are sound',()=>{
  const good=sourceRecord(result(),eyes)
  const with_=look=>({...good,look:{...good.look,...look}})
  const entries={hair:{state:'applied',checked:'file'},brows:{state:'applied',checked:false},
    lashes:{state:'not-applied',checked:false}}
  assert.deepEqual(checkedSource(with_(entries)),with_(entries))
  assert.deepEqual(checkedSource(good),good)
  for(const hair of [{state:'maybe',checked:false},{state:'applied'},null])
    assert.equal(checkedSource(with_({hair})),undefined,JSON.stringify(hair))
})

test('unknown entries are dropped and a damaged record is refused',()=>{
  const good=sourceRecord(result(),eyes)
  assert.deepEqual(checkedSource({...good,folder:'/Users/someone',look:{...good.look,beard:{}},
    grooms:{...good.grooms,beard:'/MetaHumanCharacter/Hair/Two.Two'}}),good)
  for(const damage of [{version:2},{engineVersion:'a b'},{iris:{left:'Iris044'}},{slots:{Basecolor:'elsewhere'}},
    {slots:null},{faceOverrides:1},{roughness:'0.5'},{absentEyes:['/tmp/x']},{grooms:{hair:'/Users/a/b.c'}},
    {grooms:{hair:'/MetaHumanCharacter/'+'a'.repeat(260)+'.a'}},{look:{}},
    {look:{...good.look,eyes:{state:'applied',checked:true}}}])
    assert.equal(checkedSource({...good,...damage}),undefined,JSON.stringify(damage))
  for(const value of [undefined,null,[],'x'])assert.equal(checkedSource(value),undefined)
  // The record has a size limit.
  const many=Object.fromEntries(Array.from({length:700},(_,i)=>['Slot'+i+'a'.repeat(40),'absent']))
  assert.equal(checkedSource({...good,slots:many}),undefined)
})

test('the reader names one worn groom of Epic per kind',async()=>{
  const epic=name=>'/MetaHumanCharacter/Grooms/'+name+'.'+name
  const read=async items=>(await readMetaHuman(character({instance:{SlotSelections:list(items.map(([slot,path])=>selection(slot,path)))}}),
    {decompress})).grooms
  assert.deepEqual(await read([['Hair',epic('A')],['Eyebrows',epic('B')],['Eyelashes',epic('C')],['Beard',epic('D')]]),
    {hair:epic('A'),brows:epic('B'),lashes:epic('C')})
  assert.deepEqual(await read([['Hair',epic('A')],['Hair',epic('B')],['Eyebrows','/Game/Own/C.C']]),{})
})
