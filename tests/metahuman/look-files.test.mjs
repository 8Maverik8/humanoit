// The files of the shared look: only those of the catalogue, only from inside
// the folder, only to the local page. Folders and contents here are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {createServer,request} from 'node:http'
import {renameSync} from 'node:fs'
import {mkdir,mkdtemp,rm,symlink,truncate,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {metahumanLook} from '../../services/metahuman-look.mjs'
import {fileLimit,lookApi,lookFileRoute,lookFiles,lookGroomGroups,lookGroups,lookInventory,lookLimit,lookMaxLimit,
  lookMaxPoints,lookRoute,lookRoutes,lookState}
  from '../../services/metahuman-look-catalog.mjs'
import {packageRoutes,supportsPackageRoute} from '../../services/package-catalog.mjs'
import {classDefaults,lookFile,lookStatus,parseClassDefaults} from '../../src/platform/metahuman-look.js'

const content=Buffer.from('synthetic')
const sha256=createHash('sha256').update(content).digest('hex')
const files=[
  {id:'skin-a',groups:['skin'],name:'Folder/Skin_A.uasset',bytes:content.length,sha256},
  {id:'big',groups:['skin'],name:'Folder/Big.uasset'},
  {id:'folder',groups:['skin'],name:'Folder/Sub.uasset'},
  {id:'linked',groups:['skin'],name:'Folder/Linked.uasset'},
  {id:'outside',groups:['skin'],name:'Away/Outside.uasset'},
  {id:'absent',groups:['skin'],name:'Folder/Absent.uasset'}
]

async function fixture(t,options){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=join(dir,'Content'),away=join(dir,'away')
  await mkdir(join(root,'folder','Sub.uasset'),{recursive:true})
  await mkdir(away)
  await writeFile(join(away,'Outside.uasset'),content)
  // The case on disk differs from the catalogue.
  await writeFile(join(root,'folder','SKIN_A.uasset'),content)
  await writeFile(join(root,'folder','Big.uasset'),Buffer.alloc(33))
  await symlink(join(root,'folder','SKIN_A.uasset'),join(root,'folder','Linked.uasset'))
  await symlink(away,join(root,'Away'))
  const look=metahumanLook({folder:root,files,limit:32,...options})
  const server=createServer((req,res)=>look(req,res,()=>res.writeHead(418).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const base='http://127.0.0.1:'+server.address().port
  const get=(path,init)=>fetch(base+path,init)
  return {dir,root,base,get}
}

test('the catalogue names files and nothing else',()=>{
  assert.equal(new Set(lookFiles.map(file=>file.id)).size,lookFiles.length)
  assert.equal(lookRoutes.size,lookFiles.length+1)
  const [own,...others]=lookFiles.filter(file=>file.optional)
  assert.deepEqual([own,others.length],[{id:'class-defaults',groups:[],name:'class-defaults.json',limit:65536,optional:true},0])
  for(const file of lookFiles.filter(file=>!file.optional)){
    assert.match(file.id,/^[a-z0-9_-]+$/)
    assert.match(file.name,/^(?!\/)(?!.*\.\.)[\w/ -]+\.uasset$/)
    // 'body' holds the maps of the body colour, which count towards no state.
    // The picture of a hairstyle is in no group, so that no state needs it.
    assert(file.picture?!file.groups.length&&!file.set:
      file.groups.length&&file.groups.every(group=>group==='body'||lookGroups.includes(group)))
    assert.match(file.sha256,/^[0-9a-f]{64}$/)
    assert(file.bytes>0&&file.bytes<=(file.points>lookMaxPoints?lookMaxLimit:fileLimit(file)),file.id)
    assert(file.limit===undefined||file.limit>lookLimit&&file.limit<=lookMaxLimit,file.id)
  }
})

test('the catalogue has every hairstyle, its heads and the hair material',()=>{
  const sets=Map.groupBy(lookFiles.filter(file=>file.set),file=>file.set)
  assert.equal(sets.size,62)
  for(const [name,files] of sets){
    assert.equal(files.length,3,name)
    assert.equal(new Set(files.map(file=>String(file.groups))).size,1,name)
    assert.equal(files.filter(file=>file.name.split('/').pop()==='WI_'+name+'.uasset').length,1,name)
    assert.equal(files.filter(file=>file.id.endsWith('_binding')).length,1,name)
    assert.equal(files.filter(file=>file.points>0).length,1,name)
  }
  const count=group=>new Set(lookFiles.flatMap(file=>file.groups.includes(group)?file.set??[]:[])).size
  assert.deepEqual(lookGroomGroups.map(count),[38,18,6])
  const common=lookFiles.filter(file=>!file.set&&file.groups.includes('hair'))
  assert(common.every(file=>String(file.groups)===String(lookGroomGroups)))
  assert.equal(common.filter(file=>file.name.startsWith('Materials/')).length,12)
  assert.deepEqual(common.filter(file=>file.name.includes('GroomMesh/')).map(file=>file.id),
    ['skm_groom_head_legacy01','skm_groom_head_legacy02'])
  const over=lookFiles.filter(file=>file.points>lookMaxPoints)
  assert.equal(over.length,8)
  assert(over.every(file=>file.limit===undefined))
  // Only the uncompressed region maps and one groom need more than the usual limit.
  const limited=lookFiles.filter(file=>file.limit&&!file.optional).map(file=>file.id)
  assert.deepEqual(limited.filter(id=>!id.startsWith('t_region_')),['t_extra_shadows','hair_s_cornrows'])
  assert.equal(limited.length,16)
})

test('a file may have a larger limit of its own, up to the ceiling',async t=>{
  assert.deepEqual([fileLimit({}),fileLimit({limit:8}),fileLimit({limit:lookMaxLimit+1})],[lookLimit,8,lookMaxLimit])
  assert.equal(lookMaxLimit,96*2**20)
  const own={id:'own',groups:['skin'],name:'Own.uasset',limit:48}
  const huge={id:'huge',groups:['skin'],name:'Huge.uasset',limit:2*lookMaxLimit}
  const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const {get,deps}=await serve(t,{folder:dir,files:[own,huge]})
  // Without the content of the file: only its size matters here.
  const size=async(file,bytes)=>{
    await writeFile(join(dir,file.name),'')
    await truncate(join(dir,file.name),bytes)
    const res=await get(lookFileRoute(file.id))
    await res.body.cancel()
    return res.status
  }
  // Above the limit of 32 which the others have here, and above its own.
  assert.deepEqual([await size(own,48),await size(own,49)],[200,404])
  assert.deepEqual([await size(huge,lookMaxLimit),await size(huge,lookMaxLimit+1)],[200,404])
  // The page checks what arrives in the same way.
  const answer=bytes=>({web:false,localFetch:async()=>new Response(new Uint8Array(bytes),
    {headers:{'content-type':'application/octet-stream'}})})
  for(const [file,most] of [[{id:'plain'},lookLimit],[own,48],[huge,lookMaxLimit]]){
    const read=bytes=>lookFile(file.id,{deps:answer(bytes),files:[file]})
    assert.equal((await read(most)).bytes.length,most)
    await assert.rejects(read(most+1),/too large/)
  }
})

test('a file which is too large once it is open is not sent',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await writeFile(join(dir,'Grown.uasset'),content)
  for(const [later,status] of [[content.length,200],[content.length-1,404]]){
    // The limit is asked at the lookup and again with the open file.
    let asked=0
    const grown={id:'grown',groups:['skin'],name:'Grown.uasset',get limit(){return asked++?later:content.length}}
    const {get}=await serve(t,{folder:dir,files:[grown]})
    const res=await get(lookFileRoute(grown.id))
    await res.body.cancel()
    assert.equal(res.status,status)
  }
})

test('a groom with too many points is counted as installed and never read',async t=>{
  const groom=(id,points)=>({id,groups:['hair'],set:id,name:id+'.uasset',points})
  const list=[groom('big',lookMaxPoints+1),groom('usual',lookMaxPoints)]
  const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  for(const file of list)await writeFile(join(dir,file.name),Buffer.alloc(33))
  // Such a groom is often larger than any file which is read.
  await truncate(join(dir,list[0].name),lookMaxLimit+1)
  const {get,deps}=await serve(t,{folder:dir,files:list})
  assert.deepEqual((await lookStatus({deps})).groups.hair.sets,{ready:1,total:2})
  for(const file of list)assert.equal((await get(lookFileRoute(file.id))).status,404,file.id)
})

test('hairstyles are counted as sets and leave the state alone',()=>{
  const of=(id,set)=>({id,groups:['hair'],name:id+'.uasset',...set&&{set}})
  const list=[{id:'skin',groups:['skin'],name:'Skin.uasset'},of('head'),of('a1','A'),of('a2','A'),of('b1','B')]
  const read=ids=>{
    const groups=lookInventory(ids,list)
    return [lookState(groups),groups.hair]
  }
  assert.deepEqual(read(['skin','a1','b1']),
    ['installed',{present:2,missing:['head'],sets:{ready:1,total:2}}])
  assert.deepEqual(read(['skin','head','a1','a2','b1'])[1],{present:4,missing:[],sets:{ready:2,total:2}})
  assert.equal(read(['head','a1','a2','b1'])[0],'missing')
  // All hairstyles missing changes nothing for the eyes, mouth and skin.
  const catalogued=lookFiles.filter(file=>!file.optional&&!file.groups.some(group=>lookGroomGroups.includes(group)))
  const groups=lookInventory(catalogued.map(file=>file.id))
  assert.equal(lookState(groups),'installed')
  assert.deepEqual(lookGroomGroups.map(group=>groups[group].sets),[{ready:0,total:38},{ready:0,total:18},{ready:0,total:6}])
  assert.equal(groups.skin.sets,undefined)
})

test('only regular files of the list inside the folder are returned',async t=>{
  const {get}=await fixture(t)
  const found=await get(lookFileRoute('skin-a'))
  assert.equal(found.status,200)
  assert.equal(found.headers.get('content-type'),'application/octet-stream')
  assert.equal(found.headers.get('cache-control'),'private, no-store')
  assert.equal(found.headers.get('cross-origin-resource-policy'),'same-origin')
  assert.deepEqual(Buffer.from(await found.arrayBuffer()),content)
  for(const id of ['big','folder','linked','outside','absent']){
    const res=await get(lookFileRoute(id))
    assert.equal(res.status,404,id)
    assert.equal(await res.text(),'{"error":"The file is not in the folder."}')
  }
  // An id outside the list is not a route at all.
  for(const path of [lookFileRoute('other'),lookFileRoute('../skin-a'),lookRoute+'/file/',lookRoute+'?x=1'])
    assert.equal((await get(path)).status,418,path)
  const status=await (await get(lookRoute)).text()
  assert(!status.includes('uasset')&&!status.includes(tmpdir()))
  assert.equal(JSON.parse(status).groups.skin.present,1)
})

test('a link as the folder is followed, a missing folder is empty',async t=>{
  const {dir,root}=await fixture(t)
  await symlink(root,join(dir,'alias'))
  for(const [folder,status] of [[join(dir,'alias'),200],[join(dir,'none'),404]]){
    const look=metahumanLook({folder,files})
    const server=createServer((req,res)=>look(req,res,()=>res.end()))
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.close();server.closeAllConnections()})
    assert.equal((await fetch('http://127.0.0.1:'+server.address().port+lookFileRoute('skin-a'))).status,status)
  }
})

