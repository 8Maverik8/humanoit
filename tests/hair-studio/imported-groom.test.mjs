import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import * as T from 'three'
import {detailGLSL,fiberLightGLSL} from '../../src/hair-studio/strand-detail.js'
import {createStrandShadows} from '../../src/hair-studio/strand-shadow.js'
import {bakeStrandLight} from '../../src/hair-studio/strand-light.js'
import {encodeGroom,decodeGroom} from '../../src/hair-studio/groom/format.js'
import {groomDensity} from '../../src/hair-studio/groom/density.js'
import {groomOrder,orderBins} from '../../src/hair-studio/groom/order.js'
import {groomView,strandSeed,textureWidth} from '../../src/hair-studio/groom/render.js'
import {importedGrooms} from '../../src/hair-studio/groom/index.js'

// Synthetic strands on a small cap, with the given point counts.
function synthetic(counts=[2,5,26],{radius=.00005}={}){
  const offsets=new Uint32Array(counts.length+1)
  counts.forEach((n,i)=>offsets[i+1]=offsets[i]+n)
  const points=offsets[counts.length]
  const positions=new Float32Array(3*points)
  for(let s=0;s<counts.length;s++)for(let p=offsets[s],j=0;p<offsets[s+1];p++,j++)
    positions.set([.001*(s%97)+.0001*Math.sin(j),1.68+.0007*j,.02+.0005*(s%53)+.0002*Math.cos(s+j)],3*p)
  return {offsets,positions,radii:new Float32Array(points).fill(radius),
    group:Uint16Array.from(counts,(_,i)=>i%3)}
}
const decoded=(counts,options)=>decodeGroom(encodeGroom(synthetic(counts,options)))
const look={shade:'studio',hairColor:'#523120'}

test('the format keeps every value, also from an unaligned buffer',()=>{
  const source=synthetic([2,5,26]),bytes=encodeGroom(source)
  const shifted=new Uint8Array(bytes.length+1)
  shifted.set(bytes,1)
  for(const input of [bytes,shifted.subarray(1)]){
    const groom=decodeGroom(input)
    assert.deepEqual([groom.strands,groom.points,groom.segments],[3,33,30])
    for(const key of ['offsets','positions','radii','group'])assert.deepEqual(groom[key],source[key],key)
  }
})

test('zero and largest radii are accepted',()=>{
  for(const radius of [0,.005])assert.equal(decoded([2],{radius}).radii[0],Math.fround(radius))
})

// A project file made by someone else can claim any number of strands.
test('forged counts are refused before anything is made for them',()=>{
  const bytes=encodeGroom(synthetic([2,5]))
  for(const [offset,value,message] of [[8,0xffffffff,/strand count/],[12,0xffffffff,/point count/],
    [8,200000,/length/],[12,(1<<22)-1,/length/]]){
    const forged=bytes.slice()
    new DataView(forged.buffer).setUint32(offset,value,true)
    assert.throws(()=>decodeGroom(forged),message,offset+' '+value)
  }
})

test('encoding refuses each broken rule',()=>{
  const refuse=(change,message)=>{
    const source=synthetic([3,3])
    change(source)
    assert.throws(()=>encodeGroom(source),message)
  }
  refuse(s=>{s.offsets=Uint32Array.of(0);s.positions=new Float32Array();s.radii=new Float32Array();s.group=new Uint16Array()},/strand count/)
  refuse(s=>{s.offsets=new Uint32Array(200002)},/strand count/)
  refuse(s=>{s.positions=new Float32Array(3*(1<<22))},/point count/)
  refuse(s=>{s.radii=new Float32Array(5)},/do not match/)
  refuse(s=>{s.group=new Uint16Array(3)},/do not match/)
  refuse(s=>{s.offsets[0]=1},/offsets/)
  refuse(s=>{s.offsets[2]=5},/offsets/)
  refuse(s=>{s.offsets[1]=1},/two points/)
  refuse(s=>{s.offsets[1]=7},/two points/)
  for(const value of [3.5,2**32+3,-(2**32)+3])
    refuse(s=>{s.offsets=[0,value,6]},/offsets/)
  for(const value of [NaN,Infinity,10.5])refuse(s=>{s.positions[4]=value},/position/)
  for(const value of [NaN,-1e-6,.0051])refuse(s=>{s.radii[2]=value},/radius/)
  for(const value of [70000,-1,1.5])
    assert.throws(()=>encodeGroom({...synthetic([3]),group:[value]}),/groom group/,String(value))
})

