// Invented numbers and pixels throughout, none of them of Unreal.
import test from 'node:test'
import assert from 'node:assert/strict'
import {unzlibSync} from 'fflate'
import {asset,float} from './fixture.mjs'
import {bakeBody,packageColours,sharedColours,tintBody,tintFace,toneColour,toneConstants,toneNumbers,toneWanted}
  from '../../src/metahuman/epic-body.js'

// The pixels of a PNG made without row filters.
function pixels({bytes,width,height}){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT'){
      const rows=unzlibSync(bytes.subarray(p+8,p+8+view.getUint32(p))),stride=3*width+1
      return Array.from({length:height},(_,y)=>Array.from(rows.subarray(y*stride+1,(y+1)*stride))).flat()
    }
}
const image=(width,height,colour,channels=4,depth=8)=>{
  const data=new (depth===16?Uint16Array:Uint8Array)(width*height*channels)
  for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i+=channels){
    const rgb=typeof colour==='function'?colour(x,y):colour
    data.set([...rgb,depth===16?65535:255].slice(0,channels),i)
  }
  return {data,width,height,channels,depth,srgb:false}
}
const srgb=x=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))
const tone={gain:2,offset:1,unit:.01,radius:.8,hardness:.5}
const numbers={bias:[30,20,10],gain:[10,5,0]}
// value*gain*2*.01 + (bias - gain)*.01
const expected=value=>[0,1,2].map(c=>srgb(Math.min(1,Math.max(0,
  value*numbers.gain[c]*.02+(numbers.bias[c]-numbers.gain[c])*.01))))

test('the colour is the tinted map, clipped and written as sRGB',()=>{
  const out=tintBody(image(2,1,x=>x?[255,255,255]:[51,51,51]),numbers,tone)
  assert.deepEqual(pixels(out),[...expected(.2),...expected(1)])
  assert.deepEqual([toneColour(1,0,{bias:[200,0,0],gain:[10,0,0]},tone),
    toneColour(0,1,{bias:[0,-50,0],gain:[0,0,0]},tone)],[1,0])
  const deep=tintBody(image(1,1,[65535,65535,65535],3,16),numbers,tone)
  assert.deepEqual(pixels(deep),expected(1))
  assert.throws(()=>tintBody(image(1,1,[1],1),numbers,tone),/not usable/)
})

test('a body map above 4K is averaged down',()=>{
  const out=tintBody(image(8192,2,x=>x%2?[102,102,102]:[0,0,0],3),numbers,tone)
  assert.deepEqual([out.width,out.height],[4096,1])
  assert.deepEqual(pixels(out).slice(0,3),expected(51/255))
})

test('the face keeps its bytes above the mask and takes the chest tone at the bottom',()=>{
  const height=10,face=image(1,height,[200,100,50]),out=pixels(tintFace(face,image(1,1,[51,51,51]),numbers,tone))
  const row=y=>out.slice(3*y,3*y+3)
  // The mask is full while the height over the radius is below the hardness.
  for(let y=0;y<4;y++)assert.deepEqual(row(y),[200,100,50],String(y))
  // At and below the radius only the chest is left.
  for(let y=8;y<height;y++)assert.deepEqual(row(y),expected(.2),String(y))
  const decode=v=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4
  const share=1-((.55/.8-.5)/.5),below=[0,1,2].map(c=>toneColour(.2,c,numbers,tone))
  assert.deepEqual(row(5),[200,100,50].map((v,c)=>srgb(below[c]+(decode(v)-below[c])*share)))
  const clear=image(1,1,[1,2,3])
  clear.data[3]=254
  assert.throws(()=>tintFace(clear,face,numbers,tone),/transparency/)
})

test('a chest map of another size is read between its pixels',()=>{
  const chest=image(2,1,x=>x?[255,255,255]:[0,0,0])
  const out=pixels(tintFace(image(1,1,[9,9,9]),chest,numbers,{...tone,radius:.1,hardness:0}))
  assert.deepEqual(out,expected(.5))
})

test('the maps are taken one at a time, and a shared one marked sRGB is refused',async()=>{
  const log=[],progress=()=>log.push('map')
  const made=image(1,1,[10,10,10])
  const load=async name=>{log.push(name);return made},decode=async png=>{log.push(png);return made}
  const message={tone,numbers,images:{face:'face',chest:'chest'},names:{body:'shared body',chest:'shared chest'}}
  const out=await bakeBody(message,{load,decode,progress})
  assert.deepEqual(log,['chest','face','map','shared body','map'])
  assert.deepEqual(Object.keys(out),['mapFaceBaseColor','mapBodyBaseColor'])
  await assert.rejects(bakeBody(message,{decode,load:async()=>({...made,srgb:true})}),/marked as sRGB/)
  await assert.rejects(bakeBody(message,{decode,load:async()=>{throw Error('missing')}}),/missing/)
})

