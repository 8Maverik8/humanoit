// The sections of brows and lashes with the real panel, library, shape settings
// and strand entries on a small stand-in of the page. The rest of the editor is
// made up.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import test from 'node:test'
import {setImmediate as tick} from 'node:timers/promises'
import {build} from 'esbuild'
import {lockMessage} from '../../src/rig/schema.js'
import {lashSettings} from '../../src/portrait/head-properties.js'

class Element{
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.dataset={};this.className='';this.hidden=false;this.style={setProperty(){}}}
  get tagName(){return this.tag.toUpperCase()}
  get textContent(){return this.children.map(c=>c instanceof Element?c.textContent:c).join('')}
  set textContent(value){this.replaceChildren(value)}
  get classList(){return {add:name=>{this.className+=' '+name},toggle(){}}}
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
  replaceChildren(...nodes){this.children=[];this.append(...nodes)}
  replaceWith(node){const {parent}=this,at=parent.children.indexOf(this);parent.children[at]=node;node.parent=parent}
  remove(){
    if(!this.parent)return
    this.parent.children.splice(this.parent.children.indexOf(this),1)
    this.parent=null
  }
  setAttribute(key,value){this.attrs[key]=String(value)}
  getAttribute(key){return this.attrs[key]??null}
  hasAttribute(key){return key in this.attrs}
  // Only clicks are heard, which the sections of a tab listen to.
  addEventListener(type,listener){if(type==='click')(this.clicks??=[]).push(listener)}
  matches(selector){
    return selector.split(',').some(part=>part[0]==='.'?String(this.className).split(' ').includes(part.slice(1)):this.tag===part)
  }
  closest(selector){return this.matches(selector)?this:this.parent?.closest(selector)??null}
  querySelectorAll(selector){
    return this.children.filter(node=>node instanceof Element)
      .flatMap(node=>[...node.matches(selector)?[node]:[],...node.querySelectorAll(selector)])
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]??null}
  // As in a page, a click on the title of a section folds or unfolds it, after
  // its listeners.
  click(){
    if(this.disabled)return
    for(const listener of this.clicks??[])listener()
    if(this.tag==='summary')this.parent.open=!this.parent.open
    return this.onclick?.()
  }
  scrollIntoView(){}
  focus(){globalThis.document.activeElement=this}
}
globalThis.Option=class extends Element{constructor(label,value){super('option');this.value=value;this.textContent=label}}
globalThis.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),addEventListener(){}}
// Node 22 holds what ends a listener with a signal weakly, so after a garbage
// collection a panel which has ended would still react. A page removes it.
const page=()=>Object.assign(new EventTarget(),{addEventListener(type,listener,options){
  EventTarget.prototype.addEventListener.call(this,type,listener,options)
  options?.signal?.addEventListener('abort',()=>this.removeEventListener(type,listener),{once:true})
}})
// show() brings every observed node into view.
const observers=[]
globalThis.IntersectionObserver=class{
  constructor(notify){this.notify=notify;this.nodes=new Set();observers.push(this)}
  observe(node){this.nodes.add(node)}
  unobserve(node){this.nodes.delete(node)}
  disconnect(){this.nodes.clear()}
}
const show=async()=>{
  for(const {notify,nodes} of observers)notify([...nodes].map(target=>({target,isIntersecting:true})))
  await tick()
}

// These run as written. Every other module of theirs gives empty names.
const real=['app/parts.js','app/ui.js','app/dental-panel.js','hair-studio/groom/panel.js','hair-studio/face-library.js',
  'hair-studio/shelf.js','hair-studio/catalog-fields.js','hair-studio/presets.js','hair-studio/tile-list.js']
  .map(file=>resolve('src',file))
const kept=['rig/schema.js','portrait/head-properties.js','hair-studio/groom/project.js','hair-studio/catalog.js',
  'hair-studio/looks.js'].map(file=>resolve('src',file))
const imports=new Map()
for(const file of real)for(const [,list,path] of readFileSync(file,'utf8').matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'/gm)){
  const target=resolve(dirname(file),path)
  const names=imports.get(target)??new Set()
  for(const name of list.split(','))names.add(name.trim().split(/\s+as\s+/)[0])
  imports.set(target,names)
}
const stand=(file,made)=>[...imports.get(resolve('src',file))].map(name=>
  'export const '+name+'='+(made.includes(name)?'(...a)=>globalThis.shelf.'+name+'(...a)':'()=>{}')).join('\n')
const mocks={
  // Rows elsewhere in the panel, without which "Filter controls" is not offered.
  'studio/fabric.js':"export const appearanceControls=['One','Two','Three'].map(id=>({id,label:id,group:'Beard',type:'range',min:0,max:1}))",
  'app/fidelity-panel.js':"export const fidelitySwitch=()=>document.createElement('div');export const fiberPanel=()=>[]",
  // The brush replaces ctx.clearHairPanel, as the real one does.
  'app/groom-brush.js':"export const groomBrushPanel=ctx=>{ctx.clearHairPanel=()=>{globalThis.shelf.brushEnded++};return document.createElement('div')}",
  'app/nixie/stepper.js':"export const stepper=(track,value)=>{const box=document.createElement('div');box.append(track,value);return box}",
  'app/lash-palette.js':"export const lashPaletteURL=()=>''",
  'app/i18n/engine.js':"export const translate=text=>text",
  'app/storage.js':stand('app/storage.js',['readHairMarks','readPresets','readPresetLook','savePreset','saveStrands',
    'removeHairstyle','updateHairstyle']),
  'app/metahuman-wardrobe.js':'groomShelf styleBlock thumbnail wornStyle wearGroom wearStrands strandPair'.split(' ')
    .map(name=>'export const '+name+'=(...a)=>globalThis.shelf.'+name+'(...a)').join('\n')
}
const out=await build({stdin:{contents:"export {stylePanel} from './src/app/parts.js';export {lashPanel} from './src/app/dental-panel.js';"+
  "export {filterFields} from './src/app/nixie/panels.js'",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
  loader:{'.css':'empty'},
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/^\./},({path,importer,resolveDir})=>{
      if(!real.includes(importer))return
      const target=resolve(resolveDir,path)
      if(real.includes(target)||kept.includes(target))return {path:target}
      return {path:target,namespace:'fixture'}
    })
    b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>{
      const mock=Object.entries(mocks).find(([file])=>resolve('src',file)===path)?.[1]
      return {contents:mock??[...imports.get(path)??[]].map(name=>'export const '+name+'=()=>{}').join('\n')}
    })
  }}]})
