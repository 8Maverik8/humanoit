import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {packageRefusal,fullPackageLimit,smallPackageLimit} from '../../src/app/package-limit.js'
import {limits} from '../../src/metahuman/package.js'

// The real routing of Import file. Everything else the dialogs import needs the
// editor and its character data, so it is left empty.
const bundle=await build({entryPoints:['src/app/dialogs.js'],bundle:true,format:'esm',write:false,logLevel:'silent',
  plugins:[{name:'empty',setup(build){
    build.onResolve({filter:/.*/},({path,importer})=>{
      if(importer.endsWith('dialogs.js')&&path!=='./package-limit.js')return {namespace:'empty',path}
    })
    build.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'module.exports={}'}))
  }}]})
const {bindDialogs}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))

const tooLarge='This package is too large. Choose a .mhpkg file up to 1 GB.'
const noMemory='This computer does not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'

test('the limit of a package depends on the memory of the device',()=>{
  // The package reader takes nothing above this.
  assert.ok(fullPackageLimit<=limits.archive)
  for(const memory of [8,32,undefined]){
    assert.equal(packageRefusal(fullPackageLimit,memory),null)
    assert.equal(packageRefusal(fullPackageLimit+1,memory),tooLarge)
  }
  assert.equal(packageRefusal(smallPackageLimit,4),null)
  assert.equal(packageRefusal(smallPackageLimit+1,4),noMemory)
  assert.equal(packageRefusal(fullPackageLimit+1,4),noMemory)
})

function editor(t,memory){
  const notices=[],routes=[]
  const ctx={s:{engine:'epic'},notify:(message,failed)=>notices.push([message,failed])}
  const old=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{deviceMemory:memory}})
  t.after(()=>old?Object.defineProperty(globalThis,'navigator',old):delete globalThis.navigator)
  bindDialogs(ctx)
  for(const key of ['importMetaHuman','importDocument','customMesh','chooseGarment','conformMesh'])
    ctx[key]=file=>routes.push([key,file.name])
  return {ctx,notices,routes}
}

test('Import file sends a large package to the importer and keeps the other limits',async t=>{
  const {ctx,notices,routes}=editor(t,8)
  await ctx.importAny({name:'Hero.MHPKG',size:278e6})
  await ctx.importAny({name:'Hero.mhpkg',size:fullPackageLimit})
  assert.deepEqual(routes,[['importMetaHuman','Hero.MHPKG'],['importMetaHuman','Hero.mhpkg']])
  assert.deepEqual(notices,[])
  await ctx.importAny({name:'Hero.mhpkg',size:fullPackageLimit+1})
  await ctx.importAny({name:'Test.humanoit',size:256e6+1})
  ctx.s.engine='momentum'
  await ctx.importAny({name:'Body.glb',size:256e6+1})
  assert.equal(routes.length,2)
  assert.deepEqual(notices,[[tooLarge,true],['Choose a file under 256 MB',true],['Choose a file under 256 MB',true]])
})

test('a device with little memory keeps the small limit',async t=>{
  const {ctx,notices,routes}=editor(t,4)
  await ctx.importAny({name:'Hero.mhpkg',size:278e6})
  assert.deepEqual(routes,[])
  assert.deepEqual(notices,[[noMemory,true]])
})
