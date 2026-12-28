import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {promises as fs} from 'node:fs'
import {createServer} from 'node:http'
import {mkdir,mkdtemp,readFile,readdir,rm,symlink,utimes,writeFile} from 'node:fs/promises'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {projectMiddleware} from '../../services/projects.mjs'
import {projectStore} from '../../src/app/project-catalog.js'
import {recordLimit,marksId,patchRecord} from '../../src/platform/library-file.js'
import {browserLibrary,httpLibrary} from '../../src/platform/web/library.js'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const mesh=Uint8Array.from({length:64},(_,i)=>i)
const record=(extra={})=>({format:1,kind:'hair',id:randomUUID(),name:'Bob',updated:5,color:'#49382a',groom:{cut:'bob'},...extra})
const json=value=>Buffer.from(JSON.stringify(value))

// The real client against the real server, on a folder of its own.
async function server(t){
  const root=await mkdtemp(join(tmpdir(),'humanoit-disk-library-'))
  const projects=join(root,'Projects')
  const http=createServer(projectMiddleware(projects))
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{http.close();await rm(root,{recursive:true,force:true})})
  const origin='http://127.0.0.1:'+http.address().port
  const request=globalThis.fetch
  t.mock.method(globalThis,'fetch',(path,options)=>
    request(origin+path.slice('/api/humanoit/projects'.length),{...options,headers:{...options.headers,Origin:origin}}))
  const send=(query,{bytes,headers}={})=>request(origin+'/library'+query,{method:bytes?'POST':'GET',body:bytes,
    headers:{'X-Humanoit':'projects',Origin:origin,...bytes&&{'Content-Type':'application/octet-stream'},...headers}})
  const at=(...parts)=>join(projects,'Library',...parts)
  return {
    library:projectStore.library,root,projects,send,at,origin,request,
    async put(parts,bytes){
      await mkdir(at(...parts.slice(0,-1)),{recursive:true})
      await writeFile(at(...parts),bytes)
    },
    get:async parts=>new Uint8Array(await readFile(at(...parts)))
  }
}

// A File System Access folder. A new handle is an empty file until close.
function directory(name='Projects'){
  const children=new Map()
  const missing=()=>{throw new DOMException('Missing','NotFoundError')}
  function file(name){
    const handle={kind:'file',name,bytes:new Uint8Array(),
      getFile:async()=>new File([handle.bytes],name),
      async createWritable(){
        let staged
        return {
          async write(bytes){
            if(root.full)throw new DOMException('Full','QuotaExceededError')
            staged=bytes
          },
          close:async()=>{handle.bytes=new Uint8Array(staged)},
          abort:async()=>{}
        }
      }}
    return handle
  }
  function folder(name){
    const entries=new Map()
    const child=(make)=>async(name,{create}={})=>{
      if(!entries.has(name)){
        if(!create)missing()
        entries.set(name,make(name))
      }
      return entries.get(name)
    }
    return {kind:'directory',name,entries,
      getDirectoryHandle:child(folder),getFileHandle:child(file),
      async removeEntry(name){if(!entries.delete(name))missing()},
      async *values(){yield* entries.values()},
      async *keys(){yield* entries.keys()}}
  }
  const root=folder(name)
  return root
}
async function browser(){
  const root=directory()
  const walk=async(parts,create)=>{
    let dir=root
    for(const part of parts)dir=await dir.getDirectoryHandle(part,{create})
    return dir
  }
  const at=['Library']
  return {
    library:browserLibrary(root),root,
    async put(parts,bytes){
      const dir=await walk([...at,...parts.slice(0,-1)],true)
      ;(await dir.getFileHandle(parts.at(-1),{create:true})).bytes=new Uint8Array(bytes)
    },
    async get(parts){
      const dir=await walk([...at,...parts.slice(0,-1)])
      return (await dir.getFileHandle(parts.at(-1))).bytes
    }
  }
}

