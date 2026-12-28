// Synthetic clothing packages. Nothing here comes from a real garment.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readClothing,readCharacterClothing,bodyVertexCount,clothingLimits} from '../../src/metahuman/clothing-source.js'
import {bakeLimits} from '../../src/metahuman/material-bake.js'
import {readPackage} from '../../src/metahuman/uasset.js'
import {asset,textureAsset,container,Out,int,bool,float,struct,list,object,soft,wire,enumValue,nameValue,color,rawHash,
  decompress} from './fixture.mjs'

const folder='/Game/Outfits/Shirt/'
const at=(name,sub='')=>folder+sub+name+'.'+name

// A FMeshDescription. elements: [name, number, [[attribute, type, extent, values]]].
const sizes=[16,12,8,4,4,1,0,80]
const write=[,(w,x)=>w.f32(x),(w,x)=>w.f32(x),,(w,x)=>w.i32(x),(w,x)=>w.u8(x)]
// counted: names as newer engines store them, with a second count; written and
// stored override the two counts.
function attribute(w,number,[name,type,extent,values,channels=1],{chunkCount,counted,written,stored}={}){
  w.string(name).u32(type).u32(extent).i32(number).i32(channels)
  for(let channel=0;channel<channels;channel++){
    if(type===6){
      w.i32(extent).i32(written??values.length)
      if(counted)w.i32(stored??values.length)
      for(const value of values)w.string(value)
    }else if(extent){
      // Vectors are given as flat floats.
      w.i32(extent).i32(sizes[type]).i32(values.length/(type<3?sizes[type]/4:1))
      for(const value of values)write[type](w,value)
    }else{
      const chunks=Math.ceil(values.length/256)
      w.i32(chunkCount??chunks)
      for(let c=0;c<chunks;c++){
        const part=values.slice(256*c,256*c+256),flat=part.flat()
        w.i32(flat.length)
        for(const x of flat)w.u32(x)
        w.i32(part.length)
        let start=0
        for(const list of part){w.i32(start);start+=list.length}
        for(const list of part)w.i32(list.length)
        for(const list of part)w.i32(list.length)
      }
      w.i32(values.length).i32(0)
    }
  }
  // The default value and the flags, once per attribute.
  if(type===6)w.string('None')
  else w.raw(new Uint8Array(type===5?4:sizes[type]))
  w.u32(32)
}
function description(elements,{bitCount,hole,...options}={}){
  const w=new Out().i32(elements.length)
  for(const [name,number,attributes] of elements){
    w.string(name).i32(1).i32(bitCount?.[name]??number)
    for(let i=0;i<number;i+=32){
      let mask=number-i<32?2**(number-i)-1:0xffffffff
      if(hole===name&&!i)mask-=1
      w.u32(mask)
    }
    w.i32(0).i32(number).i32(attributes.length)
    for(const a of attributes)attribute(w,number,a,options)
  }
  return w.done()
}

const weight=(joint,value)=>(joint<<16|value)>>>0
// Two triangles of a square. The second one gives vertex 0 another UV.
const garmentMesh=()=>({
  positions:[0,0,100, 10,0,100, 10,0,110, 0,0,110],
  vertexIndex:[0,1,2,0,2,3],
  uv:[0,0, 1,0, 1,1, .5,0, 1,1, 0,1],
  corners:[0,1,2,3,4,5],
  weights:[[weight(0,65535)],[weight(0,100),weight(1,100)],[weight(1,7)],[weight(2,65535)]],
  groups:['Slot']
})
const garmentDescription=(m,options)=>description([
  ['Vertices',m.positions.length/3,[['Position ',1,1,m.positions],['SkinWeights',4,0,m.weights]]],
  ['VertexInstances',m.vertexIndex.length,[['VertexIndex',4,1,m.vertexIndex],['TextureCoordinate',2,1,m.uv,m.uvChannels],
    ...m.normals?[['Normal ',1,1,m.normals]]:[]]],
  ['Edges',1,[['IsHard',5,1,[0]]]],
  ['Triangles',m.corners.length/3,[['VertexInstanceIndex',4,3,m.corners]]],
  ['PolygonGroups',m.groups.length,[['ImportedMaterialSlotName',6,1,m.groups]]]
],options)

// The z of a body vertex is its number. weights: {vertex: its list}.
const bodyDescription=(triangles,number=30458,weights={})=>description([
  ['Vertices',number,[['Position ',1,1,Array.from({length:3*number},(_,i)=>i%3===2?i/3|0:0)],
    ['SkinWeights',4,0,Array.from({length:number},(_,i)=>weights[i]??[weight(0,65535)])]]],
  ['VertexInstances',triangles.length,[['VertexIndex',4,1,triangles]]],
  ['Triangles',triangles.length/3,[['VertexInstanceIndex',4,3,triangles.map((_,i)=>i)]]]
])
const body=bodyDescription([0,1,2,30455,30456,30457])

const joints=()=>[['root',-1],['spine',0],['neck',1]]
const skeletalMesh=({mesh,counts,skeleton=joints(),pose=[0,0,0,1,0,0,5,1,1,1],slots=1,jointCount,cut,method=3,record,userData})=>{
  let names
  const keep=[['IntProperty'],0,(w,p)=>{names=p;w.i32(0)}]
  return asset({exports:[
    {cls:'SkeletalMesh',name:'Mesh',props:{Kept:keep,SourceModels:list([struct('SkeletalMeshSourceModel',{
      VertexCount:int(counts[0]),TriangleCount:int(counts[1]),
      MeshDescriptionBulkData:[['ObjectProperty'],0,w=>w.i32(2)]})])},get tail(){
      const w=new Out().raw(new Uint8Array(58)).i32(slots)
      for(let i=0;i<Math.min(slots,3);i++){
        w.i32(0);names.name(w,'Slot');w.i32(1);names.name(w,'Slot')
        w.raw(new Uint8Array(28))
      }
      w.i32(jointCount??skeleton.length)
      for(const [name,parent] of skeleton){names.name(w,name);w.i32(parent).string(name)}
      w.i32(skeleton.length)
      for(let i=0;i<skeleton.length;i++)for(const x of pose)w.num('setFloat64',8,x)
      return w.done().subarray(0,cut)
    }},
    {cls:'SkeletalMeshDescriptionBulkData',name:'SkeletalMeshDescriptionBulkData_0',
      records:[{raw:mesh,method,...record}],tail:new Uint8Array(20)},
    ...userData?[{cls:'ChaosOutfitAssetBodyUserData',name:'UserData'}]:[]
  ]})
}

const one=(cls,name,props)=>asset({exports:[{cls,name,props}]})
const uses=paths=>list(paths.map(object))
const parameter=(name,more)=>({ParameterInfo:struct('MaterialParameterInfo',{Name:nameValue(name)}),...more})
const sample=(name,key,texture)=>({cls:'MaterialExpressionTextureSampleParameter2D',name,
  props:{ParameterName:nameValue(key),Texture:object(texture)}})

