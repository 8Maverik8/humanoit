import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8} from 'fflate'
import {readMetaHuman,faceSlots,bodySlots} from '../../src/metahuman/read.js'
import {character,characterAsset,textureAsset,textureSet,selection,archive,manifest,decompress,body5,face,png,path,container,
  struct,soft,list,map,bool,int,float,asset,nameValue,characterGuid,bagMap,itemKey} from './fixture.mjs'

const states={body:body5(),face:face()}
const pixels=new Uint8Array([1,2,3,255,4,5,6,255,7,8,9,255,10,11,12,255])
const textures={T_D:{width:2,height:2,stored:pixels},T_N:{width:2,height:2,stored:pixels,settings:'TC_Normalmap'}}
const synthesized={Basecolor:png(),Normal:png()}
const entries=(out,part)=>out.report.filter(r=>r.part===part)
const only=(out,part)=>{const found=entries(out,part);assert.equal(found.length,1,part);return found[0]}
const full=options=>character({states,textures,synthesized,
  overrides:{face:{Basecolor:'T_D'},body:{Body_Normal:'T_N'}},...options})

test('a complete package gives states, textures and one entry per part',async()=>{
  const out=await readMetaHuman(full(),{decompress})
  assert.equal(out.states.body.version,5)
  assert.equal(out.states.face.version,1)
  assert.deepEqual(out.states.body.bytes,states.body)
  assert.deepEqual(out.states.face.bytes,states.face)
  assert.deepEqual(Array.from(out.textures['Hero/T_D.uasset'].data.subarray(0,4)),[3,2,1,255])
  assert.equal(out.textures['Hero/T_N.uasset'].settings,'TC_Normalmap')
  assert.equal(out.textures['Hero/T_N.uasset'].name,'T_N')
  assert.equal(out.textures['Hero/T_N.uasset'].entry,'Hero/T_N.uasset')
  assert.equal(Object.getPrototypeOf(out.textures),null)
  assert.equal(out.slots.Basecolor.source,'override')
  assert.equal(out.slots.Basecolor.texture,'Hero/T_D.uasset')
  assert.equal(out.cannotAssemble,null)
  assert.equal(out.slots.Normal.source,'synthesized')
  assert.equal(out.slots.Cavity.source,'absent')
  assert.equal(out.synthesized.face.Normal.width,4)
  assert.deepEqual(entries(out,'Basecolor').map(r=>[r.read,r.use]),[['read','applied'],['read','replaced']])
  assert.deepEqual(out.warnings,[])
  for(const slot of [...faceSlots,...bodySlots])assert(entries(out,slot).length,slot)
  for(const part of ['face state','body state','settings'])assert.equal(only(out,part).read,'read')
  for(const part of ['face dna','body dna','Hair','Eyebrows','Cavity'])assert.equal(only(out,part).read,'absent')
  for(const part of ['eyes','teeth'])assert.equal(only(out,part).read,'needs-epic')
  assert.equal(only(out,'body state').deviation,'checksum not verified')
})

test('a decompressor that checks the hash leaves no deviation',async()=>{
  const out=await readMetaHuman(full(),{decompress:async options=>({data:decompress(options),hashChecked:true})})
  // Payloads stored without compression never reach the decompressor.
  for(const r of out.report)assert.equal(r.deviation,r.source==='synthesized'?'checksum not verified':undefined,r.part)
})

test('textures can be handed over one at a time and are then not kept',async()=>{
  const seen=[]
  const out=await readMetaHuman(full(),{decompress,onTexture:image=>{seen.push([image.name,image.data.length])}})
  assert.deepEqual(seen,[['T_D',16],['T_N',16]])
  assert.equal(out.textures['Hero/T_D.uasset'].data,undefined)
})

