import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Vector3} from 'three'
import {draftShirt} from '../../src/clothing/dress-shirt.js'
import {draftJacket,jacketClearance,jacketFolds} from '../../src/clothing/suit-jacket.js'
import {jacketFits,jacketRanges,opaqueJacket} from '../../src/clothing/jacket-settings.js'
import {edgeLength,meshPattern,normalizePattern,removePoint,splitEdge} from '../../src/clothing/pattern.js'
import {motionOutfit} from '../../src/motion/preview-outfit.js'
import {createGarment,editRegion,normalizeWardrobe,packWardrobe,setFabric} from '../../src/clothing/wardrobe.js'
import {updateAnchors} from '../../src/clothing/pattern-fit.js'
import {bodyParts} from '../../src/clothing/body-parts.js'
import {bindButtons,buttonMesh,placeButtons} from '../../src/clothing/pattern-buttons.js'
import {displayMesh} from '../../src/clothing/loose-surface.js'
import {shadeShoulders} from '../../src/clothing/jacket-shading.js'
import {normals} from '../../src/math/mesh.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'
import {commands} from '../../src/automation/outfit-protocol.js'
import {sewnPreset} from '../../src/clothing/sewn-presets.js'
import {weld} from '../../src/clothing/pattern-weld.js'
import {clearCovered,clearFolds,clearTurned,coverKnit,easeCollar,easePush,fitSleeveEnd,jacketCanvas,limitLift,partTrees,placketMargin,pressUnder,sleeveEnds} from '../../src/clothing/loose-cover.js'
import {crossingEdges,crossings,distance,longerArm,lowerArms,openings,sizes,wearer} from './sewn-stand.mjs'

const cut=(body,frame,options)=>normalizePattern(draftJacket(body,frame,options),'custom',true)
const layer=(mesh,extra)=>{
  const n=mesh.positions.length/3
  return {positions:mesh.positions.slice(),indices:mesh.indices,thickness:.0015,outward:true,
    strain:new Float32Array(n),damage:new Float32Array(n),contact:new Float32Array(n),...extra}
}

test('every fit sews into an open jacket with two cuffs and a vent',()=>{
  for(const size of sizes)for(const fit of Object.values(jacketFits)){
    const {body,frame}=wearer(...size),p=draftJacket(body,frame,fit)
    const item=createGarment('custom',{pattern:p})
    const loaded=normalizeWardrobe(packWardrobe({items:[item],selected:item.id})).items[0]
    assert.deepEqual(loaded.pattern,normalizePattern(p,'custom',true))
    const mesh=meshPattern(loaded.pattern,{body,frame,item})
    assert.ok(mesh.positions.every(Number.isFinite))
    // One edge runs around the fronts, the collar, the hem and the vent.
    assert.equal(openings(mesh),3)
    assert.equal(mesh.buttons.length,8)
    assert.ok(mesh.pins.length)
    const stays=mesh.tacks.filter(([a])=>mesh.groups[mesh.panelIds[a]].id==='collar')
    assert.deepEqual(stays.map(([,b])=>mesh.groups[mesh.panelIds[b]].id),['frontLeft','frontLeft','frontRight','frontRight'])
    assert.ok(stays.every(([a,b])=>!mesh.pins.includes(a)&&!mesh.pins.includes(b)))
  }
})

test('the jacket starts close to its cut size, clear of itself and the skin',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame}),uv=mesh.rest2d
  for(const {id,start,count} of mesh.groups){
    if(id==='buttons')continue
    const ratios=[]
    for(let k=start;k<start+count;k+=3){
      const [i,j]=mesh.indices.subarray(k,k+2)
      ratios.push(distance(mesh.positions,i,j)/Math.hypot(uv[2*i]-uv[2*j],uv[2*i+1]-uv[2*j+1]))
    }
    const middle=ratios.sort((a,b)=>a-b)[ratios.length>>1]
    assert.ok(middle>.85&&middle<1.3,id+' '+middle)
  }
  assert.deepEqual(crossings(mesh.positions,mesh,{positions:frame.positions,indices:Uint32Array.from(body.triangles)}),[])
  // The coarse mesh may nick itself where the collar, the lapels and the fold
  // meet, but no layer passes through the next.
  const nicks=crossingEdges(mesh.positions,mesh,mesh)
  assert.ok(nicks.length<.0025*mesh.indices.length/2,String(nicks.length))
  assert.ok(nicks.every(id=>/^(front|collar)/.test(id)))
})

test('the lapels lie over the fronts they turn from',()=>{
  const {body,frame}=wearer(),p=cut(body,frame),mesh=meshPattern(p,{body,frame})
  const {marks}=jacketFolds(p,body,frame)
  for(const id of ['frontLeft','frontRight','collar'])assert.ok(marks.filter(m=>m.panel===id).length>20,id)
  for(const id of ['frontLeft','frontRight']){
    const {start,count}=mesh.groups.find(g=>g.id===id),own=mesh.indices.subarray(start,start+count),flat=[]
    for(let k=0;k<own.length;k+=3){
      const t=own.subarray(k,k+3)
      if(t.every(i=>mesh.turned[i]===0))flat.push(...t)
    }
    const tree=layerTree({positions:mesh.positions,indices:Uint32Array.from(flat)}),gaps=[]
    for(const i of new Set(own)){
      if(mesh.turned[i]<2||!tree.closest(...mesh.positions.subarray(3*i,3*i+3),.03))continue
      const gap=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
      // Keep the points that are straight above the cloth, not past its edge.
      if(tree.dx**2+tree.dy**2+tree.dz**2-gap*gap<1e-6)gaps.push(gap)
    }
    assert.ok(gaps.length>40,id)
    assert.ok(Math.min(...gaps)>.0005,id)
  }
})

test('the lower lapel stays below the front that buttons over it',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame}),cloth=layer(mesh),view=displayMesh(cloth,mesh)
  const skin=layerTree({positions:frame.positions,indices:Uint32Array.from(body.triangles),skin:true})
  const own=id=>{const {start,count}=mesh.groups.find(g=>g.id===id);return mesh.indices.subarray(start,start+count)}
  const upper=[],left=own('frontLeft')
  for(let k=0;k<left.length;k+=3){
    const t=left.subarray(k,k+3)
    if(t.every(i=>mesh.turned[i]===0))upper.push(...t)
  }
  const below=p=>{
    const tree=layerTree({positions:p,indices:Uint32Array.from(upper)}),list=[]
    for(const i of new Set(own('frontRight'))){
      if(mesh.turned[i]<2||!tree.closest(p[3*i],p[3*i+1],p[3*i+2],.012))continue
      const gap=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
      if(gap<0&&tree.dx**2+tree.dy**2+tree.dz**2-gap*gap<1e-6)list.push(i)
    }
    return list
  }
  const start=below(cloth.positions)
  assert.ok(start.length>3,'covered points '+start.length)
  const shirt=meshPattern(normalizePattern(draftShirt(body,frame),'custom',true),{body,frame}),inner=layer(shirt)
  displayMesh(inner,shirt).sync(skin,[],{trunk:skin,arms:null})
  view.sync(skin,[inner],{trunk:skin,arms:null})
  const still=new Set(below(view.attrs.position))
  assert.deepEqual(start.filter(i=>!still.has(i)),[])
})

test('both halves of a sleeve fit the armhole and each other',()=>{
  const {body,frame}=wearer(),p=draftJacket(body,frame),length=s=>edgeLength(p.panels.find(q=>q.id===s.panel),s.edge,s.start,s.end)
  const arm=id=>/leeve/.test(id),caps=p.seams.filter(s=>arm(s.a.panel)!==arm(s.b.panel))
  const inside=p.seams.filter(s=>arm(s.a.panel)&&arm(s.b.panel))
  assert.ok(caps.length>=8)
  for(const {a,b} of caps)assert.ok(Math.abs(length(b)/length(a)-1)<.08)
  assert.equal(inside.length,4)
  for(const {a,b} of inside)assert.ok(Math.abs(length(b)/length(a)-1)<.04)
})