function parts({mesh=garmentMesh(),meshBytes,garment={},bodyBytes=body,bodyCounts=[30458,2],bodies,materials,chain,master,samples,instance={},textures={},files={}}={}){
  const description=meshBytes??garmentDescription(mesh)
  const all={
    'Shirt.uasset':one('ChaosOutfitAsset','Shirt',{
      Bodies:uses(bodies??[at('Body','Meshes/')]),
      Materials:list((materials??[at('MI')]).map(path=>struct('SkeletalMaterial',{MaterialInterface:object(path)}))),
      Cloth:uses(chain??[at('Cloth')])}),
    'Cloth.uasset':one('ChaosClothAsset','Cloth',{Source:object(at('Garment','Meshes/'))}),
    'Meshes/Garment.uasset':skeletalMesh({mesh:description,counts:[4,2],...garment}),
    'Meshes/Body.uasset':skeletalMesh({mesh:bodyBytes,counts:bodyCounts}),
    'MI.uasset':one('MaterialInstanceConstant','MI',{Parent:object(at('M')),...instance}),
    'M.uasset':asset({exports:[
      {cls:'Material',name:'M',props:{TwoSided:bool(true),...master}},
      ...samples??[sample('S0','Basecolor',at('D')),sample('S1','Normal',at('N')),sample('S2','ORM',at('ORM'))],
      {cls:'MaterialExpressionScalarParameter',name:'P',props:{ParameterName:nameValue('Contrast'),DefaultValue:float(2)}},
      {cls:'MaterialExpressionVectorParameter',name:'V',props:{ParameterName:nameValue('Tint'),DefaultValue:color(1,.5,.25)}},
      {cls:'MaterialExpressionPower',name:'Power_0'}
    ]}),
    'D.uasset':textureAsset({width:4,height:4}),
    'N.uasset':textureAsset({width:2,height:2,settings:'TC_Normalmap',props:{SRGB:bool(false)}}),
    'ORM.uasset':textureAsset({width:4,height:4}),
    ...textures,...files
  }
  for(const [name,bytes] of Object.entries(all))if(!bytes)delete all[name]
  return all
}
const pack=(all,changes={})=>({
  files:new Map(Object.entries(all).map(([name,bytes])=>[name,bytes.length])),
  read:name=>{if(!all[name])throw Error('missing entry');return all[name]},
  folder:folder.toLowerCase(),kind:'OutfitClothing',root:'Shirt.uasset',name:'Shirt',engineVersion:'5.6',...changes
})
const encode=({name,width,height,data})=>({name,width,height,bytes:data.length})
const read=(pkg,options)=>readClothing(pkg,{decompress,hash:rawHash,encode,...options})
const open=(options,changes)=>read(pack(parts(options),changes))
const refused=(options,pattern)=>assert.rejects(open(options),pattern)
const edited=change=>{const mesh=garmentMesh();change(mesh);return {mesh}}

test('a garment, its skeleton, the body, the maps and the origin are read',async()=>{
  const out=await open()
  assert.equal(out.units,'cm')
  assert.equal(out.uvOrigin,'top-left')
  const g=out.garment
  assert.deepEqual([g.vertexCount,g.meshVertex.length,g.triangles.length],[4,5,6])
  assert.deepEqual([...g.meshVertex],[0,1,2,0,3])
  assert.deepEqual([...g.triangles],[0,1,2,3,2,4])
  assert.deepEqual([...g.positions.subarray(9,12)],[0,0,100])
  assert.deepEqual([...g.uv.subarray(6,8)],[.5,0])
  assert.equal(g.skin.influences,2)
  assert.deepEqual([...g.skin.indices],[0,0,0,1,1,0,2,0])
  assert.deepEqual([...g.skin.weights],[1,0,.5,.5,1,0,1,0])
  assert.deepEqual(out.skeleton[2],{name:'neck',parent:1,rotation:[0,0,0,1],translation:[0,0,5],scale:[1,1,1]})
  assert.equal(out.body.positions.length,3*bodyVertexCount)
  assert.deepEqual([...out.body.triangles],[0,1,2])
  assert.deepEqual(out.material,{twoSided:true,scalars:{Contrast:2},vectors:{Tint:[1,.5,.25,1]}})
  assert.deepEqual(out.report.map(r=>[r.part,r.use]),[['baseColor','applied'],['normal','applied'],['orm','applied'],
    ['Power_0','not-applied']])
  const {packageHash,...origin}=out.origin
  assert.deepEqual(origin,{format:'mhpkg',name:'Shirt',engineVersion:'5.6'})
  assert.match(packageHash,/^[0-9a-f]{64}$/)
})

test('colour space is told with where it came from, and the normal with its green direction',async()=>{
  const {maps}=await open()
  assert.deepEqual([maps.baseColor.colorSpace,maps.baseColor.colorSpaceFrom],['srgb','inferred'])
  assert.deepEqual([maps.normal.colorSpace,maps.normal.colorSpaceFrom,maps.normal.green],['linear','read','up'])
  assert.deepEqual(maps.normal.image,{name:'N',width:2,height:2,bytes:16})
  const flipped=await open({textures:{'N.uasset':textureAsset({props:{SRGB:bool(true),bFlipGreenChannel:bool(true)}})}})
  assert.deepEqual([flipped.maps.normal.colorSpace,flipped.maps.normal.colorSpaceFrom,flipped.maps.normal.green],['srgb','read','up'])
})

test('green of the normal map is turned up once, and no other pixel',async()=>{
  const stored=()=>Uint8Array.from({length:16},(_,i)=>[10,40,70,255][i%4])
  const pixels=async props=>{
    const seen={}
    await read(pack(parts({textures:{'D.uasset':textureAsset({width:2,height:2,stored:stored()}),
      'N.uasset':textureAsset({width:2,height:2,stored:stored(),props})}})),
      {encode:({name,data})=>{if(name!=='ORM')seen[name]=Array.from(data.subarray(0,4))}})
    return seen
  }
  // Stored as BGRA, given as RGBA.
  assert.deepEqual(await pixels({}),{D:[70,40,10,255],N:[70,215,10,255]})
  assert.deepEqual(await pixels({bFlipGreenChannel:bool(true)}),{D:[70,40,10,255],N:[70,40,10,255]})
})

test('what an instance sets wins over the material',async()=>{
  const out=await open({instance:{
    ScalarParameterValues:list([struct('ScalarParameterValue',parameter('Contrast',{ParameterValue:float(3)}))]),
    TextureParameterValues:list([struct('TextureParameterValue',parameter('Basecolor',{ParameterValue:object(at('Other'))}))]),
    BasePropertyOverrides:struct('MaterialInstanceBasePropertyOverrides',{bOverride_TwoSided:bool(true),TwoSided:bool(false)})},
    textures:{'Other.uasset':textureAsset({width:2,height:2})}})
  assert.equal(out.material.scalars.Contrast,3)
  assert.equal(out.material.twoSided,false)
  assert.equal(out.maps.baseColor.name,'Other')
})

