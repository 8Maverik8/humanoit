import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changeTop,wearOutfit} from '../../src/clothing/outfits.js'
import {addGarmentPreset,garmentPresets,presetRegions,wearGarmentPreset} from '../../src/clothing/atelier.js'
import {addGarment,createWardrobe,duplicateGarment,normalizeWardrobe,packWardrobe,resetRegion,selectedGarment} from '../../src/clothing/wardrobe.js'
import {templateOptions} from './project-geometry-fixture.mjs'

test('wearing a worn piece again selects its layer and keeps its edits',()=>{
  for(const id of ['hoodie','boots','tights','garter']){
    const s={look:{}},first=wearGarmentPreset(s,id)
    first.regions.whole.material.color='#123456'
    const before=structuredClone(s)
    s.wardrobe.selected=null
    assert.equal(wearGarmentPreset(s,id),first,id)
    assert.deepEqual(s,before,id)
    assert.notEqual(addGarmentPreset(s,id).id,first.id,id)
  }
})

test('a visible copy is preferred and a hidden piece returns in its place',()=>{
  const s={look:{}},first=wearGarmentPreset(s,'hoodie'),copy=duplicateGarment(s.wardrobe,first.id)
  copy.visible=false
  assert.equal(wearGarmentPreset(s,'hoodie'),first)
  assert.equal(copy.visible,false)
  first.visible=false
  assert.equal(wearGarmentPreset(s,'hoodie'),copy)
  assert.ok(copy.visible&&!first.visible)
  const tee=addGarmentPreset(s,'tourTee'),jeans=addGarmentPreset(s,'cargo'),order=s.wardrobe.items.map(i=>i.id)
  assert.ok(!copy.visible)
  s.look.skirt=true
  assert.equal(wearGarmentPreset(s,'hoodie'),copy)
  assert.deepEqual([copy.visible,tee.visible,jeans.visible,selectedGarment(s.wardrobe)],[true,false,true,copy])
  assert.deepEqual(s.wardrobe.items.map(i=>i.id),order)
})

test('a piece shown again by hand stays beside the one which hid it',()=>{
  for(const [key,value] of [['clothing',false],['shade','clay']]){
    const s={look:{}},hoodie=wearGarmentPreset(s,'hoodie'),tee=wearGarmentPreset(s,'tourTee')
    assert.equal(hoodie.visible,false,key)
    hoodie.visible=true
    s.look[key]=value
    assert.equal(wearGarmentPreset(s,'hoodie'),hoodie,key)
    assert.deepEqual([hoodie.visible,tee.visible,s.look.clothing,s.look.shade],[true,true,true,'studio'],key)
  }
})

test('a full outfit still shows a worn piece',()=>{
  const s={look:{}},hoodie=wearGarmentPreset(s,'hoodie')
  for(let i=1;i<32;i++)addGarment(s.wardrobe,'stocking')
  hoodie.visible=false
  assert.equal(wearGarmentPreset(s,'hoodie'),hoodie)
  assert.ok(hoodie.visible)
  assert.throws(()=>addGarmentPreset(s,'hoodie'),/32/)
})

test('a card finds the layers which belong to it and no bare template',()=>{
  const s={look:{},wardrobe:createWardrobe()}
  for(const [card,type,options] of [['knitCrew','knitCrew',{preset:'knitTuck'}],['sweater','sweater'],['sandTop','sandTop']]){
    const item=addGarment(s.wardrobe,type,options)
    assert.equal(wearGarmentPreset(s,card),item,card)
  }
  for(const [card,type] of [['pleats','skirt'],['tights','stocking'],['garter','ribbon']]){
    const item=addGarment(s.wardrobe,type)
    assert.notEqual(wearGarmentPreset(s,card),item,card)
  }
})

test('an imported garment is never taken for the built-in piece it names',()=>{
  const s={look:{},wardrobe:createWardrobe()}
  const own=addGarment(s.wardrobe,'projectGarment',{...templateOptions('projectGarment'),preset:'hoodie'})
  assert.equal(own.preset,'hoodie')
  assert.notEqual(wearGarmentPreset(s,'hoodie'),own)
  const ink=wearGarmentPreset(s,'plaidInk')
  assert.equal(wearGarmentPreset(s,'plaidInk'),ink)
})

test('a top swap hides an imported top and never picks it',()=>{
  const s={look:{}},hoodie=addGarmentPreset(s,'hoodie')
  const own=addGarment(s.wardrobe,'projectGarment',{...templateOptions('projectGarment'),baseCoverage:'top'})
  hoodie.visible=true
  assert.throws(()=>changeTop(s.wardrobe,own.id),/tailored top/)
  changeTop(s.wardrobe,hoodie.id)
  assert.deepEqual([hoodie.visible,own.visible],[true,false])
})

