// The panel needs a browser: COMPANION_BROWSER=1 node --test tests/platform/digit-library.test.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {build} from 'esbuild'
import {library as browserStore} from './digit-store.mjs'
import {captureHands,validateHands} from '../../src/extremities/hand-presets.js'
import {digitLibrary} from '../../src/platform/digit-library.js'
import {createProjectStore} from '../../src/platform/web/project-store.js'
import {companionPresets} from '../../src/platform/web/library.js'
import {companionProjects} from '../../src/platform/web/companion-projects.js'

const identity=()=>captureHands({digits:{left:{middleWidth:6},right:{middleWidth:-5},fingerPlates:100}})
const folderId='companion-0000000000000000'

function localStorage(t){
  const items=new Map()
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>items.get(key)??null,
    setItem:(key,value)=>items.set(key,value),
    removeItem:key=>items.delete(key)
  }})
  t.after(()=>{
    if(saved)Object.defineProperty(globalThis,'localStorage',saved)
    else delete globalThis.localStorage
  })
}

// The editor opens its browser database once, so the tests share one.
const data=browserStore({after(){}})
let blocked=false
const openDatabase=indexedDB.open
indexedDB.open=()=>{
  const request=openDatabase(),{transaction}=request.result
  request.result.transaction=(...args)=>{
    if(blocked)throw Error('Blocked.')
    return transaction(...args)
  }
  return request
}

// The folder of one Companion, as a list in memory.
function memoryLibrary(rows=new Map()){
  return {
    rows,
    async list(kind){return [...rows.values()].filter(row=>row.kind===kind).map(row=>structuredClone(row))},
    async create(kind,record){rows.set(record.id,structuredClone(record))},
    async rename(kind,id,name){rows.get(id).name=name},
    async remove(kind,id){rows.delete(id)}
  }
}
function companionEntry(library=memoryLibrary(),id=folderId){
  return {id,projects:{name:'Companion Projects'},files:{library}}
}
// The store expects the same entry while the folder stays.
function connected(library){
  const entry=companionEntry(library)
  return ()=>entry
}
const projectStore=(options={})=>createProjectStore({
  storage:async()=>undefined,notify(){},ensure:async()=>true,...options
})
const handsIn=store=>digitLibrary('hand',validateHands,()=>store)

test('without a folder presets stay in the browser as before',async t=>{
  data.clear()
  localStorage(t)
  const store=await projectStore(),hands=handsIn(store)
  assert.deepEqual([store.library.state,store.library.folder],['none',undefined])
  for(const library of [hands,handsIn(null),handsIn({})]){
    const saved=await library.save('Here',identity(),undefined)
    assert.deepEqual(data.get('hand:'+saved.id),saved)
    assert.equal((await library.list()).find(row=>row.id===saved.id).folder,undefined)
  }
})

test('with a folder a save goes there, and both places stay apart',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary(),store=await projectStore({remote:connected(disk)}),hands=handsIn(store)
  const old=await handsIn(null).save('Browser',identity())
  const saved=await hands.save('  Disk ',identity(),folderId)
  assert.equal(data.size,1)
  assert.deepEqual(Object.keys(disk.rows.get(saved.id)).sort(),['format','id','identity','kind','name','updated'])
  assert.deepEqual((await hands.list()).map(row=>[row.name,row.folder]).sort(),[['Browser',undefined],['Disk',folderId]])
  // A browser with nothing of its own lists the preset of the folder.
  data.clear()
  assert.deepEqual((await hands.list()).map(row=>row.name),['Disk'])
  disk.rows.set('damaged',{format:1,kind:'hand',id:crypto.randomUUID(),name:'Newer',updated:1,identity:{version:99}})
  assert.equal((await hands.list()).length,1)

  // The same ID in both places is one row, and each copy changes alone.
  data.set('hand:'+saved.id,{id:saved.id,name:'Browser copy',identity:identity(),updated:5})
  assert.deepEqual((await hands.list()).map(row=>row.name),['Disk'])
  data.get('hand:'+saved.id).identity=captureHands({digits:{fingerPlates:0}})
  assert.deepEqual((await hands.list()).map(row=>row.name),['Disk','Browser copy'])
  await hands.rename(saved.id,'On disk',folderId)
  assert.equal(data.get('hand:'+saved.id).name,'Browser copy')
  await hands.rename(saved.id,'In browser')
  assert.equal(disk.rows.get(saved.id).name,'On disk')
  await hands.remove(saved.id,folderId)
  assert.deepEqual((await hands.list()).map(row=>[row.name,row.folder]),[['In browser',undefined]])
  disk.rows.set(saved.id,{format:1,kind:'hand',id:saved.id,name:'Again',updated:9,identity:identity()})
  await hands.remove(saved.id)
  assert.equal(data.size,0)
  assert(disk.rows.has(saved.id))
  assert.equal(old.name,'Browser')
})

