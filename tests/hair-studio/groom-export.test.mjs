import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {build} from 'esbuild'
import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {facialHairExport,writeFiberMorphs} from '../../src/studio/fiber-export.js'
import {pickStrands,portableGrooms} from '../../src/hair-studio/groom/export.js'
import {encodeGroom,decodeGroom} from '../../src/hair-studio/groom/format.js'
import {groomView,strandSeed} from '../../src/hair-studio/groom/render.js'
import {shapeGroom} from '../../src/hair-studio/groom/shape.js'
import {optimizeGameScene} from '../../src/rig/optimize.js'
import {gameRigProfiles,reduceGameRig} from '../../src/rig/game.js'
import {attachFaceHair} from '../../src/rig/face-attachments.js'
import {HEAD} from '../../src/head/archive.js'

globalThis.FileReader??=class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}
  async readAsDataURL(blob){this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onloadend()}
}

// A flat square of skin with a blink which tilts it and a shift which moves it.
function facialScene(mode,layer){
  const body={baseIndex:[0,1,2,3],indices:[0,1,2,0,2,3],tileUV:[0,0,.5,0,.5,1,0,1]}
  const skin=new T.BufferGeometry()
  skin.setIndex(body.indices)
  skin.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.008,0,0,.008,.008,0,0,.008,0],3))
  skin.setAttribute('uv',new T.Float32BufferAttribute(body.tileUV,2))
  skin.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,2,0,0,0,3,0,0,0],4))
  skin.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4))
  skin.morphAttributes.position=[['blink',[0,0,0,0,0,.002,0,0,.002,0,0,0]],['shift',[0,1e-5,0,0,1e-5,0,0,1e-5,0,0,1e-5,0]]]
    .map(([name,values])=>Object.assign(new T.Float32BufferAttribute(values,3),{name}))
  const positions=[],colors=[],normals=[],uv=[],indices=[],roots=[],points=[],widths=[]
  for(let i=0;i<7;i++){
    const y=(i+1)*.001,height=i===1?.0015:i===6?.0018:.00001
    roots.push({id:i,guide:i===3,j:0,k:6,l:9,u:1/16,v:y/.008-1/16})
    for(let k=0;k<2;k++){
      const x=.0005+.002*k,z=k*height,r=.00005-.00003*k
      points.push(x,y,z)
      widths.push(2*r)
      positions.push(x,y-r,z,x,y+r,z)
      colors.push(i/8,0,k,1,i/8,0,k,1)
      normals.push(0,0,1,0,0,1)
      uv.push(0,k,1,k)
    }
    indices.push(...[0,1,2,2,1,3].map(k=>4*i+k))
  }
  const geometry=new T.BufferGeometry()
  geometry.setIndex(indices)
  for(const [key,array,size] of [['position',positions,3],['normal',normals,3],['color',colors,4],['uv',uv,2]])
    geometry.setAttribute(key,new T.Float32BufferAttribute(array,size))
  const source=new T.Mesh(geometry,new T.MeshStandardMaterial())
  source.name='Facial '+layer
  source.userData.faceFibers={layer,segments:1,verticesPerStrand:4,roots,points,widths,colors:new Float32Array(21)}
  const bones=body.baseIndex.map((_,i)=>Object.assign(new T.Bone(),{name:'joint'+i}))
  const out=new T.Group()
  out.add(...bones)
  out.updateMatrixWorld(true)
  const plan=facialHairExport({faceFidelity:true,fiberOutput:mode},body,skin,new T.Skeleton(bones),'posed')
  out.add(plan.collect(source,new T.Matrix4()))
  return {out,manifest:plan.manifest}
}

async function glbBytes(out){
  const exporter=new GLTFExporter()
  exporter.register(writer=>({writeMesh(mesh,definition){writeFiberMorphs(writer,mesh,definition)}}))
  return new Uint8Array(await exporter.parseAsync(out,{binary:true,trs:true}))
}

// Taken from fiber-export.js before imported strands could be exported.
test('native facial hair exports the same bytes as before',async()=>{
  const hash=createHash('sha256')
  for(const [mode,layer] of [['strands','brows'],['hybrid','brows'],['strands','lashes'],['strands','beard']]){
    const {out,manifest}=facialScene(mode,layer)
    hash.update(await glbBytes(out))
    hash.update(JSON.stringify(manifest))
  }
  assert.equal(hash.digest('hex'),'778f23049e84100003c1b24fdfbadfcc16ddefe481f454e03fd618b04176c5ce')
})

// Flat skin in the XY plane, facing +Z. Each island is [x0,x1,y0,y1,u0,u1],
// split into cells of about 5 mm. Its two joints trade weight across X.
function skinPatch(islands,{head=()=>true,morphs={}}={}){
  const positions=[],uv=[],joints=[],weights=[],indices=[],baseIndex=[]
  islands.forEach(([x0,x1,y0,y1,u0,u1],island)=>{
    const nx=Math.max(1,Math.round((x1-x0)/.005)),ny=Math.max(1,Math.round((y1-y0)/.005)),first=positions.length/3
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const v=positions.length/3,t=i/nx
      positions.push(x0+(x1-x0)*t,y0+(y1-y0)*j/ny,0)
      uv.push(u0+(u1-u0)*t,.1+.8*j/ny)
      joints.push(0,1,0,0)
      weights.push(1-t,t,0,0)
      baseIndex.push(head(island)?v:HEAD+v)
    }
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const a=first+j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1
      indices.push(a,b,c,b,d,c)
    }
  })
  const geometry=new T.BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('normal',new T.Float32BufferAttribute(positions.map((_,i)=>i%3===2?1:0),3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4))
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4))
  const targets=Object.entries(morphs).map(([name,move])=>{
    const data=new Float32Array(positions.length)
    for(let i=0;i<data.length;i+=3)data.set(move(positions[i],positions[i+1]),i)
    return Object.assign(new T.BufferAttribute(data,3),{name})
  })
  if(targets.length){
    geometry.morphAttributes.position=targets
    geometry.morphTargetsRelative=true
  }
  return {geometry,body:{baseIndex,indices}}
}

