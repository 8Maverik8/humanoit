import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {needsImporter} from '../../src/app/import-types.js'

// The real workspace: the launcher, the renderer and the storage are fixtures.
const result=await build({
  entryPoints:['src/app/projects.js'],bundle:true,format:'esm',write:false,plugins:[{name:'fixtures',setup(build){
    const mocks={
      'project-catalog':'export const projectStore={id:"root"},recordVisit=()=>{}',
      'project-dialogs':'export const launcher=options=>globalThis.launcher(options);export let saveAs,unsavedChanges',
      storage:'export let bundle,forkProjectHistory,readProject,needsPrivateCopy,listProjects,rememberSavedProject,normalizeProject,saveOutfit',
      runtime:'export let engineFor,openPreset',
      reset:'export let resetPoint',
      photo:'export let thumbnail'
    }
    build.onResolve({filter:/\.js$/},({path})=>{
      const key=path.split('/').at(-1).slice(0,-3)
      if(Object.hasOwn(mocks,key))return {namespace:'fixture',path:key}
    })
    build.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path]}))
  }}]
})
const {projectWorkspace}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'))

const state=name=>({name,engine:'epic',targets:{},look:{}})
function fixture(importAny){
  const launchers=[],errors=[]
  const ctx={s:state('Starter'),origin:{},loading:false,
    task:async(_,fn)=>fn(),
    setup:async(next,{origin})=>{ctx.s=next;ctx.origin=origin??{}},
    snapshot:()=>structuredClone(ctx.s),
    clothing:{confirmReplace:()=>true,clearTests:()=>()=>{},hasDraft:()=>false},
    motion:{dynamic:false,restoreRoutine(){}},
    drawer(){},repaint(){},error:e=>errors.push(e.message)}
  Object.assign(globalThis,{
    window:{addEventListener(){}},location:{pathname:'/'},
    history:{state:{},replaceState(value){this.state=value}},
    // Like the real window: it opens its file at once, closes on success and
    // shows a thrown error. import-types.test.mjs covers the real one.
    launcher:options=>{
      const picker={...options,closedByImport:false}
      launchers.push(picker)
      if(options.external)picker.done=options.open({external:options.external})
        .then(opened=>{picker.closedByImport=!!opened},e=>errors.push(e.message))
    }
  })
  ctx.files=projectWorkspace(ctx)
  ctx.files.mark()
  ctx.importAny=file=>importAny(ctx,file)
  const names=()=>ctx.files.projects().map(p=>p.name)
  return {ctx,launchers,errors,names}
}

test('only the files which are not projects go to the importer',()=>{
  for(const name of ['Hero.mhpkg','Face.DNA','a.b.MhPkg'])assert.equal(needsImporter(name),true,name)
  for(const name of ['Work.humanoit','Work.forma','Work.zip','Face.json','mhpkg','a.dna.zip'])
    assert.equal(needsImporter(name),false,name)
})

test('an imported start file replaces the starting character and closes the launcher',async()=>{
  const file={name:'Hero.mhpkg'},taken=[]
  const {ctx,launchers,names}=fixture(async(ctx,external)=>{
    taken.push(external)
    return ctx.files.activate({state:state('Hero')})
  })
  ctx.files.openStartFile(file)
  await launchers[0].done
  assert.deepEqual(taken,[file])
  assert.deepEqual(names(),['Hero'])
  assert.equal(launchers.length,1)
  assert.equal(launchers[0].closed,true)
  assert.equal(launchers[0].closedByImport,true)
})

for(const [outcome,importAny,message] of [
  ['refused',async()=>undefined,[]],
  ['cancelled',async()=>false,[]],
  ['thrown',async()=>{throw Error('Chunk not loaded')},['Chunk not loaded']]
])test('a '+outcome+' import leaves the launcher open, and a choice there drops the starting character',async()=>{
  const {ctx,launchers,errors,names}=fixture(importAny)
  ctx.files.openStartFile({name:'Face.dna'})
  await launchers[0].done
  assert.deepEqual(names(),['Starter'])
  assert.equal(launchers[0].closedByImport,false)
  assert.deepEqual(errors,message)

  ctx.importAny=()=>ctx.files.activate({state:state('Chosen')})
  assert.equal(await launchers[0].open({external:{name:'Other.mhpkg'}}),true)
  assert.deepEqual(names(),['Chosen'])
})

test('the Open window of the editor keeps the project which was open',async()=>{
  const {ctx,launchers,names}=fixture(async ctx=>ctx.files.activate({state:state('Hero')}))
  ctx.files.show()
  assert.equal(await launchers[0].open({external:{name:'Hero.mhpkg'}}),true)
  assert.deepEqual(names(),['Starter','Hero'])
})
