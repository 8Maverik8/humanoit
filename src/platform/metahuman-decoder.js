// The decompress function of the MetaHuman import. Companion, or the dev
// server, unpacks Oodle blocks with the user's own Unreal library. The page
// sends blocks and gets bytes: no paths, file names or digests.
import {decoderRequest,decoderRoute,decompressRoute} from '../../services/decoder-catalog.mjs'
import {supportsPackageRoute} from '../../services/package-catalog.mjs'
import {currentCompanion,ensureCompanion,localFetch} from './companion.js'
import {web} from './host.js'

export const decoderHelp='https://github.com/azakhary/humanoit/blob/dev/docs/packages.md#oodle-library'
export const updateHelp='https://github.com/azakhary/humanoit/blob/dev/docs/companion.md#restart-or-update'
export const decoderMessages={
  companion:'Opening this package needs Humanoit Companion on this computer.',
  update:'Update Companion to open this package.',
  permission:'This package is compressed. Companion needs your permission to unpack it.',
  library:'This package uses Oodle compression. Add the Oodle library from your own Unreal Engine in Settings → Integrations → Packages, then import again.',
  python:'Companion needs its Python tools. Add them with the character tools setup, as the setup instructions show, then import again.',
  selftest:'The Oodle library did not pass the test run on this computer.',
  failed:'The Oodle library could not unpack this data.',
  large:'This part of the package is too large to unpack.',
  platform:'Oodle packages cannot be opened on this computer.',
  busy:'Another package is being unpacked. Try again shortly.',
  many:'Too many requests. Try again in a minute.'
}
const reasons={library:'library',platform:'platform',python:'python','self-test':'selftest'}
// The errors for which the setup instructions say what to do.
const setup=['companion','library','python','selftest']
const oodle=3

// With the code, no other buffer of this package can be unpacked either.
function unavailable(name){
  const error=Object.assign(Error(decoderMessages[name]),{code:'decompressor'})
  if(setup.includes(name))error.help=decoderHelp
  if(name==='update')error.help=updateHelp
  // The import window offers to ask Companion for it.
  if(name==='permission')error.permission='decoder'
  return error
}

// An abort ends the wait at once.
function pause(ms,signal){
  signal?.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>{
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer=setTimeout(()=>{
      signal?.removeEventListener('abort',abort)
      resolve()
    },ms)
    signal?.addEventListener('abort',abort,{once:true})
  })
}

// The service refuses a second job. One which was just cancelled ends soon, and
// none may take longer than the 30 seconds of its process.
const busyDelay=1000,busyLimit=35000

const runtime={web,currentCompanion,ensureCompanion,localFetch,pause,now:()=>Date.now()}

// Returns a decompress function for one import, see metahuman/compressed.js.
// Nothing is asked before the first compressed buffer.
export function companionDecompressor({signal,deps}={}){
  const tools={...runtime,...deps}
  let available,queue=Promise.resolve()

  async function request(url,options){
    let response
    try{response=await tools.localFetch('packages',url,{...options,signal,cache:'no-store'},{interactive:false})}
    catch{
      signal?.throwIfAborted()
      throw unavailable('companion')
    }
    // Release unused bodies before retrying or leaving the import. Only the
    // permission and decoder errors below need their JSON response.
    if(!response.ok&&response.status!==403&&!(url===decompressRoute&&response.status===503))
      await response.body?.cancel().catch(()=>{})
    // Companion's limit of requests in a minute. Asking again would add to it.
    if(response.status===429)throw unavailable('many')
    if(response.status===403){
      const answer=await response.json().catch(()=>null)
      if(answer?.permission==='decoder')throw unavailable('permission')
    }
    return response
  }

  async function check(){
    if(tools.web){
      const ready=await tools.ensureCompanion('packages',{signal}).catch(()=>false)
      signal?.throwIfAborted()
      if(!ready)throw unavailable('companion')
      if(!supportsPackageRoute(decoderRoute,tools.currentCompanion().services.packages))throw unavailable('update')
    }
    // Companion's answer decides, not the cached status. It is refused without
    // the permission, so no package data leaves before it.
    const response=await request(decoderRoute)
    const state=response.ok?await response.json().catch(()=>null):null
    signal?.throwIfAborted()
    if(typeof state?.available!=='boolean')throw unavailable('companion')
    if(!state.available)throw unavailable(reasons[state.reason]??'failed')
  }

  async function unpack({method,blocks,rawSize}){
    signal?.throwIfAborted()
    if(method!==oodle)throw Error(decoderMessages.failed)
    await (available??=check())
    const options={method:'POST',headers:{'Content-Type':'application/octet-stream'},
      body:new Blob(decoderRequest(blocks))}
    const until=tools.now()+busyLimit
    let response
    while((response=await request(decompressRoute,options)).status===409){
      if(tools.now()>=until)throw unavailable('busy')
      await tools.pause(busyDelay,signal)
    }
    if(response.status===503){
      const {reason}=await response.json().catch(()=>({}))
      throw unavailable(reasons[reason]??'companion')
    }
    // These concern this buffer alone.
    if(response.status===413)throw Error(decoderMessages.large)
    if([400,422].includes(response.status))throw Error(decoderMessages.failed)
    if(!response.ok)throw unavailable('failed')
    let data
    // A connection lost here must not pass for a map which is damaged.
    try{data=new Uint8Array(await response.arrayBuffer())}
    catch{
      signal?.throwIfAborted()
      throw unavailable('companion')
    }
    signal?.throwIfAborted()
    if(data.length!==rawSize)throw Error(decoderMessages.failed)
    return data
  }

  // The service takes one job at a time.
  return buffer=>{
    const job=queue.then(()=>unpack(buffer))
    queue=job.catch(()=>{})
    return job
  }
}
