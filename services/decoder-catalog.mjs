// Shared by the page, Companion and the dev server: the routes of the decoder
// for Oodle blocks of MetaHuman packages and the limits of one request.
export const decoderRoute='/api/metahuman/decoder'
export const decompressRoute='/api/metahuman/decompress'
// Takes the bytes of the library file which the user chose, and nothing else.
export const decoderLibraryRoute='/api/metahuman/library'
export const decoderRoutes=new Map([[decoderRoute,['GET']],[decompressRoute,['POST']],[decoderLibraryRoute,['POST']]])
// Companion reports this as packages.decoder. Older releases lack the routes.
export const decoderApi=1
export const decoderLimits={raw:256*2**20,block:16*2**20,blocks:262144}

// A request is "HMD1", the number of blocks, a table of packed and unpacked
// sizes and the packed blocks, all little-endian. The answer is the unpacked
// bytes, one block after another.
export function decoderRequest(blocks){
  const head=new Uint8Array(8+8*blocks.length),view=new DataView(head.buffer)
  head.set([72,77,68,49])
  view.setUint32(4,blocks.length,true)
  blocks.forEach(({data,rawSize},i)=>{
    view.setUint32(8+8*i,data.length,true)
    view.setUint32(12+8*i,rawSize,true)
  })
  return [head,...blocks.map(block=>block.data)]
}
