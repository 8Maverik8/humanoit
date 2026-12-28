// Picking a style of the MetaHuman shared look. The editor and the reader of the
// files are stand-ins and all file contents are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {groomFileName,groomReasons,groomShelf,groomStyles,strandPair,styleBlock,thumbnail,wearGroom,
  wearStrands,wornStyle} from '../../src/app/metahuman-wardrobe.js'
import {decodeGroom,encodeGroom} from '../../src/hair-studio/groom/format.js'
import {contentName} from '../../src/metahuman/material.js'
import {lookFiles,lookMaxPoints} from '../../services/metahuman-look-catalog.mjs'
import {groomChoice} from '../../src/metahuman/groom-look.js'
import {encodeSkin} from '../../src/hair-studio/groom/skin.js'
import {HEAD} from '../../src/head/archive.js'

const set=(slot,name,points)=>[['WI_'+name,undefined],[name+'_Binding',undefined],[name,points]].map(([file,count])=>(
  {id:file.toLowerCase(),groups:[slot],set:name,name:'Made/'+slot+'/'+file+'.uasset',...count&&{points:count}}))
const made=[...set('hair','Hair_S_360Waves',10),...set('hair','Hair_M_BobStraight',lookMaxPoints),
  ...set('hair','Hair_L_Straight',lookMaxPoints+1),...set('brows','Eyebrows_M_FlatThick',5),
  {id:'other',groups:['skin'],name:'Made/Other.uasset'}]

test('the styles of each slot have readable labels and the heavy ones are marked',()=>{
  const styles=groomStyles(made)
  assert.deepEqual(Object.keys(styles),['hair','brows','lashes'])
  assert.deepEqual(styles.hair.map(style=>[style.label,style.heavy]),
    [['360 waves · short',false],['Bob straight · medium',false],['Straight · long',true]])
  assert.deepEqual(styles.brows.map(style=>style.label),['Flat thick · medium'])
  assert.deepEqual(styles.lashes,[])
  // Only hair is filtered by length and audience.
  assert.deepEqual(styles.hair.map(style=>[style.length,style.audience]),
    [['short','men'],['medium','women'],['long','women']])
  assert.ok(!('length' in styles.brows[0]))
})

test('every catalogued style has a label of its own and an item which the reader accepts',()=>{
  const styles=groomStyles()
  for(const [slot,list] of Object.entries(styles)){
    assert.ok(list.length,slot)
    assert.equal(new Set(list.map(style=>style.label)).size,list.length,slot)
    assert.equal(list.length,new Set(lookFiles.filter(file=>file.set&&file.groups.includes(slot)).map(file=>file.set)).size,slot)
    for(const style of list){
      assert.ok(lookFiles.some(file=>file.name===contentName(style.item)),style.item)
      const values={SlotSelections:[{Selection:{SlotName:{hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}[slot],
        SelectedItem:{PrincipalAssetOrExternalWardrobeItem:style.item,bReferencesExternalWardrobeItem:true}}}]}
      // The very path which a character with this item would carry.
      const choice=groomChoice(values,[],slot)
      assert.ok(!/not part of the shared content/.test(choice.reason??''),style.item)
      assert.match(groomFileName(style.item),/^WI_[\w]+\.hgr$/)
    }
  }
})

test('a hairstyle carries the hash of its strands file',()=>{
  const files=made.map(file=>file.id==='hair_s_360waves'?{...file,sha256:'abc'}:{...file,sha256:file.points?undefined:'other'})
  assert.equal(groomStyles(files).hair[0].hash,'abc')
  assert.ok(groomStyles().hair.every(style=>/^[0-9a-f]{64}$/.test(style.hash)))
})

test('a style takes the picture its item names, and a missing one is tolerated',()=>{
  const files=[...made.map(file=>file.id==='wi_hair_s_360waves'?{...file,thumbnail:'waves_picture'}:
    file.id==='wi_hair_m_bobstraight'?{...file,thumbnail:'gone',unsupported:true}:file),
    {id:'waves_picture',groups:[],picture:true,name:'Made/Waves.uasset'}]
  const [waves,bob,long]=groomStyles(files).hair
  assert.deepEqual([waves.thumbnail,bob.thumbnail,long.thumbnail],['waves_picture',undefined,undefined])
  assert.equal(styleBlock(waves),undefined)
  assert.equal(styleBlock(bob).caption,'Not supported')
  assert.equal(styleBlock(long).caption,'Too heavy')
})

