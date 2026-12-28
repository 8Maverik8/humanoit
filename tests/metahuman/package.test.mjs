import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8} from 'fflate'
import {openPackage} from '../../src/metahuman/package.js'
import {archive,manifest,character} from './fixture.mjs'

const one={'Hero.uasset':new Uint8Array(8)}
const rejects=(bytes,reason)=>assert.throws(()=>openPackage(bytes),reason)

test('a valid package lists its entries and unpacks one at a time',()=>{
  const out=openPackage(character({textures:{T_D:{}}}))
  assert.equal(out.character,'Hero.uasset')
  assert.equal(out.name,'Hero')
  assert.equal(out.engineVersion,'5.6')
  assert(out.files.has('Hero/T_D.uasset'))
  assert.equal(out.read('Hero/T_D.uasset').length,out.files.get('Hero/T_D.uasset'))
  assert.throws(()=>out.read('Hero/none.uasset'),/missing entry/)
})

test('a byte order mark in the manifest is accepted and local paths are not kept',()=>{
  const out=openPackage(archive(one,'\ufeff'+JSON.stringify(manifest({assetData:{objectPath:'/Users/someone/x'}}))))
  assert(!JSON.stringify({...out,files:[...out.files]}).includes('someone'))
})

test('every other kind of package is refused with a reason',()=>{
  rejects(archive(one,manifest({assetType:'CharacterAssembly'})),/assembled characters are not supported/)
  rejects(archive(one,manifest({assetType:'SkeletalClothing'})),/clothing/)
  rejects(archive(one,manifest({assetType:'OutfitClothing'})),/clothing/)
  rejects(archive(one,manifest({assetType:'Groom'})),/hair/)
  rejects(archive(one,manifest({assetType:'constructor'})),/unknown asset type/)
  rejects(archive(one,manifest({},{bIsEditableCharacter:false})),/not editable/)
  rejects(archive({...one,'Other.uasset':new Uint8Array(8)}),/several assets/)
  rejects(archive(one,manifest({},{numUniqueCharacters:2})),/several assets/)
  rejects(archive({'Hero/T.uasset':new Uint8Array(8)}),/no character asset/)
  rejects(archive(one,null),/no Manifest/)
  rejects(archive(one,'{broken'),/unreadable Manifest/)
  rejects(archive(one,' '.repeat(2**20+1)),/manifest size/)
})

const kinds=['Character','OutfitClothing']
const outfit=(changes={},details={})=>manifest({assetType:'OutfitClothing',...changes},details)

test('outfit clothing is read only when the caller asks for it',()=>{
  const bytes=archive(one,outfit({},{bIsEditableCharacter:undefined,numUniqueCharacters:2}))
  rejects(bytes,/clothing packages are not supported/)
  const out=openPackage(bytes,{kinds})
  assert.deepEqual([out.kind,out.root,out.others,out.folder],['OutfitClothing','Hero.uasset',[],'/game/characters/hero/'])
  assert.ok(!Object.hasOwn(out,'character'))
})

test('the main asset of clothing is the one which the object path names',()=>{
  const two={'Extra.uasset':new Uint8Array(8),'HERO.uasset':new Uint8Array(8),'Hero/T.uasset':new Uint8Array(8)}
  const out=openPackage(archive(two,outfit()),{kinds})
  assert.deepEqual([out.root,out.others,out.folder],['HERO.uasset',['Extra.uasset'],'/game/characters/hero/'])
  for(const objectPath of ['/Game/A/None.None','/Game/A/Hero.Other','Hero.Hero',undefined])
    assert.throws(()=>openPackage(archive(two,outfit({assetData:{objectPath}})),{kinds}),/the main asset is not determined/)
  assert.throws(()=>openPackage(archive({'Hero/T.uasset':new Uint8Array(8)},outfit()),{kinds}),/the main asset is not determined/)
})

test('other kinds stay refused and a character is told apart from clothing',()=>{
  for(const [assetType,reason] of [['SkeletalClothing',/clothing packages/],['Groom',/hair/],['CharacterAssembly',/assembled/],['constructor',/unknown asset type/]])
    assert.throws(()=>openPackage(archive(one,manifest({assetType})),{kinds:[...kinds,assetType]}),reason)
  assert.throws(()=>openPackage(archive(one),{kinds:['OutfitClothing']}),/this package is a character, not clothing/)
  const out=openPackage(archive(one),{kinds})
  assert.deepEqual([out.kind,out.character,out.root,out.others],['Character','Hero.uasset','Hero.uasset',[]])
  assert.throws(()=>openPackage(archive({...one,'Other.uasset':new Uint8Array(8)}),{kinds}),/several assets/)
})

test('unsafe and duplicate entry names are refused',()=>{
  for(const name of ['../x.uasset','Hero/../../x','/etc/x','Hero\\x','C:/x','Hero//x','./x'])
    rejects(archive({...one,[name]:strToU8('x')}),/unsafe entry path/)
  rejects(archive({...one,'hero.uasset':new Uint8Array(1)}),/duplicate entry/)
})

// Changes one number of the central directory record of the asset, which
// follows that of the manifest.
const edited=(bytes,offset,value,method='setUint32')=>{
  const out=bytes.slice(),v=new DataView(out.buffer)
  let at=0,found=0
  while(found<2)if(v.getUint32(at++,true)===0x02014b50)found++
  v[method](at-1+offset,value,true)
  return out
}

test('the character folder comes from the object path of the root file',()=>{
  const folder=objectPath=>openPackage(archive(one,manifest({assetData:{objectPath}}))).folder
  assert.equal(folder('/Game/A/HERO.Hero'),'/game/a/')
  for(const path of ['/Game/A/Other.Other','/Game/A/Hero.Other','Hero.Hero','/Game/A/Hero',undefined,5])assert.equal(folder(path),null)
})

test('a single entry above its limit, a short entry and unreadable data are refused',()=>{
  const bytes=archive(one)
  // Above the limit of one entry, below the limit of the whole.
  assert.throws(()=>openPackage(edited(bytes,24,400*2**20)),/unpacked size/)
  const short=openPackage(edited(bytes,24,100))
  assert.throws(()=>short.read('Hero.uasset'),/truncated entry/)
  const unknown=openPackage(edited(bytes,10,99,'setUint16'))
  assert.throws(()=>unknown.read('Hero.uasset'),/MetaHuman package · unreadable archive/)
  assert.throws(()=>openPackage(new Uint8Array(100)),/MetaHuman package · unreadable archive/)
})

test('damaged and oversized archives are refused',()=>{
  const bytes=archive(one)
  rejects(bytes.subarray(0,bytes.length-30),/zip|MetaHuman/i)
  rejects(new Uint8Array(0),/archive size/)
  const huge=bytes.slice(),v=new DataView(huge.buffer)
  let at=0
  while(v.getUint32(at,true)!==0x02014b50)at++
  v.setUint32(at+24,0x40000000,true)
  rejects(huge,/unpacked size/)
  rejects(archive(Object.fromEntries(Array.from({length:600},(_,i)=>['Hero/'+i,new Uint8Array(1)]))),/unpacked size/)
})