const square=(options)=>skinPatch([[-.05,.05,-.05,.05,0,1]],options)

// A groom view from polylines, drawn with the editor's own settings.
function strands(lines,{slot='hair',settings,colors,radius=.00004}={}){
  const offsets=[0],positions=[]
  for(const line of lines){
    for(const point of line)positions.push(...point)
    offsets.push(positions.length/3)
  }
  const bytes=encodeGroom({offsets,positions,radii:new Array(positions.length/3).fill(radius),
    group:new Array(lines.length).fill(0),colors})
  const view=groomView(decodeGroom(bytes))
  view.update({shade:'studio',hairColor:'#804020'},settings)
  view.mesh.visible=true
  return {slot,view}
}
// From a root on the skin, one centimetre along +Y just above it.
const tuft=(x,y)=>[[x,y,0],[x,y+.005,.001],[x,y+.01,.002]]
const tufts=(n,x0=-.02,x1=.02,y0=-.02,y1=.02)=>Array.from({length:n},(_,i)=>
  tuft(x0+(x1-x0)*((i*.618034)%1),y0+(y1-y0)*(i+.5)/n))

function rig(){
  const bones=[0,1].map(i=>Object.assign(new T.Bone(),{name:'joint'+i}))
  const root=new T.Group()
  root.add(...bones)
  root.updateMatrixWorld(true)
  return {root,skeleton:new T.Skeleton(bones)}
}
function portable(patch,sets,{skeleton=rig().skeleton,fit,matrix=new T.Matrix4()}={}){
  return portableGrooms(sets,{body:patch.body,geometry:patch.geometry,skeleton,fit,matrix})
}
const near=(actual,expected,tolerance=1e-6,message)=>
  assert.ok(Math.abs(actual-expected)<=tolerance,(message??'')+' '+actual+' '+expected)
const vertex=(mesh,i,name='position')=>new T.Vector3().fromBufferAttribute(mesh.geometry.attributes[name],i)

// The map alpha which a viewer would read above a skin point, or 0 where the
// density layer has no triangle.
function alphaAt(cap,x,y){
  const {index,attributes:{position,uv}}=cap.geometry,{data,width,height}=cap.material.map.image
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),p=new T.Vector3(x,y,0),w=a.clone()
  for(let i=0;i<index.count;i+=3){
    const ids=[0,1,2].map(k=>index.getX(i+k))
    ;[a,b,c].forEach((v,k)=>v.fromBufferAttribute(position,ids[k]).setZ(0))
    if(!T.Triangle.getBarycoord(p,a,b,c,w)||Math.min(w.x,w.y,w.z)<-1e-6)continue
    let u=0,v=0
    w.toArray().forEach((s,k)=>{u+=s*uv.getX(ids[k]);v+=s*uv.getY(ids[k])})
    const X=Math.min(width-1,Math.max(0,u*width|0)),Y=Math.min(height-1,Math.max(0,v*height|0))
    return data[4*(Y*width+X)+3]
  }
  return 0
}

test('the share of strands is even, repeatable and within its limit',()=>{
  const lines=Array.from({length:4000},(_,i)=>{
    const x=(i*.618034)%1,y=(i*.414214)%1
    return [[x,y,0],[x,y,.01]]
  })
  const groom={strands:lines.length,offsets:lines.map((_,i)=>2*i).concat(2*lines.length),positions:lines.flat(2)}
  const chosen=pickStrands(groom,400)
  assert.equal(chosen.length,400)
  assert.equal(new Set(chosen).size,400)
  assert.deepEqual(pickStrands(groom,400),chosen)
  for(const [sx,sy] of [[0,0],[0,1],[1,0],[1,1]]){
    const share=chosen.filter(i=>(lines[i][0][0]>=.5)===!!sx&&(lines[i][0][1]>=.5)===!!sy).length
    near(share,100,10,'quadrant')
  }
  assert.deepEqual([...pickStrands(groom,5000)],lines.map((_,i)=>i))
})

test('a ribbon starts at its root with the set width, color and skin normal',()=>{
  const patch=square(),root=[.01,-.01,0]
  const set=strands([tuft(root[0],root[1])],{settings:{width:200}})
  const [ribbon,cap]=portable(patch,[set])
  assert.deepEqual([ribbon.name,cap.name],['Imported hair','Imported hair density'])
  assert.deepEqual(ribbon.userData.faceHair,{imported:'hair'})
  const left=vertex(ribbon,0),right=vertex(ribbon,1)
  near(left.clone().add(right).multiplyScalar(.5).distanceTo(new T.Vector3(...root)),0,1e-8)
  near(left.distanceTo(right),2*.00004*2,1e-8)
  const {color,normal}=ribbon.geometry.attributes
  assert.ok(color.array instanceof Uint16Array&&color.normalized&&color.itemSize===4)
  const tint=new T.Color('#804020').multiplyScalar(.72+.56*strandSeed(0))
  ;[tint.r,tint.g,tint.b,1].forEach((v,d)=>near(color.getComponent(0,d),v,2e-5,'color'))
  for(let i=0;i<normal.count;i++)assert.deepEqual(vertex(ribbon,i,'normal').toArray(),[0,0,1])
  // Two segments, each drawn from both sides.
  const {index}=ribbon.geometry
  assert.ok(index.array instanceof Uint16Array)
  assert.equal(index.count,2*12)
  const facing=i=>new T.Triangle(...[0,1,2].map(k=>vertex(ribbon,index.getX(i+k)))).getNormal(new T.Vector3()).z
  assert.ok(facing(0)>0&&facing(6)<0)
  // OBJ keeps one side and has no density layer.
  const flat=portable(patch,[set],{skeleton:null})
  assert.equal(flat.length,1)
  assert.equal(flat[0].isSkinnedMesh,undefined)
  assert.equal(flat[0].geometry.index.count,2*6)
})

