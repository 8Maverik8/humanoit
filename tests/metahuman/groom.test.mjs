import test from 'node:test'
import assert from 'node:assert/strict'
import {Out,asset,container,decompress,rawHash,int,bool,float,struct,list,object} from './fixture.mjs'
import {readGroom,readGroomHead,readBinding} from '../../src/metahuman/groom.js'
import {maxRawSize} from '../../src/metahuman/compressed.js'
import {encodeGroom} from '../../src/hair-studio/groom/format.js'
import {HEAD} from '../../src/head/archive.js'

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'')+' '+actual+' is not '+expected)

// ---- HairDescription

// A length with the terminator, negative for UTF-16.
function text(w,s,utf16){
  if(!utf16)return w.string(s)
  w.i32(-(s.length+1))
  for(const c of s+'\0')w.u16(c.charCodeAt(0))
  return w
}
const sizes=[16,12,8,4,4,1]
function attribute(w,[name,type,extent,values],elements,utf16,unique,indexByte){
  text(w,name,utf16).i32(type).i32(extent).i32(elements).i32(1).i32(extent)
  if(type===6&&unique){
    // The layout of 5.8: the different names, then an index for each value.
    const list=[...new Set(values)]
    w.i32(values.length).i32(list.length)
    for(const value of list)text(w,value,utf16)
    if(list.length>1){
      w.u8(indexByte?.zero??0)
      for(const value of values)w.u8(indexByte?.index??list.indexOf(value))
    }
    text(w,'None',utf16)
  }else if(type===6){
    w.i32(values.length)
    for(const value of values)text(w,value,utf16)
    text(w,'None',utf16)
  }else{
    // A vector is one value of several numbers.
    w.i32(sizes[type]).i32(values.length/(type===1?3:1))
    for(const value of values)type===4?w.i32(value):w.f32(value)
    w.raw(new Uint8Array(sizes[type]))
  }
  w.i32(0)
}
function description({strands,vertexCount,strandCount,extra=0,utf16=false,unique=false,indexByte,change}={}){
  const points=strands.flatMap(s=>s.points),n=strands.length
  const sets={
    vertex:[['position',1,1,points.flat()],['groom_width',3,1,strands.flatMap(s=>s.widths)]],
    strand:[['vertexcount',4,1,strands.map(s=>s.points.length)],['groom_curve_type',6,1,strands.map(()=>'Linear')],
      ['groom_guide',4,1,strands.map(s=>s.guide?1:0)],['groom_group_id',4,1,strands.map(s=>s.group??0)]],
    groom:[['groom_tool',6,1,['unit']]]
  }
  change?.(sets)
  const w=new Out().i32(vertexCount??points.length).i32(strandCount??n)
  for(const [set,elements] of [['vertex',points.length],['strand',n],['groom',1]]){
    w.i32(elements).i32(sets[set].length)
    for(const a of sets[set])attribute(w,a,elements,utf16,unique,indexByte)
  }
  return w.raw(new Uint8Array(extra)).done()
}

// Centimetres with Z up. The middle point of the first strand is at a quarter of
// its length. The guide is wider than any strand which is drawn.
const hairs=()=>[
  {points:[[1,2,3],[1,2,4],[1,2,7]],widths:[.02,.02,.01]},
  {points:[[9,9,9],[9,9,10]],widths:[5,5],guide:true},
  {points:[[0,0,0],[2,0,0]],widths:[.01,.01]}
]

const geometry={HairWidth:float(.02),HairWidth_Override:bool(true),HairRootScale:float(1),HairTipScale:float(.5)}
// A container stored without compression whose header has the hash of hashed.
function stored(data,hashed=data){
  const a=container(data,{method:0})
  a.set(rawHash(hashed),32)
  return a
}
function groom({strands=hairs(),curves=2,vertices=7,settings=geometry,groups=[{curves,vertices,settings}],
  data,raw,size,flags=0x200,marker=[0,0,1],trailing=0,before=[],...options}={}){
  raw??=description({strands,...options})
  const id=rawHash(raw).subarray(0,20)
  const tail=new Out().raw(Uint8Array.from(marker)).u32(flags).raw(new Uint8Array(16)).raw(id).i64(size??raw.length).raw(new Uint8Array(trailing)).done()
  return asset({extraPayloads:[...before,{id,data:data??container(raw),size:size??raw.length}],exports:[{cls:'GroomAsset',name:'Hair',tail,props:{
    HairGroupsRendering:list(groups.map(g=>struct('HairGroupsRendering',{GeometrySettings:struct('Geometry',g.settings)}))),
    HairGroupsInfo:list(groups.map(g=>struct('HairGroupInfo',{NumCurves:int(g.curves),NumCurveVertices:int(g.vertices)})))
  }}]})
}
const read=options=>readGroom(groom(options),decompress)

