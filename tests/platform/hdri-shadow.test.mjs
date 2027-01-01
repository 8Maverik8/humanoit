import test from 'node:test'
import assert from 'node:assert/strict'
import {DataTexture,RGBAFormat,FloatType,Matrix3,Group,Mesh,BoxGeometry,MeshBasicMaterial,Box3,Vector3,Scene,InstancedBufferGeometry,Float32BufferAttribute} from 'three'
import {extractLightProbe,validLightProbe,groundLightSamples,shadowQuality} from '../../src/studio/hdr-light-probe.js'
import {groundShadowCasters,projectedGroundPoint,groundShadowProjectionSample,stableShadowBounds,createHDRIGroundShadow} from '../../src/studio/hdri-ground-shadow.js'
import {panoramaSampleMatrix,groundedLightPosition,projectGroundRay} from '../../src/studio/ground-projection.js'
import {createFloor} from '../../src/studio/floor.js'
import {checkedBackground,checkedCalibration} from '../../src/studio/background-settings.js'
import {embedHdrScene,readEmbeddedHdrScene,hdrPixelDigest,verifiedEmbeddedLightProbe,embeddedCalibration} from '../../src/studio/hdr-scene-metadata.js'
import {cachedLightProbe,rememberLightProbe,generateLightProbe} from '../../src/studio/hdr-light-probe-cache.js'
import {createHash} from 'node:crypto'