test('a map which is missing or cannot be read is null and has a row',async()=>{
  for(const [options,pattern] of [
    [{textures:{'ORM.uasset':null}},/not in the package/],
    [{files:{...damagedMap()}},/not an asset package/],
    [{textures:{'ORM.uasset':textureAsset({format:'TSF_G8'})}},/source format/],
    [{samples:[sample('S0','Basecolor',at('D'))]},/no such map/],
    [{samples:[sample('S0','ORM',at('D'))],instance:{TextureParameterValues:list([
      struct('TextureParameterValue',parameter('orm',{ParameterValue:object('/Game/Elsewhere/M.M')}))])}},/not in the package/]
  ]){
    const out=await open(options)
    assert.equal(out.maps.orm,null)
    assert.match(out.report.find(r=>r.part==='orm').reason,pattern)
  }
  const claimed=await open({samples:[sample('S0','Basecolor',at('D')),sample('S1','Albedo',at('N'))]})
  assert.equal(claimed.maps.baseColor,null)
  assert.match(rows(claimed,'baseColor')[0].reason,/Several textures/)
  const out=await open({materials:['/Game/Elsewhere/M.M']})
  assert.deepEqual(out.maps,{baseColor:null,normal:null,orm:null})
  assert.ok(out.report.every(r=>(r.reason??'').length<=200&&(r.source??'').length<=200))
})

test('other kinds and unclear packages are refused',async()=>{
  await assert.rejects(read(pack(parts(),{kind:'SkeletalClothing'})),/not an outfit clothing package/)
  await assert.rejects(read(pack(parts(),{folder:null})),/location/)
  await refused({bodies:[at('Body','Meshes/'),at('Garment','Meshes/')]},/expected one body mesh/)
  await refused({bodies:[at('Gone','Meshes/')]},/body mesh is not in the package/)
  await refused({materials:[at('MI'),at('M')]},/expected one material/)
  await refused({chain:[]},/expected one garment mesh, found 0/)
  await refused({chain:[at('Cloth'),at('Second','Meshes/')],
    files:{'Meshes/Second.uasset':skeletalMesh({mesh:body,counts:[1,1]})}},/found 2/)
  await refused({files:{'Meshes/Garment.uasset':new Uint8Array(40)}},/expected one garment mesh/)
  await refused(edited(m=>m.groups.push('Two')),/only one material/)
})

test('a mesh cut at any place is refused',async()=>{
  const whole=garmentDescription(garmentMesh())
  for(let size=1;size<whole.length;size+=3)
    await assert.rejects(open({meshBytes:whole.subarray(0,size)}),/truncated|count|left|string|attribute|influence|element|mesh/,'at '+size)
  await refused({meshBytes:new Uint8Array([...whole,0])},/bytes are left/)
})

test('a skeleton cut at any place is refused',async()=>{
  for(let cut=0;cut<500;cut+=7){
    const all=parts({garment:{cut}})
    const full=parts()['Meshes/Garment.uasset'].length
    if(all['Meshes/Garment.uasset'].length>=full)break
    await assert.rejects(read(pack(all)),/truncated|count|name index|layout|pose|parent/,'at '+cut)
  }
})

test('the file of a mesh may not be cut and its payload has to match',async()=>{
  const all=parts()
  for(const name of ['Shirt.uasset','Meshes/Garment.uasset','Meshes/Body.uasset'])
    await assert.rejects(read(pack({...all,[name]:all[name].subarray(0,all[name].length-9)})),Error,name)
  await refused({garment:{record:{missing:true}}},/payload is not stored/)
  await refused({garment:{record:{id:new Uint8Array(20)}}},/payload id/)
  await refused({garment:{record:{size:clothingLimits.mesh+1}}},/mesh data size/)
})

test('counts are checked before anything is made for them',async()=>{
  const counted=(name,n)=>({meshBytes:garmentDescription(garmentMesh(),{bitCount:{[name]:n}})})
  await refused(counted('Vertices',2**31-1),/Vertices count/)
  await refused(counted('Vertices',clothingLimits.vertices*9),/Vertices count/)
  await refused(counted('Triangles',200000),/truncated|Triangles/)
  await refused({meshBytes:garmentDescription(garmentMesh(),{chunkCount:2**30})},/attribute chunks/)
  await refused({garment:{jointCount:clothingLimits.joints+1}},/joint count/)
  await refused({garment:{jointCount:1000}},/joint count/)
  await refused({garment:{slots:2**30}},/material slots/)
  await refused({garment:{counts:[5,2]}},/not the one described/)
  await refused({meshBytes:new Out().i32(2**30).done()},/element types/)
})

test('bad indices, weights and numbers are refused',async()=>{
  await refused(edited(m=>{m.corners[0]=6}),/vertex instance index/)
  await refused(edited(m=>{m.corners[0]=-1}),/vertex instance index/)
  await refused(edited(m=>{m.vertexIndex[1]=4}),/vertex index/)
  await refused(edited(m=>{m.weights[0]=[weight(3,1)]}),/joint index/)
  await refused(edited(m=>{m.weights[0]=[weight(0,0),weight(1,0)]}),/without weight/)
  await refused(edited(m=>{m.weights[0]=[]}),/influence count/)
  await refused(edited(m=>{m.weights[0]=Array(13).fill(weight(0,1))}),/influence count/)
  await refused(edited(m=>{m.positions[0]=NaN}),/finite/)
  await refused(edited(m=>{m.uv[3]=Infinity}),/finite/)
  await refused({meshBytes:garmentDescription(garmentMesh(),{hole:'Vertices'})},/holes/)
})

test('a damaged skeleton is refused',async()=>{
  const skeleton=change=>{const list=joints();change(list);return {garment:{skeleton:list}}}
  await refused(skeleton(s=>{s[2][1]=2}),/joint parent/)
  await refused(skeleton(s=>{s[1][1]=-1}),/joint parent/)
  await refused(skeleton(s=>{s[0][1]=0}),/joint parent/)
  await refused(skeleton(s=>{s[2][0]='Spine'}),/duplicate joint name/)
  await refused({garment:{pose:[0,0,0,2,0,0,0,1,1,1]}},/joint pose/)
  await refused({garment:{pose:[0,0,0,1,NaN,0,0,1,1,1]}},/joint pose/)
})

test('a body which is joined to the head parts, or too small, is refused',async()=>{
  await refused({bodyBytes:bodyDescription([0,1,2,0,1,bodyVertexCount])},/joins the body/)
  const all=parts()
  all['Meshes/Body.uasset']=skeletalMesh({mesh:bodyDescription([0,1,2],3),counts:[3,1]})
  await assert.rejects(read(pack(all)),/fewer than/)
})

// Gives an imported object another class, in the bytes of the import table. The
// file has to have the class among its names.
function retype(bytes,name,cls){
  const {names,importTable}=readPackage(bytes),out=bytes.slice(),v=new DataView(out.buffer)
  const item=importTable.find(x=>x.name===name&&x.className==='Object')
  const wanted=[names.indexOf('Object'),0,item.outer,names.indexOf(name),0]
  const found=[]
  for(let at=0;at+20<=out.length;at++)if(wanted.every((x,i)=>v.getInt32(at+4*i,true)===x))found.push(at)
  assert.equal(found.length,1)
  assert.ok(names.includes(cls))
  v.setInt32(found[0],names.indexOf(cls),true)
  return out
}
// A damaged ORM map which the material imports as a texture.
function damagedMap(options={},cls='Texture2D'){
  const material=parts({...options,master:{Texture2D:bool(false),...options.master}})['M.uasset']
  return {'ORM.uasset':new Uint8Array(40),'M.uasset':retype(material,'ORM',cls)}
}
const scalar=(name,value)=>struct('ScalarParameterValue',parameter(name,value===undefined?{}:{ParameterValue:float(value)}))
const vector=(name,value)=>struct('VectorParameterValue',parameter(name,value?{ParameterValue:value}:{}))
const override=props=>({BasePropertyOverrides:struct('MaterialInstanceBasePropertyOverrides',props)})
const unreadable=[['TextProperty'],0,w=>w.i32(0)]
const rows=(out,part)=>out.report.filter(r=>r.part===part)

