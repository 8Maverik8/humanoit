import test from 'node:test'
import assert from 'node:assert/strict'
import {createGarmentMaterial,updateGarmentMaterial} from '../../src/clothing/shader.js'
const opacityMap='data:image/png;base64,AA=='
test('rigid opaque leather shoes write depth with an opacity cutout',()=>{
  const options={type:'projectProp',region:'shoe'}
  const material=createGarmentMaterial({shader:'leather',opacity:1,opacityMap},options)
  assert.equal(material.transparent,false)
  assert.equal(material.depthWrite,true)
  assert.equal(material.defines.CLOTH_RIGID_SHOE_CUTOUT,1)
  updateGarmentMaterial(material,{shader:'leather',opacity:.5,opacityMap},options)
  assert.equal(material.transparent,true)
  assert.equal(material.depthWrite,false)
  assert.equal(material.defines.CLOTH_RIGID_SHOE_CUTOUT,undefined)
  material.dispose()
})
test('ordinary sheer and mapped fabric remains blended',()=>{
  const m=createGarmentMaterial({shader:'silk',opacity:1,opacityMap},{type:'projectGarment',region:'whole'})
  assert.equal(m.transparent,true)
  assert.equal(m.defines.CLOTH_RIGID_SHOE_CUTOUT,undefined)
  m.dispose()
})
