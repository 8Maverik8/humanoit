// A synthetic hairstyle of a package: item, binding, strands and head, moved onto
// another head. Every number here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {Out,asset,archive,container,decompress,rawHash,int,bool,float,soft,struct,list,object,itemStruct,path} from './fixture.mjs'
import {openPackage} from '../../src/metahuman/package.js'
import {hairFiles,readHairstyle} from '../../src/metahuman/grooms.js'
import {createReader} from '../../src/metahuman/worker.js'
import {maxRawSize} from '../../src/metahuman/compressed.js'
import {decodeGroom} from '../../src/hair-studio/groom/format.js'
import {HEAD} from '../../src/head/archive.js'

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,label+' '+actual+' is not '+expected)

// The head is a square of skin in the XZ plane, 1 cm between vertices.
const side=11
const headRest=()=>{
  const rest=new Float32Array(3*HEAD)
  for(let i=0;i<side;i++)for(let j=0;j<side;j++)rest.set([.01*i,0,.01*j],3*(i*side+j))
  return rest
}
// Centimetres with Z up.
const stored=(p,o)=>[p[o]*100,p[o+2]*100,p[o+1]*100]
const sizes=[16,12,8,4,4,1]
function element(w,name,attribute,type,extent,values){
  const count=values.length/(type===1?3:extent)
  w.string(name).i32(1).i32(count)
  w.raw(new Uint8Array(4*Math.ceil(count/32)).fill(255)).i32(0).i32(count).i32(1)
  w.string(attribute).i32(type).i32(extent).i32(count).i32(1).i32(extent).i32(sizes[type]).i32(values.length/(type===1?3:1))
  w.raw(new Uint8Array((type===1?Float32Array:Int32Array).from(values).buffer))
}
const packed=(cls,raw,tail,props)=>{
  const id=rawHash(raw).subarray(0,20)
  return asset({extraPayloads:[{id,data:container(raw),size:raw.length}],
    exports:[{cls,name:'Made',tail:tail?.(id),props}]})
}
function headAsset(){
  const rest=headRest(),positions=[],faces=[]
  for(let i=0;i<HEAD;i++)positions.push(...stored(rest,3*i))
  for(let i=0;i<side-1;i++)for(let j=0;j<side-1;j++){
    const a=i*side+j,b=a+side
    faces.push(a,a+1,b,b,a+1,b+1)
  }
  const w=new Out().i32(9)
  element(w,'Vertices','Position ',1,1,positions)
  element(w,'VertexInstances','VertexIndex',4,1,Array.from({length:side*side},(_,i)=>i))
  element(w,'Triangles','VertexInstanceIndex',4,3,faces)
  return packed('SkeletalMesh',w.done())
}
function groomAsset(strands){
  const points=strands.flat(),n=strands.length
  const sets=[
    [points.length,[['position',1,points.flatMap(p=>stored(p,0))],['groom_width',3,points.map(()=>.02)]]],
    [n,[['vertexcount',4,strands.map(s=>s.length)]]],
    [1,[]]]
  const w=new Out().i32(points.length).i32(n)
  for(const [count,attributes] of sets){
    w.i32(count).i32(attributes.length)
    for(const [name,type,values] of attributes){
      w.string(name).i32(type).i32(1).i32(count).i32(1).i32(1).i32(sizes[type]).i32(count)
      for(const v of values)type===4?w.i32(v):w.f32(v)
      w.raw(new Uint8Array(sizes[type])).i32(0)
    }
  }
  const raw=w.done()
  // The fixture writes the empty object id itself.
  const tail=id=>new Out().raw(Uint8Array.of(0,0,1)).u32(0x200).raw(new Uint8Array(16)).raw(id).i64(raw.length).done()
  return packed('GroomAsset',raw,tail,{
    HairGroupsRendering:list([struct('R',{GeometrySettings:struct('G',{HairWidth:float(.02),HairWidth_Override:bool(true),
      HairRootScale:float(1),HairTipScale:float(.5)})})]),
    HairGroupsInfo:list([struct('I',{NumCurves:int(n),NumCurveVertices:int(points.length+n)})])
  })
}
// A strand of two points, 1 cm long, whose root is gap metres above the skin.
const strand=(x,z,gap=.001)=>[[x,gap,z],[x,gap+.01,z]]
// count strands, the first of which are far above the skin.
const crowd=(count,far=0,farGap=.01,gap=.001)=>Array.from({length:count},(_,i)=>
  strand(.005+.01*(i%9),.005+.01*(Math.floor(i/9)%9),i<far?farGap:gap))
