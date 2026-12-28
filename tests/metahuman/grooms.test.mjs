// A synthetic hairstyle through the whole chain: item, binding, hairstyle, head,
// move and look, in the module and through the page and its Worker. Every number
// here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {Out,asset,archive,container,decompress,rawHash,int,bool,float,color,soft,struct,list,object,nameValue} from './fixture.mjs'
import {readGroomSlot,refitGroom} from '../../src/metahuman/grooms.js'
import {createGroomReader} from '../../src/metahuman/groom-worker.js'
import {readGrooms} from '../../src/app/metahuman-grooms.js'
import {readHairLook,strandSeed} from '../../src/metahuman/groom-look.js'
import {decodeGroom,encodeGroom} from '../../src/hair-studio/groom/format.js'
import {HEAD} from '../../src/head/archive.js'

const shared='/MetaHumanCharacter/'
const at=(name,base=shared)=>base+name+'.'+name.slice(name.lastIndexOf('/')+1)
const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,label+' '+actual+' is not '+expected)

// ---- the head: a square of skin in the XZ plane, 1 cm between vertices

const side=11,shift=[.01,.02,-.005]
const headRest=()=>{
  const rest=new Float32Array(3*HEAD)
  for(let i=0;i<side;i++)for(let j=0;j<side;j++)rest.set([.01*i,0,.01*j],3*(i*side+j))
  return rest
}
const sizes=[16,12,8,4,4,1]
function element(w,name,attribute,type,extent,values){
  const count=values.length/(type===1?3:extent)
  w.string(name).i32(1).i32(count)
  const words=new Uint8Array(4*Math.ceil(count/32)).fill(255)
  w.raw(words).i32(0).i32(count).i32(1)
  w.string(attribute).i32(type).i32(extent).i32(count).i32(1).i32(extent).i32(sizes[type]).i32(values.length/(type===1?3:1))
  w.raw(new Uint8Array((type===1?Float32Array:Int32Array).from(values).buffer))
}
// Centimetres with Z up.
const stored=(p,o)=>[p[o]*100,p[o+2]*100,p[o+1]*100]
function meshData(){
  const rest=headRest(),positions=[]
  for(let i=0;i<HEAD;i++)positions.push(...stored(rest,3*i))
  const faces=[]
  for(let i=0;i<side-1;i++)for(let j=0;j<side-1;j++){
    const a=i*side+j,b=a+side
    faces.push(a,a+1,b,b,a+1,b+1)
  }
  const w=new Out().i32(9)
  element(w,'Vertices','Position ',1,1,positions)
  element(w,'VertexInstances','VertexIndex',4,1,Array.from({length:side*side},(_,i)=>i))
  element(w,'Triangles','VertexInstanceIndex',4,3,faces)
  return w.done()
}

const packed=(cls,name,raw)=>asset({exports:[{cls,name}],
  extraPayloads:[{id:rawHash(raw).subarray(0,20),data:container(raw),size:raw.length}]})
const mesh=meshData()
// With two materials each strand is a group of its own.
function groomAsset(strands,shadow=.5,materials=['MI_Hair'],base=shared){
  const points=strands.flat(),n=strands.length,two=materials.length>1
  const groups=two?strands.map((s,i)=>({strands:1,points:s.length,slot:'Slot'+i}))
    :[{strands:n,points:points.length,slot:'Hair'}]
  const sets=[
    ['vertex',points.length,[['position',1,points.flatMap(p=>stored(p,0))],['groom_width',3,points.map(()=>.02)]]],
    ['strand',n,[['vertexcount',4,strands.map(s=>s.length)],...two?[['groom_group_id',4,strands.map((s,i)=>i)]]:[]]],
    ['groom',1,[]]]
  const w=new Out().i32(points.length).i32(n)
  for(const [,count,attributes] of sets){
    w.i32(count).i32(attributes.length)
    for(const [name,type,values] of attributes){
      w.string(name).i32(type).i32(1).i32(count).i32(1).i32(1).i32(sizes[type]).i32(count)
      for(const v of values)type===4?w.i32(v):w.f32(v)
      w.raw(new Uint8Array(sizes[type])).i32(0)
    }
  }
  const raw=w.done(),id=rawHash(raw).subarray(0,20)
  // The fixture writes the empty object id itself.
  const tail=new Out().raw(Uint8Array.of(0,0,1)).u32(0x200).raw(new Uint8Array(16)).raw(id).i64(raw.length).done()
  return asset({extraPayloads:[{id,data:container(raw),size:raw.length}],exports:[{cls:'GroomAsset',name:'Hair',tail,props:{
    HairGroupsRendering:list(groups.map(g=>struct('R',{GeometrySettings:struct('G',{HairWidth:float(.02),
      HairWidth_Override:bool(true),HairRootScale:float(1),HairTipScale:float(.5)}),
      ShadowSettings:struct('S',{HairShadowDensity:float(shadow)}),MaterialSlotName:nameValue(g.slot)}))),
    HairGroupsInfo:list(groups.map(g=>struct('I',{NumCurves:int(g.strands),NumCurveVertices:int(g.points+g.strands)}))),
    HairGroupsMaterials:list(groups.map((g,i)=>struct('M',{Material:object(at('Materials/'+materials[i],base)),
      SlotName:nameValue(g.slot)})))
  }}]})
}
// Two strands above the skin, 1 mm and 1 cm long.
const strands=[[[.05,.001,.05],[.05,.011,.05]],[[.023,.001,.071],[.023,.011,.072],[.023,.021,.074]]]

