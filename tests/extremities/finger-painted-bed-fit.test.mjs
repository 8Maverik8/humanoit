import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {registerPaintedNailAxis} from '../../src/extremities/finger-nail-fit.js'

function fixture(shift,slope=0){
  const points=[],mask=[],faces=[]
  const N=33,M=25
  for(let j=0;j<M;j++)for(let i=0;i<N;i++){
    const x=.5*(i-(N-1)/2),y=.5*j,z=.2*x*x/16
    points.push(x*.001,y*.001,z*.001)
    mask.push(Math.max(0,Math.min(1,1.5-((x-shift-slope*y)/3)**2-((y-6)/5.2)**4)))
    if(i&&j){const k=j*N+i;faces.push(k-N-1,k-N,k,k-N-1,k,k-1)}
  }
  const frame={origin:new Vector3(),x:new Vector3(1,0,0),y:new Vector3(0,1,0),z:new Vector3(0,0,1)}
  return {points,mask,faces,frame}
}
function register(shift,slope=0,radius=4){const f=fixture(shift,slope),axis={offset:0,angle:Math.atan(slope)};return {axis,fit:registerPaintedNailAxis(f.faces,f.points,f.mask,f.frame,axis,radius)}}
test('actual painted nail contour centers a plate without altering the pad direction',()=>{
  for(const delta of [-2.2,2.2]){
    const {axis,fit}=register(delta,.08)
    assert.ok(Math.abs(fit.offset-delta)<.07,`expected ${delta}, got ${fit.offset}`)
    assert.equal(fit.angle,axis.angle)
  }
})
test('centered or insufficient masks keep existing fitting, outliers stay regional',()=>{
  const {axis,fit}=register(.08)
  assert.equal(fit,axis)
  const f=fixture(2.2)
  assert.equal(registerPaintedNailAxis([],f.points,f.mask,f.frame,axis,4),axis)
  const bounded=register(4,0,2.5).fit
  assert.ok(Math.abs(bounded.offset)<=.65*2.5)
})
