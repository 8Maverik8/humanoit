// The pictures of the MetaHuman hairstyles: the real strands of a style on the
// mannequin of the hairstyle library, drawn once and cached in this browser.
// Neither the open character nor its worn strands take part. groomPicture is the
// whole interface for the page.
import * as T from 'three'
import {bustPlace,portraitCamera,portraitImage,portraitScene} from '../mannequin.js'
import {decodeGroom} from './format.js'
import {groomView} from './render.js'
import {lookFile} from '../../platform/metahuman-look.js'
import {companionDecompressor} from '../../platform/metahuman-decoder.js'
import {readBinding,readGroomHead} from '../../metahuman/groom.js'
import {readWardrobeItem} from '../../metahuman/groom-look.js'
import {assetName} from '../../metahuman/material.js'
import {lookFiles} from '../../../services/metahuman-look-catalog.mjs'

// Raise it when the drawing changes, so that cached pictures are drawn again.
export const pictureVersion=1
const cachePrefix='groom:'
export const pictureKey=hash=>cachePrefix+pictureVersion+':'+hash
const currentKeys=new Set(lookFiles.filter(file=>file.points&&file.sha256).map(file=>pictureKey(file.sha256)))
// One colour for all, so that the shapes compare.
const hairColor='#6e4f3a'

// ---- the head of a style onto the bust

// Levels below the crown (m), above the ears, at which a skull is measured.
const levels=[.03,.05,.07],half=.006

export function skullMeasure(positions){
  let top=-Infinity
  for(let i=1;i<positions.length;i+=3)top=Math.max(top,positions[i])
  let width=0,depth=0,center=0
  for(const level of levels){
    let low=Infinity,high=-Infinity,back=Infinity,front=-Infinity
    for(let i=0;i<positions.length;i+=3){
      if(Math.abs(positions[i+1]-(top-level))>half)continue
      low=Math.min(low,positions[i]);high=Math.max(high,positions[i])
      back=Math.min(back,positions[i+2]);front=Math.max(front,positions[i+2])
    }
    if(!(high>low&&front>back))throw Error('The head of this hairstyle cannot be measured.')
    width+=(high-low)/levels.length
    depth+=(front-back)/levels.length
    center+=(front+back)/2/levels.length
  }
  return {top,width,depth,center}
}

// One rule for all styles: the source skull takes the width, depth, centre and
// crown of the bust. Height takes the mean of width and depth.
export function skullFit(source,target){
  const x=target.width/source.width,z=target.depth/source.depth,y=Math.sqrt(x*z)
  return {scale:[x,y,z],offset:[0,target.top-y*source.top,target.center-z*source.center]}
}

export function fitPoints(positions,{scale,offset}){
  const out=new Float32Array(positions.length)
  for(let i=0;i<out.length;i++)out[i]=positions[i]*scale[i%3]+offset[i%3]
  return out
}

// Bins of directions from a point inside the skull, the depth of that point
// below the crown, the height over which the bust blends in and the gap which is
// left under the head, all in bust millimetres.
const around=36,up=18,centerDrop=135,blend=105,under=1
// a counts the bins around and e those upwards, both with fractions.
const direction=(x,y,z)=>{
  const r=Math.hypot(x,y,z)
  return {r,a:(Math.atan2(x,z)/(2*Math.PI)+.5)*around,e:Math.max(0,Math.asin(y/r))/(Math.PI/2)*up}
}
const bin=(a,e)=>Math.min(up-1,Math.max(0,e))*around+((a%around)+around)%around
// Each bin with its neighbours, so that the scalp has no steps.
function smooth(values){
  const out=new Float32Array(values.length)
  for(let e=0;e<up;e++)for(let a=0;a<around;a++){
    let sum=0
    for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)sum+=values[bin(a+k,e+j)]
    out[bin(a,e)]=sum/9
  }
  return out
}
const lerp=(a,b,t)=>a+(b-a)*t
// The value between the centres of the four nearest bins.
function between(values,a,e){
  const x=a-.5,y=e-.5,i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j
  return lerp(lerp(values[bin(i,j)],values[bin(i+1,j)],u),lerp(values[bin(i,j+1)],values[bin(i+1,j+1)],u),v)
}

