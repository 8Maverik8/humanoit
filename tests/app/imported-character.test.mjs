import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick,setTimeout as sleep} from 'node:timers/promises'
import {importedParts,showImportedCharacter} from '../../src/app/imported-character.js'
import {groomStyles,groomFileName,wornStyle} from '../../src/app/metahuman-wardrobe.js'

// Just enough of a page for the window.
function element(tag){
  const listeners={}
  const el={tag,children:[],attributes:{},style:{},className:'',parent:null,
    append(...kids){for(const kid of kids){if(typeof kid!=='string')kid.parent=el;el.children.push(kid)}},
    appendChild(kid){el.append(kid)},
    replaceChildren(...kids){el.children=[];el.append(...kids)},
    replaceWith(node){
      if(!el.parent)return
      el.parent.children.splice(el.parent.children.indexOf(el),1,node)
      node.parent=el.parent
      el.parent=null
    },
    remove(){
      if(el.parent)el.parent.children.splice(el.parent.children.indexOf(el),1)
      el.parent=null
    },
    setAttribute(key,value){el.attributes[key]=String(value)},
    addEventListener(type,fn){(listeners[type]??=[]).push(fn)},
    emit(type){for(const fn of listeners[type]??[])fn({})},
    draws:[],
    // figure is the opaque box of a canvas, all of it without one.
    getContext:()=>({drawImage(...args){el.draws.push(args)},getImageData(left,top,width,height){
      const {x,y,w,h}=el.figure??{x:0,y:0,w:width,h:height}
      const data=new Uint8ClampedArray(width*height*4)
      for(let j=0;j<height;j++)for(let i=0;i<width;i++)
        data[(j*width+i)*4+3]=i>=x&&i<x+w&&j>=y&&j<y+h?255:el.figure?.w?20:0
      return {data}
    }}),
    focus(){globalThis.document.activeElement=el},
    set textContent(value){el.children=[String(value)]},
    get textContent(){return el.children.map(kid=>typeof kid==='string'?kid:kid.textContent).join('')}
  }
  return el
}
globalThis.document={createElement:element,createElementNS:(ns,tag)=>element(tag)}
const all=(el,match)=>[...match(el)?[el]:[],...el.children.filter(kid=>typeof kid!=='string').flatMap(kid=>all(kid,match))]
const tags=(el,tag)=>all(el,node=>node.tag===tag)
const classed=(el,name)=>all(el,node=>node.className.split(' ').includes(name))
const texts=(el,name)=>classed(el,name).map(node=>node.textContent)

const shared='/MetaHumanCharacter/Optional/Grooms/Bindings/Eyebrows/WI_Eyebrows_M_Thin.WI_Eyebrows_M_Thin'
const own='/Game/Characters/Hero/Grooms/WI_Hair_L_HighPonytail.WI_Hair_L_HighPonytail'
const top='/Game/Characters/Hero/Wardrobe/WI_RainOutfit_Top.WI_RainOutfit_Top'
const jpeg='data:image/jpeg;base64,AAAA'
const row=(part,use='applied',source,read='read')=>({part,read,use,...source&&{source}})
const whole=()=>[row('face state'),row('body state'),row('Basecolor'),row('eyes'),row('Hair','applied',own),
  row('Eyebrows','applied',shared),row('Eyelashes','not-applied',undefined,'absent')]
const project=(rows=whole(),more={})=>({name:'Hero',metahumanReport:{version:1,name:'Hero',engineVersion:'',rows},
  attachments:{groomHair:{id:'h',name:groomFileName(own),epic:true,packaged:true},
    groomBrows:{id:'b',name:groomFileName(shared),epic:true},groomSkin:{id:'s'}},look:{},...more})
const parts=state=>importedParts(state,{styles:groomStyles(),groomFileName,wornStyle})
const names=list=>list.map(part=>part.name)

test('the worn hair and brows are offered, a shared style as one which is known',()=>{
  const {offers,has,waiting}=parts(project())
  assert.deepEqual(offers.map(o=>[o.slot,o.label,!!o.style]),[['hair','Hair',false],['brows','Brows',true]])
  assert.equal(offers[0].name,'High ponytail · long')
  assert.deepEqual(names(has),['Body','Face','Skin','Eyes'])
  assert.deepEqual(waiting,[])
})

