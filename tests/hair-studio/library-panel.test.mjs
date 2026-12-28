// The hairstyle library with the real controls, filters and pager on a small
// stand-in of the page. Storage, the workspace folder and packages are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate as tick} from 'node:timers/promises'
import {build} from 'esbuild'
import {settings} from '../../src/hair-studio/curves.js'
import {fitDefaults} from '../../src/hair-studio/import.js'

class Element{
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.dataset={};this.style={setProperty(){}};this.className='';this.hidden=false
    if(tag==='input')this.value=''}
  get isConnected(){return this.tag==='root'||!!this.parent?.isConnected}
  get textContent(){return this.children.map(c=>c instanceof Element?c.textContent:c).join('')}
  set textContent(value){this.replaceChildren(value)}
  adopt(node){if(node instanceof Element){node.remove();node.parent=this}return node}
  contains(node){return node===this||this.children.some(child=>child instanceof Element&&child.contains(node))}
  insertBefore(node,before){
    this.adopt(node)
    this.children.splice(before?this.children.indexOf(before):this.children.length,0,node)
    return node
  }
  add(node){this.children.push(this.adopt(node))}
  append(...nodes){for(const node of nodes)this.add(node)}
  appendChild(node){this.add(node);return node}
  prepend(...nodes){this.children.unshift(...nodes.map(node=>this.adopt(node)))}
  replaceChildren(...nodes){
    const active=globalThis.document.activeElement
    for(const node of this.children)if(node instanceof Element){
      if(node.contains(active))globalThis.document.activeElement=null
      node.parent=null
    }
    this.children=[]
    this.append(...nodes)
  }
  replaceWith(node){const {parent}=this,at=parent.children.indexOf(this);parent.children[at]=node;node.parent=parent;this.parent=null}
  // As in a page, what leaves it loses the focus, also when it is put back.
  remove(){
    if(!this.parent)return
    if(this.contains(globalThis.document.activeElement))globalThis.document.activeElement=null
    this.parent.children.splice(this.parent.children.indexOf(this),1)
    this.parent=null
  }
  setAttribute(key,value){this.attrs[key]=String(value)}
  getAttribute(key){return this.attrs[key]??null}
  hasAttribute(key){return key in this.attrs}
  addEventListener(){}
  querySelectorAll(selector){
    const [outer,inner]=selector.split(' ')
    if(inner)return this.querySelectorAll(outer).flatMap(node=>node.querySelectorAll(inner))
    const match=node=>selector[0]==='.'?String(node.className).split(' ').includes(selector.slice(1)):node.tag===selector
    return this.children.filter(node=>node instanceof Element)
      .flatMap(node=>[...match(node)?[node]:[],...node.querySelectorAll(selector)])
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]??null}
  closest(tag){return this.tag===tag?this:this.parent?.closest(tag)??null}
  // As in a page, a click on the title of a section folds or unfolds it.
  click(){
    if(this.disabled)return
    if(this.tag==='summary'){this.parent.open=!this.parent.open;this.parent.ontoggle?.()}
    return this.onclick?.()
  }
  scrollIntoView(options){this.scrolled=options}
  focus(){globalThis.document.activeElement=this}
  select(){}
  async decode(){}
}
class Observer{
  static all=[]
  constructor(callback){this.callback=callback;this.targets=new Set();Observer.all.push(this)}
  observe(target){this.targets.add(target)}
  unobserve(target){this.targets.delete(target)}
  disconnect(){this.targets.clear()}
}
globalThis.Option=class extends Element{constructor(label,value){super('option');this.value=value;this.textContent=label}}
globalThis.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),addEventListener(){}}
// Node 22 holds what ends a listener with a signal weakly, so after a garbage
// collection a panel which has ended would still react. A page removes it.
const page=Object.assign(new EventTarget(),{confirm:()=>true,addEventListener(type,listener,options){
  EventTarget.prototype.addEventListener.call(this,type,listener,options)
  options?.signal?.addEventListener('abort',()=>this.removeEventListener(type,listener),{once:true})
}})
globalThis.window=page
globalThis.IntersectionObserver=Observer
// The number beside the title of a section, and whether it is unfolded. A
// section which is mounted on its own is the root itself.
const sectionOf=(root,name)=>[root,...root.querySelectorAll('details')]
  .find(box=>box.tag==='details'&&box.querySelector('.section-title').textContent===name)
// The tiles of the Presets section, their names and the marked ones.
const presetRows=root=>sectionOf(root,'Presets').querySelector('.hair-library').children
  .map(box=>box.querySelector('.hair-card'))
const presetName=row=>row.querySelector('span').textContent
const presetNames=root=>presetRows(root).map(presetName)
const markedPresets=root=>presetRows(root).filter(row=>row.getAttribute('aria-pressed')==='true').map(presetName)
// The controls of the two sections have the same names. Those outside Presets,
// of the styles and of the worn card, come first.
const outside=(root,found)=>{
  const presets=sectionOf(root,'Presets')
  return found.find(node=>!presets?.contains(node))??found[0]
}
const labelled=(root,label)=>outside(root,root.querySelectorAll('select').filter(el=>el.getAttribute('aria-label')===label))
const counted=(root,name)=>sectionOf(root,name).querySelector('summary').querySelector('.hint').textContent
// What a list of presets leaves out is read with the look.
const listedRow=({look,...row})=>({updated:1,...row})
const goneRecord=()=>Object.assign(Error('This preset was removed from the library.'),{status:410})

async function load(entry,mocks){
  const out=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/.*/},({path,kind,importer})=>{
        if(kind==='entry-point')return
        // Other folders have an export-terms.js of their own.
        const key=Object.keys(mocks).find(k=>path.endsWith(k)&&
          (k!=='export-terms.js'||path==='./export-terms.js'&&/[\\/]hair-studio[\\/]/.test(importer)))
        if(key)return {path:key,namespace:'fixture'}
        if(kind==='dynamic-import')return {path,namespace:'unused'}
      })
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path]}))
      b.onLoad({filter:/.*/,namespace:'unused'},()=>({contents:''}))
    }}]})
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))
}
const names=list=>list.split(' ').map(n=>'export const '+n+'=(...a)=>globalThis.stub.'+n+'(...a)').join('\n')
// The module keeps this list, so each panel fills it anew.
globalThis.packages=[]
const {libraryPanel}=await load('src/hair-studio/library.js',{
  'preferences.js':names('preference pref setPref'),
  'export-terms.js':names('researchHair'),
  'storage.js':names('readHairLibrary saveHairstyle removeHairstyle updateHairstyle updateMarks readPresets readPresetLook savePreset updatePreset removePreset saveAsset listRecentHairstyles removeRecentHairstyle saveRecentHairstyle getAsset saveStrands'),
  'bake.js':names('readStyle'),
  'mannequin.js':names('hairThumbnail'),
  'groom/render.js':'export const groomDefaults={width:100,color:null,length:100,density:100}',
  'character-library.js':'export const hairPackages=globalThis.packages;'+names('installed readLibraryFile'),
  'project-catalog.js':'export const projectStore=new Proxy({},{get:(_,key)=>globalThis.projectStore[key]})',
  'i18n/engine.js':names('translate'),
  'metahuman-wardrobe.js':names('groomShelf styleBlock thumbnail wornStyle wearGroom wearStrands strandPair')
})
// The picture of worn strands, with their groom, skin and renderer made up.
const {strandPicture,keepStrands}=await load('src/hair-studio/groom/panel.js',{
  'preferences.js':names('preference pref setPref'),
  'storage.js':names('saveAsset getAsset saveStrands'),
  'groom/render.js':'export const groomDefaults={width:100,color:null,length:100,density:100}',
  'thumbnail.js':names('drawGroomPicture'),
  'skin.js':names('captureSkin decodeSkin'),
  'i18n/engine.js':names('translate'),
  'metahuman-wardrobe.js':names('strandPair')
})
// Brows and lashes use the same library. The lash picker has tests of its own.
const {faceLibraries}=await load('src/hair-studio/face-library.js',{
  'preferences.js':names('preference pref setPref'),
  'storage.js':names('readHairMarks removeHairstyle updateHairstyle updateMarks readPresets readPresetLook savePreset updatePreset removePreset saveAsset getAsset saveStrands'),
  'dental-panel.js':'export const lashLabel=id=>id;export const setLashes=(state,id)=>{state.head.lashes=id}',
  'groom/render.js':'export const groomDefaults={width:100,color:null,length:100,density:100}',
  'i18n/engine.js':names('translate'),
  'metahuman-wardrobe.js':names('groomShelf styleBlock thumbnail wornStyle wearStrands strandPair')
})

// A stand-in for the dialogs of the editor. close fires the event of the dialog,
// as a page does.
function modalStub({modals=[],titled=[],dialogs=[]}={}){
  return title=>{
    const main=new Element('root'),closers=[]
    const dialog=new Element('dialog'),head=new Element('div'),cross=new Element('button')
    head.className='modal-top'
    head.append(cross)
    dialog.append(head)
    dialog.addEventListener=(type,fn)=>closers.push(fn)
    modals.push(main)
    dialogs.push({dialog,cross})
    titled.push(title)
    return {main,dialog,close(){main.closed=true;for(const fn of closers)fn()}}
  }
}

// The Catalog control of a mounted library, and what it offers.
const origin=root=>{
  const field=labelled(root,'Catalog')
  return {field,shown:!field.parent.parent.hidden,offered:field.children.map(option=>option.value),value:field.value}
}
const settle=async()=>{for(let i=0;i<4;i++)await tick()}
const metahuman=()=>{
  let arrive
  const shelf=new Promise(done=>{arrive=done})
  return {shelf,arrive:()=>arrive({styles:{hair:[{set:'S',label:'Crop',length:'short'}]},reasons:{}}),
    fail:()=>arrive({styles:{hair:[]},reasons:{hair:'Set up the shared look first.'}})}
}

const view=(catalog='')=>({audience:'all',catalog,length:'all',page:0})
const moved='The Projects folder changed. Reopen the hair library and try again.'

test('with one catalog there is no Catalog control, and a figure without strands keeps the choice',async t=>{
  const kept=view('MetaHuman')
  const {root,titles}=await mount(t,{view:kept})
  assert.equal(origin(root).shown,false)
  assert.equal(titles()[0],'No hair')
  assert.equal(kept.catalog,'MetaHuman')
})

test('a saved style brings its catalog, deleting it falls back to All',async t=>{
  const late=metahuman()
  late.fail()
  const {root,remove,choose,titles,ctx}=await mount(t,{rows:[saved('a','waves',{catalog:'Film'})],shelf:late.shelf})
  assert.deepEqual(origin(root).offered,['','Film','Humanoit'])
  assert.equal(origin(root).shown,true)
  choose('Catalog','Film')
  const {field}=origin(root)
  field.focus()
  await remove('Saved a')
  assert.equal(ctx.hairLibrary.catalog,'')
  assert.equal(origin(root).shown,false)
  assert.equal(origin(root).field,field)
  assert.equal(titles()[0],'No hair')
})

test('late MetaHuman styles add their catalog and keep a remembered choice',async t=>{
  const late=metahuman()
  const kept=view('MetaHuman')
  const {root,titles,ctx,inStyles}=await mount(t,{view:kept,shelf:late.shelf})
  // Nothing of the other catalogs shows while the choice is loading.
  assert.deepEqual(titles(),[])
  assert.equal(origin(root).value,'MetaHuman')
  assert.equal(inStyles('.hair-empty').hidden,true)
  const {field}=origin(root)
  field.focus()
  late.arrive()
  await settle()
  assert.deepEqual(titles(),['Crop'])
  assert.deepEqual(origin(root).offered,['','Humanoit','MetaHuman'])
  assert.equal(ctx.hairLibrary.catalog,'MetaHuman')
  assert.equal(origin(root).field,field)
  assert.equal(document.activeElement,field)
})

test('without MetaHuman files there is no such catalog, only the reason',async t=>{
  const late=metahuman()
  const kept=view('MetaHuman')
  const {root,button,inStyles}=await mount(t,{view:kept,shelf:late.shelf})
  late.fail()
  await settle()
  assert.equal(kept.catalog,'')
  assert.equal(origin(root).shown,false)
  assert.equal(inStyles('.hair-missing').hidden,false)
  assert.ok(button('Open Packages',inStyles('.hair-missing')))
})

const slotFiles={hair:'groomHair',brows:'groomBrows',lashes:'groomLashes'}
// A style of strands of the library, and a character who wears its file.
const imported=(id,slot='hair',more={})=>({id,name:'Tail '+id,updated:1,catalog:'Imported',
  item:{id:'file',name:'Bought.hgr'},strands:{slot,skin:'skin',scale:1,settings:{}},...more})
const bought=(slot='hair')=>({[slotFiles[slot]]:{id:'file',name:'Bought.hgr'},groomSkin:{id:'skin'}})
const saved=(id,cut='waves',more={})=>({id,name:'Saved '+id,groom:settings(cut),color:'#112233',thumb:'t',updated:1,...more})
const file=name=>({name,file:name+'.hair',version:'v1',size:300,updated:1,hasThumbnail:true})

