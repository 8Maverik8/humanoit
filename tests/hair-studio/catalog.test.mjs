import assert from 'node:assert/strict'
import test from 'node:test'
import {audiences,bounded,catalogKey,catalogNames,checkedPageSize,cutTraits,filterHair,groomTitle,lengths,libraryView,
  importedCatalog,loadLimit,markSlot,ownName,pageOf,pageSizes,sameHairstyle,setLabel,slowLoad,styleId,unfiltered,
  wornRow} from '../../src/hair-studio/catalog.js'
import {cuts,settings} from '../../src/hair-studio/curves.js'
import {groomStyles} from '../../src/app/metahuman-wardrobe.js'

test('names which differ only in case or spaces are one catalog',()=>{
  assert.equal(catalogKey('  Film '),catalogKey('FILM'))
  assert.equal(catalogKey('Cafe\u0301'),catalogKey('CAF\u00c9'))
  assert.deepEqual(catalogNames(['b','humanoit','B','',undefined,'a,b','All','all']),['a,b','All','b','Humanoit'])
})

test('the catalog which the editor makes has one spelling, and alone is not a name of the user',()=>{
  assert.deepEqual(catalogNames([' imported ','IMPORTED',importedCatalog]),['Imported'])
  assert.equal(ownName(importedCatalog),false)
  for(const name of ['Importiert','Imported cuts','Humanoit'])assert.equal(ownName(name),true,name)
})

test('every procedural cut has a length, and audiences are only those offered',()=>{
  assert.deepEqual(Object.keys(cutTraits).sort(),Object.keys(cuts).sort())
  const known={length:lengths.map(([id])=>id),audience:[...audiences.map(([id])=>id),undefined]}
  for(const [cut,traits] of Object.entries(cutTraits))for(const [key,values] of Object.entries(known))
    assert.ok(values.includes(traits[key]),cut+' '+key)
  const only=audience=>Object.keys(cutTraits).filter(cut=>cutTraits[cut].audience===audience).sort()
  assert.deepEqual(only('men'),['crew','sidePart','slickBack'])
  assert.deepEqual(only('women'),['bob','cascade','lob'])
})

test('MetaHuman hairstyles take their length from the set and their audience from the approved list',()=>{
  const styles=groomStyles().hair
  const of=set=>styles.find(style=>style.set==='Hair_'+set)
  const women='M_BobBangs M_BobCurly S_BobLayered M_BobSlick M_BobStraight S_Pixie L_Straight S_Updo S_UpdoBraids S_UpdoBuns'
  const men='S_360Waves S_AfroFade S_CurlyFade S_Casual S_Clean S_SlickBack S_SideSweptFringe S_BaldingStubble S_HairLoss S_RecedeMessy'
  for(const [audience,names] of [['women',women],['men',men]])for(const name of names.split(' '))
    assert.equal(of(name)?.audience,audience,name)
  assert.equal(styles.filter(style=>style.audience).length,(women+' '+men).split(' ').length)
  for(const style of styles)assert.ok(['short','medium','long'].includes(style.length),style.set)
})

test('a catalog and an audience are strict, an unknown length shows under every choice',()=>{
  const list=[{},{catalog:'Film',length:'short',audience:'men'},{catalog:'all',length:'long',audience:'women'}]
  assert.deepEqual(filterHair(list,{audience:'women'}),[list[2]])
  assert.deepEqual(filterHair(list,{length:'short'}),[list[0],list[1]])
  assert.deepEqual(filterHair(list,{catalog:'film'}),[list[1]])
  assert.deepEqual(filterHair(list,{catalog:'all'}),[list[2]])
  assert.deepEqual(filterHair(list,{catalog:'all',length:'short'}),[])
  assert.deepEqual(filterHair(list),list)
  assert.equal(unfiltered({audience:'all',catalog:'',length:'all'}),true)
  assert.equal(unfiltered({audience:'men'}),false)
  assert.equal(unfiltered({catalog:'all'}),false)
})

test('a page holds twelve cells by default and counts styles only',()=>{
  const list=Array.from({length:24},(_,i)=>i)
  const first=pageOf(list,0,1)
  assert.deepEqual([first.items,first.from,first.to,first.total,first.pages],[list.slice(0,11),1,11,24,3])
  const last=pageOf(list,2,1)
  assert.deepEqual([last.items,last.from,last.to],[[23],24,24])
  assert.equal(pageOf(list,9,1).page,2)
  assert.equal(pageOf(list,-1).page,0)
  assert.deepEqual(pageOf(list,1).items,list.slice(12))
  assert.equal(pageOf(list,0,1,48).pages,1)
  assert.deepEqual(pageOf([],3,1),{items:[],page:0,pages:1,total:0,from:0,to:0})
})

test('a page holds 12, 24 or 48 tiles, and anything else gives 12',()=>{
  assert.deepEqual(pageSizes,[12,24,48])
  for(const size of pageSizes)assert.equal(checkedPageSize(size),size)
  for(const bad of [undefined,null,0,6,13,-24,96,'24',[24],NaN])assert.equal(checkedPageSize(bad),12,String(bad))
})

test('the view of the library lives on the editor',()=>{
  const ctx={}
  libraryView(ctx).page=2
  assert.equal(libraryView(ctx).page,2)
  assert.deepEqual(Object.keys(ctx.hairLibrary),['audience','catalog','length','page','catalogs'])
})