test('reads the drawn strands in the axes and units of Humanoit',async()=>{
  const g=await read()
  assert.deepEqual(g.counts,{strands:2,points:5})
  assert.deepEqual([...g.offsets],[0,3,5])
  assert.deepEqual([...g.group],[0,0])
  const expected=[.01,.03,.02, .01,.04,.02, .01,.07,.02, 0,0,0, .02,0,0]
  expected.forEach((x,i)=>near(g.positions[i],x,1e-8,'position '+i))
  encodeGroom(g)
})

test('scales the radius by the length along the strand, not by the point number',async()=>{
  const g=await read()
  // HairWidth .02 cm, widest drawn point .02: radius = .0001 m * share * scale.
  const expected=[.0001,.0001*(1-.5*.25),.00005*.5,.00005,.00005*.5]
  expected.forEach((x,i)=>near(g.radii[i],x,1e-10,'radius '+i))
})

test('keeps the authored widths without the width override',async()=>{
  const g=await read({settings:{...geometry,HairWidth_Override:bool(false),HairWidth:float(.9)}})
  near(g.radii[0],.02/100/2,1e-10)
})

test('refuses a width override which the file does not give',async()=>{
  const {HairWidth_Override,...settings}=geometry
  await assert.rejects(read({settings}),/HairWidth_Override/)
})

test('reads UTF-16 names',async()=>{
  assert.equal((await read({utf16:true})).counts.strands,2)
})

test('reads the 5.8 name layout with one and two different names',async()=>{
  const two=s=>s.strand[1][3]=['Linear','Cubic','Linear']
  for(const options of [{},{change:two},{utf16:true},{utf16:true,change:two}])
    assert.equal((await read({unique:true,...options})).counts.strands,2,JSON.stringify(Object.keys(options)))
  await assert.rejects(read({unique:true,change:two,indexByte:{zero:1}}),/name index size/)
  await assert.rejects(read({unique:true,change:two,indexByte:{index:2}}),/name index of/)
  await assert.rejects(read({unique:true,change:s=>s.strand[1][3]=Array(3).fill('x').map((x,i)=>x+i).concat('y')}),
    /value count/)
  const many=s=>s.strand[1][3]=Array.from({length:3},(_,i)=>'n'+i)
  assert.equal((await read({unique:true,change:many})).counts.strands,2)
  const raw=description({strands:hairs(),unique:true,change:two})
  for(const length of [raw.length-9,raw.length>>1])
    await assert.rejects(read({raw:raw.slice(0,length)}),/truncated|string|value|name/)
})

test('tells the two layouts apart for a UTF-16 name of one character',async()=>{
  const short=s=>s.strand[1][3]=['a','a','a']
  for(const unique of [false,true])
    assert.equal((await read({utf16:true,unique,change:short})).counts.strands,2,String(unique))
})

test('refuses more than 256 different names',async()=>{
  const strands=Array.from({length:257},()=>({points:[[0,0,0],[0,0,1]],widths:[.02,.02]}))
  const change=s=>s.strand[1][3]=strands.map((x,i)=>'n'+i)
  await assert.rejects(read({strands,curves:257,vertices:771,unique:true,change}),/unique names/)
})