// ---- the material

const numbers={
  MF_Hair_Color:['Multiply_3.ConstB:1.5','Power_0.ConstExponent:1.7'],
  MF_RedHairBoost:['Power_2.ConstExponent:1.6'],
  MF_RGB2YCbCr:['Multiply_0.ConstA:.2','Multiply_1.ConstA:.7','Multiply_2.ConstA:.1','Multiply_3.ConstB:.6',
    'Multiply_4.ConstB:.8','Add_2.ConstB:.45','Add_3.ConstB:.55'],
  MF_YCbCrAdjustments_BoostRedness:['Multiply_0.ConstB:.8','Multiply_1.ConstB:1.2'],
  MF_YCbCr2RGB:['Multiply_0.ConstB:1.3','Multiply_1.ConstB:.3','Multiply_2.ConstB:.2','Multiply_3.ConstB:1.6',
    'Subtract_0.ConstB:.5','Subtract_1.ConstB:.45','Subtract_2.ConstB:.56','Subtract_5.ConstB:.4']
}
const defaults={AbsorptionEumelanin:[.4,.7,1.3],AbsorptionPheomelanin:[.2,.9,1.6],AbsorptionRoughness:.4,
  AbsorptionPolynomial:[4,.5,1,-2,.7,.3],DesaturationLuminance:[.25,.6,.15]}
const expression=(kind,name,props)=>({cls:'MaterialExpression'+kind,name:'MaterialExpression'+name,props})
function materials(base=shared){
  const scalars={hairMelanin:.55,hairRedness:.6,HairRoughness:.3,RoughnessVariation:.4,MelaninVariationFine:.9,
    MelaninVariationRough:.2,Desat:.25,Spec0:.3,Spec1:.8,SpecEdge:.7,SpecFront:.7,WhiteAmount:0,RedVariation:0,Ombre:0,
    Highlights:0,Region:0}
  const parameters=[
    ...Object.entries(scalars).map(([name,value])=>expression('ScalarParameter','S_'+name,
      {ParameterName:nameValue(name),DefaultValue:float(value)})),
    ...['ColorMask','IsHelmet','bIsHairCards'].map(name=>expression('StaticSwitchParameter','W_'+name,
      {ParameterName:nameValue(name),DefaultValue:bool(false)})),
    expression('VectorParameter','V_dye',{ParameterName:nameValue('hairDye'),DefaultValue:color(.9,.6,.3)})]
  return {
    'Materials/MI_Hair.uasset':asset({exports:[{cls:'MaterialInstanceConstant',name:'MI_Hair',
      props:{Parent:object(at('Materials/M_hair_v4',base))}}]}),
    'Materials/M_hair_v4.uasset':asset({exports:[{cls:'Material',name:'M_hair_v4',props:{}},...parameters]}),
    ...Object.fromEntries(Object.entries(numbers).map(([name,nodes])=>['Materials/'+name+'.uasset',
      asset({exports:[{cls:'MaterialFunction',name,props:{}},...nodes.map(text=>{
        const [node,value]=text.split(':'),[id,field]=node.split('.')
        return expression(id.split('_')[0],id,{[field]:float(Number(value))})
      })]})]))
  }
}