test('brows and lashes each have a catalog, page and catalog list of their own',()=>{
  const ctx={}
  const brows=libraryView(ctx,'brows')
  Object.assign(brows,{catalog:'Film',page:3,catalogs:['Film']})
  assert.equal(libraryView(ctx,'brows'),brows)
  for(const slot of ['hair','lashes']){
    const {catalog,page,catalogs}=libraryView(ctx,slot)
    assert.deepEqual([catalog,page,catalogs],['',0,['Humanoit']],slot)
  }
  // Also when the hair view was already there.
  const given={hairLibrary:{audience:'all',catalog:'Old',length:'all',page:1}}
  assert.deepEqual(libraryView(given,'lashes'),{catalog:'',page:0,catalogs:['Humanoit']})
  assert.equal(libraryView(given).catalog,'Old')
})

test('the key of a mark tells its section',()=>{
  const of={
    brows:['brows:default','metahuman:Eyebrows_M_Natural'],
    lashes:['lashes:default','lashes:LongCurl','metahuman:Eyelashes_S_Fine'],
    hair:['preset:bob','package:a','metahuman:Hair_M_BobStraight','metahuman:X','metahuman:Beard_S_Eyebrows_']
  }
  for(const [slot,ids] of Object.entries(of))for(const id of ids)assert.equal(markSlot(id),slot,id)
  // The sets of the wardrobe are named so.
  for(const slot of ['hair','brows','lashes']){
    const styles=groomStyles()[slot]
    assert.ok(styles.length,slot)
    for(const {set} of styles)assert.equal(markSlot('metahuman:'+set),slot,set)
  }
})

test('two stored styles are the same only with the same asset, colour and recipe',()=>{
  const row={item:{id:'a'},color:'#AABBCC',groom:{...settings('bob'),title:'One',recentId:'r'}}
  const groom=Object.fromEntries(Object.entries(row.groom).reverse())
  assert.ok(sameHairstyle(row,{item:{id:'a'},color:'#aabbcc',groom:{...groom,title:'Two',libraryId:'l',recentId:'s'}}))
  assert.ok(!sameHairstyle(row,{...row,item:{id:'b'}}))
  assert.ok(!sameHairstyle(row,{...row,color:'#000000'}))
  assert.ok(!sameHairstyle(row,{...row,groom:{...row.groom,frizz:99}}))
})

test('worn strands of a MetaHuman wardrobe item are named like its tile, other files are not',()=>{
  assert.equal(setLabel('Hair_M_BobStraight'),'Bob straight · medium')
  assert.equal(setLabel('Other'),'Other')
  assert.deepEqual(groomTitle('WI_Hair_L_HighPonytail.hgr'),{label:'High ponytail · long'})
  assert.deepEqual(groomTitle('my wig.HGR'),{label:'my wig'})
  assert.deepEqual(groomTitle('WI_Hair.hgr'),{label:'WI_Hair'})
})

test('a style of strands has its slot in its key, so its marks find the section',()=>{
  const id='0b8f7c0a-1111-4222-8333-444455556666'
  assert.equal(styleId({id}),id)
  for(const slot of ['hair','brows','lashes']){
    const key=styleId({id,strands:{slot}})
    assert.equal(key,slot+':'+id)
    assert.equal(markSlot(key),slot)
  }
})

test('the worn style is the one linked, else the one holding the file, of its slot only',()=>{
  const row=(id,file,slot='hair',skin='s')=>({id,item:{id:file},strands:{slot,skin}})
  const rows=[{id:'recipe',item:{id:'f'}},row('brows','f','brows'),row('otherHead','f','hair','t'),row('byFile','f'),
    row('linked','g')]
  const worn=(item,slot='hair',skin='s')=>wornRow(rows,slot,item,skin)?.id
  assert.equal(worn({id:'f'}),'byFile')
  // Refitted strands are another file, so the link comes first.
  assert.equal(worn({id:'f',libraryId:'linked'}),'linked')
  assert.equal(worn({id:'other',libraryId:'linked'}),'linked')
  assert.equal(worn({id:'f',libraryId:'gone'}),'byFile')
  assert.equal(worn({id:'f',libraryId:'brows'}),'byFile')
  assert.equal(worn({id:'f'},'brows'),'brows')
  // The file alone is not the style: on another head it is another one.
  assert.equal(worn({id:'f'},'hair','t'),'otherHead')
  assert.equal(worn({id:'f'},'hair','u'),undefined)
  assert.equal(worn({id:'f',libraryId:'linked'},'hair','u'),'linked')
  assert.equal(worn({id:'other'}),undefined)
  assert.equal(worn(undefined),undefined)
})

test('a load is bounded: a step which never settles fails, aborts and is ignored',async()=>{
  let signal,late
  const run=bounded(given=>{signal=given;return new Promise(done=>{late=done})},5)
  await assert.rejects(run,{message:slowLoad})
  assert.equal(signal.aborted,true)
  late('too late')
  assert.equal(await bounded(async()=>'in time',50),'in time')
  await assert.rejects(bounded(async()=>{throw Error('broken')},50),/broken/)
  assert.ok(loadLimit>=20000&&loadLimit<=60000)
})