async function mount(t,{rows=[],recent=[],files=[],packages=[],store,view,look={hair:'none'},prefs={},shelf,marks={},
  presets=[],attachments={},worn=()=>null,styled,block=()=>null,read=true,errors=[],editing=false,stubs={}}={}){
  Observer.all=[]
  globalThis.packages.splice(0,Infinity,...packages)
  const calls={removed:[],saved:[],forgotten:[],read:[],thumbs:[],library:[],updated:[],marked:[],errors:[],rows:[],
    presets:[],edits:[],looks:[],strands:[],wornStrands:[]}
  // The folder as the panel changes it.
  let disk=rows,kept=presets
  globalThis.projectStore=store??{connected:true,listHairstyles:async()=>files,
    readHairstyle:async(row,thumb)=>{calls.thumbs.push(row.name);return new Uint8Array([255,216])}}
  // As storage does, a change of another folder than the open one is refused.
  const open=folder=>{
    if(folder!==globalThis.stub.folder)throw Error(moved)
  }
  globalThis.stub={preference:()=>false,researchHair:()=>false,translate:text=>text,folder:'A',read,
    pref:(key,initial)=>prefs[key]??initial,setPref:(key,value)=>{prefs[key]=value},
    listHairstyles:async()=>disk,listRecentHairstyles:async()=>recent,
    readMarks:async()=>structuredClone(marks),
    readHairLibrary:async()=>{
      const {folder,read}=globalThis.stub
      const [rows,found]=await Promise.all([globalThis.stub.listHairstyles(),globalThis.stub.readMarks()])
      return {rows,marks:found,folder,read}
    },
    readPresets:async()=>{
      const {folder,read}=globalThis.stub
      return {presets:kept.map(listedRow).sort((a,b)=>b.updated-a.updated),folder,read}
    },
    readPresetLook:async(id,folder)=>{
      open(folder)
      calls.looks.push(id)
      const row=kept.find(found=>found.id===id)
      if(!row)throw goneRecord()
      return structuredClone(row.look)
    },
    savePreset:async(preset,folder)=>{
      open(folder)
      const row={id:'p'+calls.presets.length,updated:2,...preset}
      calls.presets.push(['save',preset])
      kept=[...kept,row]
      return listedRow(row)
    },
    updatePreset:async(id,change,folder)=>{
      open(folder)
      calls.presets.push(['update',id,change])
      kept=kept.map(row=>row.id===id?{...row,...change}:row)
    },
    removePreset:async(id,folder)=>{
      open(folder)
      calls.presets.push(['remove',id])
      kept=kept.filter(row=>row.id!==id)
    },
    readStyle:()=>structuredClone(styled),saveAsset:async()=>({id:'mesh'}),
    updateHairstyle:async(id,patch,folder)=>{
      open(folder)
      calls.updated.push([id,patch])
      disk=disk.map(row=>row.id===id?Object.fromEntries(Object.entries({...row,...patch}).filter(([,value])=>value!==null)):row)
    },
    updateMarks:async(changes,folder)=>{
      open(folder)
      calls.marked.push(changes)
      for(const [key,change] of Object.entries(changes))marks[key]={...marks[key],...change}
    },
    removeHairstyle:async(id,folder)=>{
      open(folder)
      calls.removed.push(id)
      disk=disk.filter(row=>row.id!==id)
    },
    removeRecentHairstyle:async(history,id)=>{calls.forgotten.push([history,id])},
    saveHairstyle:async row=>{calls.saved.push(row.name);calls.rows.push(row);return {...row,id:'new',updated:2}},
    installed:async item=>item.installed,
    readLibraryFile:async key=>{calls.library.push(key);return new Uint8Array([1])},
    hairThumbnail:()=>'t',
    groomShelf:()=>shelf,styleBlock:block,wornStyle:worn,thumbnail:async()=>null,
    // The worn strands and the style which the folder keeps of them.
    strandPair:async(ctx,slot)=>({slot,item:ctx.s.attachments[slotFiles[slot]],skin:ctx.s.attachments.groomSkin.id,
      scale:1,settings:{}}),
    saveStrands:async({slot,item,skin,scale,settings,name},folder)=>{
      open(folder)
      calls.strands.push(name)
      let row=disk.find(found=>found.strands?.slot===slot&&found.item.id===item.id&&found.strands.skin===skin)
      if(!row){
        row={id:'kept'+disk.length,updated:2,name,catalog:'Imported',item,strands:{slot,skin,scale,settings}}
        disk=[row,...disk]
      }
      return row
    },
    wearStrands:async(ctx,slot,row)=>{
      calls.wornStrands.push(row.id)
      return {state:{...ctx.snapshot(),attachments:{[slotFiles[slot]]:{...row.item,libraryId:row.id},groomSkin:{id:'own'}}}}
    }}
  Object.assign(globalThis.stub,stubs)
  let abort
  const root=new Element('root'),menus=[],modals=[],titled=[],dialogs=[]
  // As the editor does, an edit which asks for the panel builds it anew.
  let watchers=[]
  const build=()=>{
    watchers=[]
    // The presets section of the edit screen stays while the panel is built anew.
    if(editing&&abort)return ctx.watch(ctx.hairLibrary.presets.mark)
    abort?.abort()
    abort=new AbortController()
    root.replaceChildren(libraryPanel(ctx,editing?{editing,signal:abort.signal,strands:!!shelf}:
      {signal:abort.signal,strands:!!shelf,generate(){},remove(){},edit(){},forget(){}}))
  }
  const ctx={s:{hairHistoryId:'h',look,attachments},undo:[],tab:'Hair',sub:'Hairstyle',open:new Map(),hairLibrary:view,
    stage:{renderer:{},figure:{studio:{root:{visible:true}},grooms:{view:()=>undefined}}},
    showMenu:(anchor,choices)=>menus.push(choices),
    modal:modalStub({modals,titled,dialogs}),
    watch:fn=>{watchers.push(fn);fn()},notify(){},preferences(){},error:e=>calls.errors.push(e.message),
    task:async(label,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),replace:async next=>{ctx.s=next},focus(){},
    refresh:()=>{for(const fn of watchers)fn()},
    edit:(write,phase,options={})=>{
      const before=structuredClone(ctx.s)
      calls.edits.push(before)
      ctx.undo.push({s:before})
      write(ctx.s)
      if(options.panel)build()
    }}
  build()
  t.after(()=>{
    abort.abort()
    assert.deepEqual(calls.errors,errors)
  })
  for(let i=0;i<4;i++)await tick()
  // The controls of the Hairstyles section.
  const inStyles=selector=>sectionOf(root,'Hairstyles').querySelector(selector)
  const grid=()=>inStyles('.hair-library')
  const titles=()=>grid().children.map(tile=>tile.querySelector('span')?.textContent??tile.textContent)
  const tile=name=>grid().querySelectorAll('.hair-card').find(card=>card.getAttribute('aria-label')==='Apply '+name)
  const tool=label=>outside(root,root.querySelectorAll('button').filter(b=>b.getAttribute('aria-label')===label))
  // Opens the menu of a tile and takes one of its choices.
  const menu=(name,choice)=>{
    tool('Manage '+name).click()
    return menus.at(-1).find(([label])=>label===choice)[2]()
  }
  // Chooses in the last dialog.
  const pick=(label,value)=>{
    const field=modals.at(-1).querySelectorAll('select').find(el=>el.getAttribute('aria-label')===label)
    field.value=value
    field.onchange?.()
    return field
  }
  const button=(label,from=root)=>outside(from,from.querySelectorAll('button').filter(b=>b.textContent===label))
  const choose=(label,value)=>{
    const field=labelled(root,label)
    field.value=value
    field.onchange()
  }
  const count=()=>inStyles('.hair-pager').querySelector('.hint').textContent
  const sizes=()=>labelled(root,'Tiles per page')
  const chosen=()=>inStyles('.hair-selection').querySelector('.hint').textContent
  // Takes Delete from the menu of a tile and answers its dialog.
  const remove=async name=>{
    menu(name,'Delete')
    await button('Delete',modals.at(-1)).click()
  }
  const preset=name=>presetRows(root).find(row=>presetName(row)===name)
  return {root,ctx,calls,menus,modals,titled,dialogs,get abort(){return abort},grid,titles,tile,tool,button,choose,count,
    sizes,menu,remove,preset,pick,chosen,marks,inStyles}
}

test('the list is paged, No hair leads the first page and every tile names its catalog',async t=>{
  const {grid,titles,count,tool,tile}=await mount(t,{rows:[saved('a')]})
  assert.deepEqual(titles().slice(0,6),['No hair','Saved a','Silk','Bob','Waves','Curls'])
  assert.equal(grid().children.length,12)
  assert.equal(count(),'1–11 of 13')
  assert.equal(tool('Previous page').disabled,true)
  assert.equal(tile('Saved a').textContent,'Saved a')
  assert.match(tile('Bob').textContent,/Humanoit$/)
  tool('Next page').click()
  assert.equal(grid().children.length,2)
  assert.equal(count(),'12–13 of 13')
})

test('a changed filter returns to the first page, and an empty result offers to clear',async t=>{
  const {ctx,titles,count,tool,button,choose,grid,inStyles}=await mount(t)
  tool('Next page').click()
  assert.equal(ctx.hairLibrary.page,1)
  button('Men').click()
  assert.equal(ctx.hairLibrary.page,0)
  assert.equal(button('Men').getAttribute('aria-pressed'),'true')
  assert.ok(!titles().includes('No hair')&&!titles().includes('Bob'))
  button('All').click()
  choose('Length','medium')
  assert.deepEqual(titles(),['Silk','Bob','Waves','Curls','Layered lob'])
  // No built-in cut has such a length, so the list is empty.
  choose('Length','none')
  assert.equal(grid().children.length,0)
  assert.equal(inStyles('.hair-empty').hidden,false)
  assert.equal(inStyles('.hair-pager').hidden,true)
  button('Clear filters').click()
  assert.equal(inStyles('.hair-empty').hidden,true)
  assert.equal(count(),'1–11 of 12')
})

test('one click wears a procedural cut in the colour worn now',async t=>{
  const {ctx,tile}=await mount(t,{look:{hair:'none',hairColor:'#445566'}})
  await tile('Silk').click()
  assert.equal(ctx.s.look.groom.cut,'silk')
  assert.equal(ctx.s.look.hairColor,'#445566')
})

test('a recent copy of a saved style is listed once and the saved one is pressed',async t=>{
  const rows=[saved('a','bob')]
  const copy={...rows[0],id:undefined,recentId:'r',name:'Copy',groom:{...rows[0].groom,recentId:'r'}}
  const other={...copy,recentId:'s',name:'Other',color:'#000000'}
  const look={hair:'studio',hairColor:'#112233',groom:{...settings('bob'),recentId:'r'}}
  const {tile}=await mount(t,{rows,recent:[copy,other],look})
  assert.equal(tile('Copy'),undefined)
  assert.ok(tile('Other'))
  assert.equal(tile('Saved a').getAttribute('aria-pressed'),'true')
})

test('a click on the worn cut puts its recipe back in one step, and keeps the color',async t=>{
  const look={hair:'studio',hairColor:'#aa0000',head:'cap',groom:{...settings('silk'),frizz:99,title:'Mine'}}
  const {ctx,tile,calls}=await mount(t,{look})
  assert.equal(tile('Silk').getAttribute('aria-pressed'),'true')
  await tile('Silk').click()
  assert.equal(calls.edits.length,1)
  assert.deepEqual([ctx.s.look.groom.frizz,ctx.s.look.groom.title,ctx.s.look.hairColor,ctx.s.look.head],
    [settings('silk').frizz,'Mine','#aa0000','cap'])
  // Nothing differs any more, so there is no step.
  await tile('Silk').click()
  assert.equal(calls.edits.length,1)
})

test('entries which arrive later leave the tiles which stay, and the focus, in place',async t=>{
  let arrive
  const late=new Promise(done=>{arrive=done})
  const {tile,titles,grid,inStyles}=await mount(t,{recent:late})
  const silk=tile('Silk'),box=silk.parent
  silk.focus()
  arrive([{recentId:'r',name:'Fresh',groom:settings('waves'),color:'#112233',thumb:'t',updated:1}])
  for(let i=0;i<4;i++)await tick()
  assert.deepEqual(titles().slice(0,6),['No hair','Fresh','Silk','Bob','Waves','Curls'])
  assert.equal(tile('Silk'),silk)
  assert.ok(grid().children.includes(box))
  assert.equal(document.activeElement,silk)
  assert.equal(inStyles('.hair-pager').querySelector('.hint').getAttribute('role'),'status')
})

test('every tile is named by its style, the catalog only describes it',async t=>{
  const {tile}=await mount(t,{rows:[saved('a','waves',{catalog:'Men'})]})
  assert.equal(tile('Saved a').getAttribute('aria-description'),'Men')
  assert.equal(tile('Bob').getAttribute('aria-description'),'Humanoit')
  const hint=tile('Saved a').querySelector('.hint').querySelector('span')
  assert.equal(hint.getAttribute('translate'),'no')
})

test('deleting a saved style removes its row and tile',async t=>{
  const {remove,calls,titles}=await mount(t,{rows:[saved('a'),saved('b')]})
  await remove('Saved a')
  assert.deepEqual(calls.removed,['a'])
  assert.ok(!titles().includes('Saved a')&&titles().includes('Saved b'))
})

const folderChanged=async()=>{
  window.dispatchEvent(new Event('humanoit-projects-changed'))
  await settle()
}

test('an open panel follows the folder, and applies what the new one holds',async t=>{
  const {ctx,titles,tile}=await mount(t,{rows:[saved('a')]})
  globalThis.stub.listHairstyles=async()=>[saved('a','bob'),saved('b')]
  await folderChanged()
  assert.ok(titles().includes('Saved b'))
  await tile('Saved a').click()
  assert.equal(ctx.s.look.groom.cut,'bob')
})

test('a late list neither replaces a newer one nor brings a deleted style back',async t=>{
  const {remove,titles}=await mount(t,{rows:[saved('a')]})
  const late=Promise.withResolvers()
  globalThis.stub.listHairstyles=()=>late.promise
  await folderChanged()
  globalThis.stub.listHairstyles=async()=>[saved('b')]
  await folderChanged()
  late.resolve([saved('c')])
  await settle()
  assert.ok(titles().includes('Saved b')&&!titles().includes('Saved c'))
  // Asked before the deletion, answered after it.
  const stale=Promise.withResolvers()
  globalThis.stub.listHairstyles=()=>stale.promise
  await folderChanged()
  globalThis.stub.listHairstyles=async()=>[]
  await remove('Saved b')
  stale.resolve([saved('b')])
  await settle()
  assert.ok(!titles().includes('Saved b'))
})

test('a late list does not lose a style which was saved meanwhile',async t=>{
  const recent=[{recentId:'r',name:'Fresh',groom:settings('waves'),color:'#112233',thumb:'t',updated:1}]
  const {tool,menus,modals,button,titles}=await mount(t,{recent})
  const stale=Promise.withResolvers()
  globalThis.stub.listHairstyles=()=>stale.promise
  await folderChanged()
  globalThis.stub.listHairstyles=async()=>[saved('n','waves',{name:'Kept'})]
  tool('Manage Fresh').click()
  menus[0][0][2]()
  await button('Save to library',modals[0]).click()
  stale.resolve([])
  await settle()
  assert.ok(titles().includes('Kept'))
})

test('a recent style is added to the library from its menu, or removed from the project',async t=>{
  const recent=[{recentId:'r',name:'Fresh',groom:settings('waves'),color:'#112233',thumb:'t',updated:1}]
  const {tool,menus,modals,calls,button,titles}=await mount(t,{recent})
  tool('Manage Fresh').click()
  menus[0][0][2]()
  await button('Save to library',modals[0]).click()
  assert.deepEqual(calls.saved,['Fresh'])
  assert.equal(titles().filter(name=>name==='Fresh').length,1)
  await menus[0][1][2]()
  assert.deepEqual(calls.forgotten,[['h','r']])
})

test('the workspace folder is connected by a click and refreshed on demand',async t=>{
  let files=[],connected=false
  const store={get connected(){return connected},choose:async()=>{connected=true;window.dispatchEvent(new Event('humanoit-projects-changed'))},
    listHairstyles:async()=>files,readHairstyle:async()=>new Uint8Array()}
  const {button,tool,tile,inStyles}=await mount(t,{store})
  const workspace=inStyles('.hair-workspace')
  assert.equal(workspace.hidden,false)
  await button('Choose Projects folder').click()
  for(let i=0;i<4;i++)await tick()
  assert.match(workspace.textContent,/Put \.hair files/)
  files=[file('First')]
  await tool('Refresh workspace hairstyles').click()
  for(let i=0;i<4;i++)await tick()
  assert.equal(tile('First').textContent,'First')
  assert.equal(tool('Manage First'),undefined)
})

test('pictures are read for the visible page only',async t=>{
  const files=Array.from({length:16},(_,i)=>file('F'+i))
  const packages=[{id:'p',title:'Package',keys:['picture','hair'],installed:true}]
  const {tool,calls,grid}=await mount(t,{files,packages})
  const observed=()=>Observer.all.flatMap(o=>[...o.targets])
  assert.equal(observed().length,11)
  const first=observed()
  tool('Next page').click()
  // F11 to F15 and the package are on the second page. The first ones are let go.
  assert.equal(observed().length,5)
  assert.ok(observed().every(target=>!first.includes(target)&&grid().children.includes(target)))
  // The package may have shown before the folder answered. It is read once.
  assert.deepEqual(calls.library,['picture'])
  // No workspace picture is read before its tile comes into view.
  assert.deepEqual(calls.thumbs,[])
})

