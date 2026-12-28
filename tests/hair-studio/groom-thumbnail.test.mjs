// The drawn pictures of the MetaHuman hairstyles. Heads and strands are made up,
// the renderer and the cache are stand-ins.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {attachedPicture,conformScalp,drawGroomPicture,fitPoints,groomPicture,onMannequin,pictureKey,pictureQueue,
  pictureVersion,recentPictures,saveRecent,skullFit,skullMeasure} from '../../src/hair-studio/groom/thumbnail.js'
import {encodeGroom} from '../../src/hair-studio/groom/format.js'
import {bustPlace,mannequin} from '../../src/hair-studio/mannequin.js'

// An ellipsoid with these half axes, its centre at (0,y,z).
function ball(rx,ry,rz,y=0,z=0){
  const out=[]
  for(let i=0;i<=200;i++)for(let j=0;j<72;j++){
    const polar=i*Math.PI/200,around=j*Math.PI/36
    out.push(rx*Math.sin(polar)*Math.sin(around),y+ry*Math.cos(polar),z+rz*Math.sin(polar)*Math.cos(around))
  }
  return Float32Array.from(out)
}
const near=(a,b,by=1e-3)=>assert.ok(Math.abs(a-b)<by,a+' is not '+b)

const bustSkull=()=>{
  const positions=mannequin(new T.MeshBasicMaterial()).children[0].geometry.attributes.position.array
  return skullMeasure(Float32Array.from(positions,(v,i)=>v*bustPlace.scale+bustPlace.position[i%3]))
}

test('a fitted skull has the width, depth, centre and crown of the other one',()=>{
  const source=skullMeasure(ball(.07,.1,.09,1.5,.03))
  const target={top:1.7,width:source.width*1.08,depth:source.depth*1.05,center:.01}
  const fitted=skullMeasure(fitPoints(ball(.07,.1,.09,1.5,.03),skullFit(source,target)))
  near(fitted.top,target.top)
  near(fitted.center,target.center)
  // The levels sit at other heights of a scaled head.
  near(fitted.width,target.width,.005)
  near(fitted.depth,target.depth,.005)
  assert.throws(()=>skullMeasure(Float32Array.of(0,1,0)),/cannot be measured/)
})

test('the strands move with their head and the source is left as it was',()=>{
  const head=ball(.07,.1,.09,1.5,.03)
  const groom={positions:Float32Array.from(head.subarray(0,6)),radii:Float32Array.of(.00004,.00002),offsets:Uint32Array.of(0,2)}
  const before=groom.positions.slice()
  const out=onMannequin(groom,head)
  assert.deepEqual(out.groom.positions,out.head.subarray(0,6))
  assert.deepEqual(groom.positions,before)
  near(skullMeasure(out.head).top,bustSkull().top)
  near(out.groom.radii[0]/out.groom.radii[1],2)
  assert.equal(out.groom.offsets,groom.offsets)
})

test('the scalp of the bust goes just inside the head, the rest stays',()=>{
  // Millimetres. The head is a sphere around a point 135 below its crown.
  const head=ball(150,150,150,400)
  const bust=Float32Array.of(0,520,0, 0,400,80, 0,100,90)
  conformScalp(bust,head)
  // 135 below the crown of 550 is 415, from where the sphere is 149 to 165 away.
  near(bust[1],400+150-1,2)
  near(bust[0],0)
  assert.deepEqual([...bust.subarray(3)],[0,400,80,0,100,90])
})

test('the key names the strands and the version of the drawing',()=>{
  assert.equal(pictureKey('abc'),'groom:'+pictureVersion+':abc')
})

const tick=()=>new Promise(done=>setTimeout(done,5))
const queueOf=()=>pictureQueue({pause:tick,watch:5})
const signal=()=>new AbortController().signal

test('one job runs at a time, in the order asked',async()=>{
  const add=queueOf(),log=[]
  let running=0
  const job=name=>add(async()=>{
    assert.equal(++running,1)
    await tick();log.push(name)
    running--
    return name
  },{signal:signal()})
  assert.deepEqual(await Promise.all([job('a'),job('b'),job('c')]),['a','b','c'])
  assert.deepEqual(log,['a','b','c'])
})