const {stylePanel,lashPanel,filterFields}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'))

const file=(name,digit)=>({id:digit.repeat(64),name})
// Strands named like the files of the MetaHuman styles below.
const strands=()=>({groomHair:file('hair.hgr','1'),groomBrows:file('Eyebrows_M_Arch.hgr','2'),
  groomLashes:file('Eyelashes_S_Fine.hgr','3')})
const styles={brows:[{set:'Eyebrows_M_Arch',label:'Arch · medium',thumbnail:'arch'}],
  lashes:[{set:'Eyelashes_S_Fine',label:'Fine · short',thumbnail:'fine'}]}
const project=(attachments={},more={})=>({engine:'epic',head:{},attachments,
  look:{shade:'studio',grooms:Object.keys(attachments).length?{hair:{width:150},brows:{width:20},lashes:{width:30}}:undefined},...more})

const shapes=['ShortSparse','ShortFine','ShortThin','LongSlightCurl','LongCurl','LongThickCurl']
const labels=['Short Sparse','Short Fine','Short Thin','Long Slight Curl','Long Curl','Long Thick Curl']
const browSettings=['Brow color','Density','Brow fill','Brow length','Brow softness']

// An editor with one project. build() makes the sections anew, as a change does.
function editor(s,{grooms=true,anime=false,reason,presets=[],rows=[]}={}){
  let kept=rows
  // The libraries of earlier editors no longer hear of the folder.
  globalThis.window=page()
  observers.length=0
  globalThis.shelf={brushEnded:0,reads:0,styleBlock:()=>null,thumbnail:async()=>new Blob(),
    // The catalog of styles is known also while their files are missing.
    groomShelf:async()=>({styles,reasons:reason?{brows:reason,lashes:reason}:{}}),
    wornStyle:(state,slot,list)=>list.find(style=>style.set+'.hgr'===state.attachments[{brows:'groomBrows',lashes:'groomLashes'}[slot]]?.name),
    readHairMarks:async slot=>{
      globalThis.shelf.reads++
      return {rows:kept.filter(row=>row.strands.slot===slot),marks:{},folder:'A',read:true}
    },
    removeHairstyle:async id=>{kept=kept.filter(row=>row.id!==id)},
    updateHairstyle:async(id,patch)=>{globalThis.shelf.updated.push([id,patch])},updated:[],
    // The worn strands of a slot and the style which the folder keeps of them.
    strandPair:async(ctx,slot)=>({slot,item:ctx.s.attachments[{brows:'groomBrows',lashes:'groomLashes'}[slot]],
      skin:ctx.s.attachments.groomSkin.id,scale:1,settings:{}}),
    saveStrands:async({slot,item,skin,name})=>{
      const row={id:'kept-'+slot,updated:2,name,catalog:'Imported',item,strands:{slot,skin,scale:1,settings:{}}}
      kept=[...kept,row]
      return row
    },
    wearStrands:async(ctx,slot,row)=>{globalThis.shelf.worn.push(row.id);return {state:ctx.snapshot()}},worn:[],
    // A list leaves the looks out.
    readPresets:async()=>({presets:presets.map(({look,...row})=>({updated:1,...row})),folder:'A',read:true}),
    readPresetLook:async id=>structuredClone(presets.find(row=>row.id===id).look),
    savePreset:async preset=>{saved.push(preset);return {id:'new'+saved.length,updated:2,...preset}}}
  const edits=[],replaced=[],focused=[],options=[],saved=[],modals=[],menus=[]
  // A dialog whose close fires its event, as a page does.
  const modal=title=>{
    const main=document.createElement('div'),closers=[]
    main.title=title
    modals.push(main)
    return {main,close(){for(const closed of closers)closed()},dialog:{setAttribute(){},
      querySelector:()=>document.createElement('button'),addEventListener:(type,closed)=>closers.push(closed)}}
  }
  const ctx={modal,s,tab:'Hair',sub:'Brows & lashes',open:new Map(),
    stage:{figure:{animeFaceActive:anime,grooms:grooms?{view:()=>undefined}:null}},
    watch(){},focus:view=>focused.push(view),preferences(){},task:async(label,run)=>run(),
    error:e=>assert.fail(e),
    undo:[],
    edit:fn=>{edits.push(structuredClone(ctx.s));ctx.undo.push({});fn(ctx.s)},
    snapshot:()=>structuredClone(ctx.s),
    replace:async(next,how)=>{replaced.push(ctx.s);options.push(how);ctx.s=next}}
  const build=async()=>{
    ctx.clearHairPanel?.()
    ctx.clearHairPanel=null
    const panel=stylePanel(ctx)
    for(let i=0;i<4;i++)await tick()
    const section=title=>{
      const box=panel.querySelectorAll('details')
        .find(found=>found.querySelector('.section-title')?.textContent===title)
      const root=box.querySelectorAll('.groom-studio')[0]
      // The number beside the title.
      const count=()=>box.querySelector('summary').querySelector('.hint').textContent
      const buttons=()=>root.querySelectorAll('button')
      const button=label=>buttons().find(b=>b.getAttribute('aria-label')===label||b.textContent===label)
      const grid=()=>root.querySelector('.hair-library')
      return {root,button,count,
        // The names of the cards on top, the native one first.
        worn:()=>root.querySelectorAll('.hair-worn').map(card=>card.querySelector('h3').textContent),
        cards:()=>root.querySelectorAll('.hair-worn'),
        remove:(at=0)=>root.querySelectorAll('.hair-worn')[at].querySelector('button'),
        titles:()=>grid().children.map(tile=>tile.querySelector('span').textContent),
        tile:name=>button(name==='None'?'None':'Apply '+name),
        pressed:()=>grid().querySelectorAll('button').filter(b=>b.getAttribute('aria-pressed')==='true')
          .map(b=>b.getAttribute('aria-label').replace('Apply ','')),
        adjust:()=>root.querySelectorAll('details').find(found=>found.querySelector('summary').textContent==='Adjust'),
        sliders:()=>root.querySelectorAll('input').filter(el=>el.getAttribute('type')==='range')
          .map(el=>el.getAttribute('aria-label'))}
    }
    // The tiles of the presets of both, their names, the marked ones and one by name.
    const all=()=>section('Presets')
    const rows=()=>all().root.querySelector('.hair-library').children.map(box=>box.querySelector('.hair-card'))
    const named=row=>row.querySelector('span').textContent
    return {panel,brows:section('Brows'),lashes:section('Lashes'),all,
      presets:()=>rows().map(named),
      marked:()=>rows().filter(row=>row.getAttribute('aria-pressed')==='true').map(named),
      preset:name=>rows().find(row=>named(row)===name)}
  }
  ctx.showMenu=(anchor,choices)=>menus.push(choices)
  return {ctx,edits,replaced,focused,options,saved,modals,menus,build}
}