test('a package which is not installed is offered in its place',async t=>{
  const {grid,choose}=await mount(t,{rows:[saved('a','waves',{catalog:'Film'})],
    packages:[{id:'p',title:'Package',keys:['a','b'],installed:false}]})
  choose('Length','long')
  choose('Catalog','Humanoit')
  const offers=grid().querySelectorAll('.hair-card').filter(card=>card.getAttribute('aria-label')==='Package · Packages')
  assert.equal(offers.length,1)
})

const many=Array.from({length:40},(_,i)=>file('F'+i))

test('a stored page size which is not offered gives 12',async t=>{
  const {grid,sizes}=await mount(t,{files:many,prefs:{hairPageSize:7}})
  assert.equal(grid().children.length,12)
  assert.equal(sizes().value,'12')
})

test('the chosen page size is stored and used by the next panel',async t=>{
  const prefs={}
  const first=await mount(t,{files:many,prefs})
  const field=first.sizes()
  field.focus()
  first.choose('Tiles per page','24')
  assert.equal(prefs.hairPageSize,24)
  assert.equal(first.grid().children.length,24)
  // The panel is not built anew, so the focus stays.
  assert.equal(first.sizes(),field)
  assert.equal(document.activeElement,field)
  first.abort.abort()
  const second=await mount(t,{files:many,prefs})
  assert.equal(second.grid().children.length,24)
  assert.equal(second.sizes().value,'24')
})

test('a size change keeps the first visible style on the page',async t=>{
  const {ctx,titles,tool,choose,count}=await mount(t,{files:many})
  for(let i=0;i<3;i++)tool('Next page').click()
  const [first]=titles()
  assert.equal(count(),'36–47 of 52')
  choose('Tiles per page','24')
  assert.equal(ctx.hairLibrary.page,1)
  assert.ok(titles().includes(first),first)
  const [held]=titles()
  choose('Tiles per page','12')
  assert.equal(ctx.hairLibrary.page,2)
  assert.ok(titles().includes(held),held)
  choose('Tiles per page','48')
  assert.equal(ctx.hairLibrary.page,0)
  assert.equal(count(),'1–47 of 52')
})

test('the size is offered above 12 cells, the arrows with more than one page',async t=>{
  const {sizes,tool,choose,button,count,inStyles}=await mount(t)
  const offered=()=>!sizes().parent.hidden
  const arrows=()=>[tool('Previous page'),tool('Next page')].map(b=>!b.hidden)
  // Twelve cuts and No hair make 13 cells.
  assert.equal(offered(),true)
  assert.deepEqual(arrows(),[true,true])
  choose('Tiles per page','24')
  assert.equal(offered(),true)
  assert.deepEqual(arrows(),[false,false])
  assert.equal(inStyles('.hair-pager').hidden,false)
  assert.equal(count(),'1–12 of 12')
  button('Men').click()
  assert.equal(offered(),false)
  assert.deepEqual(arrows(),[false,false])
})

test('12 cells fit the smallest page, so no size is offered',async t=>{
  const {sizes,choose,grid}=await mount(t,{rows:[saved('a','waves',{catalog:'Film'})]})
  // A filtered list has no No hair: the 12 cuts are all its cells.
  choose('Catalog','Humanoit')
  assert.equal(grid().children.length,12)
  assert.equal(sizes().parent.hidden,true)
})

// Brows and lashes of one MetaHuman, each with its own library. brows and lashes
// are the roots of the sections, tools(root) reads the controls of one.
async function mountFaces(t,{marks={},brows=[],lashes=[],prefs={},pref,errors=[]}={}){
  const calls={marked:[],errors:[],reads:0,pictures:[]},menus=[],modals=[],titled=[]
  globalThis.stub={pref:pref??((key,initial)=>prefs[key]??initial),setPref:(key,value)=>{prefs[key]=value},
    translate:text=>text,
    readHairMarks:async()=>{calls.reads++;return {rows:[],marks:structuredClone(marks),folder:'A',read:true}},
    readPresets:async()=>({presets:[],folder:'A',read:true}),
    updateMarks:async changes=>{
      calls.marked.push(changes)
      for(const [key,change] of Object.entries(changes))marks[key]={...marks[key],...change}
    },
    groomShelf:async()=>({styles:{brows,lashes},reasons:{}}),styleBlock:()=>null,wornStyle:()=>null,
    thumbnail:async id=>{calls.pictures.push(id)}}
  const ctx={s:{look:{},head:{},attachments:{}},tab:'Hair',sub:'Brows & lashes',open:new Map(),
    stage:{figure:{grooms:{view:()=>undefined}}},showMenu:(anchor,choices)=>menus.push(choices),
    modal:modalStub({modals,titled}),watch(){},preferences(){},focus(){},error:e=>calls.errors.push(e.message)}
  const build=async()=>{
    ctx.clearHairPanel?.()
    ctx.clearHairPanel=null
    const lists=faceLibraries(ctx,{brows:[],lashes:[]}),root=new Element('root')
    root.append(lists.brows,lists.lashes)
    await settle()
    return {root,...lists}
  }
  t.after(()=>{
    ctx.clearHairPanel()
    assert.deepEqual(calls.errors,errors)
  })
  return {ctx,calls,menus,modals,titled,build,...await build()}
}
const tools=root=>{
  const named=label=>root.querySelectorAll('button').find(b=>b.getAttribute('aria-label')===label||b.textContent===label)
  const select=label=>root.querySelectorAll('select').find(el=>el.getAttribute('aria-label')===label)
  return {
    named,select,
    titles:()=>root.querySelector('.hair-library').children.map(tile=>tile.querySelector('span')?.textContent??tile.textContent),
    choose(label,value){
      const found=select(label)
      found.value=value
      found.onchange()
    },
    offered:()=>select('Catalog').children.map(option=>option.value),
    chosen:()=>root.querySelector('.hair-selection').querySelector('.hint').textContent
  }
}
const epic=(prefix,n)=>Array.from({length:n},(_,i)=>({set:prefix+'_S_'+i,label:'Style '+i,thumbnail:'p'+i}))
const sizeFields=root=>root.querySelectorAll('select').filter(el=>el.getAttribute('aria-label')==='Tiles per page')
const grids=root=>root.querySelectorAll('.hair-library').map(grid=>grid.children.length)

test('brows and lashes follow one size together, each in range',async t=>{
  Observer.all=[]
  const {ctx,root,calls}=await mountFaces(t,{brows:epic('Eyebrows',30),lashes:epic('Eyelashes',30)})
  const fields=sizeFields(root)
  const next=root.querySelectorAll('button').filter(b=>b.getAttribute('aria-label')==='Next page')
  assert.deepEqual(grids(root),[12,12])
  next[1].click()
  next[1].click()
  assert.equal(ctx.hairLibrary.lashes.page,2)
  fields[0].value='24'
  fields[0].onchange()
  // Brows stay on their first page, lashes leave the page which is gone.
  assert.deepEqual(grids(root),[24,14])
  assert.deepEqual(fields.map(el=>el.value),['24','24'])
  assert.deepEqual([ctx.hairLibrary.brows.page,ctx.hairLibrary.lashes.page],[0,1])
  // No picture is read before its tile comes into view.
  assert.deepEqual(calls.pictures,[])
  ctx.clearHairPanel()
  fields[0].value='48'
  fields[0].onchange()
  assert.deepEqual(grids(root),[24,14])
})

test('brows and lashes are two named groups with catalogs of their own',async t=>{
  const marks={'brows:default':{catalog:'Arch'},'lashes:LongCurl':{catalog:'Curly'},'preset:silk':{catalog:'Film'}}
  const {ctx,brows,lashes}=await mountFaces(t,{marks,brows:epic('Eyebrows',1),lashes:epic('Eyelashes',1)})
  assert.deepEqual([brows,lashes].map(root=>[root.getAttribute('role'),root.getAttribute('aria-label')]),
    [['group','Brows'],['group','Lashes']])
  assert.deepEqual(tools(brows).offered(),['','Arch','MetaHuman'])
  assert.deepEqual(tools(lashes).offered(),['','Curly','Humanoit','MetaHuman'])
  const before=tools(lashes).titles()
  tools(brows).choose('Catalog','Arch')
  assert.deepEqual(tools(brows).titles(),['Natural'])
  assert.deepEqual(tools(lashes).titles(),before)
  assert.deepEqual([ctx.hairLibrary.catalog,ctx.hairLibrary.brows.catalog,ctx.hairLibrary.lashes.catalog],['','Arch',''])
  const hair=await mount(t,{marks,view:ctx.hairLibrary})
  assert.deepEqual(origin(hair.root).offered,['','Film','Humanoit'])
})

test('deleting a catalog in one section leaves the marks of the others, listed or not',async t=>{
  const keys={
    brows:['brows:default','metahuman:Eyebrows_M_Gone'],
    lashes:['lashes:LongCurl','metahuman:Eyelashes_S_Gone'],
    hair:['preset:silk','metahuman:X']
  }
  const all=()=>Object.fromEntries(Object.values(keys).flat().map(key=>[key,{catalog:'Film'}]))
  const cleared=slot=>[Object.fromEntries(keys[slot].map(key=>[key,{catalog:''}]))]
  for(const slot of ['brows','lashes']){
    // A second catalog, without which there is no filter.
    const faces=await mountFaces(t,{marks:all(),brows:epic('Eyebrows',1)})
    tools(faces[slot]).choose('Catalog','Film')
    tools(faces[slot]).named('Delete catalog').click()
    assert.match(faces.modals[0].textContent,/The styles stay in the library\./)
    await tools(faces.modals[0]).named('Delete catalog').click()
    assert.deepEqual(faces.calls.marked,cleared(slot),slot)
  }
  const {choose,tool,button,modals,calls}=await mount(t,{marks:all()})
  choose('Catalog','Film')
  tool('Delete catalog').click()
  await button('Delete catalog',modals[0]).click()
  assert.deepEqual(calls.marked,cleared('hair'))
})

test('brows and lashes have a catalog only: no audience, length or type, and nothing built in is deleted',async t=>{
  const {brows,lashes,menus,modals,titled}=await mountFaces(t,{brows:epic('Eyebrows',1)})
  for(const root of [brows,lashes]){
    const {named,select}=tools(root)
    assert.deepEqual(['Women','Men'].map(named),[undefined,undefined])
    assert.equal(select('Length'),undefined)
  }
  assert.equal(tools(brows).named('Apply Natural').textContent,'NaturalHumanoit')
  tools(brows).named('Manage Natural').click()
  assert.deepEqual(menus[0].map(([label])=>label),['Catalog'])
  menus[0][0][2]()
  assert.deepEqual(titled,['Catalog'])
  assert.ok(tools(modals[0]).select('Catalog'))
  assert.equal(tools(modals[0]).select('Type'),undefined)
})

test('lashes are selected across pages, and the focus returns to what opened a dialog',async t=>{
  const {lashes,modals,calls,titled}=await mountFaces(t,{lashes:epic('Eyelashes',20)})
  const {named,chosen}=tools(lashes)
  named('Select').click()
  await named('Apply ShortSparse').click()
  named('Next page').click()
  await named('Apply Style 9').click()
  assert.equal(chosen(),'2 selected')
  const marking=lashes.querySelector('.hair-selection').querySelector('button')
  assert.equal(marking.textContent,'Catalog')
  marking.click()
  assert.deepEqual(titled,['Catalog'])
  tools(modals[0]).named('Cancel').click()
  assert.equal(document.activeElement,marking)
  marking.click()
  const pick=tools(modals[1]).select('Catalog')
  pick.value='new'
  pick.onchange()
  modals[1].querySelector('input').value='Film'
  await tools(modals[1]).named('Save').click()
  assert.deepEqual(calls.marked,[{'lashes:ShortSparse':{catalog:'Film'},'metahuman:Eyelashes_S_9':{catalog:'Film'}}])
  assert.deepEqual(tools(lashes).offered(),['','Film','Humanoit','MetaHuman'])
})

test('the end of the panel stops both lists',async t=>{
  const {ctx,calls}=await mountFaces(t)
  assert.equal(calls.reads,2)
  const changed=async()=>{
    window.dispatchEvent(new Event('humanoit-projects-changed'))
    await settle()
  }
  await changed()
  assert.equal(calls.reads,4)
  ctx.clearHairPanel()
  await changed()
  assert.equal(calls.reads,4)
})

// Last of the lists: the refused size stays with the module.
test('a size which the storage refuses holds for every grid until a reload',async t=>{
  const {build,root}=await mountFaces(t,{pref:(key,initial)=>initial,
    brows:epic('Eyebrows',30),lashes:epic('Eyelashes',30)})
  tools(root).choose('Tiles per page','24')
  assert.deepEqual(grids(root),[24,24])
  const again=(await build()).root
  assert.deepEqual(grids(again),[24,24])
  assert.deepEqual(sizeFields(again).map(el=>el.value),['24','24'])
})

// ---- catalogs and types

const film=(id,more={})=>saved(id,'waves',{catalog:'Film',...more})
const field=(main,label)=>main.querySelectorAll('select').find(el=>el.getAttribute('aria-label')===label)

test('catalogs named like control values stay apart',async t=>{
  const {root,choose,titles}=await mount(t,{rows:[saved('a','waves',{catalog:'all'}),saved('b','waves',{catalog:'a,b'})]})
  assert.deepEqual(origin(root).offered,['','a,b','all','Humanoit'])
  choose('Catalog','all')
  assert.deepEqual(titles(),['Saved a'])
  choose('Catalog','a,b')
  assert.deepEqual(titles(),['Saved b'])
  assert.equal(origin(root).field.children[1].getAttribute('translate'),'no')
})

test('a chosen catalog which has no style left gives way to All',async t=>{
  const late=metahuman()
  late.fail()
  const kept=view('Gone')
  const {titles}=await mount(t,{view:kept,shelf:late.shelf})
  assert.equal(kept.catalog,'')
  assert.equal(titles()[0],'No hair')
})

test('a style without a type shows only under All, and marks change built-in ones',async t=>{
  const {button,titles,choose}=await mount(t,{rows:[saved('a'),saved('m','waves',{type:'men'})],
    marks:{'preset:bob':{type:'',catalog:''},'preset:silk':{catalog:'Film',type:'men'}}})
  button('Men').click()
  assert.ok(titles().includes('Saved m')&&titles().includes('Silk'))
  assert.ok(!titles().includes('Saved a'))
  button('Women').click()
  assert.ok(!titles().includes('Bob'))
  button('All').click()
  choose('Catalog','Film')
  assert.deepEqual(titles(),['Silk'])
})

test('the worn card names the catalog of the worn style',async t=>{
  const groom={...settings('waves'),libraryId:'a'}
  const {root}=await mount(t,{rows:[film('a')],look:{hair:'studio',hairColor:'#112233',groom}})
  assert.equal(root.querySelector('.hair-worn-text').querySelector('.hint').textContent,'Film')
})