test('cuff buttons sit against the sleeve while the front buttons keep their shanks',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame})
  const view=displayMesh(layer(mesh),mesh),p=view.attrs.position
  view.sync(null)
  const {start,count}=mesh.groups.at(-1),stride=4*count/mesh.buttons.length
  for(const [b,{index}] of mesh.buttons.entries()){
    const first=4*start+stride*b,back=view.indices[first],centre=view.indices[first+stride-1]
    const relative=i=>new Vector3().fromArray(p,3*i).sub(new Vector3().fromArray(p,3*index))
    const n=relative(centre),seat=relative(back).dot(n.clone().normalize())
    assert.ok(n.length()>.001)
    assert.ok(mesh.groups[mesh.panelIds[index]].id.startsWith('sleeve')?seat<0:seat>.0005)
  }
})

test('a sunken front tack cannot bury the button rim or lift it to a separate fold',()=>{
  const b={panel:'frontLeft',size:20},pattern={jacket:{},buttons:[b]}
  // The tack pulls the centre four millimetres behind its neighbours.
  // A second fold doubles back over it without sharing the tack.
  const p=Float32Array.of(0,0,0, .009,0,.004, 0,.009,.004, -.009,0,.004, 0,-.009,.004,
    -.02,-.02,.012, .02,-.02,.012, 0,.02,.012)
  const mesh={positions:p,indices:Uint32Array.of(0,1,2,0,2,3,0,3,4,0,4,1,5,6,7),
    rest2d:p.filter((_,i)=>i%3!==2),panelIds:new Uint8Array(8),seams:[],groups:[{id:b.panel}]}
  bindButtons(pattern,mesh,new Map([[b,0]]))
  const out=new Float32Array(3*buttonMesh(mesh.buttons,0).count)
  const render=()=>{
    placeButtons(mesh.buttons,p,out,.0015)
    return Math.min(...out.filter((_,i)=>i%3===2))
  }
  const seat=render()
  assert.ok(seat>.004&&seat<.0055,'the back of the button rests on its own fold')
  for(let i=1;i<=4;i++)p[3*i+2]=0
  assert.ok(Math.abs(render()-.00145)<1e-7,'the shank returns to its ordinary length')
  placeButtons(mesh.buttons,p,out,.0015,()=>true)
  assert.ok(out.every(v=>v===0))
})

test('the sewn neckline stays where it was cut until the wearer moves',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame}),p=updateAnchors(mesh,body,frame,mesh.positions.slice())
  assert.ok(mesh.pins.length>30)
  for(let i=0;i<p.length;i++)assert.ok(Math.abs(p[i]-mesh.positions[i])<1e-5)
})

test('settings are clamped and unknown keys are dropped',()=>{
  const {body,frame}=wearer(),p=draftJacket(body,frame,{chestEase:1e6,lapel:NaN,vent:false,extra:1})
  assert.equal(p.jacket.chestEase,jacketRanges.chestEase[1])
  assert.equal(p.jacket.lapel,jacketRanges.lapel[2])
  assert.ok(!('extra' in p.jacket))
  // Without a vent the centre back is sewn down to the hem.
  assert.equal(p.seams.filter(s=>s.a.panel==='backLeft'&&s.b.panel==='backRight').length,2)
  assert.equal(openings(meshPattern(cut(body,frame,{vent:false}),{body,frame})),3)
  assert.throws(()=>normalizePattern({...p,shirt:{}},'custom',true),/single cut/)
  assert.throws(()=>normalizePattern({...p,trousers:{}},'custom',true),/single cut/)
})

test('editing a front keeps the collar on its sewn neckline and the lapel stitched',()=>{
  const {body,frame}=wearer(),p=cut(body,frame)
  const collar=()=>jacketFolds(p,body,frame).marks.filter(mark=>mark.panel==='collar')
  const original=collar()
  // Change a side seam so the neckline moves from edge 11 to 10.
  removePoint(p,'frontLeft',4)
  assert.deepEqual(collar(),original)
  const edited=meshPattern(p,{body,frame})
  assert.ok(edited.positions.every(Number.isFinite))
  assert.ok(edited.groups.find(g=>g.id==='frontLeft').topstitch)
  splitEdge(p,'frontLeft',10)
  const after=collar()
  assert.equal(after.length,original.length)
  assert.ok(after.every(({x,y},i)=>Math.hypot(x-original[i].x,y-original[i].y)<.1))
})

test('only the opacity of actual jacket panels affects the Dynamic shirt cutaway',()=>{
  const item=sewnPreset({id:'suitJacket',name:'Suit jacket'},wearer())
  const key=()=>motionOutfit([item],'standard'),first=key()
  assert.equal(opaqueJacket(item),true)
  item.regions.buttons.material.opacity=.2
  item.regions.frontLeft.material.color='#eeddcc'
  assert.deepEqual(key(),first)
  const m=item.regions.frontLeft.material
  for(const patch of [{opacity:.6},{opacityMap:'synthetic'},{shader:'lace'}]){
    item.regions.frontLeft.material={...m,...patch}
    assert.equal(opaqueJacket(item),false)
    assert.notDeepEqual(key(),first)
  }
})

test('a shirt lies under the jacket, and comes back when the jacket is gone',()=>{
  const {body,frame,armStart}=wearer(),posed=lowerArms(body,frame,armStart,40)
  const make=pattern=>meshPattern(normalizePattern(pattern,'custom',true),{body,frame:posed})
  const shirt=make(draftShirt(body,posed)),jacket=make(draftJacket(body,posed))
  const skin=layerTree({positions:posed.positions,indices:Uint32Array.from(body.triangles),skin:true})
  const inner=layer(shirt),outer=layer(jacket)
  const low=displayMesh(inner,shirt),high=displayMesh(outer,jacket)
  const parts={trunk:skin,arms:null}
  low.sync(skin,[],parts)
  const free=low.attrs.position.slice()
  high.sync(skin,[inner],parts)
  const settled=low.attrs.position.slice(),worn=high.attrs.position.slice()
  assert.ok(settled.every(Number.isFinite)&&worn.every(Number.isFinite))
  assert.notDeepEqual(settled,free)
  // From the front, no covered part of the shirt stands out of the jacket.
  const tree=layerTree({positions:worn,indices:high.indices.slice(0,4*jacket.groups.at(-1).start)})
  let covered=0,out=0
  for(let i=0;i<shirt.panelIds.length;i++){
    if(!/^front/.test(shirt.groups[shirt.panelIds[i]].id))continue
    const [x,y,z]=settled.subarray(3*i,3*i+3)
    if(Math.abs(x)<.09||Math.abs(x)>.13||y<1.1||y>1.3)continue
    covered++
    if(tree.sweep(x,y,z+.1,0,0,-.1,0)===1)out++
  }
  assert.ok(covered>20)
  assert.equal(out,0)
  // The placket is visible obliquely under the V at the lapel roll.
  const drawn=low.showing(new Uint32Array(low.indices.length)),shown=id=>{
    const {start,count}=shirt.groups.find(g=>g.id===id)
    let n=0
    for(let k=4*start;k<4*(start+count);k+=3)if(drawn[k]!==drawn[k+1])n++
    return n/(4*count/3)
  }
  assert.ok(shown('back')<.2)
  assert.equal(shown('placket'),1)
  // Across the seams, the adjacent fronts remain visible from either side.
  const group=i=>shirt.groups[shirt.panelIds[i]].id
  const join=new Set(shirt.seams.flatMap(([i,j])=>group(i)==='placket'?[j]:group(j)==='placket'?[i]:[]))
  for(const {id,start,count} of shirt.groups)if(id.startsWith('front')){
    let beside=0
    for(let k=start;k<start+count;k+=3)if(shirt.indices.subarray(k,k+3).some(i=>join.has(i))){
      beside++
      assert.deepEqual(drawn.subarray(4*k,4*k+12),low.indices.subarray(4*k,4*k+12))
    }
    assert.ok(beside>0)
  }
  assert.ok(shown('collar')>.5&&shown('cuffLeft')>.5)
  // Asking again changes nothing. A new pass of the shirt restores its shape.
  high.sync(skin,[inner],parts)
  assert.deepEqual(low.attrs.position,settled)
  assert.deepEqual(high.attrs.position,worn)
  // A material-only edit must invalidate both cached layers, even if the
  // solver, pose and all original vertex positions stayed the same.
  outer.opaque=false
  high.sync(skin,[inner],parts)
  assert.deepEqual(low.showing(drawn),low.indices)
  const sheer=low.attrs.position.slice()
  low.hide()
  assert.deepEqual(low.attrs.position,sheer)
  outer.opaque=true
  high.sync(skin,[inner],parts)
  assert.deepEqual(low.attrs.position,settled)
  low.showing(drawn)
  assert.ok(shown('back')<.2)
  low.sync(skin,[],parts)
  assert.deepEqual(low.attrs.position,free)
  assert.deepEqual(low.showing(drawn),low.indices)
})

