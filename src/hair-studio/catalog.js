// The hair library as one list: the catalog of a style, how long it is and who
// it is usually offered to, how the list is filtered and paged, and how long a
// style may take to load. No page and no storage here.

// Names which differ only in case or spaces around them are one catalog.
export const catalogKey=name=>name.trim().normalize('NFC').toLowerCase()
// The catalogs of a list, each in the first spelling found, sorted by name.
export function catalogNames(names){
  const found=new Map()
  for(const name of names){
    if(!name)continue
    const key=catalogKey(name)
    found.set(key,key==='humanoit'?'Humanoit':key===catalogKey(importedCatalog)?importedCatalog:found.get(key)??name)
  }
  return [...found.values()].sort((a,b)=>a.localeCompare(b))
}
// The choices of the other two filters, [id, label].
export const audiences=[['women','Women'],['men','Men']]
// Not the bare words: 'Short' is also a body height, which translates otherwise.
export const lengths=[['short','Short hair'],['medium','Medium hair'],['long','Long hair']]

// The length of a MetaHuman set by the size letter in its name.
export const lengthLetters={S:'short',M:'medium',L:'long'}
// The readable name of a MetaHuman set: 'Hair_M_BobStraight' is
// 'Bob straight · medium'. Another name stays as it is.
export function setLabel(set){
  const [,size,name]=set.match(/^[^_]+_([SML])_(.+)$/)??[]
  if(!name)return set
  const words=name.replace(/([a-z0-9])(?=[A-Z])/g,'$1 ').toLowerCase()
  return words.charAt(0).toUpperCase()+words.slice(1)+' · '+lengthLetters[size]
}

// What worn strands are called, by their file name. A MetaHuman wardrobe item is
// recognised also when the catalogue lacks it.
export function groomTitle(file){
  const name=file.replace(/\.hgr$/i,'')
  const set=name.match(/^WI_([^_]+_[SML]_.+)$/)?.[1]
  return {label:set?setLabel(set):name}
}

// Length and audience of the procedural cuts, as their pictures show them: long
// reaches below the shoulders. No audience: offered to both.
export const cutTraits={
  silk:{length:'medium'},
  bob:{length:'medium',audience:'women'},
  waves:{length:'medium'},
  coils:{length:'medium'},
  tail:{length:'long'},
  braid:{length:'long'},
  cascade:{length:'long',audience:'women'},
  lob:{length:'medium',audience:'women'},
  sidePart:{length:'short',audience:'men'},
  crew:{length:'short',audience:'men'},
  buzz:{length:'short'},
  slickBack:{length:'short',audience:'men'}
}

// The filters and pages of the library of a slot. They live as long as the
// editor, so they survive applying a style, Undo and a visit to another tab.
// catalogs are the names known last, for the forms which save a style.
export const libraryView=(ctx,slot='hair')=>{
  const hair=ctx.hairLibrary??={audience:'all',catalog:'',length:'all',page:0,catalogs:['Humanoit']}
  return slot==='hair'?hair:hair[slot]??={catalog:'',page:0,catalogs:['Humanoit']}
}

// The section whose style a mark belongs to, by the ID alone, so that it also
// holds for styles which are not listed. The MetaHuman sets carry it in the name.
export const markSlot=id=>/^(brows:|metahuman:Eyebrows_)/.test(id)?'brows':
  /^(lashes:|metahuman:Eyelashes_)/.test(id)?'lashes':'hair'

// The catalog of the styles kept as strands of a model, as it is written on disk.
export const importedCatalog='Imported'
// A catalog name is the user's own words and is shown as typed, all but this one,
// which the editor makes itself and therefore translates.
export const ownName=name=>name!==importedCatalog
// A style of strands carries its slot in its key, so that its marks and presets
// find their section without the list being read.
export const styleId=row=>row.strands?row.strands.slot+':'+row.id:row.id
// The library style which is worn in a slot: the one it was worn from, else the
// one holding the very file on the very skin. Refitting to another head changes
// the file, so the link comes first. The skin counts because one file may be
// attached to two characters, whose heads give it another place and size.
export function wornRow(rows,slot,item,skin){
  if(!item)return
  const own=rows.filter(row=>row.strands?.slot===slot)
  return own.find(row=>row.id===item.libraryId)??
    own.find(row=>row.item.id===item.id&&row.strands.skin===skin)
}

export const unfiltered=({audience='all',catalog='',length='all'})=>audience==='all'&&!catalog&&length==='all'

// A catalog and an audience are chosen by the user, so a style without one shows
// only where all are. An unknown length shows under every choice.
export function filterHair(entries,{catalog='',length='all',audience='all'}={}){
  const wanted=catalog&&catalogKey(catalog)
  return entries.filter(entry=>(!wanted||!!entry.catalog&&catalogKey(entry.catalog)===wanted)&&
    (length==='all'||!entry.length||entry.length===length)&&
    (audience==='all'||entry.audience===audience))
}

// Clears those filters of view which would hide entry, which was just saved, and
// turns to the first page.
export function uncover(view,entry){
  for(const [key,all] of [['audience','all'],['catalog',''],['length','all']])
    if(view[key]&&!filterHair([entry],{[key]:view[key]}).length)view[key]=all
  view.page=0
}

// The choices of how many tiles a page holds, the first one by default.
export const pageSizes=[12,24,48]
export const checkedPageSize=value=>pageSizes.includes(value)?value:pageSizes[0]
// One page of list, numbered from 0. lead is the number of cells of the first
// page which a tile that is not a style takes. from and to count styles.
export function pageOf(list,page,lead=0,size=pageSizes[0]){
  const first=size-lead
  const pages=1+Math.ceil(Math.max(0,list.length-first)/size)
  const at=Math.min(Math.max(0,Math.trunc(page)||0),pages-1)
  const start=at?first+(at-1)*size:0
  const items=list.slice(start,start+(at?size:first))
  return {items,page:at,pages,total:list.length,from:items.length?start+1:0,to:start+items.length}
}

const canonical=value=>JSON.stringify(value,(key,x)=>x&&typeof x==='object'&&!Array.isArray(x)?
  Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:1)):x)
const recipe=groom=>{
  const {title,libraryId,recentId,...rest}=groom??{}
  return canonical(rest)
}
// Whether two stored styles are the very same hairstyle, whatever their names.
export function sameHairstyle(a,b){
  return a.item?.id===b.item?.id&&a.color?.toLowerCase()===b.color?.toLowerCase()&&recipe(a.groom)===recipe(b.groom)
}

// The editor cannot be used while a style loads, so a load has a limit (ms). The
// heaviest selectable MetaHuman hairstyles, two million points and 39 MB of
// files, took 1.7 s to read and bind from a local disk. The limit is over
// fifteen times that, for a slower computer.
export const loadLimit=30000
export const slowLoad='The hairstyle took too long to load. Try again.'

// The result of run(signal), or a failure once ms have passed, even when run
// never settles. The signal is aborted then, and whatever run still returns is
// ignored.
export async function bounded(run,ms=loadLimit,message=slowLoad){
  const abort=new AbortController()
  let timer
  const late=new Promise((done,fail)=>{
    timer=setTimeout(()=>{
      const error=Error(message)
      fail(error)
      abort.abort(error)
    },ms)
  })
  try{return await Promise.race([(async()=>run(abort.signal))(),late])}
  finally{clearTimeout(timer)}
}