test('only the local page may ask',async t=>{
  const {base,get}=await fixture(t)
  for(const headers of [{origin:'https://example.test'},{origin:'null'},{'sec-fetch-site':'cross-site'}])
    for(const path of [lookRoute,lookFileRoute('skin-a')])
      assert.equal((await get(path,{headers})).status,403)
  assert.equal((await get(lookRoute,{headers:{origin:base}})).status,200)
  assert.equal((await get(lookRoute,{method:'POST',headers:{origin:base}})).status,405)
  const aliased=await new Promise((resolve,reject)=>request(base+lookRoute,{headers:{host:'aliased.test'}},
    res=>{res.resume();resolve(res.statusCode)}).on('error',reject).end())
  assert.equal(aliased,403)
})

test('what counts as installed',()=>{
  const all=lookFiles.filter(file=>!file.optional).map(file=>file.id)
  assert.equal(lookState(lookInventory(all)),'installed')
  // The optional file alone installs nothing.
  assert.equal(lookState(lookInventory(['class-defaults'])),'missing')
  assert.equal(lookState(lookInventory([])),'missing')
  const pattern=lookFiles.filter(file=>file.pattern)
  const one=lookFiles.filter(file=>!file.optional&&(!file.pattern||file.pattern==='C')).map(file=>file.id)
  assert.equal(lookState(lookInventory(one)),'installed')
  assert.deepEqual(lookInventory(one).eyes.patterns,['C'])
  // Half of a pair is no pattern.
  const half=one.filter(id=>id!==pattern.find(file=>file.pattern==='C').id)
  assert.equal(lookState(lookInventory(half)),'incomplete')
  assert.deepEqual(lookInventory(half).eyes.patterns,[])
  const gap=lookFiles.find(file=>!file.pattern&&!file.optional)
  assert.equal(lookState(lookInventory(all.filter(id=>id!==gap.id))),'incomplete')
})

