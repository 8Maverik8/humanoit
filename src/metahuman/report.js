// The import report of a MetaHuman package, as a project stores it. It
// describes the moment of the import.
const maxRows=200,maxText=300,maxBytes=1e5
const reads=['read','unread','absent','needs-epic']
const uses=['applied','not-applied','replaced']
const optional=['source','reason','deviation']
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const text=v=>typeof v==='string'?v.slice(0,maxText):''

function checkedRow(input){
  if(!plain(input)||!text(input.part)||!reads.includes(input.read)||!uses.includes(input.use))return
  const row={part:text(input.part),read:input.read,use:input.use}
  for(const key of optional)if(text(input[key]))row[key]=text(input[key])
  return row
}

// The parts of the rows which are clothing.
export const clothingPart=/outfit|clothing/i
const maxPictures=12,maxPicture=20000,jpeg=/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/

// The pictures of items which the rows name, by their source. They have limits
// of their own and do not count towards the size of the rows.
function checkedPictures(input,rows){
  if(!plain(input))return
  const sources=new Set(rows.map(row=>row.source))
  const kept=Object.entries(input).filter(([source,url])=>sources.has(source)&&
    typeof url==='string'&&url.length<=maxPicture&&jpeg.test(url)).slice(0,maxPictures)
  if(kept.length)return Object.fromEntries(kept)
}

// A clean copy with only the known fields, within the limits of a project, or
// nothing when the input is not a report.
export function checkedReport(input){
  if(!plain(input)||input.version!==1||!Array.isArray(input.rows))return
  const rows=input.rows.slice(0,maxRows).map(checkedRow).filter(Boolean)
  const report={version:1,name:text(input.name),engineVersion:text(input.engineVersion),rows}
  const encoder=new TextEncoder(),size=v=>encoder.encode(JSON.stringify(v)).length
  let bytes=size(report)
  while(bytes>maxBytes&&rows.length)bytes-=size(rows.pop())+1
  const pictures=checkedPictures(input.pictures,rows)
  if(pictures)report.pictures=pictures
  return report
}

const leftOut=/^(\d+) more rows were left out\.$/

// A copy of the report in which added takes the place of the rows of these
// parts, or of the rows which parts, as a function, picks. Within the limits of a
// project the other rows are left out first, from the end, and counted in the
// last row together with those left out before.
export function replaceRows(report,parts,added){
  const goes=typeof parts==='function'?parts:row=>parts.includes(row.part)
  const rows=report.rows.slice()
  const last=rows.at(-1),cut=last?.part==='report'&&leftOut.exec(last.reason??'')
  let left=cut?+cut[1]:0
  if(cut)rows.pop()
  const first=rows.findIndex(goes)
  const others=rows.filter(row=>!goes(row))
  const at=first<0?others.length:first
  const fresh=added.map(checkedRow).filter(Boolean)
  const build=()=>({...report,rows:[...others.slice(0,at),...fresh,...others.slice(at),
    ...left?[{part:'report',read:'read',use:'not-applied',reason:left+' more rows were left out.'}]:[]]})
  const size=({pictures,...v})=>new TextEncoder().encode(JSON.stringify(v)).length
  let next=build()
  while(others.length&&(next.rows.length>maxRows||size(next)>maxBytes)){
    others.pop()
    left++
    next=build()
  }
  return next
}
