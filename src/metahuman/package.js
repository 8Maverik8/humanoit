// A .mhpkg file is a ZIP with a manifest and Unreal asset packages. Only the
// editable character kind is read. Entries are unpacked one at a time.
import {unzipSync} from 'fflate'

export const limits={archive:1024**3,entries:512,entry:384*2**20,total:1024**3,manifest:2**20}
const refused={
  CharacterAssembly:'assembled characters are not supported',
  SkeletalClothing:'clothing packages are not supported',
  OutfitClothing:'clothing packages are not supported',
  Groom:'hair packages are not supported'
}
const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged MetaHuman package · '+label)}
const unsafe=name=>/(^|\/)\.{1,2}(\/|$)|^\/|\/\/|[\\:\0]/.test(name)

export function openPackage(input){
  check(input instanceof Uint8Array&&input.length>0&&input.length<=limits.archive,'archive size')
  const files=new Map(),seen=new Set()
  let total=0
  // The wording of the ZIP library is not passed on.
  const unzip=filter=>{
    try{return unzipSync(input,{filter})}
    catch(e){
      if(e.message.startsWith('Unsupported'))throw e
      return check(false,'unreadable archive')
    }
  }
  unzip(entry=>{
    const name=entry.name,size=Math.max(entry.size,entry.originalSize)
    check(!unsafe(name),'unsafe entry path')
    check(!seen.has(name.toLowerCase()),'duplicate entry')
    seen.add(name.toLowerCase())
    total+=size
    check(seen.size<=limits.entries&&size<=limits.entry&&total<=limits.total,'unpacked size')
    if(!name.endsWith('/'))files.set(name,entry.originalSize)
    return false
  })
  const read=name=>{
    check(files.has(name),'missing entry')
    const out=unzip(entry=>entry.name===name)[name]
    check(out?.length===files.get(name),'truncated entry')
    return out
  }
  check(files.has('Manifest.json'),'no Manifest.json')
  check(files.get('Manifest.json')<=limits.manifest,'manifest size')
  let manifest
  try{manifest=JSON.parse(new TextDecoder().decode(read('Manifest.json')))}catch{check(false,'unreadable Manifest.json')}
  const kind=manifest?.assetType,details=manifest?.details??{}
  check(kind==='Character',Object.hasOwn(refused,kind)?refused[kind]:'unknown asset type')
  check(details.bIsEditableCharacter===true,'the character is not editable (assembled characters are not supported)')
  const roots=[...files.keys()].filter(name=>!name.includes('/')&&name.endsWith('.uasset'))
  check(roots.length<=1&&!(details.numUniqueCharacters>1),'packages with several assets are not supported')
  check(roots.length===1,'no character asset')
  // The engine folder of the character file, /Game/…/ for an asset /Game/…/Hero.Hero,
  // in lower case. Other files of the package are found from it.
  const at=/^(\/.*\/)([^/.]+)\.([^/.]+)$/.exec(String(manifest.assetData?.objectPath).toLowerCase())
  const folder=at&&at[2]===at[3]&&roots[0].slice(0,-7).toLowerCase()===at[2]?at[1]:null
  return {files,read,folder,character:roots[0],name:String(manifest.name??roots[0].slice(0,-7)).slice(0,128),
    engineVersion:String(details.engineVersion??'').slice(0,32),grooms:details.bContainsGrooms===true,clothing:details.bContainsClothing===true}
}
