import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,MeshPhongMaterial} from 'three'
import {applyProbeTransparency,defaultProbeTransparency} from '../../src/app/probe-display.js'

test('probe transparency endpoints and midpoint are exact and purely visual',()=>{
  const probe=new Mesh(undefined,new MeshPhongMaterial())
  const check=(percent,opacity,transparent,depthWrite,visible)=>{
    assert.equal(applyProbeTransparency(probe,percent,true),percent)
    assert.equal(probe.material.opacity,opacity)
    assert.equal(probe.material.transparent,transparent)
    assert.equal(probe.material.depthWrite,depthWrite)
    assert.equal(probe.visible,visible)
  }
  check(0,1,false,true,true)
  check(50,.5,true,false,true)
  check(100,0,true,false,false)
  check(0,1,false,true,true)
  applyProbeTransparency(probe,0,false)
  assert.equal(probe.visible,false)
  assert.equal(probe.material.opacity,1)
  assert.equal(applyProbeTransparency(probe,NaN,true),defaultProbeTransparency)
  assert.equal(probe.material.opacity,.49)
  assert.equal(applyProbeTransparency(probe,-1,true),0)
  assert.equal(applyProbeTransparency(probe,101,true),100)
})

test('probe changes only request a new shader when crossing the opaque boundary',()=>{
  const probe=new Mesh(undefined,new MeshPhongMaterial())
  applyProbeTransparency(probe,defaultProbeTransparency,true)
  const version=probe.material.version
  for(const percent of [75,1,100,40])applyProbeTransparency(probe,percent,true)
  assert.equal(probe.material.version,version)
  applyProbeTransparency(probe,0,true)
  assert.equal(probe.material.version,version+1)
  applyProbeTransparency(probe,0,false)
  assert.equal(probe.material.version,version+1)
  applyProbeTransparency(probe,50,true)
  assert.equal(probe.material.version,version+2)
})
