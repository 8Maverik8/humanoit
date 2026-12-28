import test from 'node:test'
import assert from 'node:assert/strict'
import {MeshBVH} from 'three-mesh-bvh'
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Vector3} from 'three'
import {armClearance,draftShirt,measureShirt} from '../../src/clothing/dress-shirt.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'
import {shirtFits,shirtRanges} from '../../src/clothing/shirt-settings.js'
import {cutPanel,edgeLength,meshPattern,normalizePattern} from '../../src/clothing/pattern.js'
import {createGarment,editRegion,normalizeWardrobe,packWardrobe,setFabric} from '../../src/clothing/wardrobe.js'
import {sewnPreset,sewnRegions} from '../../src/clothing/sewn-presets.js'
import {displayMesh} from '../../src/clothing/loose-surface.js'
import {buttonFaces} from '../../src/clothing/pattern-buttons.js'
import {dropPanel} from '../../src/clothing/draft-tools.js'
import {weld} from '../../src/clothing/pattern-weld.js'
import {garmentInput} from '../../src/clothing/nedo.js'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'

// The measurement stand is original geometry. Resize it for other wearers.
function wearer(height=1,width=1){
  const {body,frame,armStart}=dressForm()
  for(const a of [frame.positions,frame.joints])for(let i=0;i<a.length;i++)a[i]*=i%3===1?height:width
  return {body:{...body,anchor:frame.positions.slice()},armStart,frame:{...frame,restPositions:frame.positions.slice(),restJoints:frame.joints.slice()}}
}
const sizes=[[1,1],[1.08,1.16],[.9,.88]]
const distance=(p,i,j)=>Math.hypot(p[3*i]-p[3*j],p[3*i+1]-p[3*j+1],p[3*i+2]-p[3*j+2])

// Count the open loops of the sewn cloth and check that it is a manifold.
function openings(mesh){
  const {map}=weld(mesh),edges=new Map(),next=new Map()
  for(let k=0;k<mesh.indices.length;k+=3)for(let a=0;a<3;a++){
    const i=map[mesh.indices[k+a]],j=map[mesh.indices[k+(a+1)%3]]
    assert.notEqual(i,j)
    const key=Math.min(i,j)*65536+Math.max(i,j)
    edges.set(key,(edges.get(key)??0)+1)
  }
  for(const [key,n] of edges){
    assert.ok(n<=2)
    if(n!==1)continue
    const a=Math.floor(key/65536),b=key%65536
    for(const [i,j] of [[a,b],[b,a]])next.set(i,[...next.get(i)??[],j])
  }
  let loops=0
  while(next.size){
    let i=next.keys().next().value
    do{
      const pair=next.get(i)
      assert.equal(pair.length,2)
      next.delete(i)
      i=pair.find(j=>next.has(j))
    }while(i!=null)
    loops++
  }
  return loops
}

// Turn the arms of the stand down about its shoulders.
function lowerArms(body,frame,arms,degrees){
  const posed={...frame,positions:frame.positions.slice(),joints:frame.joints.slice()}
  const axis=new Vector3(0,0,1),v=new Vector3(),c=new Vector3(),joint=name=>3*body.jointNames.indexOf(name)
  for(const side of [1,-1]){
    const suffix=side>0?'_l':'_r'
    c.fromArray(frame.joints,joint('upperarm'+suffix))
    const turn=(a,i,w)=>v.fromArray(a,i).sub(c).applyAxisAngle(axis,-side*degrees*Math.PI/180*w).add(c).toArray(a,i)
    for(let i=0;i<posed.positions.length;i+=3){
      const t=Math.min(1,Math.max(0,(side*(frame.positions[i]-c.x)+.06)/.11))
      if(t&&i>=arms)turn(posed.positions,i,t*t*(3-2*t))
    }
    for(const name of ['lowerarm','hand'])turn(posed.joints,joint(name+suffix),1)
  }
  return posed
}

// Cloth edges that pass through a surface, by panel.
function crossings(p,mesh,surface){
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(surface.positions.slice(),3))
  g.setIndex(new BufferAttribute(surface.indices.slice(),1))
  const tree=new MeshBVH(g),ray=new Ray(),end=new Vector3(),{map}=weld(mesh),own=surface===mesh,found=new Set()
  for(let k=0;k<mesh.indices.length;k++){
    const i=mesh.indices[k],j=mesh.indices[k-k%3+(k+1)%3]
    if(i>j)continue
    ray.origin.fromArray(p,3*i);end.fromArray(p,3*j)
    const length=ray.origin.distanceTo(end)
    ray.direction.copy(end).sub(ray.origin).divideScalar(length)
    for(const {distance,face} of tree.raycast(ray,DoubleSide)){
      if(distance>length||own&&[face.a,face.b,face.c].some(v=>map[v]===map[i]||map[v]===map[j]))continue
      found.add(mesh.groups[mesh.panelIds[i]].id)
    }
  }
  return [...found]
}