test('file colors are written in linear light',()=>{
  const set=strands([tuft(0,0)],{colors:[200,100,50,200,100,50,200,100,50]})
  const [ribbon]=portable(square(),[set])
  const expected=new T.Color().setRGB(200/255,100/255,50/255,T.SRGBColorSpace)
  ;[expected.r,expected.g,expected.b].forEach((v,d)=>near(ribbon.geometry.attributes.color.getComponent(0,d),v,2e-5))
})

test('a strand along the skin normal keeps a ribbon direction',()=>{
  const set=strands([[[0,0,0],[0,0,.004],[0,0,.008]]])
  const [ribbon]=portable(square(),[set])
  const side=i=>vertex(ribbon,2*i+1).sub(vertex(ribbon,2*i))
  for(let row=0;row<3;row++){
    near(side(row).length(),2*.00004,1e-8)
    near(side(row).normalize().dot(side(0).normalize()),1,1e-6)
  }
})

test('thinned sets widen, and long strands get segments within the budget',()=>{
  const rows=mesh=>mesh.geometry.attributes.position.count/2
  const patch=square()
  const few=portable(patch,[strands([tuft(0,0)],{slot:'lashes'})],{skeleton:null})[0]
  assert.equal(rows(few),5)
  // 90 mm of hair takes eight segments of at most 12 mm.
  const long=strands([[[0,-.045,0],[0,0,0],[0,.045,0]]])
  assert.equal(rows(portable(patch,[long],{skeleton:null})[0]),9)
  const many=strands(tufts(15000),{slot:'brows'})
  const [ribbons]=portable(patch,[many],{skeleton:null})
  assert.equal(ribbons.geometry.attributes.position.count,2*4*12000)
  assert.ok(ribbons.geometry.index.array instanceof Uint32Array)
  near(vertex(ribbons,0).distanceTo(vertex(ribbons,1)),2*.00004*Math.sqrt(15000/12000),1e-8)
  // 100 mm strands want nine segments, and a long set gets all of them.
  const budget=strands(Array.from({length:12000},()=>[[0,-.05,0],[0,.05,0]]))
  assert.equal(portable(patch,[budget],{skeleton:null})[0].geometry.attributes.position.count,2*10*12000)
})

// 73,000 strands of up to 6 mm, more than the usual widening can make up for.
const stubble=()=>strands(Array.from({length:73000},(_,i)=>{
  const x=-.04+.08*((i*.618034)%1),y=-.04+.08*(i+.5)/73000,z=.001+.005*((i*.414214)%1)
  return [[x,y,0],[x,y,z]]
}))

// The widening limit of a set which it reaches must not hide the difference.
test('a set with more or fewer strands than its file exports by the root of that share as wide',()=>{
  const {view}=stubble()
  const width=groom=>{
    const shaped=groomView(groom)
    shaped.update({shade:'studio',hairColor:'#804020'})
    const [mesh]=portable(square(),[{slot:'hair',view:shaped}])
    shaped.dispose()
    return vertex(mesh,0).distanceTo(vertex(mesh,1))
  }
  const plain=width(view.groom)
  near(plain,2*.00004*2.2,1e-7)
  for(const density of [50,200]){
    const groom=shapeGroom(view.groom,{density})
    assert.ok(Math.abs(groom.share-density/100)<.01)
    near(width(groom)/plain,Math.sqrt(groom.share),.002)
  }
})

test('a strand kept by thinning exports with the color of its source strand',()=>{
  const {view}=strands(tufts(40))
  // The root color of each ribbon, by the place of its root.
  const colors=groom=>{
    const shaped=groomView(groom)
    shaped.update({shade:'studio',hairColor:'#804020'})
    const [mesh]=portable(square(),[{slot:'hair',view:shaped}],{skeleton:null})
    shaped.dispose()
    const {position,color}=mesh.geometry.attributes,step=position.count/groom.strands
    return new Map(Array.from({length:groom.strands},(_,n)=>{
      const root=vertex(mesh,step*n).add(vertex(mesh,step*n+1)).multiplyScalar(.5)
      return [root.x.toFixed(5)+' '+root.y.toFixed(5),color.getX(step*n)]
    }))
  }
  const all=colors(view.groom),kept=colors(shapeGroom(view.groom,{density:50}))
  assert.equal(all.size,40)
  assert.ok(kept.size>=19&&kept.size<=21,String(kept.size))
  for(const [root,red] of kept)assert.equal(red,all.get(root),root)
})

// The hash was taken before long hair got its own limits.
test('a dense set of short strands exports the same bytes as before',()=>{
  const hash=createHash('sha256')
  for(const mesh of portable(square(),[stubble()])){
    const {attributes,index}=mesh.geometry
    for(const key of ['position','normal','color','uv','skinIndex','skinWeight'])
      if(attributes[key])hash.update(Buffer.from(attributes[key].array.buffer))
    hash.update(Buffer.from(index.array.buffer))
    if(mesh.material.map)hash.update(mesh.material.map.image.data)
  }
  assert.equal(hash.digest('hex'),'660369d10371232a6770df6d47fe898b4158fb4f042a68770fe73efce3fd533d')
})

test('a long set of the largest size keeps its segments and most of its volume',()=>{
  // 200,000 strands of 20 or 21 points, just under the limit of a groom file.
  const count=200000,points=4194000,length=.2
  const offsets=new Uint32Array(count+1),positions=new Float32Array(3*points)
  for(let s=0;s<count;s++){
    const n=20+(s<points-20*count),x=-.04+.08*((s*.618034)%1),y=-.04+.08*(s+.5)/count
    offsets[s+1]=offsets[s]+n
    for(let p=0;p<n;p++)positions.set([x,y-length*p/(n-1),.001],3*(offsets[s]+p))
  }
  const view=groomView(decodeGroom(encodeGroom({offsets,positions,
    radii:new Float32Array(points).fill(.00004),group:new Uint16Array(count)})))
  view.update({shade:'studio',hairColor:'#804020'})
  const [ribbons,cap]=portable(square(),[{slot:'hair',view}])
  // Twelve segments for each of the 12,000 ribbons.
  assert.equal(ribbons.geometry.attributes.position.count,2*13*12000)
  near(vertex(ribbons,0).distanceTo(vertex(ribbons,1)),2*.00004*2.9,1e-8)
  assert.equal(cap.name,'Imported hair density')
})