for(const [adapter,open] of [['local server',server],['browser folder',browser]]){
  test(adapter+': interrupted, empty and damaged files are repaired, never trusted',async t=>{
    const {library,put,get}=await open(t)
    const item={id:sha(mesh),name:'Bob.hair'},row=record({item})
    assert.deepEqual(await library.list('hair'),{records:[],removed:[]})
    await assert.rejects(library.create('hair',row),{missing:'asset',status:409})
    await assert.rejects(library.saveAsset(item.id,mesh.slice(1)))
    await library.saveAsset(item.id,mesh)
    // Stopped between the data and the record.
    assert.deepEqual((await library.list('hair')).records,[])
    await library.create('hair',row)
    await library.create('hair',row)
    assert.deepEqual((await library.list('hair')).records,[row])
    await assert.rejects(library.create('hair',{...row,name:'Other'}),{status:409})
    for(const damaged of [new Uint8Array(),mesh.slice(3)]){
      await put(['assets',item.id],damaged)
      await assert.rejects(library.readAsset(item.id),{status:409})
      await assert.rejects(library.create('hair',record({item})),{missing:'asset'})
      await library.saveAsset(item.id,mesh)
      assert.deepEqual(new Uint8Array(await library.readAsset(item.id)),mesh)
    }
    const other=record()
    await put(['hair',other.id+'.json'],new Uint8Array())
    assert.equal((await library.list('hair')).records.length,1)
    await library.create('hair',other)
    assert.equal((await library.list('hair')).records.length,2)
    assert.deepEqual(JSON.parse(Buffer.from(await get(['hair',other.id+'.json']))),other)
  })

  test(adapter+': damaged and newer records stay as they are beside working ones',async t=>{
    const {library,put,get}=await open(t)
    const good=record({catalog:'Mine',later:{kept:[1,2]}}),broken=record(),newer=record({format:2})
    await library.create('hair',good)
    await put(['hair',broken.id+'.json'],Buffer.from('{"format":1,'))
    await put(['hair',newer.id+'.json'],json(newer))
    await put(['hair','notes.txt'],Buffer.from('keep'))
    assert.deepEqual((await library.list('hair')).records,[good])
    assert.deepEqual(new Uint8Array(await get(['hair',newer.id+'.json'])),new Uint8Array(json(newer)))
    assert.equal(Buffer.from(await get(['hair',broken.id+'.json'])).toString(),'{"format":1,')
    await assert.rejects(library.create('hair',{...newer,format:1}),{status:409})
    assert.deepEqual(new Uint8Array(await get(['hair',newer.id+'.json'])),new Uint8Array(json(newer)))
  })

  test(adapter+': removal marks first, keeps a copy and wins over any later write',async t=>{
    const {library,put,get}=await open(t)
    const row=record(),never=record()
    await library.create('hair',row)
    await library.remove('hair',row.id)
    await library.remove('hair',row.id)
    await library.remove('hair',never.id)
    const listed=await library.list('hair')
    assert.deepEqual(listed.records,[])
    assert.deepEqual(listed.removed.sort(),[row.id,never.id].sort())
    assert.deepEqual(JSON.parse(Buffer.from(await get(['hair','removed',row.id+'.json']))),row)
    for(const gone of [row,never])await assert.rejects(library.create('hair',gone),{status:410})
    // A record which another writer left beside its marker stays hidden.
    await put(['hair',row.id+'.json'],json(row))
    assert.deepEqual((await library.list('hair')).records,[])
  })
}