// ---- the chain

const reference=path=>{
  const [type,,write]=struct('EditorOnlyAssetReference',{Asset:soft(path)})
  return [type,8,write]
}
function content({head='Made/Head',roots=2,base=shared,hair=groomAsset(strands,.5,['MI_Hair'],base),without=[]}={}){
  const files={
    'Made/WI_Hair.uasset':asset({exports:[{cls:'MetaHumanWardrobeItem',name:'WI',
      props:{PrincipalAsset:reference(at('Made/Hair_Binding',base))}}]}),
    'Made/Hair_Binding.uasset':asset({exports:[{cls:'GroomBindingAsset',name:'B',props:{
      Groom:object(at('Made/Hair',base)),SourceSkeletalMesh:object(at(head,base)),
      GroupInfos:list([struct('I',{RenRootCount:int(roots)})])}}]}),
    'Made/Hair.uasset':hair,
    'Made/Head.uasset':packed('SkeletalMesh','Head',mesh),
    ...materials(base)
  }
  for(const name of without)delete files[name]
  return files
}
const choice={item:at('Made/WI_Hair')}
const scale=1.25
// The head of the character: the head of the binding moved, in the scaled frame.
const target=Float32Array.from(headRest(),(x,i)=>x+shift[i%3])
const hash=rawHash

async function slot({files=content(),asked=[],...more}={}){
  return readGroomSlot({slot:'hair',choice,defaults,target,scale,decompress,hash,
    load:async name=>{asked.push(name);return files[name]},...more})
}
const refusal=async(options,pattern)=>{
  const out=await slot(options)
  assert.equal(out.bytes,undefined,String(pattern))
  assert.equal(out.settings,undefined)
  assert.equal(out.rows.length,1,String(pattern))
  const [row]=out.rows
  assert.deepEqual([row.part,row.use,row.source],['Hair','not-applied',(options.choice??choice).item],String(pattern))
  assert.match(row.reason,pattern)
  assert.ok(row.reason.length<=300)
  return row
}

test('moves the strands onto the head of the character and stores them without its scale',async()=>{
  const out=await slot()
  assert.equal(out.slot,'hair')
  const groom=decodeGroom(out.bytes)
  assert.deepEqual([groom.strands,groom.points],[2,5])
  const expected=strands.flat().flatMap(p=>p.map((x,d)=>(x+shift[d])/scale))
  expected.forEach((x,i)=>near(groom.positions[i],x,1e-7,'position '+i))
  // The radius is that of the authored width, whatever the scale.
  near(groom.radii[0],.0001,1e-10,'radius')
  const look=await readHairLook({material:at('Materials/MI_Hair'),defaults,load:async name=>content()[name]})
  for(const [p,strand] of [[0,0],[2,1]])
    assert.deepEqual([...groom.colors.subarray(3*p,3*p+3)],look.colour(strandSeed(strand)))
  assert.deepEqual(out.settings,{roughness:look.roughness,specular:look.specular,shadow:50})
  assert.deepEqual(out.rows,[{part:'Hair',read:'read',use:'applied',source:choice.item,reason:'2 strands, 5 points.'}])
})

test('gives every part its own name and turns lashes with a wider patch',async()=>{
  for(const [name,part] of [['brows','Eyebrows'],['lashes','Eyelashes']]){
    const out=await slot({slot:name})
    assert.ok(out.bytes)
    assert.equal(out.rows[0].part,part)
  }
  // A step in the skin which only a patch of more than three rings reaches.
  const bent=Float32Array.from(target)
  for(let j=0;j<side;j++)bent[3*(9*side+j)+1]+=.01
  const points=async name=>decodeGroom((await slot({slot:name,target:bent})).bytes).positions
  const hair=await points('hair'),brows=await points('brows'),lashes=await points('lashes')
  assert.deepEqual(hair,brows)
  assert.ok(Math.abs(hair[3]-lashes[3])>1e-4,'the lashes are tilted by the step')
})

