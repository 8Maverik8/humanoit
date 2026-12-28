// The last step of importing downloaded clothing: the garment is fitted to the
// open MetaHuman and worn in one Undo step. Wearing the same garment again
// replaces it.
import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {fitClothingInWorker} from './metahuman-clothing-fit.js'
import {addGarment,createWardrobe,moveGarment} from '../clothing/wardrobe.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {skinProblem} from '../clothing/own-skin.js'
import {isTop} from '../clothing/definitions.js'

const runtime={
  fit:fitClothingInWorker,
  headVertices:async()=>(await import('../head/archive.js')).HEAD,
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args),
  read:async id=>(await import('./storage.js')).getAsset(id),
  // Every stored map of the wardrobe against the limits of a project file.
  mapFiles:async(...args)=>(await import('./storage.js')).garmentMapFiles(...args)
}
const errors={
  character:'Open a character first, then import the clothing.',
  busy:'Another task is running. Import the clothing again.',
  moving:'Stop the animation or preview first, then import the clothing.',
  draft:'Finish the open garment draft first, then import the clothing.',
  body:'This character does not have the MetaHuman body which the clothing needs.',
  joints:'This character lacks a joint which the clothing needs.',
  changed:'The open project changed. Import the clothing again.',
  store:'Could not store the garment maps. Check browser storage space.',
  empty:'The fitted garment has no triangles with an area.',
  wear:'Could not wear this garment.'
}
const fail=key=>{throw Error(errors[key])}

// inTask: the caller is the running task itself.
export function ready(ctx,{inTask}={}){
  if(ctx.s?.engine!=='epic'||!ctx.model?.restPositions)fail('character')
  if(!inTask&&ctx.loading||ctx.pending)fail('busy')
  const {motion,clothing}=ctx
  if(motion?.active||motion?.dynamic||motion?.baking||ctx.hairPreview||ctx.footLift?.active)fail('moving')
  if(clothing?.pattern||clothing?.hasDraft?.())fail('draft')
}
// What only this character can tell, before the Worker starts.
export function checkBody({body,model},{garment:{skin},skeleton},head){
  if(!body?.jointNames||!model.skin||!(model.restPositions.length>3*head))fail('body')
  const joints=new Set()
  skin.weights.forEach((weight,i)=>{if(weight)joints.add(skeleton[skin.indices[i]].name)})
  if(skinProblem(body,{joints:[...joints]}))fail('joints')
}
export const same=(a,b)=>a?.length===b.length&&b.every((v,i)=>a[i]===v)
// A macrotask, so that the page can draw and take a click on Cancel.
export const breathe=()=>new Promise(resolve=>setTimeout(resolve))
function base64(array){
  const bytes=new Uint8Array(array.buffer,array.byteOffset,array.byteLength)
  let text=''
  for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000))
  return btoa(text)
}

// The fit mirrors the garment, so its winding is judged against the skin, which
// is wound outward.
function turnOutward(points,triangles,rest,skin){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(Float32Array.from(rest),3))
  geometry.setIndex(new BufferAttribute(Uint32Array.from(skin),1))
  const tree=new MeshBVH(geometry,{indirect:true})
  const face=(from,list,f)=>new Triangle(...[0,1,2].map(k=>new Vector3().fromArray(from,3*list[3*f+k])))
  const count=triangles.length/3,centre=new Vector3(),out=new Vector3(),normal=new Vector3()
  let vote=0
  for(let f=0,step=Math.max(1,Math.floor(count/2000));f<count;f+=step){
    const cloth=face(points,triangles,f)
    const hit=tree.closestPointToPoint(cloth.getMidpoint(centre))
    vote+=cloth.getNormal(out).dot(face(rest,skin,hit.faceIndex).getNormal(normal))
  }
  if(vote<0)for(let i=0;i<triangles.length;i+=3)[triangles[i+1],triangles[i+2]]=[triangles[i+2],triangles[i+1]]
  return triangles
}

// The triangles which the reader of project geometry accepts: the same test on
// millimetres and the same limit as in clothing/project-geometry.js.
function withArea(positions,indices){
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),kept=[]
  for(let i=0;i<indices.length;i+=3){
    a.fromArray(positions,3*indices[i])
    b.fromArray(positions,3*indices[i+1]).sub(a)
    c.fromArray(positions,3*indices[i+2]).sub(a)
    if(!(b.cross(c).lengthSq()<1e-12))kept.push(indices[i],indices[i+1],indices[i+2])
  }
  return kept
}