test('refuses damaged and foreign descriptions',async()=>{
  const bad=async(options,pattern)=>assert.rejects(read(options),pattern)
  await bad({extra:1},/bytes are left/)
  await bad({vertexCount:8},/vertex elements/)
  await bad({strandCount:4},/strand elements/)
  await bad({vertexCount:2**30},/vertex count/)
  await bad({strandCount:2**24},/strand count/)
  await bad({raw:description({strands:hairs()}).slice(0,-9)},/truncated|string|value/)
  await bad({change:s=>s.vertex[0][3].pop()},/value count/)
  await bad({change:s=>s.vertex[1][1]=7},/attribute type/)
  await bad({change:s=>s.vertex.pop()},/no vertex.groom_width/)
  await bad({change:s=>s.strand[0][3][0]=4},/points of/)
  await bad({change:s=>s.strand[3][3][0]=1},/group of a strand/)
  await bad({change:s=>s.vertex[0][3][0]=NaN},/strand position/)
  await bad({change:s=>s.vertex[0][3][0]=1e7},/strand position/)
  await bad({change:s=>s.vertex[1][3][0]=NaN},/strand width/)
  await bad({curves:3},/differ from the asset/)
  await bad({vertices:8},/differ from the asset/)
  await bad({flags:0},/payload layout/)
  await bad({marker:[0,0,0]},/native flags/)
  await bad({trailing:1},/native data/)
  await bad({size:2**30},/payload size/)
  const {HairRootScale,...partial}=geometry
  await bad({settings:partial},/HairRootScale/)
  await bad({settings:{...geometry,HairWidth:float(1),HairRootScale:float(100)}},/radius/)
  await assert.rejects(readGroom(asset({exports:[{cls:'Texture2D',name:'Map'}]}),decompress),/GroomAsset/)
})

test('draws a point with a negative width with none',async()=>{
  const strands=hairs()
  strands[0].widths=[.02,-.5,.01]
  const g=await read({strands})
  assert.equal(g.radii[1],0)
  near(g.radii[0],.0001,1e-10)
  for(const width of [NaN,Infinity,-Infinity]){
    const bad=hairs()
    bad[0].widths=[.02,width,.01]
    await assert.rejects(read({strands:bad}),/strand width/)
  }
})

// 257 strands of two points and a last vertex attribute with a variable number
// of values: two chunks of 256 vertices and a third.
function variable({elements=514,chunks=Math.ceil(elements/256),edit,tail=[514,0,0],name='groom_knots',set='vertex'}={}){
  const strands=Array.from({length:257},(_,i)=>({points:[[i,0,0],[i,0,1]],widths:[1,1]}))
  const extra=w=>{
    text(w,name).i32(3).i32(0).i32(set==='vertex'?514:257).i32(1).i32(chunks)
    for(let k=0;k<chunks;k++){
      const n=Math.min(256,elements-256*k)
      const chunk={values:2*n,n,start:Array.from({length:n},(_,i)=>2*i),count:Array(n).fill(1),max:Array(n).fill(2)}
      edit?.(chunk,k)
      w.i32(chunk.values)
      for(let i=0;i<2*n;i++)w.f32(i)
      w.i32(chunk.n)
      for(const x of [...chunk.start,...chunk.count,...chunk.max])w.i32(x)
    }
    for(const x of tail)w.i32(x)
    w.i32(0)
  }
  const points=strands.flatMap(s=>s.points)
  const w=new Out().i32(514).i32(257)
  for(const [s,count,list] of [['vertex',514,[['position',1,1,points.flat()],['groom_width',3,1,strands.flatMap(x=>x.widths)]]],
    ['strand',257,[['vertexcount',4,1,strands.map(()=>2)]]],['groom',1,[]]]){
    w.i32(count).i32(list.length+(s===set))
    for(const a of list)attribute(w,a,count)
    if(s===set)extra(w)
  }
  return {raw:w.done(),curves:257,vertices:771}
}

test('skips an unused attribute with a variable number of values',async()=>{
  const g=await read(variable())
  assert.deepEqual(g.counts,{strands:257,points:514})
  const bad=(options,pattern)=>assert.rejects(read(variable(options)),pattern)
  await bad({chunks:1},/chunk count/)
  await bad({edit:c=>c.values=-1},/value count/)
  await bad({edit:c=>c.values=2**30},/value count/)
  await bad({edit:c=>c.n--},/chunk size/)
  await bad({edit:c=>c.start[0]=-1},/value range/)
  await bad({edit:c=>c.count[0]=-1},/value range/)
  await bad({edit:c=>c.count[0]=3},/value range/)
  await bad({edit:c=>c.start[c.n-1]=2*c.n-1},/value range/)
  await bad({edit:(c,k)=>{if(k===2)c.max[1]=9}},/value range/)
  await bad({tail:[513,0,0]},/element count/)
  await bad({tail:[514,1,0]},/default of/)
  await bad({tail:[514,0,1]},/default of/)
  await assert.rejects(read({change:s=>s.vertex[0][2]=0}),/attribute extent of vertex.position/)
})