test('each section is one list: None, the Humanoit forms and then the MetaHuman styles',async()=>{
  const {edits,replaced,build}=editor(project())
  const {panel,brows,lashes}=await build()
  assert.deepEqual(brows.titles(),['Natural','Arch · medium'])
  assert.deepEqual(lashes.titles(),['None',...labels,'Natural','Fine · short'])
  assert.deepEqual([brows.worn(),brows.pressed()],[['Natural'],['Natural']])
  assert.deepEqual([lashes.worn(),lashes.pressed()],[['Natural'],['Natural']])
  assert.equal(brows.remove(),null)
  // No switch between two sets of lashes.
  assert.equal(panel.querySelectorAll('.choose').some(box=>box.getAttribute('aria-label')==='Source'),false)
  assert.deepEqual([edits.length,replaced.length],[0,0])
})

for(const [name,value] of [['Long Curl','LongCurl'],['None','none']])
  test('picking '+name+' over lash strands takes them off in one replacement',async()=>{
    const state=project(strands()),before=structuredClone(state)
    const {ctx,edits,replaced,build}=editor(state)
    const {lashes}=await build()
    assert.deepEqual([lashes.worn(),lashes.pressed()],[['Eyelashes_S_Fine'],['Fine · short']])
    assert.deepEqual(lashes.sliders(),['Thickness'])
    await lashes.tile(name).click()
    assert.deepEqual([edits.length,replaced.length],[0,1])
    // Undo returns the project as it was before the pick.
    assert.deepEqual(replaced[0],before)
    assert.equal(ctx.s.head.lashes,value)
    assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair','groomBrows'])
    assert.deepEqual(Object.keys(ctx.s.look.grooms),['hair','brows'])
    assert.deepEqual((await build()).lashes.pressed(),[name])
  })

test('Remove takes brow strands back to Natural, and lashes to none',async()=>{
  const {ctx,edits,replaced,build}=editor(project(strands()))
  await (await build()).brows.remove().click()
  assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair','groomLashes'])
  assert.equal(ctx.s.head.lashes,undefined)
  assert.deepEqual((await build()).brows.worn(),['Natural'])
  await (await build()).lashes.remove().click()
  assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair'])
  assert.equal(ctx.s.head.lashes,'none')
  assert.deepEqual([edits.length,replaced.length],[0,2])
  const {lashes}=await build()
  assert.deepEqual([lashes.worn(),lashes.pressed()],[[],['None']])
  assert.equal(lashes.adjust(),undefined)
})

test('without strands a shape, Remove and None are plain edits',async()=>{
  const {ctx,edits,replaced,build}=editor(project())
  await (await build()).lashes.tile('Short Fine').click()
  assert.equal(ctx.s.head.lashes,'ShortFine')
  const {lashes}=await build()
  assert.deepEqual([lashes.worn(),lashes.pressed()],[['Short Fine'],['Short Fine']])
  await lashes.remove().click()
  assert.equal(ctx.s.head.lashes,'none')
  ctx.s.head.lashes='LongCurl'
  await (await build()).lashes.tile('None').click()
  assert.equal(ctx.s.head.lashes,'none')
  assert.deepEqual([edits.length,replaced.length],[3,0])
})

