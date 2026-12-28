// Synthetic only: tubes of skin in tubes of cloth.
import test from 'node:test'
import assert from 'node:assert/strict'
import {authorHidden,outfitSkin} from '../../src/metahuman/body-mask.js'

const columns=48

// Around the y axis, wound outward.
function tube(radius,rows,{step,from=0,around=columns}){
  const points=[],triangles=[]
  for(let r=0;r<rows;r++)for(let c=0;c<around;c++){
    const a=2*Math.PI*c/around
    points.push(radius*Math.sin(a),from+step*r,radius*Math.cos(a))
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<around;c++){
    const a=r*around+c,b=r*around+(c+1)%around,d=a+around,e=b+around
    triangles.push(a,b,e,a,e,d)
  }
  return {points,triangles}
}

// Skin of so many rows, and cloth in one piece for each [first,last] of its rows.
// jointOfRow: the joint which carries a row of the skin.
function scene({radius=.05,cloth=.056,rows=76,step=.004,pieces=[[25,50]],around=columns,jointOfRow=()=>0}={}){
  const body=tube(radius,rows,{step})
  const points=[],triangles=[]
  for(const [from,to] of pieces){
    const piece=tube(cloth,to-from+1,{step,from:from*step,around}),base=points.length/3
    triangles.push(...piece.triangles.map(v=>v+base))
    points.push(...piece.points)
  }
  const n=points.length/3,count=body.points.length/3
  const jointNames=['root','spine_04','pelvis']
  return {
    garment:{triangles:Uint32Array.from(triangles),meshVertex:Uint32Array.from({length:n},(_,i)=>i)},
    fitted:{positions:Float32Array.from(points),skin:{joints:['root'],bindJoints:[0,0,0],influences:1,
      indices:new Uint16Array(n),weights:new Float32Array(n).fill(1)}},
    model:{jointNames,triangles:Uint32Array.from(body.triangles),restPositions:Float32Array.from(body.points),
      restRotations:Float32Array.from([0,0,0,1, 0,0,0,1, 0,0,0,1]),
      skin:{offsets:Uint32Array.from({length:count+1},(_,i)=>i),
        jointIds:Uint32Array.from({length:count},(_,v)=>jointOfRow(Math.floor(v/columns))),
        weights:new Float64Array(count).fill(1)}},
    headVertices:0,
    poses:[]
  }
}

// A pose in which the given skin vertices stand out to the radius.
function bulge(input,radius,rows,cols){
  const positions=input.model.restPositions.slice()
  for(const r of rows)for(const c of cols){
    const v=r*columns+c,x=positions[3*v],z=positions[3*v+2],s=radius/Math.hypot(x,z)
    positions[3*v]=x*s;positions[3*v+2]=z*s
  }
  input.poses=[{positions:input.model.restPositions,joints:new Float32Array(9),
    rotations:input.model.restRotations,skinMatrices:null},
    {positions,joints:new Float32Array(9),rotations:input.model.restRotations,skinMatrices:null}]
  return input
}
const span=(from,count)=>Array.from({length:count},(_,i)=>from+i)

const computed={computed:true}
const skinOf=(input,more)=>outfitSkin({...input,...more},()=>computed).mask

// Vertex 0 is of the head. Vertex 3 has two copies in the layout.
const template={count:4,vertex:[0,1,2,3,3],tex:[0,1,2,3,4],faces:Int32Array.of(0,1,2,-1, 1,2,3,-1, 1,2,4,-1),
  uv:Float32Array.of(.5,.5, 1.25,.75, 1.75,.25, 1.25,.75, 1.25,.25)}
// Hides the top left and the bottom right quarter.
const map={width:2,height:2,data:Uint8Array.of(0,255,255,0)}
const bitsOf=({bits})=>Buffer.from(bits,'base64')[0]

test('the map of the author is read in the body tile, from the top, and a seam hides only as a whole',()=>{
  const hidden=authorHidden(map,template,4,1)
  assert.equal(hidden.count,4)
  assert.equal(bitsOf(hidden),0b0110)
  // Both copies on hidden places.
  assert.equal(bitsOf(authorHidden(map,{...template,uv:Float32Array.of(.5,.5, 1.25,.75, 1.75,.25, 1.25,.75, 1.75,.25)},4,1)),
    0b1110)
})

test('a map which cannot be carried over gives nothing',()=>{
  assert.equal(authorHidden(null,template,4,1),undefined)
  assert.equal(authorHidden(map,undefined,4,1),undefined)
  assert.equal(authorHidden(map,template,5,1),undefined)
  assert.equal(authorHidden({...map,data:new Uint8Array(4).fill(255)},template,4,1),undefined)
})