test('a damaged file costs a row only when it is imported as a texture or material',async()=>{
  for(const cls of ['Texture2D','Material','MaterialInstanceConstant']){
    const out=await open({files:damagedMap({master:{[cls]:bool(false)}},cls)})
    assert.equal(out.maps.orm,null)
    assert.ok(out.report.some(r=>r.source==='ORM.uasset'&&r.part==='ORM'&&/not an asset package/.test(r.reason)),cls)
  }
  await refused({textures:{'ORM.uasset':new Uint8Array(40)}},/referenced file is damaged: ORM/)
  await refused({files:damagedMap({master:{StaticMesh:bool(false)}},'StaticMesh')},/damaged: ORM/)
  // Every importer counts.
  await refused({files:damagedMap(),instance:{Extra:object(at('ORM'))}},/damaged: ORM/)
  // A second garment mesh may hide in it.
  await refused({chain:[at('Cloth'),at('Second','Meshes/')],files:{'Meshes/Second.uasset':new Uint8Array(40)}},/damaged: Second/)
  // The package fails to give the entry.
  const failing=(options,name)=>{
    const all=parts(options),pkg=pack(all)
    return read({...pkg,read:entry=>{if(entry===name)throw Error('truncated entry');return pkg.read(entry)}})
  }
  await assert.rejects(failing({},'ORM.uasset'),/damaged: ORM/)
  const out=await failing({files:{'M.uasset':damagedMap()['M.uasset']}},'ORM.uasset')
  assert.ok(out.report.some(r=>r.part==='ORM'&&r.reason==='truncated entry'))
  assert.ok(out.report.some(r=>r.part==='ORM'&&/no hash/.test(r.reason)))
  assert.equal(out.origin.packageHash,null)
})

test('two sided is the nearest override, the base material, or unknown',async()=>{
  const sided=async options=>(await open(options)).material.twoSided
  const off=override({bOverride_TwoSided:bool(true),TwoSided:bool(false)})
  assert.equal(await sided(),true)
  assert.equal(await sided({master:{TwoSided:bool(false)}}),false)
  assert.equal(await sided({instance:off}),false)
  assert.equal(await sided({instance:override({bOverride_TwoSided:bool(true),TwoSided:bool(true)}),master:{TwoSided:bool(false)}}),true)
  // Read before the chain broke.
  assert.equal(await sided({instance:{...off,Parent:object(at('Gone'))}}),false)
  assert.equal(await sided({instance:{Parent:object(at('Gone'))}}),null)
  assert.equal(await sided({instance:override({bOverride_TwoSided:unreadable})}),null)
  assert.equal(await sided({instance:{BasePropertyOverrides:unreadable}}),null)
  assert.equal(await sided({master:{TwoSided:unreadable}}),null)
  // An absent property of the base is false.
  const all=parts()
  all['M.uasset']=asset({exports:[{cls:'Material',name:'M',props:{}}]})
  assert.equal((await read(pack(all))).material.twoSided,false)
})

test('parameters: the nearest wins, names ignore case and bad values are reported',async()=>{
  const out=await open({instance:{
    ScalarParameterValues:list([scalar('CONTRAST',5),scalar('Bad',NaN),scalar('Empty')]),
    VectorParameterValues:list([vector('tint',color(0,1,0)),vector('NoValue')])},
    samples:[{cls:'MaterialExpressionScalarParameter',name:'B',props:{ParameterName:nameValue('bad'),DefaultValue:float(1)}},
      {cls:'MaterialExpressionScalarParameter',name:'U',props:{ParameterName:nameValue('Unread'),DefaultValue:unreadable}},
      {cls:'MaterialExpressionScalarParameter',name:'Z',props:{ParameterName:nameValue('Zero')}},
      {cls:'MaterialExpressionVectorParameter',name:'W',props:{ParameterName:nameValue('Blank')}}]})
  assert.deepEqual(out.material.scalars,{CONTRAST:5,Zero:0})
  assert.deepEqual(out.material.vectors,{tint:[0,1,0,1]})
  for(const name of ['Bad','Empty','NoValue','Unread','Blank'])
    assert.match(rows(out,name)[0]?.reason??'',/No finite value/,name)
  assert.equal(rows(out,'bad').length,0)
})

test('parameters beyond the limit and rows beyond the report are counted',async()=>{
  const nodes=(cls,n,props)=>Array.from({length:n},(_,i)=>({cls,name:'N'+i,props:props?.(i)}))
  const numbers=await open({samples:nodes('MaterialExpressionScalarParameter',70,i=>({ParameterName:nameValue('s'+i)}))})
  // 70 and the two of parts().
  assert.equal(Object.keys(numbers.material.scalars).length,64)
  assert.equal(rows(numbers,'scalars')[0].reason,'7 more values are left out.')
  const colours=await open({samples:nodes('MaterialExpressionVectorParameter',66,
    i=>({ParameterName:nameValue('v'+i),DefaultValue:color(1,1,1)}))})
  assert.equal(rows(colours,'vectors')[0].reason,'3 more values are left out.')
  const many=await open({samples:[sample('S0','Basecolor',at('D')),...nodes('MaterialExpressionPower',150)]})
  assert.equal(many.report.length,97)
  assert.equal(many.maps.baseColor.name,'D')
  assert.deepEqual(many.report.slice(0,3).map(r=>r.part),['baseColor','normal','orm'])
  // 150 and the Power_0 of parts(), 93 of them have a row.
  assert.equal(rows(many,'material nodes')[0].reason,'58 more material nodes are not applied.')
  const lost=await open({instance:{ScalarParameterValues:list(Array.from({length:120},(_,i)=>scalar('n'+i,NaN)))}})
  assert.ok(lost.report.length<=100)
  assert.match(rows(lost,'report')[0].reason,/more rows are left out/)
  assert.match(rows(lost,'material nodes')[0].reason,/^1 more/)
})

test('a loop of parents and too deep a chain are reported',async()=>{
  const parent=name=>one('MaterialInstanceConstant','X',{Parent:object(at(name))})
  const loop=await open({files:{'M.uasset':parent('MI')}})
  assert.match(rows(loop,'material')[0].reason,/loop/)
  assert.equal(loop.material.twoSided,null)
  const chain=Object.fromEntries(Array.from({length:8},(_,i)=>['P'+i+'.uasset',parent('P'+(i+1))]))
  const deep=await open({instance:{Parent:object(at('P0'))},files:{...chain,'P8.uasset':parent('M')}})
  assert.match(rows(deep,'material')[0].reason,/more than 8 levels/)
})

test('texture settings which are not applied and what the encoder says are in the row',async()=>{
  const out=await open({textures:{'D.uasset':textureAsset({props:{AdjustBrightness:float(2),bFlipGreenChannel:bool(true)}})}})
  assert.equal(rows(out,'baseColor')[0].reason,'Texture settings not applied: bFlipGreenChannel, AdjustBrightness')
  assert.equal(rows(out,'normal')[0].reason,undefined)
  const small=await read(pack(parts()),{encode:()=>({width:1,height:1,alpha:true,deviation:'reduced'})})
  assert.equal(rows(small,'baseColor')[0].deviation,'alpha is not kept; reduced')
  const {width,height,sourceWidth,sourceHeight}=small.maps.baseColor
  assert.deepEqual([width,height,sourceWidth,sourceHeight],[1,1,4,4])
})

