// The hairstyle of a character package: from its wardrobe item to a groom on the
// head of the character. All four files are in the package or it is refused.
import {readGroom,readGroomHead,readBinding} from './groom.js'
import {readPackage,readProperties} from './uasset.js'
import {maxRawSize} from './compressed.js'
import {encodeGroom} from '../hair-studio/groom/format.js'
import {skinSurface} from '../hair-studio/groom/bind.js'
import {HEAD} from '../head/archive.js'

// How far the middle root may be from the head which the hairstyle was made on,
// in metres. Above it the head is taken for another one. The flat triangles of a
// head miss its round surface by far less, and an author may sink the roots a
// little. Single strands can start further out, inside gathered hair, so those
// beyond looseGap are only counted.
// Root distances are stored as float32. Use the same precision at the cutoffs.
const maxMedian=Math.fround(.002),looseGap=Math.fround(.005)

// The files of the hairstyle of an opened package. They are copies, so the
// package can be let go. used: their entries.
export function hairFiles(pkg,item){
  const used=[]
  const find=(path,what)=>{
    const entry=pkg.locate(path)
    if(!entry)throw Error(what+' a reference to Unreal content which is not in the package.')
    // Its size is known before it is unpacked.
    if(pkg.files.get(entry)>maxRawSize)
      throw Error('A file of this hairstyle is larger than '+Math.round(maxRawSize/2**20)+' MiB.')
    used.push(entry)
    return entry
  }
  const wardrobe=readPackage(pkg.read(find(item,'This is')))
  const items=wardrobe.exports.filter(e=>e.cls==='MetaHumanWardrobeItem')
  if(items.length!==1)throw Error('This is not a wardrobe item.')
  // A text before 5.8, the Asset of a struct since.
  const asset=readProperties(wardrobe,items[0]).values.PrincipalAsset
  const path=typeof asset?.Asset==='string'?asset.Asset:asset
  const bound=readBinding(pkg.read(find(path,'The binding of this hairstyle is')))
  // Both are found before either is read, because they are the large files.
  const groom=find(bound.groom,'The strands of this hairstyle are')
  const head=find(bound.head,'The head of this hairstyle is')
  return {roots:bound.roots,groom:pkg.read(groom),head:pkg.read(head),used}
}

// files: those of hairFiles, which are emptied as they are read. target: the head
// vertices of the character in the frame of the portrait group times scale, the
// scale of that group, so in metres. The stored positions are divided by it
// again, the radii are not. loose counts the roots which are away from the head.
export async function readHairstyle(files,{target,scale,decompress,hash}){
  if(!(Number.isFinite(scale)&&scale>0&&target?.length===3*HEAD&&target.every(Number.isFinite)))
    throw Error('The scale of the head is not usable.')
  const take=key=>{
    const bytes=files[key]
    files[key]=undefined
    return bytes
  }
  const groom=await readGroom(take('groom'),decompress,{hash})
  const {strands,points}=groom.counts
  if(files.roots!==strands)throw Error('The binding has '+files.roots+' roots, the hairstyle '+strands+' strands.')
  const head=await readGroomHead(take('head'),decompress,{hash})
  const distances=new Float32Array(strands)
  const {apply}=skinSurface(head.positions,head.triangles)
    .bind({strands,offsets:groom.offsets,positions:groom.positions},distances)
  if(distances.slice().sort()[strands>>1]>maxMedian)
    throw Error('At least half of the roots are more than 2 mm from the head in the file.')
  const loose=distances.reduce((n,gap)=>n+(gap>looseGap),0)
  const positions=groom.positions.slice()
  apply(target,positions)
  for(let i=0;i<positions.length;i++)positions[i]/=scale
  const bytes=encodeGroom({offsets:groom.offsets,positions,radii:groom.radii,group:groom.group})
  return {bytes,strands,points,loose}
}