test('until the first answer nothing can be changed',async t=>{
  const late=Promise.withResolvers()
  const {button,tool}=await mount(t,{rows:late.promise})
  assert.equal(button('Select').disabled,true)
  assert.equal(tool('Manage Silk').disabled,true)
  assert.equal(tool('Delete catalog').disabled,true)
  late.resolve([])
  await settle()
  assert.equal(button('Select').disabled,false)
  assert.equal(tool('Manage Silk').disabled,false)
})

test('styles are selected across pages, and only what differs is left as it is',async t=>{
  const {button,tile,tool,calls,chosen,modals,root,pick,menus}=await mount(t,
    {rows:[film('a',{type:'men'})]})
  assert.equal(button('Select').getAttribute('aria-pressed'),'false')
  button('Select').click()
  assert.equal(button('Select').getAttribute('aria-pressed'),'true')
  assert.equal(tool('Manage Silk').parent.parent.className,'hair-library selecting')
  assert.equal(button('Catalog and type').disabled,true)
  await tile('Saved a').click()
  await tile('Silk').click()
  tool('Next page').click()
  await tile('Slicked back').click()
  assert.equal(chosen(),'3 selected')
  assert.equal(tile('Slicked back').getAttribute('aria-pressed'),'true')
  button('Catalog and type').click()
  const [main]=modals
  // Film and Humanoit, men and none: each starts as it is.
  assert.equal(field(main,'Catalog').value,'keep')
  assert.equal(field(main,'Type').value,'keep')
  pick('Type','women')
  await button('Save',main).click()
  assert.equal(calls.marked.length,1)
  assert.deepEqual(calls.marked[0],{'preset:silk':{type:'women'},'preset:slickBack':{type:'women'}})
  assert.deepEqual(calls.updated,[['a',{type:'women'}]])
  assert.equal(main.closed,true)
  assert.equal(document.activeElement,button('Catalog and type'))
  button('Done').click()
  assert.equal(button('Select').getAttribute('aria-pressed'),'false')
  assert.equal(root.querySelector('.hair-selection').hidden,true)
  assert.equal(tile('Slicked back').getAttribute('aria-pressed'),'false')
})

test('what a filter hides is no longer selected, and a click there wears nothing',async t=>{
  const {ctx,button,tile,chosen}=await mount(t)
  button('Select').click()
  await tile('Silk').click()
  await tile('Bob').click()
  assert.equal(ctx.s.look.hair,'none')
  button('Women').click()
  assert.equal(chosen(),'1 selected')
})

test('a heavy MetaHuman style can be selected, though not worn',async t=>{
  const shelf=Promise.resolve({styles:{hair:[{set:'H',label:'Heavy',length:'long'}]},reasons:{}})
  const {button,tile,chosen}=await mount(t,{shelf,block:()=>({caption:'Too heavy',reason:'Too heavy.'})})
  const find=()=>tile('Heavy · Too heavy')
  while(!find())button('Select').parent.parent.querySelectorAll('button')
    .find(b=>b.getAttribute('aria-label')==='Next page').click()
  assert.equal(find().disabled,true)
  button('Select').click()
  assert.equal(find().disabled,false)
  await find().click()
  assert.equal(chosen(),'1 selected')
  button('Done').click()
  assert.equal(find().disabled,true)
})

test('the menu of a tile changes one style and keeps the focus on it',async t=>{
  const {menu,button,modals,calls,pick,tool,titled}=await mount(t)
  menu('Bob','Catalog and type')
  assert.deepEqual(titled,['Catalog and type'])
  const [main]=modals
  assert.equal(field(main,'Catalog').value,'name:Humanoit')
  assert.equal(field(main,'Type').value,'women')
  const input=main.querySelector('input')
  // The name stands in the Catalog row, below its list.
  const list=field(main,'Catalog').parent,column=input.parent
  assert.deepEqual(column.children,[list,input])
  assert.equal(column.parent.querySelector('.line-label').textContent,'Catalog')
  assert.equal(input.hidden,true)
  pick('Catalog','new')
  assert.equal(input.hidden,false)
  assert.equal(document.activeElement,input)
  await button('Save',main).click()
  // A new catalog without a name keeps the dialog open.
  assert.equal(main.closed,undefined)
  assert.equal(document.activeElement,main.querySelector('input'))
  main.querySelector('input').value='  humanoit '
  pick('Type','')
  await button('Save',main).click()
  // An existing name in other letters is that catalog, with its own spelling.
  assert.deepEqual(calls.marked,[{'preset:bob':{catalog:'Humanoit',type:''}}])
  assert.equal(document.activeElement,tool('Manage Bob'))
})

test('a catalog is deleted and its styles stay, also the hidden ones',async t=>{
  const late=metahuman()
  late.fail()
  const hidden={...film('old'),groom:{...settings('bob'),cut:'Hair_M_BobStraight'}}
  const {tool,choose,button,modals,calls,titled,ctx}=await mount(t,{shelf:late.shelf,rows:[film('a'),hidden],
    marks:{'preset:silk':{catalog:'film'},'metahuman:X':{catalog:'Film'}}})
  choose('Catalog','Film')
  assert.equal(tool('Delete catalog').hidden,false)
  tool('Delete catalog').click()
  assert.deepEqual(titled,['Delete catalog?'])
  await button('Delete catalog',modals[0]).click()
  assert.deepEqual(calls.removed,[])
  assert.deepEqual(calls.updated,[['a',{catalog:null}],['old',{catalog:null}]])
  assert.deepEqual(calls.marked,[{'preset:silk':{catalog:''},'metahuman:X':{catalog:''}}])
  assert.equal(ctx.hairLibrary.catalog,'')
  assert.equal(document.activeElement,button('Select'))
  assert.equal(tool('Delete catalog').hidden,true)
})

test('deleting a catalog with its styles removes only those in view',async t=>{
  const hidden={...film('old'),groom:{...settings('bob'),cut:'Hair_M_BobStraight'}}
  const {tool,choose,button,modals,calls}=await mount(t,{rows:[film('a'),film('b'),hidden]})
  choose('Catalog','Film')
  tool('Delete catalog').click()
  assert.match(modals[0].textContent,/“Delete catalog” keeps the hairstyles in the library\.Your hairstyles2/)
  await button('Delete catalog and its hairstyles',modals[0]).click()
  assert.deepEqual(calls.removed,['a','b'])
  assert.deepEqual(calls.updated,[['old',{catalog:null}]])
})

test('a catalog of built-in styles only offers no deletion of hairstyles',async t=>{
  const {tool,choose,button,modals}=await mount(t,{marks:{'preset:silk':{catalog:'Film'}}})
  choose('Catalog','Humanoit')
  assert.equal(tool('Delete catalog').hidden,true)
  choose('Catalog','Film')
  tool('Delete catalog').click()
  assert.equal(button('Delete catalog and its hairstyles',modals[0]),undefined)
  assert.match(modals[0].textContent,/The styles stay in the library\./)
})

test('a partial failure names the number and the cause, and the rest is done',async t=>{
  const {tool,choose,button,modals,titles}=await mount(t,{rows:[film('a'),film('b')],
    errors:['Could not update 1 style. Not enough disk space to save to the library.']})
  const remove=globalThis.stub.removeHairstyle
  globalThis.stub.removeHairstyle=async(id,folder)=>{
    if(id==='a')throw Error('Not enough disk space to save to the library.')
    return remove(id,folder)
  }
  choose('Catalog','Film')
  tool('Delete catalog').click()
  await button('Delete catalog and its hairstyles',modals[0]).click()
  assert.deepEqual(titles(),['Saved a'])
})

// The other folder holds the same styles under the same IDs.
const switchFolder=()=>{
  globalThis.stub.folder='B'
  return folderChanged()
}

test('a dialog opened on one folder never writes to another',async t=>{
  const {tool,choose,button,menu,modals,calls,titles,pick}=await mount(t,{rows:[film('a')],
    marks:{'preset:silk':{catalog:'Film'}},errors:['Could not update 1 style. '+moved,'Could not update 2 styles. '+moved]})
  choose('Catalog','Film')
  menu('Saved a','Catalog and type')
  await switchFolder()
  pick('Type','men')
  await button('Save',modals[0]).click()
  globalThis.stub.folder='A'
  await folderChanged()
  choose('Catalog','Film')
  tool('Delete catalog').click()
  await switchFolder()
  await button('Delete catalog and its hairstyles',modals[1]).click()
  // The style and its mark would both be written.
  assert.deepEqual([calls.updated,calls.removed,calls.marked],[[],[],[]])
  assert.ok(titles().includes('Saved a'))
})

test('a folder which changes between the writes of one run keeps the rest',async t=>{
  const {tool,choose,button,modals,calls}=await mount(t,{rows:[film('a'),film('b')],
    errors:['Could not update 1 style. '+moved]})
  const remove=globalThis.stub.removeHairstyle
  globalThis.stub.removeHairstyle=async(id,folder)=>{
    await remove(id,folder)
    await switchFolder()
  }
  choose('Catalog','Film')
  tool('Delete catalog').click()
  await button('Delete catalog and its hairstyles',modals[0]).click()
  assert.deepEqual(calls.removed,['a'])
})

test('a single delete confirmed after the folder changed removes nothing',async t=>{
  const {menu,button,modals,calls,titles}=await mount(t,{rows:[saved('a')],errors:[moved]})
  menu('Saved a','Delete')
  globalThis.stub.folder='B'
  await button('Delete',modals[0]).click()
  assert.deepEqual(calls.removed,[])
  assert.ok(titles().includes('Saved a'))
})

test('a menu left open while the folder changes writes nothing to the new one',async t=>{
  const failed='Could not update 1 style. '+moved
  const {tool,button,menus,modals,calls,pick}=await mount(t,{rows:[saved('a')],errors:[moved,failed,failed]})
  const opened=name=>{
    tool('Manage '+name).click()
    return menus.at(-1)
  }
  const own=opened('Saved a'),builtIn=opened('Silk')
  // Nor does it get around the lock of marks which the new folder did not give.
  globalThis.stub.read=false
  await switchFolder()
  own.find(([label])=>label==='Delete')[2]()
  await button('Delete',modals[0]).click()
  for(const items of [own,builtIn]){
    items[0][2]()
    pick('Type','men')
    await button('Save',modals.at(-1)).click()
  }
  assert.deepEqual([calls.removed,calls.updated,calls.marked],[[],[],[]])
})

test('a delete from a menu leaves the focus on the panel, done or refused',async t=>{
  const {remove,button,tool}=await mount(t,{rows:[saved('a'),saved('b')],errors:['Refused.']})
  await remove('Saved a')
  assert.equal(document.activeElement,button('Select'))
  globalThis.stub.removeHairstyle=async()=>{throw Error('Refused.')}
  document.activeElement=null
  await remove('Saved b')
  assert.equal(document.activeElement,tool('Manage Saved b'))
})

test('without the marks of the folder built-in styles and catalogs are not changed',async t=>{
  const {tool,tile,button,choose}=await mount(t,{rows:[film('a')],read:false})
  choose('Catalog','Film')
  assert.equal(tool('Delete catalog').disabled,true)
  assert.equal(tool('Manage Saved a').disabled,false)
  choose('Catalog','')
  assert.equal(tool('Manage Silk').disabled,true)
  button('Select').click()
  assert.equal(tile('Silk').disabled,true)
  assert.equal(tile('Saved a').disabled,false)
})

test('the MetaHuman catalog is deleted only while its styles are loaded',async t=>{
  const rows=[saved('a','waves',{catalog:'MetaHuman'})]
  const late=metahuman()
  late.fail()
  const without=await mount(t,{rows,shelf:late.shelf})
  without.choose('Catalog','MetaHuman')
  assert.equal(without.tool('Delete catalog').disabled,true)
  const loaded=metahuman()
  loaded.arrive()
  const {tool,choose}=await mount(t,{rows,shelf:loaded.shelf})
  choose('Catalog','MetaHuman')
  assert.equal(tool('Delete catalog').disabled,false)
})

test('a failed read keeps the styles of the same folder, not of another one',async t=>{
  const {tool,titles,choose}=await mount(t,{rows:[film('a')],marks:{'preset:silk':{catalog:'Film'}}})
  globalThis.stub.read=false
  globalThis.stub.listHairstyles=async()=>[saved('local')]
  globalThis.stub.readMarks=async()=>({})
  await folderChanged()
  choose('Catalog','Film')
  assert.deepEqual(titles(),['Saved a','Silk'])
  assert.equal(tool('Delete catalog').disabled,false)
  choose('Catalog','')
  await switchFolder()
  assert.ok(titles().includes('Saved local')&&!titles().includes('Saved a'))
  assert.equal(tool('Manage Silk').disabled,true)
})

test('a cancelled dialog gives the focus back to what opened it',async t=>{
  const {tool,choose,button,menu,modals}=await mount(t,{rows:[film('a')]})
  menu('Saved a','Delete')
  button('Cancel',modals[0]).click()
  assert.equal(document.activeElement,tool('Manage Saved a'))
  choose('Catalog','Film')
  tool('Delete catalog').click()
  button('Cancel',modals[1]).click()
  assert.equal(document.activeElement,tool('Delete catalog'))
  button('Select').click()
  await tool('Manage Saved a').parent.querySelector('.hair-card').click()
  button('Catalog and type').click()
  button('Cancel',modals[2]).click()
  assert.equal(document.activeElement,button('Catalog and type'))
})

test('a dialog stays while its writes run',async t=>{
  const {tool,choose,button,menu,modals,dialogs,pick}=await mount(t,{rows:[film('a')]})
  const late=Promise.withResolvers()
  globalThis.stub.updateHairstyle=()=>late.promise
  const held=(main,{dialog,cross},labels)=>{
    assert.equal(dialog.getAttribute('aria-busy'),'true')
    assert.deepEqual([cross,...labels.map(label=>button(label,main))].map(control=>control.disabled),
      Array(labels.length+1).fill(true))
    let prevented=false
    dialog.oncancel({preventDefault(){prevented=true}})
    assert.equal(prevented,true)
  }
  menu('Saved a','Catalog and type')
  pick('Type','men')
  const marking=button('Save',modals[0]).click()
  held(modals[0],dialogs[0],['Cancel','Save'])
  choose('Catalog','Film')
  tool('Delete catalog').click()
  const dropping=button('Delete catalog',modals[1]).click()
  held(modals[1],dialogs[1],['Cancel','Delete catalog','Delete catalog and its hairstyles'])
  late.resolve()
  await Promise.all([marking,dropping])
})

test('a saved style takes the catalog and type of the form',async t=>{
  const recent=[{recentId:'r',name:'Fresh',groom:settings('waves'),color:'#000000',thumb:'t',updated:1}]
  const {menu,button,modals,calls,pick}=await mount(t,{recent,rows:[film('a')]})
  menu('Fresh','Add to library')
  const [main]=modals
  assert.equal(field(main,'Catalog').value,'')
  pick('Catalog','name:Film')
  pick('Type','men')
  await button('Save to library',main).click()
  assert.deepEqual([calls.rows[0].catalog,calls.rows[0].type],['Film','men'])
})

// ---- presets