test('without a usable decompressor every part is still named',async()=>{
  const broken={
    'No decompressor':undefined,
    'wrong size':()=>new Uint8Array(3),
    'Decompression failed · boom':()=>{throw Error('boom')}
  }
  for(const [reason,use] of Object.entries(broken)){
    const out=await readMetaHuman(full(),{decompress:use})
    for(const part of ['face state','body state']){
      assert.equal(only(out,part).read,'unread')
      assert.match(only(out,part).reason,new RegExp(reason))
    }
    assert.equal(out.states.body,null)
    assert.deepEqual(Object.keys(out.textures),[])
    assert.match(out.cannotAssemble,/face state: .*body state: /)
    assert.equal(entries(out,'Basecolor')[0].read,'unread')
    assert.equal(entries(out,'Basecolor')[0].use,'not-applied')
    assert.equal(out.slots.Basecolor.source,'override')
    // Synthesized textures are stored as they are.
    assert.equal(only(out,'Normal').read,'read')
    assert.equal(out.synthesized.face.Basecolor.height,4)
  }
})

test('DNA is returned when the package has it',async()=>{
  const dna={face:strToU8('DNA face'),body:strToU8('not dna')}
  const out=await readMetaHuman(character({states,dna}),{decompress})
  assert.deepEqual(out.dna.face,dna.face)
  assert.equal(only(out,'face dna').read,'read')
  assert.equal(out.dna.body,null)
  assert.match(only(out,'body dna').reason,/DNA header/)
})

test('a texture in a slot of another type is reported and not moved',async()=>{
  const out=await readMetaHuman(full({overrides:{face:{Basecolor_Animated_CM1:'T_N',Normal:'T_D'}}}),{decompress})
  assert.equal(out.warnings.length,2)
  assert.match(out.warnings[0],/T_N is a normal map.*Basecolor_Animated_CM1/)
  assert.match(out.warnings[1],/T_D is not a normal map.*Normal/)
  assert.equal(out.slots.Basecolor_Animated_CM1.texture,'Hero/T_N.uasset')
  assert.match(only(out,'Basecolor_Animated_CM1').deviation,/normal map/)
})

test('switched off overrides are named and not applied',async()=>{
  const out=await readMetaHuman(full({enabled:false}),{decompress})
  assert.equal(out.slots.Basecolor.source,'synthesized')
  assert.equal(out.slots.Body_Normal.source,'absent')
  const [override,made]=entries(out,'Basecolor')
  assert.equal(override.use,'not-applied')
  assert.match(override.reason,/switched off/)
  assert.equal(made.use,'applied')
  assert.deepEqual(out.warnings,[])
})

test('unknown slots, Epic assets and missing files are named',async()=>{
  const out=await readMetaHuman(full({overrides:{face:{Gloss:'T_D',Basecolor:'T_Missing',Cavity:'/MetaHumanCharacter/T_E.T_E'}}}),{decompress})
  assert.match(only(out,'EFaceTextureType::Gloss').reason,/Unknown texture slot/)
  const [missing,made]=entries(out,'Basecolor')
  assert.equal(missing.read,'absent')
  assert.match(missing.reason,/not in the package/)
  assert.equal(made.use,'applied')
  assert.equal(out.slots.Basecolor.source,'synthesized')
  assert.equal(only(out,'Cavity').read,'needs-epic')
})

test('a body colour map which is named but missing is not replaced',async()=>{
  const overrides={face:{Basecolor:'T_D'},body:{Body_Basecolor:'T_Missing'}}
  for(const made of [{...synthesized,Body_Basecolor:png()},synthesized]){
    const out=await readMetaHuman(full({overrides,synthesized:made}),{decompress})
    assert.deepEqual(out.slots.Body_Basecolor,{source:'unread'})
    assert.equal(out.slots.Basecolor.texture,'Hero/T_D.uasset')
    const rows=entries(out,'Body_Basecolor')
    assert.equal(rows.length,made.Body_Basecolor?2:1)
    for(const row of rows){
      assert.equal(row.use,'not-applied')
      assert.equal(row.reason,'The file is not in the package.')
    }
  }
  // Switched off, the override says nothing about the map which is used.
  const off=await readMetaHuman(full({overrides,enabled:false}),{decompress})
  assert.equal(off.slots.Body_Basecolor.source,'absent')
})

test('a texture that cannot be decoded is unread with a reason',async()=>{
  const out=await readMetaHuman(full({textures:{T_D:{format:'TSF_G8'},T_N:{width:2,height:2,stored:new Uint8Array(8)}}}),{decompress})
  assert.match(entries(out,'Basecolor')[0].reason,/source format TSF_G8/)
  assert.match(only(out,'Body_Normal').reason,/data size/)
})