const text=value=>new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value))

test('class defaults may name their sources, which are texts',()=>{
  const value={version:1,eyes:{},skin:{'Invented.X':1},hair:{},sources:{'Invented.X':'a made up file'}}
  assert.deepEqual(parseClassDefaults(text(value)),value)
  for(const sources of [[],null,3,{Invented:1},{'two words':'x'}])
    assert.throws(()=>parseClassDefaults(text({version:1,sources})),/sources/)
})

test('a file of the body colour group does not change what counts as installed',()=>{
  const list=[{id:'skin',groups:['skin'],name:'Skin.uasset'},{id:'tone',groups:['body'],name:'Tone.uasset'}]
  assert.deepEqual(lookInventory([],list).skin,{present:0,missing:['skin']})
  assert.deepEqual(lookInventory(['skin'],list),lookInventory(['skin','tone'],list))
  assert.ok(!('body' in lookInventory(['tone'],list)))
})

test('class defaults are read strictly',()=>{
  const value={version:1,eyes:{'Made.Up_Name':1.5},skin:{Invented:-2},hair:{One:3,Six:[1,2,3,4,5,6]}}
  assert.deepEqual(parseClassDefaults(text(value)),value)
  assert.deepEqual(parseClassDefaults(text({version:1})),{version:1,eyes:{},skin:{},hair:{}})
  for(const given of [[],[1,2,3,4,5,6,7],['1'],'1',{},null])
    assert.throws(()=>parseClassDefaults(text({version:1,hair:{Invented:given}})),/list of 1 to 6/)
  for(const part of ['eyes','skin'])
    assert.throws(()=>parseClassDefaults(text({version:1,[part]:{Invented:[1]}})),/finite number/)
  for(const [input,reason] of [
    ['{',/not JSON/],[new Uint8Array([255]),/not JSON/],['[]',/not a JSON object/],
    [{version:1,teeth:{}},/unknown entry teeth/],[{version:2},/version must be 1/],[{},/version must be 1/],
    [{version:1,eyes:[1]},/eyes must be an object/],[{version:1,skin:null},/skin must be an object/],
    [{version:1,eyes:{'two words':1}},/unexpected name in eyes/],['{"version":1,"eyes":{"__proto__":1}}',/unexpected name/],
    [{version:1,eyes:{['a'.repeat(129)]:1}},/unexpected name/],
    [{version:1,skin:{Invented:'1'}},/finite number/],['{"version":1,"skin":{"Invented":1e999}}',/finite number/]
  ])assert.throws(()=>parseClassDefaults(typeof input==='object'&&input instanceof Uint8Array?input:text(input)),reason)
})