test('a folder which fails keeps the browser presets and never saves there instead',async t=>{
  data.clear()
  localStorage(t)
  const full=Object.assign(Error('Full.'),{status:507}),disk=memoryLibrary()
  const hands=handsIn(await projectStore({remote:connected(disk)}))
  await handsIn(null).save('Browser',identity())
  const before=structuredClone(data)
  disk.create=disk.list=async()=>{throw full}
  await assert.rejects(hands.save('Disk',identity(),folderId),/Full/)
  await assert.rejects(hands.list(),error=>error.message==='Full.'&&error.entries.map(row=>row.name).join()==='Browser')
  assert.deepEqual(data,before)
  // A browser database which fails does not hide the folder.
  const shared={format:1,kind:'hand',id:crypto.randomUUID(),name:'Disk',updated:1,identity:identity()}
  disk.list=async()=>[shared]
  blocked=true
  t.after(()=>{blocked=false})
  await assert.rejects(hands.list(),error=>{
    assert.equal(error.message,'Blocked.')
    assert.deepEqual(error.entries.map(row=>row.name),['Disk'])
    return true
  })
})

test('a change for another folder than the dialog showed is refused',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary()
  let entry=companionEntry(disk)
  const store=await projectStore({remote:()=>entry}),hands=handsIn(store)
  const saved=await hands.save('Disk',identity(),folderId)
  entry=companionEntry(disk,'companion-1111111111111111')
  await assert.rejects(hands.save('Late',identity(),folderId),/folder changed/)
  await assert.rejects(hands.save('Late',identity(),undefined),/folder changed/)
  const written={status:409,message:'The Projects folder changed. Check My presets, close this and try again.'}
  await assert.rejects(hands.rename(saved.id,'Late',folderId),written)
  await assert.rejects(hands.remove(saved.id,folderId),written)
  await assert.rejects(hands.save('Late',identity(),folderId),written)
  assert.equal(disk.rows.size,1)
  assert.equal(disk.rows.get(saved.id).name,'Disk')
  assert.equal(data.size,0)
})

test('a folder which changes while a write is answered does not deny the write',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary(),other='companion-1111111111111111'
  let entry
  const hands=handsIn(await projectStore({remote:()=>entry}))
  for(const [name,write] of [
    ['create',()=>hands.save('Disk',identity(),folderId)],
    ['rename',()=>hands.rename([...disk.rows.keys()][0],'Renamed',folderId)],
    ['remove',()=>hands.remove([...disk.rows.keys()][0],folderId)]
  ]){
    entry=companionEntry(disk)
    const answer=disk[name]
    disk[name]=async(...args)=>{
      await answer(...args)
      entry=companionEntry(disk,other)
    }
    // It was written, so the message must not say otherwise.
    await assert.rejects(write(),{status:409,message:'The Projects folder changed. Check My presets, close this and try again.'})
    disk[name]=answer
    assert.equal(disk.rows.size,name==='remove'?0:1)
  }
  // A list is shown in the panel, which has nothing to close.
  entry=companionEntry(disk)
  const rows=disk.list
  disk.list=async kind=>{
    entry=companionEntry(disk,other)
    return rows(kind)
  }
  await assert.rejects(hands.list(),{message:'The Projects folder changed. Choose Retry.'})
})

test('a folder without access is locked, and a save asks for it',async t=>{
  data.clear()
  localStorage(t)
  let permission='prompt',asked=0
  const dir={name:'Mine',queryPermission:async()=>permission,requestPermission:async()=>{asked++;return 'denied'}}
  const store=await projectStore({storage:async run=>run({get:()=>({projects:dir,id:'mine'})})}),hands=handsIn(store)
  await handsIn(null).save('Browser',identity())
  assert.deepEqual([store.library.state,store.library.folder,asked],['locked','mine',0])
  await assert.rejects(hands.list(),error=>/Allow access/.test(error.message)&&error.entries.length===1)
  await assert.rejects(hands.save('Disk',identity(),'mine'),/Allow read and write/)
  assert.equal(asked,1)
  assert.equal(data.size,1)
})

