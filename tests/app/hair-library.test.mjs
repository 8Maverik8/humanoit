import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {companionServer} from '../../companion/main.mjs'
import {pairing} from '../../companion/pairing.mjs'
import {projectMiddleware} from '../../services/projects.mjs'
import {projectStore} from '../../src/app/project-catalog.js'
import * as hair from '../../src/app/hair-library.js'
import {listHairstyles,readHairLibrary,readHairMarks,saveHairstyle,migrateHairstyles,onHairLibraryProblem} from '../../src/app/hair-library.js'
import {createProjectStore} from '../../src/platform/web/project-store.js'
import {companionProjects} from '../../src/platform/web/companion-projects.js'
import {settings} from '../../src/hair-studio/curves.js'
import {fitDefaults} from '../../src/hair-studio/import.js'

// The browser database of the editor, only as far as the library uses it.
const db=new Map()
globalThis.IDBKeyRange={bound:(lo,hi)=>({lo,hi})}
globalThis.indexedDB={
  open(){
    const q={result:{transaction:([table])=>{
      assert.equal(table,'assets')
      const t={objectStore:()=>({
        getAll:({lo,hi})=>({result:[...db].filter(([key])=>key>=lo&&key<=hi).map(([,value])=>structuredClone(value))}),
        get:key=>{
          const found={result:structuredClone(db.get(key))}
          queueMicrotask(()=>found.onsuccess?.())
          return found
        },
        put:(value,key)=>{db.set(key,structuredClone(value));return {}},
        add:(value,key)=>{assert(!db.has(key));db.set(key,structuredClone(value));return {}},
        delete:key=>{db.delete(key);return {}}
      })}
      // After the answers of the requests made in the transaction.
      queueMicrotask(()=>queueMicrotask(()=>t.oncomplete()))
      return t
    }}}
    queueMicrotask(()=>q.onsuccess())
    return q
  }
}
const storage=new Map()
globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value))}

// A change names the folder of what it was made from. Most tests make it from
// the folder which is open, the folder tests from the one which was.
const open=()=>projectStore.id??null
const removeHairstyle=(id,folder=open())=>hair.removeHairstyle(id,folder)
const updateHairstyle=(id,change,folder=open())=>hair.updateHairstyle(id,change,folder)
const updateMarks=(changes,folder=open())=>hair.updateMarks(changes,folder)
const readMarks=async()=>(await readHairLibrary()).marks

const messages=[]
onHairLibraryProblem(message=>messages.push(message))
const reset=()=>{db.clear();storage.clear();messages.length=0}
const stored=()=>[...db.keys()].filter(key=>key.startsWith('hair:')).sort()

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const mesh=Uint8Array.from({length:96},(_,i)=>i*3)
const item={id:sha(mesh),name:'Wig.hair',triangles:1}
const wig=()=>({name:'Wig',thumb:'data:wig',color:'#49382a',item,
  groom:{...settings('custom'),fit:fitDefaults,pending:false,density:1}})
const bob=()=>({name:'Bob',thumb:'data:bob',color:'#112233',groom:settings('bob')})
function seed(extra){
  const row={id:randomUUID(),updated:10,...bob(),...extra}
  db.set('hair:'+row.id,row)
  return row
}

// Put a web or Companion store where the running editor looks for one.
const local=projectStore.library
function use(t,store){
  for(const key of ['library','id','projectsName','authorize'])Object.defineProperty(projectStore,key,
    {configurable:true,get:()=>typeof store[key]==='function'?store[key].bind(store):store[key]})
  t.after(()=>{
    for(const key of ['id','projectsName','authorize'])delete projectStore[key]
    Object.defineProperty(projectStore,'library',{configurable:true,writable:true,enumerable:true,value:local})
  })
}

async function temporary(t){
  const root=await mkdtemp(join(tmpdir(),'humanoit-hair-library-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  return root
}
// The editor's own store on the local server, with a switch for failures.
async function localServer(t){
  const folder=join(await temporary(t),'Projects')
  const server=createServer(projectMiddleware(folder))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const request=globalThis.fetch
  const disk={folder,fault:null}
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    const url=origin+path.slice('/api/humanoit/projects'.length)
    const send=()=>request(url,{...options,headers:{...options.headers,Origin:origin}})
    return await disk.fault?.(url,options,send)??send()
  })
  return disk
}

async function companionStore(t){
  const folder=join(await temporary(t),'Shared')
  const saved={...process.env}
  process.env.HUMANOIT_PROJECTS=folder
  process.env.HUMANOIT_HOME=join(folder,'..','Home')
  const grants=pairing(),server=companionServer({origins:['https://editor.test'],port:0,grants})
  for(const key of ['HUMANOIT_HOME','HUMANOIT_PROJECTS']){
    if(saved[key]===undefined)delete process.env[key]
    else process.env[key]=saved[key]
  }
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const authorization='Bearer '+grants.approve(grants.begin('https://editor.test'))
  const request=(path,{headers,...options})=>fetch('http://127.0.0.1:'+server.address().port+path,
    {...options,headers:{...headers,origin:'https://editor.test',authorization}})
  const id='companion-0123456789abcdef'
  const companion={folder,online:true}
  const entry={id,projects:{name:'Companion Projects'},files:companionProjects(id,request)}
  companion.open=()=>createProjectStore({remote:()=>companion.online?entry:null,notify(){},storage:async()=>undefined})
  return companion
}