test('passes on the reason of the choice without reading a file',async()=>{
  const asked=[]
  for(const [reason,read] of [['No item is selected.','absent'],['More than one item is selected.','unread']]){
    const out=await slot({choice:{reason},asked})
    assert.deepEqual(out.rows,[{part:'Hair',read,use:'not-applied',reason}])
  }
  assert.deepEqual(asked,[])
})

test('refuses a slot with its reason, whole or not at all',async()=>{
  for(const [name,what] of [['Made/WI_Hair.uasset','item'],['Made/Hair_Binding.uasset','binding'],
    ['Made/Hair.uasset','hairstyle'],['Made/Head.uasset','head']]){
    await refusal({files:content({without:[name]})},RegExp('The '+what+' file is not in your MetaHuman folder: '+name))
  }
  await refusal({files:content({roots:3})},/binding has 3 roots, the hairstyle 2 strands/)
  await refusal({choice:{item:'/Engine/Own/WI.WI'}},/not part of the shared content/)
  await refusal({choice:{item:'/Game/Own/WI.WI'}},/item file is not in the package: \/Game\/Own\/WI\.uasset/)
  for(const bad of [0,-1,NaN])await refusal({scale:bad},/scale of the head/)
  await refusal({target:target.slice(3)},/target head/)
  await refusal({load:async()=>{throw Error('the folder is gone')}},/the folder is gone/)
  // A long reason fits a row of the report.
  const long=await refusal({load:async()=>{throw Error('x'.repeat(999))}},/x/)
  assert.equal(long.reason.length,300)
  await refusal({files:content({hair:asset({exports:[{cls:'Texture2D',name:'Map'}]})})},/GroomAsset/)
})

test('refuses the head with several meshes before it asks for the head or the hairstyle',async()=>{
  const asked=[]
  const row=await refusal({files:content({head:'Made/MH_Groom_Head/MH_Groom_Head'}),asked},/MH_Groom_Head/)
  assert.equal(row.reason,'This hairstyle was made on MH_Groom_Head. Its file holds 8 meshes, which Humanoit does not read.')
  assert.deepEqual(asked,['Made/WI_Hair.uasset','Made/Hair_Binding.uasset'])
})

test('refuses a head which is not that of the hairstyle',async()=>{
  const at_=height=>content({hair:groomAsset(strands.map(s=>s.map(([x,y,z])=>[x,y+height,z])))})
  await refusal({files:at_(.0025)},/roots are 3\.5 mm from the head of the binding, more than 3 mm/)
  assert.ok((await slot({files:at_(.0015)})).bytes)
})

test('colours a hairstyle with the changed parameters of its item',async()=>{
  const plain=decodeGroom((await slot()).bytes)
  const changed=decodeGroom((await slot({choice:{...choice,overrides:{hairmelanin:.95}}})).bytes)
  assert.deepEqual(changed.positions,plain.positions)
  assert.notDeepEqual(changed.colors,plain.colors)
})

test('reads a changed item for its shape only and says so',async()=>{
  const asked=[],note={part:'hair colour',reason:'The hairstyle was customised in Unreal. Its own colour, roughness and specular are not read.'}
  const out=await slot({choice:{...choice,custom:true,note},asked})
  const groom=decodeGroom(out.bytes)
  assert.equal(groom.colors,null)
  assert.deepEqual(out.settings,{shadow:50})
  assert.ok(!asked.some(name=>name.startsWith('Materials/')))
  assert.deepEqual(out.rows[1],{part:'Hair',read:'unread',use:'not-applied',source:choice.item,reason:note.reason})
})