test('further UV channels and stored normals are reported as not used',async()=>{
  const out=await open(edited(m=>{m.uvChannels=3;m.normals=Array(18).fill(0)}))
  assert.equal(rows(out,'uv channels')[0].reason,'2 further UV channels are not used.')
  assert.equal(rows(out,'normals')[0].use,'not-applied')
})

test('text from the file is cut at 200 characters',async()=>{
  const long='x'.repeat(200)
  const out=await read(pack(parts({instance:{ScalarParameterValues:list([scalar(long+'a',1),scalar(long+'b',2)])}}),
    {name:'n'.repeat(300),engineVersion:'e'.repeat(300)}))
  assert.deepEqual([out.name.length,out.origin.name.length,out.origin.engineVersion.length],[200,200,200])
  // Two names which are one when cut are one parameter.
  assert.equal(out.material.scalars[long],1)
})

test('the body has its skin and joints, the head is numbered from zero',async()=>{
  const out=await open({bodyBytes:bodyDescription([0,1,2,30457,30456,30455],30458,{300:[weight(2,65535)]})})
  assert.equal(bodyVertexCount,30455)
  assert.deepEqual(out.body.joints,['root','spine','neck'])
  const {influences,indices,weights}=out.body.skin
  assert.deepEqual([influences,indices.length,weights.length],[1,30455,30455])
  assert.equal(indices[300],2)
  assert.deepEqual([...out.head.triangles],[2,1,0])
  assert.deepEqual([...out.head.positions],[0,0,30455,0,0,30456,0,0,30457])
  const alone=await open({bodyBytes:bodyDescription([0,1,2],30455),bodyCounts:[30455,1]})
  assert.equal(alone.head,null)
  await refused({bodyBytes:bodyDescription([0,1,2],30454),bodyCounts:[30454,1]},/fewer than 30455/)
  await refused({bodyBytes:bodyDescription([30455,30456,30457]),bodyCounts:[30458,1]},/no triangles/)
  // Also the weights which are not returned have to be sound.
  await refused({bodyBytes:bodyDescription([0,1,2,30455,30456,30457],30458,{30457:[weight(3,1)]})},/joint index/)
})

test('twelve influences are read, thirteen are not',async()=>{
  const out=await open(edited(m=>{m.weights[0]=Array(12).fill(weight(0,1))}))
  assert.equal(out.garment.skin.influences,12)
  await refused(edited(m=>{m.weights[0]=Array(13).fill(weight(0,1))}),/influence count/)
  await refused({bodyBytes:bodyDescription([0,1,2,30455,30456,30457],30458,{9:Array(13).fill(weight(0,1))})},/influence count/)
})

test('skin weights beyond the first chunk are read',async()=>{
  const out=await open({...edited(m=>{
    while(m.weights.length<301){m.positions.push(0,0,0);m.weights.push([weight(0,1)])}
    m.weights[300]=[weight(2,1)]
  }),garment:{counts:[301,2]}})
  assert.equal(out.garment.skin.indices[300*out.garment.skin.influences],2)
})

test('the garment is limited to 40000 vertices and 80000 triangles',async()=>{
  const vertices=n=>({...edited(m=>{
    while(m.weights.length<n){m.positions.push(0,0,0);m.weights.push([weight(0,1)])}
  }),garment:{counts:[n,2]}})
  assert.equal((await open(vertices(40000))).garment.vertexCount,40000)
  await refused(vertices(40001),/vertex count/)
  const triangles=n=>({...edited(m=>{m.corners=Array(3*n).fill(0).map((_,i)=>i%3)}),garment:{counts:[4,n]}})
  assert.equal((await open(triangles(80000))).garment.triangles.length,240000)
  await refused(triangles(80001),/triangle count/)
})

test('a mesh has to match its BLAKE3 checksum',async()=>{
  const mesh=garmentDescription(garmentMesh())
  const data=container(mesh)
  data[63]^=1
  await refused({garment:{record:{data}}},/does not match its checksum/)
})

test('a material reference which is missing has a row',async()=>{
  const none=await open({instance:{Parent:object(null)}})
  assert.match(rows(none,'material')[0].reason,/no parent/)
  assert.equal(none.material.twoSided,null)
  const all=parts()
  all['Shirt.uasset']=one('ChaosOutfitAsset','Shirt',{Bodies:uses([at('Body','Meshes/')]),
    Materials:list([struct('SkeletalMaterial',{MaterialInterface:object(null)})]),Cloth:uses([at('Cloth')])})
  const out=await read(pack(all))
  assert.match(rows(out,'material')[0].reason,/no material/)
  assert.equal(rows(out,'material')[0].use,'not-applied')
})

test('a two sided value without its override does not count',async()=>{
  assert.equal((await open({instance:override({TwoSided:bool(false)})})).material.twoSided,true)
  assert.equal((await open({instance:override({bOverride_TwoSided:bool(false),TwoSided:bool(false)})})).material.twoSided,true)
})

test('a damaged file which only a package import names is refused',async()=>{
  const files=damagedMap(),{names,importTable}=readPackage(files['M.uasset'])
  const item=importTable.find(x=>x.name==='ORM'),v=new DataView(files['M.uasset'].buffer)
  const wanted=[names.indexOf('Texture2D'),0,item.outer,names.indexOf('ORM'),0]
  let found=0
  while(!wanted.every((x,i)=>v.getInt32(found+4*i,true)===x))found++
  // Without its outer the object no longer belongs to the file.
  v.setInt32(found+8,0,true)
  await refused({files},/damaged: ORM/)
})

test('unread properties beyond the named ones leave two sided and defaults unknown',async()=>{
  const many=Object.fromEntries(Array.from({length:257},(_,i)=>['u'+i,unreadable]))
  assert.equal((await open({instance:many})).material.twoSided,null)
  assert.equal((await open({master:many})).material.twoSided,null)
  const out=await open({samples:[{cls:'MaterialExpressionPower',name:'Full',props:many},
    {cls:'MaterialExpressionScalarParameter',name:'S',props:{ParameterName:nameValue('Late'),DefaultValue:unreadable}}]})
  assert.equal(out.material.scalars.Late,undefined)
  assert.match(rows(out,'Late')[0].reason,/No finite value/)
})

test('parameter values which cannot be read have a row',async()=>{
  const out=await open({instance:{ScalarParameterValues:unreadable}})
  assert.equal(rows(out,'ScalarParameterValues')[0].use,'not-applied')
  assert.match(rows(out,'ScalarParameterValues')[0].reason,/TextProperty/)
})

test('two outfits are refused',async()=>{
  const outfit={cls:'ChaosOutfitAsset',props:{}}
  await refused({files:{'Shirt.uasset':asset({exports:[{...outfit,name:'A'},{...outfit,name:'B'}]})}},/expected one outfit, found 2/)
})