test('a patch changes the allowed fields and nothing else',()=>{
  const row=record({type:'men',later:{kept:1}})
  const patched=patchRecord(row,{catalog:'  Short  ',type:null})
  const {type,...rest}=row
  assert.deepEqual(patched,{...rest,catalog:'Short'})
  assert.equal(row.type,'men')
  for(const patch of [{},null,[],{name:'Other'},{updated:9},{catalog:''},{catalog:'   '},{catalog:'x'.repeat(65)},{catalog:7},
    {type:''},{type:'other'},{constructor:null},JSON.parse('{"__proto__":null}')])
    assert.throws(()=>patchRecord(row,patch),{status:400},JSON.stringify(patch))

  const marks={format:1,kind:'marks',id:marksId,name:'Marks',updated:0,later:2,
    marks:{'preset:bob':{catalog:'Short',later:3},'package:a.b':{type:'men'}}}
  assert.deepEqual(patchRecord(marks,{marks:{'preset:bob':{catalog:'',type:''},'package:a.b':{type:null},
    'brows:x-1':{catalog:' Mine ',type:'women'}}}),
    {...marks,marks:{'preset:bob':{catalog:'',type:'',later:3},'brows:x-1':{catalog:'Mine',type:'women'}}})
  for(const patch of [{},{marks:{}},{marks:null},{catalog:'x'},{marks:{'preset:bob':{type:'men'}},name:'x'},
    {marks:{bob:{type:'men'}}},{marks:{'Preset:bob':{type:'men'}}},{marks:{['preset:'+'x'.repeat(129)]:{type:'men'}}},
    {marks:{'preset:bob':null}},{marks:{'preset:bob':{}}},{marks:{'preset:bob':{type:'other'}}},{marks:{'preset:bob':{name:'x'}}}])
    assert.throws(()=>patchRecord(marks,patch),{status:400},JSON.stringify(patch))
})

for(const [adapter,open] of [['local server',server],['browser folder',browser]]){
  test(adapter+': a change keeps the rest of the record and survives a repeated create',async t=>{
    const {library,put,get}=await open(t)
    const row=record({later:{kept:true}})
    await library.create('hair',row)
    for(let i=0;i<2;i++)await library.update('hair',row.id,{catalog:'Short',type:'men'})
    assert.deepEqual((await library.list('hair')).records,[{...row,catalog:'Short',type:'men'}])
    await library.create('hair',row)
    assert.deepEqual((await library.list('hair')).records,[{...row,catalog:'Short',type:'men'}])
    await assert.rejects(library.create('hair',{...row,name:'Other'}),{status:409})
    await library.update('hair',row.id,{catalog:null,type:null})
    assert.deepEqual((await library.list('hair')).records,[row])
    await assert.rejects(library.update('hair',row.id,{name:'Other'}),{status:400})

    await assert.rejects(library.update('hair',randomUUID(),{type:'men'}),{status:404,missing:'record'})
    const damaged=record(),newer=record({format:2}),gone=record()
    await put(['hair',damaged.id+'.json'],Buffer.from('{'))
    await assert.rejects(library.update('hair',damaged.id,{type:'men'}),{status:404,missing:'record'})
    await put(['hair',newer.id+'.json'],json(newer))
    await assert.rejects(library.update('hair',newer.id,{type:'men'}),{status:409})
    assert.deepEqual(new Uint8Array(await get(['hair',newer.id+'.json'])),new Uint8Array(json(newer)))
    await library.create('hair',gone)
    await library.remove('hair',gone.id)
    await assert.rejects(library.update('hair',gone.id,{type:'men'}),{status:410})
    assert(!(await library.list('hair')).records.some(found=>found.id===gone.id))
  })

  test(adapter+': marks begin with the first change and are never created or removed',async t=>{
    const {library,put}=await open(t)
    const empty={format:1,kind:'marks',id:marksId,name:'Marks',updated:0,marks:{}}
    assert.deepEqual((await library.list('marks')).records,[])
    await assert.rejects(library.create('marks',empty))
    await assert.rejects(library.remove('marks',marksId))
    await assert.rejects(library.update('marks',randomUUID(),{marks:{'preset:bob':{type:'men'}}}))
    assert.deepEqual((await library.list('marks')).records,[])
    await library.update('marks',marksId,{marks:{'preset:bob':{type:'men'}}})
    await library.update('marks',marksId,{marks:{'preset:bob':{catalog:''}}})
    assert.deepEqual((await library.list('marks')).records,[{...empty,marks:{'preset:bob':{type:'men',catalog:''}}}])
    for(const damaged of ['{','{"format":1,"kind":"marks","id":"'+marksId+'","name":"Marks","updated":0}']){
      await put(['marks',marksId+'.json'],Buffer.from(damaged))
      await library.update('marks',marksId,{marks:{'preset:bun':{type:''}}})
      assert.deepEqual((await library.list('marks')).records,[{...empty,marks:{'preset:bun':{type:''}}}])
    }
  })
}