test('a job out of view or a busy page waits without holding up the others',async()=>{
  const add=queueOf(),log=[]
  let seen=false,busy=true
  const run=(name,options)=>add(async()=>{log.push(name)},{signal:signal(),...options})
  const hidden=run('hidden',{wanted:()=>seen}),held=run('held',{busy:()=>busy}),free=run('free')
  await free
  assert.deepEqual(log,['free'])
  busy=false
  await held
  seen=true
  await hidden
  assert.deepEqual(log,['free','held','hidden'])
})

test('a job stops while a style is applied and runs again afterwards',async()=>{
  const add=queueOf()
  let applying=false,runs=0,stopped=0
  const out=add((own,idle)=>new Promise((done,fail)=>{
    runs++
    own.addEventListener('abort',()=>{stopped++;fail(own.reason)})
    if(runs===1)applying=true
    else idle().then(()=>done('drawn'),fail)
  }),{signal:signal(),busy:()=>applying,halt:()=>applying})
  while(!stopped)await tick()
  await tick();await tick()
  assert.equal(runs,1)
  applying=false
  assert.equal(await out,'drawn')
  assert.equal(runs,2)
})

test('an abort ends the waiting and the running jobs with nothing',async()=>{
  const add=queueOf(),abort=new AbortController()
  let started=false
  const running=add(own=>new Promise((done,fail)=>{
    started=true
    own.addEventListener('abort',()=>fail(own.reason))
  }),{signal:abort.signal})
  const waiting=add(async()=>assert.fail('it was aborted'),{signal:abort.signal})
  while(!started)await tick()
  abort.abort()
  assert.deepEqual(await Promise.all([running,waiting]),[undefined,undefined])
})

const jpeg='data:image/jpeg;base64,'+Buffer.from('picture').toString('base64')
function setup(changes={}){
  const calls=[],stored=new Map()
  const deps={queue:queueOf(),
    get:async key=>stored.get(key),
    save:async(key,value)=>{stored.set(key,value)},
    head:async()=>{calls.push('head');return 'head'},
    strands:async()=>{calls.push('strands');return 'groom'},
    draw:()=>{calls.push('draw');return jpeg},
    ...changes}
  return {calls,stored,deps}
}

test('a picture is drawn once and then comes from the cache',async()=>{
  const {calls,stored,deps}=setup(),style={set:'one',item:'i',hash:'abc'}
  const first=await groomPicture(style,{signal:signal(),deps})
  assert.equal(first.type,'image/jpeg')
  assert.equal(await first.text(),'picture')
  assert.equal(await groomPicture(style,{signal:signal(),deps}),first)
  assert.deepEqual(calls,['head','strands','draw'])
  assert.deepEqual([...stored.keys()],[pictureKey('abc')])
})

test('strands which a project carries are drawn once and cached by their own hash',async()=>{
  const {stored,deps}=setup({saveOwn:async(key,value)=>{stored.set(key,value)},
    asset:async()=>{throw Error('asked for '+'the strands')}})
  const item={id:'own-hash',name:'WI_Hair_L_HighPonytail.hgr'},key='hgr:'+pictureVersion+':own-hash'
  await assert.rejects(attachedPicture(item,{signal:signal(),deps,skin:async()=>new Float32Array()}),/the strands/)
  assert.equal(stored.size,0)
  const saved=new Blob(['kept'],{type:'image/jpeg'})
  stored.set(key,saved)
  assert.equal(await attachedPicture(item,{signal:signal(),deps,skin:async()=>assert.fail('not needed')}),saved)
})

// The picture part of the app storage, pruning as savePicture does.
function pictureStore(){
  const kept=new Map()
  return {kept,
    getPicture:async key=>kept.get(key),
    savePicture:async(key,value,prefix,keep)=>{
      for(const old of [...kept.keys()])if(old.startsWith(prefix)&&!keep.has(old))kept.delete(old)
      kept.set(key,value)
    }}
}