test('the catalogue has a picture for every brow and lash style and marks the unread head',()=>{
  const {hair,brows,lashes}=groomStyles()
  assert.ok([...brows,...lashes].every(style=>lookFiles.some(file=>file.id===style.thumbnail&&file.picture)))
  // Hair is not shown by the pictures of the engine.
  assert.ok(hair.every(style=>!style.thumbnail))
  assert.equal(hair.filter(style=>style.unsupported).length,3)
})

test('the worn style is the one whose strands are in the slot',()=>{
  const styles=groomStyles(made).hair
  const state={attachments:{groomHair:{name:groomFileName(styles[1].item)}}}
  assert.equal(wornStyle(state,'hair',styles),styles[1])
  assert.equal(wornStyle({attachments:{}},'hair',styles),undefined)
  assert.equal(wornStyle({attachments:{groomHair:{name:'own.hgr'}}},'hair',styles),undefined)
  // The same name from a package or the library may be another shape.
  for(const mark of [{packaged:true},{libraryId:'row'}])
    assert.equal(wornStyle({attachments:{groomHair:{...state.attachments.groomHair,...mark}}},'hair',styles),undefined)
})

test('a picture is read once and kept, a missing file gives none',async()=>{
  const asked=[]
  const deps={decompress:()=>{},
    file:async id=>{
      asked.push(id)
      return id==='absent'?undefined:{file:{name:'Made/T_'+id+'.uasset'},bytes:Uint8Array.of(1)}
    },
    read:async(bytes,{name})=>({name}),
    draw:async image=>image.name}
  assert.equal(await thumbnail('one',{deps}),'T_one')
  assert.equal(await thumbnail('one',{deps}),'T_one')
  assert.equal(await thumbnail('absent',{deps}),undefined)
  assert.equal(await thumbnail('two',{deps,signal:AbortSignal.abort()}),undefined)
  assert.deepEqual(asked,['one','absent'])
  // A failed one is asked again.
  await assert.rejects(thumbnail('two',{deps:{...deps,read:async()=>{throw Error('damaged')}}}),/damaged/)
  assert.equal(await thumbnail('two',{deps}),'T_two')
})

test('the tiles of one panel ask once whether they can unpack and send one job at a time',async()=>{
  let checks=0,running=0,most=0,jobs=0
  const companion={web:false,localFetch:async(group,url,{method})=>{
    if(method!=='POST'){checks++;return Response.json({available:true})}
    jobs++
    most=Math.max(most,++running)
    await new Promise(done=>setTimeout(done,5))
    running--
    return new Response(Uint8Array.of(7))
  }}
  const deps={companion,
    file:async id=>({file:{name:'Made/T_'+id+'.uasset'},bytes:Uint8Array.of(1)}),
    read:async(bytes,{name,decompress})=>{
      await decompress({method:3,blocks:[{data:Uint8Array.of(1),rawSize:1}],rawSize:1})
      return {name}
    },
    draw:async image=>image.name}
  const scope=new AbortController().signal
  const tile=id=>thumbnail(id,{deps,scope,signal:new AbortController().signal})
  assert.deepEqual(await Promise.all(['first','second','third'].map(tile)),['T_first','T_second','T_third'])
  assert.deepEqual([checks,jobs,most],[1,3,1])
})

test('a slot without files or without Companion says why',()=>{
  assert.deepEqual(groomReasons({state:'missing',groups:{hair:{present:3},brows:{present:0}}}),
    {brows:'The MetaHuman shared assets are not installed.',lashes:'The MetaHuman shared assets are not installed.'})
  for(const state of ['companion','update','folder'])
    assert.equal(Object.keys(groomReasons({state})).length,3,state)
})

test('the folder is asked about once, an unconnected Companion again',async()=>{
  let calls=0,state='companion'
  const deps={status:async()=>{
    calls++
    if(state==='error')throw Error('busy')
    return {state,groups:{hair:{present:1}}}
  }}
  assert.ok((await groomShelf({deps})).reasons.hair)
  state='error'
  await assert.rejects(groomShelf({deps}),/busy/)
  state='missing'
  assert.equal((await groomShelf({deps})).reasons.hair,undefined)
  await groomShelf({deps})
  assert.equal(calls,3)
})

// A head whose two scale vertices are this far apart.
const headOf=width=>{
  const out=new Float32Array(3*HEAD)
  out[3*9958]=width
  // With vertex 0 the only surface of this head.
  out[3*5]=1
  out[3*6+1]=1
  return out
}
const style=groomStyles(made).hair[1]