const preset=(extra={})=>({format:1,kind:'presets',id:randomUUID(),name:'Thick',updated:5,style:'preset:bob',
  look:{width:120},...extra})

const thumb='data:image/jpeg;base64,AAAA'
const bare=({look,...row})=>row

test('a patch of a preset takes its name, and nothing else',()=>{
  const row=preset({later:1,look:{width:120,color:null}})
  assert.deepEqual(patchRecord(row,{name:'  Wide  '}),{...row,name:'Wide'})
  for(const patch of [{},null,[],{name:null},{name:''},{name:'  '},{name:'x'.repeat(65)},{name:7},{look:{width:90}},
    {thumb},{color:'#112233'},{style:'preset:silk'},{updated:9},{catalog:'Short'},{name:'x',look:{width:90}}])
    assert.throws(()=>patchRecord(row,patch),{status:400},JSON.stringify(patch))
})

for(const [adapter,open] of [['local server',server],['browser folder',browser]]){
  test(adapter+': presets are created, repeated, changed and removed like hairstyles',async t=>{
    const {library,put,get}=await open(t)
    assert.deepEqual(await library.list('presets'),{records:[],removed:[]})
    const row=preset(),own=preset({style:randomUUID(),later:{kept:true}})
    for(const record of [row,row,own])await library.create('presets',record)
    await assert.rejects(library.create('presets',{...row,name:'Other'}),{status:409})
    await library.update('presets',row.id,{name:'Wide'})
    // A list leaves the looks out, which are read one by one.
    const found=(await library.list('presets')).records
    assert.deepEqual(found.find(kept=>kept.id===row.id),bare({...row,name:'Wide'}))
    assert.deepEqual(found.find(kept=>kept.id===own.id),bare(own))
    assert.deepEqual(await library.read('presets',row.id),{...row,name:'Wide'})
    await assert.rejects(library.update('presets',row.id,{look:{width:90}}),{status:400})
    await assert.rejects(library.read('presets',randomUUID()),{status:404,message:'This preset is not in the library folder.'})
    await assert.rejects(library.update('presets',row.id,{style:'preset:silk'}),{status:400})
    await assert.rejects(library.update('presets',randomUUID(),{name:'X'}),
      {status:404,missing:'record',message:'This preset is not in the library folder.'})
    const newer=preset({format:2})
    await put(['presets',newer.id+'.json'],json(newer))
    await assert.rejects(library.update('presets',newer.id,{name:'X'}),{status:409})
    assert.deepEqual(new Uint8Array(await get(['presets',newer.id+'.json'])),new Uint8Array(json(newer)))
    await library.remove('presets',row.id)
    assert.deepEqual((await library.list('presets')).records,[bare(own)])
    for(const change of [()=>library.create('presets',row),()=>library.update('presets',row.id,{name:'X'}),
      ()=>library.read('presets',row.id)])
      await assert.rejects(change(),{status:410,message:'This preset was removed from the library.'})
    // A thumb or color which cannot be shown does not hide the preset.
    const odd=preset({thumb:'nothing',color:'red'})
    await put(['presets',odd.id+'.json'],json(odd))
    assert.deepEqual((await library.list('presets')).records.find(kept=>kept.id===odd.id),bare(odd))
    await library.remove('presets',odd.id)
    // A preset without a proper style or look is never listed.
    for(const damaged of [preset({style:'bob'}),preset({style:undefined}),preset({look:null}),preset({look:[]})]){
      await assert.rejects(library.create('presets',damaged))
      await put(['presets',damaged.id+'.json'],json(damaged))
    }
    assert.deepEqual((await library.list('presets')).records,[bare(own)])
  })
}

test('local server: only a preset is read by its ID',async t=>{
  const {library,send}=await server(t)
  const row=preset(),hair=record()
  await library.create('presets',row)
  await library.create('hair',hair)
  assert.deepEqual(await (await send('?kind=presets&id='+row.id)).json(),{record:row})
  for(const query of ['?kind=hair&id='+hair.id,'?kind=marks&id='+marksId,'?kind=presets&id=nothing','?kind=presets&id='])
    assert.equal((await send(query)).status,400,query)
})