test('two coats replay their own shirt contact only on the same live stack and pose',()=>{
  const panel=(r,z)=>({positions:Float32Array.of(-r,-r,z,r,-r,z,0,r,z),indices:Uint32Array.of(0,1,2),
    uv:Float32Array.of(0,0,1,0,0,1),groups:[{id:'backLeft',start:0,count:3}],panelIds:new Uint8Array(3),seams:[],pins:[]})
  const pose={version:0},skin=layerTree(panel(.1,0))
  const shirt={...panel(.02,.009),shirt:true,buttons:[{index:0,radius:.005,faces:[[0,1,2,0,1]]}]}
  const coat={...panel(.05,.016),jacket:true,turned:new Uint8Array(3)}
  const inner=layer(shirt),first=layer(coat),second=layer(coat,{opaque:false})
  const low=displayMesh(inner,shirt),a=displayMesh(first,coat),b=displayMesh(second,coat)
  const snapshot=()=>({p:low.attrs.position.slice(),drawn:low.showing(low.indices.slice())})
  const trees=low.trees
  let contacts=0
  low.trees=()=>{contacts++;return trees()}
  low.sync(skin)
  const free=snapshot()
  const show=(view,layers,stamp)=>{
    view.sync(skin,layers,null,stamp)
    return snapshot()
  }
  const under=show(a,[inner],pose),through=show(b,[inner,first],pose)
  assert.notDeepEqual(under.drawn,free.drawn)
  assert.deepEqual(through.drawn,free.drawn)
  assert.notDeepEqual(under.p,through.p)
  for(let i=0;i<2;i++){
    low.sync(skin)
    assert.deepEqual(snapshot(),free)
    assert.deepEqual(show(a,[inner],pose),under)
    assert.deepEqual(show(b,[inner,first],pose),through)
  }
  assert.equal(contacts,2)
  pose.version++
  show(a,[inner],pose)
  assert.equal(contacts,3)
  first.opaque=false
  assert.deepEqual(show(a,[inner],pose).drawn,free.drawn)
  inner.thickness+=.0001
  show(a,[inner],pose)
  inner.positions[2]+=.001
  low.sync(skin)
  show(a,[inner],pose)
  assert.equal(contacts,6)
  show(b,[inner,first],pose)
  show(b,[first,inner],pose)
  assert.equal(contacts,8)
  // The motion worker has no pose stamp and must still resolve each handoff.
  show(a,[inner]);show(b,[inner,first]);show(a,[inner])
  assert.equal(contacts,11)
})

// A stand with sloping shoulders and a hollow below the collar bone.
function hollow(){
  const {body,frame}=wearer(1.08,1.16),p=frame.restPositions
  for(let i=0;i<p.length;i+=3){
    const t=(p[i+1]/1.08-1.2)/.2
    if(t>0&&t<1&&p[i+2]>.02&&Math.abs(p[i])<.24)p[i+2]=.02+(p[i+2]-.02)*(1-.4*Math.sin(Math.PI*t)**2)
  }
  frame.positions=p.slice();body.anchor=p.slice()
  return {body,frame}
}

test('the front starts on the body, and the collar turns the shoulder in one sweep',()=>{
  for(const [{body,frame},room] of [[wearer(),.03],[hollow(),.045]]){
    const mesh=meshPattern(cut(body,frame),{body,frame}),p=mesh.positions,uv=mesh.rest2d
    const skin=layerTree({positions:jacketClearance(body,frame),indices:body.triangles})
    const shoulder=frame.joints[3*body.jointNames.indexOf('upperarm_l')],top=frame.joints[3*body.jointNames.indexOf('neck_01')+1]
    let widest=0,inside=0
    for(let i=0;i<mesh.panelIds.length;i++){
      const id=mesh.groups[mesh.panelIds[i]].id,[x,y,z]=p.subarray(3*i,3*i+3)
      if(!/^(front|collar)/.test(id)||Math.abs(x)>.7*shoulder||y<top-.12)continue
      assert.ok(skin.closest(x,y,z,.1))
      const gap=skin.dx*skin.nx+skin.dy*skin.ny+skin.dz*skin.nz
      if(gap<0)inside++
      if(id.startsWith('front'))widest=Math.max(widest,gap)
    }
    assert.equal(inside,0)
    assert.ok(widest<room,'widest '+widest)
    // The free edge of the leaf, from one notch to the other.
    const group=mesh.groups.findIndex(g=>g.id==='collar'),ids=[...mesh.panelIds.keys()].filter(i=>mesh.panelIds[i]===group)
    const outer=new Map()
    for(const i of ids){
      const u=Math.round(uv[2*i]*1000/9)
      if(!outer.has(u)||uv[2*i+1]<uv[2*outer.get(u)+1])outer.set(u,i)
    }
    const line=[...outer.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]),at=i=>new Vector3().fromArray(p,3*i)
    let sharpest=1
    for(let i=2;i<line.length-2;i++){
      const [a,b,c]=[at(line[i-2]),at(line[i]),at(line[i+2])]
      sharpest=Math.min(sharpest,b.clone().sub(a).normalize().dot(c.sub(b).normalize()))
    }
    assert.ok(sharpest>.85,'sharpest '+sharpest)
  }
})

test('a compressed sleeve stitch can cross its opposite edge without leaving an inverted face',()=>{
  const n=7,size=n*n,of=Uint32Array.from({length:size},(_,i)=>i),tip=3*n+3
  const rim=new Uint8Array(size),p=new Float32Array(size*3),indices=[]
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=n*y+x
    p[3*i]=.011*x;p[3*i+1]=.011*y
    if(!x||!y||x===n-1||y===n-1)rim[i]=1
    if(x<n-1&&y<n-1)indices.push(i,i+1,i+n,i+1,i+n+1,i+n)
  }
  const pattern={turned:new Uint8Array(size),indices:Uint32Array.from(indices),
    groups:[{id:'underSleeveRight'}],panelIds:new Uint8Array(size),pins:[]}
  const ease=jacketCanvas(pattern,{of,rim}),free=p.slice()
  p[3*tip]+=.007;p[3*tip+1]+=.007
  const normal=()=>{
    const point=i=>new Vector3().fromArray(p,3*i).sub(new Vector3().fromArray(p,3*tip))
    return point(tip+1).cross(point(tip+n)).z
  }
  assert.ok(normal()<0)
  const pinned=new Uint8Array(size)
  pinned[tip]=1;ease(p,pinned)
  assert.ok(normal()<0)
  ease(p)
  assert.ok(normal()>0)
  for(let i=0;i<p.length;i++)assert.ok(Math.abs(p[i]-free[i])<1e-6)
})