function editor(attachments={},grooms){
  const ctx={s:{attachments:{face:{id:'f'},...attachments},look:{hair:'bob',...grooms&&{grooms}}},
    model:{restPositions:headOf(.3)},snapshot:()=>structuredClone(ctx.s)}
  return ctx
}
function setup(changes={}){
  const asked=[],saved=[]
  const deps={skin:async()=>headOf(.2),
    asset:async()=>encodeSkin(headOf(.1)),
    grooms:async options=>{
      asked.push(options)
      return {grooms:{hair:{bytes:Uint8Array.of(1),settings:{shadow:50,roughness:[10,20]}}},rows:[]}
    },
    save:async(bytes,name,meta)=>{saved.push(name);return {id:'new',name,...meta}},
    ...changes}
  return {deps,asked,saved}
}

test('a worn style changes its own slot only and keeps what the user set by hand',async()=>{
  const ctx=editor({groomHair:{id:'old',name:'a.hgr'},groomBrows:{id:'b',name:'b.hgr'},groomSkin:{id:'s'}},
    {hair:{color:'#112233',width:140,roughness:[1,1],specular:[2,2]},brows:{shadow:5}})
  const before=structuredClone(ctx.s),{deps,asked,saved}=setup()
  const worn=await wearGroom(ctx,'hair',style,{deps})
  assert.deepEqual(asked[0].choices,{hair:{item:style.item}})
  assert.deepEqual(saved,['WI_Hair_M_BobStraight.hgr'])
  assert.deepEqual(worn.file,{id:'new',name:'WI_Hair_M_BobStraight.hgr',epic:true})
  assert.deepEqual(worn.settings,{shadow:50,roughness:[10,20],color:'#112233',width:140})
  assert.deepEqual(worn.state.attachments,{...before.attachments,groomHair:worn.file})
  assert.deepEqual(worn.state.look.grooms,{hair:worn.settings,brows:{shadow:5}})
  assert.equal(worn.state.look.hair,'bob')
  assert.deepEqual(ctx.s,before)
  // The other slot is bound to the saved skin, so the strands are moved to it.
  assert.ok(Math.abs(asked[0].scale-3)<1e-6)
  assert.ok(Math.abs(asked[0].target[3*9958]-.3)<1e-6)
})

test('a style which is alone gets the head as it is now',async()=>{
  const ctx=editor({groomHair:{id:'old'},groomSkin:{id:'s'}}),{deps,asked}=setup()
  const worn=await wearGroom(ctx,'hair',style,{deps})
  assert.ok(Math.abs(asked[0].scale-1.5)<1e-6)
  // The old reference is dropped, so that it is captured again.
  assert.ok(!('groomSkin' in worn.state.attachments))
  assert.deepEqual(worn.settings,{shadow:50,roughness:[10,20]})
})

test('a style which cannot be had is refused with its reason',async()=>{
  const ctx=editor(),{deps,saved}=setup({grooms:async()=>({grooms:{},
    rows:[{part:'Eyebrows',reason:'not this one'},{part:'Hair',reason:'The file is not there.'}]})})
  await assert.rejects(wearGroom(ctx,'hair',style,{deps}),/The file is not there\./)
  assert.deepEqual(saved,[])
  await assert.rejects(wearGroom(ctx,'hair',{...style,heavy:true},{deps}),/too heavy/)
})

// A style of the library: one strand on the corner of the surface, 1 cm long,
// saved on the head of this skin.
const strand=()=>encodeGroom({offsets:[0,2],positions:[1,0,0,1,0,.01],radii:[1e-4,1e-4],group:[0],colors:null})
function libraryRow({groom=strand(),width=.2,scale=1,slot='hair',item}={}){
  const row={id:'row',item:item??{id:'h',name:'WI_Hair_M_BobStraight.hgr',epic:true},
    strands:{slot,skin:'k',scale,settings:{shadow:40,roughness:[30,40]}}}
  return Object.assign(row,{load:async()=>({groom,skin:encodeSkin(headOf(width))})})
}
function wearer(attachments,grooms){
  const ctx=editor(attachments,grooms)
  ctx.body={triangles:Uint32Array.of(0,5,6)}
  return ctx
}
function stand(changes){
  const made=setup(changes),written=[]
  const save=made.deps.save
  made.deps.save=async(bytes,...rest)=>{written.push(bytes);return save(bytes,...rest)}
  return {...made,written}
}
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,actual+' is not '+expected)

