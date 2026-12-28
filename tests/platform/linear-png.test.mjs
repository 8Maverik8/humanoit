import test from 'node:test'
import assert from 'node:assert/strict'
import {unzlibSync} from 'fflate'
import {linearPng} from '../../src/platform/linear-png.js'

function read(png){
  const view=new DataView(png.buffer,png.byteOffset,png.byteLength),data=[]
  for(let p=8;p<png.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...png.subarray(p+4,p+8))==='IDAT')data.push(...png.subarray(p+8,p+8+view.getUint32(p)))
  return {width:view.getUint32(16),height:view.getUint32(20),bits:png[24],type:png[25],
    rows:Array.from(unzlibSync(Uint8Array.from(data)))}
}

test('8 bit values are written as they are',()=>{
  assert.deepEqual(read(linearPng(Uint8Array.of(1,2,3,4,5,6),1,2,3)),
    {width:1,height:2,bits:8,type:2,rows:[0,1,2,3,0,4,5,6]})
})

test('four channels keep their alpha as colour with alpha',()=>{
  assert.deepEqual(read(linearPng(Uint8Array.of(1,2,3,0,5,6,7,8),2,1,4)),
    {width:2,height:1,bits:8,type:6,rows:[0,1,2,3,0,5,6,7,8]})
  assert.throws(()=>linearPng(new Uint8Array(4),2,1,2),/Invalid linear texture/)
})

test('16 bit values are written in network order',()=>{
  assert.deepEqual(read(linearPng(Uint16Array.of(0x0102,0x8000,0xffff,0x00fe),2,2)),
    {width:2,height:2,bits:16,type:0,rows:[0,1,2,128,0,0,255,255,0,254]})
  assert.throws(()=>linearPng(new Uint16Array(3),2,2),/Invalid linear texture/)
})
