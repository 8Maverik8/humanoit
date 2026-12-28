// Synthetic bodies and garments only: a tube with a neck above it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {fitClothing,clothingFitLimits,wearAsStored,seams} from '../../src/metahuman/clothing-fit.js'

const jointNames=['root','head','arm_l','arm_r']
const columns=64,rows=48,step=.025

// A tube around the y axis in metres. Weights differ from vertex to vertex: they
// vary with the side, and with the height and depth.
function tube(radius,from,count,flip=false,around=columns){
  const points=[],triangles=[],columns=around
  for(let r=0;r<count;r++)for(let c=0;c<columns;c++){
    const a=2*Math.PI*c/columns
    points.push([radius*Math.sin(a),from+step*r,radius*Math.cos(a)])
  }
  for(let r=0;r+1<count;r++)for(let c=0;c<columns;c++){
    const a=r*columns+c,b=r*columns+(c+1)%columns,d=a+columns,e=b+columns
    triangles.push(...flip?[a,b,d,b,e,d]:[a,b,e,a,e,d])
  }
  return {points,triangles}
}
const weightsOf=([x,y,z])=>{
  const side=Math.max(-1,Math.min(1,x/.2)),up=Math.max(0,Math.min(1,(y+z/2)/1.6))
  return [[0,.6*(1-up)],[1,.6*up],[2,.4*(1+side)/2],[3,.4*(1-side)/2]]
}
// A smooth change of shape, from the source body to the character. It moves
// nothing up or down, which the projection of the neck could not see.
const deform=([x,y,z])=>[x*1.04+.002*Math.sin(3*y),y,z*.97+.01*(y-.6)**2]
// Metres, y up, to the centimetres with z up of a package.
const stored=points=>Float32Array.from(points.flatMap(([x,y,z])=>[100*x,100*z,100*y]))

function scene({radius=.175,around=columns}={}){
  const body=tube(.16,0,rows),neck=tube(.12,step*(rows-1)+.01,8),shirt=tube(radius,.611,26,false,around)
  // Two mesh vertices are split by a UV seam: the first column is there twice.
  const meshVertex=[...shirt.points.keys()]
  const triangles=shirt.triangles.slice()
  const copies=new Map()
  triangles.forEach((v,i)=>{
    if(v%around===0&&i%2){
      if(!copies.has(v)){copies.set(v,meshVertex.length);meshVertex.push(v)}
      triangles[i]=copies.get(v)
    }
  })
  const skin=points=>({influences:4,indices:Uint16Array.from(points.flatMap(p=>weightsOf(p).map(x=>x[0]))),
    weights:Float32Array.from(points.flatMap(p=>weightsOf(p).map(x=>x[1])))})
  const joint=(name,parent,x,y)=>({name,parent,rotation:[0,0,0,1],translation:[x,0,y],scale:[1,1,1]})
  const source={
    garment:{vertexCount:shirt.points.length,positions:stored(meshVertex.map(v=>shirt.points[v])),
      meshVertex:Uint32Array.from(meshVertex),triangles:Uint32Array.from(triangles),skin:skin(shirt.points)},
    skeleton:[joint('root',-1,0,0),joint('head',0,0,140),joint('arm_l',0,20,100),joint('arm_r',0,-20,100)],
    body:{positions:stored(body.points),triangles:Uint32Array.from(body.triangles),skin:skin(body.points),joints:jointNames},
    head:{positions:stored(neck.points),triangles:Uint32Array.from(neck.triangles)}
  }
  // The character: both tubes in one mesh, deformed, with other quad diagonals.
  const whole=[...body.points,...neck.points],other=tube(.16,0,rows,true)
  const influences=whole.map(weightsOf)
  const model={jointNames,
    triangles:Uint32Array.from([...other.triangles,...tube(.12,0,8,true).triangles.map(v=>v+body.points.length)]),
    restPositions:Float64Array.from(whole.flatMap(deform)),
    restJoints:Float64Array.from([0,0,0, 0,1.4,0, .2,1,0, -.2,1,0]),
    skin:{offsets:Uint32Array.from({length:whole.length+1},(_,i)=>4*i),
      jointIds:Uint32Array.from(influences.flat().map(x=>x[0])),weights:Float64Array.from(influences.flat().map(x=>x[1]))}}
  return {source,model,shirt,body}
}