test('a server without presets is named for every change of one, hairstyles are created as before',async()=>{
  const old=httpLibrary(async()=>{throw Object.assign(Error('Server says no.'),{status:400})},'Restart it.')
  for(const change of [()=>old.create('presets',preset()),()=>old.update('presets',randomUUID(),{name:'X'}),
    ()=>old.remove('presets',randomUUID())])await assert.rejects(change(),{status:400,message:'Restart it.'})
  await assert.rejects(old.list('presets'),{status:400,message:'Server says no.'})
  await assert.rejects(old.create('hair',record()),{status:400,message:'Server says no.'})
})

test('browser folder: a failed write leaves no empty marker or record behind',async()=>{
  const {library,root}=await browser()
  const row=record()
  await library.create('hair',row)
  root.full=true
  await assert.rejects(library.remove('hair',row.id),{status:507})
  await assert.rejects(library.create('hair',record()),{status:507})
  root.full=false
  assert.deepEqual(await library.list('hair'),{records:[row],removed:[]})
})

test('local server: only same-origin requests with safe names reach the library',async t=>{
  const {send,projects,at,library,origin,request}=await server(t)
  const id=randomUUID(),headers={'X-Humanoit':'projects'}
  assert.deepEqual(await (await send('?kind=hair')).json(),{records:[],removed:[]})
  await assert.rejects(readdir(projects),{code:'ENOENT'})
  assert.equal((await request(origin+'/library?kind=hair')).status,403)
  assert.equal((await send('?kind=hair',{headers:{Origin:'https://example.com'}})).status,403)
  assert.equal((await request(origin+'/library?kind=hair&id='+id,{method:'DELETE',headers:{...headers,Origin:origin}})).status,405)
  for(const query of ['?kind=other','?kind=..','?kind=hair&id='+id,'?asset=..%2Fx','?asset='+'A'.repeat(64),''])
    assert.equal((await send(query)).status,400,query)
  for(const bad of ['../../out','x'.repeat(36),''])
    assert.equal((await send('?kind=hair&id='+encodeURIComponent(bad),{bytes:json(record({id:bad}))})).status,400,bad)
  assert.equal((await send('?kind=hair&id='+id,{bytes:json(record())})).status,400)
  assert.equal((await send('?kind=hair&id='+id,{bytes:json(record({id})),headers:{'Content-Type':'text/plain'}})).status,400)
  assert.equal((await send('?asset='+sha(mesh),{bytes:mesh.slice(2)})).status,400)
  assert.equal((await send('?kind=hair&id='+id,{bytes:Buffer.alloc(recordLimit+1,32)})).status,413)
  await assert.rejects(readdir(projects),{code:'ENOENT'})
  await library.create('hair',record({id}))
  assert.deepEqual(await readdir(at('hair')),[id+'.json'])
  assert.deepEqual(await projectStore.list(),[])
})

// Two servers on one folder, as the local server and Companion are.
async function twoServers(t){
  const root=await mkdtemp(join(tmpdir(),'humanoit-shared-library-'))
  const projects=join(root,'Projects')
  t.after(()=>rm(root,{recursive:true,force:true}))
  const clients=[]
  for(let i=0;i<2;i++){
    const http=createServer(projectMiddleware(projects))
    await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve))
    t.after(()=>http.close())
    const origin='http://127.0.0.1:'+http.address().port
    clients.push(httpLibrary(async(query,bytes)=>{
      const response=await fetch(origin+'/library'+query,{method:bytes?'POST':'GET',body:bytes,
        headers:{'X-Humanoit':'projects',Origin:origin,...bytes&&{'Content-Type':'application/octet-stream'}}})
      if(!response.ok)throw Object.assign(Error((await response.json()).error),{status:response.status})
      return response
    }))
  }
  return {clients,at:(...parts)=>join(projects,'Library',...parts)}
}

