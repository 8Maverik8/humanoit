// The generator of the list of shared files. Folder and contents are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {asset,enumValue,int,list,object,soft,struct} from './fixture.mjs'
import {lookList,main} from '../../scripts/metahuman-look-list.mjs'
import {lookLimit,lookMaxLimit,lookMaxPoints} from '../../services/metahuman-look-catalog.mjs'
import {maxPoints} from '../../src/metahuman/groom.js'

const shared='/MetaHumanCharacter/'
const at=path=>shared+path+'.'+path.slice(path.lastIndexOf('/')+1)
const stem=path=>path.slice(path.lastIndexOf('/')+1)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

// A payload which says it unpacks to size bytes.
const payload=(size,byte=1)=>({id:new Uint8Array(20).fill(byte),data:new Uint8Array(1),size})
const plain=name=>asset({exports:[{cls:'Object',name}]})
function reference(props){
  const [type,,write]=struct('EditorOnlyAssetReference',props)
  return [type,8,write]
}
const wardrobe=binding=>asset({exports:[{cls:'MetaHumanWardrobeItem',name:'WI',
  props:{PrincipalAsset:reference({Asset:soft(at(binding))})}}]})
const binding=(groom,head)=>asset({exports:[{cls:'GroomBindingAsset',name:'Binding',props:{Groom:object(at(groom)),
  SourceSkeletalMesh:object(at(head)),GroupInfos:list([struct('Info',{RenRootCount:int(1)})])}}]})
// Two groups of strands, with points + 1 points together.
const group=(curves,vertices)=>struct('HairGroupInfo',{NumCurves:int(curves),NumCurveVertices:int(vertices)})
const groom=(points,size)=>asset({extraPayloads:size===undefined?[]:[payload(size)],
  exports:[{cls:'GroomAsset',name:'Groom',props:{HairGroupsInfo:list([group(3,3+points),group(2,3)])}}]})
const texture=(name,size=64,byte=7)=>asset({extraPayloads:[payload(size,byte)],exports:[{cls:'Texture2D',name,
  props:{Source:struct('TextureSource',{SizeX:int(4),SizeY:int(4),Format:enumValue('ETextureSourceFormat','TSF_BGRA8')})}}]})
const call=name=>({cls:'MaterialExpressionMaterialFunctionCall',name:'Call',
  props:{MaterialFunction:object(at('Materials/'+name))}})
const material=(cls,name,props={},more=[])=>asset({exports:[{cls,name,props},...more]})

const oldHead='Optional/Grooms/GroomMesh/SKM_Old',newHead='Optional/Grooms/GroomMesh/MH_Groom_Head'
const dir=kind=>'Optional/Grooms/Bindings/'+kind+'/'

// One hairstyle of each group. changes replaces or, with undefined, removes files.
function content(changes={}){
  const files={
    'Skin/MF_Tone':plain('MF_Tone'),
    'Eye/T_Iris_A_M':texture('T_Iris_A_M'),
    'Materials/MI_Hair':material('MaterialInstanceConstant','MI_Hair',{Parent:object(at('Materials/M_Hair'))}),
    'Materials/M_Hair':material('Material','M_Hair',{},[call('MF_Tone')]),
    'Materials/MF_Tone':material('MaterialFunction','MF_Tone'),
    [oldHead]:plain('SKM_Old'),
    [newHead]:plain('MH_Groom_Head')
  }
  for(const [kind,name,head,suffix,points] of [['Hair','Hair_A',newHead,'',10],['Eyebrows','Brows_A',oldHead,'_Binding',10],
    ['Eyelashes','Lashes_A',oldHead,'_Binding',10]]){
    const strands='Optional/Grooms/GroomAssets/'+kind+'/'+name,bound=dir(kind)+name+suffix
    files[dir(kind)+'WI_'+name]=wardrobe(bound)
    files[bound]=binding(strands,head)
    files[strands]=groom(points)
  }
  return {...files,...changes}
}

const listed=()=>({revision:'r',engine:'0.0',files:[
  {id:'mf_tone',groups:['skin'],name:'Skin/MF_Tone.uasset'},
  {id:'t_iris_a_m',groups:['eyes'],pattern:'A',name:'Eye/T_Iris_A_M.uasset'},
  {id:'class-defaults',groups:[],name:'class-defaults.json',limit:65536,optional:true}
]})