const refused=(source,model,text)=>assert.throws(()=>fitClothing(source,model),
  e=>e.message.startsWith('MetaHuman clothing cannot be fitted · ')&&text.test(e.message))

test('carries a garment over a smooth change of shape and leaves the inputs alone',()=>{
  const {source,model,shirt}=scene()
  const before=structuredClone({source,model})
  const {positions,skin,measured}=fitClothing(source,model)
  assert.deepEqual({source,model},before)
  assert(measured.paired>.99&&measured.edges>.99&&measured.neck>0,JSON.stringify(measured))
  assert(measured.errorMm.p95<.5,JSON.stringify(measured.errorMm))
  let worst=0
  source.garment.meshVertex.forEach((v,s)=>{
    const expected=deform(shirt.points[v])
    worst=Math.max(worst,Math.hypot(...expected.map((x,a)=>x-positions[3*s+a])))
  })
  assert(worst<.002,'off by '+worst)
  assert.deepEqual(skin.joints,jointNames)
  assert.deepEqual(skin.bindJoints,Array.from(model.restJoints))
  // Copies of one mesh vertex stay together and keep the same weights.
  const first=new Map()
  source.garment.meshVertex.forEach((v,s)=>{
    if(!first.has(v))return first.set(v,s)
    const o=first.get(v)
    assert.deepEqual(positions.slice(3*s,3*s+3),positions.slice(3*o,3*o+3))
    assert.deepEqual(skin.weights.slice(4*s,4*s+4),skin.weights.slice(4*o,4*o+4))
  })
  assert(first.size<source.garment.meshVertex.length)
})

test('lifts cloth which lies closer than 3 mm to the skin',()=>{
  const {source,model,body}=scene()
  // A garment one millimetre above the skin of the source body.
  const g=source.garment
  g.meshVertex.forEach((_,s)=>{
    const x=g.positions[3*s]/100,z=g.positions[3*s+1]/100,scale=.161/Math.hypot(x,z)
    g.positions[3*s]*=scale;g.positions[3*s+1]*=scale
  })
  const {positions,measured}=fitClothing(source,model)
  assert(measured.lifted>0&&measured.liftMm>1,JSON.stringify(measured))
  // Distance to the axis of the deformed tube, against the skin at that height.
  for(let s=0;s<g.meshVertex.length;s++){
    const p=positions.subarray(3*s,3*s+3)
    let least=Infinity
    for(let i=0;i<columns*rows;i++){
      const q=deform(body.points[i])
      if(Math.abs(q[1]-p[1])<step)least=Math.min(least,Math.hypot(q[0]-p[0],q[2]-p[2])+Math.abs(q[1]-p[1]))
    }
    const x=p[0]-.002*Math.sin(3*p[1]),z=p[2]-.01*(p[1]-.6)**2
    const out=Math.hypot(x/1.04,z/.97)-.16
    assert(out>.0027,'vertex '+s+' is '+out+' from the skin, nearest '+least)
  }
})

test('refuses a body which does not match',()=>{
  const {source,model}=scene()
  // A tube mirrors onto itself, so two joints of different kinds change places.
  const swapped=Uint16Array.from(source.body.skin.indices,j=>[0,2,1,3][j])
  refused({...source,body:{...source.body,skin:{...source.body.skin,indices:swapped}}},model,/does not match/)
  refused(source,{...model,jointNames:['root','head','arm_l','other']},/no arm_r joint/)
  // Most of the character has no surface, so too few vertices pair.
  refused(source,{...model,triangles:model.triangles.slice(0,6*columns*20)},/does not match/)
  refused({...source,head:null},model,/no head preview/)
  const mirrored=source.skeleton.map(j=>({...j,translation:[-j.translation[0],...j.translation.slice(1)]}))
  refused({...source,skeleton:mirrored},model,/left side/)
})

// The character with its vertices moved by a function of (point, index).
const reshaped=(model,f)=>{
  const restPositions=model.restPositions.slice()
  for(let i=0;i<restPositions.length/3;i++)restPositions.set(f(Array.from(model.restPositions.slice(3*i,3*i+3)),i),3*i)
  return {...model,restPositions}
}
const radially=([x,y,z],d)=>{const s=1+d/Math.hypot(x,z);return [x*s,y,z*s]}
const bodyCount=columns*rows
// Distance of body vertices from the cloth, to know what is near it.
function closeToCloth(source){
  const at=(a,i)=>[a[3*i],a[3*i+1],a[3*i+2]]
  const cloth=Array.from({length:source.garment.meshVertex.length},(_,i)=>at(source.garment.positions,i))
  return i=>{const p=at(source.body.positions,i);return cloth.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])<=8)}
}