test('the jacket canvas softens an isolated pinch without moving the roll, edge or sleeve hem',()=>{
  const n=9,size=n*n,of=Uint32Array.from({length:size},(_,i)=>i),at=(x,y)=>y*n+x
  const rim=new Uint8Array(size),turned=rim.slice(),panelIds=rim.slice(),points=new Float32Array(size*3),indices=[]
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=at(x,y)
    points[3*i]=.012*x;points[3*i+1]=.012*y
    if(x===0||x===n-1||y===0||y===n-1)rim[i]=1
    if(x===2)turned[i]=2
    if(x>6)panelIds[i]=1
    if(x<n-1&&y<n-1)indices.push(i,i+1,i+n,i+1,i+n+1,i+n)
  }
  const pattern={turned,indices:Uint32Array.from(indices),groups:[{id:'frontLeft'},{id:'sleeveLeft'}],panelIds,pins:[at(4,1)]}
  const round=jacketCanvas(pattern,{of,rim}),peak=at(5,4),held=[at(2,4),at(4,1),at(0,5),at(8,4)]
  for(const sign of [1,-1]){
    const p=points.slice()
    for(const i of [peak,...held])p[3*i+2]=sign*.009
    round(p)
    assert.ok(Math.abs(p[3*peak+2])<.005)
    for(const i of held)assert.ok(Math.abs(p[3*i+2]-sign*.009)<1e-6)
  }
})

test('a high waistband lifts the jacket in a slope, without a ridge',()=>{
  // A strip of cloth over trousers that stand 25 mm out, from one row down.
  const cols=9,rows=61,n=cols*rows,edges=[],at=(i,j)=>j*cols+i
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    if(i<cols-1)edges.push(at(i,j),at(i+1,j))
    if(j<rows-1)edges.push(at(i,j),at(i,j+1))
  }
  const before=new Float32Array(3*n),p=before.slice(),links={of:Uint32Array.from({length:n},(_,i)=>i),edges:Uint32Array.from(edges)}
  for(let j=30;j<rows;j++)for(let i=0;i<cols;i++)p[3*at(i,j)+2]=.025-.0004*(j-30)
  easePush(before,p,links)
  const z=Array.from({length:rows},(_,j)=>p[3*at(4,j)+2])
  // The layers are kept 3.5 mm apart, so the crest may be 2 mm lower.
  for(let j=30;j<rows;j++)assert.ok(z[j]>=.023-.0004*(j-30),'covered '+j+' '+z[j])
  for(let j=1;j<rows-1;j++)assert.ok(Math.abs(z[j-1]-2*z[j]+z[j+1])<.0025,'ridge at '+j)
  // A small push stays local, as before.
  p.fill(0)
  for(let i=0;i<cols;i++)p[3*at(i,30)+2]=.003
  easePush(before,p,links)
  assert.ok(p[3*at(4,30)+2]>=.003-1e-6&&p[3*at(4,5)+2]<1e-4)
})

test('a crease of the trousers does not come through the back of the jacket',()=>{
  const plane=(cols,rows,step,z)=>{
    const positions=[],indices=[],edges=[]
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const k=j*cols+i
      positions.push((i-(cols-1)/2)*step,j*step,z(i-(cols-1)/2))
      if(i<cols-1)edges.push(k,k+1)
      if(j<rows-1)edges.push(k,k+cols)
      if(i<cols-1&&j<rows-1)indices.push(k,k+1,k+cols,k+1,k+cols+1,k+cols)
    }
    return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices),edges:Uint32Array.from(edges)}
  }
  // The crest is 20 mm high on a 6 mm base. Its sides are the nearest faces.
  const coat=plane(21,9,.007,()=>0),trousers=plane(21,11,.003,x=>x?-.004:.016),n=coat.positions.length/3
  trousers.positions.forEach((v,i)=>{trousers.positions[i]=i%3===0?v+.0002:i%3===1?3*v-.004:v})
  const p=coat.positions.slice(),of=Uint32Array.from({length:n},(_,i)=>i),sides=new Uint8Array(n).fill(1)
  clearFolds(p,sides,coat.indices,{of,edges:coat.edges},[layerTree(trousers)],.003)
  assert.ok(Math.abs(p[3*(4*21+10)+2]-.019)<.002,'crest '+p[3*(4*21+10)+2])
  assert.equal(p[3*(4*21+3)+2],0)
  // The sleeves are left alone.
  const q=coat.positions.slice()
  clearFolds(q,sides.fill(2),coat.indices,{of,edges:coat.edges},[layerTree(trousers)],.003)
  assert.deepEqual(q,coat.positions)
})

test('a rolled pullover lifts the sleeve and both sides of the lapel, without reaching the far arm',()=>{
  const sheet=(z,reverse=false)=>layerTree({
    positions:Float32Array.of(-.1,-.1,z,.1,-.1,z,0,.1,z),
    indices:reverse?Uint32Array.of(0,2,1):Uint32Array.of(0,1,2)
  })
  const inner=sheet(.016),trousers=sheet(.028),arm=sheet(.043)
  const links={of:Uint32Array.of(0,1,2),edges:Uint32Array.of(0,1,1,2,2,0)}
  const points=Float32Array.of(-.005,-.005,0,.005,-.005,0,0,.005,0)
  const knit={over:new Uint8Array(3),sleeves:[inner],skin:sheet(-.01)}
  const check=(side,indices,expected)=>{
    const p=points.slice()
    clearFolds(p,new Uint8Array(3).fill(side),indices,links,[inner,trousers,arm],.003,knit)
    for(let j=2;j<p.length;j+=3)assert.ok(Math.abs(p[j]-expected)<1e-6)
  }
  check(2,links.of,.019)
  check(3,links.of,.019)
  check(1,links.of,.031)
  knit.over.fill(2)
  check(1,Uint32Array.of(0,2,1),.031)
  // A raised sleeve sits opposite the ribs with just 12 mm of room.
  const p=Float32Array.of(0,0,.025,0,0,-.015,0,0,.002)
  const body=sheet(.022,true),waistband=sheet(.012,true)
  assert.ok(limitLift(new Float32Array(p.length),p,body,[waistband]))
  assert.ok(Math.abs(p[2]-.009)<1e-6)
  assert.deepEqual(p.slice(3),Float32Array.of(0,0,-.015,0,0,.002))
  // Same direction and back face, but the jacket is moving away from
  // the shoulder to clear the top of a fastener on the inner garment.
  const raised=Float32Array.of(0,0,.025)
  assert.equal(limitLift(new Float32Array(3),raised,sheet(-.01),[waistband]),false)
  assert.deepEqual(raised,Float32Array.of(0,0,.025))
})

