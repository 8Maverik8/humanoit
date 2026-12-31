// The Oodle row of Settings → Integrations → Packages. The user chooses the
// library from their own Unreal Engine installation, and Companion or the local
// server keeps it. Nothing is downloaded or searched for.
import {decoderLibraryRoute,decoderRoute} from '../../../services/decoder-catalog.mjs'
import {oodleLibrary,supportsPackageRoute} from '../../../services/package-catalog.mjs'
import {currentCompanion,localFetch} from '../../platform/companion.js'
import {web} from '../../platform/host.js'
import {decoderHelp,updateHelp} from '../../platform/metahuman-decoder.js'
import {attr,button,div,h,info,readFile,span} from '../ui.js'

const computers={darwin:'Mac',win32:'Windows x64',linux:'Linux x64'}
const words={
  checking:'Checking…',
  saving:'Adding the file…',
  ready:'Ready. Compressed packages can be opened.',
  offline:'Connect Companion to add this file.',
  old:'Update Companion to add this file here.',
  permission:'Companion needs your permission to keep this file.',
  denied:'Permission was not given.',
  many:'Too many requests. Try again in a minute.',
  failed:'Could not check. Try again.',
  refused:'Could not add the file. Try again.',
  library:'Not added yet.',
  python:'The file was accepted, but the Python tools are missing. Add them with the character tools setup, as the setup instructions show.',
  'self-test':'The file was accepted, but it did not pass the test run on this computer.',
  platform:'Oodle packages cannot be opened on this computer.'
}
const links={old:updateHelp,python:decoderHelp,'self-test':decoderHelp}
const runtime={web,currentCompanion,localFetch,events:globalThis.window,
  pick:()=>readFile('.dylib,.dll,.so')}

export function oodlePanel(signal,deps){
  const tools={...runtime,...deps}
  const status=attr(info(''),{role:'status'})
  const allow=button('Allow',permit,'','secondary')
  const choose=button('Choose file',add,'','secondary')
  const again=button('Check again',load,'','secondary')
  const help=attr(h('a','','Setup instructions'),{target:'_blank',rel:'noreferrer'})
  allow.hidden=choose.hidden=again.hidden=help.hidden=true
  const link=attr(h('a','',oodleLibrary.license),{href:oodleLibrary.terms,target:'_blank',rel:'noopener'})
  const files=Object.entries(oodleLibrary.files).map(([platform,{path,bytes,sha256}])=>
    h('li','',span('',computers[platform]),h('code','',path),
      info(bytes.toLocaleString('en-US')+' bytes · SHA-256 '+sha256)))
  const element=div('oodle-package',
    div('oodle-heading',span('','Oodle library'),status),
    info('Some MetaHuman packages are compressed. Choose the library from your own Unreal Engine installation only if your license permits using it locally with Humanoit.'),
    h('p','hint',oodleLibrary.publisher+' · version '+oodleLibrary.revision+
      ' · The terms of your own Unreal Engine version apply. ',link),
    h('p','hint','Source: '+oodleLibrary.source),
    h('details','',h('summary','','Which file to choose'),
      info('The paths are inside your Unreal Engine folder.'),h('ul','',files)),
    div('oodle-actions',allow,choose,again,help))

  let generation=0,seen,opened=false,adding=false
  function show(state,text=words[state]??words.failed){
    status.textContent=text
    status.className=state==='ready'?'package-ready':'hint'
    allow.hidden=state!=='permission'&&state!=='denied'
    choose.hidden=!['library','refused'].includes(state)
    again.hidden=!['failed','python','self-test'].includes(state)
    help.hidden=!links[state]
    if(links[state])attr(help,{href:links[state]})
  }
  // Whether the service may be asked, from what the page already knows.
  function access(){
    if(!tools.web)return 'ok'
    const companion=tools.currentCompanion()
    if(!companion?.connected)return 'offline'
    // An older Companion drops the connection on a route which it lacks.
    const service=companion.services.packages
    if(!supportsPackageRoute(decoderLibraryRoute,service))return 'old'
    return service.permissions?.includes('decoder')?'ok':'permission'
  }
  const ask=(url,options={})=>
    tools.localFetch('packages',url,{...options,signal,cache:'no-store'},{interactive:false})
  async function answer(response,attempt,sent){
    const data=await response.json().catch(()=>null)
    if(attempt!==generation||signal.aborted)return
    if(response.status===403&&data?.permission==='decoder')return show('permission')
    if(response.status===429)return show(sent?'refused':'failed',words.many)
    if(response.ok&&typeof data?.available==='boolean')return show(data.available?'ready':data.reason)
    if(sent)return show('refused',data?.error??words.refused)
    show('failed')
  }

  async function load(){
    if(signal.aborted||adding)return
    opened=true
    const attempt=++generation
    try{
      const companion=tools.web?tools.currentCompanion():null
      // Reads what Companion offers and allows. It asks the user for nothing.
      if(companion?.connected)await companion.checkNative(signal,['packages'])
      if(attempt!==generation||signal.aborted)return
      seen=access()
      if(seen!=='ok')return show(seen)
      show('checking')
      await answer(await ask(decoderRoute),attempt)
    }catch{
      if(attempt===generation&&!signal.aborted)show('failed')
    }
  }

  async function permit(){
    // Companion opens its window from this click, before anything else.
    const asked=tools.currentCompanion().allow('decoder')
    allow.disabled=true
    try{
      if(await asked)await load()
      else show('denied')
    }catch(error){show('denied',error.message)}
    finally{allow.disabled=false}
  }

  async function add(){
    // The file window opens from this click too.
    const file=await tools.pick()
    if(!file||signal.aborted)return
    // Companion can leave while the file window is open or during the upload.
    // Then that is what to tell, not to try again.
    const left=()=>{
      const now=access()
      if(now==='ok')return false
      show(seen=now)
      return true
    }
    if(left())return
    const attempt=++generation
    adding=true
    show('saving')
    try{
      await answer(await ask(decoderLibraryRoute,
        {method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}),attempt,true)
    }catch{
      if(attempt===generation&&!signal.aborted&&!left())show('refused')
    }finally{adding=false}
  }

  // Follows connecting and disconnecting while the page is on screen.
  const follow=()=>{
    if(opened&&element.isConnected&&!element.closest('[hidden]')&&access()!==seen)load()
  }
  for(const name of ['humanoit-companion-changed','humanoit-companion-disconnected'])
    tools.events?.addEventListener(name,follow,{signal})
  return {element,load}
}
