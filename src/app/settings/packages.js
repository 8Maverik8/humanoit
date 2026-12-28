import {loopback,hasConversion} from '../../character/compatibility.js'
import {nativeTemplates,templateFittingRecord} from '../../character/components.js'
import {directLibrary} from '../../platform/library-cache.js'
import {contentLibrary} from './content.js'
import {libraryRoute} from '../../../services/content-catalog.mjs'
import {groups,models} from '../../../services/package-catalog.mjs'
import {packageStatus,nativePack} from '../../platform/packages.js'
import {lookHelp,lookStatus} from '../../platform/metahuman-look.js'
import {lookFiles,lookFolderMessage,lookGroomGroups,lookStateGroups} from '../../../services/metahuman-look-catalog.mjs'
import {web} from '../../platform/host.js'
import {currentCompanion} from '../../platform/companion.js'
import {hairSetup} from '../../hair-studio/setup.js'
import {attr,button,div,h,info,span} from '../ui.js'

// The files which the user copied from their own Unreal Engine. There is no
// download: the row only says what Companion or the dev server found.
function sharedLook(signal){
  const labels={installed:'Installed',incomplete:'Incomplete',missing:'Missing',companion:'Needs Companion',update:'Update Companion',
    folder:'Folder not found'}
  const groupNames={eyes:'Eyes',mouth:'Mouth',skin:'Skin',hair:'Hair',brows:'Eyebrows',lashes:'Eyelashes'}
  const state=span('hint','Unchecked'),details=div('')
  const element=div('',
    h('ul','package-inventory',h('li','',span('','MetaHuman shared look'),state)),
    info('Humanoit does not include these files. Copy them from your own Unreal Engine.'),
    details,
    attr(h('a','','MetaHuman shared look setup'),{href:lookHelp,target:'_blank',rel:'noopener noreferrer'}))
  const name=id=>lookFiles.find(file=>file.id===id).name.split('/').pop().replace('.uasset','')
  function show(result){
    state.textContent=labels[result?.state]??'Unchecked'
    state.className=result?.state==='installed'?'package-ready':'hint'
    const groups=result?.state==='incomplete'?lookStateGroups.map(group=>[group,result.groups[group]]):[]
    const gaps=groups.filter(([,record])=>record.missing.length||record.patterns?.length===0)
      .map(([group,record])=>[groupNames[group],[...record.missing.map(name),
        ...record.patterns?.length===0?['T_Iris_*_M, T_iris_*_N']:[]]])
    // An older Companion says nothing about hairstyles.
    const grooms=lookGroomGroups.flatMap(group=>result?.groups?.[group]?.sets?[[group,result.groups[group]]]:[])
    // The files which the hairstyles share are named once, if any file of theirs is there.
    const shared=[...new Set(grooms.flatMap(([,record])=>record.missing))]
    if(shared.length&&grooms.some(([,record])=>record.present))gaps.push(['Hairstyle files',shared.map(name)])
    const patterns=result?.groups?.eyes.patterns??[]
    // Without the folder nothing is known about its files.
    if(result?.state==='folder')return details.replaceChildren(h('p','hint',lookFolderMessage))
    details.replaceChildren(...[
      patterns.length&&h('p','hint',span('','Iris patterns'),span('',': '+patterns.join(', '))),
      result?.groups&&h('p','hint',span('','Class defaults'),span('',': '),span('',result.classDefaults?'Present':'Not present')),
      ...grooms.map(([group,{sets}])=>h('p','hint',
        span('',groupNames[group]),span('',' '+sets.ready+' '),span('','of'),span('',' '+sets.total))),
      grooms.length&&h('p','hint','These counts include hairstyles which are not supported yet.'),
      gaps.length&&h('details','',h('summary','','Missing files'),...gaps.map(([title,names])=>h('p','hint',
        span('',title),span('',': '+names.join(', ')))))
    ].filter(Boolean))
  }
  async function load(){
    try{
      const result=await lookStatus({signal})
      if(!signal.aborted)show(result)
    }catch{if(!signal.aborted)show()}
  }
  return {element,load}
}