test('an unsupported body version is refused by name and the rest is read',async()=>{
  const out=await readMetaHuman(character({states:{body:body5({version:8}),face:face()}}),{decompress})
  assert.equal(out.states.body,null)
  assert.match(only(out,'body state').reason,/version 8 is not supported/)
  assert.equal(out.states.face.version,1)
})

test('a payload that does not match its record is unread',async()=>{
  const id=new Uint8Array(20).fill(7)
  const bytes=character({states,records:records=>{records[0]={raw:states.face,id};records[2]={raw:states.body,missing:true}}})
  const out=await readMetaHuman(bytes,{decompress})
  assert.match(only(out,'face state').reason,/payload id mismatch/)
  assert.match(only(out,'body state').reason,/not stored/)
})

test('a declared size above the limit is refused before unpacking',async()=>{
  const data=container(states.body)
  new DataView(data.buffer).setBigUint64(16,2n**40n)
  let called=false
  const out=await readMetaHuman(character({records:records=>{records[2]={raw:states.body,data}}}),{decompress:()=>{called=true}})
  assert.match(only(out,'body state').reason,/out of range/)
  assert(!called)
})

test('hair and other selections are reported by where they live',async()=>{
  const out=await readMetaHuman(character({selections:{Hair:'/MetaHumanCharacter/Hair/WI_A.WI_A',
    Eyebrows:path('WI_B'),Outfits:'/MetaHumanCharacter/WI_C.WI_C'}}),{decompress})
  assert.equal(only(out,'Hair').read,'needs-epic')
  assert.equal(only(out,'Eyebrows').read,'unread')
  assert.equal(only(out,'Outfits').read,'needs-epic')
  assert.equal(only(out,'Eyelashes').read,'absent')
  const packed=await readMetaHuman(character({info:manifest({},{bContainsGrooms:true})}),{decompress})
  assert.equal(only(packed,'packaged hair').read,'unread')
})

test('says for each groom slot what the one instance selects, or why it does not',async()=>{
  const item='/MetaHumanCharacter/Hair/WI_A.WI_A'
  const worn=slot=>struct('SlotSelection',{Selection:struct('PipelineSlotSelection',{SlotName:nameValue(slot),
    SelectedItem:struct('PaletteItemKey',{PrincipalAssetOrExternalWardrobeItem:soft(item),
      bReferencesExternalWardrobeItem:bool(true)})})})
  const choices=async(instance,options={})=>(await readMetaHuman(hero({instance,...options}),{decompress})).groomChoices
  const plain=await choices({SlotSelections:list([worn('Hair')])})
  assert.deepEqual(plain,{hair:{item},brows:{reason:'No item is selected.'},lashes:{reason:'No item is selected.'}})
  // Properties which are only counted may change the look. Those of the
  // collection do not, so only the count marks this item as changed.
  const odd=[['TextProperty'],0,()=>{}]
  const many=Object.fromEntries(Array.from({length:300},(_,i)=>['P'+i,odd]))
  const instance={SlotSelections:list([worn('Hair')]),Collection:struct('Collection',many)}
  const out=await choices(instance)
  assert.equal(out.hair.item,item)
  assert.equal(out.hair.custom,true)
  const few=await choices({...instance,Collection:struct('Collection',{P0:odd})})
  assert.deepEqual(few.hair,{item})
  const two=await readMetaHuman(archive({'Hero.uasset':asset({custom:[[characterGuid,1]],exports:[
    {cls:'MetaHumanCharacter',name:'Hero',records:Array(4+faceSlots.length+bodySlots.length).fill(null)},
    {cls:'MetaHumanCharacterInstance',name:'A',props:{}},{cls:'MetaHumanCharacterInstance',name:'B',props:{}}]})}),{decompress})
  for(const slot of ['hair','brows','lashes'])assert.match(two.groomChoices[slot].reason,/one instance is expected, found 2/)
})

