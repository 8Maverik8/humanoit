// The hairstyles which a MetaHuman wears, read from the user's own Unreal files,
// one slot and one Worker at a time. See metahuman/grooms.js.
import {lookFiles,lookMaxPoints} from '../../services/metahuman-look-catalog.mjs'
import {classDefaults,lookFile,lookStatus} from '../platform/metahuman-look.js'
import {companionDecompressor} from '../platform/metahuman-decoder.js'
import {groomParts,readGroomSlot} from '../metahuman/grooms.js'
import {readInWorker} from './metahuman-look.js'

const runtime={status:lookStatus,file:lookFile,defaults:classDefaults,files:lookFiles,
  decompressor:companionDecompressor,
  createWorker:()=>new Worker(new URL('../metahuman/groom-worker.js',import.meta.url),
    {type:'module',name:'MetaHuman hair'})}

const unavailable={
  missing:'The MetaHuman shared assets are not installed.',
  companion:'Humanoit Companion is not connected.',
  update:'Update Humanoit Companion.',
  folder:'The MetaHuman folder was not found or cannot be opened. Connect its disk and try again.'}
const leftOut='Hair cards, low levels of detail, guides and physics are not carried over.'
const message=e=>String(e?.message??e).slice(0,300)
const entry=(slot,choice,read,reason)=>({part:groomParts[slot],read,use:'not-applied',
  ...choice.item&&{source:choice.item},reason})

// A Worker whose requests for files are answered by load. Every other message
// passes, so that readInWorker runs it as any other Worker.
function serving(createWorker,load){
  return ()=>{
    const worker=createWorker()
    const proxy={
      postMessage:(body,transfer)=>worker.postMessage(body,transfer),
      terminate:()=>worker.terminate()
    }
    const answer=async({id,load:name})=>{
      let reply={id},sent=[]
      try{
        let data=await load(name)
        if(data){
          // A view is copied, so that only its own bytes are transferred.
          if(data.byteOffset||data.buffer.byteLength!==data.length)data=new Uint8Array(data)
          reply={id,data}
          sent=[data.buffer]
        }
      }catch(e){reply={id,error:message(e)}}
      // A Worker which was ended in the meantime ignores this.
      worker.postMessage(reply,sent)
    }
    worker.onmessage=event=>{
      if(event.data.load===undefined)proxy.onmessage?.(event)
      else answer(event.data).catch(e=>proxy.onerror?.(e))
    }
    worker.onerror=event=>proxy.onerror?.(event)
    worker.onmessageerror=event=>proxy.onmessageerror?.(event)
    return proxy
  }
}

// choices: groomChoices of readMetaHuman. target and scale: see readGroomSlot.
// file: the package, for the items which are in it. Returns {grooms: {hair,
// brows, lashes}, rows}, a groom being {bytes, settings, checked} and only there
// when its slot was taken, with used, the entries of the package which were read.
// checked is 'file' when every file of it is that of the listed engine version,
// otherwise false. Only an abort throws.
export async function readGrooms({choices,target,scale,file,signal=new AbortController().signal,onProgress,deps}){
  const tools={...runtime,...deps}
  const grooms={},rows=[]
  signal.throwIfAborted()
  const wanted=Object.keys(groomParts).map(slot=>[slot,choices?.[slot]??{reason:'The choice of items was not read.'}])
  let blocked,defaults,badDefaults,decompress
  if(wanted.some(([,choice])=>!choice.reason))try{
    // Also needed for a package, when there is no shared folder.
    decompress=deps&&'decompress' in deps?deps.decompress:tools.decompressor({signal})
    const status=await tools.status({signal,deps})
    // 'missing' speaks of the eyes, mouth and skin only.
    const haired=status.state==='missing'&&Object.keys(groomParts).some(slot=>status.groups?.[slot]?.present)
    blocked=!haired&&Object.hasOwn(unavailable,status.state)?unavailable[status.state]:undefined
    if(!blocked){
      if(status.classDefaults)try{defaults=(await tools.defaults({signal,deps,files:tools.files}))?.hair}
      catch(e){badDefaults=message(e)}
    }
  }catch(e){blocked=message(e)}

  for(const [slot,choice] of wanted){
    signal.throwIfAborted()
    onProgress?.(slot)
    if(choice.reason){
      rows.push(...(await readGroomSlot({slot,choice})).rows)
      continue
    }
    // An item of the package may not need the shared folder at all.
    if(blocked&&!choice.folder){
      rows.push(entry(slot,choice,'needs-epic',blocked))
      continue
    }
    // Whether each file which was read is that of the listed engine version.
    const marks=[]
    const load=async name=>{
      if(blocked)throw Error(blocked)
      const wantedName=name.toLowerCase()
      const listed=tools.files.find(item=>item.name.toLowerCase()===wantedName)
      if(!listed)throw Error('The file is not in the list of supported files: '+name)
      // Refused by the count in the list, before the large file is read.
      if(listed.points>lookMaxPoints)throw Error('The hairstyle has '+listed.points+' points, more than '+lookMaxPoints)
      const found=await tools.file(listed.id,{signal,deps,files:tools.files})
      if(found)marks.push(found.checked)
      return found?.bytes
    }
    try{
      // The Worker takes its own copy of the head.
      const head=new Float32Array(target)
      // Without the shared folder its class defaults were not looked at.
      const out=await readInWorker({slot,choice,defaults,target:head,scale,...choice.folder&&{file},
        ...blocked&&{noDefaults:blocked.replace(/\.$/,'')}},
        {decompress,signal,createWorker:serving(tools.createWorker,load),transfer:[head.buffer]})
      if(out.bytes){
        // Files of the package are not compared with those of any engine.
        const same=!out.used&&marks.every(Boolean)
        grooms[slot]={bytes:out.bytes,settings:out.settings,checked:same&&'file',...out.used&&{used:out.used}}
        out.rows[0].deviation=out.used?'files of the package'+(marks.length?' and of your folder':''):
          same?'files equal 5.9':'not the listed 5.9 files'
        if(badDefaults)out.rows.push(entry(slot,choice,'unread','class-defaults.json was not read: '+badDefaults))
      }
      rows.push(...out.rows)
    }catch(e){rows.push(entry(slot,choice,'unread',message(e)))}
  }
  // An abort leaves no result, at whatever step it came.
  signal.throwIfAborted()
  const first=Object.keys(grooms)[0]
  if(first)rows.push({part:groomParts[first],read:'unread',use:'not-applied',reason:leftOut})
  return {grooms,rows}
}