test('decoding refuses a damaged header, any flag, length or data',()=>{
  const bytes=encodeGroom(synthetic([3,3]))
  const refuse=(offset,value,message,type='setUint32')=>{
    const copy=bytes.slice()
    new DataView(copy.buffer)[type](offset,value,true)
    assert.throws(()=>decodeGroom(copy),message)
  }
  refuse(0,0,/groom file/)
  refuse(4,2,/version/)
  refuse(8,0,/strand count/)
  refuse(8,200001,/strand count/)
  refuse(12,1<<22,/point count/)
  for(const flags of [1,2,0x80000000])refuse(16,flags,/flags/)
  refuse(20,1,/offsets/)
  refuse(24,1,/two points/)
  refuse(32,NaN,/position/,'setFloat32')
  refuse(32+12*6,.006,/radius/,'setFloat32')
  assert.throws(()=>decodeGroom(bytes.subarray(0,bytes.length-1)),/length/)
  assert.throws(()=>decodeGroom(new Uint8Array([...bytes,0])),/length/)
  assert.throws(()=>decodeGroom(bytes.subarray(0,12)),/groom file/)
})

test('the order holds every segment once, far bins first and stable, past 2^20 points',()=>{
  const groom=decoded(Array.from({length:65600},()=>16))
  assert.ok(groom.points>1<<20)
  const order=groomOrder(groom),out=new Uint32Array(groom.segments)
  const axis=[.36,-.48,.8]
  order.sort(...axis,out)
  const strand=new Uint32Array(groom.points)
  for(let s=0;s<groom.strands;s++)strand.fill(s,groom.offsets[s],groom.offsets[s+1])
  const p=groom.positions
  const depth=Float32Array.from({length:groom.points},(_,i)=>axis[0]*p[3*i]+axis[1]*p[3*i+1]+axis[2]*p[3*i+2])
  const source=order.segments,keys=Float64Array.from(source,i=>depth[i]+depth[i+1])
  let low=Infinity,high=-Infinity
  for(const key of keys){low=Math.min(low,key);high=Math.max(high,key)}
  const bin=Uint16Array.from(keys,key=>(key-low)*((orderBins-1)/(high-low)))
  const expected=Array.from(source.keys()).sort((a,b)=>bin[a]-bin[b]||a-b)
  assert.ok(out.every((point,i)=>point===source[expected[i]]))
  const seen=new Uint8Array(groom.points)
  for(const point of out){
    seen[point]++
    assert.ok(strand[point]===strand[point+1])
  }
  assert.equal(seen.reduce((a,b)=>a+b,0),groom.segments)
  assert.ok(source.every(point=>seen[point]===1))
})

test('a flat depth range keeps the source order',()=>{
  const groom=decoded([4,3]),order=groomOrder(groom)
  assert.deepEqual(order.sort(0,0,0,new Uint32Array(5)),Uint32Array.of(0,1,2,4,5))
})

test('density follows the diameter, follows segment length and limits the peak',()=>{
  const mass=({data})=>data.reduce((a,b)=>a+b,0)
  const thin=groomDensity(decoded([5,9],{radius:.00001})),thick=groomDensity(decoded([5,9],{radius:.00002}))
  assert.equal(thin.gain,1)
  assert.ok(Math.abs(mass(thick)/mass(thin)-2)<1e-4)
  // One 80 mm strand, split unevenly, holds length * diameter / cell^2.
  const positions=Float32Array.of(0,1.6,0,.001,1.6,0,.05,1.6,0,.08,1.6,0)
  const line={strands:1,offsets:Uint32Array.of(0,4),positions,radii:new Float32Array(4).fill(.0001)}
  const field=groomDensity(line)
  assert.ok(Math.abs(mass(field)-.08*.0002*field.scale**2)<1e-4)
  assert.ok(Math.min(field.w,field.h,field.l)>=32)
  const dense=groomDensity(decoded(Array.from({length:4000},()=>6),{radius:.001}))
  assert.ok(dense.gain<1)
  const occupied=dense.data.filter(v=>v>0).sort()
  assert.ok(Math.abs(occupied[Math.floor(.95*(occupied.length-1))]-.9)<1e-5)
  assert.equal(bakeStrandLight(dense).length,4*dense.data.length)
})

