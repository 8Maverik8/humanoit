import test from 'node:test'
import assert from 'node:assert/strict'
import {deltaTiles,decodeTexture,textureInfo,checkTexture} from '../../src/metahuman/texture.js'

const info=(width,height,changes={})=>({width,height,slices:1,mips:1,blocks:0,format:'TSF_BGRA8',compression:'TSCF_UEDELTA',...changes})

// Tile layouts worked out by hand from the rule.
const layouts={
  'small, one tile':[64,64,[[0,64,64]]],
  'largest single tile':[136,136,[[0,136,136]]],
  'narrow':[256,256,[[0,256,128]]],
  'narrow and tall':[16,4096,[[0,16,2048]]],
  'wide, split in columns':[2048,64,[[0,1024,32],[1024,2048,32]]],
  'not square, narrower last column':[1100,128,[[0,560,64],[560,1100,64]]],
  'uneven rows':[1024,100,[[0,1024,34]]],
  // 1156 x 16 has exactly as many pixels as 136 x 136.
  'last size that is one tile':[1156,16,[[0,1156,16]]],
  'first size cut in columns':[1157,16,[[0,592,16],[592,1157,16]]],
  'column width rounded to the nearest byte':[4161,16,[[0,848,16],[848,1696,16],[1696,2544,16],[2544,3392,16],[3392,4161,16]]]
}
for(const [label,[width,height,tiles]] of Object.entries(layouts))test('delta tiles: '+label,()=>{
  assert.deepEqual(deltaTiles(width,height),tiles.map(([from,to,rows])=>({from,to,rows})))
  const pixels=new Uint8Array(width*height*4)
  for(let i=0;i<pixels.length;i++)pixels[i]=(i*31+(i>>7)*17)&255
  const stored=pixels.slice()
  for(const [from,to,rows] of tiles)for(let y=0;y<height;y++){
    if(y%rows===0)continue
    for(let i=(y*width+from)*4;i<(y*width+to)*4;i++)stored[i]=pixels[i]-pixels[i-width*4]
  }
  const rgba=decodeTexture(info(width,height),stored)
  for(let i=0;i<pixels.length;i+=4){
    if(rgba[i]!==pixels[i+2]||rgba[i+1]!==pixels[i+1]||rgba[i+2]!==pixels[i]||rgba[i+3]!==pixels[i+3])
      assert.fail('pixel '+i/4)
  }
})

test('the usual large sizes restart every 32 rows in 1024 pixel columns',()=>{
  for(const side of [4096,8192]){
    const tiles=deltaTiles(side,side)
    assert.equal(tiles.length,side/1024)
    assert(tiles.every(t=>t.rows===32&&t.to-t.from===1024))
  }
})

test('plain source only swaps blue and red',()=>{
  const out=decodeTexture(info(1,2,{compression:'TSCF_None'}),new Uint8Array([1,2,3,4,5,6,7,8]))
  assert.deepEqual(Array.from(out),[3,2,1,4,7,6,5,8])
})

test('anything else is refused',()=>{
  for(const format of ['TSF_G8','TSF_RGBA16'])assert.throws(()=>checkTexture(info(4,4,{format})),/source format/)
  assert.throws(()=>checkTexture(info(4,4,{compression:'TSCF_PNG'})),/source compression/)
  for(const changes of [{slices:6},{mips:3},{blocks:2}])assert.throws(()=>checkTexture(info(4,4,changes)),/layers/)
  for(const [width,height] of [[0,4],[8193,4],[4,undefined]])assert.throws(()=>checkTexture(info(width,height)),/size/)
  assert.throws(()=>decodeTexture(info(4,4),new Uint8Array(63)),/data size/)
})

test('defaults of omitted properties and changed picture settings',()=>{
  const out=textureInfo({Source:{SizeX:2,SizeY:2,Format:'TSF_BGRA8'}})
  assert.deepEqual([out.settings,out.srgb,out.compression,out.mips,out.slices],['TC_Default',true,'TSCF_None',1,1])
  assert.deepEqual(out.changed,[])
  assert.equal(textureInfo({SRGB:false}).srgb,false)
  assert.deepEqual(textureInfo({AdjustHue:1,AdjustBrightness:1,bFlipGreenChannel:true}).changed,['bFlipGreenChannel','AdjustHue'])
})