test('long strands widen further than short ones, by length and not by set',()=>{
  const width=(length,slot)=>{
    const set=strands(Array.from({length:99493},()=>[[0,0,0],[0,length,0]]),{slot})
    const [ribbons]=portable(square(),[set],{skeleton:null})
    return vertex(ribbons,0).distanceTo(vertex(ribbons,1))/(2*.00004)
  }
  for(const slot of ['hair','brows']){
    near(width(.006,slot),2.2,1e-3,slot+' short')
    near(width(.125,slot),Math.sqrt(99493/12000),1e-3,slot+' long')
  }
})

test('roots take the mix of the skin weights under them',()=>{
  const patch=square()
  const fits=[]
  const meshes=portable(patch,[strands([tuft(.0213,.0012)])],{fit:{add:(...a)=>fits.push(a)}})
  const {skinIndex,skinWeight}=meshes[0].geometry.attributes
  // Inside a triangle at x=.0213 on a skin from -.05 to .05: joint 1 holds .713.
  for(let v=0;v<skinIndex.count;v++){
    assert.deepEqual([skinIndex.getX(v),skinIndex.getY(v)],[1,0])
    near(skinWeight.getX(v),.713,1e-5)
    near(skinWeight.getX(v)+skinWeight.getY(v)+skinWeight.getZ(v)+skinWeight.getW(v),1)
  }
  // Only ribbons take part in the motion fit.
  assert.equal(fits.length,1)
  assert.equal(fits[0][0],meshes[0].geometry)
  // The layer copies the skin's own weights.
  const layer=meshes[1].geometry
  for(let v=0;v<layer.attributes.position.count;v++){
    const t=(layer.attributes.position.getX(v)+.05)/.1
    const joint1=[0,1].reduce((sum,k)=>
      sum+(layer.attributes.skinIndex.getComponent(v,k)===1?layer.attributes.skinWeight.getComponent(v,k):0),0)
    near(joint1,t,1e-5)
  }
})

test('extra weight sets follow the skin',()=>{
  const patch=square()
  const n=patch.geometry.attributes.position.count
  patch.geometry.setAttribute('joints_1',new T.BufferAttribute(Uint16Array.from({length:4*n},(_,i)=>i%4?0:2),4))
  patch.geometry.setAttribute('weights_1',new T.BufferAttribute(Float32Array.from({length:4*n},(_,i)=>i%4?0:1),4))
  const bones=[0,1,2].map(i=>new T.Bone())
  const [ribbon]=portable(patch,[strands([tuft(0,0)])],{skeleton:new T.Skeleton(bones)})
  const row=new Map()
  for(const [ids,weights] of [['skinIndex','skinWeight'],['joints_1','weights_1']])for(let k=0;k<4;k++){
    const w=ribbon.geometry.attributes[weights]?.getComponent(0,k)
    if(w)row.set(ribbon.geometry.attributes[ids].getComponent(0,k),w)
  }
  near(row.get(2),.5)
  near(row.get(0),.25)
  near(row.get(1),.25)
})

// Every influence of a vertex, over all weight sets.
function influences(geometry,v){
  const row=new Map()
  for(let set=0;;set++){
    const ids=geometry.attributes[set?'joints_'+set:'skinIndex']
    const weights=geometry.attributes[set?'weights_'+set:'skinWeight']
    if(!ids)return row
    for(let k=0;k<4;k++){
      const w=weights.getComponent(v,k)
      if(w)row.set(ids.getComponent(v,k),(row.get(ids.getComponent(v,k))??0)+w)
    }
  }
}

test('fractional weights of two sets blend over the skin',()=>{
  const patch=square()
  const source=patch.geometry.attributes.position
  const n=source.count
  const first=Array.from({length:n},(_,v)=>{
    const t=(source.getX(v)+.05)/.1
    return [.3+.1*t,.25-.1*t,.15,.05]
  })
  patch.geometry.setAttribute('skinIndex',new T.BufferAttribute(Uint16Array.from({length:4*n},(_,i)=>i%4),4))
  patch.geometry.setAttribute('skinWeight',new T.BufferAttribute(Float32Array.from(first.flat()),4))
  patch.geometry.setAttribute('joints_1',new T.BufferAttribute(Uint16Array.from({length:4*n},(_,i)=>4+i%4),4))
  patch.geometry.setAttribute('weights_1',new T.BufferAttribute(Float32Array.from({length:4*n},(_,i)=>[.1,.08,.05,.02][i%4]),4))
  const skeleton=new T.Skeleton(Array.from({length:8},()=>new T.Bone()))
  const [ribbon,cap]=portable(patch,[strands([tuft(.0213,.0012)])],{skeleton})
  const expected=t=>[.3+.1*t,.25-.1*t,.15,.05,.1,.08,.05,.02]
  const check=(mesh,v,t)=>{
    const row=influences(mesh.geometry,v)
    assert.equal(row.size,8)
    expected(t).forEach((w,bone)=>near(row.get(bone),w,1e-5,'joint '+bone))
  }
  for(let v=0;v<ribbon.geometry.attributes.position.count;v++)check(ribbon,v,.713)
  const {position}=cap.geometry.attributes
  for(let v=0;v<position.count;v++)check(cap,v,(position.getX(v)+.05)/.1)
})