test('reads the 5.8 instance, its struct paths and its changed parameters',async()=>{
  const shared='/MetaHumanCharacter/Hair/WI_A.WI_A',packed=path('WI_B'),brow='/MetaHumanCharacter/Hair/WI_C.WI_C'
  const worn=(slot,item)=>selection(slot,item,{structured:true,external:true})
  const instance={SlotSelections:list([worn('Hair',packed),worn('Eyebrows',shared),
      selection('Eyelashes','None.None',{structured:true})]),
    OverriddenInstanceParameters:bagMap([[itemKey(packed),'Melanin',.6,'hairMelanin'],
      [itemKey(brow),'Melanin',.8,'hairMelanin']])}
  const made=(files,instanceClass='MetaHumanInstance')=>hero({instance,instanceClass},files)
  for(const instanceClass of ['MetaHumanCharacterInstance','MetaHumanInstance']){
    const out=await readMetaHuman(made({'Hero/WI_B.uasset':new Uint8Array(1)},instanceClass),{decompress})
    assert.deepEqual(out.groomChoices.hair,{item:packed,folder:'/game/characters/hero/',
      overrides:{hairmelanin:Math.fround(.6)}},instanceClass)
    assert.deepEqual(out.groomChoices.brows,{item:shared})
    assert.match(out.groomChoices.lashes.reason,/No item/)
    // Only shared paths are listed for later use.
    assert.deepEqual(out.grooms,{brows:shared})
    const rows=entries(out,'OverriddenInstanceParameters')
    assert.equal(rows.length,1)
    assert.match(rows[0].reason,/WI_C/)
  }
  const gone=await readMetaHuman(made({}),{decompress})
  assert.deepEqual(gone.groomChoices.hair,{item:packed,reason:'The file is not in the package.'})
  assert.equal(entries(gone,'OverriddenInstanceParameters').length,2)
})

test('an odd element of the changed parameters costs the look, not the import or the choice',async()=>{
  const item='/MetaHumanCharacter/Hair/WI_A.WI_A'
  const empty=[['ObjectProperty'],0,w=>w.i32(0)]
  for(const odd of [empty,int(3),struct('S',{key:int(1)})]){
    const instance={SlotSelections:list([selection('Hair',item,{external:true})]),
      OverriddenInstanceParameters:list([odd])}
    const out=await readMetaHuman(hero({instance}),{decompress})
    assert.equal(out.groomChoices.hair.item,item)
    assert.equal(out.groomChoices.hair.custom,true)
    assert.match(only(out,'OverriddenInstanceParameters').reason,/not understood/)
  }
})

test('Epic paths are recognised without regard to case',async()=>{
  const out=await readMetaHuman(character({overrides:{face:{Cavity:'/metahumancharacter/T.T'}},
    selections:{Hair:'/METAHUMANCHARACTER/Hair/WI_A.WI_A'}}),{decompress})
  assert.equal(only(out,'Cavity').read,'needs-epic')
  assert.equal(only(out,'Hair').read,'needs-epic')
})

test('the settings row says when some properties were not read',async()=>{
  const odd=[['TextProperty'],0,()=>{}]
  const row=async options=>only(await readMetaHuman(character(options),{decompress}),'settings')
  assert.equal((await row({props:{Label:odd}})).deviation,'some properties were not read')
  assert.equal((await row({skin:{Deep:struct('S',{Label:odd})}})).deviation,'some properties were not read')
  assert.equal((await row({})).deviation,undefined)
  // An instance is not a part of the settings.
  assert.equal((await row({instance:{Label:odd}})).deviation,undefined)
})

test('older character data without body textures and an object id are read',async()=>{
  const out=await readMetaHuman(character({states,version:0,guid:true}),{decompress})
  assert.equal(out.states.body.version,5)
})

test('unknown character data is refused',async()=>{
  await assert.rejects(readMetaHuman(character({version:4})),/character data version 4/)
  await assert.rejects(readMetaHuman(archive({'Hero.uasset':new Uint8Array(32)})),/not an asset package/)
  const bytes=characterAsset({states})
  await assert.rejects(readMetaHuman(archive({'Hero.uasset':bytes.subarray(0,400)})),/damaged/)
  // A file cut inside the trailer keeps its tables, so the states are unread.
  const cut=await readMetaHuman(archive({'Hero.uasset':bytes.subarray(0,bytes.length-30)}),{decompress})
  assert.match(only(cut,'body state').reason,/not stored/)
})