test('the file of class defaults is optional',async t=>{
  const own={id:'class-defaults',groups:[],name:'class-defaults.json',limit:64,optional:true}
  const {root,get}=await fixture(t,{files:[own],limit:1024})
  const deps={web:false,localFetch:(key,url,init)=>get(url,init)}
  const status=async()=>(await lookStatus({deps})).classDefaults
  assert.equal(await status(),false)
  assert.equal(await classDefaults({deps,files:[own]}),undefined)
  await writeFile(join(root,'class-defaults.json'),'{"version":1,"eyes":{"Invented":3}}')
  assert.equal(await status(),true)
  assert.deepEqual((await classDefaults({deps,files:[own]})).eyes,{Invented:3})
  // Its own limit is smaller than that of the others.
  await writeFile(join(root,'class-defaults.json'),' '.repeat(65))
  assert.equal(await status(),false)
  assert.equal((await get(lookFileRoute(own.id))).status,404)
})

test('a previous Companion is never asked',async()=>{
  for(const path of [lookRoute,lookFileRoute(lookFiles[0].id)]){
    assert.equal(packageRoutes.has(path),false)
    assert.equal(supportsPackageRoute(path,{decoder:1,lowerLeg:true}),false)
    assert.equal(supportsPackageRoute(path,{look:lookApi}),true)
  }
  const deps=services=>({web:true,localFetch:()=>assert.fail(),
    currentCompanion:()=>services&&{connected:true,enabled:()=>true,services:{packages:services}}})
  assert.deepEqual(await lookStatus({deps:deps()}),{state:'companion'})
  assert.deepEqual(await lookStatus({deps:deps({decoder:1})}),{state:'update'})
  await assert.rejects(lookFile(lookFiles[0].id,{deps:deps({decoder:1})}),/current Humanoit Companion/)
})

