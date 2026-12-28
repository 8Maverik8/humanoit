import test from 'node:test'
import assert from 'node:assert/strict'
import {Out,asset,container,decompress,rawHash,int,bool,float,struct,list,object,nameValue} from './fixture.mjs'
import {readGroom,readGroomHead,readBinding} from '../../src/metahuman/groom.js'
import {moveStrands,rootGap,maxRootGap,nearestRotation} from '../../src/metahuman/groom-move.js'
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
// The fixture hashes with SHA-256 in place of BLAKE3.
const hash=rawHash
// A container stored without compression whose header has the hash of hashed.
function stored(data,hashed=data){
  const a=container(data,{method:0})
  a.set(rawHash(hashed),32)
  return a
}
function groom({strands=hairs(),curves=2,vertices=7,settings=geometry,shadow={HairShadowDensity:float(.5)},
  groups=[{curves,vertices,settings,shadow}],materials,data,raw,size,flags=0x200,marker=[0,0,1],trailing=0,...options}={}){
  raw??=description({strands,...options})
  const id=rawHash(raw).subarray(0,20)
  const tail=new Out().raw(Uint8Array.from(marker)).u32(flags).raw(new Uint8Array(16)).raw(id).i64(size??raw.length).raw(new Uint8Array(trailing)).done()
  return asset({extraPayloads:[{id,data:data??container(raw),size:size??raw.length}],exports:[{cls:'GroomAsset',name:'Hair',tail,props:{
    HairGroupsRendering:list(groups.map(g=>struct('HairGroupsRendering',{GeometrySettings:struct('Geometry',g.settings),
      ShadowSettings:struct('Shadow',g.shadow),...g.slot&&{MaterialSlotName:nameValue(g.slot)}}))),
    HairGroupsInfo:list(groups.map(g=>struct('HairGroupInfo',{NumCurves:int(g.curves),NumCurveVertices:int(g.vertices)}))),
    ...materials&&{HairGroupsMaterials:list(materials.map(([slot,path])=>struct('HairGroupsMaterial',{Material:object(path),...slot&&{SlotName:nameValue(slot)}})))}
  }}]})
}
const read=options=>readGroom(groom(options),decompress,{hash})

test('reads the drawn strands in the axes and units of Humanoit',async()=>{
  const g=await read()
  assert.deepEqual(g.counts,{strands:2,points:5,guides:1,negativeWidths:0})
  assert.equal(g.hasColors,false)
  assert.deepEqual([...g.offsets],[0,3,5])
  assert.deepEqual([...g.group],[0,0])
  assert.equal(g.shadow,.5)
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
  await bad({shadow:{}},/HairShadowDensity/)
  await bad({settings:{...geometry,HairWidth:float(1),HairRootScale:float(100)}},/radius/)
  await assert.rejects(readGroom(asset({exports:[{cls:'Texture2D',name:'Map'}]}),decompress),/GroomAsset/)
})

test('draws a point with a negative width with none and counts it among the drawn ones',async()=>{
  const strands=hairs()
  strands[0].widths=[.02,-.5,.01]
  strands[1].widths=[-1,5]
  // No width at all is not a negative one.
  strands[2].widths=[.01,0]
  const g=await read({strands})
  assert.equal(g.counts.negativeWidths,1)
  assert.equal(g.radii[1],0)
  near(g.radii[0],.0001,1e-10)
  for(const width of [NaN,Infinity,-Infinity]){
    const bad=hairs()
    bad[0].widths=[.02,width,.01]
    await assert.rejects(read({strands:bad}),/strand width/)
  }
})