test('the body is limited to 100000 vertices and 200000 triangles',async()=>{
  const sized=(vertices,triangles)=>({bodyCounts:[vertices,triangles],bodyBytes:description([
    ['Vertices',vertices,[['Position ',1,1,Array(3*vertices).fill(0)],['SkinWeights',4,0,Array(vertices).fill([weight(0,1)])]]],
    ['VertexInstances',3,[['VertexIndex',4,1,[0,1,2]]]],
    ['Triangles',triangles,[['VertexInstanceIndex',4,3,Array.from({length:3*triangles},(_,i)=>i%3)]]]
  ])})
  assert.equal((await open(sized(100000,1))).head,null)
  await refused(sized(100001,1),/vertex count/)
  assert.equal((await open(sized(30455,200000))).body.triangles.length,600000)
  await refused(sized(30455,200001),/triangle count/)
})

test('running out of memory on a map is not turned into a row',async()=>{
  const full=()=>{throw new RangeError('Array buffer allocation failed')}
  await assert.rejects(read(pack(parts()),{encode:full}),RangeError)
})

test('a RangeError from the data of a map is a row',async()=>{
  // As from a decoder which reads beyond the end of a damaged block.
  const broken=packed=>{
    if(packed.rawSize===16)throw new RangeError('Offset is outside the bounds of the DataView')
    return decompress(packed)
  }
  const out=await read(pack(parts()),{decompress:broken})
  assert.equal(out.maps.normal,null)
  assert.match(rows(out,'normal')[0].reason,/Offset is outside/)
})

test('the package hash follows the contents and names of all entries',async()=>{
  const hashOf=async files=>(await open({files})).origin.packageHash
  const one=await hashOf({'Unused.bin':Uint8Array.of(1)})
  assert.equal(await hashOf({'Unused.bin':Uint8Array.of(1)}),one)
  assert.notEqual(await hashOf({'Unused.bin':Uint8Array.of(2)}),one)
  assert.notEqual(await hashOf({'Unused2.bin':Uint8Array.of(1)}),one)
  assert.notEqual(await hashOf({}),one)
})

test('both records of the names are read, and a count which does not fit is refused',async()=>{
  const names=options=>({meshBytes:garmentDescription(garmentMesh(),options)})
  for(const options of [{},{counted:true}])assert.equal((await open(names(options))).garment.vertexCount,4)
  for(const options of [{written:2**30},{counted:true,stored:2**30},{counted:true,stored:2}])
    await assert.rejects(open(names(options)),/attribute count|truncated|bytes are left|string|attribute/,JSON.stringify(options))
  const whole=garmentDescription(garmentMesh(),{counted:true})
  for(let size=1;size<whole.length;size+=7)
    await assert.rejects(open({meshBytes:whole.subarray(0,size)}),/Unsupported/,'at '+size)
})

// The clothing which a character carries: a wardrobe item, its outfit, the
// meshes and a material with a graph.

// Pixels stored as BGRA, each of the same or given by its number.
const stored=(side,pixel,bytes=4)=>Uint8Array.from({length:side*side*bytes},(_,i)=>pixel(i/bytes|0)[i%bytes])
const map=(name,side,pixel,more={})=>textureAsset({name,width:side,height:side,
  stored:stored(side,pixel,more.format==='TSF_G8'?1:more.format==='TSF_RGBA16'?8:4),...more})
// The sides differ, so that a test can fail the buffer of one texture.
const sides={D:5,N:3,ORM:7,Mask:9}
const packedSize=name=>4*sides[name]**2
const input=(node,type,mask)=>wire(node,{type,mask,value:w=>{
  if(type==='ColorMaterialInput')w.raw(new Uint8Array(4))
  else for(let i=type==='ScalarMaterialInput'?1:3;i>0;i--)w.f32(0)
}})
const outputs={BaseColor:input(3,'ColorMaterialInput'),Normal:input(5,'VectorMaterialInput'),
  AmbientOcclusion:input(4,'ScalarMaterialInput',[0]),Roughness:input(4,'ScalarMaterialInput',[1]),
  Metallic:input(4,'ScalarMaterialInput',[2])}
const node=(cls,name,props)=>({cls:'MaterialExpression'+cls,name,props})
const texture=(name,key,target,sampler)=>node('TextureSampleParameter2D',name,{ParameterName:nameValue(key),
  Texture:object(at(target)),...sampler&&{SamplerType:enumValue('EMaterialSamplerType',sampler)}})
function outfitFiles({connected=outputs,named=false,mask=true,userData=true,bodies,textures={},files={},nodes=[],
  garment={},bodyBytes=body,extra={}}={}){
  const all={
    'WI_Shirt.uasset':asset({exports:[{cls:'MetaHumanWardrobeItem',name:'WI_Shirt',props:{PrincipalAsset:soft(at('OA'))}},
      ...mask?[{cls:'MetaHumanOutfitEditorPipeline',name:'Pipeline',props:{
        BodyHiddenFaceMapTexture:struct('HiddenFaces',{Texture:object(at('Mask'))})}}]:[]]}),
    'OA.uasset':one('ChaosOutfitAsset','OA',{...bodies&&{Bodies:uses(bodies)},
      Materials:list([struct('SkeletalMaterial',{MaterialInterface:object(at('MI'))})]),
      Cloth:uses([at('Garment','Meshes/'),at('Body','Meshes/')]),...extra}),
    'Meshes/Garment.uasset':skeletalMesh({mesh:garmentDescription(garmentMesh()),counts:[4,2],...garment}),
    'Meshes/Body.uasset':skeletalMesh({mesh:bodyBytes,counts:[30458,2],userData}),
    'MI.uasset':one('MaterialInstanceConstant','MI',{Parent:object(at('M'))}),
    'M.uasset':asset({exports:[
      {cls:'Material',name:'M',props:{TwoSided:bool(true)}},
      {cls:'MaterialEditorOnlyData',name:'MEditorOnlyData',props:connected},
      // Without the parameter names nothing stands for an output which fails.
      texture('S0',named?'Basecolor':'ColourInput','D'),
      texture('S1',named?'ORM':'PackedInput','ORM'),
      texture('S2','Normal','N','SAMPLERTYPE_Normal'),
      ...nodes
    ]}),
    'D.uasset':map('D',sides.D,p=>[p%2*200,0,100,255]),
    'N.uasset':map('N',sides.N,()=>[10,40,70,255],{settings:'TC_Normalmap',props:{SRGB:bool(false)}}),
    'ORM.uasset':map('ORM',sides.ORM,p=>[p%2*30,60,90,255],{props:{SRGB:bool(false)}}),
    'Mask.uasset':map('Mask',sides.Mask,p=>[0,0,p%2*255,255]),
    ...textures,...files
  }
  for(const [name,bytes] of Object.entries(all))if(!bytes)delete all[name]
  return all
}
const character=all=>pack(all,{kind:'Character',root:'WI_Shirt.uasset'})
const pixelsOf=({name,width,height,data})=>({name,width,height,bytes:data.slice()})
const worn={slot:'Outfits',item:at('WI_Shirt')}
const readItems=(all,items=[worn],options)=>
  readCharacterClothing(character(all),items,{decompress,hash:rawHash,encode:pixelsOf,...options})