const preset=(style,name,cut='bob',color='#112233',more={},row={})=>
  ({id:name,name,style,look:{groom:{...settings(cut),...more},color},...row})
const wearing=(cut,more={},look={})=>({hair:'studio',hairColor:'#112233',groom:{...settings(cut),...more},...look})
const offersSave=button=>button('Save to library')?.hidden===false

test('the presets of every style are tiles with their style, one edit puts one of the worn style on',async t=>{
  const presets=[preset('a','Long','bob','#112233',{length:140},{updated:4}),preset('a','Red','bob','#aa0000',{},{updated:3}),
    preset('b','Elsewhere','bob','#112233',{},{updated:2}),preset('a','Broken','silk')]
  const {ctx,root,calls,preset:row,tile,button}=await mount(t,{rows:[saved('a','bob'),saved('b')],presets,errors:['This preset cannot be used.'],
    look:wearing('bob',{libraryId:'a',title:'Saved a'},{head:'cap',showHair:false,shade:'clay'}),attachments:{groomBrows:{id:'b'}}})
  assert.deepEqual(presetNames(root),['Long','Red','Elsewhere','Broken'])
  assert.equal(row('Long').querySelector('.hint').textContent,'Saved a')
  assert.equal(row('Elsewhere').querySelector('.hint').textContent,'Saved b')
  // A name of the user is not translated.
  assert.equal(row('Long').querySelector('span').getAttribute('translate'),'no')
  assert.deepEqual([counted(root,'Presets'),counted(root,'Hairstyles')],['4',String(14)])
  // The presets stand above the styles, and both start open.
  assert.deepEqual(root.querySelectorAll('details').map(box=>box.querySelector('.section-title').textContent),
    ['Presets','Hairstyles'])
  assert.equal(sectionOf(root,'Presets').open,true)
  assert.equal(sectionOf(root,'Hairstyles').open,true)
  assert.deepEqual(markedPresets(root),[])
  assert.equal(offersSave(button),false)
  await row('Long').click()
  await settle()
  assert.equal(calls.edits.length,1)
  const {look}=ctx.s
  assert.deepEqual([look.groom.length,look.groom.libraryId,look.groom.title,look.head,look.showHair,look.shade],
    [140,'a','Saved a','cap',false,'clay'])
  assert.deepEqual(ctx.s.attachments,{groomBrows:{id:'b'}})
  assert.deepEqual(markedPresets(root),['Long'])
  // The card shows the preset, with its style under the name.
  const card=()=>root.querySelector('.hair-worn-text')
  assert.deepEqual([card().querySelector('h3').textContent,card().querySelector('.hint').textContent],['Long','Saved a'])
  // The same preset again changes nothing.
  await row('Long').click()
  await settle()
  assert.equal(calls.edits.length,1)
  await row('Broken').click()
  await settle()
  assert.equal(calls.edits.length,1)
  // The tile of the style puts its own look back, from a preset and from edits.
  await tile('Saved a').click()
  assert.deepEqual([ctx.s.look.groom.length,calls.edits.length],[settings('bob').length,2])
  assert.equal(card().querySelector('h3').textContent,'Saved a')
  ctx.s.look.groom.curl=44
  await tile('Saved a').click()
  assert.deepEqual([ctx.s.look.groom.curl,calls.edits.length,calls.edits.at(-1).look.groom.curl],[0,3,44])
  await tile('Saved a').click()
  assert.equal(calls.edits.length,3)
})

test('a preset which differs from a cut in color only keeps it after a click on the cut',async t=>{
  const {ctx,root,calls,preset:row,tile}=await mount(t,{presets:[preset('preset:bob','Red','bob','#aa0000')],look:wearing('bob')})
  await row('Red').click()
  await settle()
  assert.equal(ctx.s.look.hairColor,'#aa0000')
  assert.deepEqual(markedPresets(root),['Red'])
  await tile('Bob').click()
  assert.deepEqual([ctx.s.look.hairColor,calls.edits.length],['#aa0000',1])
})

test('a preset of another style wears that style with the changes',async t=>{
  const presets=[preset('preset:silk','Wild','silk','#aa0000',{frizz:99})]
  const {ctx,root,calls,preset:row}=await mount(t,{presets,look:wearing('bob')})
  const replaced=[]
  ctx.replace=async(next,options)=>{replaced.push(options);ctx.s=next}
  await row('Wild').click()
  await settle()
  assert.deepEqual([ctx.s.look.groom.cut,ctx.s.look.groom.frizz,ctx.s.look.hairColor],['silk',99,'#aa0000'])
  // One step, which keeps the place in the panel.
  assert.deepEqual([replaced.length,replaced[0].keep,calls.edits.length],[1,true,0])
})

test('a preset without a picture and color opens and wears as any other',async t=>{
  const presets=[preset('preset:bob','Bare','bob','#112233',{length:140}),
    preset('preset:bob','Tinted','bob','#aa0000',{},{color:'#aa0000'}),
    preset('preset:bob','Shot','bob','#aa0000',{},{color:'#aa0000',thumb:'data:image/jpeg;base64,AAAA'})]
  const {ctx,root,preset:row}=await mount(t,{presets,look:wearing('bob')})
  const box=name=>row(name).parent
  assert.equal(box('Bare').querySelector('.swatch'),null)
  assert.equal(box('Tinted').querySelector('.swatch').style.background,'#aa0000')
  assert.equal(box('Shot').querySelector('.swatch'),null)
  assert.equal(row('Shot').querySelector('img').getAttribute('src'),'data:image/jpeg;base64,AAAA')
  // The others show the picture of their style.
  assert.ok(row('Bare').querySelector('img'))
  await row('Bare').click()
  await settle()
  assert.equal(ctx.s.look.groom.length,140)
  assert.deepEqual(markedPresets(root),['Bare'])
})

test('a preset which cannot be worn says why, and one without its style can be removed',async t=>{
  const packages=[{id:'pk-1',title:'Package',keys:['picture','hair'],installed:false}]
  const presets=[preset('package:pk-1','Away'),preset('gone','Lost')]
  const {root,preset:row,menu,button,modals}=await mount(t,{packages,presets,look:wearing('bob')})
  await settle()
  assert.deepEqual([row('Away').disabled,row('Away').getAttribute('title')],[true,'Not installed'])
  assert.deepEqual([row('Lost').disabled,row('Lost').getAttribute('title'),row('Lost').querySelector('.hint').textContent],
    [true,'The style of this preset is not available.','Unavailable'])
  menu('Lost','Delete')
  await button('Delete',modals.at(-1)).click()
  await settle()
  assert.deepEqual(presetNames(root),['Away'])
  assert.equal(counted(root,'Presets'),'1')
})

test('without presets the section says so, and its number follows the folder',async t=>{
  const {root}=await mount(t,{look:wearing('bob')})
  assert.equal(counted(root,'Presets'),'0')
  const hint=sectionOf(root,'Presets').querySelectorAll('p').find(node=>node.textContent.startsWith('No presets yet.'))
  assert.equal(hint.hidden,false)
  globalThis.stub.readPresets=async()=>({presets:[],folder:'B',read:false})
  globalThis.stub.folder='B'
  await folderChanged()
  assert.deepEqual([counted(root,'Presets'),hint.hidden],['',true])
})

// A preset of a style with a mesh, worn and put on, then the style itself.
async function wearsOnMesh(t,style,color,options){
  // All on one page, so that the tile of the style is there.
  const made=await mount(t,{...options,prefs:{hairPageSize:48}})
  const {ctx,root,calls,preset:row,tile}=made
  await settle()
  assert.deepEqual(presetNames(root),['Curly'])
  const before=ctx.s.attachments.groom
  await row('Curly').click()
  await settle()
  assert.equal(calls.edits.length,1)
  assert.equal(ctx.s.attachments.groom,before)
  assert.deepEqual([ctx.s.look.groom.curl,ctx.s.look.hairColor],[60,'#aa0000'])
  assert.deepEqual(markedPresets(root),['Curly'])
  await tile(style).click()
  assert.deepEqual([ctx.s.look.groom.curl,ctx.s.look.hairColor,calls.edits.length],[meshRecipe.curl,color,2])
  await settle()
  await tile(style).click()
  assert.equal(calls.edits.length,2)
  assert.equal(ctx.s.attachments.groom,before)
  return made
}
const meshRecipe={...settings('custom'),fit:fitDefaults,pending:false,density:1}
const meshPreset=style=>({id:'c',name:'Curly',style,look:{groom:{...meshRecipe,curl:60},color:'#aa0000'}})

test('a preset of an own style with a mesh keeps the mesh',async t=>{
  const row={...saved('a','custom'),groom:meshRecipe,item:{id:'mesh'}}
  const look={hair:'studio',hairColor:row.color,groom:{...meshRecipe,libraryId:'a'}}
  await wearsOnMesh(t,'Saved a',row.color,{rows:[row],presets:[meshPreset('a')],look,attachments:{groom:{id:'mesh'}}})
  // A swapped mesh is no longer that style.
  const swapped=await mount(t,{rows:[row],presets:[meshPreset('a')],look:{...look,groom:{...look.groom,curl:1}},
    attachments:{groom:{id:'other'}}})
  assert.deepEqual(presetSave(swapped),refused)
  assert.equal(offersSave(swapped.button),true)
  await swapped.tile('Saved a').click()
  assert.deepEqual([swapped.calls.edits.length,swapped.ctx.s.look.groom.curl],[0,1])
})

test('a preset of a package style keeps the mesh of its file',async t=>{
  const packages=[{id:'pk-2',title:'Package',keys:['picture','hair'],installed:true}]
  const styled={groom:meshRecipe,color:'#223344',asset:new Uint8Array([2])}
  await wearsOnMesh(t,'Package','#223344',{packages,styled,presets:[meshPreset('package:pk-2')],attachments:{groom:{id:'mesh'}},
    look:{hair:'studio',hairColor:'#223344',groom:{...meshRecipe,libraryId:'library:pk-2'}}})
})

test('the mark follows edits of the worn style, once they are done',async t=>{
  const presets=[preset('preset:bob','Long','bob','#112233',{length:140})]
  const {ctx,root}=await mount(t,{presets,look:wearing('bob')})
  assert.deepEqual(markedPresets(root),[])
  // A slider writes into the same recipe.
  ctx.pending={}
  ctx.s.look.groom.length=140
  ctx.refresh()
  assert.deepEqual(markedPresets(root),[])
  ctx.pending=null
  ctx.refresh()
  assert.deepEqual(markedPresets(root),['Long'])
  ctx.s.look.groom.length=141
  ctx.refresh()
  assert.deepEqual(markedPresets(root),[])
})

test('a new panel draws the presets at once and changes nothing until the folder answers',async t=>{
  const shown=preset('a','Long','bob','#112233',{length:140})
  const {ctx,root,button,tool,titles,preset:row,calls}=await mount(t,{rows:[saved('a','bob')],presets:[shown],
    look:wearing('bob',{libraryId:'a'},{groom:{...settings('bob'),libraryId:'a',length:140}})})
  assert.deepEqual(markedPresets(root),['Long'])
  const lists=Promise.withResolvers(),kept=Promise.withResolvers()
  globalThis.stub.readHairLibrary=()=>lists.promise
  globalThis.stub.readPresets=()=>kept.promise
  const read=calls.looks.length
  ctx.edit(()=>{},'commit',{panel:true})
  // The mark is there at once, without a read of the look.
  assert.deepEqual([presetNames(root),markedPresets(root),calls.looks.length],[['Long'],['Long'],read])
  assert.ok(titles().includes('Saved a'))
  assert.deepEqual([button('Save preset').disabled,tool('Manage Long').disabled,tool('Manage Saved a').disabled],
    [true,true,true])
  // A failed read of the same folder keeps the lists.
  lists.resolve({rows:[],marks:{},folder:'A',read:false})
  kept.resolve({presets:[],folder:'A',read:false})
  await settle()
  assert.deepEqual(presetNames(root),['Long'])
  assert.deepEqual([button('Save preset').disabled,tool('Manage Long').disabled],[false,false])
  assert.equal(row('Long').disabled,false)
  // Another folder has its own.
  globalThis.stub.readHairLibrary=async()=>({rows:[],marks:{},folder:'B',read:false})
  globalThis.stub.readPresets=async()=>({presets:[],folder:'B',read:false})
  await folderChanged()
  assert.deepEqual([presetNames(root),titles().includes('Saved a')],[[],false])
})

test('a package style takes its own look from its file, once that is read',async t=>{
  const packages=[{id:'pk-1',title:'Package',keys:['picture','hair'],installed:true}]
  const groom={...settings('custom'),fit:fitDefaults,pending:false,density:1}
  const styled={groom,color:'#223344',asset:new Uint8Array([2])}
  const look={hair:'studio',hairColor:'#000000',groom:{...groom,libraryId:'library:pk-1'}}
  const worn=await mount(t,{packages,styled,look,attachments:{groom:{id:'mesh'}},prefs:{hairPageSize:48}})
  await settle()
  assert.equal(offersSave(worn.button),false)
  assert.equal(presetSave(worn).button,'active')
  await worn.tile('Package').click()
  assert.deepEqual([worn.ctx.s.look.hairColor,worn.calls.edits.length],['#223344',1])
  // The new panel lists the package once it is found installed again.
  await settle()
  await worn.tile('Package').click()
  assert.equal(worn.calls.edits.length,1)
  // A swapped mesh is no longer that style, and a click leaves it as it is.
  const swapped=await mount(t,{packages,styled,look:{...look,groom:{...look.groom}},attachments:{groom:{id:'other'}},
    prefs:{hairPageSize:48}})
  await settle()
  assert.deepEqual(presetSave(swapped),refused)
  assert.equal(offersSave(swapped.button),true)
  await swapped.tile('Package').click()
  assert.equal(swapped.calls.edits.length,0)
})

test('presets of worn MetaHuman strands change only color and thickness, the style puts both back',async t=>{
  const late=metahuman()
  late.arrive()
  const presets=[{id:'t',name:'Thick',style:'metahuman:S',look:{color:null,width:250}}]
  const {ctx,root,preset:row,tile,calls}=await mount(t,{shelf:late.shelf,presets,worn:(state,slot,styles)=>styles[0],
    attachments:{groomHair:{id:'h',name:'Crop.hgr'}},prefs:{hairPageSize:48}})
  assert.deepEqual(presetNames(root),['Thick'])
  await row('Thick').click()
  await settle()
  assert.deepEqual(ctx.s.look.grooms,{hair:{width:250}})
  assert.equal(ctx.s.attachments.groomHair.id,'h')
  assert.deepEqual(markedPresets(root),['Thick'])
  await settle()
  await tile('Crop').click()
  assert.deepEqual([ctx.s.look.grooms,calls.edits.length],[undefined,2])
  await settle()
  await tile('Crop').click()
  assert.equal(calls.edits.length,2)
  ctx.s.look.grooms={hair:{color:'#aa0000',shadow:30}}
  await tile('Crop').click()
  assert.deepEqual([ctx.s.look.grooms,calls.edits.length],[{hair:{shadow:30}},3])
})

