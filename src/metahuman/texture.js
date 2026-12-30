// Source pixels of a Texture2D asset of a .mhpkg: a single BGRA8 image, stored
// either plain or as differences from the row above.
const maxSide=8192
const check=(ok,label)=>{if(!ok)throw Error('Unsupported texture · '+label)}

// Settings that change the picture the engine builds from the source, with their
// defaults. None of them is applied here.
const defaults={bFlipGreenChannel:false,bChromaKeyTexture:false,CompositeTexture:null,AdjustBrightness:1,
  AdjustBrightnessCurve:1,AdjustSaturation:1,AdjustRGBCurve:1,AdjustMaxAlpha:1,AdjustVibrance:0,AdjustHue:0,AdjustMinAlpha:0}

export function textureInfo(props){
  const s=props.Source??{},blocks=s.Blocks??[]
  return {width:s.SizeX,height:s.SizeY,slices:s.NumSlices??1,mips:s.NumMips??1,blocks:Array.isArray(blocks)?blocks.length:1,
    format:s.Format??'unknown',compression:s.CompressionFormat??'TSCF_None',
    settings:props.CompressionSettings??'TC_Default',srgb:props.SRGB!==false,
    changed:Object.keys(defaults).filter(k=>props[k]!==undefined&&props[k]!==defaults[k])}
}

export function checkTexture({width,height,slices,mips,blocks,format,compression}){
  check(Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width<=maxSide&&height<=maxSide,'size')
  check(format==='TSF_BGRA8','source format '+format)
  check(compression==='TSCF_None'||compression==='TSCF_UEDELTA','source compression '+compression)
  check(slices===1&&mips===1&&!blocks,'layers, mips or tiles')
}

// The difference rule restarts in tiles: the first row of a tile is stored as
// is. Small images are one tile. Larger ones are cut into runs of rows, and
// images wider than 1024 pixels into columns as well.
export function deltaTiles(width,height){
  const rows=w=>Math.ceil(height/Math.max(1,Math.floor(w*height/32768)))
  if(width*height<=136*136)return [{from:0,to:width,rows:height}]
  const stride=width*4
  if(stride<=4096)return [{from:0,to:width,rows:rows(width)}]
  const parts=Math.ceil(stride/4096)
  // A column is a whole number of 64 byte steps, 16 pixels.
  const column=Math.ceil(Math.floor((stride+Math.floor(parts/2))/parts)/64)*16
  const tiles=[]
  for(let from=0;from<width;from+=column){
    const to=Math.min(width,from+column)
    tiles.push({from,to,rows:rows(to-from)})
  }
  return tiles
}

// Turns the stored bytes into RGBA pixels in place.
export function decodeTexture(info,data){
  checkTexture(info)
  const {width,height,compression}=info,line=width*4
  check(data.length===line*height,'data size')
  if(compression==='TSCF_UEDELTA')for(const {from,to,rows} of deltaTiles(width,height))
    for(let y=1;y<height;y++){
      if(y%rows===0)continue
      // The array keeps the low 8 bits.
      for(let i=y*line+from*4,end=y*line+to*4;i<end;i++)data[i]+=data[i-line]
    }
  for(let i=0;i<data.length;i+=4){
    const blue=data[i]
    data[i]=data[i+2];data[i+2]=blue
  }
  return data
}