// A File System Access folder with permission which can be taken away.
function directory(name='Projects'){
  const missing=()=>{throw new DOMException('Missing','NotFoundError')}
  function file(name){
    const handle={kind:'file',name,bytes:new Uint8Array(),
      getFile:async()=>new File([handle.bytes],name),
      async createWritable(){
        let staged
        return {write:async bytes=>{staged=bytes},close:async()=>{handle.bytes=new Uint8Array(staged)},abort:async()=>{}}
      }}
    return handle
  }
  function folder(name){
    const entries=new Map()
    const child=make=>async(name,{create}={})=>{
      if(!entries.has(name)){
        if(!create)missing()
        entries.set(name,make(name))
      }
      return entries.get(name)
    }
    return {kind:'directory',name,entries,getDirectoryHandle:child(folder),getFileHandle:child(file),
      async removeEntry(name){if(!entries.delete(name))missing()},
      async *values(){yield* entries.values()},
      async *keys(){yield* entries.keys()}}
  }
  const root=folder(name)
  root.permission='granted'
  root.queryPermission=async()=>root.permission
  root.requestPermission=async()=>root.permission=root.grant?'granted':'denied'
  root.isSameEntry=async other=>other===root
  return root
}
function folderStore(dir,pick){
  const records=new Map(dir?[['workspace',{id:'first',projects:dir}]]:[])
  return createProjectStore({notify(){},pick:async()=>pick.next,
    storage:async run=>run({get:key=>records.get(key),put:(value,key)=>records.set(key,value),delete:key=>records.delete(key)})})
}

const adapters={
  'local server':async t=>{await localServer(t);return async()=>{}},
  'Companion':async t=>{
    const companion=await companionStore(t)
    use(t,await companion.open())
    return async()=>use(t,await companion.open())
  },
  'browser folder':async t=>{
    const dir=directory()
    use(t,await folderStore(dir))
    return async()=>use(t,await folderStore(dir))
  }
}
for(const [adapter,open] of Object.entries(adapters)){
  test(adapter+': a saved hairstyle outlives the browser database',async t=>{
    reset()
    const reopen=await open(t)
    db.set(item.id,mesh)
    const saved=await saveHairstyle(wig())
    assert.deepEqual(stored(),[])
    db.clear()
    await reopen()
    const [row,...others]=await listHairstyles()
    assert.deepEqual([row.id,row.name,others.length],[saved.id,'Wig',0])
    assert(!db.has(item.id))
    const style=await row.load(new AbortController().signal)
    assert.deepEqual(new Uint8Array(db.get(item.id)),mesh)
    assert.deepEqual(style,{id:saved.id,name:'Wig',groom:saved.groom??row.groom,color:'#49382a',item})
    await removeHairstyle(row.id)
    assert.deepEqual(await listHairstyles(),[])
    assert.deepEqual(messages,[])
  })
}

test('a refused disk fails the save, writes nothing to the browser and is reported once',async t=>{
  reset()
  const disk=await localServer(t),kept=seed()
  await listHairstyles()
  db.set(item.id,mesh)
  for(const [status,expected] of [[500,/Full or broken/],[507,/Full or broken/],[404,/Restart the Humanoit server/]]){
    disk.fault=()=>Response.json({error:'Full or broken '+status},{status})
    messages.length=0
    await assert.rejects(saveHairstyle(wig()),expected)
    assert.deepEqual(stored(),['hair:'+kept.id])
    assert.deepEqual((await listHairstyles()).map(row=>row.id),[kept.id])
    await listHairstyles()
    await migrateHairstyles()
    assert.equal(messages.length,1,String(status))
  }
  await assert.rejects(removeHairstyle(kept.id))
  assert.deepEqual(stored(),['hair:'+kept.id])
})

// The hair panel draws what it has after one turn of the event loop.
test('an unreachable server does not delay the browser hairstyles',async t=>{
  reset()
  const disk=await localServer(t),kept=seed()
  await listHairstyles()
  disk.fault=()=>{throw TypeError('fetch failed')}
  let rows
  const listing=listHairstyles().then(found=>{rows=found})
  await new Promise(setImmediate)
  assert.deepEqual(rows?.map(row=>row.id),[kept.id])
  await listing
})

test('a dropped connection is retried once with the same ID',async t=>{
  reset()
  const disk=await localServer(t)
  let drops=1
  disk.fault=async(url,options,send)=>{
    if(options.method!=='POST'||!drops)return
    drops--
    // The server wrote the record but the answer was lost.
    await send()
    throw TypeError('fetch failed')
  }
  const saved=await saveHairstyle(bob())
  assert.deepEqual(await readdir(join(disk.folder,'Library','hair')),[saved.id+'.json'])
  assert.deepEqual(stored(),[])
})

test('a Companion library which went away refuses saves, a computer without one keeps the browser',async t=>{
  reset()
  const companion=await companionStore(t)
  companion.online=false
  use(t,await companion.open())
  const before=await saveHairstyle(bob())
  assert.deepEqual(stored(),['hair:'+before.id])
  companion.online=true
  assert.equal((await listHairstyles()).length,1)
  companion.online=false
  await assert.rejects(saveHairstyle(bob()),/Reconnect Humanoit Companion/)
  await assert.rejects(removeHairstyle(before.id),/Reconnect Humanoit Companion/)
  assert.deepEqual(stored(),['hair:'+before.id])
  assert.deepEqual((await listHairstyles()).map(row=>row.id),[before.id])
})

test('a folder without access asks first and never writes to the browser',async t=>{
  reset()
  const dir=directory()
  dir.permission='prompt'
  use(t,await folderStore(dir))
  await assert.rejects(saveHairstyle(bob()),/Allow read and write access/)
  assert.deepEqual(stored(),[])
  dir.grant=true
  const saved=await saveHairstyle(bob())
  assert.deepEqual(stored(),[])
  assert.deepEqual((await listHairstyles()).map(row=>row.id),[saved.id])
})