test('a new panel knows the presets of the worn strands while their styles are still loading',async t=>{
  const first=metahuman()
  first.arrive()
  const presets=[{id:'t',name:'Thick',style:'metahuman:S',look:{color:null,width:250}}]
  const {ctx,root}=await mount(t,{shelf:first.shelf,presets,worn:(state,slot,styles)=>styles[0],
    attachments:{groomHair:{id:'h',name:'Crop.hgr'}}})
  const rebuild=()=>ctx.edit(()=>{},'commit',{panel:true})
  const usable=()=>[presetNames(root),presetRows(root)[0].disabled]
  const late=metahuman()
  globalThis.stub.groomShelf=()=>late.shelf
  rebuild()
  await tick()
  assert.deepEqual(usable(),[['Thick'],false])
  // Another file may be of another style.
  ctx.s.attachments.groomHair={id:'i',name:'Other.hgr'}
  rebuild()
  await tick()
  assert.equal(presetRows(root)[0].disabled,true)
  late.arrive()
  await settle()
  assert.deepEqual(usable(),[['Thick'],false])
})

test('a style which is not in the library is saved to it, one which is takes presets',async t=>{
  const own=wearing('bob',{title:'Elsewhere',libraryId:'gone'})
  const unknown=await mount(t,{look:own})
  assert.deepEqual(presetSave(unknown),refused)
  assert.equal(offersSave(unknown.button),true)
  const late=Promise.withResolvers()
  const waiting=await mount(t,{rows:late.promise,look:wearing('bob',{libraryId:'a'})})
  // It could still turn out to be a style of the library.
  assert.equal(offersSave(waiting.button),false)
  assert.deepEqual(presetSave(waiting),quiet)
  late.resolve([])
  await settle()
  assert.equal(offersSave(waiting.button),true)
  assert.deepEqual(presetSave(waiting),refused)
  // A style of the library takes presets, and there is nothing to explain.
  const cut=await mount(t,{look:wearing('bob')})
  assert.deepEqual(presetSave(cut),{button:'active',why:[]})
  // Nothing is worn: there is no card, and the section says what to do.
  const bare=await mount(t,{})
  assert.deepEqual(presetSave(bare),{button:'disabled: '+choose,why:[choose]})
  assert.equal(sectionOf(bare.root,'Presets').querySelectorAll('p')
    .find(line=>line.textContent==='No presets yet.').hidden,true)
})

// The one Save preset, in the section, and the reason shown under it. The worn
// card has neither.
const unlisted='Presets belong to styles in the library. This one is not in it yet.'
const choose='Choose a style first.'
const refused={button:'disabled: '+unlisted,why:[unlisted]}
const quiet={button:'disabled: ',why:[]}
function presetSave({root}){
  const buttons=root.querySelectorAll('button').filter(b=>b.textContent==='Save preset')
  assert.equal(buttons.length,1)
  const [save]=buttons
  assert.equal(sectionOf(root,'Presets').contains(save),true)
  assert.equal(save.hidden,false)
  const card=root.querySelector('.hair-worn')
  if(card)assert.deepEqual([card.contains(save),card.querySelectorAll('p').length],[false,0])
  const why=root.querySelectorAll('p').filter(line=>!line.hidden&&[unlisted,choose].includes(line.textContent))
    .map(line=>line.textContent)
  return {button:save.disabled?'disabled: '+(save.getAttribute('title')??''):'active',why}
}

test('without the folder a saved hairstyle is not told that it is not in the library',async t=>{
  const made=await mount(t,{read:false,look:wearing('bob',{libraryId:'a'})})
  assert.deepEqual(presetSave(made),quiet)
})

const active={button:'active',why:[]}
const answeredShelf=()=>{
  const late=metahuman()
  late.arrive()
  return late.shelf
}

test('bought strands take a preset also without the folder, and under a style of the library',async t=>{
  const made=await mount(t,{read:false,shelf:answeredShelf(),look:wearing('bob',{libraryId:'a'}),attachments:bought()})
  assert.deepEqual(presetSave(made),active)
})

test('Save preset of bought strands waits for the shared styles, not for the other sources',async t=>{
  const late=metahuman()
  const listing={connected:true,listHairstyles:()=>new Promise(()=>{})}
  const made=await mount(t,{shelf:late.shelf,store:listing,attachments:bought()})
  assert.deepEqual(presetSave(made),quiet)
  late.arrive()
  await settle()
  assert.deepEqual(presetSave(made),active)
  // They may hold the worn strands, which are then not to be copied.
  const failed=Promise.reject(Error('No shared styles.'))
  failed.catch(()=>{})
  const unknown=await mount(t,{shelf:failed,attachments:bought(),errors:['No shared styles.']})
  // The button stays dimmed, and says what failed.
  assert.equal(presetSave(unknown).button,'disabled: No shared styles.')
  assert.ok(unknown.root.querySelectorAll('p').some(line=>!line.hidden&&line.textContent==='No shared styles.'))
})

test('a style which was just saved is in sight, whatever hid it',async t=>{
  for(const [hidden,expected] of [
    // Strands have no length, so that this filter does not hide them and stays.
    [{audience:'women',length:'long'},{audience:'all',length:'long',catalog:'',page:0}],
    [{catalog:'Humanoit'},{audience:'all',length:'all',catalog:'',page:0}],
    [{page:1},{audience:'all',length:'all',catalog:'',page:0}]
  ]){
    const made=await mount(t,{shelf:answeredShelf(),attachments:bought(),view:{...view(),...hidden}})
    assert.equal(made.tile('Bought'),undefined,JSON.stringify(hidden))
    made.button('Save preset').click()
    made.modals[0].querySelector('input').value='Red'
    await made.button('Save preset',made.modals[0]).click()
    await settle()
    assert.ok(made.tile('Bought'),JSON.stringify(hidden))
    const {audience,length,catalog,page}=made.ctx.hairLibrary
    assert.deepEqual({audience,length,catalog,page},expected)
  }
})

test('the catalog Imported in another spelling is the same one, also in the description of its tile',async t=>{
  const {tile,root}=await mount(t,{rows:[imported('s1','hair',{catalog:'IMPORTED'})],shelf:answeredShelf(),
    attachments:bought(),stubs:{translate:text=>text==='Imported'?'Importiert':text}})
  for(const node of [tile('Tail s1'),root.querySelector('.hair-worn')]){
    const name=node.querySelector('.hint').querySelector('span')
    assert.deepEqual([name.textContent,name.getAttribute('translate')],['Imported',null])
  }
  assert.equal(tile('Tail s1').getAttribute('aria-description'),'Importiert')
})

test('a shared style moved to Imported is described in the words of the screen',async t=>{
  const {tile}=await mount(t,{shelf:answeredShelf(),marks:{'metahuman:S':{catalog:'Imported'}},prefs:{hairPageSize:48},
    stubs:{translate:text=>text==='Imported'?'Importiert':text}})
  assert.equal(tile('Crop').getAttribute('aria-description'),'Importiert')
})

test('deleting a catalog with its hairstyles takes the presets of its strands',async t=>{
  const presets=[{id:'p',name:'One',style:'hair:s1',look:{color:null,width:100}}]
  const {tool,choose,button,modals,calls,root}=await mount(t,
    {rows:[imported('s1'),saved('a','waves',{catalog:'Imported'})],presets,shelf:answeredShelf()})
  choose('Catalog','Imported')
  tool('Delete catalog').click()
  // Only what the panel itself takes off the list is seen.
  globalThis.stub.readPresets=()=>new Promise(()=>{})
  await button('Delete catalog and its hairstyles',modals.at(-1)).click()
  await settle()
  assert.deepEqual([calls.removed,presetNames(root)],[['s1','a'],[]])
})

test('a cancelled deletion of strands returns the focus to the menu of their tile',async t=>{
  const {menu,button,modals,calls,tool}=await mount(t,{rows:[imported('s1')],shelf:answeredShelf()})
  menu('Tail s1','Delete')
  await button('Cancel',modals.at(-1)).click()
  assert.deepEqual([calls.removed,document.activeElement],[[],tool('Manage Tail s1')])
})

test('one name saves bought strands as one style and one preset, also after a failure',async t=>{
  const {ctx,root,button,calls,modals,tile,preset:row}=await mount(t,
    {shelf:answeredShelf(),attachments:bought(),errors:['Disk full.']})
  const before=structuredClone(ctx.s),save=globalThis.stub.savePreset
  globalThis.stub.savePreset=async()=>{throw Error('Disk full.')}
  button('Save preset').click()
  const name=modals[0].querySelector('input')
  name.value='Red'
  await button('Save preset',modals[0]).click()
  await settle()
  assert.deepEqual([modals[0].closed,calls.strands,calls.presets],[undefined,['Bought'],[]])
  globalThis.stub.savePreset=save
  await button('Save preset',modals[0]).click()
  await settle()
  assert.equal(modals[0].closed,true)
  // The style of the first try is used.
  assert.equal(calls.strands.length,1)
  const [[,input]]=calls.presets
  assert.deepEqual([input.name,input.style],['Red','hair:kept0'])
  assert.deepEqual([tile('Bought').getAttribute('aria-pressed'),markedPresets(root),presetNames(root)],
    ['true',['Red'],['Red']])
  assert.equal(row('Red').disabled,false)
  assert.equal(document.activeElement,button('Save preset'))
  // Nothing is written into the project.
  assert.deepEqual(ctx.s,before)
})

test('a character switched while the dialog is open gets nothing saved',async t=>{
  const {ctx,button,calls,modals}=await mount(t,{shelf:answeredShelf(),attachments:bought(),errors:['Project changed']})
  button('Save preset').click()
  modals[0].querySelector('input').value='Red'
  ctx.s=structuredClone(ctx.s)
  await button('Save preset',modals[0]).click()
  assert.deepEqual([calls.strands,calls.presets],[[],[]])
})

test('a style of strands is worn on another character, with a preset in one step',async t=>{
  const presets=[{id:'r',name:'Red',style:'hair:s1',look:{color:'#aa0000',width:150}}]
  const made=await mount(t,{rows:[imported('s1')],presets,shelf:answeredShelf()})
  const {ctx,root,tile,calls,preset:row}=made
  const replaced=[],replace=ctx.replace
  ctx.replace=async(next,how)=>{replaced.push(how);return replace(next)}
  assert.deepEqual([tile('Tail s1').getAttribute('aria-pressed'),row('Red').disabled],['false',false])
  await row('Red').click()
  await settle()
  assert.deepEqual([calls.wornStrands,replaced.length,replaced[0].keep],[['s1'],1,true])
  assert.deepEqual([ctx.s.attachments.groomHair.libraryId,ctx.s.look.grooms],['s1',{hair:{color:'#aa0000',width:150}}])
  ctx.edit(()=>{},'commit',{panel:true})
  await settle()
  assert.equal(tile('Tail s1').getAttribute('aria-pressed'),'true')
  assert.equal(made.titles().filter(title=>title==='Tail s1').length,1)
  assert.deepEqual(markedPresets(root),['Red'])
  // A click on the worn style puts the look of the file back, and loads nothing.
  await tile('Tail s1').click()
  assert.deepEqual([ctx.s.look.grooms,calls.wornStrands.length],[undefined,1])
})

test('the same file on another skin is not the worn style',async t=>{
  const other=imported('s1','hair',{strands:{slot:'hair',skin:'another',scale:1,settings:{}}})
  const {tile}=await mount(t,{rows:[other],shelf:answeredShelf(),attachments:bought()})
  assert.equal(tile('Tail s1').getAttribute('aria-pressed'),'false')
})

test('a tile of strands changes its catalog and type from its menu and through Select',async t=>{
  const {tile,menu,pick,button,modals,calls}=await mount(t,{rows:[imported('s1')],shelf:answeredShelf()})
  menu('Tail s1','Catalog and type')
  pick('Type','men')
  await button('Save',modals.at(-1)).click()
  await settle()
  button('Select').click()
  await tile('Tail s1').click()
  button('Catalog and type').click()
  pick('Catalog','')
  await button('Save',modals.at(-1)).click()
  await settle()
  assert.deepEqual(calls.updated,[['s1',{type:'men'}],['s1',{catalog:null}]])
})

test('deleting a style of strands shows the number of its presets and takes them',async t=>{
  const presets=['One','Two'].map(name=>({id:name,name,style:'hair:s1',look:{color:null,width:100}}))
  const {menu,button,modals,calls,root,titled}=await mount(t,{rows:[imported('s1')],presets,shelf:answeredShelf()})
  menu('Tail s1','Delete')
  assert.deepEqual([titled.at(-1),modals.at(-1).textContent.includes('Presets2')],['Delete hairstyle?',true])
  // Only what the panel itself takes off the list is seen.
  globalThis.stub.readPresets=()=>new Promise(()=>{})
  await button('Delete',modals.at(-1)).click()
  assert.deepEqual([calls.removed,presetNames(root)],[['s1'],[]])
})

test('a figure without strands does not delete them with their catalog',async t=>{
  const {tool,choose,modals,tile}=await mount(t,{rows:[imported('s1'),saved('a','waves',{catalog:'Imported'})]})
  assert.equal(tile('Tail s1'),undefined)
  choose('Catalog','Imported')
  tool('Delete catalog').click()
  assert.match(modals.at(-1).textContent,/Your hairstyles1/)
})

test('the catalog Imported is shown translated, and typed so it is stored as itself',async t=>{
  const german={translate:text=>text==='Imported'?'Importiert':text}
  const own=saved('a','waves',{catalog:'Film'})
  const {tile,menu,pick,button,modals,calls,root,tool,choose}=await mount(t,
    {rows:[imported('s1'),own],shelf:answeredShelf(),stubs:german})
  const marked=node=>node.getAttribute('translate')==='no'
  assert.equal(marked(tile('Tail s1').querySelector('.hint').querySelector('span')),false)
  assert.equal(marked(tile('Saved a').querySelector('.hint').querySelector('span')),true)
  const options=labelled(root,'Catalog').children
  assert.deepEqual(['Imported','Film'].map(name=>marked(options.find(option=>option.value===name))),[false,true])
  choose('Catalog','Imported')
  tool('Delete catalog').click()
  assert.equal(marked(modals.at(-1).querySelector('p')),false)
  choose('Catalog','')
  menu('Saved a','Catalog and type')
  const listed=modals.at(-1).querySelectorAll('select').find(el=>el.getAttribute('aria-label')==='Catalog').children
  assert.deepEqual(['name:Imported','name:Film'].map(value=>marked(listed.find(option=>option.value===value))),
    [false,true])
  const typed=async name=>{
    menu('Saved a','Catalog and type')
    pick('Catalog','new')
    const field=modals.at(-1).querySelector('input')
    field.value=name
    await button('Save',modals.at(-1)).click()
    await settle()
    return calls.updated.at(-1)[1].catalog
  }
  assert.equal(await typed('importiert'),'Imported')
})

test('a catalog of the user with the translated name is not taken over',async t=>{
  const german={translate:text=>text==='Imported'?'Importiert':text}
  const {menu,pick,button,modals,calls}=await mount(t,
    {rows:[saved('a'),saved('b','waves',{catalog:'Importiert'})],stubs:german})
  menu('Saved a','Catalog and type')
  pick('Catalog','new')
  modals.at(-1).querySelector('input').value='importiert'
  await button('Save',modals.at(-1)).click()
  await settle()
  assert.deepEqual(calls.updated,[['a',{catalog:'Importiert'}]])
})

