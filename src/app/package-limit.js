// A .mhpkg has a larger size limit than the other imported files: its maps are
// big, and a copy without compression is several times its download. Imports of
// packages up to 970 MiB kept the memory of the tab below 3 GiB in Chrome, and
// the package reader takes nothing above 1 GiB.
export const fullPackageLimit=1024**3
// For a device which reports less than 8 GiB of memory.
export const smallPackageLimit=256e6

const sizeText=bytes=>bytes>=1024**3?+(bytes/1024**3).toFixed(1)+' GB':
  Math.floor(bytes/(bytes%1024**2?1e6:1024**2))+' MB'

// The reason to refuse a package before it is read, or null. memory is
// navigator.deviceMemory, which not every browser has.
export function packageRefusal(size,memory){
  const small=memory<8,limit=small?smallPackageLimit:fullPackageLimit
  if(size<=limit)return null
  return (small?'This computer does not have enough memory for this package.':'This package is too large.')+
    ' Choose a .mhpkg file up to '+sizeText(limit)+'.'
}