test('a worn style of the library keeps the link, the marks and what the user set by hand',async()=>{
  const ctx=wearer({groomHair:{id:'old',name:'a.hgr'},groomSkin:{id:'s'}},{hair:{color:'#112233',width:140,shadow:1}})
  const before=structuredClone(ctx.s),{deps,written}=stand()
  const item={id:'h',name:'WI_Tail.hgr',epic:true,packaged:true}
  const worn=await wearStrands(ctx,'hair',libraryRow({item}),{deps})
  assert.deepEqual(worn.file,{id:'new',name:'WI_Tail.hgr',epic:true,packaged:true,libraryId:'row'})
  assert.deepEqual(worn.settings,{shadow:40,roughness:[30,40],color:'#112233',width:140})
  assert.deepEqual(worn.state.attachments,{face:before.attachments.face,groomHair:worn.file})
  assert.deepEqual(ctx.s,before)
  // Alone, at the head as it is now: 1.5 times the metres of the saved one.
  const moved=decodeGroom(written[0])
  close(moved.positions[0],1)
  close(moved.positions[5],.01/1.5)
})

test('strands keep their size beside other slots after the head was changed',async()=>{
  const ctx=wearer({groomBrows:{id:'b',name:'b.hgr'},groomSkin:{id:'s'}}),{deps,written}=stand()
  const worn=await wearStrands(ctx,'hair',libraryRow(),{deps})
  assert.deepEqual(worn.state.attachments.groomSkin,{id:'s'})
  // The rest width is .3, the skin now .2 and the kept one .1: the scale is that
  // of the head now, 1.5 and not 3, and the strands sit on the kept skin.
  const moved=decodeGroom(written[0])
  close(moved.positions[0],1)
  close(moved.positions[5],.01/1.5)
  ctx.s=worn.state
  const pair=await strandPair(ctx,'hair',{deps})
  close(pair.scale,1.5)
  assert.equal(pair.skin,'s')
})

test('on the very head a style of the library is the very file',async()=>{
  const groom=strand(),{deps,written}=stand()
  await wearStrands(wearer(),'hair',libraryRow({groom,width:.2,scale:1.5}),{deps})
  assert.equal(written[0],groom)
})

test('settings which were worn or paired are copies, not those of the row or the project',async()=>{
  const row=libraryRow(),{deps}=stand()
  const worn=await wearStrands(wearer(),'hair',row,{deps})
  worn.settings.roughness[0]=99
  assert.deepEqual(row.strands.settings,{shadow:40,roughness:[30,40]})
  const ctx=wearer({groomHair:{id:'h',name:'a.hgr'},groomSkin:{id:'s'}},{hair:{roughness:[1,2]}})
  const pair=await strandPair(ctx,'hair',{deps})
  pair.settings.roughness[0]=99
  assert.deepEqual(ctx.s.look.grooms,{hair:{roughness:[1,2]}})
})

test('the pair of the worn strands has no link in its item and no look set by hand',async()=>{
  const file={id:'h',name:'WI_Tail.hgr',epic:true,packaged:true,libraryId:'row',extra:1}
  const ctx=wearer({groomHair:file,groomSkin:{id:'s'}},
    {hair:{color:'#112233',width:140,roughness:[1,2],specular:[3,4],shadow:5}})
  const {deps}=stand()
  const pair=await strandPair(ctx,'hair',{deps})
  assert.deepEqual(pair,{slot:'hair',item:{id:'h',name:'WI_Tail.hgr',epic:true,packaged:true},libraryId:'row',
    skin:'s',settings:{roughness:[1,2],specular:[3,4],shadow:5},scale:pair.scale})
  close(pair.scale,1.5)
  delete ctx.s.attachments.groomHair.libraryId
  assert.ok(!('libraryId' in await strandPair(ctx,'hair',{deps})))
  delete ctx.s.attachments.groomSkin
  await assert.rejects(strandPair(ctx,'hair',{deps}),/Missing source file/)
})

for(const step of ['load','skin','asset','save'])test('a style of the library is not put on another project opened at the '+step+' step',async()=>{
  const ctx=wearer({groomBrows:{id:'b'},groomSkin:{id:'s'}}),{deps,saved}=stand(),row=libraryRow()
  const other={attachments:{},look:{}}
  const owner=step==='load'?row:deps,original=owner[step]
  owner[step]=async(...args)=>{
    const out=await original(...args)
    ctx.s=other
    return out
  }
  assert.equal(await wearStrands(ctx,'hair',row,{deps}),undefined)
  assert.deepEqual(other,{attachments:{},look:{}})
  if(step!=='save')assert.deepEqual(saved,[])
})

for(const step of ['skin','grooms','save'])test('another project opened at the '+step+' step is left alone',async()=>{
  const ctx=editor(),{deps}=setup()
  const original=deps[step],other={attachments:{},look:{}}
  deps[step]=async(...args)=>{
    const out=await original(...args)
    ctx.s=other
    return out
  }
  assert.equal(await wearGroom(ctx,'hair',style,{deps}),undefined)
  assert.equal(ctx.s,other)
  assert.deepEqual(other,{attachments:{},look:{}})
})