test('two local servers: writes at once leave a whole record or none, and a removal wins',async t=>{
  const {clients:[one,two],at}=await twoServers(t)
  const kept=[],gone=[]
  for(let i=0;i<10;i++){
    const row=record()
    await Promise.all([one.create('hair',row),two.create('hair',row)])
    kept.push(row)
    const clash=record()
    const results=await Promise.allSettled([one.create('hair',clash),two.create('hair',{...clash,name:'Other'})])
    assert.deepEqual(results.map(result=>result.reason?.status??200).sort(),[200,409])
    kept.push(results[0].status==='fulfilled'?clash:{...clash,name:'Other'})
  }
  for(let i=0;i<40;i++){
    const row=record(),[first,second]=i%2?[one,two]:[two,one]
    const create=client=>client.create('hair',row),remove=client=>client.remove('hair',row.id)
    const [early,late]=i%4<2?[create,remove]:[remove,create]
    const running=early(first)
    await wait(i%5)
    for(const result of await Promise.allSettled([running,late(second)]))
      if(result.status==='rejected')assert.equal(result.reason.status,410)
    gone.push(row.id)
  }
  const listed=await one.list('hair'),byId=(a,b)=>a.id.localeCompare(b.id)
  assert.deepEqual(listed.records.sort(byId),kept.sort(byId))
  assert.deepEqual(listed.removed.sort(),gone.sort())
  assert.deepEqual((await readdir(at('hair'))).sort(),[...kept.map(row=>row.id+'.json'),'removed'].sort())
  assert.deepEqual((await readdir(at('hair','removed'))).sort(),gone.map(id=>id+'.json').sort())
})