// Moves the scalp of this picture's bust just inside the head's, so that no
// strand starts above bare air or inside the bust.
export function conformScalp(bust,head){
  let top=-Infinity,back=Infinity,front=-Infinity
  for(let i=0;i<head.length;i+=3)if(head[i+1]>top)top=head[i+1]
  const cy=top-centerDrop
  for(let i=0;i<head.length;i+=3)if(head[i+1]>cy){
    back=Math.min(back,head[i+2]);front=Math.max(front,head[i+2])
  }
  const cz=(back+front)/2
  const radii=new Float32Array(around*up)
  for(let i=0;i<head.length;i+=3){
    if(!(head[i+1]>cy))continue
    const {r,a,e}=direction(head[i],head[i+1]-cy,head[i+2]-cz)
    const at=bin(Math.floor(a),Math.floor(e))
    radii[at]=Math.max(radii[at],r)
  }
  // An empty bin takes the largest of its nearest neighbours.
  const filled=radii.map((found,at)=>{
    const a=at%around,e=Math.floor(at/around)
    for(let ring=1;!found&&ring<up;ring++)
      for(let j=-ring;j<=ring;j++)for(let k=-ring;k<=ring;k++)found=Math.max(found,radii[bin(a+k,e+j)])
    return found
  })
  const even=smooth(smooth(filled))
  for(let i=0;i<bust.length;i+=3){
    const x=bust[i],y=bust[i+1]-cy,z=bust[i+2]-cz
    if(!(y>0))continue
    const {r,a,e}=direction(x,y,z),wanted=between(even,a,e)
    if(!wanted)continue
    const t=Math.min(1,y/blend)
    const scale=(r+t*t*(3-2*t)*(wanted-under-r))/r
    bust[i]=x*scale;bust[i+1]=cy+y*scale;bust[i+2]=cz+z*scale
  }
  return bust
}

const toBust=positions=>positions.map((v,i)=>(v-bustPlace.position[i%3])/bustPlace.scale)
const toPortrait=positions=>positions.map((v,i)=>v*bustPlace.scale+bustPlace.position[i%3])

let bustSkull
function measureBust(){
  if(!bustSkull){
    const stage=portraitScene()
    bustSkull=skullMeasure(toPortrait(Float32Array.from(stage.bust.children[0].geometry.attributes.position.array)))
    stage.dispose()
  }
  return bustSkull
}

// The groom and its head, moved and scaled onto the bust.
export function onMannequin(groom,head){
  const fit=skullFit(skullMeasure(head),measureBust())
  const radii=groom.radii.map(r=>r*fit.scale[1])
  return {groom:{...groom,positions:fitPoints(groom.positions,fit),radii},head:fitPoints(head,fit)}
}

// ---- drawing

const builders={scene:portraitScene,view:groomView,camera:portraitCamera,image:portraitImage}

// look holds the color and thickness of the strands. The color null is the one
// of the file.
export function drawGroomPicture(renderer,groom,head,{build=builders,look={color:hairColor}}={}){
  const fitted=onMannequin(groom,head)
  let stage,view
  try{
    stage=build.scene()
    const geometry=stage.bust.children[0].geometry
    conformScalp(geometry.attributes.position.array,toBust(fitted.head))
    geometry.attributes.position.needsUpdate=true
    geometry.computeVertexNormals()
    view=build.view(fitted.groom)
    view.update({shade:'studio',hairColor},look)
    view.mesh.visible=true
    stage.scene.add(view.mesh)
    const camera=build.camera(new T.Box3().setFromArray(fitted.groom.positions))
    return build.image(renderer,()=>renderer.render(stage.scene,camera))
  }finally{
    view?.dispose()
    stage?.dispose()
  }
}

// ---- one at a time

const sleep=()=>new Promise(done=>setTimeout(done,150))

// add(work, job) runs work(signal, idle) for one job at a time, with a pause
// before each. job: {signal, wanted, busy, halt}. A job waits while it is not
// wanted or busy. One which halt() becomes true for is aborted and run again
// later. idle() waits out busy(). The result is nothing once signal aborts.
export function pictureQueue({pause=sleep,watch=100}={}){
  const jobs=[]
  let running=false
  async function attempt(job){
    const {work,signal,busy,halt,done,fail}=job
    const own=new AbortController(),stop=()=>own.abort()
    signal.addEventListener('abort',stop)
    const timer=setInterval(()=>{if(halt())stop()},watch)
    const idle=async()=>{
      while(!own.signal.aborted&&busy())await pause()
      own.signal.throwIfAborted()
    }
    try{done(await work(own.signal,idle))}
    catch(e){
      if(signal.aborted)done()
      else if(own.signal.aborted)jobs.unshift(job)
      else fail(e)
    }finally{
      clearInterval(timer)
      signal.removeEventListener('abort',stop)
    }
  }
  async function run(){
    if(running)return
    running=true
    while(jobs.length){
      await pause()
      for(let i=jobs.length-1;i>=0;i--)if(jobs[i].signal.aborted)jobs.splice(i,1)[0].done()
      const at=jobs.findIndex(job=>job.wanted()&&!job.busy())
      if(at>=0)await attempt(jobs.splice(at,1)[0])
    }
    running=false
  }
  return (work,{signal,wanted=()=>true,busy=()=>false,halt=()=>false})=>new Promise((done,fail)=>{
    jobs.push({work,signal,wanted,busy,halt,done,fail})
    run()
  })
}