test('the shared light text leaves the editor shader byte for byte the same',()=>{
  assert.equal(detailGLSL.length,9989)
  assert.equal(createHash('sha256').update(detailGLSL).digest('hex'),
    '7b4a5428d67eec132ede3b01fc59b62017c4f4f69d3bb63ad534b3514a98808b')
  assert.ok(fiberLightGLSL.startsWith('float density(vec3 q){'))
  assert.ok(fiberLightGLSL.endsWith('(rgb-vec3(y))*gain);\n}'))
  assert.ok(detailGLSL.includes(fiberLightGLSL))
})

test('the textures hold the source points bit for bit, with arc, strand and seed',t=>{
  const groom=decoded([2,textureWidth,3]),view=groomView(groom)
  t.after(view.dispose)
  const u=view.mesh.material.uniforms
  const points=u.strandPoints.value.image,meta=u.strandMeta.value.image.data
  assert.deepEqual([points.width,points.height],[textureWidth,2])
  for(let p=0;p<groom.points;p++){
    for(let d=0;d<3;d++)assert.ok(Object.is(points.data[4*p+d],groom.positions[3*p+d]))
    assert.equal(points.data[4*p+3],groom.radii[p])
  }
  assert.equal(meta[0],0)
  assert.equal(meta[1],0)
  assert.equal(meta[2*2+1],1)
  assert.equal(u.strandInfo.value.image.data[0],meta[2])
  for(let s=0;s<3;s++)assert.equal(u.strandInfo.value.image.data[4*s+1],Math.fround(strandSeed(s)))
  assert.equal(u.segmentOrder.value.image.data.length,2*textureWidth)
  assert.equal(view.mesh.geometry.instanceCount,groom.segments)
  assert.equal(view.mesh.geometry.boundingBox.min.y,groom.positions.reduce((m,v,i)=>i%3===1?Math.min(m,v):m,Infinity))
  assert.equal(view.mesh.visible,false)
  assert.equal(view.mesh.userData.portraitPreview,true)
})

test('the strands are lit by the editor fiber light with fixed finish',t=>{
  const view=groomView(decoded([3]))
  t.after(view.dispose)
  const {material}=view.mesh,u=material.uniforms,shader=material.vertexShader
  assert.equal(material.lights,true)
  assert.ok(shader.includes(fiberLightGLSL))
  // Each input of the light is declared before it.
  const before=shader.slice(0,shader.indexOf(fiberLightGLSL))
  for(const name of ['extinction','rootLengths','gridOrigin','rootDye','tint','accent','finish','chromaResponse',
    'gridScale','shadowDepth','rootFeather','strand','accentWeight','hairGrowth','hairPigment'])
    assert.match(before,new RegExp('\\b'+name+'\\b'),name)
  assert.match(shader,/fiberColor=shadeFiber\(point\.xyz,T,n,n,V,/)
  const close=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-9,a+' '+b))
  close([...u.finish.value],[0,.45,.32,.375])
  close([...u.chromaResponse.value],[0,1])
  close([u.shadowDepth.value,u.rootFeather.value],[.65,.014])
  assert.deepEqual([u.rootLengths.value.image.width,u.rootLengths.value.image.data[0]],[1,0])
})