// Geometry version 3: millimetres, and UV with the origin at the bottom left.
// Triangles without area go, with the vertices which only they used.
function geometryOf(garment,{positions,skin,mask},indices){
  const points=Array.from(positions,v=>1000*v),kept=withArea(points,indices)
  if(!kept.length)fail('empty')
  const used=new Uint8Array(points.length/3)
  for(const v of kept)used[v]=1
  const from=[],to=new Uint32Array(used.length)
  used.forEach((on,v)=>{if(on)to[v]=from.push(v)-1})
  const take=(array,size)=>from.flatMap(v=>Array.from({length:size},(_,k)=>array[size*v+k]))
  const vertices=new Map()
  const meshVertex=Uint32Array.from(take(garment.meshVertex,1),id=>{
    if(!vertices.has(id))vertices.set(id,vertices.size)
    return vertices.get(id)
  })
  const {influences}=skin
  return {dropped:(indices.length-kept.length)/3,geometry:{version:3,parts:[{region:'cloth',
    indices:kept.map(v=>to[v]),
    positions:take(points,3),
    uv:take(garment.uv,2).map((v,i)=>1000*(i%2?1-v:v))}],
    skin:{version:1,joints:skin.joints,bindJoints:skin.bindJoints,influences,
      indices:base64(Uint16Array.from(take(skin.indices,influences))),
      weights:base64(Uint16Array.from(take(skin.weights,influences),w=>Math.round(65535*w))),
      meshVertex:base64(meshVertex),...mask.hidden&&{hidden:mask.hidden}}}}
}

// A row of the editor. Its reason is a constant text, for translation.
export const row=(part,use,reason,deviation)=>({part,read:'read',use,source:'editor',reason,...deviation&&{deviation}})

// Stores the maps which the preview material can show and returns their references.
// left collects the parts whose rows of the reader give way to those added here.
// check throws once the import is off.
async function storeMaps({baseColor,normal,orm},rows,left,{save:keep,signal,check}){
  const save=async(...args)=>{
    let saved
    try{saved=await keep(...args)}
    catch{
      signal.throwIfAborted()
      fail('store')
    }
    check()
    return saved
  }
  const refs={}
  const leave=(part,reason)=>{
    left.add(part)
    rows.push(row(part,'not-applied',reason))
  }
  const store=async map=>'asset:'+(await save(map.image.bytes,'garment-map.png')).id
  if(baseColor){
    if(baseColor.colorSpace==='srgb')refs.colorMap=await store(baseColor)
    else leave('baseColor','The color map is linear and is not used.')
  }
  if(normal){
    if(normal.colorSpace==='linear')refs.normalMap=await store(normal)
    else leave('normal','The normal map is stored as sRGB and is not used.')
  }
  if(orm){
    refs.roughnessMap=refs.occlusionMap=await store(orm)+(orm.colorSpace==='srgb'?':orm-srgb':':orm')
    rows.push(row('metalness','not-applied','The metalness of the ORM map is not applied.'))
  }
  return refs
}

// The geometry of a fitted garment and the rows about it.
export function builtGarment({model,body},clothing,fitted){
  const {garment}=clothing,{measured,mask}=fitted
  const indices=turnOutward(fitted.positions,Array.from(garment.triangles),model.restPositions,body.triangles)
  const {geometry,dropped}=geometryOf(garment,fitted,indices)
  const rows=[]
  if(dropped)rows.push(row('degenerate triangles','not-applied','Triangles without area were left out.',String(dropped)))
  if(measured.unpaired)rows.push(row('fit','not-applied','Some body vertices found no pair and were left out of the fit.'))
  if(mask.empty)rows.push(row('hidden skin','not-applied','No skin could be hidden under the garment.'))
  else if(mask.restored)rows.push(row('hidden skin','applied','Some covered skin stays visible to avoid holes.'))
  if(clothing.material.twoSided===false)rows.push(row('two sided','not-applied','The cloth is drawn from both sides.'))
  return {geometry,rows}
}

// The material of a garment, with its maps stored. See storeMaps.
export async function garmentMaterial(maps,rows,left,tools){
  return {shader:'woven',color:'#ffffff',roughness:1,mapScale:1,rotation:0,metalness:0,
    weaveContrast:0,weaveNormalStrength:0,wrinkleStrength:0,tensionMode:false,
    ...await storeMaps(maps,rows,left,tools)}
}