test('a package whose file cannot be read says so under Save preset, and dims its presets',async t=>{
  const packages=[{id:'pk-bad',title:'Package',keys:['picture','hair'],installed:true}]
  const groom={...settings('custom'),fit:fitDefaults,pending:false,density:1}
  const presets=[{id:'p',name:'Mine',style:'package:pk-bad',look:{groom,color:'#223344'}}]
  // The reason is told also while the folder is unread.
  for(const read of [true,false]){
    const made=await mount(t,{read,packages,presets,
      look:{hair:'studio',hairColor:'#000000',groom:{...groom,libraryId:'library:pk-bad'}},
      attachments:{groom:{id:'mesh'}},prefs:{hairPageSize:48},errors:['Damaged file.'],
      stubs:{readStyle:()=>{throw Error('Damaged file.')}}})
    await settle()
    const reason='The file of this style could not be read.'
    const save=made.button('Save preset')
    assert.deepEqual([save.disabled,save.getAttribute('title'),made.preset('Mine').disabled],[true,reason,true],String(read))
  }
})

test('Save preset asks only for a name, keeps the dialog on a failure and shows the new tile',async t=>{
  const {ctx,root,button,calls,modals,dialogs,titled,preset:row}=await mount(t,
    {look:wearing('bob',{length:150},{hairColor:'#aa0000'}),errors:['Disk full.']})
  assert.deepEqual([presetNames(root),markedPresets(root),sectionOf(root,'Presets').open],[[],[],true])
  button('Save preset').click()
  assert.deepEqual(titled,['Save preset'])
  const [main]=modals,name=main.querySelector('input')
  assert.equal(document.activeElement,name)
  assert.deepEqual([name.className,name.getAttribute('placeholder')],['catalog-name','Preset name'])
  assert.equal(main.querySelectorAll('input').length+main.querySelectorAll('select').length,1)
  await button('Save preset',main).click()
  assert.deepEqual([calls.presets,document.activeElement],[[],name])
  name.value=' Natural '
  const save=globalThis.stub.savePreset
  globalThis.stub.savePreset=async()=>{throw Error('Disk full.')}
  await button('Save preset',main).click()
  assert.deepEqual([main.closed,name.value,name.disabled,dialogs[0].dialog.getAttribute('aria-busy')],
    [undefined,' Natural ',false,'false'])
  const late=Promise.withResolvers()
  globalThis.stub.savePreset=async(input,folder)=>{
    await late.promise
    return save(input,folder)
  }
  const saving=name.onkeydown({key:'Enter',preventDefault(){}})??Promise.resolve()
  assert.deepEqual([name.disabled,button('Save preset',main).disabled],[true,true])
  // What was worn at the submit is saved.
  ctx.s.look.groom.length=100
  late.resolve()
  await saving
  await settle()
  assert.equal(main.closed,true)
  const [[,input]]=calls.presets
  assert.deepEqual([input.name,input.style,input.look.groom.length,input.look.color],['Natural','preset:bob',150,'#aa0000'])
  assert.deepEqual([input.color,input.thumb],['#aa0000','t'])
  assert.deepEqual(presetNames(root),['Natural'])
  assert.equal(document.activeElement,button('Save preset'))
  const box=sectionOf(root,'Presets')
  assert.deepEqual([box.open,row('Natural').parent.scrolled,counted(root,'Presets')],[true,{block:'nearest'},'1'])
  // The button stays good for another one.
  button('Save preset').click()
  modals[1].querySelector('input').value='Again'
  await button('Save preset',modals[1]).click()
  await settle()
  assert.deepEqual(titled,['Save preset','Save preset'])
  assert.equal(calls.presets.length,2)
  assert.equal(document.activeElement,button('Save preset'))
})

// Presets of another cut, which fill more than the 12 tiles of one page.
const filler=n=>Array.from({length:n},(_,i)=>preset('preset:silk','S'+i,'silk'))
const presetFilters=root=>{
  const section=sectionOf(root,'Presets')
  const choice=label=>section.querySelectorAll('button').find(node=>node.textContent===label)
  return {choice,shown:[!section.querySelector('.hair-filters').hidden,!choice('All').parent.hidden]}
}

test('filters show only with more presets than a page holds, and hidden ones hide nothing',async t=>{
  const remembered={audience:'men',catalog:'',length:'all',page:0,catalogs:['Humanoit']}
  const few=await mount(t,{presets:filler(12),view:{...view(),presets:{...remembered}}})
  assert.deepEqual(presetFilters(few.root).shown,[false,false])
  assert.equal(presetNames(few.root).length,12)
  assert.equal(few.ctx.hairLibrary.presets.audience,'all')

  const prefs={}
  const more=await mount(t,{presets:filler(13),prefs})
  assert.deepEqual(presetFilters(more.root).shown,[true,true])
  presetFilters(more.root).choice('Men').click()
  const hidden=presetNames(more.root).length
  assert.ok(hidden<12,String(hidden))
  // One page of 24 holds them all.
  more.choose('Tiles per page','24')
  assert.deepEqual(presetFilters(more.root).shown,[false,false])
  assert.equal(presetNames(more.root).length,13)
  assert.equal(more.ctx.hairLibrary.presets.audience,'all')
})

test('filters which would hide a new preset are cleared, others stay',async t=>{
  const {root,button,modals,preset:row}=await mount(t,{look:wearing('bob'),presets:filler(13)})
  // Bob is a style for women of medium length.
  const section=sectionOf(root,'Presets')
  const choice=label=>section.querySelectorAll('button').find(node=>node.textContent===label)
  choice('Men').click()
  button('Save preset').click()
  modals[0].querySelector('input').value='Mine'
  await button('Save preset',modals[0]).click()
  await settle()
  assert.equal(choice('All').getAttribute('aria-pressed'),'true')
  assert.ok(row('Mine'))
})

test('a preset is renamed and deleted after a question, and takes no other change',async t=>{
  const presets=[preset('preset:bob','Long','bob','#112233',{length:140})]
  const {root,calls,button,modals,titled,menus,tool,ctx}=await mount(t,{presets,look:wearing('bob',{length:140})})
  const open=name=>{
    tool('Manage '+name).click()
    return menus.at(-1)
  }
  const choice=(name,label)=>open(name).find(([found])=>found===label)[2]()
  ctx.s.look.groom.length=150
  ctx.refresh()
  assert.deepEqual(open('Long').map(([label])=>label),['Rename','Delete'])
  choice('Long','Rename')
  const field=modals[0].querySelector('input')
  assert.deepEqual([field.className,field.getAttribute('placeholder'),field.value],['catalog-name','Preset name','Long'])
  field.value='Longer'
  await button('Rename',modals[0]).click()
  assert.deepEqual(presetNames(root),['Longer'])
  assert.equal(document.activeElement,tool('Manage Longer'))
  choice('Longer','Delete')
  assert.equal(calls.presets.length,1)
  await button('Delete',modals[1]).click()
  assert.deepEqual(titled,['Rename preset','Delete preset?'])
  assert.deepEqual(calls.presets,[['update','Long',{name:'Longer'}],['remove','Long']])
  assert.deepEqual(presetNames(root),[])
  assert.equal(document.activeElement,sectionOf(root,'Presets').querySelector('summary'))
  assert.equal(ctx.s.look.groom.length,150)
})

test('deleting a hairstyle or its catalog tells how many presets go with it',async t=>{
  const presets=[preset('a','One'),preset('a','Two'),preset('b','Three')]
  const {menu,choose,tool,button,modals,titled}=await mount(t,{rows:[film('a'),film('b')],presets})
  menu('Saved a','Delete')
  assert.match(modals[0].textContent,/Saved aProjects keep their copies\.Its presets are deleted too\.Presets2/)
  button('Cancel',modals[0]).click()
  choose('Catalog','Film')
  tool('Delete catalog').click()
  assert.match(modals[1].textContent,/Your hairstyles2Presets3/)
  assert.deepEqual(titled,['Delete hairstyle?','Delete catalog?'])
})

test('while the presets are not read the delete dialogs name no number',async t=>{
  const {menu,choose,tool,button,modals}=await mount(t,{rows:[film('a'),film('b')]})
  menu('Saved a','Delete')
  assert.doesNotMatch(modals[0].textContent,/presets/i)
  button('Cancel',modals[0]).click()
  globalThis.stub.folder='B'
  globalThis.stub.readPresets=async()=>({presets:[],folder:'B',read:false})
  await folderChanged()
  menu('Saved a','Delete')
  assert.match(modals[1].textContent,/Its presets are deleted too\.(?!Presets)/)
  button('Cancel',modals[1]).click()
  choose('Catalog','Film')
  tool('Delete catalog').click()
  assert.match(modals[2].textContent,/Your hairstyles2Presets of deleted hairstyles are deleted too\./)
})

// Looks which the test hands over one by one.
function heldLooks(){
  const held=[]
  globalThis.stub.readPresetLook=(id,folder,ask)=>{
    const {promise,resolve,reject}=Promise.withResolvers()
    held.push({id,ask,resolve,reject})
    return promise
  }
  return held
}
const longLook={groom:{...settings('bob'),length:140},color:'#112233'}

test('of two quick preset clicks only the later one goes on',async t=>{
  const presets=[preset('preset:bob','Long','bob','#112233',{length:140}),preset('preset:bob','Short','bob','#112233',{length:90})]
  const {ctx,calls,preset:row}=await mount(t,{presets,look:wearing('bob')})
  const held=heldLooks()
  row('Long').click()
  row('Short').click()
  held[0].resolve(longLook)
  await settle()
  held[1].resolve({groom:{...settings('bob'),length:90},color:'#112233'})
  await settle()
  assert.deepEqual([ctx.s.look.groom.length,calls.edits.length],[90,1])
})

test('an edit or a click on a style made while a look is on its way wins',async t=>{
  const presets=[preset('preset:bob','Long','bob','#112233',{length:140})]
  const {ctx,calls,preset:row,tile}=await mount(t,{presets,look:wearing('bob')})
  const held=heldLooks(),{length}=settings('bob')
  row('Long').click()
  ctx.edit(s=>{s.look.groom.curl=44})
  held[0].resolve(longLook)
  await settle()
  assert.deepEqual([ctx.s.look.groom.length,ctx.s.look.groom.curl,calls.edits.length],[length,44,1])
  await tile('Bob').click()
  // The tile of the worn style has nothing to put back and still wins.
  await settle()
  row('Long').click()
  await tile('Bob').click()
  held[1].resolve(longLook)
  await settle()
  assert.deepEqual([ctx.s.look.groom.length,calls.edits.length],[length,2])
})

test('a preset of a MetaHuman style which is not worn wears it with its look',async t=>{
  const late=metahuman()
  late.arrive()
  const presets=[{id:'t',name:'Thick',style:'metahuman:S',look:{color:null,width:250}}]
  const {ctx,preset:row}=await mount(t,{shelf:late.shelf,presets,look:wearing('bob'),prefs:{hairPageSize:48}})
  globalThis.stub.wearGroom=async()=>
    ({state:{...structuredClone(ctx.s),attachments:{groomHair:{id:'h',name:'Crop.hgr'}}}})
  const replaced=[]
  ctx.replace=async(next,options)=>{replaced.push(options);ctx.s=next}
  await row('Thick').click()
  await settle()
  assert.deepEqual([ctx.s.attachments.groomHair?.id,ctx.s.look.grooms,replaced.length,replaced[0].keep],
    ['h',{hair:{width:250}},1,true])
})

test('a click on the worn strands wins over a preset on its way',async t=>{
  const late=metahuman()
  late.arrive()
  const presets=[{id:'t',name:'Thick',style:'metahuman:S',look:{color:null,width:250}}]
  const {ctx,calls,preset:row,tile}=await mount(t,{shelf:late.shelf,presets,worn:(state,slot,styles)=>styles[0],
    attachments:{groomHair:{id:'h',name:'Crop.hgr'}},prefs:{hairPageSize:48}})
  const held=heldLooks()
  row('Thick').click()
  await tile('Crop').click()
  held[0].resolve({color:null,width:250})
  await settle()
  assert.deepEqual([ctx.s.look.grooms,calls.edits.length],[undefined,0])
})

for(const [name,style] of [['an own hairstyle','a'],['a package style','package:pk-2']])
  test('a preset of '+name+' is put on over another style with its look',async t=>{
    const packages=[{id:'pk-2',title:'Package',keys:['picture','hair'],installed:true}]
    const styled={groom:meshRecipe,color:'#223344',asset:new Uint8Array([2])}
    // A package style has a mesh, so its recipe is not the one of a cut.
    const kept=style==='a'?preset(style,'Longer','bob','#aa0000',{length:140}):
      {id:'c',name:'Longer',style,look:{groom:{...meshRecipe,length:140},color:'#aa0000'}}
    const {ctx,preset:row}=await mount(t,{rows:[saved('a','bob')],packages,styled,look:wearing('waves'),
      presets:[kept],prefs:{hairPageSize:48}})
    await settle()
    const replaced=[]
    ctx.replace=async(next,options)=>{replaced.push(options);ctx.s=next}
    await row('Longer').click()
    await settle()
    assert.deepEqual([ctx.s.look.groom.length,ctx.s.look.hairColor,replaced.length,replaced[0].keep],[140,'#aa0000',1,true])
    assert.equal(ctx.s.look.groom.libraryId,style==='a'?'a':'library:pk-2')
    assert.equal(ctx.s.attachments.groom?.id,style==='a'?undefined:'mesh')
  })

const beanie={visible:true,type:'beanie',regions:{whole:{fit:[0,0,0,1]}}}
for(const [name,shade,visible,items,thumb] of [['shows','studio',true,[],'t'],['is hidden','studio',false,[]],
  ['is under a beanie','studio',true,[beanie]],['is in Clay','clay',true,[]],['is in Rig shading','rig',true,[]]])
  test('a new preset takes a picture of the hair only as it looks: the hair '+name,async t=>{
    const {ctx,calls,button,modals}=await mount(t,{look:wearing('bob')})
    ctx.s.look.shade=shade
    ctx.s.wardrobe={items}
    ctx.stage.figure.studio.root.visible=visible
    button('Save preset').click()
    modals[0].querySelector('input').value='Mine'
    await button('Save preset',modals[0]).click()
    await settle()
    const [[,input]]=calls.presets
    assert.deepEqual([input.thumb,input.color],[thumb,'#112233'])
  })

test('a failed look read reports nothing in the background and is tried again after the next list',async t=>{
  const long=preset('preset:bob','Long','bob','#112233',{length:140})
  const {ctx,root,preset:row,calls}=await mount(t,{look:wearing('bob',{length:140}),
    errors:['Disk full.','This preset was removed from the library.']})
  const asked=[]
  let failure=Error('Broken look.')
  globalThis.stub.readPresets=async()=>({presets:[listedRow(long)],folder:'A',read:true})
  globalThis.stub.readPresetLook=async(id,folder,ask)=>{
    asked.push(ask)
    if(failure)throw failure
    return structuredClone(long.look)
  }
  await folderChanged()
  // Not asked for by the user, so it must not ask for the folder either.
  assert.deepEqual([asked,calls.errors,markedPresets(root)],[[false],[],[]])
  // A redraw of the list is no reason to try again.
  sectionOf(root,'Presets').querySelectorAll('button').find(node=>node.textContent==='Women').click()
  await settle()
  assert.equal(asked.length,1)
  failure=null
  await folderChanged()
  assert.deepEqual([asked.length,markedPresets(root)],[2,['Long']])
  // A click which fails says so. The look which is known stays.
  failure=Error('Disk full.')
  await row('Long').click()
  ctx.refresh()
  assert.deepEqual(markedPresets(root),['Long'])
  failure=goneRecord()
  await row('Long').click()
  assert.deepEqual(markedPresets(root),[])
})