test('hair color, clay and thickness choose the tint and width',t=>{
  const view=groomView(decoded([3]))
  t.after(view.dispose)
  const u=view.mesh.material.uniforms,color=hex=>new T.Color(hex).getHex()
  view.update(look)
  assert.deepEqual([u.tint.value.getHex(),u.widthScale.value],[color('#523120'),1])
  view.update(look,{width:150})
  assert.equal(u.widthScale.value,1.5)
  for(const shade of ['clay','rig']){
    view.update({...look,shade})
    assert.equal(u.tint.value.getHex(),color('#aaa8ae'),shade)
  }
})

test('degenerate strands produce no NaN',t=>{
  // A zero chord, a full reversal and a strand of zero length.
  const source={offsets:Uint32Array.of(0,3,6,8),group:new Uint16Array(3),radii:new Float32Array(8),
    positions:Float32Array.of(0,1.6,0, 0,1.6,0, 0,1.61,0,  .01,1.6,0, .01,1.61,0, .01,1.6,0,  .02,1.6,0, .02,1.6,0)}
  const groom=decodeGroom(encodeGroom(source)),view=groomView(groom)
  t.after(view.dispose)
  const u=view.mesh.material.uniforms
  for(const key of ['strandPoints','strandMeta','strandInfo'])assert.ok(u[key].value.image.data.every(Number.isFinite),key)
  assert.ok(groomDensity(groom).data.every(Number.isFinite))
  assert.equal(view.stats.gain,1)
  // The shader divides by the length only when there is one.
  assert.match(view.mesh.material.vertexShader,/info\.x>0\.\?meta\.x\/info\.x:0\./)
  const point={...source,positions:new Float32Array(24)}
  const flat=groomDensity(decodeGroom(encodeGroom(point)))
  assert.ok(flat.data.every(v=>v===0))
  assert.equal(flat.gain,1)
})

const renderer={getCurrentViewport:v=>v.set(0,0,800,600),shadowMap:{enabled:true},capabilities:{maxTextures:16}}
function camera(x,z){
  const c=new T.PerspectiveCamera()
  c.position.set(x,1.65,z)
  c.lookAt(0,1.65,0)
  c.updateMatrixWorld()
  return c
}

test('the view sorts again only when the view axis turns',t=>{
  const view=groomView(decoded([2,5,26]))
  t.after(view.dispose)
  const texture=view.mesh.material.uniforms.segmentOrder.value
  const draw=c=>view.mesh.onBeforeRender(renderer,null,c)
  draw(camera(0,1))
  const version=texture.version
  assert.equal(view.mesh.material.uniforms.viewportHeight.value,600)
  draw(camera(0,2))
  assert.equal(texture.version,version)
  draw(camera(1,0))
  assert.equal(texture.version,version+1)
  const expected=groomOrder(view.groom).sort(1,0,0,new Uint32Array(view.stats.segments))
  assert.deepEqual(texture.image.data.slice(0,view.stats.segments),expected)
})

test('shadow receivers borrow the volume of imported hair',t=>{
  const view=groomView(decoded([4,8])),group=new T.Group(),studio={view}
  const body=new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial())
  body.receiveShadow=true
  group.add(view.mesh,body)
  view.mesh.visible=true
  const shadows=createStrandShadows(group,studio)
  t.after(()=>{shadows.dispose();view.dispose();body.material.dispose()})
  const compile=()=>{
    group.updateMatrixWorld()
    shadows.prepare(renderer,camera(0,1))
    const shader={...T.ShaderLib.standard,uniforms:{}}
    body.material.onBeforeCompile(shader,renderer)
    shadows.restore()
    return shader.uniforms
  }
  assert.equal(compile().strandDensity.value,view.mesh.material.uniforms.extinction.value)
  // Hidden or released strands cast nothing.
  view.mesh.visible=false
  const source=body.material
  group.updateMatrixWorld()
  shadows.prepare(renderer,camera(0,1))
  assert.equal(body.material,source)
})