test('browser hairstyles are copied once, stay in the browser and do not block each other',async t=>{
  reset()
  const disk=await localServer(t)
  db.set(item.id,mesh)
  const plain=seed(),worn=seed({...wig(),later:'kept'}),retired=seed({groom:{...settings('bob'),cut:'Hair_S_Casual'}})
  const lost=seed({...wig(),item:{...item,id:'0'.repeat(64)}})
  const sources=new Map(db)
  await migrateHairstyles()
  await Promise.all([migrateHairstyles(),migrateHairstyles()])
  const names=await readdir(join(disk.folder,'Library','hair'))
  assert.deepEqual(names.sort(),[plain,worn,retired].map(row=>row.id+'.json').sort())
  const copy=JSON.parse(await readFile(join(disk.folder,'Library','hair',worn.id+'.json'),'utf8'))
  assert.deepEqual(copy,{format:1,kind:'hair',...worn})
  assert.deepEqual(new Uint8Array(await readFile(join(disk.folder,'Library','assets',item.id))),mesh)
  assert.deepEqual(db,sources)
  assert.equal((await listHairstyles()).length,4)
  // One summary per run: the first, and the one shared by the two later calls.
  assert(messages.length&&messages.every(message=>/Could not copy 1 saved hairstyle.*Missing source file/.test(message)),messages[0])
  assert(lost)
})

test('an unusable recipe on disk does not hide the browser copy of the same hairstyle',async t=>{
  reset()
  await localServer(t)
  const row=seed()
  await projectStore.library.create('hair',{format:1,kind:'hair',...row,groom:{cut:'unknown'}})
  const [listed,...others]=await listHairstyles()
  assert.deepEqual([listed,others],[row,[]])
})

test('a removed hairstyle does not come back, whether it was copied before or not',async t=>{
  reset()
  const disk=await localServer(t)
  const first=seed(),second=seed()
  await removeHairstyle(first.id)
  db.set('hair:'+first.id,first)
  await migrateHairstyles()
  await removeHairstyle(second.id)
  db.set('hair:'+second.id,second)
  await migrateHairstyles()
  assert.deepEqual(await readdir(join(disk.folder,'Library','hair')),['removed'])
  assert.deepEqual(await listHairstyles(),[])
  assert.deepEqual(messages,[])
})

test('a listed hairstyle is not reported removed after its folder was disconnected',async t=>{
  reset()
  const dir=directory()
  const store=await folderStore(dir)
  use(t,store)
  const saved=await saveHairstyle(bob())
  const copy=seed({id:saved.id})
  const {folder}=await readHairLibrary()
  await store.forget()
  await assert.rejects(removeHairstyle(saved.id,folder),/folder changed/)
  assert.deepEqual(stored(),['hair:'+copy.id])
  // Listed again without a folder, the browser copy can be removed.
  await listHairstyles()
  await removeHairstyle(saved.id)
  assert.deepEqual(stored(),[])
})

test('a recipe of several megabytes is saved, and copied from the browser',async t=>{
  reset()
  const disk=await localServer(t)
  const hits=Array.from({length:64},(_,i)=>[i,.5])
  const groom={...settings('bob'),edits:Array.from({length:6000},()=>({op:'Comb',t:.5,delta:[.001,.001,.001],hits}))}
  assert(JSON.stringify(groom).length>2.5e6)
  const saved=await saveHairstyle({...bob(),groom}),old=seed({groom})
  await migrateHairstyles()
  assert.deepEqual((await readdir(join(disk.folder,'Library','hair'))).sort(),[saved.id,old.id].map(id=>id+'.json').sort())
  assert.equal((await listHairstyles()).length,2)
  assert.deepEqual(messages,[])
})

test('a changed folder refuses saves and removals and is left alone',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  use(t,store)
  const saved=await saveHairstyle(bob())
  const {folder}=await readHairLibrary()
  await store.choose()
  await assert.rejects(removeHairstyle(saved.id,folder),/folder changed/)
  assert.equal(other.entries.size,0)
  await store.forget()
  pick.next=first
  await store.choose()
  // The choice changes while the data of a save is being written.
  db.set(item.id,mesh)
  const library=store.library
  const change={...library,state:'ready',async saveAsset(...args){
    await library.saveAsset(...args)
    pick.next=other
    await store.choose()
  }}
  use(t,{library:change,get id(){return store.id}})
  await assert.rejects(saveHairstyle(wig()),{status:409})
  assert.equal(other.entries.size,0)
  assert.deepEqual(stored(),[])
})

// The editor's folder store, whose lists can be made to fail.
function failingLists(t,store){
  const disk={fault:null}
  const real=store.library
  const library={...real,async list(kind){
    await disk.fault?.()
    return real.list(kind)
  }}
  Object.defineProperty(library,'state',{get:()=>real.state})
  use(t,{library,get id(){return store.id}})
  return disk
}
const files=dir=>[...dir.entries.get('Library').entries.get('hair').entries.keys()].sort()

test('a late failure of the previous folder is not reported and does not unguard the new one',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  const disk=failingLists(t,store)
  seed()
  let fail
  const late=new Promise((resolve,reject)=>{fail=reject})
  disk.fault=()=>late
  const slow=[listHairstyles(),migrateHairstyles()]
  await new Promise(setImmediate)
  disk.fault=null
  await store.choose()
  const saved=await saveHairstyle(bob())
  const copy=seed({id:saved.id})
  const {folder}=await readHairLibrary()
  fail(Error('The Projects folder changed.'))
  await Promise.all(slow)
  assert.deepEqual(messages,[])
  await store.forget()
  pick.next=first
  await store.choose()
  await assert.rejects(removeHairstyle(saved.id,folder),/folder changed/)
  assert.equal(first.entries.size,0)
  assert.deepEqual(files(other),[saved.id+'.json'])
  assert(stored().includes('hair:'+copy.id))
})

