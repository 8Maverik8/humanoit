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
import {displayMesh} from '../../src/clothing/loose-surface.js'
import {layerTree} from '../../src/clothing/cloth-contact.js'
import {commands} from '../../src/automation/outfit-protocol.js'
import {sewnPreset} from '../../src/clothing/sewn-presets.js'
import {weld} from '../../src/clothing/pattern-weld.js'
import {clearFolds,easePush,partTrees,pressUnder} from '../../src/clothing/loose-cover.js'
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
  // Cloth out of sight is not drawn, and the cuffs and the collar are.
  const drawn=low.showing(new Uint32Array(low.indices.length)),shown=id=>{
    const {start,count}=shirt.groups.find(g=>g.id===id)
    let n=0
    for(let k=4*start;k<4*(start+count);k+=3)if(drawn[k]!==drawn[k+1])n++
    return n/(4*count/3)
  }
  assert.ok(shown('back')<.2)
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

test('a collar remains visible when the contact mesh has no trunk',()=>{
  const p=Float32Array.of(0,1,0),part={trunk:null,arms:null}
  const links={of:Uint32Array.of(0),edges:new Uint32Array(),rim:Uint8Array.of(1)}
  const seen=pressUnder(p,Uint8Array.of(1),{inner:part,sheets:part},part,.001,links,Uint8Array.of(1))
  assert.equal(seen[0],0)
  assert.deepEqual(p,Float32Array.of(0,1,0))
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
  const knitReady={then(resolve){ready=true;resolve()}}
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