async function folder(t,files){
  const root=await mkdtemp(join(tmpdir(),'humanoit look list '))
  t.after(()=>rm(root,{recursive:true,force:true}))
  for(const [name,bytes] of Object.entries(files)){
    if(!bytes)continue
    const path=join(root,name+'.uasset')
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,bytes)
  }
  return root
}
const build=async(t,changes,current=listed())=>JSON.parse(await lookList(await folder(t,content(changes)),current))
const fails=(t,changes,pattern,current)=>assert.rejects(build(t,changes,current),pattern)
const entry=(list_,id)=>list_.files.find(file=>file.id===id)

test('lists the hairstyles through their wardrobe items and repeats itself',async t=>{
  const files=content(),root=await folder(t,files)
  const text=await lookList(root,listed())
  assert.equal(await lookList(root,JSON.parse(text)),text)
  assert(!text.includes(root)&&!text.includes(tmpdir()))
  const out=JSON.parse(text),all=['hair','brows','lashes']
  assert.deepEqual([out.revision,out.engine],['r','0.0'])
  assert.deepEqual(out.files.map(file=>file.id),['mf_tone','t_iris_a_m','class-defaults',
    'mi_hair','m_hair','materials_mf_tone','skm_old',
    'wi_hair_a','hair_a_binding','hair_a','wi_brows_a','brows_a_binding','brows_a',
    'wi_lashes_a','lashes_a_binding','lashes_a'])
  assert.deepEqual(entry(out,'class-defaults'),listed().files[2])
  const bytes=files['Eye/T_Iris_A_M']
  assert.deepEqual(entry(out,'t_iris_a_m'),{id:'t_iris_a_m',format:'TSF_BGRA8',width:4,height:4,payload:'07'.repeat(20),
    groups:['eyes'],pattern:'A',name:'Eye/T_Iris_A_M.uasset',bytes:bytes.length,sha256:sha(bytes)})
  for(const id of ['mi_hair','m_hair','materials_mf_tone','skm_old']){
    assert.deepEqual(entry(out,id).groups,all,id)
    assert.equal(entry(out,id).set,undefined,id)
  }
  // The binding without the suffix is beside its groom.
  assert.equal(entry(out,'hair_a_binding').name,dir('Hair')+'Hair_A.uasset')
  for(const id of ['wi_brows_a','brows_a_binding','brows_a'])
    assert.deepEqual([entry(out,id).groups,entry(out,id).set],[['brows'],'Brows_A'])
  assert.equal(entry(out,'brows_a').points,11)
  assert(out.files.every(file=>file.limit===undefined||file.optional))
})

const pictured=(bound,picture)=>asset({exports:[{cls:'MetaHumanWardrobeItem',name:'WI',
  props:{PrincipalAsset:reference({Asset:soft(at(bound))}),ThumbnailImage:soft(at(picture))}}]})

test('lists the picture which an item names and marks an unread head',async t=>{
  const item=dir('Eyebrows')+'WI_Brows_A',bound=dir('Eyebrows')+'Brows_A_Binding'
  const picture='Optional/Grooms/Thumbnails/Eyebrows/Brows_Other_Thumb'
  const files={[item]:pictured(bound,picture),[picture]:texture('Brows_Other_Thumb')}
  const root=await folder(t,content(files))
  const text=await lookList(root,listed()),out=JSON.parse(text)
  assert.equal(await lookList(root,out),text)
  assert.equal(entry(out,'wi_brows_a').thumbnail,'brows_other_thumb')
  const shown=entry(out,'brows_other_thumb')
  assert.deepEqual([shown.picture,shown.groups,shown.set,shown.width,shown.name],
    [true,[],undefined,4,picture+'.uasset'])
  // Only the hairstyle on the head which is not read is marked.
  assert.deepEqual(out.files.filter(file=>file.unsupported).map(file=>file.id),['wi_hair_a'])
  // An item without a picture, or whose picture is not there, is listed all the same.
  for(const changes of [{},{[item]:pictured(bound,picture)}]){
    const bare=await build(t,changes)
    assert.equal(entry(bare,'wi_brows_a').thumbnail,undefined)
    assert.ok(entry(bare,'brows_a'))
    assert.ok(!bare.files.some(file=>file.picture))
  }
})