test('a hairstyle saved after a failed list is not removed from another folder',async t=>{
  reset()
  const first=directory(),other=directory('Other')
  const store=await folderStore(first,{next:other})
  const disk=failingLists(t,store)
  disk.fault=()=>{throw Error('Broken disk.')}
  await listHairstyles()
  assert.equal(messages.length,1)
  const saved=await saveHairstyle(bob())
  const copy=seed({id:saved.id})
  const {folder,read}=await readHairLibrary()
  assert.equal(read,false)
  await store.choose()
  await assert.rejects(removeHairstyle(saved.id,folder),/folder changed/)
  assert.equal(other.entries.size,0)
  assert.deepEqual(files(first),[saved.id+'.json'])
  assert.deepEqual(stored(),['hair:'+copy.id])
})

const labels=row=>({catalog:row.catalog,type:row.type})
for(const [adapter,open] of Object.entries(adapters)){
  test(adapter+': catalog and type are saved, changed and read back',async t=>{
    reset()
    const reopen=await open(t)
    const saved=await saveHairstyle({...bob(),catalog:'  Short  ',type:'men'})
    assert.deepEqual(labels(saved),{catalog:'Short',type:'men'})
    const plain=await saveHairstyle({...bob(),catalog:'',type:''})
    assert(!('catalog' in plain)&&!('type' in plain))
    await reopen()
    // The panel reads the marks before it can change them.
    assert.deepEqual(await readMarks(),{})
    await updateHairstyle(saved.id,{catalog:'Long',type:undefined})
    await updateHairstyle(plain.id,{type:'women'})
    await updateMarks({'preset:bob':{catalog:'',type:''},'package:a':{catalog:'Long'},'preset:bun':{}})
    const rows=new Map((await listHairstyles()).map(row=>[row.id,row]))
    assert.deepEqual(labels(rows.get(saved.id)),{catalog:'Long',type:'men'})
    assert.deepEqual(labels(rows.get(plain.id)),{catalog:undefined,type:'women'})
    assert.equal(rows.get(saved.id).updated,saved.updated)
    assert.deepEqual(Object.keys(await rows.get(saved.id).load()),['id','name','groom','color','item'])
    assert.deepEqual(await readMarks(),{'preset:bob':{catalog:'',type:''},'package:a':{catalog:'Long'}})
    await updateHairstyle(saved.id,{catalog:null,type:null})
    await updateMarks({'preset:bob':{catalog:null,type:null}})
    assert.deepEqual(labels((await listHairstyles()).find(row=>row.id===saved.id)),{catalog:undefined,type:undefined})
    assert.deepEqual(await readMarks(),{'package:a':{catalog:'Long'}})
    assert.deepEqual(messages,[])
  })
}

test('a malformed catalog or type is ignored and hides nothing',async t=>{
  reset()
  await localServer(t)
  const bad={catalog:7,type:'other'}
  const local=seed(bad),disk=seed(bad)
  await projectStore.library.create('hair',{format:1,kind:'hair',...disk})
  const rows=await listHairstyles()
  assert.deepEqual(rows.map(row=>row.id).sort(),[local.id,disk.id].sort())
  assert(rows.every(row=>!('catalog' in row)&&!('type' in row)))
})

test('a change whose answer was lost is repeated',async t=>{
  reset()
  const disk=await localServer(t)
  const saved=await saveHairstyle(bob())
  let drops=0
  disk.fault=async(url,options,send)=>{
    if(options.method!=='POST'||!drops)return
    drops--
    await send()
    throw TypeError('fetch failed')
  }
  await readMarks()
  drops=1
  await updateHairstyle(saved.id,{catalog:'Short'})
  drops=1
  await updateMarks({'preset:bob':{type:'men'}})
  assert.equal(drops,0)
  assert.equal((await listHairstyles())[0].catalog,'Short')
  assert.deepEqual(await readMarks(),{'preset:bob':{type:'men'}})
})

test('a hairstyle not copied yet is copied, then changed, and its browser row is left alone',async t=>{
  reset()
  const disk=await localServer(t)
  const row=seed(),lost=seed({...wig(),item:{...item,id:'0'.repeat(64)}})
  await updateHairstyle(row.id,{catalog:'Short'})
  const copy=JSON.parse(await readFile(join(disk.folder,'Library','hair',row.id+'.json'),'utf8'))
  assert.equal(copy.catalog,'Short')
  await assert.rejects(updateHairstyle(lost.id,{catalog:'Short'}),/not in the library folder/)
  assert.deepEqual([db.get('hair:'+row.id),db.get('hair:'+lost.id)],[row,lost])
})

test('a change made while a hairstyle is being copied reports nothing',async t=>{
  reset()
  const disk=await localServer(t)
  const row=seed()
  disk.fault=async(url,options,send)=>{
    if(options.method!=='POST'||url.includes('patch=1'))return
    const answer=await send()
    await projectStore.library.update('hair',row.id,{catalog:'Short'})
    return answer
  }
  await migrateHairstyles()
  assert.deepEqual(messages,[])
  assert.equal((await listHairstyles())[0].catalog,'Short')
})

test('a server which cannot change records still lists hairstyles and says to restart it',async t=>{
  reset()
  const disk=await localServer(t)
  const saved=await saveHairstyle(bob())
  disk.fault=(url,options)=>{
    if(url.includes('kind=marks')||url.includes('patch=1'))
      return Response.json({error:'Choose a valid library entry.'},{status:400})
  }
  assert.deepEqual(await readMarks(),{})
  assert.deepEqual((await listHairstyles()).map(row=>row.id),[saved.id])
  await assert.rejects(updateHairstyle(saved.id,{type:'men'}),/Restart the Humanoit server/)
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}}),/Restart the Humanoit server/)
  assert.deepEqual(messages,[])
})

test('a failure to read marks is reported once, apart from the hairstyles',async t=>{
  reset()
  const disk=await localServer(t)
  disk.fault=url=>{if(url.includes('kind=marks'))return Response.json({error:'Broken marks.'},{status:500})}
  for(let i=0;i<2;i++){
    assert.deepEqual(await readMarks(),{})
    await listHairstyles()
  }
  assert.deepEqual(messages,['Could not read the hair library on disk. Broken marks.'])
})