test('shirt sizing comes from the wearer and survives pose edits',()=>{
  const [a,b,c]=sizes.map(s=>wearer(...s)),m=measureShirt(a.body,a.frame)
  const large=measureShirt(b.body,b.frame),small=measureShirt(c.body,c.frame)
  for(const key of ['collar','chest','waist','bicep','cuff','arm'])assert.ok(small[key]<m[key]&&m[key]<large[key],key)
  a.frame.positions.fill(0)
  a.frame.joints=a.frame.joints.map(()=>0)
  assert.deepEqual(measureShirt(a.body,a.frame),m)
  assert.throws(()=>measureShirt({jointNames:[]},a.frame),/neck, arm and hip/)
})

test('every fit sews into a closed shirt with a collar and two cuffs',()=>{
  for(const size of sizes)for(const fit of Object.values(shirtFits)){
    const {body,frame}=wearer(...size),p=draftShirt(body,frame,fit),m=measureShirt(body,frame)
    const item=createGarment('custom',{pattern:p,baseCoverage:'top'})
    const loaded=normalizeWardrobe(packWardrobe({items:[item],selected:item.id})).items[0]
    assert.deepEqual(loaded.pattern,normalizePattern(p,'custom',true))
    const mesh=meshPattern(loaded.pattern,{body,frame,item})
    assert.ok(mesh.positions.every(Number.isFinite))
    // Neck, hem and one opening at each wrist.
    assert.equal(openings(mesh),4)
    assert.ok(mesh.pins.length>8&&mesh.pins.every(i=>mesh.groups[mesh.panelIds[i]].id==='yoke'))
    const width=id=>{
      const xs=p.panels.find(q=>q.id===id).points.map(q=>q.x)
      return Math.max(...xs)-Math.min(...xs)
    }
    assert.ok(Math.abs(width('cuffLeft')-m.cuff-p.shirt.cuffEase)<1)
    assert.ok(width('collarStand')>m.collar)
  }
})

test('the arranged shirt starts close to its cut size, clear of the skin',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(normalizePattern(draftShirt(body,frame),'custom',true),{body,frame})
  const uv=mesh.rest2d
  // The solver takes this arrangement as its rest shape.
  for(const {id,start,count} of mesh.groups){
    if(id==='buttons')continue
    const ratios=[]
    for(let k=start;k<start+count;k+=3){
      const [i,j]=mesh.indices.subarray(k,k+2)
      ratios.push(distance(mesh.positions,i,j)/Math.hypot(uv[2*i]-uv[2*j],uv[2*i+1]-uv[2*j+1]))
    }
    ratios.sort((a,b)=>a-b)
    const middle=ratios[ratios.length>>1]
    assert.ok(middle>.85&&middle<1.2,id+' '+middle)
  }
  assert.deepEqual(crossings(mesh.positions,mesh,{positions:frame.positions,indices:Uint32Array.from(body.triangles)}),[])
  const {input}=garmentInput(body,[frame.positions],[{pattern:mesh,item:createGarment('custom'),poses:[mesh.positions]}])
  assert.ok(input.positions.length>9000)
})

test('sleeves start beside the body with the arms down',()=>{
  const {body,frame,armStart}=wearer(),posed=lowerArms(body,frame,armStart,64)
  const mesh=meshPattern(normalizePattern(draftShirt(body,posed),'custom',true),{body,frame:posed})
  const skin=armClearance(body,posed)
  assert.notEqual(skin,posed.positions)
  assert.deepEqual(crossings(mesh.positions,mesh,mesh),[])
  assert.deepEqual(crossings(mesh.positions,mesh,{positions:skin,indices:Uint32Array.from(body.triangles)}),[])
  // Arms held away from the ribs leave the skin alone.
  assert.deepEqual(armClearance(body,frame),frame.positions)
})

test('sleeve caps match their armholes without hidden gathers',()=>{
  const {body,frame}=wearer(),p=draftShirt(body,frame),length=s=>edgeLength(p.panels.find(q=>q.id===s.panel),s.edge,s.start,s.end)
  const caps=p.seams.filter(s=>s.b.panel.startsWith('sleeve')&&s.b.edge<4&&!s.a.panel.startsWith('sleeve'))
  assert.ok(caps.length>=8)
  for(const {a,b} of caps)assert.ok(Math.abs(length(b)/length(a)-1)<.06)
  const eased=p.seams.filter(s=>s.ease)
  assert.deepEqual(eased.map(s=>s.a.panel),['sleeveLeft','sleeveRight'])
})