test('U below the border takes the first version, at it and above the second',()=>{
  assert.deepEqual([.49,.5,.51].map(u=>sharedColours(u).version),['V1','V2','V2'])
  assert.deepEqual(sharedColours(0),{version:'V1',body:'Optional/BodyTextures/T_Skin_V1_Body_BC.uasset',
    chest:'Optional/BodyTextures/T_Skin_V1_Chest_BC.uasset'})
})

const settings=Skin=>({SkinSettings:{Skin}})
const vector=(X,Y,Z)=>({X,Y,Z})
const defaults={skin:{U:.25,'BodyBias.X':1,'BodyBias.Y':2,'BodyBias.Z':3,'BodyGain.X':4,'BodyGain.Y':5,'BodyGain.Z':6}}

test('the tone comes from the file, else from the class defaults',()=>{
  assert.deepEqual(toneNumbers(settings({U:.75,BodyBias:vector(7,8,9)}),defaults,{common:true}),
    {bias:[7,8,9],gain:[4,5,6],u:.75,from:'the file and class-defaults.json'})
  assert.deepEqual(toneNumbers({},defaults,{common:true}),{bias:[1,2,3],gain:[4,5,6],u:.25,from:'class-defaults.json'})
  const own=settings({BodyBias:vector(1,1,1),BodyGain:vector(2,2,2),U:'x'})
  // U is not needed when both maps come with the file.
  assert.deepEqual(toneNumbers(own,undefined,{common:false}),{bias:[1,1,1],gain:[2,2,2],u:undefined,from:'the file'})
  assert.throws(()=>toneNumbers(own,defaults,{common:true}),/U of the file is not a number/)
})

test('a missing or wrong number gives a reason',()=>{
  const without=key=>({skin:Object.fromEntries(Object.entries(defaults.skin).filter(([name])=>name!==key))})
  for(const key of Object.keys(defaults.skin))
    assert.throws(()=>toneNumbers({},without(key),{common:true}),error=>error.message.endsWith('give no '+key+'.'),key)
  assert.throws(()=>toneNumbers(settings({BodyBias:3}),defaults,{common:true}),/BodyBias of the file is not three/)
  assert.throws(()=>toneNumbers(settings({BodyGain:vector(1,NaN,1)}),defaults,{common:true}),/BodyGain\.Y of the file/)
  assert.throws(()=>toneNumbers({},{skin:{...defaults.skin,U:Infinity}},{common:true}),/U of class-defaults/)
})

// The nodes of the graph by class, number and stored property.
const nodes={Multiply_0:{ConstB:float(2)},Multiply_1:{ConstB:float(1)},Multiply_13:{ConstB:float(2)},
  Multiply_15:{ConstB:float(1)},Constant_1:{R:float(.5)},Constant_11:{R:float(.5)},Constant_10:{R:float(.75)},
  Constant_4:{R:float(.25)},Constant_2:{}}
const graph=(changes={})=>asset({exports:Object.entries({...nodes,...changes}).filter(([,props])=>props)
  .map(([name,props])=>({cls:'MaterialExpression'+name.split('_')[0],name:'MaterialExpression'+name,props}))})

test('the numbers of the graph are those of its named nodes',()=>{
  assert.deepEqual(toneConstants(graph()),{gain:2,offset:1,unit:.5,radius:.75,hardness:.25})
})

test('another graph is refused',()=>{
  for(const changes of [{Multiply_13:{ConstB:float(3)}},{Constant_11:{R:float(.25)}},{Constant_10:undefined},
    {Constant_2:{R:float(1)}},{Constant_4:{R:float(1)}},{Multiply_0:{}}])
    assert.throws(()=>toneConstants(graph(changes)),/material graph/,Object.keys(changes)[0])
})

const result=(source,slots={})=>({slots:{Body_Basecolor:{source,group:'body',texture:'b'},...slots},
  synthesized:{face:{Basecolor:{png:'face'}},body:{Body_Basecolor:{png:'body'},Chest_Basecolor:{png:'chest'}}}})

test('the tone is wanted unless the file names a body colour map of its own',()=>{
  assert.deepEqual(['synthesized','absent','override','unread'].map(source=>toneWanted(result(source))),
    [true,true,false,false])
  assert.equal(toneWanted({slots:{}}),false)
  assert.equal(packageColours({result:result('override'),images:{}}),undefined)
  const face={Basecolor:{source:'synthesized',group:'face'}}
  assert.deepEqual(packageColours({result:result('synthesized',{...face,
    Chest_Basecolor:{source:'synthesized',group:'body'}}),images:{}}),{face:'face',body:'body',chest:'chest'})
  // Overrides of the face alone, and no shared chest map in the file.
  assert.deepEqual(packageColours({result:result('absent',{Basecolor:{source:'override',texture:'f'}}),
    images:{f:{bytes:'own'}}}),{face:'own',body:undefined,chest:undefined})
})
