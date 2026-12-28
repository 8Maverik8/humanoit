// Length and density of loaded strands, on made up grooms.
import assert from 'node:assert/strict'
import test from 'node:test'
import {encodeGroom,decodeGroom} from '../../src/hair-studio/groom/format.js'
import {shapeGroom,strandSeed} from '../../src/hair-studio/groom/shape.js'

function encoded(lines,{colors=false,radius=p=>.00001}={}){
  const offsets=[0],positions=[],radii=[]
  for(const line of lines){
    line.forEach((point,p)=>{positions.push(...point);radii.push(radius(p,line.length))})
    offsets.push(radii.length)
  }
  return encodeGroom({offsets,positions,radii,group:lines.map((_,s)=>s%3),
    ...colors&&{colors:radii.flatMap((_,p)=>[p%256,(2*p)%256,7])}})
}
const groom=(lines,options)=>decodeGroom(encoded(lines,options))
const taper=(p,n)=>.00006*(1-p/n)+.00001
// Roots 1 mm apart on a square, strands of 20 to 100 mm which leave it in a bend.
const side=20
const square=(points=8)=>Array.from({length:side*side},(_,i)=>{
  const x=.001*(i%side),z=.001*Math.floor(i/side),length=.02+.08*((i*.618034)%1)
  return Array.from({length:points},(_,p)=>{
    const t=p/(points-1)
    return [x+.3*length*t*t,1.7-length*t,z]
  })
})
const hair=(options)=>groom(square(),{radius:taper,...options})

const point=(g,p)=>[...g.positions.subarray(3*p,3*p+3)]
const apart=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
// The arc length at every point of strand s.
function arcs(g,s){
  const list=[0]
  for(let p=g.offsets[s]+1;p<g.offsets[s+1];p++)list.push(list.at(-1)+apart(point(g,p),point(g,p-1)))
  return list
}
const total=(g,s)=>arcs(g,s).at(-1)
const lengths=g=>Array.from({length:g.strands},(_,s)=>total(g,s))
const longest=g=>lengths(g).sort((a,b)=>a-b)[Math.floor(.98*(g.strands-1))]
// The source strand of each output strand, by its seed.
function parents(source,result){
  const seeds=new Map()
  for(let s=0;s<source.strands;s++){
    seeds.set(Math.fround(strandSeed(s)),{s,added:false})
    seeds.set(Math.fround(strandSeed(source.strands+s)),{s,added:true})
  }
  return Array.from(result.seeds??Array.from({length:result.strands},(_,s)=>strandSeed(s)),
    seed=>seeds.get(Math.fround(seed)))
}
// Distance from a place to the path of strand s.
function offPath(g,s,at){
  let closest=Infinity
  for(let p=g.offsets[s]+1;p<g.offsets[s+1];p++){
    const a=point(g,p-1),b=point(g,p),along=b.map((v,d)=>v-a[d])
    const length=along.reduce((sum,v)=>sum+v*v,0)
    const t=length?Math.min(1,Math.max(0,along.reduce((sum,v,d)=>sum+v*(at[d]-a[d]),0)/length)):0
    closest=Math.min(closest,apart(at,a.map((v,d)=>v+t*along[d])))
  }
  return closest
}
function sound(result){
  assert.equal(result.offsets[result.strands],result.points)
  assert.equal(result.segments,result.points-result.strands)
  for(const key of ['positions','radii','seeds'])if(result[key])assert.ok(result[key].every(Number.isFinite),key)
  assert.equal(decodeGroom(encodeGroom(result)).points,result.points)
}
const same=(a,b)=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).equals(Buffer.from(b.buffer,b.byteOffset,b.byteLength))