const readItem=async(changes,options)=>(await readItems(outfitFiles(changes),[worn],options))[0]
const clothingOf=async(changes,options)=>{
  const out=await readItem(changes,options)
  assert.equal(out.reason,undefined)
  return out.clothing
}
const failing=(size,error=()=>Error('bad block'))=>packed=>{
  if(packed.rawSize===size)throw error()
  return decompress(packed)
}
const busy=()=>Object.assign(Error('The decompressor is busy.'),{code:'decompressor'})
const reasons=clothing=>clothing.report.map(r=>r.reason)
const sizesOf=({maps})=>Object.values(maps).map(map=>map.width)
const firstPixel=map=>[...map.image.bytes.subarray(0,3)]
const grey=clothing=>assert.deepEqual([clothing.maps.baseColor.name,...firstPixel(clothing.maps.baseColor)],
  ['MI_Neutral',128,128,128])

test('an item of a character gives its garment, body, hidden skin and baked maps',async()=>{
  const out=await readItem()
  assert.deepEqual([out.item,out.slot],[worn.item,'Outfits'])
  assert.ok(['WI_Shirt.uasset','OA.uasset','Mask.uasset','D.uasset','M.uasset'].every(name=>out.used.includes(name)))
  const {clothing}=out
  assert.equal(clothing.name,'Shirt')
  assert.equal(clothing.garment.vertexCount,4)
  assert.equal(clothing.body.positions.length,3*bodyVertexCount)
  assert.ok(clothing.head)
  assert.deepEqual([clothing.bodyMask.width,...clothing.bodyMask.data.subarray(0,3)],[9,0,255,0])
  assert.deepEqual(sizesOf(clothing),[5,3,7])
  assert.equal(clothing.maps.baseColor.name,'MI_BaseColor')
  assert.deepEqual(firstPixel(clothing.maps.baseColor),[100,0,0])
  assert.deepEqual(firstPixel(clothing.maps.orm),[90,60,0])
  assert.equal(clothing.material.twoSided,true)
  assert.deepEqual(clothing.report,[{part:'outfit',read:'read',use:'applied',source:worn.item,
    reason:'Mesh, weights and maps are read from the package.'}])
})

test('the body is told by its own data or named by the outfit, and is not required',async()=>{
  assert.ok((await clothingOf({userData:false,bodies:[at('Body','Meshes/')]})).body)
  const alone=await clothingOf({extra:{Cloth:uses([at('Garment','Meshes/')])}})
  assert.deepEqual([alone.body,alone.head],[null,null])
  assert.equal((await readItem({userData:false})).reason,'Expected one garment mesh, found 2.')
})

test('the hidden skin map is null when there is none or it has another format',async()=>{
  assert.equal((await clothingOf({mask:false})).bodyMask,null)
  const deep=await clothingOf({textures:{'Mask.uasset':map('Mask',sides.Mask,()=>Array(8).fill(0),{format:'TSF_RGBA16'})}})
  assert.equal(deep.bodyMask,null)
  assert.ok(reasons(deep).includes('The hidden skin map has an unexpected format.'))
})

test('a buffer of one map, the hidden skin or the body costs only that',async()=>{
  const colour=await clothingOf({},{decompress:failing(packedSize('D'))})
  grey(colour)
  assert.ok(colour.maps.normal&&colour.maps.orm&&colour.bodyMask&&colour.body)
  const normal=await clothingOf({},{decompress:failing(packedSize('N'))})
  assert.equal(normal.maps.normal,null)
  assert.ok(normal.maps.orm)
  const mask=await clothingOf({},{decompress:failing(packedSize('Mask'))})
  assert.equal(mask.bodyMask,null)
  assert.ok(mask.maps.baseColor&&mask.body)
  const bare=await clothingOf({},{decompress:failing(body.length)})
  assert.equal(bare.body,null)
  assert.ok(bare.bodyMask&&bare.maps.baseColor)
  assert.equal(bare.report[1].part,'outfit body')
})

test('a mesh which cannot be read fails the item, and only that item',async()=>{
  const all=outfitFiles({files:{'WI_Other.uasset':one('MetaHumanWardrobeItem','WI_Other',{PrincipalAsset:soft(at('Gone'))})}})
  const [other,good]=await readItems(all,[{slot:'Outfits',item:at('WI_Other')},worn])
  assert.match(other.reason,/outfit of this item is not in the package/)
  assert.ok(good.clothing)
  const broken=await readItem({},{decompress:failing(garmentDescription(garmentMesh()).length)})
  assert.match(broken.reason,/bad block/)
})

test('a second mesh which cannot be read fails the item',async()=>{
  const out=await readItem({extra:{More:uses([at('Second','Meshes/')])},files:{'Meshes/Second.uasset':new Uint8Array(40)}})
  assert.equal(out.reason,'A referenced file is damaged: Second.')
})

test('without a decompressor the item fails at once and nothing more is asked for',async()=>{
  let asked=0
  const out=await readItem({},{decompress:packed=>{
    asked++
    if(packed.rawSize===packedSize('Mask'))throw busy()
    return decompress(packed)
  }})
  assert.equal(out.reason,'The decompressor is busy.')
  // The two meshes and the hidden skin.
  assert.equal(asked,3)
})

test('a colour which cannot be baked comes from the texture named for it, or is grey',async()=>{
  const without={...outputs}
  delete without.BaseColor
  const own=await clothingOf({connected:without,named:true})
  assert.equal(own.maps.baseColor.colorSpaceFrom,'read')
  assert.deepEqual(firstPixel(own.maps.baseColor),[100,0,0])
  for(const D of [map('D',sides.D,()=>[7],{format:'TSF_G8'}),map('D',sides.D,()=>[7,7,7,255],{props:{SRGB:bool(false)}})]){
    const none=await clothingOf({connected:without,named:true,textures:{'D.uasset':D}})
    grey(none)
    assert.deepEqual(none.report[1],{part:'outfit colour',read:'unread',use:'replaced',source:worn.item,
      reason:'A neutral grey stands for the colour.'})
    assert.ok(reasons(none).some(r=>/is not a colour map/.test(r)))
  }
})

test('the normal map turns green up unless the texture does it',async()=>{
  assert.deepEqual(firstPixel((await clothingOf()).maps.normal),[70,215,10])
  const flipped=await clothingOf({textures:{'N.uasset':map('N',sides.N,()=>[10,40,70,255],
    {settings:'TC_Normalmap',props:{SRGB:bool(false),bFlipGreenChannel:bool(true)}})}})
  assert.deepEqual(firstPixel(flipped.maps.normal),[70,40,10])
  assert.equal(flipped.report.length,1)
})

test('a normal map with too few channels or on another UV set is not used',async()=>{
  const grey=await clothingOf({textures:{'N.uasset':map('N',sides.N,()=>[7],{format:'TSF_G8'})}})
  assert.equal(grey.maps.normal,null)
  assert.ok(reasons(grey).includes('The normal texture has too few channels.'))
  const other=texture('S3','Normal','N','SAMPLERTYPE_Normal')
  other.props.ConstCoordinate=int(1)
  const out=await clothingOf({connected:{...outputs,Normal:input(6,'VectorMaterialInput')},nodes:[other]})
  assert.equal(out.maps.normal,null)
  assert.ok(reasons(out).includes('A texture uses another UV set.'))
})