test('strands which changed or lost their skin are not shown',()=>{
  const changed=project()
  changed.attachments.groomHair={id:'x',name:'Other.hgr'}
  assert.deepEqual(parts(changed).offers.map(o=>o.slot),['brows'])
  const bare=project()
  delete bare.attachments.groomSkin
  assert.deepEqual(parts(bare).offers,[])
  assert.deepEqual(parts(bare).waiting,[])
})

test('a project of before is classified by the source of the row',()=>{
  const older=project()
  delete older.attachments.groomHair.packaged
  assert.equal(parts(older).offers[0].style,undefined)
})

test('what was not added waits, what the file does not have is not there',()=>{
  const {offers,has,waiting}=parts(project([row('Hair','not-applied',undefined,'unread'),
    {part:'Eyebrows',read:'unread',use:'not-applied',reason:'No item is selected.'},
    row('Eyelashes','not-applied',undefined,'absent'),row('Beard','not-applied',own,'needs-epic'),
    row('Mustache','not-applied',undefined,'absent'),row('face state','not-applied'),row('makeup','not-applied')]))
  assert.deepEqual([offers,has,names(waiting)],[[],[],['Hair','Beard','Makeup']])
  assert.deepEqual(names(parts(project([row('Beard'),row('Mustache'),row('eye settings'),row('skin material')])).has),
    ['Skin','Eyes','Beard','Mustache'])
})

test('a shortened report keeps body and face',()=>{
  const cut=row('report','not-applied')
  assert.deepEqual(names(parts(project([cut])).has),['Body','Face'])
  assert.deepEqual(names(parts(project([row('body state','not-applied'),cut])).has),['Face'])
})

test('each piece of clothing is one tile with its picture',()=>{
  const state=project([row('Outfits','not-applied',top),row('Outfits','not-applied',top),
    row('packaged clothing','not-applied','package')])
  state.metahumanReport.pictures={[top]:jpeg}
  const {waiting}=parts(state)
  assert.deepEqual(waiting.map(p=>[p.name,p.url]),[['Rain outfit · top',jpeg]])
})

const item=name=>'/Game/Characters/Hero/Wardrobe/WI_'+name+'.WI_'+name
const because=(part,name,reason,use='not-applied',read='unread')=>({...row(part,use,item(name),read),reason})
// The rows of the clothing step: worn garments and ones which are not.
const dressed=()=>[
  row('Outfits','applied',item('Shirt')),
  row('outfit','applied',item('Shirt')),
  because('metalness','Shirt','The metalness of the ORM map is not applied.','not-applied','read'),
  because('Feet','Boots','The import of clothing was cancelled.'),
  because('Legs','Jeans','The item is an Epic asset.','not-applied','needs-epic'),
  because('Outfits','Coat','Items stored in the package are not read.'),
  because('Outfits','Cap','The file is not read.'),
  {part:'Clothing/Other.uasset',read:'unread',use:'not-applied',source:'package',reason:'The file is not read.'},
  because('Hair','Wig','The item is an Epic asset.'),
  because('Peachfuzz','Fuzz','The item is an Epic asset.')]

test('clothing is known by its item, and one which is not worn has its reason',()=>{
  const {has,waiting}=parts(project(dressed()))
  const clothes=list=>list.filter(part=>part.own).map(part=>[part.name,part.reason])
  assert.deepEqual(clothes(has),[['Shirt',undefined]])
  assert.deepEqual(clothes(waiting),[['Boots','The import of clothing was cancelled.'],
    ['Jeans','The item is an Epic asset.'],['Coat',undefined],['Cap',undefined]])
})

test('the window shows the reason under the item which is not worn, and no empty line',async()=>{
  const page=await open({state:project(dressed())})
  const rows=all(page.window.main,node=>node.style.gridColumn==='1/-1')
  assert.deepEqual(rows.map(node=>[node.className,node.textContent]),[
    ['hair-worn','BootsThe import of clothing was cancelled.'],['hair-worn','JeansThe item is an Epic asset.']])
  const [name,reason]=classed(rows[0],'hair-worn-text')[0].children
  assert.deepEqual([name.textContent,name.attributes.translate,reason.textContent,reason.attributes.translate],
    ['Boots','no','The import of clothing was cancelled.',undefined])
  const tile=classed(page.window.main,'hair-tile').find(node=>node.textContent==='Coat')
  assert.equal(tile.children.length,2)
  assert.doesNotMatch(page.window.main.textContent,/Items stored|The file is not read|metalness/)
})