test('a lash value which no tile offers has a card and no pressed tile',async()=>{
  const {build}=editor(project({},{head:{lashes:'Feather'}}))
  const {lashes}=await build()
  assert.deepEqual([lashes.worn(),lashes.pressed()],[['Feather'],[]])
})

test('every setting of the worn form is under Adjust',async()=>{
  const {build}=editor(project())
  const {brows,lashes}=await build()
  const text=brows.adjust().textContent
  for(const label of ['Shape and thickness',...browSettings])assert.ok(text.includes(label),label)
  assert.ok(!text.includes('Thickness')&&lashes.sliders().includes('Eyelash upper length'))
  assert.equal(lashes.adjust().querySelector('.lash-tiles'),null)
  // Brows and lashes open apart from each other.
  brows.adjust().isConnected=true
  brows.adjust().open=true
  brows.adjust().ontoggle()
  const again=await build()
  assert.deepEqual([again.brows.adjust().open,again.lashes.adjust().open],[true,false])
})

test('with strands Adjust holds their controls, and brows keep Shape and thickness',async()=>{
  const {build}=editor(project(strands()))
  const {brows}=await build()
  const text=brows.adjust().textContent
  assert.ok(text.includes('Shape and thickness')&&text.includes('Thickness'))
  for(const label of browSettings)assert.ok(!text.includes(label),label)
  assert.deepEqual(brows.sliders(),['Thickness'])
})

test('under the Anime face the native form is worn, and the hidden strands have a card of their own',async()=>{
  const {ctx,edits,replaced,build}=editor(project(strands()),{anime:true})
  const {brows,lashes}=await build()
  assert.deepEqual([brows.worn(),brows.pressed()],[['Natural','Eyebrows_M_Arch'],['Natural']])
  assert.deepEqual([lashes.worn(),lashes.pressed()],[['Natural','Eyelashes_S_Fine'],['Natural']])
  assert.ok(lashes.sliders().includes('Eyelash upper length')&&!lashes.sliders().includes('Thickness'))
  // A pick is a plain edit which keeps the strands.
  await lashes.tile('Short Fine').click()
  assert.deepEqual([edits.length,replaced.length],[1,0])
  assert.equal(ctx.s.head.lashes,'ShortFine')
  assert.deepEqual(ctx.s.attachments,strands())
  await (await build()).lashes.remove(1).click()
  assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair','groomBrows'])
  assert.equal(ctx.s.head.lashes,'ShortFine')
})

test('a rigged character keeps its lash shape, and only strands come off',async()=>{
  const rig={version:1,mode:'joints'}
  const {ctx,edits,replaced,build}=editor(project(strands(),{rig,head:{lashes:'LongCurl'}}))
  let {lashes}=await build()
  for(const name of ['None',...labels.filter(label=>label!=='Long Curl'),'Natural']){
    assert.equal(lashes.tile(name).disabled,true,name)
    // On a page the property replaces the attribute of the same name.
    assert.equal(lashes.tile(name).title??lashes.tile(name).getAttribute('title'),lockMessage,name)
  }
  assert.equal(lashes.tile('Long Curl').disabled,false)
  assert.equal(lashes.tile('Fine · short').disabled,false)
  // The shape of the head takes the strands off as it is.
  await lashes.tile('Long Curl').click()
  assert.deepEqual(Object.keys(ctx.s.attachments),['groomHair','groomBrows'])
  assert.equal(ctx.s.head.lashes,'LongCurl')
  assert.equal(ctx.s.look.creatorLashes,undefined)
  lashes=(await build()).lashes
  assert.deepEqual([lashes.worn(),lashes.remove()],[['Long Curl'],null])
  // Remove takes only the strands off.
  ctx.s=project(strands(),{rig})
  await (await build()).lashes.remove().click()
  assert.equal(ctx.s.head.lashes,undefined)
  assert.deepEqual([edits.length,replaced.length],[0,2])
})

test('without strand support there are only the built-in forms, and the strands stay',async()=>{
  const {ctx,edits,replaced,build}=editor(project(strands()),{grooms:false})
  const {brows,lashes}=await build()
  assert.deepEqual(brows.titles(),['Natural'])
  assert.deepEqual(lashes.titles(),['None',...labels,'Natural'])
  assert.deepEqual([lashes.worn(),lashes.pressed()],[['Natural'],['Natural']])
  assert.equal(brows.button('Import'),undefined)
  assert.equal(lashes.button('Import'),undefined)
  assert.ok(lashes.button('Frame eyelashes'))
  await lashes.tile('Long Curl').click()
  assert.deepEqual([edits.length,replaced.length],[1,0])
  assert.deepEqual(ctx.s.attachments,strands())
})

test('missing MetaHuman files leave the forms, the reason, Open Packages and Import',async()=>{
  const {build}=editor(project(),{reason:'Set up the shared look first.'})
  const {brows,lashes}=await build()
  for(const view of [brows,lashes]){
    assert.equal(view.root.querySelector('.hair-missing').hidden,false)
    assert.match(view.root.querySelector('.hair-missing').textContent,/^Set up the shared look first\./)
    assert.ok(view.button('Open Packages')&&view.button('Import'))
  }
})

test('an own .hgr is only the card, under its file name',async()=>{
  const own={groomBrows:file('My arch.hgr','4')}
  const {brows}=await editor(project(own)).build()
  assert.deepEqual([brows.worn(),brows.pressed()],[['My arch'],[]])
  assert.equal(brows.cards()[0].querySelector('.hint').textContent,'')
  assert.ok(brows.remove())
})