test('each limit refuses on its own',()=>{
  const {source,model}=scene()
  const real={...clothingFitLimits}
  assert.deepEqual(real,{nearPaired:.95,edges:.9,surfaceMm:3,sunkMm:3,stretch:2})
  const tight={nearPaired:[1.01,/does not match/],edges:[1.01,/does not match/],
    surfaceMm:[-1,/misses its own body/],sunkMm:[-1,/sink into the skin/],stretch:[.5,/pulled apart/]}
  for(const [key,[value,text]] of Object.entries(tight)){
    clothingFitLimits[key]=value
    try{refused(source,model,text)}finally{clothingFitLimits[key]=real[key]}
  }
})

test('seeds the pairs on the joints, so a character which stands higher is still paired',()=>{
  const {source,model}=scene()
  const raised={...reshaped(model,([x,y,z])=>[x,y+.1,z]),restJoints:model.restJoints.map((v,i)=>i%3===1?v+.1:v)}
  const plain=fitClothing(source,model),high=fitClothing(source,raised)
  assert.equal(high.measured.paired,plain.measured.paired)
  plain.positions.forEach((v,i)=>assert(Math.abs(high.positions[i]-v-(i%3===1?.1:0))<.001))
})

test('refuses when pairs are lost near the garment, though enough pair over the whole body',()=>{
  const {source,model}=scene()
  // A patch of 12 by 10 vertices beside the shirt loses its triangles.
  const lost=v=>v<bodyCount&&v%columns<10&&Math.floor(v/columns)>=28&&Math.floor(v/columns)<40
  const t=model.triangles,kept=[]
  for(let i=0;i<t.length;i+=3)if(!(lost(t[i])||lost(t[i+1])||lost(t[i+2])))kept.push(t[i],t[i+1],t[i+2])
  // The hole lets cloth through the skin, which is not what is looked at here.
  const real={...clothingFitLimits}
  Object.assign(clothingFitLimits,{nearPaired:0,sunkMm:1e9})
  try{
    const {measured}=fitClothing(source,{...model,triangles:Uint32Array.from(kept)})
    assert(measured.paired>=.95&&measured.nearPaired<.95,JSON.stringify(measured))
  }finally{Object.assign(clothingFitLimits,real)}
  refused(source,{...model,triangles:Uint32Array.from(kept)},/does not match/)
})

test('does not count sliding along the skin as a miss',()=>{
  const {source,model}=scene()
  // Every vertex of the body moved up to 4 mm round the axis.
  const slid=reshaped(model,([x,y,z],i)=>{
    const a=i<bodyCount?.025*Math.sin(12.9898*i):0,c=Math.cos(a),s=Math.sin(a)
    return [x*c+z*s,y,z*c-x*s]
  })
  const real=clothingFitLimits.surfaceMm
  clothingFitLimits.surfaceMm=1
  try{
    const {measured}=fitClothing(source,slid)
    assert(measured.errorMm.p95>1&&measured.surfaceMm.p95<measured.errorMm.p95/3,
      JSON.stringify([measured.errorMm,measured.surfaceMm]))
  }finally{clothingFitLimits.surfaceMm=real}
})

test('refuses cloth which ends deep in the skin, where no lift reaches',()=>{
  // A loose shirt, 6 cm from the skin.
  const {source,model}=scene({radius:.22})
  // A closed box of skin around one spot of the shirt, 5 cm to each side.
  const corners=[],faces=[0,2,1,1,2,3,4,5,6,5,7,6,0,1,4,1,5,4,2,6,3,3,6,7,0,4,2,2,4,6,1,3,5,3,7,5]
  for(let i=0;i<8;i++)corners.push((i&1?.05:-.05),.9+(i&2?.05:-.05),.22+(i&4?.05:-.05))
  const count=model.restPositions.length/3,old=model.skin
  const boxed={...model,
    triangles:Uint32Array.from([...model.triangles,...faces.map(v=>v+count)]),
    restPositions:Float64Array.from([...model.restPositions,...corners]),
    skin:{offsets:Uint32Array.from([...old.offsets,...Array.from({length:8},(_,i)=>old.offsets[count]+i+1)]),
      jointIds:Uint32Array.from([...old.jointIds,0,0,0,0,0,0,0,0]),weights:Float64Array.from([...old.weights,1,1,1,1,1,1,1,1])}}
  refused(source,boxed,/sink into the skin, by up to \d\d\./)
})