// The window on a made up editor. rows: what the library holds.
async function open({state=project(),library={rows:[],folder:'f'},deps={},tab}={}){
  const saved=[],panels=[],errors=[],windows=[],signals=[],views=[]
  const camera={at:'mine'}
  let spin=false
  const ctx={s:state,tab,crop:'full',side:'both',panel:full=>panels.push(full),error:e=>errors.push(e),
    stage:{reference:null,onRender:new Set()},
    view:{stop(){spin=false},turntable(){spin=!spin},get spin(){return spin},save:()=>({...camera}),
      focus:(crop,angle)=>{camera.at=crop+' '+angle;views.push(camera.at)},
      restore:view=>{spin=false;Object.assign(camera,view)}}}
  const modal=(title,options)=>{
    const dialog=element('dialog'),main=element('div')
    const entry={title,dialog,main,open:true,close(){options.onDismiss();entry.open=false;dialog.emit('close')}}
    windows.push(entry)
    return {dialog,main,close:entry.close}
  }
  const tools={readHairLibrary:async()=>library,readHairMarks:async()=>library,
    keepStrands:async(c,slot,folder)=>{saved.push([slot,folder]);return {catalog:'Mine'}},
    drawWornPicture:(c,slot,box,signal)=>signals.push(signal),busy:()=>()=>{},
    groomStyles,groomFileName,wornStyle,thumbnail:async()=>undefined,paintBackground(){},
    photo:()=>{
      for(const fn of ctx.stage.onRender)fn()
      return Object.assign(element('canvas'),{width:240,height:240})
    },...deps}
  await showImportedCharacter(ctx,modal,{deps:tools})
  await tick()
  const window=windows[0]
  const inputs=()=>tags(window.main,'input')
  const action=()=>classed(window.main,'modal-bottom')[0].children[0]
  const change=(input,checked)=>{input.checked=checked;input.onchange()}
  return {ctx,window,windows,saved,panels,errors,signals,views,camera,inputs,action,change}
}

test('a project without a report has no window',async()=>{
  const {windows}=await open({state:{name:'Own'}})
  assert.equal(windows.length,0)
})

test('the switches come with the library, and nothing is written without the button',async()=>{
  let answer
  const waiting=new Promise(resolve=>answer=resolve)
  const page=await open({deps:{readHairLibrary:()=>waiting}})
  assert.equal(page.window.title,'Imported character')
  assert.deepEqual([page.inputs().length,page.action().textContent,page.action().disabled],[0,'Close',true])
  assert.deepEqual(texts(page.window.main,'hint').filter(text=>text==='In library'),['In library'])
  answer({rows:[],folder:'f'})
  await tick()
  const [input]=page.inputs()
  assert.deepEqual([input.checked,page.action().disabled],[true,false])
  // The switch is named by its text and the style.
  const named=input.attributes['aria-labelledby'].split(' ')
    .map(id=>all(page.window.main,node=>node.attributes.id===id)[0].textContent)
  assert.deepEqual(named,['Add','High ponytail · long'])
  assert.deepEqual([page.action().textContent,page.action().className],['Add to library','primary'])
  page.change(input,false)
  assert.deepEqual([page.action().textContent,page.action().className],['Close','secondary'])
  page.action().onclick()
  assert.ok(!page.window.open)
  assert.deepEqual(page.saved,[])
  assert.ok(page.signals[0].aborted)
})

test('closing with a choice writes nothing',async()=>{
  const page=await open()
  page.window.close()
  assert.deepEqual(page.saved,[])
})

test('a style which is in the library is known, a deleted one is not',async()=>{
  const kept={id:'r1',catalog:'Mine',item:{id:'h'},strands:{slot:'hair',skin:'s'}}
  const found=await open({library:{rows:[kept],folder:'f'}})
  assert.equal(found.inputs().length,0)
  assert.match(found.window.main.textContent,/Catalog · Mine/)
  const state=project()
  state.attachments.groomHair.libraryId='gone'
  assert.equal((await open({state})).inputs().length,1)
})