test('presets held by Companion stay locked until Disconnect or Forget folder',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary()
  let online=true,notified=0
  const remote=connected(disk)
  const store=await projectStore({remote:()=>online?remote():null,notify:()=>notified++}),hands=handsIn(store)
  // An empty list leaves no mark.
  await hands.list()
  assert.equal(companionPresets.folder(),undefined)
  const saved=await hands.save('Disk',identity(),folderId)
  online=false
  assert.deepEqual([store.library.state,store.library.folder],['locked',folderId])
  await assert.rejects(hands.save('Offline',identity(),folderId),/Reconnect Companion in Settings → Integrations → Companion/)
  await assert.rejects(hands.list(),/Reconnect Companion/)
  assert.equal(data.size,0)
  await store.forget()
  assert.deepEqual([store.library.state,notified],['none',1])
  online=true
  await hands.list()
  await hands.remove(saved.id,folderId)
  await hands.list()
  online=false
  assert.equal(store.library.state,'none')
  // What Disconnect does.
  companionPresets.set('hand',folderId)
  companionPresets.clear()
  assert.equal(store.library.state,'none')
})

test('older Companion and existing approvals keep browser saves explicit and never receive preset requests',async t=>{
  data.clear()
  localStorage(t)
  for(const [access,reason] of [[undefined,/Update Humanoit Companion/],['approval',/Disconnect, then Connect/]]){
    const files=companionProjects(folderId,()=>assert.fail('sent a request'),()=>access)
    const entry={id:folderId,projects:{name:'Companion Projects'},files}
    const store=await projectStore({remote:()=>entry}),hands=handsIn(store)
    assert.deepEqual([store.library.state,store.library.folder],['browser',undefined])
    await assert.rejects(hands.save('Old disk dialog',identity(),folderId),{status:409})
    const saved=await hands.save('Local',identity(),store.library.folder)
    await assert.rejects(hands.list(),error=>{
      assert.match(error.message,/New presets stay in this browser/)
      assert.match(error.message,reason)
      assert.deepEqual(error.entries,[saved])
      return true
    })
    assert.equal(companionPresets.folder(),undefined)
    // Once this browser used Companion presets it must not silently switch.
    companionPresets.set('hand',folderId)
    assert.deepEqual([store.library.state,store.library.folder],['locked',folderId])
    await assert.rejects(hands.save('Disk',identity(),folderId),reason)
    assert.deepEqual(data.get('hand:'+saved.id),saved)
    await hands.remove(saved.id)
    assert.equal(data.size,0)
    companionPresets.clear()
  }
})

test('renaming an existing browser preset keeps unknown fields and the original identity',async t=>{
  data.clear()
  localStorage(t)
  const hands=handsIn(null),saved=await hands.save('Mine',identity())
  const key='hand:'+saved.id,original={...saved,extra:{note:'kept'}}
  data.set(key,structuredClone(original))
  await hands.rename(saved.id,'New name')
  await assert.rejects(hands.rename(saved.id,'Stale',undefined,saved.updated),{status:409})
  await assert.rejects(hands.remove(saved.id,undefined,saved.updated),{status:409})
  assert.deepEqual({...data.get(key),updated:saved.updated},{...original,name:'New name'})
})

test('blocked local storage still remembers the Companion destination in this tab',async t=>{
  data.clear()
  localStorage(t)
  const storage=globalThis.localStorage
  storage.setItem=()=>{throw Error('Quota exceeded')}
  t.after(()=>companionPresets.clear())
  const remote=connected(memoryLibrary())
  let online=true
  const store=await projectStore({remote:()=>online?remote():null}),hands=handsIn(store)
  await hands.save('Shared',identity(),folderId)
  online=false
  assert.equal(store.library.state,'locked')
  await assert.rejects(hands.save('Offline',identity(),folderId),/Reconnect Companion/)
  assert.equal(data.size,0)
})

test('a lost answer of Companion is repeated once after it reconnects',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary(),write=disk.create,sent=[]
  let lose=1,reconnects=true
  disk.create=async(kind,record)=>{
    sent.push(structuredClone(record))
    await write(kind,record)
    if(lose-->0)throw Error('Companion disconnected.')
  }
  const hands=handsIn(await projectStore({remote:connected(disk),ensure:async()=>reconnects}))
  await hands.save('Once',identity(),folderId)
  assert.equal(sent.length,2)
  assert.deepEqual(sent[0],sent[1])
  assert.equal(disk.rows.size,1)
  lose=1
  reconnects=false
  await assert.rejects(hands.save('Twice',identity(),folderId),/disconnected\. Check My presets before saving again/)
  assert.equal(sent.length,3)
})