test('a rib between jacket samples lifts its face but leaves openings and covered folds alone',()=>{
  const sheet=(z,reverse=false)=>layerTree({
    positions:Float32Array.of(-.05,-.05,z,.05,-.05,z,0,.05,z),
    indices:reverse?Uint32Array.of(0,2,1):Uint32Array.of(0,1,2)
  })
  const links={of:Uint32Array.of(0,1,2),rim:new Uint8Array(3)}
  const collar=new Uint8Array(3),coat=sheet(0)
  const knit={over:new Uint8Array(3),skin:sheet(-.02),
    sleeves:[{positions:Float32Array.of(-.001,0,.006,.001,0,.003,0,.001,.001)}]}
  const check=(expected,outer=coat)=>{
    const p=outer.positions.slice()
    assert.equal(coverKnit(outer,p,links,knit,collar,.005),expected>0)
    for(let j=2;j<9;j+=3)assert.ok(Math.abs(p[j]-expected)<1e-6)
    assert.equal(outer.positions[2],0)
  }
  check(.011)
  knit.sleeves[0].positions=Float32Array.of(0,.001,.001,.001,0,.003,-.001,0,.006)
  check(.011)
  for(const mark of [knit.over,links.rim,collar]){
    mark[0]=1
    check(0)
    mark[0]=0
  }
  // The knit already lies under an outer panel.
  const double=(a,b)=>layerTree({positions:Float32Array.of(...a.positions,...b.positions),
    indices:Uint32Array.of(...a.triangles,...b.triangles.map(i=>i+3))})
  check(0,double(coat,sheet(.024)))
  // A sleeve beside the torso must not be pulled across the body.
  knit.skin=double(sheet(-.01),sheet(.03,true))
  check(0)
  knit.skin=sheet(-.01,true)
  check(0)
})

test('a sleeve that swings far below the arm still covers the shirt',()=>{
  const rows=21,cols=24
  // A tube along x. It can hang below the axis and reach further on one side.
  const tube=(radius,hang=0,from=-.2)=>{
    const positions=[],indices=[]
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const a=2*Math.PI*i/cols,k=j*cols+i,next=j*cols+(i+1)%cols
      positions.push(from+(.2-from)*j/(rows-1),radius*Math.cos(a)-(Math.cos(a)<0?hang*-Math.cos(a):0),radius*Math.sin(a))
      if(j<rows-1)indices.push(k,next,k+cols,next,next+cols,k+cols)
    }
    return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices)}
  }
  const none={positions:new Float32Array(),indices:new Uint32Array()}
  const reverse=({positions,indices})=>({positions,indices:indices.map((_,i)=>indices[i-i%3+2-i%3])})
  const shirt=tube(.045),skin=layerTree(tube(.04)),n=rows*cols,edges=[]
  for(let k=0;k<shirt.indices.length;k+=3)edges.push(shirt.indices[k],shirt.indices[k+1],shirt.indices[k],shirt.indices[k+2])
  // The sleeve ends at x=-.1, short of the cuff, and hangs 75 mm low.
  const sleeve=tube(.055,.06,-.1),links={of:Uint32Array.from({length:n},(_,i)=>i),edges:Uint32Array.from(edges),
    rim:Uint8Array.from({length:n},(_,i)=>i<cols||i>=n-cols?1:0)}
  const under=pressUnder(shirt.positions,new Uint8Array(n).fill(2),{inner:partTrees({trunk:none,arms:sleeve}),
    sheets:partTrees({trunk:sleeve,arms:reverse(sleeve)})},{trunk:null,arms:skin},.001,links,new Uint8Array(n))
  // Look along the lowest line of the arm: a cuff in view, then all hidden.
  const low=Array.from({length:rows},(_,j)=>under[j*cols+cols/2])
  assert.ok(low.slice(0,5).every(v=>v!==2),'cuff '+low.join(''))
  assert.ok(low.slice(11,-1).every(v=>v===2),'sleeve '+low.join(''))
})

test('the placket margin follows each cut across grain rotations and changes of spacing',()=>{
  const groups=['frontLeft','frontRight','placket','back'].map(id=>({id}))
  for(const n of [4,24]){
    // Two transverse strips, the shorter one cut across the grain.
    const p=[],panelIds=[],edges=[],seams=[]
    for(let side=0;side<2;side++){
      const start=panelIds.length
      for(let i=0;i<=n;i++){
        panelIds.push(side)
        p.push(side?0:i*.25/n,side?-i*.125/n:0)
        if(i<n)edges.push(start+i,start+i+1)
      }
      seams.push([start,2*n+2+side],[start+n,2*n+4+side])
    }
    panelIds.push(2,2,3,3)
    p.push(.017,0,-.017,0,.25,0,-.125,0)
    const pattern={groups,panelIds,seams,rest2d:p},base=panelIds.length
    const of=Uint32Array.from({length:base+edges.length/2},(_,i)=>i)
    for(const [a,b] of seams)of[b]=a
    const mask=placketMargin(pattern,{of},edges)
    for(let side=0;side<2;side++){
      const start=side*(n+1)
      for(let i=0;i<=n;i++)assert.equal(mask[start+i],Number(i<=n/2))
      assert.equal(mask[base+side*n],1)
      assert.equal(mask[base+side*n+n-1],0)
    }
    // Opening one seam does not bridge it or change the other half.
    of[2*n+3]=2*n+3
    const open=placketMargin(pattern,{of},edges)
    assert.equal(open[1],1)
    assert.equal(open[n+2],0)
    assert.equal(open[2*n+3],1)
  }
})

test('keeping the placket in view under the V does not lift the coat over the button',()=>{
  const plane=(z,flip=false)=>layerTree({positions:Float32Array.of(-.05,-.05,z,.05,-.05,z,0,.05,z),
    indices:flip?Uint32Array.of(0,2,1):Uint32Array.of(0,1,2)})
  const links={of:Uint32Array.of(0),edges:new Uint32Array(),rim:Uint8Array.of(0)}
  const skin={trunk:plane(0),arms:null},coat=plane(.012)
  const cover={inner:{trunk:coat,arms:null},sheets:{trunk:coat,arms:plane(.012,true)}}
  const covered=show=>{
    const p=Float32Array.of(0,0,.007)
    const [state]=pressUnder(p,Uint8Array.of(1),cover,skin,.001,links,Uint8Array.of(0),null,Uint8Array.of(show))
    return {p,state}
  }
  const body=covered(0),placket=covered(1)
  assert.equal(body.state,2)
  assert.equal(placket.state,1)
  assert.deepEqual(placket.p,body.p)
})

test('a collar remains visible when the contact mesh has no trunk',()=>{
  const p=Float32Array.of(0,1,0),part={trunk:null,arms:null}
  const links={of:Uint32Array.of(0),edges:new Uint32Array(),rim:Uint8Array.of(1)}
  const seen=pressUnder(p,Uint8Array.of(1),{inner:part,sheets:part},part,.001,links,Uint8Array.of(1))
  assert.equal(seen[0],0)
  assert.deepEqual(p,Float32Array.of(0,1,0))
})

test('only the collar leaf rests on the shoulder when lifted above its support',()=>{
  const support=layerTree({positions:Float32Array.of(-.05,-.05,0,.05,-.05,0,0,.05,0),indices:Uint32Array.of(0,1,2)})
  const p=Float32Array.of(0,0,.015,0,0,.015,0,0,.015,0,0,.001,0,.06,.015)
  clearTurned(p,Uint8Array.of(2,2,1,2,2),()=>true,support,.002,i=>i!==1)
  const expected=[.004,.015,.015,.002,.015]
  for(const [i,z] of expected.entries())assert.ok(Math.abs(p[3*i+2]-z)<1e-6)
})

