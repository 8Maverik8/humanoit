import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'
import {projectTypes} from '../../src/app/import-types.js'

// The real buttons, the real type lists and the real picker. Everything else
// needs the editor and its character data, so it is left empty.
async function real(entry,stubs={}){
  const bundle=await build({entryPoints:[entry],bundle:true,format:'esm',write:false,logLevel:'silent',
    plugins:[{name:'empty',setup(build){
      build.onResolve({filter:/.*/},({path,importer})=>{
        if(importer.endsWith(entry.split('/').at(-1))&&!/\/(ui|import-types)\.js$/.test(path))return {namespace:'empty',path}
      })
      build.onLoad({filter:/.*/,namespace:'empty'},({path})=>({contents:stubs[path]??'module.exports={}'}))
    }}]})
  return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
}
const {bindDialogs}=await real('src/app/dialogs.js')
const {launcher}=await real('src/app/nixie/project-dialogs.js',{
  '../project-catalog.js':'export const projectStore={},catalog=async()=>[],chooseFolder=async()=>null',
  './brand.js':'export const versionLabel=()=>""',
  '../about.js':'export const showAbout=()=>{}'
})

// Only as much of the DOM as the two buttons need.
function element(tag,inputs){
  return {tag,attributes:{},children:[],style:{setProperty(){}},classList:{add(){},remove(){}},
    append(...items){this.children.push(...items)},
    appendChild(item){this.children.push(item)},
    replaceChildren(...items){this.children=items},
    setAttribute(key,value){this.attributes[key]=value},
    querySelector:()=>null,showModal(){},close(){},remove(){},focus(){},
    click(){if(tag==='input')inputs.push(this)}}
}
function dom(t){
  const inputs=[]
  const body=element('body',inputs)
  const document=Object.assign(new EventTarget(),{body,querySelector:()=>null,
    createElement:tag=>element(tag,inputs),createElementNS:(ns,tag)=>element(tag,inputs)})
  for(const [key,value] of Object.entries({window:new EventTarget(),document,matchMedia:()=>({matches:true})})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  return {body,inputs}
}
const text=el=>typeof el!=='object'?String(el):el.textContent??el.children.map(text).join('')
function find(el,match){
  if(typeof el!=='object')return null
  if(match(el))return el
  for(const child of el.children){
    const found=find(child,match)
    if(found)return found
  }
  return null
}
function types(input){
  const list=input.attributes.accept.split(',')
  assert.equal(new Set(list).size,list.length,'a type is listed twice')
  return list.sort()
}
const sorted=list=>list.split(' ').sort()
const alone='.humanoit .ultrahuman .forma .zip .json .dna .mhpkg'
const onCharacter='.body .face .bin .glb .obj .hair'

async function choose(t,match){
  const {body,inputs}=dom(t),opened=[]
  launcher({closed:true,open:choice=>opened.push(choice)})
  const button=find(body,el=>el.tag==='button'&&match(el))
  const pending=button.onclick()
  const [input]=inputs
  input.files=[]
  input.oncancel()
  await pending
  assert.deepEqual(opened,[])
  return types(input)
}

const settle=()=>new Promise(resolve=>setImmediate(resolve))
for(const [outcome,result,closes,message] of [
  ['an imported',()=>true,true,''],
  ['a refused',()=>false,false,''],
  ['a failed',()=>{throw Error('Chunk not loaded')},false,'Chunk not loaded']
])test(outcome+' start file is opened once by the window itself',async t=>{
  const {body}=dom(t),opened=[],external={name:'Hero.mhpkg'}
  let finish,closed=0
  launcher({closed:true,external,open:choice=>{
    opened.push(choice)
    return new Promise(resolve=>finish=resolve).then(result)
  }})
  const [dialog]=body.children
  dialog.close=()=>closed++
  const panel=find(dialog,el=>el.className==='pg-welcome-panel')
  const status=()=>text(find(dialog,el=>el.className==='pg-welcome-foot').children[1])
  const error=()=>text(find(dialog,el=>el.className==='pg-project-error'))
  assert.equal(status(),'Opening…')
  await settle()
  // The project list has arrived by now.
  assert.ok(find(dialog,el=>el.className==='pg-welcome-empty'))
  assert.equal(status(),'Opening…')
  assert.equal(panel.inert,true)

  finish()
  await settle()
  assert.deepEqual(opened,[{external}])
  assert.equal(closed,closes?1:0)
  assert.equal(status(),'Local workspace')
  assert.equal(panel.inert,false)
  assert.equal(error(),message)
})

test('Import file in the Open window takes the files which open a character',async t=>{
  assert.deepEqual(await choose(t,el=>text(el)==='Import file'),sorted(alone))
})

test('Open Project keeps the project files',async t=>{
  const storage=readFileSync(new URL('../../src/app/storage.js',import.meta.url),'utf8')
  const extension=storage.match(/projectExtension='([^']*)'/)[1]
  assert.equal(projectTypes,extension+storage.match(/projectTypes=projectExtension\+'([^']*)'/)[1])
  assert.deepEqual(await choose(t,el=>el.attributes['aria-label']==='Open Project'),sorted('.humanoit .ultrahuman .forma'))
})

test('Import file in the menu also takes the files which need a character',async t=>{
  const {inputs}=dom(t)
  const ctx={s:{engine:'epic'}}
  bindDialogs(ctx)
  const pending=ctx.importAny()
  inputs[0].oncancel()
  await pending
  assert.deepEqual(types(inputs[0]),sorted(alone+' '+onCharacter))
})