test('the full length and density give the source itself, and the source is never written',()=>{
  const bytes=encoded(square(),{colors:true,radius:taper}),copy=bytes.slice(),source=decodeGroom(bytes)
  assert.equal(shapeGroom(source),source)
  assert.equal(shapeGroom(source,{length:100,density:100}),source)
  assert.equal(shapeGroom(source,{width:200}),source)
  for(const settings of [{length:20},{density:50},{density:200},{length:60,density:150}]){
    const result=shapeGroom(source,settings)
    assert.notEqual(result,source)
    sound(result)
  }
  assert.ok(same(bytes,copy))
})

test('a cut keeps the roots and the short strands, and no point gets thicker',()=>{
  const source=hair({colors:true}),result=shapeGroom(source,{length:50})
  assert.deepEqual([result.strands,result.share,result.limited],[source.strands,1,false])
  const short=.5*longest(source)*.88
  let whole=0,cut=0
  for(let s=0;s<source.strands;s++){
    const from=source.offsets[s],to=source.offsets[s+1],at=result.offsets[s],end=result.offsets[s+1]
    assert.deepEqual(point(result,at),point(source,from))
    assert.ok(end-at>=2)
    if(total(source,s)<=short){
      whole++
      assert.ok(same(result.positions.subarray(3*at,3*end),source.positions.subarray(3*from,3*to)))
      assert.ok(same(result.radii.subarray(at,end),source.radii.subarray(from,to)))
      assert.ok(same(result.colors.subarray(3*at,3*end),source.colors.subarray(3*from,3*to)))
      continue
    }
    if(total(result,s)<total(source,s)-1e-6)cut++
    const old=arcs(source,s),now=arcs(result,s)
    now.forEach((a,i)=>{
      let p=0
      while(p<old.length-1&&old[p+1]<=a+1e-7)p++
      const q=Math.min(p+1,old.length-1),f=Math.min(1,Math.max(0,(a-old[p])/(old[q]-old[p]||1)))
      const there=source.radii[from+p]*(1-f)+source.radii[from+q]*f
      assert.ok(result.radii[at+i]<=there+1e-9,s+' '+i)
      assert.ok(offPath(source,s,point(result,at+i))<1e-6)
      assert.equal(result.colors[3*(at+i)],source.colors[3*(from+p)])
    })
    // The tip is as thin as before.
    assert.ok(result.radii[end-1]<=source.radii[to-1]+1e-9)
  }
  assert.ok(whole>0&&cut>0)
})

test('strands of one length are cut to different lengths',()=>{
  const source=groom(Array.from({length:40},(_,i)=>[[.001*i,1.7,0],[.001*i,1.6,0]]))
  const cut=lengths(shapeGroom(source,{length:50}))
  assert.ok(Math.max(...cut)-Math.min(...cut)>.003)
})

test('a length near full hardly moves an end, and a shorter setting never gives a longer strand',()=>{
  const source=hair(),near=shapeGroom(source,{length:99}),limit=longest(source)
  lengths(source).forEach((L,s)=>{if(L<=limit)assert.ok(L-total(near,s)<=.02*L,s+' '+L)})
  let last=lengths(shapeGroom(source,{length:20}))
  for(const length of [35,50,75,90,95,99,100]){
    const next=lengths(shapeGroom(source,{length}))
    next.forEach((L,s)=>assert.ok(L>=last[s]-1e-6,length+' '+s))
    last=next
  }
})

test('a lower density keeps an even share of the strands, a part of every higher one',()=>{
  const source=hair(),kept=density=>parents(source,shapeGroom(source,{density})).map(({s})=>s)
  const half=kept(50),more=new Set(kept(75))
  assert.ok(Math.abs(half.length-.5*source.strands)<=2)
  assert.ok(Math.abs(more.size-.75*source.strands)<=2)
  assert.ok(half.every(s=>more.has(s)))
  assert.deepEqual(half,half.toSorted((a,b)=>a-b))
  const blocks=new Array(16).fill(0)
  for(const s of half)blocks[Math.floor(s%side/5)+4*Math.floor(s/side/5)]++
  assert.ok(blocks.every(n=>n>=7&&n<=18),blocks.join())
})

