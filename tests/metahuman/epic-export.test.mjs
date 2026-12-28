// The temporary block of exports which would hold maps of the user's Unreal.
import test from 'node:test'
import assert from 'node:assert/strict'
import {epicExportBlock} from '../../src/metahuman/epic.js'

const kinds=['glb','obj','assembly','animation','game','maps','faceMaps','csv','faceCurves','voice','humanoit','body','face']
const blocked=state=>kinds.filter(kind=>epicExportBlock(state,kind))
const state=(attachments,textureOverrides=true)=>({attachments,look:{textureOverrides}})

test('maps of the user\'s Unreal block the exports which would hold them',()=>{
  const all=['glb','obj','assembly','animation','game','maps','faceMaps','voice']
  assert.deepEqual(blocked(state({mapEyeMask:{id:'a',epic:true}})),all)
  for(const slot of ['mapEyeVeins','mapMouthTeeth','mapMicroNormal','mapFaceMicroMask','mapBodyMicroMask',
    'mapFaceShade','mapBodyShade'])
    assert.deepEqual(blocked(state({[slot]:{id:'a'}})),all,slot)
  assert.deepEqual(blocked(state({anything:{id:'a',epic:true}})),all)
  // With the maps switched off only the assembly, which holds the project, stays blocked.
  assert.deepEqual(blocked(state({mapEyeMask:{id:'a',epic:true}},false)),['assembly'])
  assert.match(epicExportBlock(state({mapEyeMask:{id:'a'}}),'glb'),/Save the editable project instead/)
})

test('hairstyles of the user\'s Unreal block what holds strands, whatever the maps are set to',()=>{
  const all=['glb','obj','assembly','animation','game','faceCurves','voice']
  for(const slot of ['groomHair','groomBrows','groomLashes'])for(const maps of [true,false]){
    assert.deepEqual(blocked(state({[slot]:{id:'a',epic:true}},maps)),all,slot)
    assert.match(epicExportBlock(state({[slot]:{id:'a',epic:true}},maps),'voice'),/imported hair, brows or lashes.*save the editable project/)
  }
  // With Epic maps as well, the maps keep their own rule.
  assert.deepEqual(blocked(state({groomHair:{id:'a',epic:true},mapEyeMask:{id:'b',epic:true}})),
    ['glb','obj','assembly','animation','game','maps','faceMaps','faceCurves','voice'])
  // Strands saved before the mark are refused too, as their origin is unknown.
  for(const slot of ['groomHair','groomBrows','groomLashes'])
    assert.deepEqual(blocked(state({[slot]:{id:'a'}})),all,slot)
  // A project whose strands were removed is free.
  assert.deepEqual(blocked(state({groomHair:undefined,groomSkin:{id:'b'},groomBrows:undefined})),[])
})

test('colour maps made from the skin tone block the exports which would hold them',()=>{
  for(const slot of ['mapFaceBaseColor','mapBodyBaseColor']){
    assert.deepEqual(blocked(state({[slot]:{id:'a',epic:true}})),
      ['glb','obj','assembly','animation','game','maps','faceMaps','voice'])
    assert.deepEqual(blocked(state({[slot]:{id:'a'}})),[],slot)
  }
})

test('other projects export as before',()=>{
  assert.deepEqual(blocked(state({mapFaceNormal:{id:'a'},metahumanCavityFace:{id:'b'},mapEyeMask:undefined})),[])
  assert.deepEqual(blocked({}),[])
})
