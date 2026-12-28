// The wardrobe item, the choice and the look of a synthetic hairstyle. Every
// number here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {asset,object,color,float,bool,soft,struct,list,nameValue} from './fixture.mjs'
import {readWardrobeItem,groomChoice,readHairLook,strandSeed,groomColours,mainLook,groomSettings,groomNotes}
  from '../../src/metahuman/groom-look.js'
import {strandSeed as renderSeed} from '../../src/hair-studio/groom/render.js'
import {checkedGrooms,groomSlots} from '../../src/hair-studio/groom/project.js'

const shared='/MetaHumanCharacter/'

// ---- wardrobe item

// The type of the reference says native, although its data is tagged.
function reference(props){
  const [type,,write]=struct('EditorOnlyAssetReference',props)
  return [type,8,write]
}
const wardrobe=(props,cls='MetaHumanWardrobeItem')=>asset({exports:[{cls,name:'WI',props}]})
const binding=shared+'Made/Hair_Binding.Hair_Binding'

test('names the binding by the Asset of the principal asset alone',()=>{
  const item=asset_=>wardrobe({PrincipalAsset:reference({AssetIdentifier:soft(shared+'Made/Other.Other'),...asset_})})
  assert.deepEqual(readWardrobeItem(item({Asset:soft(binding)})),{binding})
  assert.throws(()=>readWardrobeItem(item({})),/names no binding/)
  assert.deepEqual(readWardrobeItem(item({Asset:soft('/Game/Own/Hair.Hair')})),{binding:'/Game/Own/Hair.Hair'})
  assert.throws(()=>readWardrobeItem(item({Asset:soft('/Engine/Own/Hair.Hair')})),/names no binding/)
  assert.throws(()=>readWardrobeItem(wardrobe({Thumbnail:soft(binding)})),/names no binding/)
  assert.throws(()=>readWardrobeItem(wardrobe({},'Texture2D')),/one MetaHumanWardrobeItem/)
})

// ---- choice

const wi=shared+'Made/WI_Hair.WI_Hair'
const element=({slot='Hair',item=wi,variation='None',parents=[],override=null,...more}={})=>({
  Selection:{ParentItemPath:{ParentItems:parents,Item:{Variation:'None',PrincipalAssetOrExternalWardrobeItem:'None.None'}},
    SlotName:slot,SelectedItem:{Variation:variation,PrincipalAssetOrExternalWardrobeItem:item,
      bReferencesExternalWardrobeItem:true}},
  OverridePipelineInstance:override,...more})
const choose=(elements,more={},unread=[])=>groomChoice({SlotSelections:elements,Collection:'Palette',...more},unread,'hair')

test('takes the one plain item of the slot',()=>{
  const other=element({slot:'Eyebrows',item:shared+'Made/WI_Brow.WI_Brow',override:'Changed'})
  assert.deepEqual(choose([other,element()]),{item:wi})
  assert.deepEqual(groomChoice({SlotSelections:[other]},[],'brows').item,shared+'Made/WI_Brow.WI_Brow')
  assert.deepEqual(choose([element(),element({item:'None.None'})],{InstanceParameters:{},OverrideInstanceParameters:[]},
    [{path:'Collection.Items'},{path:'SlotSelections[5].OverridePipelineInstance'}]),{item:wi})
  assert.throws(()=>groomChoice({},[],'beard'),/unknown slot/)
})

test('gives a reason where no one item of the shared content is selected',()=>{
  const reason=(elements,pattern,unread)=>{
    const out=choose(elements,{},unread)
    assert.equal(out.item,undefined)
    assert.match(out.reason,pattern)
  }
  reason([],/No item/)
  reason([element({item:'None'})],/No item/)
  reason(undefined,/No item/)
  reason(undefined,/was not read/,[{path:'SlotSelections'}])
  reason([element(),element({item:shared+'Made/WI_Two.WI_Two'})],/More than one/)
  reason([element({variation:'Wet'})],/The variation Wet is not read\./)
  reason([element({item:'/Game/Own/WI.WI'})],/not part of the shared content/)
  reason([element({parents:[{Variation:'None'}]})],/part of another item/)
  assert.ok(choose([element({variation:'x'.repeat(999)})]).reason.length<=300)
})