export const garmentName=clothing=>clothing.name.trim().slice(0,80)||'Clothing'

// Takes an earlier import of the same garment out of the items. Returns it and
// its place, or nothing.
export function takeEarlier(items,name,geometry){
  const at=items.findIndex(item=>item.name===name&&item.geometry?.skin?.weights===geometry.skin.weights&&
    item.geometry.skin.meshVertex===geometry.skin.meshVertex)
  return at<0?undefined:{at,old:items.splice(at,1)[0]}
}

// The wardrobe with the garment worn over the body, in the place of an earlier
// import of the same garment. The wardrobe of the project stays as it is.
function wear(wardrobe,name,geometry,material,rows){
  const next=wardrobe?{...wardrobe,items:wardrobe.items.slice()}:createWardrobe()
  const {at,old}=takeEarlier(next.items,name,geometry)??{}
  const tops=[],outfits=[]
  next.items=next.items.map(item=>{
    if(!item.visible)return item
    const list=isTop(item)||item.baseCoverage==='top'?tops:
      item.type==='projectGarment'&&item.baseCoverage==='both'?outfits:null
    if(!list)return item
    list.push(item.name)
    return {...item,visible:false}
  })
  const item=addGarment(next,'projectGarment',{id:old?.id,name,geometry,baseCoverage:'top',
    regions:{whole:{material},cloth:{material}}})
  if(old){
    moveGarment(next,item.id,at)
    rows.push(row('replaced layer','replaced','The same garment, worn before, was replaced.'))
  }
  if(tops.length)rows.push(row('hidden tops','replaced','Other tops were hidden.',tops.join(', ')))
  if(outfits.length)rows.push(row('hidden outfits','replaced',
    'Garments which cover the top and the bottom were hidden.',outfits.join(', ')))
  return {next,id:item.id}
}

// clothing: what readClothing returns. onApply is called when it is too late to
// cancel. Resolves with {id,report}, the report being its rows: those of the
// editor, then those of the reader. An error with shown:true was shown already.
export async function wearMetaHumanClothing(ctx,clothing,{signal=new AbortController().signal,onProgress,onApply,deps}={}){
  const tools={...runtime,...deps}
  signal.throwIfAborted()
  ready(ctx)
  const start=ctx.s,body=ctx.body,rest=Float32Array.from(ctx.model.restPositions)
  const check=()=>{
    signal.throwIfAborted()
    if(ctx.s!==start||ctx.body!==body||!same(ctx.model?.restPositions,rest))fail('changed')
  }
  const step=async text=>{
    if(text)onProgress?.(text)
    await breathe()
    check()
  }
  const head=await tools.headVertices()
  check()
  checkBody(ctx,clothing,head)
  await step('Preparing the character…')
  const fitted=await tools.fit(clothing,{body,model:ctx.model,settings:start,signal,onProgress})
  check()
  await step('Building the garment…')
  const {geometry,rows}=builtGarment(ctx,clothing,fitted)

  // As late as possible: a stored map stays in the store after a Cancel.
  await step('Storing the maps…')
  const left=new Set()
  const material=await garmentMaterial(clothing.maps,rows,left,{save:tools.save,signal,check})
  await step('Wearing the garment…')
  const before=JSON.stringify(start.wardrobe??null)
  const {next,id}=wear(start.wardrobe,garmentName(clothing),geometry,material,rows)
  await step()
  checkWardrobeSize(next)
  await tools.mapFiles(next,tools.read)
  await step()
  ready(ctx)
  if(JSON.stringify(start.wardrobe??null)!==before)fail('changed')
  // The outer layer of the built-in wardrobe would cover the garment.
  const outer=!!start.look.outer&&start.look.outer!=='none'
  if(outer)rows.push(row('outer layer','replaced','The outer layer was taken off.'))
  const report=rows.concat(clothing.report.filter(item=>!left.has(item.part)))
  onApply?.()
  let written=false
  ctx.edit(s=>{
    written=true
    s.wardrobe=next
    s.look.clothing=true
    s.look.shade='studio'
    if(outer)s.look.outer='none'
  },'commit',{panel:true})
  // The editor catches its own failures and puts the project back.
  if(ctx.s!==start||ctx.s.wardrobe!==next)throw Object.assign(Error(errors.wear),written&&{shown:true})
  return {id,report}
}