// A waiter which found the lock stale can replace it in the middle of a change.
test('a change whose lock was replaced writes nothing and leaves the other lock',async t=>{
  const {clients:[one],at}=await twoServers(t)
  const row=record()
  await one.create('hair',row)
  const lock=at('hair','.'+row.id+'.lock')
  const takeOver=async()=>{
    await rm(lock)
    await writeFile(lock,'other')
  }
  const {writeFile:write,rename}=fs
  let step='write'
  t.mock.method(fs,'writeFile',async(path,...rest)=>{
    await write(path,...rest)
    if(step==='write'&&String(path).endsWith('.tmp'))await takeOver()
  })
  t.mock.method(fs,'rename',async(from,to)=>{
    await rename(from,to)
    if(step==='rename'&&to===at('hair',row.id+'.json'))await takeOver()
  })
  syncBuiltinESMExports()
  t.after(()=>{
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  await assert.rejects(one.update('hair',row.id,{catalog:'Short'}),{status:503,message:'The library is busy. Try again.'})
  assert.deepEqual((await one.list('hair')).records,[row])
  assert.equal(await readFile(lock,'utf8'),'other')
  await rm(lock)
  // Replaced after the record was written: the change is done, the lock stays.
  step='rename'
  await one.update('hair',row.id,{catalog:'Short'})
  assert.equal((await one.list('hair')).records[0].catalog,'Short')
  assert.equal(await readFile(lock,'utf8'),'other')
})

test('a removal between publishing a record and checking its marker wins',async t=>{
  const {clients:[one,two],at}=await twoServers(t)
  const row=record(),publish=fs.link
  t.mock.method(fs,'link',async(from,to)=>{
    await publish(from,to)
    if(to===at('hair',row.id+'.json'))await two.remove('hair',row.id)
  })
  syncBuiltinESMExports()
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  await assert.rejects(one.create('hair',row),{status:410})
  assert.deepEqual(await readdir(at('hair')),['removed'])
  assert.deepEqual(await readdir(at('hair','removed')),[row.id+'.json'])
  assert.deepEqual(await one.list('hair'),{records:[],removed:[row.id]})
})

test('two local servers: changes made at once are all kept and leave no lock',async t=>{
  const {clients,at}=await twoServers(t)
  const keys=Array.from({length:20},(_,i)=>'preset:cut'+i)
  await Promise.all(keys.map((key,i)=>clients[i%2].update('marks',marksId,{marks:{[key]:{type:'men'}}})))
  const [{marks}]=(await clients[0].list('marks')).records
  assert.deepEqual(Object.keys(marks).sort(),[...keys].sort())
  assert.deepEqual(await readdir(at('marks')),[marksId+'.json'])
})

test('two local servers: a removal wins over a change made at the same time',async t=>{
  const {clients:[one,two],at}=await twoServers(t)
  const gone=[]
  for(let i=0;i<40;i++){
    const row=record(),[first,second]=i%2?[one,two]:[two,one]
    await one.create('hair',row)
    const change=client=>client.update('hair',row.id,{type:'men'}),remove=client=>client.remove('hair',row.id)
    const [early,late]=i%4<2?[change,remove]:[remove,change]
    const running=early(first)
    await wait(i%5)
    for(const result of await Promise.allSettled([running,late(second)]))
      if(result.status==='rejected')assert.equal(result.reason.status,410)
    gone.push(row.id)
  }
  assert.deepEqual((await one.list('hair')).records,[])
  assert.deepEqual(await readdir(at('hair')),['removed'])
  assert.deepEqual((await readdir(at('hair','removed'))).sort(),gone.map(id=>id+'.json').sort())
})

test('a change waits for a held lock and takes over one left by a crash',async t=>{
  const {clients:[one],at}=await twoServers(t)
  const row=record()
  await one.create('hair',row)
  const lock=at('hair','.'+row.id+'.lock'),old=new Date(Date.now()-60000)
  await writeFile(lock,'')
  let done=false
  const waiting=one.update('hair',row.id,{type:'men'}).then(()=>{done=true})
  await wait(200)
  assert.equal(done,false)
  await rm(lock)
  await waiting
  // Also the guard of whoever was removing a stale lock when it crashed.
  for(const path of [lock,lock+'.break']){
    await writeFile(path,'')
    await utimes(path,old,old)
  }
  await one.update('hair',row.id,{type:'women'})
  assert.equal((await one.list('hair')).records[0].type,'women')
  assert.deepEqual(await readdir(at('hair')),[row.id+'.json'])
})

test('a server which cannot change records is named, a missing record is not mistaken for it',async()=>{
  const answer=(status,extra)=>httpLibrary(async()=>{throw Object.assign(Error('Server says no.'),{status,...extra})},'Restart it.')
  for(const status of [400,404])
    await assert.rejects(answer(status).update('hair',randomUUID(),{type:'men'}),{status,message:'Restart it.'})
  await assert.rejects(answer(404,{missing:'record'}).update('hair',randomUUID(),{type:'men'}),
    {status:404,message:'Server says no.'})
  await assert.rejects(answer(503).update('hair',randomUUID(),{type:'men'}),{status:503,message:'Server says no.'})
  await assert.rejects(answer(400).list('marks'),{status:400,message:'Server says no.'})
})

test('local server: a Projects folder which is a link is used',{skip:process.platform==='win32'},async t=>{
  const {library,root,projects}=await server(t)
  const target=join(root,'elsewhere'),row=record()
  await mkdir(target)
  await symlink(target,projects)
  await library.create('hair',row)
  assert.deepEqual((await library.list('hair')).records.map(found=>found.id),[row.id])
  assert.deepEqual(await readdir(join(target,'Library','hair')),[row.id+'.json'])
})

test('local server: links inside the library are refused',{skip:process.platform==='win32'},async t=>{
  const {library,root,at}=await server(t)
  const outside=join(root,'outside'),row=record()
  await mkdir(outside)
  for(const parts of [[],['hair'],['hair','removed']]){
    await rm(at(),{recursive:true,force:true})
    await mkdir(at(...parts.slice(0,-1),'..'),{recursive:true})
    if(parts.length)await mkdir(at(...parts.slice(0,-1)),{recursive:true})
    await symlink(outside,at(...parts))
    await assert.rejects(library.create('hair',row),{status:403},parts.join('/'))
    await assert.rejects(library.remove('hair',row.id),{status:403},parts.join('/'))
  }
  assert.deepEqual(await readdir(outside),[])
  await rm(at(),{recursive:true,force:true})
  await library.create('hair',record())
  await symlink(outside,at('assets'))
  await assert.rejects(library.saveAsset(sha(mesh),mesh),{status:403})
  await writeFile(join(outside,'record'),json(row))
  await symlink(join(outside,'record'),at('hair',row.id+'.json'))
  assert.equal((await library.list('hair')).records.length,1)
  assert.deepEqual(await readdir(outside),['record'])
})