test('says whether the strands store colours',async()=>{
  const g=await read({change:s=>s.vertex.push(['groom_color',1,1,Array(21).fill(.5)])})
  assert.equal(g.hasColors,true)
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
  assert.deepEqual(g.counts,{strands:257,points:514,guides:0,negativeWidths:0})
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
  const groups=list=>list.map(([curves,points])=>({curves,vertices:curves+points,settings:geometry,shadow:{HairShadowDensity:float(.5)}}))
  const broken=new Uint8Array(8)
  const refused=(list,message)=>assert.rejects(read({groups:groups(list),data:broken}),{message})
  await refused([[10,4000000],[10,200000]],'The hairstyle has 4200000 points, more than 4194303')
  await refused([[150000,300000],[60000,120000]],'The hairstyle has 210000 strands, more than 200000')
  await assert.rejects(read({groups:[{curves:-1,vertices:7,settings:geometry,shadow:{HairShadowDensity:float(.5)}}]}),/NumCurves/)
  await assert.rejects(read({groups:groups([[5,-1]])}),/HairGroupsInfo/)
})

test('checks the id, size and checksum of a description stored without compression',async()=>{
  const raw=description({strands:hairs()}),changed=description({strands:hairs(),change:s=>s.vertex[0][3][0]=1.5})
  assert.equal((await read({raw,data:stored(raw)})).counts.strands,2)
  await assert.rejects(read({raw,data:stored(changed,raw)}),/checksum/)
  await assert.rejects(read({raw,data:stored(changed)}),/payload id/)
  await assert.rejects(read({raw,data:stored(raw.subarray(0,-1),raw)}),/data size/)
  // Without the parameter the checksum is BLAKE3.
  await assert.rejects(readGroom(groom(),decompress),/checksum/)
})

test('keeps the width, group and widest point of interleaved groups',async()=>{
  const strands=[
    {points:[[0,0,0],[0,0,1]],widths:[1,1],group:1},
    {points:[[1,0,0],[1,0,1]],widths:[.5,.5],group:0},
    {points:[[2,0,0],[2,0,1]],widths:[2,1],group:1}
  ]
  const group=(curves,width,density)=>({curves,vertices:3*curves,shadow:{HairShadowDensity:float(density)},
    settings:{...geometry,HairWidth:float(width),HairTipScale:float(1)}})
  const g=await read({strands,groups:[group(1,.01,.25),group(2,.02,.75)]})
  assert.deepEqual([...g.group],[1,0,1])
  const expected=[.00005,.00005,.00005,.00005,.0001,.00005]
  expected.forEach((x,i)=>near(g.radii[i],x,1e-10,'radius '+i))
  assert.equal(g.shadow,.75)
})

test('names the material of each group by its slot',async()=>{
  const strands=[0,1,2].map(group=>({points:[[group,0,0],[group,0,1]],widths:[1,1],group}))
  const groups=slots=>slots.map(slot=>({curves:1,vertices:3,settings:geometry,shadow:{HairShadowDensity:float(.5)},slot}))
  const materials=[['Unused','/Mount/M/Other.Other'],['Brow','/Mount/M/Brow.Brow'],['Hair','/Mount/M/Hair.Hair'],[undefined,'/Mount/M/Nameless.Nameless']]
  const of=async(slots,materials)=>(await read({strands,groups:groups(slots),materials})).materials
  assert.deepEqual(await of(['Hair','Brow','Hair'],materials),['/Mount/M/Hair.Hair','/Mount/M/Brow.Brow','/Mount/M/Hair.Hair'])
  assert.deepEqual(await of(['Brow','Lash',undefined],materials),['/Mount/M/Brow.Brow',null,null])
  assert.deepEqual(await of(['Hair','Brow','Hair']),[null,null,null])
})

// ---- binding

test('reads the groom, the head and the roots of a binding',()=>{
  const head='/Mount/Heads/Head.Head',hair='/Mount/Grooms/Hair.Hair'
  const props={Groom:object(hair),SourceSkeletalMesh:object(head),MatchingSection:int(8),
    GroupInfos:list([struct('Info',{RenRootCount:int(2)}),struct('Info',{RenRootCount:int(3)})])}
  const binding=change=>asset({exports:[{cls:'GroomBindingAsset',name:'Binding',props:change??props}]})
  assert.deepEqual(readBinding(binding()),{groom:hair,head,roots:5,section:8})
  const {SourceSkeletalMesh,...headless}=props
  assert.throws(()=>readBinding(binding(headless)),/SourceSkeletalMesh/)
})