test('the marks alone come with the folder they were asked of, and no styles',async t=>{
  reset()
  const first=directory(),pick={next:directory('Other')}
  const store=await folderStore(first,pick)
  use(t,store)
  await saveHairstyle(bob())
  seed()
  await updateMarks({'brows:default':{catalog:'Film'}},store.id)
  const marks={'brows:default':{catalog:'Film'}}
  const ready=await readHairMarks()
  assert.deepEqual(ready,{rows:[],marks,folder:store.id,read:true})
  await store.forget()
  assert.deepEqual(await readHairMarks(),{rows:[],marks:{},folder:null,read:true})
})

test('marks of a folder which was switched while they were read are not for writing',async t=>{
  reset()
  // The folder changes while the disk answers.
  const other={id:'first',library:{state:'ready',list:async()=>{
    other.id='second'
    return {records:[]}
  }}}
  use(t,other)
  const answer=await readHairMarks()
  assert.deepEqual([answer.folder,answer.read],['first',false])
})

test('a server older than marks has none of them',async t=>{
  reset()
  const disk=await localServer(t)
  disk.fault=url=>{if(url.includes('kind=marks'))return Response.json({error:'Choose a valid library entry.'},{status:400})}
  assert.deepEqual(await readHairMarks(),{rows:[],marks:{},folder:null,read:true})
  assert.deepEqual(messages,[])
})

// ---- presets

const look=width=>({color:'#112233',width})
const presets=async()=>(await hair.readPresets()).presets
const save=(name,style,width=120,folder=open(),extra)=>hair.savePreset({name,style,look:look(width),...extra},folder)
const removed=()=>Response.json({error:'Choose a valid library entry.'},{status:400})
const thumb='data:image/jpeg;base64,AAAA'

for(const [adapter,open] of Object.entries(adapters))
  test(adapter+': a preset is saved, changed and removed, and outlives the browser database',async t=>{
    reset()
    const reopen=await open(t)
    const saved=await save(' Thick ','preset:bob',120,undefined,{thumb,color:'#112233'})
    // Saving answers as a list does, without the look.
    const row={id:saved.id,style:'preset:bob',updated:saved.updated,name:'Thick',thumb,color:'#112233'}
    assert.deepEqual([saved.name,saved.style,saved.thumb,saved.color,saved.look],['Thick','preset:bob',thumb,'#112233',undefined])
    db.clear()
    storage.clear()
    await reopen()
    assert.deepEqual(await presets(),[row])
    // Nothing of a preset is kept in the browser.
    assert.deepEqual([...db.keys()],[])
    const {folder,read}=await hair.readPresets()
    assert.equal(read,true)
    assert.deepEqual(await hair.readPresetLook(row.id,folder),look(120))
    await hair.updatePreset(row.id,{name:'Wide'},folder)
    assert.deepEqual(await presets(),[{...row,name:'Wide'}])
    assert.deepEqual(await hair.readPresetLook(row.id,folder),look(120))
    await hair.removePreset(row.id,folder)
    assert.deepEqual(await presets(),[])
    await assert.rejects(hair.updatePreset(row.id,{name:'Back'},folder),/preset was removed/)
    await assert.rejects(hair.readPresetLook(row.id,folder),{status:410})
    assert.deepEqual(messages,[])
  })

test('presets come newest first, ties by ID, without a picture or color where none was taken',async t=>{
  reset()
  await localServer(t)
  let now=10
  t.mock.method(Date,'now',()=>now)
  const first=await save('First','preset:bob',120,undefined,{thumb:undefined,color:undefined}),second=await save('Second','preset:bob')
  now=20
  const last=await save('Last','preset:silk')
  assert.deepEqual((await presets()).map(row=>row.id),[last.id,...[first.id,second.id].sort((a,b)=>a.localeCompare(b))])
  assert.deepEqual(Object.keys(first).filter(key=>key==='thumb'||key==='color'),[])
})

test('a long name is saved cut to 64 characters',async t=>{
  reset()
  const disk=await localServer(t)
  const {id,name}=await save(' '+'n'.repeat(80),'preset:bob')
  const record=JSON.parse(await readFile(join(disk.folder,'Library','presets',id+'.json'),'utf8'))
  assert.deepEqual([name,record.name],['n'.repeat(64),'n'.repeat(64)])
})

test('a long name written by hand is cut, and the preset stays in the list',async t=>{
  reset()
  const disk=await localServer(t)
  const {id}=await save('Thick','preset:bob')
  const path=join(disk.folder,'Library','presets',id+'.json')
  const record=JSON.parse(await readFile(path,'utf8'))
  await writeFile(path,JSON.stringify({...record,name:'  '+'n'.repeat(80)+'  '}))
  assert.deepEqual((await presets()).map(row=>row.name),['n'.repeat(64)])
})

test('a look which nobody asked for is read without asking for the folder',async t=>{
  reset()
  const dir=directory()
  use(t,await folderStore(dir))
  const {id}=await save('Thick','preset:bob')
  dir.permission='prompt'
  dir.grant=true
  use(t,await folderStore(dir))
  let asked=0
  const request=dir.requestPermission
  dir.requestPermission=async()=>{asked++;return request()}
  await assert.rejects(hair.readPresetLook(id,open(),false))
  assert.equal(asked,0)
  assert.deepEqual(await hair.readPresetLook(id,open()),look(120))
  assert.equal(asked,1)
})

test('a preset whose answer was lost is saved once',async t=>{
  reset()
  const disk=await localServer(t)
  let drops=1
  disk.fault=async(url,options,send)=>{
    if(options.method!=='POST'||!drops)return
    drops--
    await send()
    throw TypeError('fetch failed')
  }
  const row=await save('Thick','preset:bob')
  assert.deepEqual(await readdir(join(disk.folder,'Library','presets')),[row.id+'.json'])
})