test('the page asks by id and labels another version, it does not refuse it',async t=>{
  const {get,root}=await fixture(t)
  const deps={web:false,localFetch:(key,url,init)=>get(url,init)}
  const file=()=>lookFile('skin-a',{deps,files})
  assert.equal((await file()).checked,'file')
  await writeFile(join(root,'folder','SKIN_A.uasset'),Buffer.from('different'))
  const other=await file()
  assert.deepEqual([other.checked,Buffer.from(other.bytes).toString()],[false,'different'])
  assert.equal(await lookFile('absent',{deps,files}),undefined)
  await assert.rejects(lookFile('other',{deps,files}),/Unknown shared look file/)
  assert.equal((await lookStatus({deps})).state,'incomplete')
  const broken={web:false,localFetch:async()=>new Response('<html>',{headers:{'content-type':'text/html'}})}
  await assert.rejects(lookStatus({deps:broken}),/Update the local service/)
  await assert.rejects(lookFile('skin-a',{deps:broken,files}),/could not be read/)
})

// A server of one folder, as the fixture, with the page's way to ask it.
async function serve(t,options){
  const look=metahumanLook({files,limit:32,...options})
  const server=createServer((req,res)=>look(req,res,()=>res.writeHead(418).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const get=(path,init)=>fetch('http://127.0.0.1:'+server.address().port+path,init)
  return {get,deps:{web:false,localFetch:(key,url,init)=>get(url,init)}}
}
const folderError=error=>error.code==='folder'&&/not found or cannot be opened/.test(error.message)

test('a folder which the user named and which is gone is told apart from no files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit look '))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=join(dir,'Some Disk','Content')
  const {get,deps}=await serve(t,{folder:root,set:true})
  const gone=async()=>{
    const status=await lookStatus({deps})
    assert.deepEqual([status.state,status.classDefaults,status.groups.skin.present],['folder',false,0])
    await assert.rejects(lookFile('skin-a',{deps,files}),folderError)
    const res=await get(lookFileRoute('skin-a'))
    assert.equal(res.status,404)
    const body=await res.text()
    assert.equal(JSON.parse(body).reason,'folder')
    assert(!body.includes(dir))
  }
  await gone()
  // The disk is connected, with a space in its path.
  await mkdir(join(root,'Folder'),{recursive:true})
  await writeFile(join(root,'Folder','Skin_A.uasset'),content)
  assert.equal((await lookFile('skin-a',{deps,files})).checked,'file')
  assert.equal((await lookStatus({deps})).state,'incomplete')
  assert.equal(await lookFile('absent',{deps,files}),undefined)
  // And removed again: nothing was kept.
  await rm(root,{recursive:true})
  await gone()
})

test('a disk which goes away during a request is named',async t=>{
  for(const route of [lookRoute,lookFileRoute('skin-a')]){
    const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
    t.after(()=>rm(dir,{recursive:true,force:true}))
    const root=join(dir,'Content')
    await mkdir(join(root,'Folder'),{recursive:true})
    await writeFile(join(root,'Folder','Skin_A.uasset'),content)
    // The name is read while the file is looked up, after the folder was opened.
    let asked=false
    const vanishing={...files[0],get name(){
      if(!asked){asked=true;renameSync(root,join(dir,'Gone'))}
      return files[0].name
    }}
    const {get}=await serve(t,{folder:root,set:true,files:[vanishing]})
    const res=await get(route),body=await res.json()
    assert.equal(asked,true)
    assert.deepEqual([res.status,body.reason],[route===lookRoute?200:404,'folder'])
  }
})

test('without the variable a folder never made is missing, one which cannot be listed is not',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-look-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const never=await serve(t,{folder:join(dir,'Content'),set:false})
  assert.equal((await lookStatus({deps:never.deps})).state,'missing')
  assert.equal(await lookFile('skin-a',{deps:never.deps,files}),undefined)
  await writeFile(join(dir,'plain'),'x')
  const wrong=await serve(t,{folder:join(dir,'plain'),set:false})
  assert.equal((await lookStatus({deps:wrong.deps})).state,'folder')
  await assert.rejects(lookFile('skin-a',{deps:wrong.deps,files}),folderError)
})

test('too many requests are named, and an abort stops a read',async()=>{
  const limited={web:false,localFetch:async()=>new Response('{}',{status:429,headers:{'content-type':'application/json'}})}
  await assert.rejects(lookStatus({deps:limited}),/^Error: Too many requests\. Try again in a minute\.$/)
  await assert.rejects(lookFile('skin-a',{deps:limited,files}),/Too many requests/)
  const control=new AbortController()
  const deps={web:false,localFetch:async()=>{
    control.abort()
    return new Response(content,{headers:{'content-type':'application/octet-stream'}})
  }}
  await assert.rejects(lookFile('skin-a',{deps,files,signal:control.signal}),{name:'AbortError'})
})