test('one output which is not read does not shrink the others',async()=>{
  for(const Metallic of [input(6,'ScalarMaterialInput'),wire(99,{type:'ScalarMaterialInput',value:w=>w.f32(0)})]){
    const out=await clothingOf({connected:{...outputs,Metallic},nodes:[node('Fresnel','F',{})]})
    assert.equal(out.maps.orm.width,7)
    assert.deepEqual(firstPixel(out.maps.orm),[90,60,0])
    assert.ok(out.report.some(r=>r.part==='outfit metalness'))
  }
  // The texture which fills in keeps its size beside constants.
  const out=await clothingOf({named:true,textures:{'ORM.uasset':map('ORM',100,()=>[30,60,90,255],{props:{SRGB:bool(false)}})},
    connected:{AmbientOcclusion:input(6,'ScalarMaterialInput'),Roughness:input(7,'ScalarMaterialInput')},
    nodes:[node('Fresnel','F',{}),node('Constant','C',{R:float(1)})]})
  assert.equal(out.maps.orm.width,100)
  assert.deepEqual(firstPixel(out.maps.orm),[90,255,0])
})

test('the grey comes first, and rows which are cut are counted',async()=>{
  const long={slot:'Outfits',item:folder+'WI_Shirt.'+'W'.repeat(400)}
  const all=outfitFiles({connected:{},textures:{'Mask.uasset':null}})
  const [out]=await readItems(all,[long],{decompress:failing(body.length)})
  const {report}=out.clothing
  assert.equal(report.length,4)
  assert.equal(report[1].reason,'A neutral grey stands for the colour.')
  assert.equal(report[3].part,'outfit notes')
  assert.match(report[3].reason,/^\d+ more notes are left out\.$/)
  assert.ok(report.every(row=>row.source===long.item.slice(0,300)&&!('first' in row)))
})

test('changed texture settings and maps cut to the limit are told',async()=>{
  const changed=await clothingOf({textures:{'D.uasset':map('D',sides.D,p=>[p%2*200,0,100,255],
    {props:{AdjustBrightness:float(2)}})}})
  assert.ok(reasons(changed).includes('Texture settings not applied: AdjustBrightness.'))
  const limit=bakeLimits.size
  bakeLimits.size=2
  try{
    const small=await clothingOf()
    assert.equal(small.maps.baseColor.width,2)
    assert.ok(reasons(small).includes('Maps above 2 pixels are reduced.'))
  }finally{bakeLimits.size=limit}
  const reduced=await clothingOf({},{encode:image=>({...pixelsOf(image),deviation:'reduced from 9 to 3'})})
  assert.ok(reasons(reduced).includes('A map is reduced from 9 to 3.'))
})

test('textures above the budget of an item are not unpacked, the next item has its own',async()=>{
  const budget=clothingLimits.pixels
  // The hidden skin and the colour.
  clothingLimits.pixels=packedSize('Mask')+packedSize('D')
  try{
    const sizes=[]
    const all=outfitFiles()
    const items=await readItems(all,[worn,worn],{decompress:packed=>{sizes.push(packed.rawSize);return decompress(packed)}})
    for(const {clothing} of items){
      assert.equal(clothing.maps.baseColor.name,'MI_BaseColor')
      assert.equal(clothing.maps.orm,null)
      assert.ok(reasons(clothing).some(r=>/textures of this item are above/.test(r)))
    }
    assert.ok(!sizes.includes(packedSize('N'))&&!sizes.includes(packedSize('ORM')))
    assert.equal(sizes.filter(size=>size===packedSize('D')).length,2)
  }finally{clothingLimits.pixels=budget}
})

const within=async(pixels,run)=>{
  const budget=clothingLimits.pixels
  clothingLimits.pixels=pixels
  try{return await run()}finally{clothingLimits.pixels=budget}
}
// Writes another unpacked size into the trailer entry of the one payload.
function claiming(bytes,rawSize){
  const out=bytes.slice(),v=new DataView(out.buffer)
  const [[id,listed]]=readPackage(bytes).trailer
  const hex=at=>Buffer.from(out.subarray(at,at+20)).toString('hex')
  const found=[]
  // The id, the offset, the stored size and the unpacked size.
  for(let at=0;at+44<=out.length;at++)if(hex(at)===id&&v.getBigInt64(at+36,true)===BigInt(listed.rawSize))found.push(at)
  assert.equal(found.length,1)
  v.setBigInt64(found[0]+36,BigInt(rawSize),true)
  return out
}

test('a texture above the budget does not use it up for the next one',async()=>{
  assert.ok(packedSize('Mask')>packedSize('D'))
  const clothing=await within(packedSize('D'),()=>clothingOf())
  assert.equal(clothing.bodyMask,null)
  assert.ok(reasons(clothing).some(r=>/textures of this item are above/.test(r)))
  assert.equal(clothing.maps.baseColor.name,'MI_BaseColor')
})

test('a negative size is refused and does not lift the budget',async()=>{
  const Mask=claiming(map('Mask',sides.Mask,()=>[0,0,0,255]),-(2**30))
  const clothing=await within(packedSize('D')-1,()=>clothingOf({textures:{'Mask.uasset':Mask}}))
  assert.equal(clothing.bodyMask,null)
  grey(clothing)
  assert.ok(reasons(clothing).includes('A texture file lists a negative size.'))
})

test('a map at the first UV set times a parameter of one is read by its pixels',async()=>{
  const sampled=texture('S3','ScaledInput','D')
  sampled.props.Coordinates=wire(7)
  const clothing=await clothingOf({connected:{...outputs,BaseColor:input(6,'ColorMaterialInput')},nodes:[sampled,
    node('Multiply','Scaled',{A:wire(8),B:wire(9)}),node('TextureCoordinate','UV',{}),
    node('ScalarParameter','Scale',{ParameterName:nameValue('UVScale'),DefaultValue:float(1)})]})
  const colour=clothing.maps.baseColor
  assert.deepEqual([colour.name,colour.width],['MI_BaseColor',sides.D])
  // The first two pixels differ, as they do in the texture.
  assert.deepEqual([...colour.image.bytes.subarray(0,7)],[100,0,0,255,100,0,200])
  assert.deepEqual(clothing.material.scalars,{})
  assert.equal(clothing.report.length,1)
})

test('work above the limit and a damaged graph give their reason, not a lack of memory',async()=>{
  const work=bakeLimits.work
  bakeLimits.work=1
  try{
    const out=await clothingOf()
    grey(out)
    assert.ok(reasons(out).includes('The material takes too much work to bake.'))
  }finally{bakeLimits.work=work}
  const loop=node('Add','A',{A:wire(6)})
  for(const nodes of [[loop],[node('Constant','C',{R:nameValue('long')})]]){
    const out=await clothingOf({connected:{...outputs,BaseColor:input(6,'ColorMaterialInput')},nodes})
    grey(out)
    assert.ok(reasons(out).every(r=>!/memory/.test(r)))
    assert.ok(reasons(out).some(r=>/loop|not a finite number/.test(r)))
  }
  const full=await readItem({},{encode:()=>{throw new RangeError('Array buffer allocation failed')}})
  assert.equal(full.reason,'Not enough memory to read this item.')
})

test('an item which has its reason already is not read',async()=>{
  const item={slot:'Outfits',item:'/Game/A.A',reason:'Only so many.'}
  assert.deepEqual(await readItems({},[item]),[item])
})