test('a game skeleton takes over the imported strands with the skin',()=>{
  const root=new T.Group()
  const bone=(name,parent)=>{
    const b=Object.assign(new T.Bone(),{name})
    parent.add(b)
    return b
  }
  const hips=bone('pelvis',root)
  const bones=[hips,...Object.keys(gameRigProfiles.mixamo.names).filter(n=>n!=='pelvis').map(n=>bone(n,hips))]
  const named=name=>bones.find(b=>b.name===name)
  const head=named('head'),neck=named('neck_01'),jaw=bone('syntheticJaw',head)
  bones.push(jaw)
  root.updateMatrixWorld(true)
  const skeleton=new T.Skeleton(bones)
  const patch=square()
  const n=patch.geometry.attributes.position.count
  patch.geometry.setAttribute('skinIndex',new T.BufferAttribute(
    Uint16Array.from({length:4*n},(_,i)=>bones.indexOf([jaw,head,neck,neck][i%4])),4))
  patch.geometry.setAttribute('skinWeight',new T.BufferAttribute(
    Float32Array.from({length:4*n},(_,i)=>[.5,.2,.3,0][i%4]),4))
  const meshes=portable(patch,[strands(tufts(20))],{skeleton})
  const out=new T.Group()
  out.userData.ultrahuman={}
  out.add(root,...meshes)
  reduceGameRig(out,{root,bones,skeleton})
  assert.equal(meshes.length,2)
  assert.ok(head.name.startsWith('mixamorig'))
  assert.ok(!skeleton.bones.includes(jaw))
  for(const mesh of meshes){
    assert.equal(mesh.skeleton,skeleton)
    for(let v=0;v<mesh.geometry.attributes.position.count;v++){
      const row=influences(mesh.geometry,v)
      // The jaw is gone, so its half joins the head.
      assert.equal(row.size,2)
      near(row.get(skeleton.bones.indexOf(head)),.7,1e-5)
      near(row.get(skeleton.bones.indexOf(neck)),.3,1e-5)
    }
  }
})

async function loadGlb(out){
  const bytes=await glbBytes(out)
  return (await new GLTFLoader().parseAsync(bytes.buffer,'')).scene
}

test('expressions move roots with the skin, and only brows and lashes turn',async()=>{
  // under stays below 0.05 mm. over is 0.06 mm at the root and tilts there.
  const morphs={move:()=>[0,.001,.002],tilt:(x,y)=>[0,0,.3*y],under:()=>[0,0,.00004],
    over:(x,y)=>[0,0,.00006+.006*(y-.01)]}
  const patch=square({morphs}),{root,skeleton}=rig()
  const meshes=portable(patch,[strands([tuft(0,.01)]),strands([tuft(.01,.01)],{slot:'brows'}),
    strands([tuft(-.01,.01)],{slot:'lashes'})],{skeleton})
  const out=new T.Group()
  out.add(root,...meshes.filter(m=>!m.material.map))
  const scene=await loadGlb(out)
  const found=slot=>{
    let result
    scene.traverse(o=>{if(o.userData.faceHair?.imported===slot)result=o})
    return result
  }
  const shift=(mesh,name,v)=>new T.Vector3().fromBufferAttribute(
    mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary[name]],v)
  const hair=found('hair'),brows=found('brows'),lashes=found('lashes')
  for(const mesh of [hair,brows,lashes]){
    const moved=shift(mesh,'move',0).add(shift(mesh,'move',1)).multiplyScalar(.5)
    near(moved.distanceTo(new T.Vector3(0,.001,.002)),0,1e-8)
    near((shift(mesh,'tilt',0).z+shift(mesh,'tilt',1).z)/2,.003,1e-8,'root')
  }
  const rows=mesh=>mesh.geometry.attributes.position.count
  for(let v=0;v<rows(hair);v++){
    near(shift(hair,'tilt',v).distanceTo(shift(hair,'tilt',0)),0,1e-9)
    assert.equal(shift(hair,'under',v).length(),0)
    near(shift(hair,'over',v).distanceTo(new T.Vector3(0,0,.00006)),0,1e-6,'over')
  }
  for(const [slot,mesh] of [['brows',brows],['lashes',lashes]]){
    for(let v=0;v<rows(mesh);v++)assert.equal(shift(mesh,'under',v).length(),0,slot+' under')
    near((shift(mesh,'over',0).z+shift(mesh,'over',1).z)/2,.00006,1e-8,slot+' over root')
    // The tip, 10 mm along the slope of .006, moves another 0.06 mm.
    near(shift(mesh,'over',rows(mesh)-1).z,.00012,3e-6,slot+' over tip')
    assert.ok(shift(mesh,'tilt',rows(mesh)-1).distanceTo(shift(mesh,'tilt',0))>1e-4)
  }
})

test('the density layer grows with the number of strands',()=>{
  const patch=square()
  const mean=n=>{
    const cap=portable(patch,[strands(tufts(n))])[1]
    let sum=0
    for(let i=0;i<25;i++)sum+=alphaAt(cap,-.015+.0075*(i%5),-.01+.005*(i/5|0))
    return sum/25
  }
  const sparse=mean(100),dense=mean(3000)
  assert.ok(sparse>1&&dense>2*sparse&&dense<=255,sparse+' '+dense)
})

test('the layer lies above the skin with the mean strand color',()=>{
  const [,cap]=portable(square(),[strands(tufts(200))])
  const {position,uv}=cap.geometry.attributes
  for(let v=0;v<position.count;v++){
    near(position.getZ(v),.00025,1e-8)
    assert.ok(Number.isFinite(uv.getX(v)+uv.getY(v)))
  }
  const tint=new T.Color('#804020')
  near(cap.material.color.r/tint.r,1,.05)
  near(cap.material.color.g/tint.g,1,.05)
  assert.ok(cap.material.transparent&&!cap.material.depthWrite)
  const {data}=cap.material.map.image
  for(let i=0;i<data.length;i+=4)assert.ok(data[i]===255&&data[i+1]===255&&data[i+2]===255&&data[i+3]>0)
})

// The line repeated 0.2 mm apart, 4 mm wide in all.
const band=(line,axis=0)=>Array.from({length:21},(_,i)=>
  line.map(point=>point.map((v,d)=>d===axis?v+(i-10)*.0002:v)))