const red=n=>new Uint8Array([0,0,n,255])
const tile=n=>textureAsset({width:1,height:1,stored:red(n)})
const hero=(options,files={},info)=>archive({'Hero.uasset':characterAsset(options),...files},info)
const read=(bytes,options={})=>readMetaHuman(bytes,{decompress,...options})
const counting=()=>{const use=o=>{use.calls++;return decompress(o)};use.calls=0;return use}

test('textures of one name in different folders do not replace each other',async()=>{
  const out=await read(hero({overrides:{face:{Basecolor:'/Game/Characters/Hero/Hero/A/T.T',Cavity:'/Game/Characters/Hero/Hero/B/T.T'}}},
    {'Hero/A/T.uasset':tile(10),'Hero/B/T.uasset':tile(200)}))
  assert.deepEqual([out.slots.Basecolor.texture,out.slots.Cavity.texture],['Hero/A/T.uasset','Hero/B/T.uasset'])
  assert.deepEqual(Object.values(out.textures).map(t=>[t.name,t.data[0]]),[['T',10],['T',200]])
})

test('one payload named by many records is unpacked and counted once',async()=>{
  const picture=png(),every={}
  for(const slot of [...faceSlots,...bodySlots])every[slot]=picture
  const out=await read(hero({synthesized:every}),{budget:picture.length})
  const all=Object.values(out.synthesized).flatMap(g=>Object.values(g))
  assert.equal(all.length,20)
  assert(all.every(x=>x.png===all[0].png))
  const use=counting()
  await read(hero({states:{face:face(),body:body5()},records:r=>{r[1]=r[0]}}),{decompress:use})
  assert.equal(use.calls,2)
})

test('nothing above the budget is unpacked or kept',async()=>{
  const use=counting()
  const out=await read(full(),{decompress:use,budget:10})
  assert.equal(use.calls,0)
  for(const part of ['face state','body state','Normal'])assert.match(entries(out,part)[0].reason,/would pass 0 MiB/)
  assert.match(entries(out,'Basecolor')[0].reason,/would pass/)
  assert.deepEqual(Object.keys(out.textures),[])
  const one=hero({overrides:{face:{Basecolor:'A',Cavity:'B'}}},{'Hero/A.uasset':tile(1),'Hero/B.uasset':tile(2)})
  const kept=await read(one,{budget:4})
  assert.deepEqual(Object.keys(kept.textures),['Hero/A.uasset'])
  assert.match(only(kept,'Cavity').reason,/would pass/)
  // Pixels handed over are not kept, so they are not counted.
  const handed=await read(one,{budget:4,onTexture:()=>{}})
  assert.equal(Object.keys(handed.textures).length,2)
})

test('large pictures, states and textures of a wrong size are refused before unpacking',async()=>{
  const use=counting()
  const big={raw:png(),method:0,size:64*2**20+1},long={raw:states.body,size:6e6+1}
  const out=await read(character({records:r=>{r[1]=long;r[2]=long;r[4]=big}}),{decompress:use})
  assert.match(only(out,'body state').reason,/state above 6 MB/)
  assert.match(only(out,'Basecolor').reason,/above 64 MiB/)
  assert.equal(use.calls,1,'the same bytes as DNA only')
  const wrong=await read(hero({overrides:{face:{Basecolor:'T'}}},{'Hero/T.uasset':textureAsset({stored:new Uint8Array(8)})}),
    {decompress:()=>assert.fail('unpacked')})
  assert.match(only(wrong,'Basecolor').reason,/data size/)
})

const newSet=(change={})=>({TextureMaterialOverrides:struct('Overrides',change)})
const files={'Hero/T.uasset':tile(1),'Hero/U.uasset':tile(2)}
const chosen=async(skin,more={})=>{
  const out=await read(hero({skin,synthesized:{Basecolor:png(),Normal:png()},...more},files))
  return [out,[out.slots.Basecolor,out.slots.Normal].map(s=>s.texture?.slice(5,-7)??s.source)]
}