test('keeps the shape where the colour cannot be had',async()=>{
  for(const options of [{defaults:undefined},{files:content({without:['Materials/MF_RedHairBoost.uasset']})},
    {load:async name=>{
      if(name==='Materials/MI_Hair.uasset')throw Error('not in the list.')
      return content()[name]
    }}]){
    const out=await slot(options)
    assert.equal(decodeGroom(out.bytes).colors,null)
    const colour=out.rows.find(row=>/colour was not read/.test(row.reason))
    assert.deepEqual([colour.part,colour.read,colour.use],['Hair','unread','not-applied'])
    assert.match(colour.reason,/Humanoit's colour is used\.$/)
    assert.doesNotMatch(colour.reason,/\.\./)
  }
})

test('says when the colour of one group costs the colour of the whole hairstyle',async()=>{
  const whole='The whole hairstyle uses Humanoit\'s colour.'
  const out=await slot({files:content({hair:groomAsset(strands,.5,['MI_Hair','MI_Other'])})})
  assert.equal(decodeGroom(out.bytes).colors,null)
  assert.deepEqual(out.rows.filter(row=>row.reason===whole).map(row=>[row.part,row.use]),[['Hair','replaced']])
  // With one group, or none with a colour, the note about the colour says it.
  for(const options of [{},{defaults:undefined}])
    assert.ok(!(await slot(options)).rows.some(row=>row.reason===whole))
})

// ---- through the page and its Worker

const files=Object.entries(content()).map(([name],i)=>({id:'f'+i,name}))
function fakeWorkers(log={live:0,most:0,made:0},options={hash}){
  const createWorker=()=>{
    log.made++
    log.most=Math.max(log.most,++log.live)
    let open=true
    const copy=(data,transfer)=>structuredClone(data,{transfer:transfer??[]})
    const worker={
      postMessage(message,transfer){
        const data=copy(message,transfer)
        queueMicrotask(()=>open&&handle(data))
      },
      terminate(){if(open){open=false;log.live--}}
    }
    const handle=createGroomReader((message,transfer)=>{
      const data=copy(message,transfer)
      queueMicrotask(()=>open&&worker.onmessage({data}))
    },options)
    return worker
  }
  return {createWorker,log}
}
test('reads every slot through the page and a Worker of its own, one at a time',async()=>{
  const all=content(),{createWorker,log}=fakeWorkers(),before=target.slice(),progress=[]
  const out=await readGrooms({choices:{hair:choice,brows:choice,lashes:{reason:'No item is selected.'}},target,scale,
    onProgress:slot=>progress.push(slot),deps:{createWorker,decompress,files,
      status:async()=>({state:'installed',classDefaults:true}),defaults:async()=>({hair:defaults}),
      file:async id=>{
        const {name}=files.find(f=>f.id===id)
        return {bytes:all[name].slice(),checked:'file'}
      }}})
  assert.deepEqual(Object.keys(out.grooms),['hair','brows'])
  assert.deepEqual(progress,['hair','brows','lashes'])
  assert.deepEqual([log.made,log.most,log.live],[2,1,0])
  assert.deepEqual(target,before)
  const direct=await slot()
  assert.deepEqual(out.grooms.hair,{bytes:direct.bytes,settings:direct.settings,checked:'file'})
  assert.deepEqual(out.rows.map(row=>[row.part,row.use,row.deviation]),[
    ['Hair','applied','files equal 5.9'],['Eyebrows','applied','files equal 5.9'],['Eyelashes','not-applied',undefined],
    ['Hair','not-applied',undefined]])
  assert.equal(out.rows.at(-1).reason,'Hair cards, low levels of detail, guides and physics are not carried over.')
})

test('reads a hairstyle of the package through the Worker, with or without a shared folder',async()=>{
  const folder='/game/characters/hero/',base='/Game/Characters/Hero/'
  const file=new Blob([archive({'Hero.uasset':new Uint8Array(1),...content({base})})])
  const item={item:at('Made/WI_Hair',base),folder}
  const read=async(state,more={})=>{
    const {createWorker}=fakeWorkers()
    return readGrooms({choices:{hair:item},target,scale,file,deps:{createWorker,decompress,files:[],
      status:async()=>({state,classDefaults:true}),defaults:async()=>({hair:defaults}),
      file:async()=>assert.fail('no shared file'),...more}})
  }
  const out=await read('installed')
  const groom=decodeGroom(out.grooms.hair.bytes)
  assert.ok(groom.colors)
  assert.equal(out.grooms.hair.checked,false)
  assert.ok(out.grooms.hair.used.includes('Made/Hair.uasset'))
  assert.ok(out.grooms.hair.used.includes('Materials/MF_Hair_Color.uasset'))
  assert.equal(out.rows[0].deviation,'files of the package')
  const alone=await read('folder')
  assert.equal(decodeGroom(alone.grooms.hair.bytes).colors,null)
  assert.deepEqual(decodeGroom(alone.grooms.hair.bytes).positions,groom.positions)
  // The class defaults of the folder were not looked at.
  assert.ok(alone.rows.some(row=>/colour was not read: The MetaHuman folder was not found .*again\. Humanoit/.test(row.reason)))
  assert.ok(!alone.rows.some(row=>/has no hair section/.test(row.reason)))
  // A shared material asked for without the folder costs the colour, with the
  // reason of the folder.
  const mixed=new Blob([archive({'Hero.uasset':new Uint8Array(1),...content({base,hair:groomAsset(strands)})})])
  const out_=await readGrooms({choices:{hair:item},target,scale,file:mixed,deps:{createWorker:fakeWorkers().createWorker,
    decompress,files:[],status:async()=>({state:'folder'})}})
  assert.equal(out_.rows[0].use,'applied')
  assert.ok(out_.rows.some(row=>/colour was not read: The MetaHuman folder was not found/.test(row.reason)))
  // Files of both places are named as such.
  const all=content(),list=Object.keys(all).map((name,i)=>({id:'f'+i,name}))
  const both=await readGrooms({choices:{hair:item},target,scale,file:mixed,deps:{createWorker:fakeWorkers().createWorker,
    decompress,files:list,status:async()=>({state:'installed',classDefaults:true}),defaults:async()=>({hair:defaults}),
    file:async id=>({bytes:all[list.find(f=>f.id===id).name].slice(),checked:'file'})}})
  assert.ok(decodeGroom(both.grooms.hair.bytes).colors)
  assert.deepEqual([both.rows[0].deviation,both.grooms.hair.checked],['files of the package and of your folder',false])
})

// Kept strands: fitted to the head of the square and stored without its scale.
const kept=()=>{
  const points=strands.flat()
  return {
    bytes:encodeGroom({offsets:[0,2,5],positions:points.flatMap(p=>p.map(x=>x/scale)),radii:points.map((p,i)=>1e-4+1e-5*i),
      group:[0,1],colors:points.flatMap((p,i)=>[i,2*i,3*i])}),
    skin:headRest().map(x=>x/scale)}
}
// The square, and triangles of a body below the head.
const bodyTriangles=()=>{
  const faces=[]
  for(let i=0;i<side-1;i++)for(let j=0;j<side-1;j++){
    const a=i*side+j,b=a+side
    faces.push(a,a+1,b,b,a+1,b+1)
  }
  return Uint32Array.from([...faces,HEAD,HEAD+1,HEAD+2,0,1,HEAD])
}

test('kept strands are moved to another head at the scale of that one, and stay as authored',()=>{
  const {bytes,skin}=kept(),before=bytes.slice(),to=.8
  const out=refitGroom({slot:'hair',bytes,skin,scale,triangles:bodyTriangles(),target,to})
  assert.deepEqual(bytes,before)
  const source=decodeGroom(bytes),moved=decodeGroom(out)
  strands.flat().flatMap(p=>p.map((x,d)=>(x+shift[d])/to)).forEach((x,i)=>near(moved.positions[i],x,1e-6,'position '+i))
  for(const key of ['offsets','radii','group','colors'])assert.deepEqual(moved[key],source[key],key)
})

test('kept lashes are turned with a wider patch of the skin than kept hair and brows',()=>{
  const {bytes,skin}=kept()
  // A step in the skin which only a patch of more than three rings reaches.
  const bent=headRest()
  for(let j=0;j<side;j++)bent[3*(9*side+j)+1]+=.01
  const points=slot=>decodeGroom(refitGroom({slot,bytes,skin,scale,triangles:bodyTriangles(),target:bent,to:scale})).positions
  const hair=points('hair'),source=decodeGroom(bytes).positions
  assert.deepEqual(points('brows'),hair)
  near(hair[3],source[3],1e-7,'hair beside the step')
  assert.ok(Math.abs(points('lashes')[3]-hair[3])>1e-4,'the lashes are tilted by the step')
})

test('kept strands on the very head stay the very file',()=>{
  const {bytes,skin}=kept()
  const same={slot:'hair',bytes,skin,scale,triangles:bodyTriangles(),target:skin.map(x=>x*scale),to:scale}
  assert.equal(refitGroom(same),bytes)
  // Another scale or another head is another file.
  assert.notEqual(refitGroom({...same,to:1.1*scale}),bytes)
  assert.notEqual(refitGroom({...same,target}),bytes)
})