let pointerDown=false
if(typeof window!=='undefined'){
  const set=down=>()=>{pointerDown=down}
  window.addEventListener('pointerdown',set(true),true)
  for(const end of ['pointerup','pointercancel','blur'])window.addEventListener(end,set(false),true)
}
const hidden=()=>typeof document!=='undefined'&&document.hidden

// ---- reading

async function fileBytes(path,signal){
  const name=assetName(path)?.toLowerCase()
  const listed=lookFiles.find(file=>file.name.toLowerCase()===name)
  const found=listed&&await lookFile(listed.id,{signal})
  if(!found)throw Error('A file of this hairstyle is missing.')
  return found.bytes
}

// Styles share a few heads, which are kept for the page.
const heads=new Map()
async function sourceHead(item,signal){
  const {binding}=readWardrobeItem(await fileBytes(item,signal))
  const name=readBinding(await fileBytes(binding,signal)).head
  if(!heads.has(name)){
    const {positions}=await readGroomHead(await fileBytes(name,signal),companionDecompressor({signal}))
    heads.set(name,positions)
  }
  return heads.get(name)
}

// Read off the main thread and moved onto its own head, which changes nothing.
// custom leaves out the look of the style.
async function sourceStrands(item,head,signal){
  const {readGrooms}=await import('../../app/metahuman-grooms.js')
  const out=await readGrooms({choices:{hair:{item,custom:true}},target:head,scale:1,signal})
  const made=out.grooms.hair
  if(!made)throw Error(out.rows.find(row=>row.part==='Hair')?.reason??'The hairstyle could not be read.')
  return decodeGroom(made.bytes)
}

// Pictures of the strands of projects: the last ones drawn are kept, all others
// and those of an older pictureVersion are dropped. store has getPicture and
// savePicture of the app storage.
export const recentPictures=8
const recentKey='hgr-recent'
export async function saveRecent(key,picture,store){
  const current='hgr:'+pictureVersion+':'
  const kept=await store.getPicture(recentKey).catch(()=>undefined)
  const recent=[key,...(Array.isArray(kept)?kept:[]).filter(other=>other!==key&&other.startsWith(current))]
    .slice(0,recentPictures)
  await store.savePicture(key,picture,'hgr:',new Set(recent))
  await store.savePicture(recentKey,recent,recentKey,new Set([recentKey]))
}

const queue=pictureQueue()
const runtime={
  queue,
  get:async key=>(await import('../../app/storage.js')).getPicture(key),
  save:async(key,picture)=>(await import('../../app/storage.js')).savePicture(key,picture,cachePrefix,currentKeys),
  head:sourceHead,strands:sourceStrands,draw:drawGroomPicture,
  asset:async id=>(await import('../../app/storage.js')).getAsset(id),
  saveOwn:async(key,picture)=>saveRecent(key,picture,await import('../../app/storage.js'))
}

const jpeg=url=>new Blob([Uint8Array.from(atob(url.slice(url.indexOf(',')+1)),c=>c.charCodeAt(0))],
  {type:'image/jpeg'})

// A style which could not be drawn is left alone for this long (ms).
const retryAfter=60000
const failed=new Map()

// A cached picture comes at once, another is drawn in turn from what read(signal)
// gives, {head, groom}, while wanted() is true and loading() and the page allow it.
async function picture({key,name,read,save},{renderer,signal,wanted,loading=()=>false},tools){
  const kept=key&&await tools.get(key).catch(()=>undefined)
  if(kept)return kept
  if(Date.now()-failed.get(name)<retryAfter)return
  const halt=()=>loading()||hidden()
  return tools.queue(async(signal,idle)=>{
    try{
      const {head,groom}=await read(signal)
      await idle()
      const drawn=jpeg(tools.draw(renderer,groom,head))
      if(key)await save(key,drawn).catch(()=>{})
      return drawn
    }catch(e){
      if(!signal.aborted)failed.set(name,Date.now())
      throw e
    }
  },{signal,wanted,halt,busy:()=>halt()||pointerDown})
}

// The picture of a hairstyle of groomStyles as a JPEG Blob. Nothing once signal
// aborts. Throws when it cannot be drawn.
export function groomPicture(style,{deps,...options}){
  const tools={...runtime,...deps}
  return picture({key:style.hash&&pictureKey(style.hash),name:style.set,save:tools.save,
    async read(signal){
      const head=await tools.head(style.item,signal)
      return {head,groom:await tools.strands(style.item,head,signal)}
    }},options,tools)
}

// The picture of strands which a project carries, {id, name}, cached by the hash
// which is its id. skin() gives the head they are fitted to.
export function attachedPicture(item,{skin,deps,...options}){
  const tools={...runtime,...deps}
  return picture({key:'hgr:'+pictureVersion+':'+item.id,name:item.id,save:tools.saveOwn,
    async read(){
      const groom=decodeGroom(await tools.asset(item.id))
      return {groom,head:await skin()}
    }},options,tools)
}
