import test from 'node:test'
import assert from 'node:assert/strict'
import {addGarmentPreset,presetRegions} from '../../src/clothing/atelier.js'
import {createWardrobe} from '../../src/clothing/wardrobe.js'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'

test('the preset needs a wearer and takes the place of another top',()=>{
  const {body,frame}=dressForm(),state={look:{},wardrobe:createWardrobe()}
  assert.throws(()=>addGarmentPreset(state,'dressShirt'),/Load a character/)
  assert.equal(state.wardrobe.items.length,0)
  const skirt=addGarmentPreset(state,'pleats'),tops=['sandTop','longTee','tourTee'].map(id=>addGarmentPreset(state,id))
  const shirt=addGarmentPreset(state,'dressShirt',{body,frame})
  assert.deepEqual([skirt,shirt,...tops].map(i=>i.visible),[true,true,false,false,false])
  for(const id of ['sandTop','sweater','hoodie','motoJacket','checkShirt']){
    shirt.visible=true
    addGarmentPreset(state,id)
    assert.equal(shirt.visible,false,id)
  }
  assert.equal(presetRegions(shirt).collar.physical.bend,shirt.regions.collar.physical.bend)
})

test('the suit jacket goes over a shirt and swaps with other coats',()=>{
  const {body,frame}=dressForm(),state={look:{},wardrobe:createWardrobe()}
  const shirt=addGarmentPreset(state,'dressShirt',{body,frame}),suit=addGarmentPreset(state,'suitJacket',{body,frame})
  assert.deepEqual(state.wardrobe.items.map(i=>[i.preset,i.visible]),[['suitJacket',true],['dressShirt',true]])
  addGarmentPreset(state,'motoJacket')
  assert.equal(suit.visible,false)
  assert.equal(presetRegions(suit).collar.physical.bend,suit.regions.collar.physical.bend)
  const reverse={look:{},wardrobe:createWardrobe()}
  addGarmentPreset(reverse,'suitJacket',{body,frame})
  addGarmentPreset(reverse,'dressShirt',{body,frame})
  assert.deepEqual(reverse.wardrobe.items.map(i=>[i.preset,i.visible]),[['suitJacket',true],['dressShirt',true]])
})