test('counts only the depth which the source did not have',()=>{
  // Cloth 3 cm inside the skin already on its own body, out of reach of the lift.
  const {source,model}=scene({radius:.13})
  const {measured}=fitClothing(source,model)
  assert(measured.sunkMm<clothingFitLimits.sunkMm,JSON.stringify(measured))
  // Which way the package winds its triangles does not matter.
  const turned=part=>({...part,triangles:part.triangles.map((v,i,t)=>t[i-i%3+[0,2,1][i%3]])})
  assert(fitClothing({...source,body:turned(source.body),head:turned(source.head)},model).measured.sunkMm<
    clothingFitLimits.sunkMm)
})

test('leaves a vertex which strays from its neighbours out of the pairs',()=>{
  const {source,model}=scene()
  const odd=v=>v<bodyCount&&v%16===3&&Math.floor(v/columns)%8===4
  const {measured}=fitClothing(source,reshaped(model,(p,i)=>odd(i)?radially(p,.012):p))
  assert(measured.errorMm.max<4,JSON.stringify(measured.errorMm))
})

test('judges the fit by pairs it did not use',()=>{
  const {source,model}=scene()
  const {measured}=fitClothing(source,model)
  const close=closeToCloth(source)
  const near=Array.from({length:bodyCount},(_,i)=>i).filter(close).length
  // Of the 1500 points of the fit, those which are not of the neck are pairs.
  assert(measured.heldOut>0&&measured.heldOut<=near-(1500-measured.neck),measured.heldOut+' of '+near)
})

test('lifts coarse cloth by the middles of its triangles, again until it holds',()=>{
  const {source,model}=scene({radius:.166,around:12})
  const {positions}=fitClothing(source,model),t=source.garment.triangles
  let least=Infinity
  for(let i=0;i<t.length;i+=3){
    const [x,y,z]=[0,1,2].map(a=>(positions[3*t[i]+a]+positions[3*t[i+1]+a]+positions[3*t[i+2]+a])/3)
    least=Math.min(least,Math.hypot((x-.002*Math.sin(3*y))/1.04,(z-.01*(y-.6)**2)/.97)-.16)
  }
  assert(least>.00276,'a triangle middle is '+least+' from the skin')
})

test('takes of the neck only what is below the head joint',()=>{
  const {source,model}=scene()
  const skeleton=source.skeleton.map(j=>j.name==='head'?{...j,translation:[0,0,121]}:j)
  const restJoints=model.restJoints.slice()
  restJoints[4]=1.21
  // Two rings of the neck, at 1.185 and 1.21 m.
  assert.equal(fitClothing({...source,skeleton},{...model,restJoints}).measured.neck,columns)
  assert(fitClothing(source,model).measured.neck>2*columns)
})

test('turns the joints by their parents',()=>{
  const {source,model}=scene()
  // The root turned half round the upright axis, its children given to match.
  const skeleton=source.skeleton.map((j,i)=>i?{...j,translation:[-j.translation[0],-j.translation[1],j.translation[2]]}
    :{...j,rotation:[0,0,1,0]})
  assert.deepEqual(fitClothing({...source,skeleton},model),fitClothing(source,model))
})

test('names the joints of the output and normalises those of the character',()=>{
  const {source,model,shirt}=scene()
  // The package lists its joints in another order than the character.
  const order=[0,3,1,2],renumber=skin=>({...skin,indices:Uint16Array.from(skin.indices,j=>order.indexOf(j))})
  const skeleton=order.map(i=>source.skeleton[i])
  const body={...source.body,joints:order.map(i=>jointNames[i]),skin:renumber(source.body.skin)}
  const garment={...source.garment,skin:renumber(source.garment.skin)}
  const tripled={...model,skin:{...model.skin,weights:model.skin.weights.map(w=>3*w)}}
  const {skin,measured}=fitClothing({...source,skeleton,body,garment},tripled)
  assert(measured.paired>.99)
  source.garment.meshVertex.forEach((v,s)=>{
    const got=new Map(skin.joints.map((name,j)=>[name,0]))
    for(let k=0;k<4;k++)if(skin.weights[4*s+k])got.set(skin.joints[skin.indices[4*s+k]],skin.weights[4*s+k])
    for(const [j,w] of weightsOf(shirt.points[v]))assert(Math.abs((got.get(jointNames[j])??0)-w)<1e-6)
  })
  skin.joints.forEach((name,j)=>assert.deepEqual(skin.bindJoints.slice(3*j,3*j+3),
    Array.from(model.restJoints.slice(3*jointNames.indexOf(name),3*jointNames.indexOf(name)+3))))
})