test('the overrides of engine 5.8 are read, and an old set replaces them',async()=>{
  const added=newSet({bEnableTextureOverrides:bool(true),TextureOverrides:textureSet({face:{Basecolor:'T'}})})
  assert.deepEqual((await chosen(added,{version:3}))[1],['T','synthesized'])
  // The old switch turns the new set on.
  const off=newSet({TextureOverrides:textureSet({face:{Basecolor:'T'}})})
  assert.deepEqual((await chosen(off))[1],['synthesized','synthesized'])
  assert.deepEqual((await chosen({...off,bEnableTextureOverrides:bool(true)}))[1],['T','synthesized'])
  // Any old entry, even an empty one, replaces the whole new set.
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet({face:{Normal:'U'}})}))[1],['synthesized','U'])
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet({body:{Body_Normal:'/x/None'}})}))[1],['synthesized','synthesized'])
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet()}))[1],['T','synthesized'])
})

test('material overrides and data after the textures are named',async()=>{
  const materials=enabled=>newSet({bEnableMaterialOverrides:bool(enabled),MaterialOverrides:struct('M',{Skin:soft(path('M_Skin'))})})
  assert.match(only((await chosen(materials(true)))[0],'material overrides').reason,/not read/)
  assert.match(only((await chosen(materials(false)))[0],'material overrides').reason,/switched off/)
  assert.equal(entries((await chosen(newSet()))[0],'material overrides').length,0)
  for(const [version,tail,rows] of [[2,[0,0,0,0],0],[2,[1,0,0,0],1],[3,[0,0,0,0,0,0,0,0],0],[3,[0,0,0,0,1,0,0,0],1],[3,[0,0,0,0,0,0,0,0,5],1]]){
    const out=await read(hero({version,tail:new Uint8Array(tail)}))
    assert.equal(entries(out,'data after the textures').length,rows,version+': '+tail)
  }
  await assert.rejects(read(hero({version:1,tail:new Uint8Array(4)})),/unexpected data after the textures/)
})

test('overrides that could not be read keep the synthesized textures of that group out',async()=>{
  const picture={Basecolor:png(),Body_Normal:png()}
  const text=[['TextProperty'],0,w=>w.u32(9)]
  const numbers=map(['EnumProperty',['EFaceTextureType']],['IntProperty'],[['EFaceTextureType::Basecolor',int(4)]])
  const cases={
    'SkinSettings.TextureOverrides.Face':{skin:{TextureOverrides:struct('S',{Face:text})}},
    'EFaceTextureType::Basecolor':{skin:{TextureOverrides:struct('S',{Face:numbers})}},
    'SkinSettings.bEnableTextureOverrides':{skin:{bEnableTextureOverrides:text}},
    'SkinSettings.TextureMaterialOverrides.TextureOverrides':{skin:newSet({TextureOverrides:text})}
  }
  // A switch of another type is decoded, but cannot be trusted.
  for(const [part,options] of [...Object.entries(cases),[undefined,{skin:{bEnableTextureOverrides:int(1)}}]]){
    const out=await read(hero({synthesized:picture,...options}))
    if(part)assert.equal(only(out,part).read,'unread',part)
    assert.equal(out.slots.Basecolor.source,'unread',part)
    assert.equal(out.slots.Cavity.source,'unread',part)
    assert.equal(only(out,'Basecolor').use,'not-applied')
    assert.match(only(out,'Basecolor').reason,/overrides were not read/)
    assert.equal(only(out,'Cavity').read,'unread')
    // A failure in the face set leaves the body alone.
    const body=/Face|EFace/.test(part??'')?'synthesized':'unread'
    assert.equal(out.slots.Body_Normal.source,body,part)
  }
})

test('a property that cannot be read is named and the rest is kept',async()=>{
  const out=await read(hero({states,props:{Label:[['TextProperty'],0,w=>w.u32(9)],Odd:[['ArrayProperty'],0,w=>w.i32(1)],
    Deep:struct('A',{Wide:[['UInt64Property'],0,w=>w.i64(5)],Kept:int(1)}),Flags:list(Array(70000).fill(int(1)))}}))
  assert.deepEqual(['Label','Odd','Deep.Wide','Flags'].map(part=>only(out,part).read),Array(4).fill('unread'))
  assert.match(only(out,'Odd').reason,/property type/)
  assert.match(only(out,'Flags').reason,/more than 65536/)
  assert.deepEqual(out.settings.Deep,{Kept:1})
  assert.equal(out.states.body.version,5)
  const many=await read(hero({props:Object.fromEntries(Array.from({length:300},(_,i)=>['P'+i,[['TextProperty'],0,()=>{}]]))}))
  assert.equal(entries(many,'P0').length,1)
  assert.match(only(many,'properties').reason,/44 more/)
  assert.equal(only(many,'Basecolor').read,'unread')
})