test('only skin close to a strand and to its root is painted',()=>{
  const patch=skinPatch([[-.02,.02,-.35,.05,0,1]])
  // 300 mm down the neck, 2 mm above the skin.
  const long=Array.from({length:61},(_,i)=>[0,-.005*i,i?.002:0])
  const [,cap]=portable(patch,[strands(band(long),{radius:.0004})])
  assert.ok(alphaAt(cap,0,-.0125)>20,'near the root')
  for(const y of [-.045,-.1,-.2,-.29])assert.ok(alphaAt(cap,0,y)<=1,'neck '+y)
  // The same skin, with strands which leave it: far points do not count.
  const lifted=Array.from({length:6},(_,i)=>[0,-.004*i,.005*i])
  const [,flat]=portable(patch,[strands(band(lifted),{radius:.0004})])
  assert.ok(alphaAt(flat,0,-.002)>20)
  assert.ok(alphaAt(flat,0,-.018)<=1)
})

test('a strand across a seam follows the surface and leaves no line over the atlas',()=>{
  // Two halves of one surface, far apart on the atlas, and a chart between.
  const patch=skinPatch([[-.02,0,-.02,.02,0,.3],[0,.02,-.02,.02,.7,1],[-.02,.02,.08,.12,.4,.6]])
  const across=[[-.008,0,0],[-.004,0,.001],[.004,0,.001],[.008,0,.001]]
  const [,cap]=portable(patch,[strands(band(across,1),{radius:.0004})])
  for(const x of [-.006,-.002,.002,.006])assert.ok(alphaAt(cap,x,0)>20,'painted '+x)
  const {position}=cap.geometry.attributes
  for(let v=0;v<position.count;v++)assert.ok(position.getY(v)<.05,'the middle chart has no hair')
})

test('the surfaces take their own roughness, not the fiber shine of the strands',()=>{
  for(const roughness of [[5,5],[100,100]]){
    const [ribbon,cap]=portable(square(),[strands(tufts(20),{settings:{roughness}})])
    assert.equal(ribbon.material.roughness,.55)
    assert.equal(cap.material.roughness,1)
  }
})

test('long hair is searched near its root only',t=>{
  const patch=square()
  // 100 strands of 41 points which rise 400 mm from the skin.
  const long=Array.from({length:100},(_,i)=>Array.from({length:41},(_,p)=>
    [-.02+.0004*i,.0001*p,.01*p]))
  const searches=t.mock.method(MeshBVH.prototype,'closestPointToPoint')
  const [,cap]=portable(patch,[strands(long)])
  // Per strand: the ribbon root, the map's root, four points within 42 mm of
  // it and one farther end. Without the limit all 41 points were searched.
  assert.ok(searches.mock.callCount()<=700,String(searches.mock.callCount()))
  assert.ok(cap.material.map.image.data.some((v,i)=>i%4===3&&v>1),'the layer is painted')
})

test('the reach of the search changes nothing in the map of short hair',t=>{
  const map=()=>portable(square(),[strands(tufts(200))])[1].material.map.image.data
  const limited=map()
  const find=MeshBVH.prototype.closestPointToPoint
  t.mock.method(MeshBVH.prototype,'closestPointToPoint',function(point,hit){return find.call(this,point,hit)})
  assert.deepEqual(map(),limited)
})

// The square cut where side(x,y)=0 into two charts far apart on the atlas,
// the second one moved by shift more. Both keep the shape of the skin.
function cutPatch(side,shift){
  const {geometry}=square()
  const source=geometry.attributes.position,index=geometry.index.array
  const ids=new Map(),positions=[],uv=[],indices=[]
  for(let i=0;i<index.length;i+=3){
    const corners=[0,1,2].map(k=>index[i+k])
    const second=corners.reduce((sum,v)=>sum+side(source.getX(v),source.getY(v)),0)>0
    for(const v of corners){
      const key=v+':'+second
      if(!ids.has(key)){
        ids.set(key,positions.length/3)
        positions.push(source.getX(v),source.getY(v),0)
        uv.push((source.getX(v)+.05)*4+(second?.5+shift:0),(source.getY(v)+.05)*4)
      }
      indices.push(ids.get(key))
    }
  }
  const n=positions.length/3
  const cut=new T.BufferGeometry()
  cut.setIndex(indices)
  cut.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  cut.setAttribute('normal',new T.Float32BufferAttribute(positions.map((_,i)=>i%3===2?1:0),3))
  cut.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  cut.setAttribute('skinIndex',new T.BufferAttribute(new Uint16Array(4*n),4))
  cut.setAttribute('skinWeight',new T.BufferAttribute(Float32Array.from({length:4*n},(_,i)=>i%4?0:1),4))
  return {geometry:cut,body:{baseIndex:Array.from({length:n},(_,i)=>i),indices}}
}

// The filtered alpha above a skin point, read from the chart of the triangle
// which holds it.
function filteredAlpha(cap,x,y){
  const {index,attributes:{position,uv}}=cap.geometry,{data,width,height}=cap.material.map.image
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),p=new T.Vector3(x,y,0),w=a.clone()
  for(let i=0;i<index.count;i+=3){
    const ids=[0,1,2].map(k=>index.getX(i+k))
    ;[a,b,c].forEach((v,k)=>v.fromBufferAttribute(position,ids[k]).setZ(0))
    if(!T.Triangle.getBarycoord(p,a,b,c,w)||Math.min(w.x,w.y,w.z)<-1e-6)continue
    let u=-.5,v=-.5
    w.toArray().forEach((s,k)=>{u+=s*uv.getX(ids[k])*width;v+=s*uv.getY(ids[k])*height})
    const X=Math.floor(u),Y=Math.floor(v),at=(i,j)=>data[4*(j*width+i)+3]
    return (at(X,Y)*(1-u+X)+at(X+1,Y)*(u-X))*(1-v+Y)+(at(X,Y+1)*(1-u+X)+at(X+1,Y+1)*(u-X))*(v-Y)
  }
  assert.fail('no layer at '+x+' '+y)
}