const two=[strand(.05,.05),strand(.023,.071)]

const one=(cls,props)=>asset({exports:[{cls,name:'Made',props}]})
const item=path('WI_H')
const files=({strands=two,roots=strands.length,principal=soft(path('Binding')),change}={})=>{
  const all={
    'Hero.uasset':new Uint8Array(8),
    'Hero/WI_H.uasset':one('MetaHumanWardrobeItem',{PrincipalAsset:principal}),
    'Hero/Binding.uasset':one('GroomBindingAsset',{Groom:object(path('Strands')),SourceSkeletalMesh:object(path('Head')),
      GroupInfos:list([struct('Info',{RenRootCount:int(roots)})])}),
    'Hero/Strands.uasset':groomAsset(strands),
    'Hero/Head.uasset':headAsset()
  }
  change?.(all)
  return all
}
const open=options=>openPackage(archive(files(options)))
const shift=[.01,.02,-.005]
const moved=scale=>headRest().map((x,i)=>(x+shift[i%3])*scale)
const read=(options,scale=1)=>readHairstyle(hairFiles(open(options),item),{target:moved(scale),scale,decompress})

test('moves the strands onto the head of the character and stores them without its scale',async()=>{
  const out=await read({},1.25)
  assert.deepEqual([out.strands,out.points,out.loose],[2,4,0])
  const groom=decodeGroom(out.bytes)
  two.flat().forEach((point,p)=>{
    // The roots follow the skin, their height above it does not grow.
    const expected=[point[0]+shift[0],point[1]/1.25+shift[1],point[2]+shift[2]]
    expected.forEach((x,d)=>near(groom.positions[3*p+d],x,1e-6,'point '+p+' '+d))
  })
})

test('the radii keep the authored width at any scale',async()=>{
  for(const scale of [1,1.5]){
    const {radii}=decodeGroom((await read({},scale)).bytes)
    ;[.0001,.00005,.0001,.00005].forEach((x,i)=>near(radii[i],x,1e-10,'radius '+i))
  }
})

test('an unusable scale or target is refused',async()=>{
  for(const change of [{scale:0},{scale:NaN},{scale:Infinity},{target:new Float32Array(3)},{target:moved(1).fill(NaN,0,1)}])
    await assert.rejects(readHairstyle(hairFiles(open(),item),{target:moved(1),scale:1,decompress,...change}),
      {message:'The scale of the head is not usable.'})
})

test('each file outside the package is named, and no large file is read before that',()=>{
  for(const [name,what,opened] of [['Binding','The binding of this hairstyle is',1],
    ['Strands','The strands of this hairstyle are',2],['Head','The head of this hairstyle is',2]]){
    const pkg=open({change:all=>delete all['Hero/'+name+'.uasset']}),asked=[]
    const watched={...pkg,read:entry=>{asked.push(entry);return pkg.read(entry)}}
    assert.throws(()=>hairFiles(watched,item),{message:what+' a reference to Unreal content which is not in the package.'})
    assert.deepEqual(asked,['Hero/WI_H.uasset','Hero/Binding.uasset'].slice(0,opened),name)
  }
})