test('face fidelity leaves the brows to their own section and keeps the lash settings',async()=>{
  const state=project()
  state.look.faceFidelity=true
  const {brows,lashes}=await editor(state).build()
  assert.equal(brows.adjust(),undefined)
  assert.deepEqual(brows.titles(),['Natural','Arch · medium'])
  assert.ok(lashes.sliders().includes('Eyelash upper length'))
})

test('Frame eyelashes shows the eyes',async()=>{
  const {focused,build}=editor(project())
  ;(await build()).lashes.button('Frame eyelashes').click()
  assert.deepEqual(focused,['eyes'])
})

for(const query of ['brow','lash'])
  test('"Filter controls" finds the settings under Adjust by “'+query+'”',async()=>{
    for(const attachments of [{},strands()]){
      const {ctx,build}=editor(project(attachments))
      const {panel}=await build()
      ctx.fieldQuery=query
      // Without a field the panel has too few rows and nothing was filtered.
      assert.ok(filterFields(ctx,panel,true))
      const box=title=>panel.querySelectorAll('details')
        .find(node=>node.querySelector('.section-title')?.textContent===title)
      const [own,other]=query==='brow'?['Brows','Lashes']:['Lashes','Brows']
      const row=(title,label)=>box(title).querySelectorAll('.param,.color-row')
        .find(found=>found.querySelector('label,.line-label').textContent===label)
      assert.equal(box(own).hidden,false)
      // The rows of the other section stay hidden.
      if(attachments.groomBrows){
        assert.equal(row(own,'Thickness').hidden,false,query)
        assert.equal(row(other,'Thickness').hidden,true,query)
      }else{
        const [mine,theirs]=query==='brow'?['Density','Upper length']:['Upper length','Density']
        assert.equal(row(own,mine).hidden,false,query)
        assert.equal(row(other,theirs).hidden,true,query)
      }
    }
  })

test('a hidden style under the Anime face is not loaded again',async()=>{
  const {ctx,edits,replaced,build}=editor(project(strands()),{anime:true})
  const {brows,lashes}=await build()
  const loads=[]
  ctx.task=async label=>loads.push(label)
  for(const tile of [brows.tile('Arch · medium'),lashes.tile('Fine · short')]){
    assert.equal(tile.getAttribute('aria-pressed'),'false')
    await tile.click()
  }
  assert.deepEqual([loads.length,edits.length,replaced.length],[0,0,0])
})

test('the end of the panel stops the brush and both libraries',async()=>{
  const state=project()
  state.look.faceFidelity=true
  const {ctx,build}=editor(state)
  await build()
  const changed=async()=>{
    window.dispatchEvent(new Event('humanoit-projects-changed'))
    await tick()
  }
  const before=globalThis.shelf.reads
  await changed()
  assert.equal(globalThis.shelf.reads,before+2)
  ctx.clearHairPanel()
  await changed()
  assert.deepEqual([globalThis.shelf.brushEnded,globalThis.shelf.reads],[1,before+2])
})

test('the card of the worn style has the picture of its tile',async()=>{
  const picture=view=>view.cards()[0].querySelector('.hair-worn-picture')
  let {lashes}=await editor(project({},{head:{lashes:'LongCurl'}})).build()
  assert.equal(picture(lashes).querySelector('img').getAttribute('src'),'./thumbs/features/LongCurl.webp')
  const natural=await editor(project()).build()
  for(const slot of ['brows','lashes'])for(const node of [picture(natural[slot]),natural[slot].tile('Natural')])
    assert.equal(node.querySelector('img')?.getAttribute('src'),'./thumbs/features/'+slot+'-natural.webp')
  const worn=(await editor(project(strands())).build()).lashes
  await show()
  assert.match(picture(worn).querySelector('img')?.getAttribute('src')??'',/^blob:/)
})

test('a blocked shape of a rigged character can be selected for a catalog',async()=>{
  const {build}=editor(project({},{rig:{version:1,mode:'joints'}}))
  const {lashes}=await build()
  lashes.button('Select').click()
  assert.equal(lashes.tile('Short Fine').disabled,false)
  await lashes.tile('Short Fine').click()
  assert.equal(lashes.tile('Short Fine').getAttribute('aria-pressed'),'true')
  assert.equal(lashes.button('Catalog').disabled,false)
})

test('the shape picker of the other pages is as it was',()=>{
  const {ctx,edits,replaced}=editor(project())
  const panel=lashPanel(ctx)
  assert.equal(panel.className,'makeup-panel creator-eye-panel lash-panel')
  assert.equal(panel.children[0].className,'pad stack')
  assert.equal(panel.querySelector('h3').textContent,'Eyelashes')
  assert.equal(panel.querySelector('.hair-library'),null)
  const tiles=panel.querySelector('.lash-tiles').children
  assert.deepEqual(tiles.map(b=>b.className),Array(8).fill('mk-tile'))
  assert.deepEqual(tiles.map(b=>b.dataset.lash),['none',...shapes,'default'])
  assert.equal(tiles.at(-1).textContent,'Natural')
  tiles[2].click()
  assert.deepEqual([edits.length,replaced.length],[1,0])
  assert.equal(ctx.s.head.lashes,'ShortFine')
})

const preset=(style,name,look)=>({id:name,name,style,look})
const browLook={browColor:'#112233',browDensity:40,browFill:0,browLength:10,browSoftness:0}
const presets=[preset('brows:default','Thin',browLook),preset('brows:default','Broken',{browDensity:900}),
  preset('lashes:default','Long',{UpperLength:.3,Curl:.9}),preset('lashes:LongCurl','Other',{UpperLength:1}),
  preset('metahuman:Eyebrows_M_Arch','Bold',{color:'#aa0000',width:180}),
  preset('metahuman:Eyelashes_S_Fine','Fine',{color:null,width:100})]