// Older saved looks can still include a hidden alternative top.
function studioOutfit(top){
  const state={look:{},wardrobe:createWardrobe()}
  addGarmentPreset(state,'tights')
  addGarmentPreset(state,'pleats')
  const sweater=addGarment(state.wardrobe,'sweater')
  const jacket=addGarment(state.wardrobe,'jacket')
  changeTop(state.wardrobe,top==='sweater'?sweater.id:jacket.id)
  return packWardrobe(state.wardrobe)
}

test('the four fitted designs retain their settings and layering in either insertion order',()=>{
  const designs=garmentPresets.filter(p=>['sweater','pleats','tights','garter'].includes(p.id))
  assert.deepEqual(designs.map(p=>p.name).sort(),['Foldover sweater','Knife-pleated skirt','Satin garter','Sheer tights'])
  for(const order of [designs,designs.toReversed()]){
    const s={look:{clothing:false,stockings:45,skirt:true}}
    for(const {id} of order){
      const added=addGarmentPreset(s,id)
      assert.equal(selectedGarment(s.wardrobe),added)
      assert.equal(added.drape,undefined)
    }
    assert.deepEqual(s.look,{shade:'studio',clothing:true,stockings:0,skirt:false})
    const {items}=s.wardrobe
    assert.deepEqual(items.map(i=>i.type),['ribbon','sweater','skirt','stocking'])
    const [tie,sweater,skirt,tights]=items
    assert.equal(tie.side,'left')
    assert.equal(tie.regions.band.fit.height,100)
    assert.equal(tie.regions.band.contact.depth,1.5)
    assert.equal(tie.regions.bow.material.color,'#b1b2b0')
    assert.equal(tie.regions.bow.material.shader,'woven')
    assert.equal(sweater.regions.neckline.fit.tilt,12)
    assert.equal(skirt.pattern.block,'knife')
    assert.equal(skirt.regions.whole.material.color,'#6d8356')
    assert.equal(skirt.regions.front.material.weaveTiling,14.5)
    assert.equal(tights.regions.leg.material.opacity,.81)
    assert.equal(tights.regions.band.fit.highTop,true)
    const reopened=normalizeWardrobe(packWardrobe(s.wardrobe))
    // Recent outfits hash the serialized design. Reopening must retain the key order.
    assert.equal(JSON.stringify(reopened),JSON.stringify(s.wardrobe))
    for(const copy of reopened.items){
      const expected=structuredClone(copy.regions)
      copy.name='Renamed'
      copy.regions.whole.material.color='#ffffff'
      resetRegion(copy,'whole',presetRegions(copy))
      assert.deepEqual(copy.regions,expected)
    }
    skirt.regions.front.material.color='#ffffff'
    const another=addGarmentPreset(s,'pleats')
    assert.notEqual(another.id,skirt.id)
    assert.equal(another.regions.front.material.color,'#6d8356')
    assert.deepEqual(items.filter(i=>i!==another),[tie,sweater,skirt,tights])
  }
})

test('applying either outfit replaces clothing and preserves character data',()=>{
  for(const type of ['jacket','sweater']){
    const outfit=studioOutfit(type)
    const state={name:'Outfit check',pose:'asianFitted',look:{hair:'studio',outer:'warmup',bottom:'trousers',stockings:48,clothing:false},attachments:{groom:{id:'source'}},wardrobe:{items:[{type:'old'}]}}
    wearOutfit(state,outfit)
    assert.deepEqual(state.wardrobe.items.filter(i=>i.visible).map(i=>i.type),[type,'skirt','stocking'])
    assert.equal(selectedGarment(state.wardrobe).type,type)
    assert.equal(state.look.hair,'studio')
    assert.equal(state.attachments.groom.id,'source')
    assert.equal(state.pose,'asianFitted')
    assert.equal(state.look.clothing,true)
    assert.equal(state.look.stockings,0)
    assert.equal(state.look.outer,'none')
    assert.equal(state.look.bottom,'none')
    assert.equal(state.wardrobe.items.length,4)
  }
})

test('quick top switch keeps both pieces, fit edits, custom dye and shared layers',()=>{
  const state={look:{}},outfit=studioOutfit('jacket')
  wearOutfit(state,outfit)
  const w=state.wardrobe,[jacket,sweater,skirt,tights]=w.items
  jacket.regions.sleeves.fit.ease=9
  sweater.regions.whole.material.color='#315274'
  const shared=structuredClone([skirt,tights])
  changeTop(w,sweater.id)
  assert.equal(selectedGarment(w),sweater)
  assert.equal(jacket.visible,false)
  changeTop(w,jacket.id)
  assert.equal(selectedGarment(w),jacket)
  assert.equal(sweater.visible,false)
  assert.equal(jacket.regions.sleeves.fit.ease,9)
  assert.equal(sweater.regions.whole.material.color,'#315274')
  assert.deepEqual(w.items.slice(2),shared)
  assert.notEqual(outfit.items[0].regions.sleeves.fit.ease,9)
})