test('presets need the folder they were read from, and nothing goes to the browser',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  use(t,store)
  const row=await save('Thick','preset:bob')
  const {folder}=await hair.readPresets()
  await store.choose()
  for(const change of [()=>save('New','preset:bob',100,folder),()=>hair.updatePreset(row.id,{name:'X'},folder),
    ()=>hair.removePreset(row.id,folder),()=>hair.readPresetLook(row.id,folder)])
    await assert.rejects(change(),/folder changed/)
  assert.equal(other.entries.size,0)
  await store.forget()
  await assert.rejects(save('New','preset:bob'),{message:'Choose a Projects folder to save presets.'})
  assert.deepEqual([...db.keys()],[])
})

test('a locked library refuses presets',async t=>{
  reset()
  const companion=await companionStore(t)
  use(t,await companion.open())
  await listHairstyles()
  companion.online=false
  await assert.rejects(save('Thick','preset:bob'),/Reconnect Humanoit Companion/)
  assert.deepEqual([...db.keys()],[])
})

test('a removed hairstyle takes its presets, also those saved elsewhere meanwhile',async t=>{
  reset()
  await localServer(t)
  const style=await saveHairstyle(bob()),mine=await save('Mine',style.id),other=await save('Other','preset:bob')
  // Another tab saved one after this list was read.
  await presets()
  await projectStore.library.create('presets',{...mine,format:1,kind:'presets',look:look(120),id:randomUUID(),name:'Late'})
  await removeHairstyle(style.id)
  assert.deepEqual((await presets()).map(row=>row.id),[other.id])
})

test('presets which cannot be removed do not fail the removal of their hairstyle',async t=>{
  reset()
  const disk=await localServer(t)
  const style=await saveHairstyle(bob())
  await save('Mine',style.id)
  disk.fault=url=>{if(url.includes('kind=presets'))return Response.json({error:'Broken.'},{status:500})}
  await removeHairstyle(style.id)
  assert.deepEqual(await listHairstyles(),[])
})

test('a server without presets lists none and says to restart it',async t=>{
  reset()
  const disk=await localServer(t)
  const style=await saveHairstyle(bob())
  disk.fault=url=>{if(url.includes('kind=presets'))return removed()}
  assert.deepEqual([(await hair.readPresets()).presets,(await hair.readPresets()).read],[[],true])
  for(const change of [()=>save('Thick','preset:bob'),()=>hair.updatePreset(randomUUID(),{name:'X'},open()),
    ()=>hair.removePreset(randomUUID(),open())])await assert.rejects(change(),/Restart the Humanoit server/)
  await removeHairstyle(style.id)
  assert.deepEqual(await listHairstyles(),[])
  assert.deepEqual(messages,[])
})

test('a failure to read presets is reported once and leaves the library unread',async t=>{
  reset()
  const disk=await localServer(t)
  disk.fault=url=>{if(url.includes('kind=presets'))return Response.json({error:'Broken presets.'},{status:500})}
  for(let i=0;i<2;i++)assert.deepEqual([(await hair.readPresets()).read,(await readHairLibrary()).read],[false,true])
  assert.deepEqual(messages,['Could not read the hair library on disk. Broken presets.'])
  // One cause which fails every list is told once too.
  messages.length=0
  disk.fault=url=>{if(url.includes('/library?kind='))return Response.json({error:'Disk gone.'},{status:500})}
  for(let i=0;i<2;i++)await readHairLibrary()
  await readHairMarks()
  await hair.readPresets()
  assert.deepEqual(messages,['Could not read the hair library on disk. Disk gone.'])
  // Only the marks and presets are read again, and the failure comes back.
  const gone=disk.fault
  disk.fault=null
  await readHairMarks()
  await hair.readPresets()
  disk.fault=gone
  await readHairMarks()
  await hair.readPresets()
  assert.equal(messages.length,2)
})

test('the marks alone are unread from a locked library',async t=>{
  reset()
  const companion=await companionStore(t)
  use(t,await companion.open())
  await listHairstyles()
  companion.online=false
  const locked=await readHairMarks()
  assert.deepEqual([locked.rows,locked.marks,locked.read],[[],{},false])
})

test('a changed folder refuses changes of hairstyles and marks',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  use(t,store)
  const saved=await saveHairstyle(bob())
  const {folder}=await readHairLibrary()
  await store.choose()
  await assert.rejects(updateHairstyle(saved.id,{type:'men'},folder),/folder changed/)
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}},folder),/folder changed/)
  assert.equal(other.entries.size,0)
  await store.forget()
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}},folder),/folder changed/)
  pick.next=first
  await store.choose()
  // A folder chosen again has a new ID, so it is read again before a change.
  assert.deepEqual(await readMarks(),{})
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}},folder),/folder changed/)
  await updateMarks({'preset:bob':{type:'men'}})
  assert.deepEqual(await readMarks(),{'preset:bob':{type:'men'}})
})

test('the same hairstyle in two folders is changed only in the one it was read from',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  use(t,store)
  const saved=await saveHairstyle(bob())
  const before=await readHairLibrary()
  assert.equal(before.read,true)
  await store.choose()
  await store.library.create('hair',{format:1,kind:'hair',id:saved.id,updated:saved.updated,...bob()},store.id)
  await assert.rejects(updateHairstyle(saved.id,{type:'men'},before.folder),/folder changed/)
  await assert.rejects(removeHairstyle(saved.id,before.folder),/folder changed/)
  const after=await readHairLibrary()
  assert.notEqual(after.folder,before.folder)
  assert.deepEqual(after.rows.map(row=>[row.id,row.type]),[[saved.id,undefined]])
})