test('takes an item only where it is said to be a separate wardrobe item',()=>{
  const items={hair:['Hair',wi],brows:['Eyebrows',shared+'Made/WI_Brow.WI_Brow'],
    lashes:['Eyelashes',shared+'Made/WI_Lash.WI_Lash']}
  for(const [name,[slot,item]] of Object.entries(items)){
    const made=element({slot,item}),choose_=()=>groomChoice({SlotSelections:[made]},[],name)
    assert.deepEqual(choose_(),{item},name)
    const inside={reason:'The selected item is stored inside the character, which is not read.'}
    made.Selection.SelectedItem.bReferencesExternalWardrobeItem=false
    assert.deepEqual(choose_(),inside,name+' false')
    delete made.Selection.SelectedItem.bReferencesExternalWardrobeItem
    assert.deepEqual(choose_(),inside,name+' absent')
  }
})

test('uses only the shape of an item which was changed or holds something unknown',()=>{
  const changed=(out,label)=>{
    assert.equal(out.item,wi,label)
    assert.equal(out.custom,true,label)
    assert.deepEqual(out.note,{part:'hair colour',
      reason:'The hairstyle was customised in Unreal. Its own colour, roughness and specular are not read.'})
  }
  // An unknown field inside the selection or its item, empty or not.
  const inside=(more,itemMore={})=>{
    const made=element()
    Object.assign(made.Selection,more)
    Object.assign(made.Selection.SelectedItem,itemMore)
    return choose([made])
  }
  changed(inside({Tint:1}),'unknown field of Selection')
  changed(inside({},{Tint:false}),'unknown field of SelectedItem')
  assert.deepEqual(inside({Tint:'None'},{Other:{}}),{item:wi})
  changed(choose([element({override:'Instance'})]),'override')
  changed(choose([element({Extra:1})]),'unknown in the selection')
  changed(choose([element()],{InstanceParameters:{a:1}}),'parameters')
  changed(choose([element()],{OverrideInstanceParameters:[{a:'b'}]}),'override parameters')
  changed(choose([element()],{Unknown:false}),'unknown field')
  for(const path of ['SlotSelections[0].OverridePipelineInstance','InstanceParameters','OverrideInstanceParameters[x]','New'])
    changed(choose([element()],{},[{path}]),path)
})

// ---- 5.8 and packages

const struct58=path=>({Asset:path,AssetIdentifier:path})
const packed='/Game/Characters/Own/Grooms/WI_Hair.WI_Hair',folder='/game/characters/own/'
const changedBy=(item,param,value,more={})=>({key:{ParentItems:[],Item:{Variation:'None',
  PrincipalAssetOrExternalWardrobeItem:struct58(item),...more}},value:{name:'Melanin',param,value}})
const chooseIn=(item,overrides=[],own=folder)=>groomChoice({SlotSelections:[element({item:struct58(item)})],
  Collection:'Palette',OverriddenInstanceParameters:overrides},[],'hair',own)

test('takes an item of the package and the changed parameters of the chosen item',()=>{
  assert.deepEqual(chooseIn(wi),{item:wi})
  assert.deepEqual(chooseIn(packed),{item:packed,folder})
  assert.match(chooseIn(packed,[],null).reason,/not part of the shared content/)
  assert.match(chooseIn(packed,[],'/game/characters/other/').reason,/not part of the shared content/)
  assert.deepEqual(chooseIn(packed,[changedBy(packed,'hairMelanin',.6),changedBy(wi,'hairMelanin',.8),
    changedBy(packed,'hairRedness',.2,{Variation:'Wet'})]),{item:packed,folder,overrides:{hairmelanin:.6}})
  // A parameter which the reader does not use, none at all, or two values.
  for(const changes of [[changedBy(packed,'Other',1)],[changedBy(packed,undefined,1)],
    [changedBy(packed,'hairMelanin',.6),changedBy(packed,'HAIRMELANIN',.7)]]){
    const out=chooseIn(packed,changes)
    assert.equal(out.custom,true)
    assert.equal(out.overrides,undefined)
  }
  assert.equal(groomChoice({SlotSelections:[element()],OverriddenInstanceParameters:{a:1}},[],'hair').custom,true)
  for(const odd of [null,3,'x',{},{key:null,value:{value:1}},{key:{}},{key:{},value:null}]){
    const out=chooseIn(packed,[odd])
    assert.deepEqual([out.item,out.custom],[packed,true],JSON.stringify(odd))
  }
})