const all=['Thin','Broken','Long','Other','Bold','Fine']
// A click on a preset reads its look first.
const click=async button=>{
  await button.click()
  for(let i=0;i<4;i++)await tick()
}

test('one section has the presets of brows and lashes, each tile saying which, and each title counts its tiles',async()=>{
  const {build}=editor(project(),{presets})
  const made=await build()
  assert.deepEqual(made.presets(),all)
  assert.deepEqual([made.brows.count(),made.lashes.count(),made.all().count()],['2','8','6'])
  const second=name=>made.preset(name).querySelector('.hint').textContent
  assert.deepEqual([second('Thin'),second('Other'),second('Bold')],
    ['Brows · Natural','Lashes · Long Curl','Brows · Arch · medium'])
  assert.deepEqual(made.marked(),[])
  assert.equal(made.all().root.querySelectorAll('.choose').length,0)
})

test('a preset goes on in one edit, and the tile of the worn form puts its own look back',async()=>{
  const {ctx,edits,replaced,build}=editor(project(),{presets})
  const errors=[]
  ctx.error=e=>errors.push(e.message)
  const made=await build()
  await click(made.preset('Thin'))
  assert.deepEqual([ctx.s.look.browColor,ctx.s.look.browDensity,ctx.s.look.browLength],['#112233',40,10])
  // Defaults are not written.
  assert.equal(Object.hasOwn(ctx.s.look,'browFill'),false)
  await click(made.preset('Long'))
  assert.deepEqual([ctx.s.look.creatorLashes.UpperLength,ctx.s.look.creatorLashes.Curl,ctx.s.head.lashes],[.3,.9,undefined])
  assert.deepEqual([edits.length,replaced.length],[2,0])
  // A slider keeps single precision, which is the same look. Each section marks one.
  ctx.s.look.creatorLashes.UpperLength=Math.fround(.3)
  const again=await build()
  assert.deepEqual(again.marked(),['Thin','Long'])
  await click(again.preset('Long'))
  assert.equal(edits.length,2)
  await click(again.preset('Broken'))
  assert.deepEqual([errors,edits.length],[['This preset cannot be used.'],2])
  // From a preset, from edits, and when nothing differs.
  for(const [form,key,changed] of [['brows','browDensity',{browDensity:40}],['lashes','creatorLashes',null]]){
    const before=edits.length,tile=(await build())[form].tile('Natural')
    await click(tile)
    assert.deepEqual([Object.hasOwn(ctx.s.look,'browDensity'),edits.length],[false,before+1])
    if(form==='lashes')assert.deepEqual(ctx.s.look.creatorLashes,lashSettings())
    if(changed)Object.assign(ctx.s.look,changed)
    else ctx.s.look[key]={...ctx.s.look[key],Curl:.9}
    await click(tile)
    assert.equal(edits.length,before+2)
    await click(tile)
    assert.equal(edits.length,before+2)
  }
  assert.equal(ctx.s.look.browColor,'#392322')
  assert.equal((await build()).all().button('Save brows').hidden,false)
})

test('a preset of another form wears that form with the changes, one edit',async()=>{
  const {ctx,edits,build}=editor(project(),{presets})
  await click((await build()).preset('Other'))
  assert.deepEqual([ctx.s.head.lashes,ctx.s.look.creatorLashes.UpperLength,edits.length],['LongCurl',1,1])
})

test('a preset of a built-in form takes the worn strands off in the same step',async()=>{
  const {ctx,replaced,options,build}=editor(project(strands()),{presets})
  await click((await build()).preset('Thin'))
  assert.equal(replaced.length,1)
  assert.equal(ctx.s.attachments.groomBrows,undefined)
  assert.equal(ctx.s.look.browDensity,40)
  // The panel keeps its place, unlike after a click on a tile.
  assert.equal(options[0].keep,true)
  await click((await build()).lashes.tile('Long Curl'))
  assert.deepEqual([replaced.length,options[1].keep],[2,undefined])
})

test('a preset of a MetaHuman style which is not worn keeps the place of the panel',async()=>{
  const {ctx,options,build}=editor(project(),{presets})
  globalThis.shelf.wearGroom=async()=>({state:{...structuredClone(ctx.s),attachments:strands()}})
  await click((await build()).preset('Bold'))
  assert.deepEqual([ctx.s.look.grooms.brows,options.length,options[0].keep],[{width:180,color:'#aa0000'},1,true])
})

test('on a rigged character a preset of another lash form is blocked, like its tile',async()=>{
  const {build}=editor(project({},{rig:{version:1,mode:'joints'}}),{presets})
  const made=await build()
  assert.deepEqual([made.preset('Other').disabled,made.preset('Other').getAttribute('title'),made.preset('Long').disabled],
    [true,lockMessage,false])
})

test('presets of lashes work on a rigged character and under the Anime face',async()=>{
  for(const options of [{rig:{version:1,mode:'joints'}},{}]){
    const {ctx,build}=editor(project(options.rig?{}:strands(),options),{presets,anime:!options.rig})
    const made=await build()
    await click(made.preset('Long'))
    assert.equal(ctx.s.look.creatorLashes.Curl,.9)
    assert.equal(ctx.s.head.lashes,undefined)
    // Hidden strands have a card of their own, which saves nothing either.
    const rebuilt=await build()
    if(!options.rig)assert.equal(rebuilt.lashes.cards().length,2)
    assertPlainCards(rebuilt)
    assert.equal(rebuilt.all().root.querySelectorAll('button')
      .filter(button=>button.textContent==='Save lashes').length,1)
  }
})