test('names a hairstyle above the limits before unpacking it',async()=>{
  const groups=list=>list.map(([curves,points])=>({curves,vertices:curves+points,settings:geometry}))
  const broken=new Uint8Array(8)
  const refused=(list,message)=>assert.rejects(read({groups:groups(list),data:broken}),{message})
  await refused([[10,4000000],[10,200000]],'The hairstyle has 4200000 points. The limit is 4194303.')
  await refused([[10,2**22]],'The hairstyle has 4194304 points. The limit is 4194303.')
  await refused([[150000,300000],[60000,120000]],'The hairstyle has 210000 strands. The limit is 200000.')
  await assert.rejects(read({groups:groups([[-1,8]])}),/NumCurves/)
  await assert.rejects(read({groups:groups([[5,-1]])}),/HairGroupsInfo/)
})

test('checks the id, size and checksum of a description stored without compression',async()=>{
  const raw=description({strands:hairs()}),changed=description({strands:hairs(),change:s=>s.vertex[0][3][0]=1.5})
  assert.equal((await read({raw,data:stored(raw)})).counts.strands,2)
  await assert.rejects(read({raw,data:stored(changed,raw)}),/checksum/)
  await assert.rejects(read({raw,data:stored(changed)}),/payload id/)
  await assert.rejects(read({raw,data:stored(raw.subarray(0,-1),raw)}),/data size/)
})

test('takes the payload which the record names',async()=>{
  const other=description({strands:hairs(),change:s=>s.vertex[0][3][0]=4})
  const before=[{id:rawHash(other).subarray(0,20),data:container(other),size:other.length}]
  near((await read({before})).positions[0],.01,1e-8)
})

// The data is damaged, so nothing of that size is allocated.
test('a description may be as large as the decompressed data may be',async()=>{
  const data=new Uint8Array(8)
  await assert.rejects(read({size:maxRawSize,data}),/short header/)
  await assert.rejects(read({size:maxRawSize+1,data}),/payload size/)
})

test('keeps the width, group and widest point of interleaved groups',async()=>{
  const strands=[
    {points:[[0,0,0],[0,0,1]],widths:[1,1],group:1},
    {points:[[1,0,0],[1,0,1]],widths:[.5,.5],group:0},
    {points:[[2,0,0],[2,0,1]],widths:[2,1],group:1}
  ]
  const group=(curves,width)=>({curves,vertices:3*curves,settings:{...geometry,HairWidth:float(width),HairTipScale:float(1)}})
  const g=await read({strands,groups:[group(1,.01),group(2,.02)]})
  assert.deepEqual([...g.group],[1,0,1])
  const expected=[.00005,.00005,.00005,.00005,.0001,.00005]
  expected.forEach((x,i)=>near(g.radii[i],x,1e-10,'radius '+i))
})

test('refuses hair which would be drawn without any width',async()=>{
  const zero=change=>read({settings:{...geometry,...change}})
  await assert.rejects(zero({HairWidth:float(0)}),/all strand widths are zero/)
  await assert.rejects(zero({HairRootScale:float(0),HairTipScale:float(0)}),/all strand widths are zero/)
  assert.ok((await zero({HairRootScale:float(0)})).radii[2]>0)
  assert.ok((await zero({HairTipScale:float(0)})).radii[0]>0)
  const strands=[{points:[[0,0,0],[0,0,1]],widths:[1,1]},{points:[[1,0,0],[1,0,1]],widths:[1,1],group:1}]
  const group=width=>({curves:1,vertices:3,settings:{...geometry,HairWidth:float(width)}})
  await assert.rejects(read({strands,groups:[group(0),group(0)]}),/all strand widths are zero/)
})