test('even hair keeps its density across a slanted and a straight seam',t=>{
  // 24 mm strands along X, which cover the middle of the square evenly.
  const count=4000
  const even=Array.from({length:count},(_,i)=>{
    const x=-.036+.048*((i*.618034)%1),y=-.02+.04*(i+.5)/count
    return Array.from({length:7},(_,p)=>[x+.004*p,y,.0001])
  })
  const set=strands(even,{radius:.000015})
  // These shifts of the second chart move its edge across the texel grid.
  for(const [name,side,across] of [['slanted',(x,y)=>x+y,[Math.SQRT1_2,Math.SQRT1_2]],['straight',x=>x,[1,0]]])
    for(const shift of [0,.001,.002,.003]){
      const [,cap]=portable(cutPatch(side,shift),[set])
      const mean=offset=>{
        let sum=0
        for(let i=0;i<200;i++){
          const along=-.006+.012*(i+.5)/200
          sum+=filteredAlpha(cap,along*-across[1]+offset*across[0],along*across[0]+offset*across[1])
        }
        return sum/200
      }
      const beside=(mean(-.0015)+mean(.0015))/2
      for(const offset of [-.000001,.000001]){
        const ratio=mean(offset)/beside
        t.diagnostic(name+' '+shift+' '+offset+' '+ratio.toFixed(3)+' of '+beside.toFixed(1))
        assert.ok(Math.abs(ratio-1)<.05,name+' '+shift+' '+offset+' '+ratio+' of '+beside)
      }
    }
})

test('only head triangles carry the layer and the roots',()=>{
  const patch=skinPatch([[-.02,.02,0,.02,0,.45],[-.02,.02,-.02,0,.55,1]],{head:island=>island===0})
  const [ribbon,cap]=portable(patch,[strands([tuft(0,.002),[[0,.001,0],[0,-.01,.001]]],{radius:.0004})])
  for(let v=0;v<cap.geometry.attributes.position.count;v++)assert.ok(cap.geometry.attributes.position.getY(v)>=-1e-6)
  assert.ok(ribbon.geometry.attributes.position.count>0)
  assert.throws(()=>portable(skinPatch([[0,.01,0,.01,0,1]],{head:()=>false}),[strands([tuft(0,0)])]),/No head surface/)
})

test('game simplification and the attach helper leave imported strands alone',async()=>{
  const patch=square(),{root,skeleton}=rig()
  const meshes=portable(patch,[strands(tufts(50))],{skeleton})
  const body=new T.SkinnedMesh(patch.geometry,new T.MeshStandardMaterial())
  body.name='Fitted body'
  body.bind(skeleton,new T.Matrix4())
  const scene=new T.Group()
  scene.add(root,body,...meshes)
  const hair=attachFaceHair(scene)
  assert.equal(hair.roots,0)
  hair.update()
  hair.dispose()
  const before=meshes.map(m=>m.geometry.index.count)
  await optimizeGameScene(scene,{ratio:.2,error:1})
  assert.deepEqual(meshes.map(m=>m.geometry.index.count),before)
})

// The exporter itself, with a stand-in for the baked skin material.
const bake=fileURLToPath(new URL('../../src/studio/bake.js',import.meta.url))
const bundle=await build({stdin:{resolveDir:'.',contents:`export {glb,obj} from './src/studio/rig-export.js'
    export {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
    export {OBJExporter} from 'three/addons/exporters/OBJExporter.js'`},
  bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/^three$/},()=>({path:import.meta.resolve('three'),external:true}))
    b.onResolve({filter:/epic\/tables\.js$/},()=>({path:'tables',namespace:'fixture'}))
    b.onResolve({filter:/^\.\/bake\.js$/},()=>({path:'bake',namespace:'fixture'}))
    b.onResolve({filter:/^real-bake$/},()=>({path:bake}))
    b.onLoad({filter:/tables/,namespace:'fixture'},()=>({contents:'export default {}'}))
    b.onLoad({filter:/bake/,namespace:'fixture'},()=>({resolveDir:'.',contents:`
      import {MeshStandardMaterial} from 'three'
      export {exportGeometry} from 'real-bake'
      export const bakeOutfit=()=>new MeshStandardMaterial({name:'Character surface'})`}))
  }}]})
const exporter=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))

// Canvas calls which GLTFExporter needs to write the density map.
function canvas(t){
  const {OffscreenCanvas,ImageData}=globalThis
  globalThis.ImageData=class {constructor(data,width,height){Object.assign(this,{data,width,height})}}
  globalThis.OffscreenCanvas=class {
    getContext(){return {putImageData(){},drawImage(){},translate(){},scale(){}}}
    async convertToBlob({type}={}){return new Blob([new Uint8Array(8)],{type})}
  }
  t.after(()=>Object.assign(globalThis,{OffscreenCanvas,ImageData}))
}

// A figure of one head square with the three sets in the portrait group.
function studio({look={},hidden=[],nativeOnly=false}={}){
  const patch=square({})
  const {geometry}=patch
  const uv=geometry.attributes.uv.array,n=geometry.attributes.position.count
  const body={baseIndex:patch.body.baseIndex,indices:Uint32Array.from(patch.body.indices),
    jointNames:['root','head'],parents:[-1,0],skinIndices:geometry.attributes.skinIndex.array,
    skinWeights:geometry.attributes.skinWeight.array,
    // A fitted-only character has its atlas in uv, and no usable tiles.
    ...(nativeOnly?{nativeOnly,uv,tileUV:new Float32Array(2*n)}:{uv})}
  const group=new T.Group(),portrait=new T.Group()
  group.add(portrait)
  const views={}
  for(const slot of ['hair','brows','lashes']){
    const {view}=strands(tufts(20),{slot})
    view.mesh.visible=!hidden.includes(slot)
    portrait.add(view.mesh)
    views[slot]=view
  }
  const figure={body,group,geometry,mesh:new T.Mesh(),grooms:{view:slot=>views[slot]},
    exportNormals:()=>geometry.attributes.normal,surface:{library:{ready:async()=>{}}}}
  const model={joints:[0,0,0,0,.1,0],rotations:[0,0,0,1,0,0,0,1]}
  return {figure,model,look}
}
const chunk=bytes=>JSON.parse(Buffer.from(bytes.buffer,bytes.byteOffset+20,
  new DataView(bytes.buffer,bytes.byteOffset).getUint32(12,true)).toString())