// ---- material

const fileName=name=>'Materials/'+name+'.uasset'
const stem=name=>name.slice(name.lastIndexOf('/')+1,-7)
const ref=name=>object(shared+'Materials/'+name+'.'+name)

const scalars={hairMelanin:.55,hairRedness:.6,HairRoughness:.3,RoughnessVariation:.4,MelaninVariationFine:.9,
  MelaninVariationRough:.2,Desat:.25,Spec0:.3,Spec1:.8,SpecEdge:.7,SpecFront:.7,WhiteAmount:0,RedVariation:0,Ombre:0,Highlights:0,Region:0}
const switches={ColorMask:false,IsHelmet:false,bIsHairCards:false}
const tint=[.9,.6,.3]
const numbers={
  MF_Hair_Color:{Multiply_3:{ConstB:1.5},Power_0:{ConstExponent:1.7}},
  MF_RedHairBoost:{Power_2:{ConstExponent:1.6}},
  MF_RGB2YCbCr:{Multiply_0:{ConstA:.2},Multiply_1:{ConstA:.7},Multiply_2:{ConstA:.1},Multiply_3:{ConstB:.6},
    Multiply_4:{ConstB:.8},Add_2:{ConstB:.45},Add_3:{ConstB:.55}},
  MF_YCbCrAdjustments_BoostRedness:{Multiply_0:{ConstB:.8},Multiply_1:{ConstB:1.2}},
  MF_YCbCr2RGB:{Multiply_0:{ConstB:1.3},Multiply_1:{ConstB:.3},Multiply_2:{ConstB:.2},Multiply_3:{ConstB:1.6},
    Subtract_0:{ConstB:.5},Subtract_1:{ConstB:.45},Subtract_2:{ConstB:.56},Subtract_5:{ConstB:.4}}
}
const defaults={AbsorptionEumelanin:[.4,.7,1.3],AbsorptionPheomelanin:[.2,.9,1.6],AbsorptionRoughness:.4,
  AbsorptionPolynomial:[4,.5,1,-2,.7,.3],DesaturationLuminance:[.25,.6,.15]}

const expression=(kind,name,props)=>({cls:'MaterialExpression'+kind,name:'MaterialExpression'+name,props})
function files({values={},on={},dye=tint,constants={},master='M_hair_v4',extra,without}={}){
  const s={...scalars,...values},w={...switches,...on}
  const parameters=[
    ...Object.entries(s).filter(([name])=>name!==without).map(([name,value])=>
      expression('ScalarParameter','Scalar_'+name,{ParameterName:nameValue(name),DefaultValue:float(value)})),
    ...Object.entries(w).filter(([name])=>name!==without).map(([name,value])=>
      expression('StaticSwitchParameter','Switch_'+name,{ParameterName:nameValue(name),DefaultValue:bool(value)})),
    ...without==='hairDye'?[]:[expression('VectorParameter','Vector_dye',
      {ParameterName:nameValue('hairDye'),DefaultValue:color(...dye)})]]
  const out={
    [fileName('MI_Hair')]:asset({exports:[{cls:'MaterialInstanceConstant',name:'MI_Hair',props:{Parent:ref(master)}}]}),
    [fileName(master)]:asset({exports:[{cls:'Material',name:master,props:{}},...parameters]})
  }
  for(const [name,nodes] of Object.entries(numbers)){
    const merged={...nodes,...constants[name]}
    out[fileName(name)]=asset({exports:[{cls:'MaterialFunction',name,props:{}},
      // A node without numbers, and a mask whose R is a switch.
      expression('LinearInterpolate','LinearInterpolate_0',{}),expression('ComponentMask','ComponentMask_0',{R:bool(true)}),
      ...Object.entries(merged).filter(([,fields])=>fields).map(([node,fields])=>expression(node.split('_')[0],node,
        Object.fromEntries(Object.entries(fields).map(([field,value])=>[field,float(value)]))))]})
  }
  return {...out,...extra}
}
const material=shared+'Materials/MI_Hair.MI_Hair'
const look=(options={},{hair=defaults,slot,path=material,used}={})=>{
  const all=files(options)
  return readHairLook({material:path,defaults:hair,slot,load:async name=>{used?.push(name);return all[name]}})
}