// The sections of brows and lashes, with their worn cards, save no preset and
// tell no reason. worn are the kinds which have a card.
function assertPlainCards(made,worn=['brows','lashes']){
  for(const slot of worn){
    const {root,cards}=made[slot]
    assert.ok(cards().length)
    assert.deepEqual(root.querySelectorAll('button').map(b=>b.textContent).filter(text=>/^Save/.test(text)),[])
    assert.deepEqual(root.querySelectorAll('p').filter(line=>/[Pp]resets/.test(line.textContent)),[])
  }
}

// Save brows or Save lashes of the Presets section, and the lines of its kind
// shown anywhere which tell why not.
function presetSave(made,slot){
  assertPlainCards(made)
  const name=slot==='brows'?'Brows':'Lashes',save=made.all().button('Save '+slot)
  return {button:save.hidden?'hidden':save.disabled?'disabled: '+save.getAttribute('title'):'active',
    why:made.panel.querySelectorAll('p')
      .filter(line=>!line.hidden&&line.textContent.startsWith(name+' · ')&&/[Pp]resets/.test(line.textContent))
      .map(line=>line.textContent.slice(name.length+3))}
}

const boughtStrands=()=>({groomBrows:file('Bought brows.hgr','4'),groomLashes:file('Bought lashes.hgr','5'),
  groomSkin:file('skin','6')})

test('strands of a bought model take a preset for brows and lashes, and no reason is told',async()=>{
  const {build}=editor(project(boughtStrands()),{presets})
  const made=await build()
  for(const slot of ['brows','lashes'])
    assert.deepEqual(presetSave(made,slot),{button:'active',why:[]},slot)
})

// A style of the library which holds the file of a slot on the skin of project.
const keptStyle=(slot,attachments)=>({id:'one-'+slot,updated:1,name:'Mine '+slot,catalog:'Imported',
  item:attachments[{brows:'groomBrows',lashes:'groomLashes'}[slot]],strands:{slot,skin:'6'.repeat(64),scale:1,settings:{}}})

test('kept strands are tiles of their section, and hidden ones are not loaded again',async()=>{
  const attachments=boughtStrands()
  const rows=['brows','lashes'].map(slot=>keptStyle(slot,attachments))
  const shown=await editor(project(attachments),{rows}).build()
  for(const slot of ['brows','lashes']){
    assert.equal(shown[slot].tile('Mine '+slot).getAttribute('aria-pressed'),'true',slot)
    assert.deepEqual(shown[slot].titles().filter(title=>title.startsWith('Mine')),['Mine '+slot])
  }
  const hidden=await editor(project(attachments),{rows,anime:true}).build()
  const tile=hidden.brows.tile('Mine brows')
  assert.equal(tile.getAttribute('aria-pressed'),'false')
  await click(tile)
  assert.deepEqual(globalThis.shelf.worn,[])
  const other=await editor(project(),{rows}).build()
  await click(other.brows.tile('Mine brows'))
  assert.deepEqual(globalThis.shelf.worn,['one-brows'])
})

test('deleting a catalog of brows or lashes never offers to delete its styles',async()=>{
  const attachments=boughtStrands()
  for(const slot of ['brows','lashes']){
    const {build,modals}=editor(project(attachments),{rows:[keptStyle(slot,attachments)]})
    const made=await build()
    const filter=made[slot].root.querySelectorAll('select').find(el=>el.getAttribute('aria-label')==='Catalog')
    filter.value='Imported'
    filter.onchange()
    await click(made[slot].button('Delete catalog'))
    assert.deepEqual(modals.at(-1).querySelectorAll('button').map(button=>button.textContent),
      ['Cancel','Delete catalog'],slot)
  }
})

test('deleting kept brows never speaks of a hairstyle',async()=>{
  const attachments=boughtStrands()
  const {build,modals,menus}=editor(project(attachments),{rows:[keptStyle('brows',attachments)],
    presets:[{id:'p',name:'Dark',style:'brows:one-brows',look:{color:null,width:100}}]})
  const made=await build()
  await click(made.brows.button('Manage Mine brows'))
  await menus.at(-1).find(([label])=>label==='Delete')[2]()
  const dialog=modals.at(-1)
  assert.equal(dialog.title,'Delete style?')
  assert.doesNotMatch(dialog.textContent,/hairstyle/i)
  assert.match(dialog.textContent,/Presets1/)
  // Only what the panel itself takes off the list is seen.
  globalThis.shelf.readPresets=()=>new Promise(()=>{})
  await click(dialog.querySelectorAll('button').find(button=>button.textContent==='Delete'))
  assert.deepEqual((await build()).brows.titles().includes('Mine brows'),false)
})

test('Save brows puts bought brows into the library with their preset, and lashes stay out',async()=>{
  const {build,modals,saved,ctx}=editor(project(boughtStrands()))
  const before=structuredClone(ctx.s)
  const made=await build()
  await click(made.all().button('Save brows'))
  const main=modals.at(-1)
  main.querySelector('input').value='Dark'
  await click(main.querySelectorAll('button').find(button=>button.textContent==='Save preset'))
  for(let i=0;i<4;i++)await tick()
  assert.deepEqual(saved.map(preset=>[preset.name,preset.style]),[['Dark','brows:kept-brows']])
  assert.deepEqual(ctx.s,before)
  const after=await build()
  assert.deepEqual([after.brows.titles().includes('Bought brows'),after.lashes.titles().includes('Bought lashes')],
    [true,false])
  assert.equal(after.brows.tile('Bought brows').getAttribute('aria-pressed'),'true')
})

