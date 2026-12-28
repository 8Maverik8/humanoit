// Rebuilds services/metahuman-look.json from the user's own copy of the content
// of the MetaHuman Character plugin, with its files as installed:
//
//   node scripts/metahuman-look-list.mjs <Content folder> [--check]
//
// The folder is only read. The list holds names, sizes, hashes, texture formats
// and point counts, nothing of the content of a file and no path of the disk.
// The entries of the eyes, mouth and skin stay as they are listed, with what was
// missing added. Those of the hairstyles are found through their wardrobe items.
import {createHash} from 'node:crypto'
import {readFile,readdir,rename,rm,writeFile} from 'node:fs/promises'
import {realpathSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {lookGroomGroups,lookLimit,lookMaxLimit,lookMaxPoints} from '../services/metahuman-look-catalog.mjs'
import {readBinding} from '../src/metahuman/groom.js'
import {readWardrobeItem} from '../src/metahuman/groom-look.js'
import {contentName,resolveInstance} from '../src/metahuman/material.js'
import {textureInfo} from '../src/metahuman/texture.js'
import {readPackage,readProperties} from '../src/metahuman/uasset.js'

const wardrobes='Optional/Grooms/Bindings'
// The folder of wardrobe items of each group.
const kinds={hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}
const hairMaterial='Materials/MI_Hair.uasset'
// The head of a few newer hairstyles, which is not read. They stay listed.
const unsupportedHead='optional/grooms/groommesh/mh_groom_head.uasset'
// Added to the size of the uncompressed copy of a file.
const margin=65536
// What an earlier run recorded and this one must find again.
const recorded=['bytes','sha256','payload','format','width','height','points']
const safeName=/^(?!\/)(?!.*\.\.)[\w/ -]+\.uasset$/

const check=(ok,label)=>{if(!ok)throw Error(label)}
const stem=name=>name.slice(name.lastIndexOf('/')+1,-'.uasset'.length)

function only(pkg,cls,name){
  const found=pkg.exports.filter(e=>e.cls===cls)
  check(found.length===1,'one '+cls+' is expected in '+name)
  return found[0]
}

// Points of all groups of strands. NumCurveVertices counts one more vertex than
// each strand has points.
function groomPoints(bytes,name){
  const pkg=readPackage(bytes)
  const groups=readProperties(pkg,only(pkg,'GroomAsset',name)).values.HairGroupsInfo
  const points=Array.isArray(groups)?groups.reduce((n,group)=>n+group?.NumCurveVertices-group?.NumCurves,0):NaN
  check(Number.isSafeInteger(points)&&points>0,'no usable HairGroupsInfo in '+name)
  return points
}

function texture(pkg,name){
  const wanted=stem(name).toLowerCase()
  const item=pkg.exports.find(e=>e.cls==='Texture2D'&&e.name.toLowerCase()===wanted)
  check(item,'no texture in '+name)
  const {format,width,height}=textureInfo(readProperties(pkg,item).values)
  check(/^TSF_\w+$/.test(format)&&Number.isSafeInteger(width)&&Number.isSafeInteger(height),'no source in '+name)
  check(pkg.trailer.size===1,'one payload is expected in '+name)
  return {format,width,height,payload:pkg.trailer.keys().next().value}
}

// The entry of one file. given: what is known about it before it is read.
function describe(bytes,{id,groups,pattern,set,name},{isTexture,isGroom}={}){
  const pkg=readPackage(bytes)
  const points=isGroom?groomPoints(bytes,name):undefined
  let size=bytes.length+margin
  for(const payload of pkg.trailer.values())size+=payload.rawSize-payload.size
  const entry={id,...isTexture&&texture(pkg,name),groups,...pattern&&{pattern},...set&&{set},name,bytes:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex'),...points!==undefined&&{points}}
  // A groom with too many points is not read, so it gets no larger limit. Its
  // file must still be small enough to be counted as installed.
  if(points>lookMaxPoints)check(bytes.length<=lookMaxLimit,name+' is larger than the ceiling')
  else if(size>lookLimit){
    check(size<=lookMaxLimit,'an uncompressed copy of '+name+' is larger than the ceiling')
    entry.limit=size
  }
  return entry
}

// folder: the Content folder. current: the list as it is. Returns the new list
// as text. Any file which is missing or differs from what was recorded stops it.
export async function lookList(folder,current){
  async function read(name){
    check(safeName.test(name),'unexpected name '+name)
    try{return await readFile(join(folder,name))}
    catch(e){throw Error('cannot read '+name+' · '+e.code)}
  }
  const known=new Map(current.files.map(file=>[file.id,file]))
  const out=[],ids=new Map()
  const add=entry=>{
    check(/^[a-z0-9_-]+$/.test(entry.id),'unexpected id '+entry.id)
    check(!ids.has(entry.id),'two files have the id '+entry.id+': '+ids.get(entry.id)+' and '+entry.name)
    const before=known.get(entry.id)
    if(before)for(const key of recorded)
      check(before[key]===undefined||before[key]===entry[key],key+' of '+entry.name+' differs from the listed one')
    ids.set(entry.id,entry.name)
    out.push(entry)
  }

  for(const file of current.files){
    // Pictures and hairstyles are found again through the wardrobe items.
    if(file.picture||file.groups.some(group=>lookGroomGroups.includes(group)))continue
    // The optional file is the user's own and not part of the content.
    if(file.optional){ids.set(file.id,file.name);out.push(file);continue}
    add(describe(await read(file.name),file,{isTexture:file.payload!==undefined||file.pattern!==undefined}))
  }

  // The entry of the picture which a wardrobe item names, or nothing when it
  // names none or its file cannot be used: a style works without one.
  async function picture(bytes,wardrobe){
    const pkg=readPackage(bytes)
    const named=readProperties(pkg,only(pkg,'MetaHumanWardrobeItem',wardrobe)).values.ThumbnailImage
    const name=typeof named==='string'?contentName(named):undefined
    if(!name)return
    try{
      const entry=describe(await read(name),{id:stem(name).toLowerCase(),groups:[],name},{isTexture:true})
      return {...entry,picture:true}
    }catch{}
  }

  const shared=async(name,groups,id=stem(name).toLowerCase())=>add(describe(await read(name),{id,groups,name}))
  // The material of the hair, its parents and the functions they call.
  const material=[]
  await resolveInstance(hairMaterial,async name=>{
    material.push(name)
    return read(name)
  })
  // The skin has other functions of some of the same names, which are listed
  // already under the plain id. Those of the hair then take their folder too.
  for(const name of new Set(material)){
    const id=stem(name).toLowerCase()
    await shared(name,[...lookGroomGroups],ids.has(id)?'materials_'+id:id)
  }

  const hairstyles=[],heads=new Set()
  for(const [group,kind] of Object.entries(kinds)){
    const dir=wardrobes+'/'+kind
    let names
    try{names=await readdir(join(folder,dir))}
    catch(e){throw Error('cannot read '+dir+' · '+e.code)}
    const items=names.filter(name=>/^WI_.*\.uasset$/i.test(name)).sort()
    check(items.length,'no wardrobe items in '+dir)
    for(const item of items){
      const wardrobe=dir+'/'+item
      const bytes=await read(wardrobe)
      const binding=contentName(readWardrobeItem(bytes).binding)
      check(binding,'no binding of the content in '+wardrobe)
      const {groom,head}=readBinding(await read(binding))
      const strands=contentName(groom),mesh=contentName(head)
      check(strands&&mesh,'no groom or head of the content in '+binding)
      const unsupported=mesh.toLowerCase()===unsupportedHead
      if(!unsupported)heads.add(mesh)
      hairstyles.push({group,set:stem(item).slice('WI_'.length),wardrobe,binding,strands,unsupported,
        // The page draws its own pictures of hair, on the mannequin.
        picture:group==='hair'?undefined:await picture(bytes,wardrobe)})
    }
  }
  for(const name of [...heads].sort())await shared(name,[...lookGroomGroups])
  for(const {group,set,wardrobe,binding,strands,unsupported,picture} of hairstyles){
    const file=async(name,id,options,extra)=>add({...describe(await read(name),{id,groups:[group],set,name},options),...extra})
    await file(wardrobe,stem(wardrobe).toLowerCase(),{},
      {...picture&&{thumbnail:picture.id},...unsupported&&{unsupported:true}})
    // A few bindings lack the suffix, and would have the id of their groom.
    const id=stem(binding).toLowerCase()
    await file(binding,id.endsWith('_binding')?id:id+'_binding')
    await file(strands,stem(strands).toLowerCase(),{isGroom:true})
    // Two items may share a picture. No group counts it.
    if(picture&&!ids.has(picture.id))add(picture)
  }
  // A picture may go: nothing needs it.
  for(const [id,file] of known)check(file.picture||ids.has(id),'the listed file '+id+' was not found')

  return '{\n"revision":'+JSON.stringify(current.revision)+',\n"engine":'+JSON.stringify(current.engine)+
    ',\n"files":[\n'+out.map(file=>JSON.stringify(file)).join(',\n')+'\n]\n}\n'
}

export const listFile=fileURLToPath(new URL('../services/metahuman-look.json',import.meta.url))

// Returns the exit code.
export async function main(args,{target=listFile,log=console.log,fail=console.error}={}){
  const compare=args.includes('--check'),folders=args.filter(arg=>arg!=='--check')
  if(folders.length!==1||folders[0].startsWith('-')){
    fail('Usage: node scripts/metahuman-look-list.mjs <Content folder> [--check]')
    return 2
  }
  const temporary=target+'.tmp'
  try{
    const before=await readFile(target,'utf8')
    const text=await lookList(folders[0],JSON.parse(before))
    const count=JSON.parse(text).files.length
    if(compare){
      if(text===before){log('The list is up to date: '+count+' files.');return 0}
      fail('The list differs from the folder.')
      return 1
    }
    // Written whole or not at all.
    await writeFile(temporary,text)
    await rename(temporary,target)
    log((text===before?'Unchanged: ':'Written: ')+count+' files.')
    return 0
  }catch(e){
    await rm(temporary,{force:true})
    fail('The list was not changed: '+e.message)
    return 1
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href)
  process.exitCode=await main(process.argv.slice(2))