const both=()=>{
  const state=project([row('Hair','applied',own),row('Eyelashes','applied',own)])
  state.attachments.groomLashes={id:'l',name:groomFileName(own)}
  return state
}

test('chosen styles are saved one after another, and a failed one stays to be tried again',async()=>{
  let running=0,fail=true
  const log=[]
  const page=await open({state:both(),tab:'Hair',deps:{keepStrands:async(ctx,slot)=>{
    assert.equal(++running,1)
    await tick()
    running--
    log.push(slot)
    if(slot==='hair'&&fail)throw Error('Choose a Projects folder to save presets.')
    return {catalog:'Imported'}
  }}})
  assert.equal(page.inputs().length,2)
  await page.action().onclick()
  assert.deepEqual(log,['hair','lashes'])
  assert.ok(page.window.open)
  assert.deepEqual(page.panels,[true])
  const alert=()=>all(page.window.main,node=>node.attributes.role==='alert').map(node=>node.textContent)
  assert.deepEqual(alert(),['Choose a Projects folder to save presets.'])
  assert.equal(page.inputs().length,1)
  assert.equal(document.activeElement,page.action())
  fail=false
  await page.action().onclick()
  assert.deepEqual(log,['hair','lashes','hair'])
  assert.deepEqual(alert(),[])
  assert.ok(!page.window.open)
})

test('nothing can be saved or lost while one library is still read',async()=>{
  let answer
  const slow=new Promise(resolve=>answer=resolve)
  const page=await open({state:both(),deps:{readHairMarks:()=>slow}})
  assert.deepEqual([page.inputs().length,page.action().textContent,page.action().disabled],[0,'Close',true])
  answer({rows:[],folder:'f'})
  await tick()
  assert.deepEqual([page.inputs().length,page.action().disabled],[2,false])
  await page.action().onclick()
  assert.deepEqual(page.saved,[['hair','f'],['lashes','f']])
  const state=project([row('Eyebrows','applied',shared)])
  assert.equal((await open({state,deps:{readHairMarks:()=>new Promise(()=>{})}})).action().disabled,false)
})

// Refuses a folder which is not the open one, as the library does.
const store=open=>async(ctx,slot,folder)=>{
  if(folder!==open())throw Error('The Projects folder changed. Reopen the hair library and try again.')
  return {catalog:'Imported'}
}
const alerts=page=>all(page.window.main,node=>node.attributes.role==='alert').map(node=>node.textContent)

test('a save after the folder changed works at the first press',async()=>{
  let folder='a'
  const page=await open({deps:{readHairLibrary:async()=>({rows:[],folder}),keepStrands:store(()=>folder)}})
  folder='b'
  await page.action().onclick()
  assert.deepEqual(alerts(page),[])
  assert.ok(!page.window.open)
})

test('a save works at the first press after the first read threw',async()=>{
  let reads=0
  const page=await open({deps:{keepStrands:store(()=>null),readHairLibrary:async()=>{
    if(!reads++)throw Error('no disk')
    return {rows:[],folder:null}
  }}})
  assert.equal(page.inputs().length,1)
  await page.action().onclick()
  assert.ok(!page.window.open)
})

test('a save is repeated once for a new folder, never for the same one',async()=>{
  for(const [next,wanted] of [[()=>'f',1],[n=>'f'+n,2]]){
    let reads=0,saves=0
    const page=await open({deps:{readHairLibrary:async()=>({rows:[],folder:next(reads++)}),
      keepStrands:async()=>{saves++;throw Error('no')}}})
    await page.action().onclick()
    assert.equal(saves,wanted)
    assert.deepEqual(alerts(page),['no'])
  }
})

test('the Anime face leaves the icon for the skin',async()=>{
  const page=await open({state:project(whole(),{look:{renderStyle:'anime',animeFace:true}})})
  await sleep(500)
  // The portrait, body, face and eyes.
  assert.equal(tags(page.window.main,'canvas').length,4)
})