test('GLB carries the shown sets with their names and materials, and frees them',async t=>{
  canvas(t)
  const made=[],freed=new Set()
  const parse=exporter.GLTFExporter.prototype.parseAsync
  t.after(()=>{exporter.GLTFExporter.prototype.parseAsync=parse})
  exporter.GLTFExporter.prototype.parseAsync=function(out,options){
    out.traverse(o=>{
      if(!o.userData.faceHair?.imported)return
      for(const part of [o.geometry,o.material,o.material.map])if(part){
        made.push(part)
        part.addEventListener('dispose',()=>freed.add(part))
      }
    })
    return parse.call(this,out,options)
  }
  const json=chunk(await exporter.glb(studio(),'Fixture',64))
  const named=name=>json.nodes.find(node=>node.name===name)
  for(const name of ['Imported hair','Imported hair density','Imported brows','Imported lashes']){
    const node=named(name)
    assert.notEqual(node.skin,undefined,name)
    assert.equal(json.materials[json.meshes[node.mesh].primitives[0].material].name,name)
  }
  const layer=json.materials.find(m=>m.name==='Imported hair density')
  assert.equal(layer.alphaMode,'BLEND')
  assert.ok(layer.pbrMetallicRoughness.baseColorTexture)
  // Four geometries, four materials and one map.
  assert.equal(made.length,9)
  assert.equal(freed.size,9)
})

test('hidden sets stay out, and a fitted-only atlas still gets its layer',async t=>{
  canvas(t)
  const names=async options=>chunk(await exporter.glb(studio(options),'Fixture',64)).nodes
    .map(node=>node.name).filter(name=>name?.startsWith('Imported'))
  assert.deepEqual(await names({hidden:['brows','lashes']}),['Imported hair','Imported hair density'])
  // The illustrated look hides every imported set.
  assert.deepEqual(await names({hidden:['hair','brows','lashes']}),[])
  // A hidden parent hides its sets too, though each mesh stays visible.
  const scene=studio()
  scene.figure.group.children[0].visible=false
  assert.deepEqual(chunk(await exporter.glb(scene,'Fixture',64)).nodes
    .filter(node=>node.name?.startsWith('Imported')),[])
  assert.deepEqual(await names({hidden:['brows','lashes'],nativeOnly:true}),['Imported hair','Imported hair density'])
})

test('a GLB without textures keeps the ribbons and drops the density layer',async t=>{
  canvas(t)
  const json=chunk(await exporter.glb(studio({look:{faceFidelity:true,fiberOutput:'strands'}}),
    'Fixture',64,undefined,{textures:false}))
  assert.deepEqual(json.nodes.map(node=>node.name).filter(name=>name?.startsWith('Imported')),
    ['Imported hair','Imported brows','Imported lashes'])
  assert.equal(json.images,undefined)
  const report=json.scenes[0].extras?.faceFidelity??json.nodes.find(n=>n.extras?.faceFidelity).extras.faceFidelity
  assert.notEqual(report.hair,'Omitted')
})

test('OBJ keeps the ribbons, and no facial fiber geometry drops brows and lashes only',async()=>{
  const groups=async look=>(await exporter.obj(studio({look}),'Fixture')).split('\n')
    .filter(line=>line.startsWith('o Imported'))
  const all=['o Imported hair','o Imported brows','o Imported lashes']
  assert.deepEqual(await groups({}),all)
  for(const fiberOutput of ['strands','bake','hybrid'])
    assert.deepEqual(await groups({faceFidelity:true,fiberOutput}),all,fiberOutput)
  assert.deepEqual(await groups({faceFidelity:true,fiberOutput:'none'}),['o Imported hair'])
})

// 2400 strands of 90 mm.
const longSet=()=>strands(Array.from({length:2400},(_,i)=>{
  const x=-.04+.08*((i*.618034)%1),y=.03*((i*.414214)%1)
  return Array.from({length:10},(_,p)=>[x,y-.01*p,p?.002:0])
}))

function hashMeshes(meshes){
  const hash=createHash('sha256')
  for(const mesh of meshes){
    const {attributes,index}=mesh.geometry
    for(const key of ['position','normal','color','uv','skinIndex','skinWeight'])
      if(attributes[key])hash.update(Buffer.from(attributes[key].array.buffer))
    hash.update(Buffer.from(index.array.buffer))
    if(mesh.material.map)hash.update(mesh.material.map.image.data)
  }
  return hash.digest('hex')
}

// Both hashes pin the exported bytes of the full detail.
test('long hair exports the same bytes as before at full detail',async t=>{
  canvas(t)
  assert.equal(hashMeshes(portable(square(),[longSet()])),'7d4bda0ff8114f13472002e7630e4c9f0bad3563673628542cd14c4d90ca3f0c')
  const scene=studio()
  const {view}=longSet()
  view.mesh.visible=true
  scene.figure.grooms={view:slot=>slot==='hair'?view:undefined}
  scene.figure.group.children[0].clear().add(view.mesh)
  const bytes=await exporter.glb(scene,'Fixture',64)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'b7de678631755fda298639ee96d6274423e6d3dc0a19c0bccdb4ad247149474c')
})

test('the facial report counts imported strands as hair',async t=>{
  canvas(t)
  for(const fiberOutput of ['strands','none']){
    const json=chunk(await exporter.glb(studio({look:{faceFidelity:true,fiberOutput}}),'Fixture',64))
    const report=json.scenes[0].extras?.faceFidelity??json.nodes.find(n=>n.extras?.faceFidelity).extras.faceFidelity
    assert.notEqual(report.hair,'Omitted',fiberOutput)
  }
})