// ---- head

const string=(w,s)=>w.string(s)
function element(w,name,attributeName,type,extent,values,{missing=-1,bits}={}){
  const count=bits??values.length/(type===1?3:extent)
  string(w,name).i32(1).i32(count)
  const words=new Uint8Array(4*Math.ceil(count/32))
  for(let i=0;i<count;i++)if(i!==missing)words[i>>3]|=1<<(i&7)
  w.raw(words).i32(0).i32(count).i32(1)
  string(w,attributeName).i32(type).i32(extent).i32(count).i32(1).i32(extent).i32(sizes[type]).i32(values.length/(type===1?3:1))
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
function meshHead({data,...options}={}){
  const raw=meshData(options),id=rawHash(raw).subarray(0,20)
  return asset({extraPayloads:[{id,data:data??container(raw),size:raw.length}],exports:[{cls:'SkeletalMesh',name:'Head'}]})
}
const head=(options,more)=>readGroomHead(meshHead(options),decompress,{hash,...more})

test('reads the head vertices and triangles of a binding head',async()=>{
  const plain=await head()
  assert.equal(plain.positions.length,3*HEAD)
  assert.equal(plain.triangles,undefined)
  const {positions,triangles}=await head({},{triangles:true})
  near(positions[3*7],.07,1e-8);near(positions[3*7+1],.03,1e-8);near(positions[3*7+2],.02,1e-8)
  assert.deepEqual([...triangles],[2,1,0,2,0,1])
  await assert.rejects(head({nan:true}),/head position/)
  await assert.rejects(head({missing:5}),/removed elements/)
  await assert.rejects(head({corner:9},{triangles:true}),/triangle corner/)
})

test('checks the id and checksum of a mesh stored without compression',async()=>{
  const raw=meshData(),changed=meshData({first:1})
  assert.equal((await head({data:stored(raw)})).positions[0],0)
  await assert.rejects(head({data:stored(changed,raw)}),/checksum/)
  await assert.rejects(head({data:stored(changed)}),/payload id/)
  await assert.rejects(readGroomHead(meshHead(),decompress),/checksum/)
})

// ---- moving

const side=11,centre=5*side+5
// A square of skin in the XZ plane, 1 cm between vertices, facing +Y.
function grid(height=()=>0){
  const rest=new Float32Array(3*side*side),triangles=[]
  for(let i=0;i<side;i++)for(let j=0;j<side;j++){
    rest.set([.01*i,height(i,j),.01*j],3*(i*side+j))
    if(i<side-1&&j<side-1){
      const a=i*side+j,b=a+side
      triangles.push(a,a+1,b,b,a+1,b+1)
    }
  }
  return {rest,triangles:Uint32Array.from(triangles)}
}
// Strands of three points which stand above the given places.
function strandsAt(places){
  const positions=[],offsets=[0]
  for(const [x,z,y=0] of places){
    positions.push(x,y,z, x+.001,y+.01,z, x+.001,y+.02,z+.004)
    offsets.push(positions.length/3)
  }
  return {offsets:Uint32Array.from(offsets),positions:Float32Array.from(positions)}
}
const places=[[.05,.05],[.023,.071],[.0999,.0001],[.031,.031,.002],[-.004,.05]]
const bumps=(i,j)=>.002*Math.sin(i)*Math.cos(j)
const lengths=({offsets},p)=>[...offsets.slice(0,-1)].flatMap((from,s)=>Array.from({length:offsets[s+1]-from-1},
  (_,k)=>Math.hypot(...[0,1,2].map(d=>p[3*(from+k+1)+d]-p[3*(from+k)+d]))))

test('follows a turn and a shift of the whole head exactly',()=>{
  const {rest,triangles}=grid(bumps),g=strandsAt(places)
  const [a,b,c]=[.7,-1.1,2.3]
  const turn=(p,k)=>{
    let [x,y,z]=[p[k],p[k+1],p[k+2]]
    ;[y,z]=[y*Math.cos(a)-z*Math.sin(a),y*Math.sin(a)+z*Math.cos(a)]
    ;[x,z]=[x*Math.cos(b)+z*Math.sin(b),z*Math.cos(b)-x*Math.sin(b)]
    ;[x,y]=[x*Math.cos(c)-y*Math.sin(c),x*Math.sin(c)+y*Math.cos(c)]
    return [x+.3,y-.2,z+.1]
  }
  const target=new Float32Array(rest.length)
  for(let k=0;k<rest.length;k+=3)target.set(turn(rest,k),k)
  for(const rings of [3,9]){
    const out=moveStrands({groom:g,rest,triangles,target,rings})
    for(let k=0;k<out.length;k+=3)turn(g.positions,k).forEach((x,d)=>near(out[k+d],x,2e-7,'point '+k/3))
  }
})

test('keeps the lengths of strands on a deformed head',()=>{
  const {rest,triangles}=grid(bumps),g=strandsAt(places)
  const target=Float32Array.from(rest,(x,i)=>x*[1.1,1,.93][i%3]+.003*Math.sin(17*i))
  const out=moveStrands({groom:g,rest,triangles,target,rings:3})
  const before=lengths(g,g.positions),after=lengths(g,out)
  before.forEach((x,i)=>near(after[i],x,3e-8,'segment '+i))
})

test('never mirrors the strands of a nearly flat patch',()=>{
  const bump=(i,j)=>(i+j)%2?.0003:-.0003
  const {rest,triangles}=grid(bump),target=grid((i,j)=>-bump(i,j)).rest
  const g=strandsAt([[.05,.05,.0003],[.041,.059,.0003]])
  const out=moveStrands({groom:g,rest,triangles,target,rings:3})
  for(let s=0;s<2;s++)assert.ok(out[9*s+7]-out[9*s+1]>.019,'the strand still stands up')
  const R=nearestRotation([1,0,0,0,1,0,0,0,-.001],new Float64Array(9))
  near(R[0],1,1e-12);near(R[4],1,1e-12);near(R[8],1,1e-12)
})

test('turns a corner with the patch of the asked rings',()=>{
  const {rest,triangles}=grid(),target=grid(i=>i===8?.01:0).rest
  const g=strandsAt([[.05,.05]])
  assert.equal(centre,60)
  const two=moveStrands({groom:g,rest,triangles,target,rings:2})
  const three=moveStrands({groom:g,rest,triangles,target,rings:3})
  near(two[6],g.positions[6],1e-8)
  assert.ok(g.positions[6]-three[6]>.001,'the third ring tilts the strand')
})

test('measures how far the roots are from a head',()=>{
  const {rest,triangles}=grid()
  const gap=rootGap({groom:strandsAt([[.02,.02,.001],[.05,.05,.002],[.07,.01,.02]]),rest,triangles})
  near(gap.median,.002,1e-8);near(gap.max,.02,1e-8)
  assert.ok(gap.median<maxRootGap&&gap.max>maxRootGap)
})

test('refuses heads and grooms which do not fit together',()=>{
  const {rest,triangles}=grid(),g=strandsAt([[.02,.02]]),call=change=>()=>moveStrands({groom:g,rest,triangles,target:rest,rings:3,...change})
  assert.throws(call({target:rest.slice(3)}),/target/)
  assert.throws(call({target:rest.map((x,i)=>i?x:NaN)}),/target/)
  assert.throws(call({triangles:Uint32Array.of(0,1,side*side)}),/triangles/)
  assert.throws(call({triangles:Uint32Array.of(0,0,0)}),/no surface/)
  assert.throws(call({rings:0}),/rings/)
  // So far that every squared distance overflows.
  assert.throws(call({groom:{offsets:Uint32Array.of(0,2),positions:Float64Array.of(1e200,0,0,0,0,0)}}),/no closest skin/)
  assert.throws(call({groom:{...g,offsets:Uint32Array.of(0,4)}}),/offsets/)
})