test('a look which a click read marks its preset, also after a failed background read',async t=>{
  const long=preset('preset:bob','Long','bob','#112233',{length:140})
  const {root,calls,preset:row}=await mount(t,{look:wearing('bob',{length:140})})
  globalThis.stub.readPresets=async()=>({presets:[listedRow(long)],folder:'A',read:true})
  globalThis.stub.readPresetLook=async()=>{throw Error('Broken look.')}
  await folderChanged()
  assert.deepEqual(markedPresets(root),[])
  globalThis.stub.readPresetLook=async()=>structuredClone(long.look)
  await row('Long').click()
  assert.deepEqual([markedPresets(root),calls.edits.length],[['Long'],0])
})

test('the look of a preset of another style is read once, by the click',async t=>{
  const {ctx,root,calls,preset:row}=await mount(t,{look:wearing('bob'),
    presets:[preset('preset:silk','Wild','silk','#112233',{frizz:99})]})
  ctx.replace=async next=>{
    ctx.s=next
    ctx.edit(()=>{},'commit',{panel:true})
  }
  await row('Wild').click()
  await settle()
  assert.deepEqual([ctx.s.look.groom.cut,markedPresets(root),calls.looks],['silk',['Wild'],['Wild']])
})

test('No hair wins over a preset on its way, also when nothing is worn',async t=>{
  const {ctx,root}=await mount(t,{presets:[preset('preset:bob','Long')]})
  const held=heldLooks(),before=ctx.s
  row(root,'Long').click()
  root.querySelector('.hair-none').click()
  held[0].resolve(longLook)
  await settle()
  assert.equal(ctx.s,before)
  assert.equal(ctx.s.look.hair,'none')
})
const row=(root,name)=>presetRows(root).find(found=>presetName(found)===name)

test('no look is read before a list of presets was read from the folder',async t=>{
  const {calls}=await mount(t,{look:wearing('bob'),read:false,presets:[preset('preset:bob','Long')]})
  assert.deepEqual(calls.looks,[])
})

test('a look is read once while the panel is built anew, and the newest panel marks it',async t=>{
  const long=preset('preset:bob','Long','bob','#112233',{length:140})
  const {ctx,root}=await mount(t,{look:wearing('bob',{length:140})})
  const held=heldLooks()
  globalThis.stub.readPresets=async()=>({presets:[listedRow(long)],folder:'A',read:true})
  await folderChanged()
  for(let i=0;i<3;i++){
    ctx.edit(()=>{},'commit',{panel:true})
    await settle()
  }
  assert.deepEqual([held.length,markedPresets(root)],[1,[]])
  held[0].resolve(long.look)
  await settle()
  assert.deepEqual(markedPresets(root),['Long'])
})

test('a picture of the worn strands is drawn from their groom with the look, and none without it',async()=>{
  const groom={},head={},renderer={},look={width:250,color:'#aa0000'},drawn=[]
  globalThis.stub={captureSkin:async()=>head,drawGroomPicture:(...args)=>{drawn.push(args);return 'picture'}}
  let loaded=groom
  const asked=[]
  const shaped=(slot,settings)=>{asked.push([slot,settings]);return loaded}
  const ctx={s:{attachments:{}},stage:{renderer,figure:{grooms:{shaped}}}}
  assert.equal(await strandPicture(ctx,look),'picture')
  assert.equal(drawn.length,1)
  const [[usedRenderer,usedGroom,usedHead,options]]=drawn
  assert.ok(usedRenderer===renderer&&usedGroom===groom&&usedHead===head&&options.look===look)
  // The groom has the length and density of the look.
  assert.deepEqual(asked,[['hair',look]])
  loaded=undefined
  assert.equal(await strandPicture(ctx,look),undefined)
  assert.equal(drawn.length,1)
})

test('kept strands are handed over with a picture of the file look which is still on its way',async()=>{
  const pictures=[],given=[]
  let picture
  const pair={slot:'hair',item:{id:'file',name:'WI_Hair_S_Tail.hgr'},skin:'skin',scale:1,settings:{}}
  globalThis.stub={captureSkin:async()=>new Float32Array(3),
    // The length and density of this character stay with it.
    strandPair:async(ctx,slot)=>({...pair,slot,settings:{length:60,density:150}}),
    drawGroomPicture:(renderer,groom,head,{look})=>{pictures.push(look);return picture},
    saveStrands:async(input,folder)=>{given.push([input,folder]);return 'row'}}
  const ctx={s:{attachments:{},look:{grooms:{hair:{color:'#aa0000',width:150}}}},
    stage:{renderer:{},figure:{grooms:{shaped:()=>({})}}}}
  const late=Promise.withResolvers()
  picture=late.promise
  // Handed over before the picture is drawn.
  assert.equal(await keepStrands(ctx,'hair','A'),'row')
  const [[{thumb,name,...rest},folder]]=given
  assert.deepEqual([rest,folder,name],[pair,'A','Tail · short'])
  late.resolve('data:tail')
  assert.equal(await thumb,'data:tail')
  assert.deepEqual(pictures,[{color:null,width:100,length:100,density:100}])
  const broken=Promise.reject(Error('No picture.'))
  broken.catch(()=>{})
  picture=broken
  await keepStrands(ctx,'hair','A')
  assert.equal(await given[1][0].thumb,undefined)
  // Brows and lashes show an icon.
  await keepStrands(ctx,'brows','A')
  assert.deepEqual([given[2][0].thumb,pictures.length],[undefined,2])
})

// ---- the edit screen

test('the presets of the edit screen save, wear and mark, and draw nothing of the styles',async t=>{
  const library={audience:'all',catalog:'Gone',length:'all',page:3,catalogs:['Humanoit']}
  const kept={...library}
  let listed=0
  const store={connected:true,listHairstyles:async()=>{listed++;return [file('F')]},readHairstyle:async()=>new Uint8Array()}
  const packages=[{id:'p',title:'Package',keys:['picture','hair'],installed:true}]
  const presets=[preset('a','Long','bob','#112233',{length:140},{updated:3}),...filler(12)]
  const edit=await mount(t,{editing:true,view:kept,store,packages,rows:[saved('a','bob')],presets,
    look:wearing('bob',{libraryId:'a',title:'Saved a'})})
  const {root,ctx,calls,modals,button,choose,preset:row}=edit
  assert.deepEqual([root.querySelectorAll('details').length,sectionOf(root,'Presets').open,counted(root,'Presets')],
    [1,true,'13'])
  // Only the tiles of the presets, and nothing read for the styles.
  assert.equal(root.querySelectorAll('.hair-card').length,12)
  assert.deepEqual([listed,calls.library,calls.thumbs],[0,[],[]])
  assert.equal(row('Long').querySelector('.hint').textContent,'Saved a')
  await row('Long').click()
  await settle()
  assert.deepEqual([ctx.s.look.groom.length,calls.edits.length,markedPresets(root)],[140,1,['Long']])
  ctx.s.look.groom.length=141
  ctx.refresh()
  assert.deepEqual(markedPresets(root),[])
  assert.equal(presetSave(edit).button,'active')
  button('Save preset').click()
  modals[0].querySelector('input').value='Mine'
  await button('Save preset',modals[0]).click()
  await settle()
  assert.deepEqual([calls.presets[0][1].style,calls.presets[0][1].look.groom.length],['a',141])
  assert.deepEqual(markedPresets(root),['Mine'])
  // The number of tiles on a page is chosen here too.
  choose('Tiles per page','24')
  assert.equal(presetNames(root).length,14)
  assert.deepEqual([kept.catalog,kept.page],[library.catalog,library.page])
  // A preset of another style puts that style on.
  const replaced=[]
  ctx.replace=async next=>{replaced.push(next);ctx.s=next}
  await row('S0').click()
  await settle()
  assert.deepEqual([replaced.length,ctx.s.look.groom.cut],[1,'silk'])
})

test('the worn recipe is written out only for a preset with as many strokes',async t=>{
  const {ctx,root}=await mount(t,{look:wearing('bob',{length:140}),presets:[
    preset('preset:bob','Long','bob','#112233',{length:140}),
    preset('preset:bob','Struck','silk','#112233',{edits:[{},{}]})]})
  assert.deepEqual(markedPresets(root),['Long'])
  let written=0
  const stroke={get hits(){written++;return []}}
  ctx.s.look.groom.edits=[stroke]
  ctx.refresh()
  assert.deepEqual([written,markedPresets(root)],[0,[]])
  // With as many strokes as a preset has, it is compared.
  ctx.s.look.groom.edits=[stroke,stroke]
  ctx.refresh()
  assert.ok(written>0)
  ctx.s.look.groom.edits=[]
  ctx.refresh()
  assert.deepEqual(markedPresets(root),['Long'])
})

// The hair panel with made-up tools and library. made lists the libraries which
// it asked for.
const tools_=list=>list.split(' ').map(n=>'export const '+n+'=()=>{}').join('\n')
const {hairPanel}=await load('src/hair-studio/panel.js',{
  'storage.js':tools_('saveAsset'),
  'library.js':names('libraryPanel')+'\n'+tools_('applyStyle readHairFile rememberPreview saveRow'),
  'create.js':tools_('createPanel steps'),
  'groom/panel.js':tools_('importGroom'),
  'groom/project.js':'export const hairCovered=()=>false',
  'import.js':'export const fitDefaults={};'+tools_('encodeAsset readWig solve finishSolve'),
  'strand-preview.js':'export const adaptiveStrands=()=>false',
  'example.js':tools_('example'),'scissors.js':tools_('scissors'),'trim.js':tools_('cutBounds'),
  'flow.js':tools_('rootHold'),'brush.js':'export const brush=()=>()=>{}','balance-pins.js':tools_('balancePins'),
  'lock-shape.js':tools_('shapeTool'),'sculpt.js':tools_('sculptStroke'),
  'lock-groups.js':'export const lockGroups=()=>({dispose(){},select(){}})',
  'paint-selection.js':tools_('paintSelection'),'lock-refine-panel.js':tools_('refineLocks'),
  'reset-edits.js':tools_('resetEdits'),'reference.js':'export const referenceTools=()=>()=>{}',
  'blend-panel.js':tools_('blendTools'),'silhouette-panel.js':tools_('silhouetteTools'),
  'fit-panel.js':tools_('fitTools'),'studio.css':''
})

test('the edit screen keeps one presets section while its tools are built anew',t=>{
  const made=[],marks=[],kept=[],root=new Element('root')
  globalThis.stub={libraryPanel:(ctx,options)=>{
    const box=new Element('details')
    made.push({...options,box})
    if(options.editing)ctx.hairLibrary.presets={mark:()=>marks.push(box)}
    return box
  }}
  const studio={root:{visible:true},mode:'Hybrid',base:{src:[]},lockStatus:{},display(mode){this.mode=mode},refresh(){},
    watchLocks(){}}
  const groom={...settings('bob'),title:'Bob'}
  const project=(hairHistoryId,attachments={})=>({hairHistoryId,look:{hair:'studio',groom:{...groom}},attachments})
  const release=()=>{
    const end=ctx.clearHairPanel
    ctx.clearHairPanel=null
    end?.()
  }
  const build=()=>{
    release()
    root.replaceChildren(hairPanel(ctx,['#000000']))
  }
  const ctx={s:project('h'),tab:'Hair',sub:'Hairstyle',open:new Map(),hairLibrary:{},undo:[],motion:{},
    stage:{figure:{studio,grooms:{}},onRender:new Set()},
    watch:fn=>fn(),panel:keep=>{kept.push(keep);build()},repaint(){},edit:write=>write(ctx.s),focus(){},error(){}}
  t.after(release)
  const button=label=>root.querySelectorAll('button').find(b=>b.textContent===label)
  const editing=()=>made.filter(options=>options.editing)
  const shown=()=>root.querySelectorAll('details')[0]
  build()
  made[0].edit()
  const [first]=editing()
  assert.equal(shown(),first.box)
  // Under the title and above the tools.
  const area=first.box.parent.children,at=area.indexOf(first.box)
  assert.deepEqual([area[at-1].textContent,area[at+1].textContent],['BobBack to library','EditMotionBake'])
  // A tool is built anew.
  ctx.panel(true)
  assert.deepEqual([editing().length,shown()===first.box,marks.at(-1)===first.box],[1,true,true])
  // A preset of the worn style resets the display, which the tool gets back.
  button('Cut').click()
  studio.mode='Hybrid'
  ctx.panel(true)
  assert.equal(studio.mode,'Strands')
  button('Pan').click()
  // Another display and another page keep the scroll, and the page is not filtered.
  button('Strands').click()
  assert.equal(kept.at(-1),true)
  ctx.fieldQuery='curl'
  // As "Filter controls" leaves it, under which a fold is not remembered.
  first.box.dataset.filter=''
  button('Bake').click()
  assert.equal('filter' in first.box.dataset,false)
  assert.deepEqual([kept.at(-1),ctx.fieldQuery,editing().length,shown()===first.box,first.signal.aborted],
    [true,'',1,true,false])
  // A replaced project with the same hairstyle history is still edited, on the same page.
  ctx.s=project('h')
  build()
  assert.deepEqual([first.signal.aborted,editing().length,button('Bake').getAttribute('aria-pressed')],[true,2,'true'])
  // Back to the library.
  button('Back to library').click()
  assert.deepEqual([editing()[1].signal.aborted,made.at(-1).editing],[true,undefined])
  // Another tab, and another project, end the section.
  made.at(-1).edit()
  ctx.tab='Face'
  release()
  assert.equal(editing().at(-1).signal.aborted,true)
  ctx.tab='Hair'
  build()
  const open=editing().at(-1)
  assert.equal(open.signal.aborted,false)
  ctx.s=project('other')
  build()
  assert.deepEqual([open.signal.aborted,made.at(-1).editing],[true,undefined])
  // Worn strands show the library, also once they are gone again.
  made.at(-1).edit()
  ctx.s.attachments.groomHair={id:'h',name:'Crop.hgr'}
  build()
  assert.deepEqual([editing().at(-1).signal.aborted,made.at(-1).editing],[true,undefined])
  delete ctx.s.attachments.groomHair
  const count=editing().length
  build()
  assert.deepEqual([editing().length,made.at(-1).editing],[count,undefined])
  // A character which takes no strands shows its hairstyle, which is edited.
  ctx.stage.figure.grooms=null
  ctx.s.attachments.groomHair={id:'h',name:'Crop.hgr'}
  build()
  made.at(-1).edit()
  assert.deepEqual([editing().length,editing().at(-1).signal.aborted,shown()===editing().at(-1).box],[count+1,false,true])
})
