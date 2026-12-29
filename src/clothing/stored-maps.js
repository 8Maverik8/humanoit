// Maps of a garment with its own skin stay in the asset store, and its materials
// name them by the SHA-256 of the PNG bytes. An ORM image serves two slots.
// No imports, so the Companion bundles it as it is.
const image=/^asset:[0-9a-f]{64}$/,orm=/^asset:[0-9a-f]{64}:orm$/
const slots={colorMap:image,normalMap:image,roughnessMap:orm,occlusionMap:orm}

export const storedMap=(slot,value)=>
  typeof value==='string'&&Object.hasOwn(slots,slot)&&slots[slot].test(value)

// The hashes which the regions and the look of the author name. It also reads
// a wardrobe file before that is checked.
export function storedMapIds(items){
  const ids=new Set()
  for(const item of items??[]){
    for(const part of [...Object.values(item?.regions??{}),item?.author]){
      for(const slot in slots){
        const value=part?.material?.[slot]
        if(storedMap(slot,value))ids.add(value.slice(6,70))
      }
    }
  }
  return [...ids]
}

export function checkStoredMaps(list){
  let total=0
  for(const bytes of list){
    const head=bytes.length>=24&&new DataView(bytes.buffer,bytes.byteOffset,24)
    // The PNG signature, then the IHDR chunk with the width and the height.
    if(!head||head.getUint32(0)!==0x89504e47||head.getUint32(4)!==0x0d0a1a0a||head.getUint32(12)!==0x49484452||
      [16,20].some(at=>head.getUint32(at)<1||head.getUint32(at)>4096))
      throw Error('A garment map must be a PNG of 1 to 4096 pixels a side.')
    total+=bytes.length
  }
  if(total>100e6)throw Error('Reduce garment maps to keep them under 100 MB in one project.')
}
