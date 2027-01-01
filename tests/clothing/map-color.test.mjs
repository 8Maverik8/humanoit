// The Layers color of a mapped garment. Drawn texels and synthetic meshes.
import test from 'node:test'
import assert from 'node:assert/strict'
import {keepMapColors,mapColor} from '../../src/clothing/map-color.js'

const red=[200,30,30],green=[30,180,60],blue=[40,60,200],black=[0,0,0]
const image=(width,height,paint)=>{
  const data=new Uint8ClampedArray(4*width*height)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [r,g,b,a=255]=paint(x,y)
    data.set([r,g,b,a],4*(y*width+x))
  }
  return {data,width,height}
}
const hex=rgb=>'#'+rgb.map(c=>Math.round(c).toString(16).padStart(2,'0')).join('')
const decodeSRGB=c=>c/255<=.04045?c/255/12.92:((c/255+.055)/1.055)**2.4
const encodeSRGB=v=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055)

// A part in millimetres of UV, which is a rectangle over u0..u1 and v0..v1.
const quad=(u0,v0,u1,v1)=>{
  const uv=[u0,v0,u1,v0,u1,v1,u0,v1].map(x=>x*1000)
  return {positions:[0,0,0,1,0,0,1,1,0,0,1,0],uv,indices:[0,1,2,0,2,3]}
}
let serial=0
const dataURI=name=>'data:image/png;base64,'+btoa(name)
function garment(uri,parts,material={}){
  return {regions:{whole:{material:{color:'#ffffff',colorMap:uri,rotation:0,mapScale:1,...material}}},
    ...parts&&{geometry:{parts}}}
}
// The bytes of a map are its name, which picks the drawn pixels.
function host(images={}){
  const io={reads:0,decodes:0,stored:new Map(),
    async read(id){io.reads++;return io.stored.get(id)},
    async decode(blob){
      io.decodes++
      const pixels=images[await blob.text()]
      if(!pixels)throw Error('Unreadable')
      return pixels
    }}
  return io
}
const storedURI=()=>'asset:'+(++serial).toString(16).padStart(64,'0')
const settle=()=>new Promise(resolve=>setTimeout(resolve,20))
async function colorOf(pixels,parts,material){
  const name='map'+(++serial),io=host({[name]:pixels})
  const item=garment(dataURI(name),parts,material)
  assert.equal(mapColor(item,()=>{},io),undefined)
  await settle()
  return mapColor(item,()=>{},io)
}
const flat=color=>image(4,4,()=>color)

test('a white dye gives the map color',async()=>{
  assert.equal(await colorOf(flat(red),[quad(0,0,1,1)]),hex(red))
})

test('the dye multiplies the map in linear light',async()=>{
  const map=[200,100,50],dye=[128,192,64]
  const expected=hex(map.map((c,i)=>encodeSRGB(decodeSRGB(c)*decodeSRGB(dye[i]))))
  assert.equal(await colorOf(flat(map),[quad(0,0,1,1)],{color:hex(dye)}),expected)
})

test('padding outside the UV islands is ignored',async()=>{
  const pixels=image(16,16,(x,y)=>x<4&&y>=12?red:black)
  assert.equal(await colorOf(pixels,[quad(0,0,.25,.25)]),hex(red))
})

test('a small print does not move the main color',async()=>{
  const pixels=image(16,16,(x,y)=>x>5&&x<10&&y>5&&y<10?[250,250,250]:blue)
  assert.equal(await colorOf(pixels,[quad(0,0,1,1)]),hex(blue))
})

test('a color on a bin border counts as one',async()=>{
  const left=[127,40,40],right=[128,40,40]
  const pixels=image(10,1,x=>x<3?left:x<6?right:green)
  const mean=left.map((c,i)=>encodeSRGB((decodeSRGB(c)+decodeSRGB(right[i]))/2))
  assert.equal(await colorOf(pixels),hex(mean))
})

test('v runs from the bottom of the image',async()=>{
  const pixels=image(8,8,(x,y)=>y<4?red:blue)
  assert.equal(await colorOf(pixels,[quad(0,0,1,.4)]),hex(blue))
  assert.equal(await colorOf(pixels,[quad(0,.6,1,1)]),hex(red))
})

test('the map turns and repeats as on the garment',async()=>{
  const pixels=image(8,8,x=>x<4?green:red)
  const low=[quad(0,.1,.3,.4)],narrow=[quad(.2,.1,.3,.4)]
  assert.equal(await colorOf(pixels,low),hex(green))
  assert.equal(await colorOf(pixels,low,{rotation:90}),hex(red))
  assert.equal(await colorOf(pixels,narrow),hex(green))
  assert.equal(await colorOf(pixels,narrow,{mapScale:3}),hex(red))
})

test('a part without UVs is mapped by its positions',async()=>{
  const pixels=image(8,8,(x,y)=>y<4?red:blue)
  const part={positions:[0,0,5,900,0,5,900,400,5,0,400,5],indices:[0,1,2,0,2,3]}
  assert.equal(await colorOf(pixels,[part]),hex(blue))
})

test('degenerate UVs still give a color',async()=>{
  assert.equal(await colorOf(flat(green),[quad(.5,.5,.5,.5)]),hex(green))
})

test('a garment without mesh parts uses the whole image',async()=>{
  const pixels=image(8,8,(x,y)=>y<6?red:blue)
  assert.equal(await colorOf(pixels),hex(red))
  assert.equal(await colorOf(pixels,[]),hex(red))
})