// Metres of a character whose joints lie where those of the package are.
const own=(skeleton=[[0,0,0],[0,1.4,0],[.2,1,0],[-.2,1,0]])=>({jointNames,restJoints:Float64Array.from(skeleton.flat()),
  restPositions:new Float64Array(3)})

// Two panels of cloth, one above the other, whose edges at the seam lie apart by
// gap metres. Each panel hangs on its own joint, at the given shares.
function panels(gap,{influences=1,lists}={}){
  const at=[[0,0],[.1,0],[0,.1],[.1,.1]]
  // The seam is the edge of two vertices at y=1. The lower panel ends there.
  const points=[...at.map(([x,y])=>[x,.9+y,0]),...at.map(([x,y])=>[x,1+y+(y?0:gap),0])]
  const triangles=[0,1,3, 0,3,2, 4,5,7, 4,7,6]
  const records=lists??points.map((_,v)=>[[v<4?2:3,1]])
  const joint=(name,parent,x,y)=>({name,parent,rotation:[0,0,0,1],translation:[x,0,y],scale:[1,1,1]})
  return {
    garment:{vertexCount:8,positions:stored(points),meshVertex:Uint32Array.from(points.keys()),
      triangles:Uint32Array.from(triangles),skin:{influences,
        indices:Uint16Array.from(records.flatMap(list=>Array.from({length:influences},(_,k)=>list[k]?.[0]??0))),
        weights:Float32Array.from(records.flatMap(list=>Array.from({length:influences},(_,k)=>list[k]?.[1]??0)))}},
    skeleton:[joint('root',-1,0,0),joint('head',0,0,140),joint('arm_l',0,20,100),joint('arm_r',0,-20,100)]
  }
}
const record=({joints,influences,indices,weights},s)=>Object.fromEntries(Array.from({length:influences},(_,k)=>
  [joints[indices[s*influences+k]],weights[s*influences+k]]).filter(([,w])=>w))

test('wears a garment as it is stored: no point moves and the weights are the author\'s',()=>{
  const {source}=scene()
  const before=structuredClone(source)
  const {positions,skin,measured}=wearAsStored({garment:source.garment,skeleton:source.skeleton},own())
  assert.deepEqual(source,before)
  const g=source.garment
  positions.forEach((v,i)=>assert(Math.abs(v-g.positions[i-i%3+[0,2,1][i%3]]/100)<1e-6))
  g.meshVertex.forEach((id,s)=>{
    for(let k=0;k<4;k++){
      const w=g.skin.weights[4*id+k]
      assert.equal(skin.weights[4*s+k],w)
      if(w)assert.equal(skin.joints[skin.indices[4*s+k]],jointNames[g.skin.indices[4*id+k]])
    }
  })
  assert.equal(measured.unpaired,0)
})

test('open edges which lie on each other get one record of weights',()=>{
  const {garment,skeleton}=panels(.00004)
  const {skin}=wearAsStored({garment,skeleton},own())
  for(const s of [2,3,4,5])assert.deepEqual(record(skin,s),{arm_l:.5,arm_r:.5})
  assert.equal(skin.influences,2)
  assert.deepEqual([record(skin,0),record(skin,7)],[{arm_l:1},{arm_r:1}])
  // Further apart they are two edges.
  const apart=wearAsStored(panels(.00006),own()).skin
  assert.deepEqual([record(apart,2),record(apart,4),apart.influences],[{arm_l:1},{arm_r:1},1])
})