test('strands which a project carries are read, drawn, saved and then come from the cache',async()=>{
  const bytes=encodeGroom({offsets:Uint32Array.of(0,2),positions:Float32Array.of(0,0,0,0,.01,0),
    radii:Float32Array.of(.00004,.00002),group:Uint16Array.of(0)})
  const store=pictureStore(),drawn=[]
  const {deps}=setup({get:store.getPicture,saveOwn:(key,value)=>saveRecent(key,value,store),
    asset:async id=>{assert.equal(id,'carried');return bytes},
    draw:(renderer,groom,head)=>{drawn.push([groom.positions.length,head]);return jpeg}})
  const item={id:'carried'},options={signal:signal(),deps,skin:async()=>'own head'}
  const first=await attachedPicture(item,options)
  assert.equal(await first.text(),'picture')
  assert.deepEqual(drawn,[[6,'own head']])
  assert.equal(store.kept.get('hgr:'+pictureVersion+':carried'),first)
  assert.equal(await attachedPicture(item,options),first)
  assert.equal(drawn.length,1)
})

test('only the last pictures of project strands are kept, none of an older drawing',async()=>{
  const store=pictureStore(),key=i=>'hgr:'+pictureVersion+':'+i
  store.kept.set('hgr:'+(pictureVersion-1)+':old','old')
  store.kept.set('groom:other','a style')
  for(let i=0;i<=recentPictures;i++)await saveRecent(key(i),'p'+i,store)
  const own=[...store.kept.keys()].filter(name=>name.startsWith('hgr:')).sort()
  assert.deepEqual(own,Array.from({length:recentPictures},(_,i)=>key(i+1)).sort())
  assert.equal(store.kept.get('groom:other'),'a style')
})

test('a cache which fails or a style without a hash only means drawing again',async()=>{
  const fails=async()=>{throw Error('no storage')}
  const {calls,deps}=setup({get:fails,save:fails})
  assert.ok(await groomPicture({set:'two',item:'i',hash:'abc'},{signal:signal(),deps}))
  const plain=setup()
  assert.ok(await groomPicture({set:'three',item:'i'},{signal:signal(),deps:plain.deps}))
  assert.equal(plain.stored.size,0)
  assert.deepEqual(calls,['head','strands','draw'])
})

test('a style which cannot be read is not read again at once',async()=>{
  let reads=0
  const {deps}=setup({head:async()=>{reads++;throw Error('damaged')}}),style={set:'broken',item:'i'}
  await assert.rejects(groomPicture(style,{signal:signal(),deps}),/damaged/)
  assert.equal(await groomPicture(style,{signal:signal(),deps}),undefined)
  assert.equal(reads,1)
})

test('a picture is drawn in the colour and width given, else in the colour of the style pictures',()=>{
  const head=ball(.07,.1,.09,1.5,.03)
  const groom={positions:head.slice(0,6),radii:Float32Array.of(.00004,.00002)}
  const seen=[]
  const build={
    scene:()=>({scene:new T.Scene(),bust:mannequin(new T.MeshBasicMaterial()),dispose(){}}),
    view:()=>({mesh:new T.Object3D(),update:(...args)=>seen.push(args),dispose(){}}),
    camera:()=>new T.OrthographicCamera(),
    image:()=>jpeg
  }
  drawGroomPicture({},groom,head,{build})
  for(const look of [{color:'#aa0000',width:180},{color:null,width:40}])drawGroomPicture({},groom,head,{build,look})
  const [plain,...own]=seen
  assert.deepEqual(plain,[{shade:'studio',hairColor:plain[1].color},{color:plain[1].color}])
  // The colour null follows the file, as on the character.
  assert.deepEqual(own.map(args=>args[1]),[{color:'#aa0000',width:180},{color:null,width:40}])
})

test('the bust and the strands of a picture are released, also when drawing fails',()=>{
  const head=ball(.07,.1,.09,1.5,.03)
  const groom={positions:head.slice(0,6),radii:Float32Array.of(.00004,.00002)}
  for(const fails of [false,true]){
    const released=[]
    const build={
      scene:()=>{
        const scene=new T.Scene(),bust=mannequin(new T.MeshBasicMaterial())
        return {scene,bust,dispose:()=>released.push('scene')}
      },
      view:()=>({mesh:new T.Object3D(),update(){},dispose:()=>released.push('view')}),
      camera:()=>new T.OrthographicCamera(),
      image:(renderer,draw)=>{
        if(fails)throw Error('lost context')
        draw()
        return jpeg
      }
    }
    const draw=()=>drawGroomPicture({render(){}},groom,head,{build})
    if(fails)assert.throws(draw,/lost context/)
    else assert.equal(draw(),jpeg)
    assert.deepEqual(released,['view','scene'])
  }
})