export function packagesPage(ctx){
  const lifetime=new AbortController(),{signal}=lifetime
  const status=attr(info(''),{role:'status'})
  const hair=hairSetup(signal)
  const look=sharedLook(signal)
  if(directLibrary){
    const library=contentLibrary(signal,true)
    const atlas=web&&button('Set up with Companion',async()=>{
      atlas.disabled=true
      try{
        const {characterSetup}=await import('../character-setup.js')
        const result=await characterSetup({addon:'lowerLeg'})
        if(result?.verified.includes('lowerLeg'))status.textContent='Lower leg anatomy verified. Open Calf or choose Retry atlas.'
      }catch(error){status.textContent=error.message}
      finally{atlas.disabled=false}
    },'Download','secondary')
    const content=div('package-list',
      info('Character files, library items, photo landmarks and anatomy download on demand and are cached in this browser.'),
      library.element,loopback?migrationStatus(ctx?.runtime?.root):null,
      web&&[h('h3','package-section','Lower leg anatomy'),
        div('setting-row',info('Feet → Calf uses the browser library first. If unavailable, you can install a local copy with Companion.'),atlas),status],
      h('h3','package-section','MetaHuman'),look.element,
      h('h3','package-section','Native jobs'),
      info('Use Companion settings to set up portrait hair generation and cloth simulation. Voice baking also needs local speech models and a face mapping.'),
      hair.card,attr(h('a','','Licenses and credits'),{href:'./licenses/index.html',target:'_blank',rel:'noopener noreferrer'}))
    if(web)window.addEventListener('humanoit-companion-disconnected',()=>{if(content.isConnected&&!content.closest('[hidden]'))look.load()},{signal})
    return {id:'packages',title:'Packages',scope:'This browser',fields:[],content,
      aliases:'local assets models hair SAFE-Hair face pose MediaPipe skin footsie feet standing anatomy lower leg calf jewelry accessories MetaHuman shared look eyes teeth',
      load:()=>Promise.all([look.load(),web&&currentCompanion()?.connected?hair.load():undefined]),dispose:()=>lifetime.abort()}
  }
  const list=h('ul','package-inventory')
  const referenceOnly=web&&!nativePack()
  const library=contentLibrary(signal,referenceOnly)
  const prepare=button(referenceOnly?'Set up reference photos':'Set up editor files',async()=>{
    prepare.disabled=true
    try{
      const {characterSetup}=await import('../character-setup.js')
      const result=await characterSetup({referenceOnly})
      await load()
      if(result?.installed&&result.ready)status.textContent='Save and reopen this workspace to use the new files.'
    }catch(error){status.textContent=error.message}
    finally{prepare.disabled=false}
  },'Download','secondary')
  const content=div('package-list',
    div('setting-row',info(referenceOnly?'Character files come from your selected folder. Reopen with Companion to download them.':
      'Download missing files together on this computer.'),prepare),
    status,library.element,h('h3','package-section','External packages'),list,look.element,
    h('h3','package-section','Portrait hair'),hair.card,
    web&&!currentCompanion()?.connected?info('Connect Companion to check setup.'):null,
    h('h3','package-section','Native jobs'),
    info('Voice requires the licensed Speech models and mapping. Cloth uses the separate NeDO setup. '+
      (web?'Test them in Companion settings.':'See the Companion guide in docs/companion.md.')),
    h('a','','Licenses and credits'))
  attr(content.lastChild,{href:'./licenses/index.html',target:'_blank',rel:'noopener'})
  const row=(title,ready,absent='Missing')=>h('li','',span('',title),
    span(ready?'package-ready':'hint',ready?'Installed':ready===false?absent:'Unchecked'))
  async function load(){
    if(signal.aborted)return
    // By itself: it has its own state when the other packages cannot be read.
    const shared=look.load()
    try{
      status.textContent=''
      const data=await packageStatus(signal)
      if(signal.aborted)return
      await library.load(data)
      list.replaceChildren(...Object.entries(groups).filter(([,item])=>item.route!==libraryRoute).map(([id,item])=>{
        const record=data?.groups[id]
        // Decorative thumbnails aren't needed for a functioning installation.
        const missing=record?.missing.filter(key=>!key.startsWith('Runtime/thumbs/'))
        if(id==='textiles'&&missing?.length)
          return h('li','',h('details','',h('summary','',item.title+' · Optional'),
            info(item.use+' Place the nine verified PNGs in Addons/textiles under your private pack. The clothes also work without them.')))
        return row(item.title,missing&&missing.length===0,['skin','athletic','momentum','stockings','lowerLeg'].includes(id)?'Optional':'Missing')
      }),...Object.entries(models).map(([id,item])=>row(item.title,data?.installed?.includes(id))))
      if(!web||currentCompanion()?.connected){
        if(web&&!currentCompanion().enabled('hair'))await currentCompanion().checkNative(signal,['hair'])
        await hair.load()
      }
    }catch(e){if(!signal.aborted)status.textContent=e.message}
    await shared
  }
  if(web)window.addEventListener('humanoit-companion-disconnected',()=>{if(content.isConnected&&!content.closest('[hidden]'))load()},{signal})
  return {id:'packages',title:'Packages',scope:'This computer',fields:[],content,load,dispose:()=>lifetime.abort(),
    aliases:'install local assets models MetaHuman hair SAFE-Hair face pose MediaPipe stockings skin momentum clothing footsie feet standing anatomy textiles jewelry accessories rings anklets'}
}

function migrationStatus(body){
  const groups=[
    ['Face records',['normals']],
    ...(templateFittingRecord(body)?[['Template fitting',nativeTemplates?['samples','passes']:['samples','layout-combined','passes']]]:[]),
    ['Momentum',['body/momentum.fmr','studio/momentum.skin','studio/momentum.ao'].map(k=>'Addons/'+k)],
    ['Stockings',['contact.txt','stocking-folds.png','stocking-weave.png','stocking-tears.bin'].map(k=>'Addons/stockings/'+k)],
    ['After Hours','canvas crepe denim flannel fleece jersey leather wool woven'.split(' ').map(k=>'Addons/textiles/'+k+'.png')]
  ]
  const missing=groups.filter(([,keys])=>!keys.every(hasConversion)).map(([name])=>name)
  if(missing.length===groups.length)return null
  return div('package-list',h('h3','package-section','Optional local resources'),
    info(missing.length?['Unavailable extras',...missing].join(' · '):'Local compatibility files are ready.'),
    missing.length?info('Open saved characters normally. To restore optional resources from a previous installation, run npm run projects:migrate and restart the preview.'):null)
}