test('a refused save leaves no mark, a lost answer keeps it',async t=>{
  data.clear()
  localStorage(t)
  const disk=memoryLibrary(),refused=Object.assign(Error('Full.'),{status:507})
  let online=true,answers=[]
  disk.create=async()=>{throw answers.shift()}
  const remote=connected(disk)
  const store=await projectStore({remote:()=>online?remote():null}),hands=handsIn(store)
  async function away(expected,...errors){
    companionPresets.clear()
    online=true
    answers=errors
    await assert.rejects(hands.save('Disk',identity(),folderId))
    online=false
    assert.equal(store.library.state,expected)
  }
  await away('none',refused)
  await away('locked',Error('Lost.'),Error('Lost.'))
  // The first of the two may have been written.
  await away('locked',Error('Lost.'),refused)
  // What another folder marked before stays.
  online=true
  answers=[refused]
  companionPresets.set('hand','companion-1111111111111111')
  await assert.rejects(hands.save('Disk',identity(),folderId),/Full/)
  online=false
  assert.deepEqual([store.library.state,store.library.folder],['locked','companion-1111111111111111'])
})

test('a profile-only server has no library and is not asked',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-petite-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  async function localStore(profileOnly){
    // Only the local store matters here, not the preset lists of the launcher.
    const stubs={name:'stubs',setup(bundle){
      bundle.onLoad({filter:/(community|studio-presets|package-reader)\.js$/},()=>({loader:'js',
        contents:'export const communityCharacters=null,presetPreview=null,bodyPreset=null,names={},presetsFor=null,engines={}'}))
    }}
    const out=await build({entryPoints:['src/app/project-catalog.js'],bundle:true,write:false,format:'esm',
      platform:'node',plugins:[stubs],logLevel:'silent',
      define:{'import.meta.env':JSON.stringify({HUMANOIT_PROFILE_ONLY:profileOnly})}})
    const path=join(dir,profileOnly+'.mjs')
    await writeFile(path,out.outputFiles[0].text)
    return (await import(pathToFileURL(path))).projectStore.library
  }
  const petite=await localStore(true),full=await localStore(false)
  assert.deepEqual([petite.state,petite.folder],['none',undefined])
  assert.deepEqual([full.state,full.folder],['ready','local'])
  await assert.rejects(full.create('hand',{},'other'),{status:409})
})

test('the panel says where a preset is and keeps browser presets when the folder fails',
  {skip:process.env.COMPANION_BROWSER!=='1'},async t=>{
    const {chromium}=await import('playwright-core')
    const entry=await build({
      stdin:{resolveDir:process.cwd(),contents:`
        export {digitLibrary} from './src/app/digit-library.js'
        export {mountProjects} from './src/app/project-catalog.js'
      `},
      define:{'import.meta.env.MODE':'"web"'},external:['*/storage.js','*/rig/local.js'],
      format:'esm',bundle:true,write:false,loader:{'.css':'empty'},logLevel:'silent'
    })
    const browser=await chromium.launch({channel:'chrome',headless:true})
    t.after(()=>browser.close())
    const page=await browser.newPage(),errors=[]
    page.setDefaultTimeout(5000)
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('**/*',route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/')return route.fulfill({body:'<title>Presets</title>',contentType:'text/html'})
      if(path==='/panel.js')return route.fulfill({body:entry.outputFiles[0].text,contentType:'text/javascript'})
      if(path.endsWith('/storage.js'))return route.fulfill({body:'export function getAsset(){} export function saveAsset(){}',contentType:'text/javascript'})
      return route.abort()
    })
    await page.goto('https://editor.test/')
    await page.evaluate(async()=>{
      const {digitLibrary,mountProjects}=await import('/panel.js')
      mountProjects({projectsName:null,library:{state:'ready',folder:'local'}})
      window.fail=false
      const rows=[{id:'1',name:'On disk',folder:'local',identity:{}},{id:'2',name:'Old',identity:{}}]
      const ctx={s:{},side:'both',watch(){},edit(){},showMenu(){}}
      document.body.append(digitLibrary(ctx,'hand',{items:[],capture(){},same:()=>false,apply(){},
        thumbnail:()=>document.createElement('canvas'),
        async list(){
          if(window.fail)throw Object.assign(Error('The Projects folder is not available.'),{entries:[rows[1]]})
          return rows
        }}))
    })
    const places=page.locator('.digit-library-place')
    await places.first().waitFor()
    assert.deepEqual(await places.allTextContents(),['Projects folder','This browser'])
    await page.evaluate(()=>{window.fail=true;window.dispatchEvent(new Event('humanoit-projects-changed'))})
    await page.getByRole('alert').getByText('not available').waitFor()
    assert.deepEqual(await places.allTextContents(),['This browser'])
    await page.evaluate(()=>{window.fail=false})
    await page.getByRole('button',{name:'Retry'}).click()
    await page.getByText('On disk').waitFor()
    assert.equal(await page.getByRole('button',{name:'Retry'}).isVisible(),false)
    assert.deepEqual(errors,[])
  })