test('the slot attaches, shows, replaces and disposes',t=>{
  const parent=new T.Group(),grooms=importedGrooms(parent)
  const bytes=encodeGroom(synthetic([3,4]))
  assert.throws(()=>grooms.attach('brows','a',bytes),/slot/)
  grooms.attach('hair','a',bytes)
  const hair=grooms.view('hair')
  assert.equal(hair.mesh.visible,false)
  assert.deepEqual([grooms.has('hair'),grooms.id('hair')],[true,'a'])
  grooms.update({...look,grooms:{hair:{width:200}}},{hair:true})
  assert.equal(hair.mesh.visible,true)
  assert.equal(hair.mesh.material.uniforms.widthScale.value,2)
  grooms.update(look,{hair:false})
  assert.equal(hair.mesh.visible,false)
  assert.throws(()=>grooms.attach('hair','c',bytes.subarray(1)),/groom/)
  assert.equal(grooms.view('hair'),hair)
  assert.equal(hair.suspended,false)
  let released=0
  hair.mesh.material.uniforms.strandPoints.value.addEventListener('dispose',()=>released++)
  grooms.attach('hair','c',bytes)
  assert.deepEqual([released,hair.suspended,hair.mesh.parent,grooms.id('hair')],[1,true,null,'c'])
  grooms.attach('hair',undefined,null)
  assert.equal(grooms.has('hair'),false)
  grooms.attach('hair','d',bytes)
  const last=grooms.view('hair')
  grooms.dispose()
  assert.equal(last.suspended,true)
  assert.equal(parent.children.length,0)
})

// A flat skin under the synthetic strands, 2 mm between vertices.
function skin(){
  const side=20,reference=new Float32Array(3*side*side),triangles=[]
  for(let j=0;j<side;j++)for(let i=0;i<side;i++){
    reference.set([-.015+.002*i,1.679,.005+.002*j],3*(j*side+i))
    if(i+1<side&&j+1<side){
      const a=j*side+i
      triangles.push(a,a+side,a+1,a+1,a+side,a+side+1)
    }
  }
  const lifted=d=>reference.map((v,i)=>i%3===1?v+d:v)
  return {reference,lifted,body:{triangles:Uint32Array.from(triangles)}}
}
const still=new T.Matrix4()
const disposals=(...textures)=>{
  const counts=textures.map(()=>0)
  textures.forEach((texture,i)=>texture.addEventListener('dispose',()=>counts[i]++))
  return counts
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' '+b)

test('strands follow the skin in the portrait frame and hand back the source bytes',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.update(look,{hair:true})
  const view=grooms.view('hair'),u=view.mesh.material.uniforms
  const points=u.strandPoints.value,source=points.image.data.slice(),box=view.mesh.geometry.boundingBox
  const bottom=box.min.y,sorted=u.segmentOrder.value
  // Without a skin nothing moves.
  grooms.follow(lifted(.01),still,true)
  assert.equal(points.version,1)
  grooms.setSkin('s',reference)
  grooms.follow(reference,still,true)
  assert.equal(points.version,1)
  view.mesh.onBeforeRender(renderer,null,camera(0,1))
  const order=sorted.version
  // The live skin comes in figure space, under the portrait group's matrix.
  const matrix=new T.Matrix4().makeRotationY(.3).setPosition(.1,.2,.3),world=lifted(.001)
  const v=new T.Vector3()
  for(let i=0;i<world.length;i+=3)v.fromArray(world,i).applyMatrix4(matrix).toArray(world,i)
  grooms.follow(world,matrix,true)
  for(let p=0;p<view.groom.points;p++){
    near(points.image.data[4*p],source[4*p])
    near(points.image.data[4*p+1],source[4*p+1]+.001)
    assert.equal(points.image.data[4*p+3],source[4*p+3])
  }
  assert.equal(view.groom.positions[1],source[1])
  near(box.min.y,bottom+.001)
  near(view.mesh.geometry.boundingSphere.center.y,(box.min.y+box.max.y)/2)
  // The same camera sorts again.
  view.mesh.onBeforeRender(renderer,null,camera(0,1))
  assert.equal(sorted.version,order+1)
  grooms.follow(reference,still,true)
  assert.deepEqual(new Uint8Array(points.image.data.buffer),new Uint8Array(source.buffer))
  assert.deepEqual(view.positions,view.groom.positions)
})