test('a locked library refuses changes and leaves the browser alone',async t=>{
  reset()
  const companion=await companionStore(t)
  use(t,await companion.open())
  const row=seed()
  await listHairstyles()
  companion.online=false
  const answer=await readHairLibrary()
  assert.deepEqual([answer.marks,answer.read,answer.rows.map(found=>found.id)],[{},false,[row.id]])
  await assert.rejects(updateHairstyle(row.id,{type:'men'}),/Reconnect Humanoit Companion/)
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}}),/Reconnect Humanoit Companion/)
  assert.deepEqual(db.get('hair:'+row.id),row)
})

test('without a folder your own hairstyles change in the browser, built-in ones need a folder',async t=>{
  reset()
  use(t,await folderStore())
  const saved=await saveHairstyle({...bob(),catalog:'Short'}),other=seed({later:'kept'})
  await updateHairstyle(saved.id,{catalog:null,type:'men'})
  await updateHairstyle(other.id,{catalog:'  Long '})
  const {catalog,...kept}=saved
  assert.deepEqual(db.get('hair:'+saved.id),{...kept,type:'men'})
  assert.deepEqual(db.get('hair:'+other.id),{...other,catalog:'Long'})
  await assert.rejects(updateHairstyle(randomUUID(),{type:'men'}),/was removed from the library/)
  const answer=await readHairLibrary()
  assert.deepEqual([answer.marks,answer.folder,answer.read],[{},null,true])
  await assert.rejects(updateMarks({'preset:bob':{type:'men'}}),
    {message:'Choose a Projects folder to change built-in styles.'})
  assert.equal(stored().length,2)
})

// The strands of a bought model and the skin they are bound to, as strandPair
// hands them over. All bytes are made up.
const tail=Uint8Array.from({length:128},(_,i)=>i*7),tailSkin=Uint8Array.from({length:64},(_,i)=>i*5)
const tailItem={id:sha(tail),name:'WI_Tail.hgr',epic:true},skinId=sha(tailSkin)
const refitted={id:sha(mesh),name:'WI_Tail.hgr',epic:true}
const cacheStrands=()=>{db.set(tailItem.id,tail);db.set(skinId,tailSkin);db.set(refitted.id,mesh)}
const saveStrands=(more,folder=open())=>hair.saveStrands({slot:'hair',item:tailItem,skin:skinId,scale:.9579,
  settings:{shadow:40},name:'  Tail  ',thumb:'data:tail',...more},folder)
const onDisk=async()=>(await projectStore.library.list('hair')).records
// The open library, with a note of its writes and a switch for failures.
function watched(t){
  const real=projectStore.library,id=projectStore.id,log=[],fault={}
  use(t,{id,library:{...real,
    async list(kind){await fault.list?.();return real.list(kind)},
    async create(...args){
      log.push('create')
      await real.create(...args)
      await fault.created?.()
    },
    readAsset:async(...args)=>fault.asset??real.readAsset(...args),
    saveAsset:(asset,...args)=>{log.push(asset);return real.saveAsset(asset,...args)}}})
  return {log,fault}
}

for(const [adapter,open] of Object.entries(adapters)){
  test(adapter+': strands are saved once, as this record, with a mesh sent only when missing',async t=>{
    reset()
    await open(t)
    cacheStrands()
    const {log}=watched(t)
    const saved=await saveStrands()
    assert.deepEqual(await onDisk(),[{format:1,kind:'hair',id:saved.id,updated:saved.updated,name:'Tail',
      thumb:'data:tail',catalog:'Imported',item:tailItem,
      strands:{slot:'hair',skin:skinId,scale:.9579,settings:{shadow:40}}}])
    assert.deepEqual(log,[skinId,'create',tailItem.id,'create'])
    log.length=0
    assert.equal((await saveStrands()).id,saved.id)
    // Worn on another head: another file and the link, which is not kept.
    assert.equal((await saveStrands({item:refitted,libraryId:saved.id,scale:1.1})).id,saved.id)
    assert.deepEqual(log,[])
    assert.equal((await onDisk()).length,1)
    // Listed for the library, not among the recipes.
    assert.deepEqual([await listHairstyles(),(await readHairLibrary()).rows.map(row=>row.id)],[[],[saved.id]])
    await removeHairstyle(saved.id)
    assert.notEqual((await saveStrands({libraryId:saved.id})).id,saved.id)
    assert.deepEqual(log,[skinId,'create'])
    assert.deepEqual(messages,[])
  })

  test(adapter+': strands are read from disk without filling the browser cache',async t=>{
    reset()
    const reopen=await open(t)
    cacheStrands()
    const {fault}=watched(t)
    const saved=await saveStrands()
    // From the cache where it holds the files.
    fault.asset=Uint8Array.of(1)
    assert.deepEqual(await saved.load(),{groom:tail,skin:tailSkin})
    await assert.rejects(saved.load(AbortSignal.abort()),{name:'AbortError'})
    db.clear()
    await assert.rejects(saved.load(),/damaged/)
    delete fault.asset
    await reopen()
    const found=await saveStrands()
    assert.equal(found.id,saved.id)
    assert.deepEqual(await found.load(new AbortController().signal),{groom:tail,skin:tailSkin})
    assert.deepEqual([...db.keys()],[])
  })

  test(adapter+': removing a style of strands takes its presets',async t=>{
    reset()
    await open(t)
    cacheStrands()
    const style=await saveStrands({slot:'brows'})
    await save('Mine','brows:'+style.id)
    const other=await save('Other','preset:bob')
    await removeHairstyle(style.id)
    assert.deepEqual((await presets()).map(row=>row.id),[other.id])
    assert.deepEqual(await onDisk(),[])
  })
}