// The same formula written apart from the product.
function expected(seed,{values={},dye=tint,constants={},hair=defaults}={}){
  const s={...scalars,...values}
  const n=(file,node)=>Math.fround(Object.values({...numbers[file],...constants[file]}[node])[0])
  const p=name=>Math.fround(s[name])
  const clamp=x=>x<0?0:x>1?1:x,mix=(a,b,t)=>a*(1-t)+b*t
  const spread=(x,q)=>seed<=.5?mix(Math.pow(x,1+q),x,clamp(2*seed)):mix(x,Math.pow(x,1/(1+q)),clamp(2*seed-1))
  const q=mix(p('MelaninVariationFine'),p('MelaninVariationRough'),clamp(n('MF_Hair_Color','Multiply_3')*p('HairRoughness')))
  const melanin=Math.pow(spread(p('hairMelanin'),q),n('MF_Hair_Color','Power_0'))
  const depth=-Math.log(Math.max(1-clamp(melanin),Number.EPSILON)),red=p('hairRedness')
  let K=0
  for(let i=5;i>=0;i--)K=K*[hair.AbsorptionRoughness].flat()[0]+hair.AbsorptionPolynomial[i]
  const c=[0,1,2].map(k=>{
    const pigment=depth*((1-red)*hair.AbsorptionEumelanin[k]+red*hair.AbsorptionPheomelanin[k])
    const dyed=Math.log(clamp(Math.fround(dye[k])))/K
    return Math.exp(-K*Math.sqrt(pigment+dyed*dyed))
  })
  const to=i=>n('MF_RGB2YCbCr','Multiply_'+i),from=i=>n('MF_YCbCr2RGB','Multiply_'+i)
  const Y=to(0)*c[0]+to(1)*c[1]+to(2)*c[2]
  const off=i=>n('MF_YCbCr2RGB','Subtract_'+i)
  const u=(to(3)*(c[2]-Y)+n('MF_RGB2YCbCr','Add_2'))*n('MF_YCbCrAdjustments_BoostRedness','Multiply_0')
  const v=(to(4)*(c[0]-Y)+n('MF_RGB2YCbCr','Add_3'))*n('MF_YCbCrAdjustments_BoostRedness','Multiply_1')
  const boosted=[Y+from(0)*(v-off(0)),Y-from(2)*(u-off(1))-from(1)*(v-off(2)),Y+from(3)*(u-off(5))]
  const share=clamp(Math.pow(red,n('MF_RedHairBoost','Power_2')))
  const out=c.map((x,k)=>mix(x,clamp(boosted[k]),share))
  const grey=out.reduce((sum,x,k)=>sum+x*hair.DesaturationLuminance[k],0)
  return out.map(x=>{
    const linear=mix(x,grey,p('Desat'))
    return Math.round(255*clamp(linear<=.0031308?linear*12.92:Math.pow(linear,1/2.4)*1.055-.055))
  })
}
const seeds=[0,.1,.5,.8,1]
const colours=found=>seeds.map(found.colour)

test('computes the colour, roughness and specular from the files and class defaults',async()=>{
  const used=[],found=await look({},{used})
  assert.deepEqual(found.notes,[])
  assert.deepEqual(colours(found),seeds.map(s=>expected(s)))
  assert.notDeepEqual(found.colour(0),found.colour(1))
  const r=Math.fround(.3),v=Math.fround(.4),tenth=x=>Math.round(1000*x)/10
  assert.deepEqual(found.roughness,[tenth(r**(1+v)),tenth(r**(1/(1+v)))])
  assert.deepEqual(found.specular,[tenth(Math.fround(.8)*Math.fround(.7)),tenth(Math.fround(.3)*Math.fround(.7))])
  assert.deepEqual([...new Set(used)].sort(),['MI_Hair','M_hair_v4',...Object.keys(numbers)].map(fileName).sort())
  // One number or a list of one.
  assert.deepEqual(colours(await look({},{hair:{...defaults,AbsorptionRoughness:[.4]}})),colours(found))
})