test('added strands stay beside their parent, within 2 mm of its path',()=>{
  const source=hair({colors:true}),result=shapeGroom(source,{density:150}),from=parents(source,result)
  assert.ok(Math.abs(result.strands-1.5*source.strands)<=2)
  assert.equal(result.share,result.strands/source.strands)
  let moved=0
  from.forEach(({s,added},n)=>{
    assert.equal(added,n>=source.strands)
    assert.equal(result.group[n],source.group[s])
    const at=result.offsets[n],end=result.offsets[n+1]
    assert.equal(end-at,source.offsets[s+1]-source.offsets[s])
    for(let p=at;p<end;p++){
      const from=source.offsets[s]+p-at
      assert.equal(result.radii[p],source.radii[from])
      assert.equal(result.colors[3*p],source.colors[3*from])
      if(added){
        assert.ok(offPath(source,s,point(result,p))<=.002+1e-6)
        if(apart(point(result,p),point(source,from))>1e-5)moved++
      }
    }
  })
  assert.ok(moved>0)
  sound(result)
})

test('beside an exact duplicate an added strand leans to another one',()=>{
  const source=groom(square().flatMap(line=>[line,line])),result=shapeGroom(source,{density:150})
  const path=(g,s)=>g.positions.subarray(3*g.offsets[s],3*g.offsets[s+1])
  const added=result.strands-source.strands
  assert.ok(added>0)
  parents(source,result).slice(-added).forEach(({s},n)=>
    assert.ok(!same(path(result,source.strands+n),path(source,s)),String(s)))
})

test('the strand limit of the file gives a valid result, the same at any density past it',()=>{
  const source=groom(Array.from({length:150000},(_,i)=>{
    const x=.0002*(i%500),z=.0002*Math.floor(i/500)
    return [[x,1.7,z],[x,1.69,z]]
  }))
  const most=shapeGroom(source,{density:200}),less=shapeGroom(source,{density:160})
  assert.deepEqual([most.strands,most.limited,less.limited],[200000,true,true])
  for(const key of ['offsets','positions','radii','seeds'])assert.ok(same(most[key],less[key]),key)
  sound(most)
})

test('the point limit of the file gives a valid result, and shorter strands fit more',()=>{
  const source=groom(Array.from({length:3000},(_,i)=>{
    const x=.001*(i%60),z=.001*Math.floor(i/60)
    return Array.from({length:1000},(_,p)=>[x,1.7-.0001*p,z])
  }))
  const most=shapeGroom(source,{density:200}),less=shapeGroom(source,{density:160})
  assert.deepEqual([most.limited,less.limited],[true,true])
  assert.ok(most.points<1<<22&&most.points+1000>=1<<22)
  assert.equal(most.strands,less.strands)
  assert.ok(same(most.positions,less.positions))
  sound(most)
  const short=shapeGroom(source,{density:200,length:30})
  assert.equal(short.limited,false)
  assert.ok(short.strands>most.strands)
})

test('strands of no length, a single strand and colored strands give no NaN',()=>{
  const flat=groom(Array.from({length:6},(_,i)=>[[.001*i,1.7,0],[.001*i,1.7,0]]),{colors:true})
  const one=groom([[[0,1.7,0],[0,1.7,0],[0,1.6,0],[0,1.6,0]]],{colors:true})
  const mixed=groom([[[0,1.7,0],[0,1.7,0]],[[.001,1.7,0],[.001,1.6,0]],[[.002,1.7,0],[.002,1.65,0]]])
  for(const source of [flat,one,mixed,hair({colors:true})])
    for(const settings of [{length:20},{length:99},{density:50},{density:200},{length:20,density:200}]){
      const result=shapeGroom(source,settings)
      sound(result)
      assert.equal(!!result.colors,!!source.colors)
    }
  // A single strand has nothing to lean to.
  assert.equal(shapeGroom(one,{density:200}).strands,1)
})