test('a save which got there before it failed marks the card',async()=>{
  const rows=[]
  const page=await open({state:both(),deps:{readHairLibrary:async()=>({rows,folder:'f'}),
    keepStrands:async(ctx,slot)=>{
      if(slot!=='hair')throw Error('no')
      rows.push({id:'r1',catalog:'Mine',item:{id:'h'},strands:{slot:'hair',skin:'s'}})
      throw Error('Lost connection')
    }}})
  await page.action().onclick()
  assert.match(page.window.main.textContent,/Catalog · Mine/)
  assert.deepEqual(alerts(page),['no'])
  const locked=await open({library:{rows:[],read:false,folder:'locked'}})
  assert.equal(locked.inputs().length,1)
})

test('another project is not saved from',async()=>{
  const page=await open()
  page.ctx.s=project()
  await page.action().onclick()
  assert.deepEqual(page.saved,[])
  assert.match(page.window.main.textContent,/Project changed/)
  assert.ok(page.window.open)
})

test('the pictures are taken one by one and the camera is put back',async()=>{
  const page=await open()
  await sleep(500)
  assert.deepEqual(page.views,['head front','full front','head threeQuarter','eyes front'])
  assert.equal(page.camera.at,'mine')
  // The portrait, body, face, skin and eyes.
  assert.equal(tags(page.window.main,'canvas').length,5)
  assert.deepEqual(page.errors,[])
})

test('a failed picture leaves its icon and the camera as it was, also without graphics',async()=>{
  for(const photo of [()=>{throw Error('lost')},()=>element('canvas')]){
    const page=await open({deps:{photo}})
    await sleep(500)
    assert.equal(tags(page.window.main,'canvas').length,0)
    assert.equal(page.camera.at,'mine')
  }
})

test('closing between two pictures takes no more',async()=>{
  const page=await open({deps:{photo:()=>{
    for(const fn of page.ctx.stage.onRender)fn()
    page.window.close()
    return Object.assign(element('canvas'),{width:240,height:240})
  }}})
  await sleep(500)
  assert.deepEqual([page.views,page.camera.at],[['head front'],'mine'])
})

test('a turning view turns again after the pictures',async()=>{
  const page=await open()
  page.ctx.view.turntable()
  await sleep(500)
  assert.equal(page.views.length,4)
  assert.equal(page.ctx.view.spin,true)
})

// The pictures with a made up figure in the transparent one, which the body is
// cut out of. Around it is a faint shadow.
async function body(width,height,figure){
  const painted=[],floor={visible:true}
  let taken,hidden
  const page=await open({deps:{paintBackground:(ctx,g,out)=>painted.push(out),photo:(ctx,max,square,transparent)=>{
    for(const fn of ctx.stage.onRender)fn()
    if(!transparent)return Object.assign(element('canvas'),{width:max,height:max})
    hidden=!floor.visible
    taken=Object.assign(element('canvas'),{width,height,figure})
    return taken
  }}})
  page.ctx.stage.floors=[floor]
  await sleep(500)
  assert.deepEqual([hidden,floor.visible],[true,true])
  return {page,painted,taken}
}

test('the body fills its picture whole and centred in a canvas of any shape',async()=>{
  for(const [width,height,x,y,w,h] of [[303,800,100,300,60,200],[800,450,600,20,90,400]]){
    const {page,painted:[out],taken}=await body(width,height,{x,y,w,h})
    assert.deepEqual([out.width,out.height],[240,240])
    assert.ok(tags(page.window.main,'canvas').includes(out))
    const [[image,sx,sy,side,same,...to]]=out.draws
    assert.deepEqual([image,same,to],[taken,side,[0,0,240,240]])
    // The figure in the picture: its height and its middle.
    const k=240/side
    for(const [value,wanted] of [[h*k,240/1.12],[(x+w/2-sx)*k,120],[(y+h/2-sy)*k,120]])
      assert.ok(Math.abs(value-wanted)<1e-6,value+' '+wanted)
  }
})

test('an empty body picture leaves the icon',async()=>{
  const {page,painted}=await body(303,800,{x:0,y:0,w:0,h:0})
  assert.deepEqual(painted,[])
  // The portrait, face, skin and eyes.
  assert.equal(tags(page.window.main,'canvas').length,4)
  assert.deepEqual(page.errors,[])
})

test('closing the window stops the pictures',async()=>{
  const page=await open()
  page.window.close()
  await sleep(500)
  assert.deepEqual(page.views,[])
})