test('a file above the payload limit is refused by its size and never read',()=>{
  for(const name of ['WI_H','Binding','Strands','Head']){
    const pkg=open(),entry='Hero/'+name+'.uasset',asked=[]
    const watched={...pkg,files:new Map(pkg.files).set(entry,maxRawSize+1),
      read:wanted=>{asked.push(wanted);return pkg.read(wanted)}}
    assert.throws(()=>hairFiles(watched,item),{message:'A file of this hairstyle is larger than 256 MiB.'},name)
    assert.ok(!asked.includes(entry),name)
  }
  const pkg=open()
  assert.ok(hairFiles({...pkg,files:new Map(pkg.files).set('Hero/Head.uasset',maxRawSize)},item))
})

test('the hair worker unpacks and verifies both the strands and the head',{timeout:10000},async()=>{
  const bytes=archive(files())
  async function load(damage){
    const requests=[],answers=[]
    const handle=createReader((message,transfer)=>{
      const sent=structuredClone(message,{transfer:transfer??[]})
      if(sent.id===undefined){answers.push(sent);return}
      requests.push(sent.id)
      let at=0
      const blocks=sent.sizes.map(([length,rawSize])=>({data:sent.data.subarray(at,at+=length),rawSize}))
      const data=decompress({...sent,blocks})
      if(damage===requests.length)data[0]^=1
      handle({id:sent.id,data})
    })
    await handle({file:{size:bytes.length,arrayBuffer:async()=>bytes.slice().buffer},
      hair:{item,target:moved(1),scale:1}})
    return {requests,last:answers.at(-1)}
  }
  const {requests,last}=await load()
  assert.deepEqual(requests,[1,2])
  assert.deepEqual(last.hair.bytes,(await read()).bytes)
  for(const damage of [1,2])assert.match((await load(damage)).last.error,/checksum/)
})

test('an item of another class is refused',()=>{
  const pkg=open({change:all=>all['Hero/WI_H.uasset']=one('Texture2D')})
  assert.throws(()=>hairFiles(pkg,item),{message:'This is not a wardrobe item.'})
})

test('the item path is read as a text and as a struct',()=>{
  for(const principal of [soft(path('Binding')),itemStruct(path('Binding'))])
    assert.deepEqual(hairFiles(open({principal}),item).used,
      ['WI_H','Binding','Strands','Head'].map(name=>'Hero/'+name+'.uasset'))
})

test('a wrong number of roots is refused',async()=>{
  await assert.rejects(read({roots:3}),{message:'The binding has 3 roots, the hairstyle 2 strands.'})
})

test('a median above 2 mm is refused, one below is not',async()=>{
  assert.equal((await read({strands:crowd(20,0,0,.0019)})).loose,0)
  assert.equal((await read({strands:crowd(20,1,.005,.002)})).loose,0)
  await assert.rejects(read({strands:crowd(20,0,0,.0021)}),
    {message:'At least half of the roots are more than 2 mm from the head in the file.'})
})

test('strands which start inside gathered hair are imported, counted and moved with the head',async()=>{
  const strands=crowd(40,12,.02),out=await read({strands})
  assert.equal(out.loose,12)
  const {positions}=decodeGroom(out.bytes)
  strands.flat().forEach((point,p)=>point.forEach((x,d)=>near(positions[3*p+d],x+shift[d],1e-6,'point '+p+' '+d)))
})

test('half of the roots away from the head are refused, one fewer is not',async()=>{
  assert.equal((await read({strands:crowd(40,19,.02)})).loose,19)
  await assert.rejects(read({strands:crowd(40,20,.02)}),/At least half of the roots/)
})

test('the files returned by hairFiles hold no reference to the package',()=>{
  const bytes=archive(files()),out=hairFiles(openPackage(bytes),item)
  assert.deepEqual(Object.keys(out),['roots','groom','head','used'])
  for(const file of [out.groom,out.head])assert.notEqual(file.buffer,bytes.buffer)
})

test('the files are let go as they are read',async()=>{
  const given=hairFiles(open(),item)
  await readHairstyle(given,{target:moved(1),scale:1,decompress})
  assert.deepEqual([given.groom,given.head],[undefined,undefined])
})