test('a hair volume waits for a settled shape, and each shape has its own texture',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  grooms.update(look,{hair:true})
  const u=grooms.view('hair').mesh.material.uniforms
  const first=u.extinction.value,origin=u.gridOrigin.value.y,freed=disposals(first)
  grooms.follow(lifted(.001),still)
  assert.equal(u.extinction.value,first)
  // The release of a drag moves nothing, and builds what was put off.
  grooms.follow(lifted(.001),still,true)
  const second=u.extinction.value,dropped=disposals(second)
  assert.notEqual(second,first)
  near(u.gridOrigin.value.y,origin+.001)
  grooms.follow(lifted(.001),still,true)
  assert.equal(u.extinction.value,second)
  // A playback frame keeps the last volume.
  grooms.follow(lifted(.002),still)
  assert.equal(u.extinction.value,second)
  grooms.follow(lifted(.002),still,true)
  const third=u.extinction.value,last=disposals(third)
  assert.notEqual(third,second)
  assert.deepEqual([freed[0],dropped[0]],[0,1])
  grooms.follow(reference,still,true)
  assert.equal(u.extinction.value,first)
  assert.equal(u.gridOrigin.value.y,origin)
  assert.deepEqual([freed[0],last[0]],[0,1])
  grooms.follow(lifted(.001),still,true)
  const held=disposals(u.extinction.value)
  grooms.dispose()
  assert.deepEqual([freed[0],held[0]],[1,1])
})

test('the bounds wait for a settled shape and return with the source',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  grooms.update(look,{hair:true})
  const {boundingBox:box,boundingSphere:sphere}=grooms.view('hair').mesh.geometry,bottom=box.min.y
  grooms.follow(lifted(.001),still)
  assert.equal(box.min.y,bottom)
  grooms.follow(lifted(.001),still,true)
  near(box.min.y,bottom+.001)
  near(sphere.center.y,(box.min.y+box.max.y)/2)
  grooms.follow(lifted(.002),still)
  near(box.min.y,bottom+.001)
  grooms.follow(reference,still,true)
  assert.equal(box.min.y,bottom)
  // Another skin puts the source back at once, also from a shape never settled.
  grooms.follow(lifted(.001),still,true)
  grooms.follow(lifted(.002),still)
  grooms.setSkin('t',lifted(.001))
  assert.equal(box.min.y,bottom)
})

test('a new hair color changes the tint and loads nothing again',t=>{
  const grooms=importedGrooms(new T.Group())
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3])))
  grooms.update(look,{hair:true})
  const view=grooms.view('hair'),u=view.mesh.material.uniforms
  const points=u.strandPoints.value,volume=u.extinction.value,version=points.version
  grooms.update({...look,hairColor:'#ff0000'},{hair:true})
  assert.equal(u.tint.value.getHexString(),'ff0000')
  assert.equal(grooms.view('hair'),view)
  assert.deepEqual([u.strandPoints.value,u.extinction.value,points.version],[points,volume,version])
})

test('hidden strands catch up when shown, and another skin binds the same file anew',t=>{
  const {reference,lifted,body}=skin(),grooms=importedGrooms(new T.Group(),body)
  t.after(grooms.dispose)
  grooms.attach('hair','a',encodeGroom(synthetic([3,4])))
  grooms.setSkin('s',reference)
  const view=grooms.view('hair'),u=view.mesh.material.uniforms,original=u.extinction.value
  const source=view.groom.positions[1],live=lifted(.001)
  grooms.update(look,{hair:false})
  grooms.follow(live,still,true)
  assert.equal(view.positions[1],source)
  grooms.update(look,{hair:true})
  grooms.follow(live,still,true)
  near(view.positions[1],source+.001)
  // A new skin returns the source shape, then binds to it.
  grooms.setSkin('other',lifted(-.001))
  assert.equal(view.positions[1],source)
  assert.equal(u.extinction.value,original)
  grooms.follow(live,still,true)
  near(view.positions[1],source+.002)
  grooms.setSkin(undefined,null)
  grooms.follow(live,still,true)
  assert.equal(view.positions[1],source)
})