test('settings are clamped and unknown keys are dropped',()=>{
  const {body,frame}=wearer(),p=draftShirt(body,frame,{chestEase:1e6,length:NaN,extra:1})
  assert.equal(p.shirt.chestEase,shirtRanges.chestEase[1])
  assert.equal(p.shirt.length,shirtRanges.length[2])
  assert.ok(!('extra' in p.shirt))
})

test('buttons follow the cloth outside the solver and keep their own dye',()=>{
  const {body,frame}=wearer()
  const item=sewnPreset({id:'dressShirt',name:'Dress shirt'},{body,frame})
  assert.equal(item.preset,'dressShirt')
  assert.equal(item.baseCoverage,'top')
  const mesh=meshPattern(item.pattern,{body,frame,item}),n=mesh.positions.length/3
  const plain=meshPattern({...item.pattern,buttons:undefined},{body,frame,item})
  assert.equal(mesh.groups.length,plain.groups.length+1)
  const cloth={positions:mesh.positions.slice(),indices:mesh.indices,thickness:.001,
    strain:new Float32Array(n),damage:new Float32Array(n),contact:new Float32Array(n)}
  const view=displayMesh(cloth,mesh),{start,count}=mesh.groups.at(-1)
  view.sync(null,[])
  assert.equal(view.indices.length,4*(start+count))
  assert.equal(4*count/3,buttonFaces*item.pattern.buttons.length)
  const p=view.attrs.position
  assert.ok(p.every(Number.isFinite)&&view.indices.every(i=>i<p.length/3))
  for(const [b,{index,radius}] of mesh.buttons.entries()){
    const first=view.indices[4*start+3*buttonFaces*b]
    const reach=Math.hypot(...[0,1,2].map(k=>p[3*first+k]-cloth.positions[3*index+k]))
    assert.ok(reach>radius*.5&&reach<radius*1.2)
  }
  const before=item.regions.buttons.material.color
  editRegion(item,'whole','material','color','#203050')
  setFabric(item,'whole','denim')
  assert.equal(item.regions.collar.fabric,'denim')
  assert.equal(item.regions.buttons.material.color,before)
  editRegion(item,'buttons','material','color','#101010')
  const loaded=normalizeWardrobe(packWardrobe({items:[item],selected:item.id})).items[0]
  assert.equal(loaded.regions.buttons.material.color,'#101010')
  assert.equal(sewnRegions(loaded).buttons.material.color,before)
})

test('buttons stay with their panel through pattern edits',()=>{
  const {body,frame}=wearer(),p=normalizePattern(draftShirt(body,frame),'custom',true)
  const total=p.buttons.length,on=(q,id)=>q.buttons.filter(b=>b.panel===id).length
  const lower=structuredClone(p)
  const id=cutPanel(lower,'cuffLeft',{edge:0,t:.5},{edge:2,t:.5})
  assert.equal(on(lower,'cuffLeft')+on(lower,id),1)
  dropPanel(p,'cuffLeft')
  assert.equal(p.buttons.length,total-1)
  const bad={...p,buttons:[{panel:'placket',x:0,y:0}]}
  assert.throws(()=>normalizePattern(bad,'custom',true),/on its panel/)
})

test('a shirt tucks behind a fitted waistband and hangs freely above it',()=>{
  const sheet=(z,bottom,top,n=16)=>{
    const positions=[],indices=[]
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)positions.push(.3*i/n-.15,bottom+(top-bottom)*j/n,z)
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const a=j*(n+1)+i,b=a+1,c=a+n+1,d=c+1
      indices.push(a,b,c,b,d,c)
    }
    return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices),thickness:.0005}
  }
  const skin=layerTree(sheet(0,-.3,.3)),shorts={...sheet(.008,-.3,0),waistband:true}
  const cloth=sheet(.03,-.12,.25),count=cloth.positions.length/3
  for(const key of ['strain','damage','contact'])cloth[key]=new Float32Array(count)
  const rest2d=Float32Array.from({length:2*count},(_,i)=>1000*cloth.positions[3*(i>>1)+i%2])
  const pattern={shirt:true,rest2d,uv:rest2d,panelIds:new Uint16Array(count),seams:[],
    groups:[{id:'frontLeft',start:0,count:cloth.indices.length}]}
  const surface=displayMesh(cloth,pattern)
  surface.sync(skin,[shorts])
  const p=surface.attrs.position
  let free=0,tail=0
  for(let k=0;k<p.length;k+=3){
    if(p[k+1]<-.001){tail++;assert.ok(p[k+2]<.008&&p[k+2]>0)}
    if(p[k+1]>.05){free++;assert.ok(Math.abs(p[k+2]-.03)<1e-6)}
  }
  assert.ok(free>100&&tail>10)
})