test('the map of the author is used when it carries over, without any measuring',()=>{
  const input=scene()
  const count=input.model.restPositions.length/3
  const full={count,vertex:span(0,count),tex:span(0,count),faces:Int32Array.from(span(0,count)),
    uv:Float32Array.from({length:2*count},()=>1.5)}
  const authorMask={width:1,height:1,data:Uint8Array.of(0)}
  const out=skinOf(bulge(input,.06,span(30,10),span(0,columns)),{authorMask,template:full})
  assert.equal(out.hidden.count,count)
  assert.equal(Buffer.from(out.hidden.bits,'base64').reduce((a,b)=>a+b),255*count/8)
  // Without it, the same garment is measured.
  for(const more of [{authorMask:null,template:full},{authorMask},{authorMask,template:{...full,count:count+1}},
    {authorMask:{...authorMask,data:Uint8Array.of(255)},template:full}])
    assert.equal(skinOf(input,more),computed)
})

test('cloth which keeps the skin behind it hides nothing',()=>{
  const input=bulge(scene(),.05,[],[])
  assert.deepEqual(skinOf(input),{})
})

test('more than one percent of the covered skin outside asks for the computed mask, though the area is small',()=>{
  // About 4.2 of 320 square centimetres.
  assert.equal(skinOf(bulge(scene(),.06,span(34,6),span(10,2))),computed)
  assert.deepEqual(skinOf(bulge(scene(),.06,[37],[10])),{})
})

test('more than five square centimetres outside asks for the computed mask, though the share is small',()=>{
  const large=()=>scene({radius:.2,cloth:.206,rows:60,step:.01,pieces:[[10,50]]})
  // About 2 of 5000 square centimetres, then about 30: below one percent.
  assert.deepEqual(skinOf(bulge(large(),.212,[30],[10])),{})
  assert.equal(skinOf(bulge(large(),.212,span(28,3),span(10,3))),computed)
})

test('skin by an open edge does not count, measured to the line of the edge and not to its points',()=>{
  // Cloth of eight facets: its edge vertices lie 4 cm apart. The bulging row is
  // the last one covered, half a step below the edge.
  const coarse=()=>scene({around:8})
  assert.deepEqual(skinOf(bulge(coarse(),.058,[50],span(0,columns))),{})
  assert.equal(skinOf(bulge(coarse(),.058,[37],span(0,columns))),computed)
})

test('a seam of two pieces is not an edge',()=>{
  const input=scene({pieces:[[25,37],[37,50]]})
  assert.equal(skinOf(bulge(input,.06,[37],span(0,columns))),computed)
})

// A lining between the skin and the cloth, turned towards the body. It is shorter
// than the cloth, but may have more triangles than it.
function lined(more,{rows=22,step=.004,from=27,around=columns}={}){
  const input=scene(more)
  const lining=tube(.053,rows,{step,from:from*.004,around}),base=input.garment.meshVertex.length
  const turned=lining.triangles.map((v,i,t)=>base+t[i-i%3+[0,2,1][i%3]])
  input.garment={triangles:Uint32Array.from([...input.garment.triangles,...turned]),
    meshVertex:Uint32Array.from({length:base+lining.points.length/3},(_,i)=>i)}
  const n=input.garment.meshVertex.length
  input.fitted.positions=Float32Array.from([...input.fitted.positions,...lining.points])
  Object.assign(input.fitted.skin,{indices:new Uint16Array(n),weights:new Float32Array(n).fill(1)})
  return input
}

test('skin under a lining which faces the body is not outside the cloth',()=>{
  const input=bulge(lined(),.05,[],[])
  assert.deepEqual(outfitSkin(input,()=>assert.fail('computed')).mask,{})
})

test('skin which came out through both layers of a lined garment counts',()=>{
  assert.equal(skinOf(bulge(lined(),.06,span(34,8),span(10,4))),computed)
})

test('a dense short lining does not outvote the outer cloth about which way it faces',()=>{
  // 260 mm of cloth in 6240 triangles, 40 mm of lining in 7680.
  const input=lined({pieces:[[5,70]],jointOfRow:r=>r<38?2:1},{rows:21,step:.002,from:12,around:192})
  assert.equal(input.garment.triangles.length/3,6240+7680)
  // Skin 4 mm outside the cloth, away from the lining.
  const out=outfitSkin(bulge(input,.06,span(40,20),span(0,columns)),()=>computed)
  assert.equal(out.category,'both')
  assert.equal(out.mask,computed)
})

test('the category follows the covered skin of the chest and the hips',()=>{
  const jointOfRow=r=>r<38?2:1
  const category=pieces=>outfitSkin({...bulge(scene({jointOfRow,pieces}),.05,[],[])},()=>computed).category
  assert.equal(category([[40,74]]),'top')
  assert.equal(category([[1,36]]),'bottom')
  assert.equal(category([[1,74]]),'both')
  assert.equal(category([[30,46]]),'none')
})