test('a tile of kept brows changes its catalog from its menu and through Select',async()=>{
  const attachments=boughtStrands()
  const {build,modals,menus}=editor(project(attachments),{rows:[keptStyle('brows',attachments)]})
  const made=await build()
  const unfile=async()=>{
    const main=modals.at(-1),field=main.querySelectorAll('select')[0]
    field.value=''
    field.onchange?.()
    await click(main.querySelectorAll('button').find(button=>button.textContent==='Save'))
    for(let i=0;i<4;i++)await tick()
  }
  await click(made.brows.button('Manage Mine brows'))
  menus.at(-1).find(([label])=>label==='Catalog')[2]()
  await unfile()
  await click(made.brows.button('Select'))
  await click(made.brows.tile('Mine brows'))
  await click(made.brows.button('Catalog'))
  await unfile()
  assert.deepEqual(globalThis.shelf.updated,[['one-brows',{catalog:null}],['one-brows',{catalog:null}]])
})

test('with face fidelity built-in brows take no preset, lashes do',async()=>{
  const state=project()
  state.look.faceFidelity=true
  const {edits,build}=editor(state,{presets})
  const made=await build()
  assert.deepEqual([made.preset('Thin').disabled,made.preset('Thin').getAttribute('title'),made.preset('Long').disabled],
    [true,'Built-in brows take no presets while Face fidelity is on.',false])
  const why='Built-in brows take no presets while Face fidelity is on.'
  assert.deepEqual(presetSave(made,'brows'),{button:'disabled: '+why,why:[why]})
  assert.deepEqual(presetSave(made,'lashes'),{button:'active',why:[]})
  await click(made.brows.tile('Natural'))
  assert.equal(edits.length,0)
})

for(const reason of [undefined,'Set up the shared look first.'])
  test('worn strands take presets'+(reason?' while their files are missing':' and their tile puts the file back'),async()=>{
    const {ctx,replaced,edits,build}=editor(project(strands()),{presets,reason})
    await click((await build()).preset('Bold'))
    assert.deepEqual(ctx.s.look.grooms.brows,{width:180,color:'#aa0000'})
    assert.deepEqual(ctx.s.look.grooms.lashes,{width:30})
    const made=await build()
    assert.deepEqual(made.marked().filter(name=>name==='Bold'),['Bold'])
    assert.equal(made.preset('Bold').disabled,false)
    assertPlainCards(made)
    if(reason)return
    await click(made.brows.tile('Arch · medium'))
    assert.deepEqual([ctx.s.look.grooms.brows,edits.length],[undefined,2])
    await click(made.brows.tile('Arch · medium'))
    assert.equal(edits.length,2)
    assert.equal(replaced.length,0)
  })

test('Presets comes first and stays open while Brows and Lashes take turns',async()=>{
  const {panel}=await editor(project()).build()
  const sections=panel.querySelectorAll('details')
    .filter(box=>['Presets','Brows','Lashes'].includes(box.querySelector('.section-title')?.textContent))
  assert.deepEqual(sections.map(box=>box.querySelector('.section-title').textContent),['Presets','Brows','Lashes'])
  const open=()=>sections.map(box=>box.open)
  assert.deepEqual(open(),[true,true,false])
  const toggle=at=>sections[at].querySelector('summary').click()
  toggle(2)
  assert.deepEqual(open(),[true,false,true])
  toggle(1)
  assert.deepEqual(open(),[true,true,false])
  // Folding the presets leaves the others as they are.
  toggle(0)
  toggle(0)
  assert.deepEqual(open(),[true,true,false])
})

test('Save brows and Save lashes each save the worn form of their kind',async()=>{
  const {saved,modals,build}=editor(project({},{head:{lashes:'LongCurl'}}))
  const made=await build()
  const own=label=>made.all().button(label)
  for(const [label,at] of [['Save brows',0],['Save lashes',1]]){
    assert.equal(own(label).disabled,false,label)
    own(label).click()
    const field=modals[at].querySelector('input')
    assert.deepEqual([field.className,field.getAttribute('placeholder')],['catalog-name','Preset name'],label)
    field.value=label
    await modals[at].querySelectorAll('button').find(b=>b.textContent==='Save preset').click()
    for(let i=0;i<4;i++)await tick()
    assert.equal(document.activeElement,own(label),label)
  }
  assert.deepEqual(saved.map(({name,style})=>[name,style]),
    [['Save brows','brows:default'],['Save lashes','lashes:LongCurl']])
  assertPlainCards(made)
})

test('a kind which takes no preset says so under the buttons, named',async()=>{
  const state=project({},{head:{lashes:'none'}})
  state.look.faceFidelity=true
  const made=await editor(state).build()
  const why=made.all().root.querySelectorAll('p').filter(line=>!line.hidden&&line.textContent.includes(' · '))
  assert.deepEqual(why.map(line=>line.textContent),
    ['Brows · Built-in brows take no presets while Face fidelity is on.','Lashes · Choose a style first.'])
  for(const label of ['Save brows','Save lashes'])assert.equal(made.all().button(label).disabled,true,label)
  // Nowhere else is it said. Without lashes there is only the card of the brows.
  assertPlainCards(made,['brows'])
  assert.equal(made.lashes.cards().length,0)
  assert.equal(made.panel.querySelectorAll('p')
    .filter(line=>!line.hidden&&line.textContent.includes('Face fidelity')&&/presets/.test(line.textContent)).length,1)
})