test('laying down a collar rim gives a gentle slope up to the roll and keeps opposing lifts',()=>{
  const support=layerTree({positions:Float32Array.of(-.1,-.1,0,.1,-.1,0,0,.1,0),indices:Uint32Array.of(0,1,2)})
  for(const step of [.0025,.005]){
    const n=Math.round(.025/step)+2,over=new Uint8Array(n).fill(2,0,n-1)
    const before=new Float32Array(3*n),edges=[],down=new Set()
    for(let i=0;i<n;i++){
      before.set([i*step,0,.012],3*i)
      if(i)edges.push(i-1,i)
    }
    const p=before.slice()
    clearTurned(p,over,()=>true,support,.002,i=>i===0,down)
    p[3*(n-2)+2]+=.001
    easeCollar(before,p,{edges:Uint32Array.from(edges)},new Uint8Array(n).fill(1),{down,over})
    for(let i=0;i<n-2;i++)assert.ok(Math.abs(p[3*i+2]-(.004+.2*i*step))<1e-6)
    assert.ok(Math.abs(p[3*(n-2)+2]-.013)<1e-6)
    assert.equal(p.at(-1),before.at(-1))
  }
})

test('pressure at the lapel edge eases along the shirt collar without pulling the placket',()=>{
  const n=16,before=new Float32Array(n*3),collar=new Uint8Array(n).fill(1,1),edges=[]
  for(let i=1;i<n;i++){
    before[3*i]=i*.004
    edges.push(i-1,i)
  }
  const links={edges:Uint32Array.from(edges)}
  for(const sign of [1,-1]){
    const p=before.slice()
    p[5]=sign*.024
    easeCollar(before,p,links,collar)
    assert.equal(p[2],0)
    assert.ok(Math.abs(p[5]-sign*.024)<1e-6)
    for(let i=2;i<n;i++)assert.ok(distance(p,i-1,i)<.005)
    assert.equal(p.at(-1),0)
  }
})

test('a swinging sleeve clears the cuff on its own wrist even after a large lateral shift',()=>{
  // The open cuff face is 22 mm outside the independently solved sleeve.
  const positions=Float32Array.of(-.05,-.05,.022,.05,-.05,.022,0,.05,.022)
  const arms=layerTree({positions,indices:Uint32Array.of(0,1,2)})
  for(const side of [1,2]){
    const coat=new Float32Array(9),cuffs=new Uint8Array(3).fill(side)
    clearCovered(coat,Uint8Array.of(2,2,1),{arms,cuffs},.003,new Uint8Array(3),i=>i+1)
    assert.ok(Math.abs(coat[3*(side-1)+2]-.025)<1e-6)
    assert.equal(coat[3*(2-side)+2],0)
    assert.equal(coat[8],0)
  }
})

test('a flattened sleeve opens around its cuff without reversing, stretching or moving the elbow',()=>{
  const axis=new Vector3(.19,.8,-.5).normalize(),u=new Vector3(1,0,0).projectOnPlane(axis).normalize(),v=axis.clone().cross(u)
  const n=48,ids=Uint32Array.from({length:n*2},(_,i)=>i)
  const boundary=Array.from({length:n},(_,i)=>[i,(i+1)%n]).flat()
  const [end]=sleeveEnds({of:ids,boundary},new Uint8Array(2*n).fill(1))
  // An unstitched custom edge must not be rounded into a closed cylinder.
  assert.equal(sleeveEnds({of:ids,boundary:boundary.slice(2)},new Uint8Array(2*n).fill(1))[0],undefined)
  for(const scale of [.76,1.18])for(const sign of [1,-1]){
    const ring=(a,b,x,low,high)=>{
      const p=new Float32Array(6*n)
      for(const i of ids){
        const t=2*Math.PI*i/n
        axis.clone().multiplyScalar(i<n?low:high).addScaledVector(u,x+a*Math.cos(t))
          .addScaledVector(v,b*Math.sin(t)).multiplyScalar(scale).toArray(p,3*i)
      }
      return p
    }
    const coat=ring(.078,sign*.03,.031,.018,.31),shirt=ring(.045,.045,0,0,.067)
    const initial=coat.slice(),length=p=>end.ring.reduce((s,i)=>s+distance(p,i,(i+1)%n),0)
    fitSleeveEnd(coat,end,shirt,end,.003)
    assert.ok(Math.abs(length(coat)/length(initial)-1)<.01)
    assert.deepEqual(coat.subarray(3*n),initial.subarray(3*n))
    for(const i of end.ring){
      const point=j=>new Vector3().fromArray(coat,3*j).projectOnPlane(axis)
      const a=point(i),b=point((i+1)%n)
      assert.ok(a.length()>.045*scale+.0025)
      assert.ok(sign*axis.dot(a.cross(b))>0)
    }
  }
})

test('an asymmetric shirt keeps its cuff openings in still and moving views under a long sleeve',()=>{
  const {body,frame,armStart}=wearer(.9,.88)
  longerArm(body,frame,armStart,1)
  const posed=lowerArms(body,{...frame,positions:frame.restPositions,joints:frame.restJoints},armStart,58)
  const make=pattern=>meshPattern(normalizePattern(pattern,'custom',true),{body,frame:posed})
  const shirt=make(draftShirt(body,posed)),coat=make(draftJacket(body,posed,{sleeveLength:45}))
  const skin=layerTree({positions:posed.positions,indices:body.triangles}),parts=bodyParts(body,{positions:posed.positions,triangles:body.triangles})
  const inner=layer(shirt),low=displayMesh(inner,shirt),high=displayMesh(layer(coat),coat)
  low.sync(skin,[],parts)
  const free=low.attrs.position.slice()
  high.sync(skin,[inner],parts)
  const drawn=low.showing(new Uint32Array(low.indices.length))
  const cuffs=shirt.groups.filter(g=>/^cuff/.test(g.id))
  assert.equal(cuffs.length,2)
  for(const {start,count} of cuffs){
    const indices=low.indices.subarray(4*start,4*(start+count))
    assert.deepEqual(drawn.subarray(4*start,4*(start+count)),indices)
    // The distal edge is the minimum V in this unrotated draft.
    const hem=indices.reduce((v,i)=>Math.min(v,low.uv[2*i+1]),Infinity)
    for(const i of indices)if(low.uv[2*i+1]<hem+1e-5)
      for(let k=3*i;k<3*i+3;k++)assert.ok(Math.abs(low.attrs.position[k]-free[k])<.0005)
  }
  const covered=low.attrs.position.slice()
  low.hide(body,posed.joints)
  for(const {start,count} of cuffs)for(const i of low.indices.subarray(4*start,4*(start+count)))
    for(let k=3*i;k<3*i+3;k++)assert.equal(low.attrs.position[k],covered[k])
  low.sync(skin,[],parts)
  assert.deepEqual(low.attrs.position,free)
})

test('the solver leaves room for a shirt, but not on the hands',()=>{
  const {body,frame,armStart}=wearer(),posed=lowerArms(body,frame,armStart,64)
  const skin=jacketClearance(body,posed),moved=i=>Math.hypot(...[0,1,2].map(k=>skin[3*i+k]-posed.positions[3*i+k]))
  let chest=0
  for(let i=0;i<posed.positions.length/3;i++){
    const [x,y]=frame.positions.subarray(3*i,3*i+2)
    if(Math.abs(x)<.08&&y>1.1&&y<1.3)chest=Math.max(chest,moved(i))
  }
  assert.ok(chest>.005&&chest<.03)
  assert.equal(weld(meshPattern(cut(body,posed),{body,frame:posed})).groups.length>5000,true)
})