test('a style saved before strands were linked is found by its file, of its slot only',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  const saved=await saveStrands({item:{...tailItem,packaged:true}})
  // A project of before has neither the link nor the mark of its package.
  assert.equal((await saveStrands()).id,saved.id)
  assert.notEqual((await saveStrands({slot:'lashes'})).id,saved.id)
  assert.equal((await onDisk()).length,2)
})

test('the same file bound to another skin is a style of its own',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  const other=Uint8Array.from({length:64},(_,i)=>i*3+1)
  db.set(sha(other),other)
  const first=await saveStrands(),second=await saveStrands({skin:sha(other),scale:1.1})
  assert.notEqual(second.id,first.id)
  assert.deepEqual([second.strands.skin,second.strands.scale],[sha(other),1.1])
  assert.equal((await saveStrands()).id,first.id)
  assert.equal((await onDisk()).length,2)
})

test('a damaged record of strands is not taken for the style',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  await projectStore.library.saveAsset(tailItem.id,tail,projectStore.id)
  const damaged={format:1,kind:'hair',id:randomUUID(),updated:1,name:'Bad',item:tailItem,
    strands:{slot:'hair',skin:skinId,scale:0,settings:{}}}
  await projectStore.library.create('hair',damaged,projectStore.id)
  assert.notEqual((await saveStrands({libraryId:damaged.id})).id,damaged.id)
  assert.equal((await onDisk()).length,2)
})

test('strands which would not be listed are not written',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  const {log}=watched(t)
  for(const change of [{scale:0},{scale:10},{scale:'1'},{skin:'x'},{slot:'beard'},{settings:{shadow:999}},
    {settings:undefined},{item:{id:'x',name:'a'}},{name:'  '},
    {item:{id:tailItem.id}},{item:{...tailItem,name:''}},{item:{...tailItem,name:7}}])
    await assert.rejects(saveStrands(change),{message:'Choose a name and a finished hairstyle.'},JSON.stringify(change))
  assert.deepEqual(log,[])
})

test('strands whose answer was lost are saved once',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  db.delete(tailItem.id)
  await projectStore.library.saveAsset(tailItem.id,tail,projectStore.id)
  const {fault}=watched(t)
  let drops=1
  fault.created=()=>{if(drops-->0)throw TypeError('fetch failed')}
  const saved=await saveStrands()
  assert.deepEqual((await onDisk()).map(row=>row.id),[saved.id])
  await removeHairstyle(saved.id)
  // Also the retry is lost: the next save finds what was written.
  drops=2
  await assert.rejects(saveStrands(),/fetch failed/)
  const [row]=await onDisk()
  assert.equal((await saveStrands()).id,row.id)
  assert.equal((await onDisk()).length,1)
})

test('a list of strands which failed is not an empty one',async t=>{
  reset()
  const disk=await localServer(t)
  cacheStrands()
  disk.fault=url=>{if(url.includes('kind=hair'))return Response.json({error:'Broken list.'},{status:500})}
  await assert.rejects(saveStrands(),/Broken list/)
  disk.fault=null
  assert.deepEqual(await onDisk(),[])
})

test('strands are not written to or matched in a folder which was switched meanwhile',async t=>{
  reset()
  const first=directory(),other=directory('Other'),pick={next:other}
  const store=await folderStore(first,pick)
  use(t,store)
  cacheStrands()
  await saveStrands()
  const {folder}=await readHairLibrary()
  const disk=failingLists(t,store)
  disk.fault=async()=>{pick.next=other;await store.choose()}
  await assert.rejects(saveStrands({},folder),/folder changed/)
  assert.equal(other.entries.size,0)
  disk.fault=null
  await assert.rejects(saveStrands({},folder),/folder changed/)
  assert.equal(other.entries.size,0)
})

test('each reader has the strands of its own slot, and a damaged record hides nothing else',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  const recipe=await saveHairstyle(bob())
  const made={}
  for(const slot of ['hair','brows','lashes'])made[slot]=(await saveStrands({slot})).id
  await projectStore.library.create('hair',{format:1,kind:'hair',id:randomUUID(),updated:1,name:'Bad',item:tailItem,
    strands:{slot:'brows',skin:skinId,scale:0,settings:{}}},projectStore.id)
  assert.deepEqual((await readHairLibrary()).rows.map(found=>found.id).sort(),[recipe.id,made.hair].sort())
  assert.deepEqual((await listHairstyles()).map(found=>found.id),[recipe.id])
  for(const slot of ['brows','lashes']){
    const {rows,read}=await readHairMarks(slot)
    assert.deepEqual([rows.map(found=>found.id),read],[[made[slot]],true],slot)
  }
  // Without a slot no styles are read.
  assert.deepEqual((await readHairMarks()).rows,[])
})

test('brows of a folder which was not read are not for writing',async t=>{
  reset()
  const companion=await companionStore(t)
  use(t,await companion.open())
  await listHairstyles()
  companion.online=false
  const answer=await readHairMarks('brows')
  assert.deepEqual([answer.rows,answer.read],[[],false])
})

test('a picture still being drawn is waited for, after the folder was asked for',async t=>{
  reset()
  await localServer(t)
  cacheStrands()
  const late=await saveStrands({thumb:Promise.resolve('data:late')})
  assert.equal((await onDisk())[0].thumb,'data:late')
  await removeHairstyle(late.id)
  await saveStrands({thumb:Promise.resolve(undefined)})
  assert.equal('thumb' in (await onDisk())[0],false)
  // A folder which cannot be written to is told before the picture is ready.
  await assert.rejects(saveStrands({thumb:new Promise(()=>{})},'another'),/folder changed/)
})

test('strands without a folder say that the hair library needs one, not the presets',async t=>{
  reset()
  const store=await folderStore(directory(),{next:null})
  use(t,store)
  await store.forget()
  await assert.rejects(saveStrands(),
    {message:'Reconnect Humanoit Companion or choose a Projects folder to change the hair library.'})
})