test('transparent texels are skipped',async()=>{
  const pixels=image(8,8,(x,y)=>y<6?[...red,127]:[...green,128])
  assert.equal(await colorOf(pixels),hex(green))
})

test('a stored map is read by its hash',async()=>{
  const uri=storedURI(),name='stored',io=host({[name]:flat(blue)})
  io.stored.set(uri.slice(6),new TextEncoder().encode(name))
  const item=garment(uri)
  assert.equal(mapColor(item,()=>{},io),undefined)
  await settle()
  assert.equal(mapColor(item,()=>{},io),hex(blue))
  assert.equal(io.reads,1)
})

test('no map and other addresses are never read',async()=>{
  const io=host()
  for(const uri of [undefined,'','/textiles/knit.png','https://example.test/map.png','asset:short',storedURI()+':orm'])
    assert.equal(mapColor(garment(uri),()=>{},io),undefined)
  await settle()
  assert.deepEqual([io.reads,io.decodes],[0,0])
})

test('many calls make one read and each callback runs once',async()=>{
  const uri=storedURI(),io=host({once:flat(red)})
  io.stored.set(uri.slice(6),new TextEncoder().encode('once'))
  const item=garment(uri),ran=[0,0]
  const first=()=>ran[0]++,second=()=>ran[1]++
  for(const ready of [first,first,second,first])assert.equal(mapColor(item,ready,io),undefined)
  await settle()
  assert.deepEqual([io.reads,io.decodes,...ran],[1,1,1,1])
})

test('an unreadable image is decoded once',async t=>{
  t.mock.method(console,'warn',()=>{})
  const io=host(),item=garment(dataURI('broken'))
  let ran=0
  const ready=()=>ran++
  for(let i=0;i<3;i++){
    assert.equal(mapColor(item,ready,io),undefined)
    await settle()
  }
  assert.deepEqual([io.decodes,ran],[1,0])
})

test('a missing stored map is read again later',async()=>{
  const uri=storedURI(),io=host({late:flat(green)}),item=garment(uri)
  let ran=0
  const ready=()=>ran++
  assert.equal(mapColor(item,ready,io),undefined)
  await settle()
  assert.equal(ran,0)
  io.stored.set(uri.slice(6),new TextEncoder().encode('late'))
  assert.equal(mapColor(item,ready,io),undefined)
  await settle()
  assert.deepEqual([io.reads,ran,mapColor(item,ready,io)],[2,1,hex(green)])
})

test('dropping a map forgets it only when no garment names it',async()=>{
  const uri=dataURI('kept'),io=host({kept:flat(red)}),item=garment(uri)
  mapColor(item,()=>{},io)
  await settle()
  keepMapColors([garment(undefined),garment(uri)])
  assert.equal(mapColor(item,()=>{},io),hex(red))
  keepMapColors([garment(undefined)])
  assert.equal(mapColor(item,()=>{},io),undefined)
  await settle()
  assert.equal(io.decodes,2)
})

test('a read which ends after its map was dropped changes nothing',async()=>{
  const uri=storedURI(),io=host({slow:flat(red)}),item=garment(uri),answers=[]
  io.read=()=>new Promise(resolve=>answers.push(resolve))
  const bytes=new TextEncoder().encode('slow')
  let stale=0
  mapColor(item,()=>stale++,io)
  keepMapColors([])
  answers[0](bytes)
  await settle()
  assert.equal(stale,0)
  assert.equal(mapColor(item,()=>{},io),undefined)
  assert.equal(answers.length,2)

  // A dropped read which finds nothing does not remove the newer one.
  keepMapColors([])
  mapColor(item,()=>{},io)
  answers[1](undefined)
  await settle()
  mapColor(item,()=>{},io)
  assert.equal(answers.length,3)
  answers[2](bytes)
  await settle()
  assert.equal(mapColor(item,()=>{},io),hex(red))
})

test('a dye change neither reads nor samples again',async()=>{
  const pixels=flat(red),io=host({dye:pixels}),item=garment(dataURI('dye'),[quad(0,0,1,1)])
  mapColor(item,()=>{},io)
  await settle()
  assert.equal(mapColor(item,()=>{},io),hex(red))
  pixels.data.fill(255)
  item.regions.whole.material.color='#000000'
  assert.equal(mapColor(item,()=>{},io),'#000000')
  item.regions.whole.material.color='#ffffff'
  assert.equal(mapColor(item,()=>{},io),hex(red))
  assert.equal(io.decodes,1)
})

test('the browser decoder reduces a map and refuses one the shader refuses',async t=>{
  t.mock.method(console,'warn',()=>{})
  const closed=[],drawn=[]
  globalThis.createImageBitmap=async blob=>{
    const [width,height]=(await blob.text()).split('x').map(Number)
    return {width,height,close:()=>closed.push(width)}
  }
  globalThis.OffscreenCanvas=class{
    getContext(){
      return {drawImage:(bitmap,x,y,width,height)=>drawn.push([width,height]),
        getImageData:(x,y,width,height)=>image(width,height,()=>blue)}
    }
  }
  t.after(()=>{delete globalThis.createImageBitmap;delete globalThis.OffscreenCanvas})
  const fits=garment(dataURI('1024x4096')),large=garment(dataURI('4097x8'))
  mapColor(fits,()=>{})
  mapColor(large,()=>{})
  await settle()
  assert.equal(mapColor(fits,()=>{}),hex(blue))
  assert.equal(mapColor(large,()=>{}),undefined)
  assert.deepEqual(drawn,[[128,512]])
  assert.deepEqual(closed.sort(),[1024,4097])
})