test('the shoulder shares light across sewn tips and midpoints, stopping at open and turned edges',()=>{
  // Three separately cut triangles meet at one tip. Two share the front's
  // shoulder and cap edges, with different UVs and slopes on either side.
  const pattern={jacket:true,positions:Float32Array.of(0,0,0, 1,0,0, 0,1,0,
    0,0,0, 0,-1,-.5, 1,0,0, 0,0,0, 0,1,0, -1,0,-.5),
    indices:Uint32Array.from({length:9},(_,i)=>i),panelIds:Uint8Array.of(0,0,0,1,1,1,2,2,2),
    groups:['frontLeft','backLeft','sleeveLeft'].map((id,i)=>({id,start:i*3,count:3})),
    seams:[[0,3],[1,5],[0,6],[2,7]],turned:new Uint8Array(9),uv:Float32Array.from({length:18},(_,i)=>i)}
  function light(){
    const d=displayMesh(layer(pattern),pattern)
    d.sync(null)
    const raw=normals(d.attrs.position,d.indices),n=raw.slice()
    shadeShoulders(n,d.shoulderJoins)
    for(const i of [4,8,10])assert.deepEqual(n.slice(3*i,3*i+3),raw.slice(3*i,3*i+3))
    assert.notEqual(d.uv[0],d.uv[6])
    return i=>n.slice(3*i,3*i+3)
  }
  const joined=light()
  for(const [a,b] of [[0,3],[0,6],[1,5],[2,7],[9,14],[11,15]])assert.deepEqual(joined(a),joined(b))
  pattern.turned[1]=2
  pattern.seams[3][2]={strength:0}
  const split=light()
  for(const [a,b] of [[1,5],[2,7],[9,14],[11,15]])assert.notDeepEqual(split(a),split(b))
})

test('a moving jacket and a deferred reveal keep the editor shoulder shading',async()=>{
  const {createLoose}=await import('../../src/clothing/loose.js')
  const {encodePreview}=await import('../../src/motion/preview-encode.js')
  const {previewDecoder,joinSections}=await import('../../src/motion/preview-decode.js')
  const {openPreview}=await import('../../src/motion/preview-cache.js')
  const stand=wearer(),item=sewnPreset({id:'suitJacket',name:'Jacket'},stand)
  const coat=createLoose(stand.body,item,stand.frame)
  const body={anchor:Float32Array.of(0,0,0,1,0,0,0,1,0),triangles:Uint32Array.of(0,1,2)}
  const blank=new Float32Array(0),head={anchor:blank,teeth:blank,eyeLeft:blank,eyeRight:blank,lashes:blank,raw:blank}
  const model={head,values:blank,positions:body.anchor,joints:blank,rotations:blank,dynamics:{loads:[0,0]}}
  let player
  try{
    coat.update(stand.frame,item,0)
    const mesh=coat.group.children[0],g=mesh.geometry,n=g.attributes.normal.array
    assert.ok(g.userData.shoulderJoins?.length)
    assert.notDeepEqual(n,normals(g.attributes.position.array,g.index.array))
    const sample=encodePreview()(model,[{mesh,id:item.id}])
    const {samples,layouts}=joinSections([{samples:[sample]}],0)
    const decode=previewDecoder(body,samples,layouts,1)
    assert.deepEqual(decode({index:0}).shading[0],n)
    const client={postMessage(r){this.onmessage({data:decode({...r,hidden:[item.id]})})},release(){}}
    player=openPreview(body,model,[item],client,{layouts,count:1,fps:1,length:1},decode({index:0,hidden:[item.id]}))
    assert.deepEqual(player.pose(0).preview.group.children[0].geometry.attributes.normal.array,n)
  }finally{player?.dispose();coat.dispose()}
})

test('the facing of a lapel is drawn on its right side',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame}),view=displayMesh(layer(mesh),mesh)
  view.sync(null,[])
  const p=view.attrs.position,at=i=>new Vector3().fromArray(p,3*i),{start,count}=mesh.groups.find(g=>g.id==='frontLeft')
  let faces=0,ahead=0
  for(let t=start;t<start+count;t+=3){
    if(!mesh.indices.subarray(t,t+3).every(i=>mesh.turned[i]===2))continue
    for(let k=4*t;k<4*t+12;k+=3){
      const [a,b,c]=[0,1,2].map(j=>at(view.indices[k+j]))
      faces++
      if(b.sub(a).cross(c.sub(a)).z>0)ahead++
    }
  }
  assert.ok(faces>200)
  assert.ok(ahead>.98*faces)
  // The cloth below keeps its order for the solver.
  assert.equal(view.topology.length,view.indices.length)
})

test('assistants can read a suit jacket and write it back',()=>{
  const {body,frame}=wearer(),{pattern}=sewnPreset({id:'suitJacket',name:'Suit jacket'},{body,frame})
  const {pattern:schema}=commands.humanoit_read_pattern.outputSchema.shape
  assert.deepEqual(schema.parse(pattern),pattern)
  assert.throws(()=>schema.parse({...pattern,jacket:{...pattern.jacket,lapel:1e4}}))
})

test('each jacket sleeve follows the length and wrist of its own arm',()=>{
  for(const [side,other,sign] of [['Right','Left',-1],['Left','Right',1]]){
    const {body,frame,armStart}=wearer(),before=draftJacket(body,frame)
    longerArm(body,frame,armStart,sign)
    const after=draftJacket(body,frame),panel=(p,id)=>p.panels.find(q=>q.id===id)
    const buttons=p=>p.buttons.filter(b=>b.panel==='sleeve'+side).map(b=>b.y)
    for(const id of ['sleeve','underSleeve'])assert.deepEqual(panel(before,id+other),panel(after,id+other))
    for(const [id,hem] of [['sleeve',5],['underSleeve',3]]){
      const [a,b]=[before,after].map(p=>panel(p,id+side).points)
      assert.ok(Math.abs(b[hem].y-a[hem].y-80)<1,id)
      assert.ok(Math.abs(b[hem].x-b[hem+1].x)>Math.abs(a[hem].x-a[hem+1].x),id)
    }
    // The cuff buttons move down with the longer sleeve.
    buttons(after).forEach((y,i)=>assert.ok(Math.abs(y-buttons(before)[i]-80)<1))
    const mesh=meshPattern(normalizePattern(after,'custom',true),{body,frame})
    assert.equal(openings(mesh),3)
  }
})

test('whole-garment dye leaves the jacket buttons alone, but not a cloth panel of that name',()=>{
  const {body,frame}=wearer(),item=sewnPreset({id:'suitJacket',name:'Suit jacket'},{body,frame})
  const {frontLeft,frontRight,whole,buttons}=item.regions
  assert.equal(frontLeft.material.shader,'fineWoven')
  assert.equal(frontRight.material.shader,frontLeft.material.shader)
  assert.ok(frontLeft.material.dyeVariation>0&&frontLeft.material.fiberNap>0)
  assert.ok(frontLeft.physical.bend>whole.physical.bend)
  assert.equal(buttons.material.weaveContrast,0)
  const {color}=item.regions.buttons.material
  editRegion(item,'whole','material','color','#aabbcc')
  setFabric(item,'whole','denim')
  assert.equal(item.regions.buttons.material.color,color)
  assert.equal(item.regions.collar.fabric,'denim')
  const pattern=structuredClone(item.pattern),panel=pattern.panels.find(p=>p.id==='sideLeft')
  panel.id='buttons'
  delete pattern.buttons
  for(const seam of pattern.seams)for(const end of [seam.a,seam.b])if(end.panel==='sideLeft')end.panel='buttons'
  const plain=createGarment('custom',{pattern})
  editRegion(plain,'whole','material','color','#aabbcc')
  setFabric(plain,'whole','denim')
  assert.equal(plain.regions.buttons.material.color,'#aabbcc')
  assert.equal(plain.regions.buttons.fabric,'denim')
})