test('every number of the graph, of the class defaults and of the material counts',async()=>{
  const base=colours(await look())
  for(const [name,nodes] of Object.entries(numbers))for(const [node,fields] of Object.entries(nodes)){
    const [field,value]=Object.entries(fields)[0]
    const changed={[name]:{[node]:{[field]:value*.5}}}
    const found=await look({constants:changed})
    assert.deepEqual(colours(found),seeds.map(s=>expected(s,{constants:changed})),name+' '+node)
    assert.notDeepEqual(colours(found),base,name+' '+node)
  }
  for(const [name,value] of Object.entries(defaults)){
    const hair={...defaults,[name]:Array.isArray(value)?[value[0]*.3+.05,...value.slice(1)]:value*.5}
    const found=colours(await look({},{hair}))
    assert.deepEqual(found,seeds.map(s=>expected(s,{hair})),name)
    assert.notDeepEqual(found,base,name)
  }
  for(const name of ['hairMelanin','hairRedness','HairRoughness','MelaninVariationFine','MelaninVariationRough','Desat']){
    const values={[name]:scalars[name]*.5},found=colours(await look({values}))
    assert.deepEqual(found,seeds.map(s=>expected(s,{values})),name)
    assert.notDeepEqual(found,base,name)
  }
  assert.notDeepEqual(colours(await look({dye:[.2,.6,.3]})),base)
})

test('a dye without a channel gives a colour',async()=>{
  const dye=[0,.6,.3],found=await look({dye})
  assert.deepEqual(colours(found),seeds.map(s=>expected(s,{dye})))
})

test('all melanin gives the depth of the guarded logarithm',async()=>{
  const values={hairMelanin:1,hairRedness:0}
  const hair={...defaults,AbsorptionEumelanin:[.001,.002,.003]}
  assert.deepEqual(colours(await look({values},{hair})),seeds.map(s=>expected(s,{values,hair})))
})

test('reads specular only where SpecFront is SpecEdge',async()=>{
  const full=await look(),found=await look({values:{SpecFront:.6}})
  assert.equal(found.specular,null)
  assert.deepEqual(found.roughness,full.roughness)
  assert.deepEqual(colours(found),colours(full))
  assert.deepEqual(found.notes,[{part:'hair material',
    reason:'The hair material was not read: SpecFront differs from SpecEdge, which is not read.'}])
  assert.equal((await look({without:'SpecFront'})).specular,null)
})