test('a larger uncompressed copy gets a limit, up to the ceiling',async t=>{
  // A shared groom is refused below the limit of a groom of a package.
  assert.ok(lookMaxPoints<=maxPoints)
  const strands='Optional/Grooms/GroomAssets/Eyebrows/Brows_A'
  const measure=async size=>entry(await build(t,{[strands]:groom(10,size)}),'brows_a')
  const {bytes}=await measure(1000)
  // The size of the file, what its payload grows by and a margin.
  const unpacked=target=>target-bytes-65536+1
  assert.equal((await measure(unpacked(lookLimit))).limit,undefined)
  assert.equal((await measure(unpacked(lookLimit+1))).limit,lookLimit+1)
  assert.equal((await measure(unpacked(lookMaxLimit))).limit,lookMaxLimit)
  await assert.rejects(measure(unpacked(lookMaxLimit+1)),/Brows_A\.uasset is larger than the ceiling/)
  // With more points than are read there is no larger limit, whatever its size.
  const over=async(points,size)=>entry(await build(t,{[strands]:groom(points,size)}),'brows_a')
  assert.deepEqual([(await over(lookMaxPoints-1,unpacked(lookLimit+1))).points,
    (await over(lookMaxPoints-1,unpacked(lookLimit+1))).limit],[lookMaxPoints,lookLimit+1])
  const big=await over(lookMaxPoints,unpacked(lookMaxLimit+1))
  assert.deepEqual([big.points,big.limit],[lookMaxPoints+1,undefined])
})

test('stops at a shared id, a missing file and what differs from the list',async t=>{
  const made=await build(t)
  // Two items of one binding.
  await fails(t,{[dir('Hair')+'WI_Hair_B']:wardrobe(dir('Hair')+'Hair_A')},/two files have the id hair_a_binding/)
  // A groom of the name of another file.
  await fails(t,{[dir('Eyebrows')+'Brows_A_Binding']:binding('Skin/MF_Tone',oldHead),
    'Skin/MF_Tone':groom(10)},/two files have the id mf_tone/)
  await fails(t,{[oldHead]:undefined},/cannot read .*SKM_Old\.uasset · ENOENT/)
  await fails(t,{'Skin/MF_Tone':undefined},/cannot read Skin\/MF_Tone\.uasset/,made)
  await fails(t,{'Skin/MF_Tone':plain('Other')},/(bytes|sha256) of Skin\/MF_Tone\.uasset differs/,made)
  await fails(t,{'Eye/T_Iris_A_M':texture('T_Iris_A_M',64,8)},/differs from the listed one/,made)
  const other=structuredClone(made)
  entry(other,'t_iris_a_m').payload='00'.repeat(20)
  await fails(t,{},/payload of Eye\/T_Iris_A_M\.uasset differs/,other)
  const gone=structuredClone(made)
  gone.files.push({id:'old',groups:['hair'],set:'Old',name:'Old.uasset'})
  await fails(t,{},/the listed file old was not found/,gone)
})

test('the command writes the whole list or nothing, and can only compare',async t=>{
  const root=await folder(t,content()),out=await mkdtemp(join(tmpdir(),'humanoit-look-out-'))
  t.after(()=>rm(out,{recursive:true,force:true}))
  const target=join(out,'list.json'),said=[]
  const run=(...args)=>main(args,{target,log:text=>said.push(text),fail:text=>said.push(text)})
  const before=JSON.stringify(listed())
  await writeFile(target,before)
  assert.equal(await run(root,'--check'),1)
  assert.equal(await readFile(target,'utf8'),before)
  assert.equal(await run(root),0)
  const text=await readFile(target,'utf8')
  assert.equal(await run(root,'--check'),0)
  assert.equal(await run(root),0)
  assert.equal(await readFile(target,'utf8'),text)
  await writeFile(join(root,'Skin','MF_Tone.uasset'),plain('Other'))
  assert.equal(await run(root),1)
  assert.equal(await readFile(target,'utf8'),text)
  assert.deepEqual(await readdir(out),['list.json'])
  assert(!said.join('\n').includes(root))
  for(const args of [[],['--check'],[root,root],['--other']])assert.equal(await main(args,{target,fail:()=>{}}),2)
  assert.equal(stem(target),'list.json')
})