test('a seam across a cell of the search is found',()=>{
  // Either side of a multiple of the cell of 5 mm.
  const points=[0,0,0, .01,0,0, 0,.004999,0, 0,.005001,0, .01,.01,0, 0,.01,0]
  const group=seams(Float64Array.from(points),Uint32Array.of(0,1,2, 3,4,5))
  assert.equal(group[2],group[3])
  assert.equal(new Set(group).size,5)
})

test('a place with a vertex inside a panel is not sewn',()=>{
  // A square of four triangles round vertex 4, and a flap whose corner 5 lies on it.
  const points=[0,0,0, .1,0,0, .1,.1,0, 0,.1,0, .05,.05,0, .05,.05,0, .2,.05,0, .2,.1,0]
  const group=seams(Float64Array.from(points),Uint32Array.of(0,1,4, 1,2,4, 2,3,4, 3,0,4, 5,6,7))
  assert.deepEqual(Array.from(group),[0,1,2,3,4,5,6,7])
})

test('three vertices of one place are sewn as a whole, to twelve influences which sum to one',()=>{
  const names=Array.from({length:14},(_,i)=>'joint'+i)
  const skeleton=names.map(name=>({name,parent:-1,rotation:[0,0,0,1],translation:[0,0,0],scale:[1,1,1]}))
  const garment=panels(0).garment
  // Three triangles which meet in one point, each with its own five joints.
  const points=[[0,0,0],[0,0,0],[0,0,0],[.1,0,0],[0,.1,0],[-.1,0,0],[0,-.1,0],[0,0,.1],[0,.1,.1]]
  const lists=points.map((_,v)=>v<3?Array.from({length:5},(_,k)=>[Math.min(13,v*5+k),.2+.01*k]):[[0,1]])
  Object.assign(garment,{positions:stored(points),meshVertex:Uint32Array.from(points.keys()),
    triangles:Uint32Array.of(0,3,4, 1,5,6, 2,7,8),skin:{influences:5,
      indices:Uint16Array.from(lists.flatMap(list=>Array.from({length:5},(_,k)=>list[k]?.[0]??0))),
      weights:Float32Array.from(lists.flatMap(list=>Array.from({length:5},(_,k)=>list[k]?.[1]??0)))}})
  const model={jointNames:names,restJoints:new Float64Array(42),restPositions:new Float64Array(3)}
  const {skin}=wearAsStored({garment,skeleton},model)
  assert.equal(skin.influences,12)
  const [a,b,c]=[0,1,2].map(s=>record(skin,s))
  assert.deepEqual(a,b)
  assert.deepEqual(a,c)
  assert.equal(Object.keys(a).length,12)
  assert(Math.abs(Object.values(a).reduce((s,w)=>s+w)-1)<1e-6)
})

test('refuses a garment made for another body, by the joints which carry weight',()=>{
  const model=own([[0,0,0],[0,1.5,0],[.2,1,0],[-.2,1.0019,0]])
  // The head is 10 cm off, but nothing hangs on it, and 1.9 mm are allowed.
  assert.equal(Math.round(wearAsStored(panels(0),model).measured.jointMm*10),19)
  assert.throws(()=>wearAsStored(panels(0),own([[0,0,0],[0,1.4,0],[.2,1,0],[-.2,1.0021,0]])),
    /made for another body: the arm_r joint is 2\.1 mm/)
  assert.throws(()=>wearAsStored(panels(0),{...own(),jointNames:['root','head','arm_l','other']}),/no arm_r joint/)
  const spoilt=panels(0)
  spoilt.garment.positions[0]=NaN
  assert.throws(()=>wearAsStored(spoilt,own()),/package has coordinates/)
})

test('refuses too many vertices and coordinates far outside, before searching',()=>{
  const {source,model}=scene()
  const many={...source.garment,meshVertex:new Uint32Array(40001)}
  refused({...source,garment:many},model,/40001 vertices/)
  for(const value of [1e20,NaN]){
    const spoil=a=>{const out=a.slice();out[0]=value;return out}
    for(const part of ['garment','body','head'])
      refused({...source,[part]:{...source[part],positions:spoil(source[part].positions)}},model,/package has coordinates/)
    refused({...source,skeleton:source.skeleton.map(j=>({...j,translation:spoil(j.translation)}))},model,/package has coordinates/)
    refused(source,{...model,restPositions:spoil(model.restPositions)},/character has coordinates/)
    refused(source,{...model,restJoints:spoil(model.restJoints)},/character has coordinates/)
  }
})