test('leaves the colour with a reason and keeps roughness and specular',async()=>{
  const full=await look()
  const without=async(options,pattern,more)=>{
    const found=await look(options,more)
    assert.equal(found.colour,null,String(pattern))
    assert.deepEqual([found.roughness,found.specular],[full.roughness,full.specular],String(pattern))
    assert.equal(found.notes.length,1)
    assert.equal(found.notes[0].part,'hair colour')
    assert.match(found.notes[0].reason,/^The hair colour was not read: .*\. Humanoit's colour is used\.$/)
    assert.match(found.notes[0].reason,pattern)
    assert.ok(found.notes[0].reason.length<=300)
  }
  for(const name of ['WhiteAmount','RedVariation','Ombre','Highlights','Region'])
    await without({values:{[name]:.1}},RegExp(name+' is used'))
  for(const name of Object.keys(switches))await without({on:{[name]:true}},RegExp(name+' is on'))
  for(const name of ['hairMelanin','hairRedness','MelaninVariationFine','MelaninVariationRough','Desat','hairDye',
    'WhiteAmount','ColorMask'])await without({without:name},RegExp('no parameter '+name))
  await without({values:{hairRedness:1.5}},/hairRedness has no usable value/)
  await without({},/no hair section/,{hair:null})
  for(const name of Object.keys(defaults)){
    const {[name]:gone,...hair}=defaults
    await without({},RegExp('no hair\\.'+name),{hair})
    await without({},RegExp('hair\\.'+name+' in class-defaults'),{hair:{...defaults,[name]:[1,2]}})
  }
  await without({},/no usable absorption/,{hair:{...defaults,AbsorptionPolynomial:[0,0,0,0,0,0]}})
  await without({extra:{[fileName('MF_RGB2YCbCr')]:undefined}},/missing file Materials\/MF_RGB2YCbCr/)
  // A number too many, one too few, and another field.
  await without({constants:{MF_RedHairBoost:{Constant_0:{R:.5}}}},/numbers of MF_RedHairBoost/)
  await without({constants:{MF_Hair_Color:{Multiply_9:{ConstA:.5}}}},/numbers of MF_Hair_Color/)
  await without({constants:{MF_Hair_Color:{Power_0:null}}},/numbers of MF_Hair_Color/)
  await without({constants:{MF_Hair_Color:{Power_0:{ConstB:1.7}}}},/numbers of MF_Hair_Color/)
  // A number which could not be read may be one which is not expected.
  const name='MF_RedHairBoost',odd=asset({exports:[{cls:'MaterialFunction',name,props:{}},
    expression('Power','Power_2',{ConstExponent:float(1.6)}),
    expression('Add','Add_0',{ConstA:[['TextProperty'],0,w=>w.u32(1)]})]})
  await without({extra:{[fileName(name)]:odd}},/numbers of MF_RedHairBoost/)
})

test('applies changed parameters, without regard to case and within the range checks',async()=>{
  const all=files()
  const with_=overrides=>readHairLook({material,defaults,overrides,load:async name=>all[name]})
  const found=await with_({hairmelanin:.9,hairroughness:.5})
  assert.deepEqual(colours(found),colours(await look({values:{hairMelanin:.9,HairRoughness:.5}})))
  assert.deepEqual(found.roughness,(await look({values:{HairRoughness:.5}})).roughness)
  const bad=await with_({hairredness:1.5})
  assert.equal(bad.colour,null)
  assert.match(bad.notes[0].reason,/hairRedness has no usable value/)
})

test('reads the material and its functions from the folder of the package',async()=>{
  const game='/Game/Own/Hair/'
  const moved=files()
  const at=name=>game+name+'.uasset'
  const own=Object.fromEntries(Object.entries(moved).map(([name,bytes])=>[at(stem(name)),bytes]))
  own[at('MI_Hair')]=asset({exports:[{cls:'MaterialInstanceConstant',name:'MI_Hair',
    props:{Parent:object(game+'M_hair_v4.M_hair_v4')}}]})
  const asked=[]
  const found=await readHairLook({material:game+'MI_Hair.MI_Hair',defaults,load:async name=>{asked.push(name);return own[name]}})
  assert.deepEqual(colours(found),colours(await look()))
  assert.ok(asked.every(name=>name.startsWith(game)))
})

test('reads nothing of another or a missing material',async()=>{
  const nothing=(found,pattern)=>{
    assert.deepEqual([found.colour,found.roughness,found.specular],[null,null,null])
    assert.deepEqual(found.notes.map(n=>n.part),['brows colour','brows material'])
    for(const {reason} of found.notes)assert.match(reason,pattern)
  }
  nothing(await look({},{path:null,slot:'brows'}),/no material/)
  nothing(await look({},{path:'/Engine/Own/M.M',slot:'brows'}),/no material/)
  nothing(await look({},{path:'/Game/Own/M.M',slot:'brows'}),/missing file \/Game\/Own\/M\.uasset/)
  nothing(await look({master:'M_other'},{slot:'brows'}),/master material is not M_hair_v4/)
  nothing(await look({extra:{[fileName('MI_Hair')]:undefined}},{slot:'brows'}),/missing file Materials\/MI_Hair/)
  const broken=Error('the folder is gone')
  await assert.rejects(readHairLook({material,defaults,load:async()=>{throw broken}}),e=>e===broken)
  const all=files()
  await assert.rejects(readHairLook({material,defaults,load:async name=>{
    if(name===fileName('MF_Hair_Color'))throw broken
    return all[name]
  }}),e=>e===broken)
})

test('keeps roughness and specular to a tenth within the limits of a project',async()=>{
  const low=await look({values:{HairRoughness:.001,Spec1:3}})
  assert.equal(low.roughness[0],5)
  assert.equal(low.specular[0],100)
  assert.deepEqual(low.notes.map(n=>n.reason),
    ['The hair roughness was limited to 5–100.','The hair specular was limited to 0–100.'])
  const part=await look({without:'SpecEdge'})
  assert.equal(part.specular,null)
  assert.ok(part.roughness&&part.colour)
  assert.match(part.notes[0].reason,/The hair material was not read: .*SpecEdge/)
  const settings=groomSettings(low,.123456)
  assert.equal(settings.shadow,12.3)
  checkedGrooms({hair:settings},{[groomSlots.hair]:{}})
  assert.equal(groomSettings(low,7).shadow,200)
  assert.deepEqual(groomSettings(null,.5),{shadow:50})
  assert.throws(()=>groomSettings(null,NaN),/shadow/)
})

// ---- one groom

const groom=(more={})=>({offsets:Uint32Array.of(0,2,5,7),group:Uint16Array.of(1,0,1),shadow:.5,
  counts:{negativeWidths:0},hasColors:false,...more})

test('seeds a strand as the renderer does',()=>{
  for(const i of [0,1,2,77,73013,199999])assert.equal(strandSeed(i),renderSeed(i))
})

test('colours every point by the group and the seed of its strand',async()=>{
  const looks=[await look(),await look({dye:[.2,.9,.9]})]
  const out=groomColours(groom(),looks)
  assert.equal(out.length,21)
  for(const [p,group,strand] of [[0,1,0],[1,1,0],[2,0,1],[4,0,1],[5,1,2],[6,1,2]])
    assert.deepEqual([...out.subarray(3*p,3*p+3)],looks[group].colour(strandSeed(strand)),'point '+p)
  assert.equal(groomColours(groom(),[looks[0],{...looks[1],colour:null}]),null)
  assert.equal(groomColours(groom(),[{...looks[0],colour:null},looks[1]]),null)
  assert.equal(groomColours(groom(),[]),null)
  // A group without strands needs no colour.
  assert.ok(groomColours(groom(),[...looks,{colour:null}]))
})

test('takes roughness and specular from the largest group and says what differs',async()=>{
  const first=await look({values:{Spec0:.1,WhiteAmount:.5}}),second=await look()
  assert.equal(mainLook(groom(),[first,second]),second)
  assert.equal(mainLook(groom(),[]),null)
  assert.deepEqual(groomNotes(groom(),[second,second],'hair'),[])
  assert.deepEqual(groomNotes(groom(),[first,second],'hair').map(n=>n.part),['hair material','hair colour'])
  assert.match(groomNotes(groom(),[first,second],'hair')[0].reason,/groups of this hairstyle differ/)
  assert.deepEqual(groomNotes(groom({counts:{negativeWidths:7},hasColors:true,shadow:3}),[],'lashes'),[
    {part:'lashes strands',reason:'7 points had a negative width and were drawn with none.'},
    {part:'lashes strands',reason:'Colours stored in the strands are not used.'},
    {part:'lashes material',reason:'The hair shadow was limited to 200.'}])
  // The row about stored colours is for a groom which did not get its own.
  const stored=looks=>groomNotes(groom({hasColors:true}),looks,'hair').some(n=>/stored in the strands/.test(n.reason))
  assert.equal(stored([second,second]),false)
  assert.equal(stored([first,second]),true)
  assert.equal(stored([second,first]),true)
  assert.equal(stored([second,second,first]),false)
  // What only a smaller group says is marked, what both say is said once.
  const own=reason=>({part:'hair colour',reason})
  assert.deepEqual(groomNotes(groom(),[{notes:[own('Both.'),own('Small.')]},{notes:[own('Both.'),own('Large.')]}],'hair'),
    [own('Both.'),own('Large.'),own('A smaller group: Small.')])
  const many={notes:Array.from({length:40},(_,i)=>({part:'hair colour',reason:'Reason '+i}))}
  const capped=groomNotes(groom(),[many,many],'hair')
  assert.equal(capped.length,32)
  assert.equal(capped.at(-1).reason,'9 more notes are not shown.')
})
