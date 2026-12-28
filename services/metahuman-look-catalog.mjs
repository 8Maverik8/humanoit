// Shared by the page, Companion and the dev server: the files of the MetaHuman
// shared look, their routes and what counts as installed. The user copies these
// files from their own Unreal Engine. Humanoit has none of them.
import catalogue from './metahuman-look.json' with {type:'json'}

// sha256 and bytes are those of the engine files of this version. They label a
// file, they do not decide whether it is read. Some files have none.
// An entry with picture is the thumbnail of a hairstyle: it is in no group, so
// that a folder without it is as complete.
export const lookFiles=catalogue.files
// The groups whose files an import needs together: only they make the state.
export const lookStateGroups=['eyes','mouth','skin']
// Each hairstyle is a set of its own files, beside those which all of them share.
export const lookGroomGroups=['hair','brows','lashes']
export const lookGroups=[...lookStateGroups,...lookGroomGroups]
export const lookRoute='/api/metahuman/look'
export const lookFileRoute=id=>lookRoute+'/file/'+id
export const lookRoutes=new Map([[lookRoute,['GET']],...lookFiles.map(file=>[lookFileRoute(file.id),['GET']])])
// Companion reports this as packages.look. Older releases lack the routes.
export const lookApi=1
export const lookLimit=64*2**20
// A larger uncompressed copy has a limit of its own, never above this one.
export const lookMaxLimit=96*2**20
export const fileLimit=(file,usual=lookLimit)=>Math.min(file.limit??usual,lookMaxLimit)
// Shared hairstyles deliberately keep a lower limit than a groom from a package
// may have (maxPoints of src/metahuman/groom.js). A shared one with more is not
// read, so it gets no larger limit.
export const lookMaxPoints=(1<<21)-1
// Written by the user, not part of Unreal's content: class defaults which no
// asset contains. Optional, so no group counts it.
export const classDefaultsId='class-defaults'
// Said by the service and by the page. It names no path.
export const lookFolderMessage='The MetaHuman folder was not found or cannot be opened. Connect its disk and try again.'

// present: the ids which were found. An iris pattern is a pair of files, and a
// character needs only its own, so one whole pair is enough. missing names the
// files which every character needs; of the hairstyles only their count is given.
export function lookInventory(present,catalogued=lookFiles){
  const found=new Set(present)
  return Object.fromEntries(lookGroups.map(group=>{
    const files=catalogued.filter(file=>file.groups.includes(group))
    const record={present:files.filter(file=>found.has(file.id)).length,
      missing:files.filter(file=>!file.pattern&&!file.set&&!found.has(file.id)).map(file=>file.id)}
    const complete=(key,value)=>files.every(file=>file[key]!==value||found.has(file.id))
    const patterns=[...new Set(files.flatMap(file=>file.pattern??[]))]
    if(patterns.length)record.patterns=patterns.filter(letter=>complete('pattern',letter))
    const sets=[...new Set(files.flatMap(file=>file.set??[]))]
    if(sets.length)record.sets={ready:sets.filter(name=>complete('set',name)).length,total:sets.length}
    return [group,record]
  }))
}

// 'installed', 'incomplete' or 'missing'. The hairstyles do not change it.
export function lookState(groups){
  const records=lookStateGroups.flatMap(group=>groups[group]??[])
  if(records.every(record=>!record.present))return 'missing'
  return records.every(record=>!record.missing.length&&record.patterns?.length!==0)?'installed':'incomplete'
}