test('a line of thread follows the front edges, the lapels and the collar',()=>{
  const {body,frame}=wearer(),mesh=meshPattern(cut(body,frame),{body,frame}),view=displayMesh(layer(mesh),mesh)
  assert.deepEqual(mesh.groups.filter(g=>g.topstitch).map(g=>g.id).sort(),['collar','frontLeft','frontRight'])
  assert.ok(view.attrs.edgeDistance.every(Number.isFinite))
  const {map}=weld(mesh),uses=new Map(),key=(i,j)=>Math.min(map[i],map[j])*65536+Math.max(map[i],map[j])
  const each=visit=>{for(let k=0;k<mesh.indices.length;k++)visit(mesh.indices[k],mesh.indices[k-k%3+(k+1)%3])}
  each((i,j)=>uses.set(key(i,j),(uses.get(key(i,j))??0)+1))
  let sewn=0,open=0
  each((i,j)=>{
    if(mesh.groups[mesh.panelIds[i]].id!=='collar')return
    // Every open edge of the collar carries it, no seam does.
    const near=mesh.topstitch[i]<1e-6&&mesh.topstitch[j]<1e-6
    if(uses.get(key(i,j))===1){open++;assert.ok(near)}
    else if(mesh.panelIds[i]!==mesh.panelIds[j]&&near)sewn++
  })
  assert.ok(open>40)
  assert.equal(sewn,0)
})

test('a streamed shirt keeps one index and hiding the jacket restores the original shirt immediately',async()=>{
  const {createLoose}=await import('../../src/clothing/loose.js')
  const {body,frame}=wearer(),scene=new Group()
  const [shirt,suit]=['dressShirt','suitJacket'].map(id=>sewnPreset({id,name:id},{body,frame}))
  const low=createLoose(body,shirt,frame),high=createLoose(body,suit,frame,{layer:1})
  scene.add(low.group,high.group)
  try{
    low.update(frame,shirt,0)
    const geo=low.group.children[0].geometry,index=geo.index.array.slice(),free=geo.attributes.position.array.slice()
    high.update(frame,suit,0,'',[low.cloth])
    assert.notDeepEqual(geo.index.array,index)
    const covered=geo.attributes.position.array.slice()
    low.preparePlayback(frame.joints)
    assert.deepEqual(geo.index.array,index)
    assert.notDeepEqual(geo.attributes.position.array,covered)
    assert.ok(geo.attributes.position.array.every(Number.isFinite))
    high.group.visible=false
    low.update(frame,shirt,0)
    assert.deepEqual(geo.index.array,index)
    assert.deepEqual(geo.attributes.position.array,free)
  }finally{low.dispose();high.dispose()}
})

test('Dynamic waits for the pullover and reads the imported mesh below a jacket',async t=>{
  const {previewCloth}=await import('../../src/motion/preview-cloth.js')
  const {patternSurface}=await import('../../src/clothing/loose.js')
  const {body,frame}=wearer(),item=sewnPreset({id:'suitJacket',name:'Suit jacket'},{body,frame})
  const pattern=meshPattern(item.pattern,{body,frame,item,layer:2}),view=displayMesh(patternSurface(pattern,item),pattern)
  const items=[item,{id:'knit',type:'hoodie'},{id:'import',type:'projectGarment'}]
  const index=Uint32Array.of(0,1,2),triangle=Float32Array.of(8,0,0,9,0,0,9,1,0)
  const meshes=[{id:item.id,index:view.indices,count:view.attrs.position.length/3},
    {id:'knit',index,count:3},{id:'import',index,count:3}]
  const positions=[frame.positions],read=new Set()
  positions[6]=new Float32Array(view.attrs.position.length)
  positions[6].set(pattern.positions)
  let ready=false
  for(const slot of [7,8])Object.defineProperty(positions,slot,{get(){
    assert.ok(ready)
    read.add(slot)
    return triangle
  }})
  const sample={id:0,positions,joints:frame.joints,rotations:frame.rotations,strain:[new Float32Array(view.attrs.strain.length)]}
  t.mock.method(globalThis,'fetch',async(url,{body})=>Response.json({result:JSON.parse(body).positions,stats:{backend:'cpu'}}))
  const knitReady=new Promise(resolve=>setImmediate(()=>{ready=true;resolve()}))
  await previewCloth({body,model:frame,items,rebuild:true},[sample],[{meshes}],undefined,knitReady)
  assert.deepEqual([...read],[7,8])
})

test('Dynamic keeps the shirt below the jacket and both sleeves on the arms',async t=>{
  const {previewCloth}=await import('../../src/motion/preview-cloth.js')
  const {patternSurface}=await import('../../src/clothing/loose.js')
  const {body,frame,armStart}=wearer(),turns=[56,64],poses=turns.map(a=>lowerArms(body,frame,armStart,a))
  const items=['suitJacket','dressShirt'].map(id=>sewnPreset({id,name:id},{body,frame})),bodies=[]
  const patterns=items.map(item=>meshPattern(item.pattern,{body,frame,item}))
  const views=patterns.map((p,i)=>displayMesh(patternSurface(p,items[i]),p))
  const layouts=[{meshes:items.map((item,i)=>({id:item.id,index:views[i].indices,count:views[i].attrs.position.length/3}))}]
  const samples=poses.map(pose=>{
    const positions=[pose.positions]
    views.forEach((view,i)=>{
      positions[6+i]=new Float32Array(view.attrs.position.length)
      positions[6+i].set(patterns[i].positions)
    })
    return {id:0,positions,joints:pose.joints,rotations:Float32Array.of(0,0,0,1),strain:views.map(v=>new Float32Array(v.attrs.strain.length))}
  })
  // Echo the starting positions to isolate the layers from the solver.
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const data=JSON.parse(body),start=Buffer.from(data.positions,'base64')
    if(data.count>1)bodies.push(data.body)
    return Response.json({result:Buffer.concat(Array(data.count).fill(start)).toString('base64'),stats:{backend:'cpu',seconds:1}})
  })
  const stats=await previewCloth({body,model:frame,items,rebuild:true},samples,layouts)
  // The jacket settles over its own, roomier skin.
  assert.equal(bodies.length,2)
  assert.notEqual(bodies[0],bodies[1])
  assert.equal(stats.seconds,2)
  const [coat,shirt]=samples[0].positions.slice(6)
  assert.ok(coat.every(Number.isFinite)&&shirt.every(Number.isFinite))
  for(const [name,hand] of [['sleeveLeft','hand_l'],['sleeveRight','hand_r']]){
    const wrist=new Vector3().fromArray(poses[0].joints,3*body.jointNames.indexOf(hand)),{start,count}=patterns[0].groups.find(g=>g.id===name)
    let near=Infinity
    for(const i of patterns[0].indices.subarray(start,start+count))near=Math.min(near,wrist.distanceTo(new Vector3().fromArray(coat,3*i)))
    assert.ok(near<.09,name+' '+near)
  }
  // Below the jacket, the shirt never spans the open air under an arm.
  const {trunk,arms}=bodyParts(body,{positions:poses[0].positions,triangles:body.triangles})
  const inside=p=>Math.abs(p.x)<.13||[trunk,arms].some(t=>t.closest(p.x,p.y,p.z,.2)&&t.dx*t.nx+t.dy*t.ny+t.dz*t.nz<.004)
  let covered=0,out=0
  const middle=new Vector3(),index=views[1].indices.subarray(0,4*patterns[1].groups.at(-1).start)
  const rest=patterns[1].positions
  for(let k=0;k<index.length;k+=3){
    if(index[k]>=rest.length/3||index[k]===index[k+1])continue
    const [x,y]=rest.subarray(3*index[k])
    if(Math.abs(x)<.12||Math.abs(x)>.24||y<1.16||y>1.3)continue
    middle.set(0,0,0)
    for(let v=0;v<3;v++)for(let c=0;c<3;c++)middle.setComponent(c,middle.getComponent(c)+shirt[3*index[k+v]+c]/3)
    covered++
    if(!inside(middle))out++
  }
  assert.ok(covered>40,'covered '+covered)
  assert.equal(out,0)
})