test('selections of an unexpected form are named, not thrown',async()=>{
  for(const instance of [{SlotSelections:int(1)},{SlotSelections:list([int(1)])},
    {SlotSelections:list([struct('SlotSelection',{Selection:struct('P',{SlotName:int(2)})})])}]){
    const out=await read(hero({instance}))
    assert(out.report.some(r=>/^slot selection/.test(r.part)&&r.read==='unread'))
  }
  const empty=await read(hero({instance:{SlotSelections:list([struct('SlotSelection',{})])}}))
  assert.equal(only(empty,'Hair').read,'absent')
})

test('every item of a slot and every file that was not read is listed',async()=>{
  const items=['/MetaHumanCharacter/Shirt.Shirt',path('Boots'),path('Boots')].map(item=>selection('Outfits',item))
  const out=await read(hero({instance:{SlotSelections:list(items)}},{'Hero/T_Lost.uasset':tile(1),'FileList.json':strToU8('{}'),'Thumb.png':png()}))
  assert.deepEqual(entries(out,'Outfits').map(r=>r.read),['needs-epic','unread'])
  assert.deepEqual(out.report.filter(r=>r.source==='package').map(r=>r.part),['Hero/T_Lost.uasset','Thumb.png'])
})

test('a file of the package is found by its path from the character folder',async()=>{
  const one=async(target,info,name='Hero/Tex/T.uasset')=>{
    const out=await read(hero({overrides:{face:{Basecolor:target}}},{[name]:tile(1)},info))
    assert(!JSON.stringify([out.report,out.warnings,Object.keys(out)]).includes('Hero.Hero'))
    return [entries(out,'Basecolor')[0],out]
  }
  const [found]=await one('/game/characters/HERO/Hero/tex/t.t')
  assert.equal(found.read,'read')
  assert.equal(found.source,'override: Hero/Tex/T.uasset')
  for(const outside of ['/OtherPlugin/Nope/Hero/Tex/T.T','/Game/Other/Hero/Tex/T.T','/Game/Characters/Hero/Tex/T.T']){
    const [row]=await one(outside)
    assert.equal(row.read,'absent',outside)
    assert.match(row.reason,/not in the package/)
  }
  for(const assetData of [undefined,{objectPath:'/Game/Characters/Hero/Other.Other'},{objectPath:7}]){
    const [row,out]=await one(path('Tex/T'),manifest({assetData}))
    assert.equal(row.read,'unread')
    assert.match(row.reason,/location of the file is not determined/)
    assert(out.report.some(r=>r.part==='Hero/Tex/T.uasset'))
  }
})

test('a missing checksum is named for stored payloads too',async()=>{
  const out=await read(full(),{decompress:async o=>({data:decompress(o),hashChecked:true})})
  assert.equal(entries(out,'Normal')[0].deviation,'checksum not verified')
})

test('the report says what stops the character and what happens to DNA',async()=>{
  const dna={body:strToU8('DNA body'),face:strToU8('DNA face')}
  const out=await read(character({states:{body:body5({version:8})},dna}))
  assert.match(out.cannotAssemble,/face state: not in the file; body state: .*version 8/)
  assert.equal(only(out,'body dna').reason,'DNA is not used.')
  const whole=await read(character({states,dna}))
  assert.equal(whole.cannotAssemble,null)
  assert.match(only(whole,'body dna').reason,/state is used/)
})

test('a texture that is not accepted is read but not applied',async()=>{
  const out=await read(full(),{onTexture:()=>{throw Error('canvas full')}})
  const [row]=entries(out,'Basecolor')
  assert.deepEqual([row.read,row.use],['read','not-applied'])
  assert.match(row.reason,/not accepted: canvas full/)
  assert.equal(out.textures['Hero/T_D.uasset'].data,undefined)
})