function image({w=64,h=32,flipY=false,at=[32,24],rgb=[1000,1000,1000],ambient=0}={}){
  const data=new Float32Array(w*h*4)
  for(let i=0;i<w*h;i++){
    data.set([ambient,ambient,ambient,1],4*i)
  }
  if(at)data.set([...rgb,1],(at[1]*w+at[0])*4)
  const texture=new DataTexture(data,w,h,RGBAFormat,FloatType)
  texture.flipY=flipY
  return texture
}
const near=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`)
test('a single bright pixel produces one light at all quality levels',()=>{
  const t=image({rgb:[0,0,1000]})
  const probe=extractLightProbe(t)
  assert.ok(validLightProbe(probe))
  near(probe.regions[0].reduce((n,l)=>n+l[0],0),1)
  assert.equal(probe.regions.length,1)
  for(const {samples:count} of Object.values(shadowQuality).filter(q=>q.samples)){
    const lights=groundLightSamples(probe,count,new Matrix3())
    assert.equal(lights.length,1)
    near(lights.reduce((n,l)=>n+l.weight,0),1)
    for(const l of lights){
      assert.ok(l.direction[0]>.5&&l.direction[1]>.5)
      assert.ok(l.spread<.002)
    }
  }
  t.dispose()
})
test('sampler respects texture flipY, world yaw and irradiance weighting',()=>{
  const a=image(),b=image({flipY:true})
  const probe=extractLightProbe(a)
  const zero=groundLightSamples(probe,64,panoramaSampleMatrix({}))
  const rotate=groundLightSamples(probe,64,panoramaSampleMatrix({rotation:90}))
  assert.ok(zero[0].direction[0]>.5)
  near(rotate[0].direction[1],zero[0].direction[1])
  near(rotate[0].direction[2],-zero[0].direction[0])
  assert.deepEqual(groundLightSamples(extractLightProbe(b),64),[])
  const dark=image({at:null})
  assert.deepEqual(groundLightSamples(extractLightProbe(dark),64),[])
  for(const t of [a,b,dark])t.dispose()
})
test('uniform environment never creates artificial directional shadows',()=>{
  const t=image({at:null,ambient:1}),probe=extractLightProbe(t)
  assert.ok(validLightProbe(probe))
  assert.deepEqual(groundLightSamples(probe,64),[])
  assert.equal(validLightProbe({...probe,version:1}),false)
  assert.equal(validLightProbe({...probe,ambient:[[1,50,0,0]]}),false)
  t.dispose()
})
test('opposite bright openings remain distinct; diffuse fill is not renormalized away',()=>{
  const t=image({at:null,ambient:1,w:128,h:64})
  const {data,width:w}=t.image
  for(let y=34;y<40;y++)for(let x=0;x<8;x++){
    for(const xx of [(x+w-4)%w,60+x])data.set([60,60,60,1],4*(y*w+xx))
  }
  const probe=extractLightProbe(t)
  assert.ok(validLightProbe(probe))
  assert.equal(probe.regions.length,2,'panorama seam must not split a source')
  const samples=groundLightSamples(probe,4)
  assert.equal(samples.length,2)
  assert.deepEqual(groundLightSamples(probe,64),samples)
  assert.ok(samples[0].direction[0]*samples[1].direction[0]<-.7)
  const total=samples.reduce((n,l)=>n+l.weight,0)
  assert.ok(total>.15&&total<.85,'ambient must retain part of ground light: '+total)
  near(samples[0].weight,samples[1].weight,1e-5)
  near(samples[0].direction[1],samples[1].direction[1])
  assert.ok(samples.every(l=>l.spread>.02))
  const yaw=groundLightSamples(probe,4,panoramaSampleMatrix({rotation:90}))
  near(yaw[0].direction[2],-samples[0].direction[0])
  t.dispose()
})
test('quality limits preserve absolute ground weights; omitted emitters remain fill',()=>{
  const t=image({at:null,ambient:.2,w:128,h:64})
  for(let k=0;k<12;k++)t.image.data.set([100,100,100,1],((42+k%2*6)*128+k*10)*4)
  const probe=extractLightProbe(t),low=groundLightSamples(probe,4),high=groundLightSamples(probe,16)
  assert.equal(low.length,4);assert.equal(high.length,12);assert.deepEqual(low,high.slice(0,4))
  t.dispose()
})
test('optional disk cache validates records and is bounded',t=>{
  let stored
  globalThis.localStorage={getItem:()=>stored,setItem:(_,value)=>{stored=value}}
  t.after(()=>delete globalThis.localStorage)
  const texture=image(),probe=extractLightProbe(texture);texture.dispose()
  for(let i=0;i<30;i++)rememberLightProbe(String(i),probe)
  assert.deepEqual(cachedLightProbe('29'),probe)
  assert.equal(cachedLightProbe('0'),null)
  assert.equal(JSON.parse(stored).length,24)
  stored='bad'
  assert.equal(cachedLightProbe('29'),null)
})
test('malformed worker replies and cancellation terminate extraction without detaching the source',async t=>{
  const texture=image(),bytes=texture.image.data.byteLength
  t.after(()=>texture.dispose())
  let worker,stops=0
  const makeWorker=()=>worker={terminate(){stops++},postMessage({pixels},transfer){
    assert.notEqual(pixels.buffer,texture.image.data.buffer)
    assert.deepEqual(transfer,[pixels.buffer])
  }}
  const failed=generateLightProbe(texture,{makeWorker})
  worker.onmessage({data:null})
  await assert.rejects(failed.promise,/Invalid HDR light probe/)
  const superseded=generateLightProbe(texture,{makeWorker})
  superseded.cancel()
  await assert.rejects(superseded.promise,{name:'AbortError'})
  assert.equal(stops,2)
  assert.equal(texture.image.data.byteLength,bytes)
})
test('projection uses actual ground height and world-space posed mesh transforms',()=>{
  assert.deepEqual(projectedGroundPoint([0,2,0],[.5,.5,0],0),[-2,0])
  assert.deepEqual(projectedGroundPoint([0,2,0],[.5,.5,0],1),[-1,0])
  const group=new Group(),mesh=new Mesh(new BoxGeometry(),new MeshBasicMaterial())
  mesh.castShadow=true;group.add(mesh);group.position.x=3;mesh.position.y=2
  const list=groundShadowCasters({group,mesh,geometry:mesh.geometry})
  assert.equal(list.length,1);assert.equal(list[0].matrix.elements[12],3);assert.equal(list[0].matrix.elements[13],2)
  mesh.visible=false;assert.equal(groundShadowCasters({group,mesh}).length,0)
  mesh.geometry.dispose();mesh.material.dispose()
})
test('GPU-deformed lock cards and instance templates never cast their undeformed silhouettes',()=>{
  const group=new Group(),material=new MeshBasicMaterial(),card=new BoxGeometry(),template=new InstancedBufferGeometry()
  const count=card.attributes.position.count
  card.setAttribute('lockId',new Float32BufferAttribute(new Float32Array(count),1))
  card.setAttribute('path',new Float32BufferAttribute(new Float32Array(count*4),4))
  template.setAttribute('position',card.attributes.position)
  for(const geometry of [card,template]){
    const mesh=new Mesh(geometry,material)
    mesh.castShadow=true;group.add(mesh)
  }
  assert.deepEqual(groundShadowCasters({group}),[])
  card.dispose();template.dispose();material.dispose()
})
test('finite dome emitters move with photographic X/Y/Z and preserve panorama direction',()=>{
  const direction=[.6,.8,0],settings={cameraHeightMeters:1.55,radiusMeters:8,groundOffsetMeters:0}
  const bounds=new Box3(new Vector3(-.3,0,-.3),new Vector3(.3,1.7,.3))
  const point=[0,1.6,0]
  function solve(offset){
    const calibration={...settings,...offset}
    const source=groundedLightPosition(direction,calibration)
    const origin=[0,2,0]
    const ray=source.clone().sub(new Vector3(...origin)).toArray()
    assert.ok(projectGroundRay(origin,ray,calibration).distanceTo(new Vector3(...direction))<1e-10)
    const sample=groundShadowProjectionSample({direction,position:source.toArray(),weight:.4,spread:.1},bounds)
    const cast=projectedGroundPoint(point,direction,calibration.groundOffsetMeters,sample.position,sample.minDenominator)
    near(sample.weight,.4)
    return cast
  }
  const base=solve({})
  near(base[0],-4.8*1.6/(1.55+6.4-1.6))
  near(base[1],0)
  assert.ok(solve({placementXMeters:2})[0]>base[0]+.4)
  assert.ok(solve({placementXMeters:5})[0]>0,'passing the emitter reverses the shadow')
  assert.ok(solve({placementYMeters:2})[1]>.4)
  assert.ok(solve({groundOffsetMeters:.5})[0]>base[0]+.4)
  const far=solve({radiusMeters:100})
  assert.ok(Math.abs(far[0]+1.2)<.03,'large dome approaches directional shadow')
})
test('clamped finite projection has finite, conservative bounds near shallow emitters',()=>{
  const bounds=new Box3(new Vector3(-.5,0,-.3),new Vector3(.5,1.8,.3))
  const direction=[1,0,0],position=[.4,1.1,.1],sample=groundShadowProjectionSample({direction,position},bounds)
  const cast=p=>projectedGroundPoint(p,direction,0,position,sample.minDenominator)
  const corners=[]
  for(const x of [-.5,.5])for(const y of [0,1.8])for(const z of [-.3,.3])corners.push(cast([x,y,z]))
  for(let i=0;i<=10;i++)for(let j=0;j<=10;j++)for(let k=0;k<=10;k++){
    const p=cast([-.5+i/10,1.8*j/10,-.3+.6*k/10])
    for(let dim=0;dim<2;dim++)assert.ok(p[dim]>=Math.min(...corners.map(c=>c[dim]))-1e-9&&p[dim]<=Math.max(...corners.map(c=>c[dim]))+1e-9)
  }
})
test('playback grid retains texel scale and origin for small pose changes, then grows or snaps without clipping',()=>{
  const resolution=512
  const initial=stableShadowBounds([-1,-2],[2,1],resolution)
  const small=stableShadowBounds([-1.02,-1.99],[2.03,1.01],resolution,initial)
  assert.deepEqual(small,initial)
  const translated=stableShadowBounds([.9,-2],[3.9,1],resolution,small)
  assert.deepEqual(translated.span,initial.span)
  for(let i=0;i<2;i++){
    const texel=translated.span[i]/resolution
    near((translated.lower[i]-initial.lower[i])/texel,Math.round((translated.lower[i]-initial.lower[i])/texel))
  }
  const large=stableShadowBounds([-5,-2],[5,1],resolution,translated)
  assert.ok(large.lower[0]<=-5&&large.lower[0]+large.span[0]>=5)
  const compact=stableShadowBounds([-1,-2],[2,1],resolution,large)
  assert.deepEqual(compact,initial,'a wide pose must not permanently reduce texel density')
  const reset=stableShadowBounds([-1,-2],[2,1],1024,large)
  assert.deepEqual(reset,stableShadowBounds([-1,-2],[2,1],1024))
})
test('playback texel density remains at least 80% of the tight static projection',()=>{
  for(const resolution of [256,512,1024,2048]){
    let last=null
    for(const extent of [3,20,3,3.1,2.9,1,1.005,8,2,.1,.01,3]){
      const lo=[-.4,-.7],hi=[lo[0]+extent,lo[1]+extent*.9+.05]
      const bounds=stableShadowBounds(lo,hi,resolution,last)
      for(let i=0;i<2;i++){
        assert.ok(bounds.lower[i]<=lo[i]+1e-10&&bounds.lower[i]+bounds.span[i]>=hi[i]-1e-10)
        assert.ok(bounds.span[i]<=Math.max(.01,hi[i]-lo[i])*1.25+1e-10)
      }
      last=bounds
    }
  }
})
test('renderer uses stable playback bounds, full selected resolution, and tight static bounds after pause',()=>{
  let target=null,draws=0
  const passSizes=[]
  const renderer={extensions:{has:()=>true},shadowMap:{enabled:true},autoClear:true,
    getRenderTarget:()=>target,setRenderTarget:t=>{target=t},getClearColor:c=>c.set(0),getClearAlpha:()=>0,setClearColor(){},clear(){},render(){draws++;passSizes.push([target.width,target.height])}}
  const shadow=createHDRIGroundShadow(renderer),geometry=new BoxGeometry(.5,1,.5),group=new Group()
  const mesh=new Mesh(geometry,new MeshBasicMaterial());mesh.castShadow=true;mesh.position.y=1;group.add(mesh)
  const figure={group,mesh,geometry},setup={samples:[{direction:[.6,.8,0],weight:1,spread:.1}],resolution:1024,ground:0,softness:0}
  try{
    const first=shadow.refresh(groundShadowCasters(figure),{...setup,stabilizeBounds:true})
    mesh.position.x+=.01
    const next=shadow.refresh(groundShadowCasters(figure),{...setup,stabilizeBounds:true})
    assert.equal(draws,4,'both pose frames use all source passes')
    assert.deepEqual(next.lower.toArray(),first.lower.toArray())
    assert.deepEqual(next.span.toArray(),first.span.toArray())
    assert.equal(next.texture.image.width,1024)
    assert.equal(next.texture.image.height,1024)
    const paused=shadow.refresh(groundShadowCasters(figure),setup)
    assert.ok(paused.span.x<first.span.x&&paused.span.y<first.span.y)
    for(const resolution of [256,512,2048,1024]){
      const options={...setup,resolution,stabilizeBounds:true}
      mesh.scale.x=10
      const wide=shadow.refresh(groundShadowCasters(figure),options)
      mesh.scale.x=1
      const changed=shadow.refresh(groundShadowCasters(figure),options)
      assert.equal(changed.texture.image.width,resolution)
      assert.equal(changed.texture.image.height,resolution)
      assert.deepEqual(passSizes.slice(-4),Array.from({length:4},()=>[resolution,resolution]))
      assert.ok(changed.span.x<wide.span.x*.5)
      assert.ok(changed.span.x<=paused.span.x*1.25)
    }
    // A garment or partial body preview can have GPU position updates but
    // a stale boundingBox inherited from its rest pose.
    geometry.computeBoundingBox()
    const position=geometry.attributes.position
    for(let i=0;i<position.count;i++)position.setX(i,position.getX(i)+2)
    position.needsUpdate=true
    const deformed=shadow.refresh(groundShadowCasters(figure),{...setup,stabilizeBounds:true})
    assert.ok(deformed.lower.x>paused.lower.x+1.5)
    assert.ok(deformed.lower.x+deformed.span.x>2.25)
    shadow.resetBounds()
  }finally{shadow.dispose();geometry.dispose();mesh.material.dispose()}
})
test('photographic contact mask uses calibrated ground height and restores studio ground',()=>{
  const heights=[]
  let target=null
  const renderer={getRenderTarget:()=>target,setRenderTarget:t=>{target=t},getClearColor:c=>c.set(0),getClearAlpha:()=>0,setClearColor(){},render:s=>{if(s.isScene)heights.push(s.position.y)}}
  const floor=createFloor(renderer,new Scene())
  const geometry=new BoxGeometry(1,1,1)
  try{
    for(const level of [-.4,.3,0,undefined]){
      heights.length=0;floor.refresh(geometry,undefined,undefined,level)
      near(floor.floor.position.y,(level??0)-.0015)
      near(heights[0],-(level??0))
    }
  }finally{floor.destroy();geometry.dispose()}
})
const fixture=()=>new Uint8Array([...new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n'),...Array(8).fill([128,64,32,129]).flat()])
const asset=raw=>({id:createHash('sha256').update(raw).digest('hex'),name:'synthetic.hdr',format:'hdr',size:raw.length,width:4,height:2})
test('optional HDR header shadow extension round trips without changing RGBE bytes; stale pixel digest cannot seed cache',async()=>{
  const raw=fixture(),a=asset(raw)
  const settings=checkedBackground({id:a.id,mode:'panorama',lighting:true,projection:'grounded',hdriShadowQuality:'high',hdriShadowResolution:2048,hdriShadowStrength:77,hdriShadowSoftness:160},a)
  const record=checkedCalibration({version:3,id:a.id,settings},a)
  const texture=image(),probe=extractLightProbe(texture);texture.dispose()
  const pixelDigest=await hdrPixelDigest(raw)
  const out=embedHdrScene(raw,a,record,{...probe,pixelDigest}),b=asset(out)
  assert.deepEqual(out.slice(-32),raw.slice(-32))
  assert.equal(await hdrPixelDigest(out),pixelDigest)
  assert.deepEqual(await verifiedEmbeddedLightProbe(out),probe)
  const stored=readEmbeddedHdrScene(out)
  assert.equal(stored.settings.hdriShadowQuality,'high')
  assert.equal(stored.settings.hdriShadowSoftness,160)
  assert.equal(stored.settings.hdriShadowResolution,2048)
  assert.equal(embeddedCalibration(stored,b).settings.hdriShadowStrength,77)
  assert.deepEqual(embedHdrScene(out,b,embeddedCalibration(stored,b)),out)
  const changed=out.slice();changed[changed.length-1]^=1
  assert.equal(await verifiedEmbeddedLightProbe(changed),null)
  assert.equal(readEmbeddedHdrScene(changed).settings.hdriShadowQuality,'high')
  assert.throws(()=>checkedBackground({...settings,hdriShadowQuality:'invented'},a),/quality/)
  assert.throws(()=>checkedBackground({...settings,hdriShadowStrength:101},a),/Strength/)
  // Missing quality uses Medium; explicit Off remains authoritative.
  assert.equal(checkedBackground({id:a.id,mode:'panorama'},a).hdriShadowQuality,'medium')
  assert.equal(checkedBackground({id:a.id,mode:'panorama',hdriShadowQuality:'off'},a).hdriShadowQuality,'off')
  assert.equal(checkedBackground({id:a.id,mode:'panorama'},a).hdriShadowResolution,1024)
  for(const hdriShadowResolution of [0,1023,4096,-1,'1024',NaN])
    assert.throws(()=>checkedBackground({...settings,hdriShadowResolution},a),/shadow resolution/)
  // Recreate a pre-resolution V2 HDR block without changing the pixels or probe.
  const header=new TextDecoder().decode(out.subarray(0,out.length-32))
  const block=header.match(/# HUMANOIT_HDR_SHADOW_BEGIN\n([\s\S]*?)# HUMANOIT_HDR_SHADOW_END\n/)[0]
  const payload=JSON.parse(atob([...block.matchAll(/# HUMANOIT_HDR_SHADOW_DATA ([A-Za-z0-9+/=]+)/g)].map(m=>m[1]).join('')))
  assert.equal(payload.resolution,2048)
  assert.equal(Object.hasOwn(payload.settings,'hdriShadowResolution'),false,'legacy readers must still accept the settings')
  delete payload.resolution
  const data=btoa(JSON.stringify(payload)).match(/.{1,96}/g).map(part=>'# HUMANOIT_HDR_SHADOW_DATA '+part)
  const legacyHeader=header.replace(block,['# HUMANOIT_HDR_SHADOW_BEGIN',...data,'# HUMANOIT_HDR_SHADOW_END',''].join('\n'))
  const legacy=new Uint8Array([...new TextEncoder().encode(legacyHeader),...out.slice(-32)])
  const migrated=readEmbeddedHdrScene(legacy)
  assert.equal(migrated.settings.hdriShadowResolution,1024)
  assert.equal(migrated.settings.hdriShadowQuality,'high')
  assert.equal(migrated.settings.hdriShadowSoftness,160)
  assert.deepEqual(await verifiedEmbeddedLightProbe(legacy),probe)
})

test('portable HDR explicitly saves Medium and Off, even with no cached probe',()=>{
  const raw=fixture(),a=asset(raw)
  for(const [quality,resolution] of [['medium',2048],['off',256]]){
    const settings=checkedBackground({id:a.id,mode:'panorama',projection:'grounded',lighting:true,hdriShadowQuality:quality,hdriShadowResolution:resolution},a)
    const record=checkedCalibration({version:3,id:a.id,settings},a)
    const out=embedHdrScene(raw,a,record),b=asset(out)
    assert.equal(readEmbeddedHdrScene(out).settings.hdriShadowQuality,quality)
    const stored=embeddedCalibration(readEmbeddedHdrScene(out),b).settings
    assert.equal(stored.hdriShadowQuality,quality)
    assert.equal(stored.hdriShadowResolution,resolution)
    assert.deepEqual(out.slice(-32),raw.slice(-32))
  }
})
test('an oversized optional probe cannot block calibrated HDR export',async()=>{
  const raw=fixture(),a=asset(raw)
  const settings=checkedBackground({id:a.id,mode:'panorama',projection:'grounded',lighting:true,hdriShadowQuality:'high'},a)
  const record=checkedCalibration({version:3,id:a.id,settings},a)
  const row=[1/256,Math.PI/10000,Math.E/10000,Math.SQRT2/10000]
  const probe={version:2,regions:Array.from({length:64},()=>[row,row]),ambient:Array(128).fill(row),pixelDigest:await hdrPixelDigest(raw)}
  assert.ok(validLightProbe(probe))
  assert.ok(JSON.stringify(probe).length>16384)
  const result=embedHdrScene(raw,a,record,probe)
  assert.deepEqual(result,embedHdrScene(raw,a,record))
  assert.equal(await verifiedEmbeddedLightProbe(result),null)
  assert.equal(readEmbeddedHdrScene(result).settings.hdriShadowQuality,'high')
  assert.deepEqual(result.slice(-32),raw.slice(-32))
})
