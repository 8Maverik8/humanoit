// A hairstyle which never arrives, or a panel whose cleanup throws, must not
// keep the editor from switching tabs. The browser and the files are made up.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {build} from 'esbuild'
import {bounded,slowLoad} from '../../src/hair-studio/catalog.js'
import {groomStyles,wearGroom} from '../../src/app/metahuman-wardrobe.js'

// shell.js with every module it imports replaced by empty names.
async function loadShell(){
  const source=readFileSync('src/app/shell.js','utf8'),stubs=new Map()
  for(const [,list,path] of source.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'/gm))
    stubs.set(path,list.split(',').map(name=>'export const '+name.trim().split(/\s+as\s+/)[0]+'=undefined').join('\n'))
  const out=await build({entryPoints:['src/app/shell.js'],bundle:true,format:'esm',write:false,logLevel:'silent',
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/.*/},({path,kind})=>kind==='entry-point'?undefined:{path,namespace:'fixture'})
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:stubs.get(path)??''}))
    }}]})
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
}

test('a cleanup which throws is reported and neither this switch nor the next is blocked',async()=>{
  const {releaseHairPanel}=await loadShell()
  let calls=0
  const reported=[]
  const ctx={clearHairPanel:()=>{calls++;throw Error('broken cleanup')},error:e=>reported.push(e.message)}
  releaseHairPanel(ctx)
  assert.deepEqual(reported,['broken cleanup'])
  assert.equal(ctx.clearHairPanel,null)
  releaseHairPanel(ctx)
  assert.equal(calls,1)
})

// The editor's task: the page is inert until it settles.
const editor=()=>{
  const ctx={s:{look:{},attachments:{}},inert:false,model:{restPositions:new Float32Array(3)},
    async task(run){
      ctx.inert=true
      try{await run()}finally{ctx.inert=false}
    },
    snapshot:()=>structuredClone(ctx.s)}
  return ctx
}

for(const step of ['grooms','save'])test('a '+step+' step which never resolves releases the task and its late result is ignored',async()=>{
  const ctx=editor(),before=ctx.s,saves=[]
  let late
  const hang=()=>new Promise(done=>{late=done})
  const made={grooms:{hair:{bytes:new Uint8Array(1),settings:{}}},rows:[]}
  const deps={skin:async()=>new Float32Array(3),grooms:step==='grooms'?hang:async()=>made,
    save:step==='save'?hang:async()=>{saves.push(1);return {id:'a',name:'a.hgr'}}}
  const style=groomStyles().hair.find(item=>!item.heavy&&!item.unsupported)
  let result,signal
  await assert.rejects(ctx.task(async()=>{
    result=await bounded(given=>wearGroom(ctx,'hair',style,{signal:signal=given,deps}),20)
  }),{message:slowLoad})
  assert.equal(ctx.inert,false)
  assert.equal(signal.aborted,true)
  late(step==='grooms'?made:{id:'a',name:'a.hgr'})
  await new Promise(done=>setTimeout(done,10))
  assert.equal(result,undefined)
  assert.equal(ctx.s,before)
  assert.deepEqual(before.attachments,{})
  assert.deepEqual(saves,[])
})