test('picture settings, unread properties and a second payload of a texture are named',async()=>{
  const one=texture=>read(hero({overrides:{face:{Basecolor:'T'}}},{'Hero/T.uasset':textureAsset({width:1,height:1,stored:red(1),...texture})}))
  const settings={bFlipGreenChannel:bool(true),bChromaKeyTexture:bool(true),AdjustBrightness:float(2),AdjustSaturation:float(.5),
    AdjustHue:float(1),CompositeTexture:[['ObjectProperty'],0,w=>w.i32(-1)]}
  const changed=only(await one({props:settings}),'Basecolor').deviation
  for(const name of Object.keys(settings))assert(changed.includes(name),name)
  const same=await one({props:{AdjustBrightness:float(1),AdjustVibrance:float(0),CompositeTexture:[['ObjectProperty'],0,w=>w.i32(0)],
    Id:[['StructProperty',['Guid']],8,w=>w.raw(new Uint8Array(16))]}})
  // Only the checksum: the texture payload is unpacked by the test decompressor.
  assert.equal(only(same,'Basecolor').deviation,'checksum not verified')
  const text=[['TextProperty'],0,w=>w.u32(1)]
  assert.match(only(await one({props:{Note:text}}),'Basecolor').deviation,/unread properties: Note/)
  for(const key of ['CompressionFormat','Blocks','NumMips'])
    assert.match(only(await one({source:{[key]:text}}),'Basecolor').reason,/source description was not read/,key)
  assert.match(only(await one({source:{Blocks:int(2)}}),'Basecolor').reason,/layers, mips or tiles/)
  assert.match(only(await one({spare:[red(2)]}),'Basecolor').reason,/expected one payload/)
})

test('every slot takes its own synthesized picture',async()=>{
  // The order of the records after the states and DNA, written out on its own.
  const order=['Basecolor','Basecolor_Animated_CM1','Basecolor_Animated_CM2','Basecolor_Animated_CM3','Normal',
    'Normal_Animated_WM1','Normal_Animated_WM2','Normal_Animated_WM3','Cavity','Body_Basecolor','Body_Normal','Body_Cavity',
    'Body_Underwear_Basecolor','Body_Underwear_Normal','Body_Underwear_Mask','Chest_Basecolor','Chest_Normal','Chest_Cavity',
    'Chest_Underwear_Basecolor','Chest_Underwear_Normal']
  const out=await read(hero({records:records=>order.forEach((slot,i)=>{records[4+i]={raw:png(i+1),method:0}})}))
  const widths={...out.synthesized.face,...out.synthesized.body}
  assert.deepEqual(Object.keys(widths),order)
  order.forEach((slot,i)=>assert.equal(widths[slot].width,i+1,slot))
  assert.deepEqual([...faceSlots,...bodySlots],order)
})

test('a payload stored outside the file is unread',async()=>{
  const out=await read(character({records:r=>{r[2]={raw:states.body,virtual:true}}}))
  assert.match(only(out,'body state').reason,/not stored/)
})

test('the clothing to read is that of the package, without hair, and above 16 items has a reason',async()=>{
  const wear=choices=>({SlotSelections:list(choices.map(([slot,item])=>selection(slot,item)))})
  const out=await read(character({states,instance:wear([['Hair',path('WI_Hair')],['Beard',path('WI_Beard')],
    ['Outfits','/MetaHumanCharacter/Clothing/WI_C.WI_C'],['Outfits',path('WI_Top')],['Shoes',path('WI_Shoes')]])}))
  assert.deepEqual(out.garmentItems,[{slot:'Outfits',item:path('WI_Top')},{slot:'Shoes',item:path('WI_Shoes')}])
  const items=Array.from({length:18},(_,i)=>path('WI_'+i))
  const many=await read(character({states,instance:wear(items.map(item=>['Outfits',item]))}))
  assert.deepEqual(many.garmentItems.map(x=>x.item),items)
  assert.deepEqual(many.garmentItems.map(x=>x.reason),
    items.map((_,i)=>i<16?undefined:'Only 16 items of clothing are read.'))
})

test('older trailers and engines 5.4 and 5.5 are read',async()=>{
  for(const options of [{trailerVersion:0},{trailerVersion:1},{ue5:1012},{ue5:1015}]){
    const out=await read(character({states,...options}))
    // Not deepEqual: a failing comparison of states this large exhausts memory.
    assert(out.states.body&&Buffer.from(out.states.body.bytes).equals(states.body),JSON.stringify(options))
  }
})