test('a group without width is imported as it is beside a visible one',async()=>{
  const two=widths=>[{points:[[0,0,0],[0,0,1]],widths:[1,1]},{points:[[1,0,0],[1,0,1]],widths,group:1}]
  const group=settings=>({curves:1,vertices:3,settings:{...geometry,HairTipScale:float(1),...settings}})
  const cases={
    'width of zero':[[1,1],{HairWidth:float(0)}],
    'no authored width':[[0,0],{}],
    'no authored width and no override':[[0,0],{HairWidth_Override:bool(false)}]
  }
  for(const [name,[widths,settings]] of Object.entries(cases)){
    const g=await read({strands:two(widths),groups:[group(),group(settings)]})
    assert.deepEqual([...g.group],[0,1],name)
    assert.ok(g.radii[0]>0&&g.radii[1]>0,name)
    assert.deepEqual([g.radii[2],g.radii[3]],[0,0],name)
  }
})

// ---- binding

test('reads the groom, the head and the roots of a binding',()=>{
  const head='/Mount/Heads/Head.Head',hair='/Mount/Grooms/Hair.Hair'
  const props={Groom:object(hair),SourceSkeletalMesh:object(head),
    GroupInfos:list([struct('Info',{RenRootCount:int(2)}),struct('Info',{RenRootCount:int(3)})])}
  const binding=change=>asset({exports:[{cls:'GroomBindingAsset',name:'Binding',props:change??props}]})
  assert.deepEqual(readBinding(binding()),{groom:hair,head,roots:5})
  const {SourceSkeletalMesh,...headless}=props
  assert.throws(()=>readBinding(binding(headless)),/SourceSkeletalMesh/)
})

// ---- head

function element(w,name,attributeName,type,extent,values,{missing=-1,bits}={}){
  const count=bits??values.length/(type===1?3:extent)
  w.string(name).i32(1).i32(count)
  const words=new Uint8Array(4*Math.ceil(count/32))
  for(let i=0;i<count;i++)if(i!==missing)words[i>>3]|=1<<(i&7)
  w.raw(words).i32(0).i32(count).i32(1)
  w.string(attributeName).i32(type).i32(extent).i32(count).i32(1).i32(extent).i32(sizes[type]).i32(values.length/(type===1?3:1))
  w.raw(new Uint8Array((type===1?Float32Array:Int32Array).from(values).buffer))
}
// Vertex i sits at (i, 2, 3) cm. Two more vertices than the head has, and one
// triangle which uses one of them.
function meshData({nan=false,missing,corner=0,first=0}={}){
  const count=HEAD+2,positions=new Float32Array(3*count)
  for(let i=0;i<count;i++)positions.set([i%100,2,3],3*i)
  positions[0]=first
  if(nan)positions[3]=NaN
  const w=new Out().i32(9)
  element(w,'Vertices','Position ',1,1,positions,{missing})
  element(w,'VertexInstances','VertexIndex',4,1,[2,1,0,HEAD])
  element(w,'Triangles','VertexInstanceIndex',4,3,[0,1,2, 0,1,3, corner,2,1])
  return w.done()
}
const payload=(raw,data=container(raw))=>({id:rawHash(raw).subarray(0,20),data,size:raw.length})
const meshAsset=extraPayloads=>asset({extraPayloads,exports:[{cls:'SkeletalMesh',name:'Head'}]})
function meshHead({data,...options}={}){
  const raw=meshData(options)
  return meshAsset([payload(raw,data)])
}
const head=options=>readGroomHead(meshHead(options),decompress)

test('reads the head vertices and triangles of a binding head',async()=>{
  const {positions,triangles}=await head()
  assert.equal(positions.length,3*HEAD)
  near(positions[3*7],.07,1e-8);near(positions[3*7+1],.03,1e-8);near(positions[3*7+2],.02,1e-8)
  assert.deepEqual([...triangles],[2,1,0,2,0,1])
  await assert.rejects(head({nan:true}),/head position/)
  await assert.rejects(head({missing:5}),/removed elements/)
  await assert.rejects(head({corner:9}),/triangle corner/)
})

test('a head file with several meshes is refused with their number',async()=>{
  const two=meshAsset([payload(meshData()),payload(meshData({first:1}))])
  await assert.rejects(readGroomHead(two,decompress),{message:'The head of this hairstyle holds 2 meshes, which are not read.'})
})

test('checks the id and checksum of a mesh stored without compression',async()=>{
  const raw=meshData(),changed=meshData({first:1})
  assert.equal((await head({data:stored(raw)})).positions[0],0)
  await assert.rejects(head({data:stored(changed,raw)}),/checksum/)
  await assert.rejects(head({data:stored(changed)}),/payload id/)
})
