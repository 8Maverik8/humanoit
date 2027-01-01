import {createHash,randomBytes} from 'node:crypto'
import {lstatSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import zhCN from '../src/app/i18n/companion-approval.zh-CN.json' with {type:'json'}

const secret=()=>randomBytes(32).toString('base64url')
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const minute=60_000

// What a connection cannot do until the user allows it on a page of its own.
// The list is closed. Each text completes "This site will be able to".
export const permissions=Object.freeze({
  decoder:'keep the Oodle library which you choose from your Unreal Engine and run it on this computer to unpack MetaHuman packages'
})
const names=Object.freeze(Object.keys(permissions))

// Only a connection which explained the preset library may manage it,
// and only for the Projects folder that was approved at the time.
const validFolder=id=>typeof id==='string'&&/^companion-[a-f0-9]{16}$/.test(id)

// Older entries stored the origin alone and grant no additional permissions.
function connection(value){
  if(typeof value==='string')return {origin:value,permissions:[]}
  if(typeof value?.origin!=='string')return
  const list=Array.isArray(value.permissions)?value.permissions:[]
  return {origin:value.origin,permissions:names.filter(name=>list.includes(name)),
    library:validFolder(value.library)?value.library:undefined}
}
// Keep the original representation for a plain connection.
function entry({origin,permissions,library}){
  if(validFolder(library))return {origin,library,...permissions.length&&{permissions}}
  return permissions.length?{origin,permissions}:origin
}

// Only a hash, the exact approved site and its permissions survive process
// restarts. Keep this file outside all release directories so an update can
// reuse it.
const fingerprint=token=>createHash('sha256').update(token).digest('hex')
function readConnections(file){
  const saved=new Map()
  if(!file)return saved
  try{
    const stat=lstatSync(file)
    if(!stat.isFile()||stat.size>1024*1024)return saved
    for(const [hash,value] of Object.entries(JSON.parse(readFileSync(file,'utf8')))){
      const grant=connection(value)
      if(/^[a-f0-9]{64}$/.test(hash)&&grant)saved.set(hash,grant)
    }
  }catch(error){
    if(error.code!=='ENOENT')console.warn('Could not read saved Companion connections. Connect again to approve this editor.')
  }
  return saved
}

export function pairing(file){
  const pending=new Map(),requests=new Map(),sessions=new Map(),saved=readConnections(file)
  // Memory changes only after the file was written.
  function update(hash,grant){
    const next=new Map(saved)
    if(grant)next.set(hash,grant)
    else if(!next.delete(hash))return
    mkdirSync(dirname(file),{recursive:true,mode:0o700})
    const tmp=file+'.'+secret()
    try{
      const stored=Object.fromEntries([...next].map(([key,value])=>[key,entry(value)]))
      writeFileSync(tmp,JSON.stringify(stored),{flag:'wx',mode:0o600})
      renameSync(tmp,file)
    }finally{rmSync(tmp,{force:true})}
    if(grant)saved.set(hash,grant)
    else saved.delete(hash)
  }
  function issue(map,value,duration,limit){
    const now=Date.now()
    for(const [id,grant] of map)if(grant.expires<=now)map.delete(id)
    if(map.size>=limit)return
    const id=secret()
    map.set(id,{...value,expires:now+duration})
    return id
  }
  function lookup(map,id){
    const grant=map.get(id)
    if(grant?.expires>Date.now())return grant
    map.delete(id)
  }
  function take(map,id){
    const grant=lookup(map,id)
    map.delete(id)
    return grant
  }
  const find=token=>lookup(sessions,token)??saved.get(fingerprint(token))
  // Adds to the grant which asked. The token stays the same.
  function allow(token,name){
    const grant=find(token)
    if(!grant)return
    const list=names.filter(known=>known===name||grant.permissions.includes(known))
    if(sessions.has(token))grant.permissions=list
    else update(fingerprint(token),{...grant,permissions:list})
    return true
  }
  return {
    supportsRemember:!!file,
    // A server of a newer release checks that this object knows its names.
    permissions:names,
    begin:(origin,remember=false,folder)=>issue(pending,{kind:'connect',origin,remember:remember&&!!file,
      library:validFolder(folder)?folder:undefined},2*minute,32),
    // A new token for a connection, true for a permission. The kind of the
    // challenge decides, so neither can be had with the other.
    approve(id){
      const challenge=take(pending,id)
      if(!challenge)return
      if(challenge.kind==='permission')return allow(challenge.token,challenge.name)
      const grant={origin:challenge.origin,permissions:[],library:challenge.library}
      if(!challenge.remember)return issue(sessions,grant,12*60*minute,64)
      const token=secret()
      update(fingerprint(token),grant)
      return token
    },
    authenticate(origin,authorization){
      const token=/^Bearer ([\w-]{43})$/.exec(authorization)?.[1]
      if(token&&origin&&find(token)?.origin===origin)return token
    },
    permitsLibrary:(token,folder)=>!!token&&validFolder(folder)&&find(token)?.library===folder,
    allows:(token,name)=>!!token&&!!find(token)?.permissions.includes(name),
    // A connection asks, then the page which the user sees redeems the request
    // for a challenge. Only the newest request of a connection counts.
    requestPermission(token,name){
      if(!names.includes(name)||!find(token))return
      for(const [id,request] of requests)if(request.token===token)requests.delete(id)
      return issue(requests,{token,name},2*minute,32)
    },
    openPermission(id){
      const request=take(requests,id)
      const grant=request&&find(request.token)
      if(!grant)return
      const {token,name}=request
      const challenge=issue(pending,{kind:'permission',token,name},2*minute,32)
      if(challenge)return {origin:grant.origin,name,challenge,saved:!sessions.has(token)}
    },
    sessionOnly(token){
      const hash=fingerprint(token),grant=saved.get(hash)
      if(!grant)return
      update(hash)
      sessions.set(token,{...grant,expires:Date.now()+12*60*minute})
    },
    disconnect(token){
      update(fingerprint(token))
      sessions.delete(token)
    },
    clear(){pending.clear();requests.clear();sessions.clear();saved.clear()}
  }
}

// No external assets or editor scripts run in the companion origin.
function page(res,body,script=''){
  const nonce=secret()
  res.setHeader('Content-Security-Policy',`default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Humanoit Companion</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1917;color:#f9f4ef;font:14px/1.5 system-ui,sans-serif}
main{width:min(100%,470px);padding:24px}
header{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600;color:#ffb492}
svg{width:21px;height:21px}
h1{font-size:21px;letter-spacing:-.55px;margin:20px 0 10px}
p{color:#d6cec6;margin:10px 0}
code{display:block;color:#ffb492;font-size:14px;overflow-wrap:anywhere;background:#110f0d;border:1px solid #433a34;border-radius:6px;padding:9px 12px}
footer{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
button{border-radius:6px;border:1px solid #53483f;padding:8px 16px;cursor:pointer;font:600 13px system-ui;background:#332f2b;color:inherit}
#allow{background:#ffb492;color:#190e08;border-color:#ffb492}
button:hover{filter:brightness(1.1)}
button:focus-visible{outline:2px solid white;outline-offset:3px}
button:disabled{opacity:.5;cursor:default}
</style></head>
<body><main><header><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="3"/><path d="M8 21h8m-4-4v4M7 10l3 3 6-6"/></svg>Humanoit Companion</header>
${body}</main>${script?`<script nonce="${nonce}">${script}</script>`:''}</body></html>`)
}

export function readyPage(res){
  page(res,`<h1>Ready to connect</h1>
<p>Return to Humanoit in your browser. If it doesn’t reconnect automatically, choose Connect. Allow local network access if prompted, then check the editor address before approving.</p>
<p>Keep Humanoit Companion running while using native features. You can close this tab.</p>`)
}

// The only way to a permission. The connect page never gives one.
export function allowPage(res,query,origins,grants){
  const asked=query.size===1&&grants.openPermission(query.get('request'))
  if(!asked||!origins.has(asked.origin))return res.writeHead(400).end()
  page(res,`<h1>Allow this editor to do more?</h1>
<code>${asked.origin}</code>
<p>This site will be able to ${permissions[asked.name]}.</p>
<p role="status">Only allow a site you trust. ${asked.saved?'The permission stays after Companion restarts until you choose Disconnect in Humanoit.':'The permission ends when you disconnect, quit Companion or the temporary session expires.'}</p>
<footer><button id="cancel">Cancel</button><button id="allow">Allow</button></footer>`,`
const allow=document.querySelector('#allow')
const statusText=document.querySelector('[role=status]')
document.querySelector('#cancel').onclick=()=>window.close()
// Allow waits until the page has had the focus for a moment, so the second
// click of a double click in the editor cannot land on it.
let timer,sent=false
function hold(){
  clearTimeout(timer)
  allow.disabled=true
}
function arm(){
  hold()
  if(!sent&&document.visibilityState==='visible'&&document.hasFocus())timer=setTimeout(()=>{allow.disabled=false},500)
}
window.addEventListener('focus',arm)
window.addEventListener('blur',hold)
document.addEventListener('visibilitychange',arm)
arm()
allow.onclick=async event=>{
  if(!event.isTrusted||allow.disabled)return
  sent=true
  hold()
  try{
    const response=await fetch('/v1/approve',{method:'POST',credentials:'omit',redirect:'error',
      headers:{'X-Humanoit-Approval':'${asked.challenge}'}})
    if(response.ok)return window.close()
  }catch{}
  statusText.textContent='Not allowed. Return to the editor and try again.'
}`)
}

export function connectPage(res,query,origins,grants,projects=false){
  const origin=query.get('origin'),nonce=query.get('nonce')
  const remember=grants.supportsRemember&&query.get('remember')==='1'
  if(query.size!==(remember?3:2)||!origins.has(origin)||!uuid.test(nonce))return res.writeHead(400).end()
  const challenge=grants.begin(origin,remember,projects)
  if(!challenge)return res.writeHead(429).end()
  // origin is a canonical, validated web origin. All other substitutions are
  // restricted to UUID/base64url characters. The URL never carries a grant.
  page(res,`<h1>Allow this editor to connect?</h1>
<code>${origin}</code>
<p id="capabilities">This site can bake cloth and voice, process hair locally, send prompts to a motion provider on this computer and change your provider settings. It can read verified character packages and install models or hair software. AI tools can send images to Google, Meshy or Tripo and incur charges.${projects?' It can also list, read and save projects and exports in the Projects folder set for Companion, and list, save, rename and delete the hand and foot presets saved there.':''}</p>
<p role="status">Only allow a site you trust. ${remember?'This browser can reconnect after Companion restarts until you choose Disconnect in Humanoit.':'Access ends when you disconnect, quit Companion or the temporary session expires.'}</p>
<footer><button id="cancel">Cancel</button><button id="allow">Allow connection</button></footer>`,`
const allow=document.querySelector('#allow')
const cancel=document.querySelector('#cancel')
const statusText=document.querySelector('[role=status]')
const editor=window.opener
const copy=new URLSearchParams(location.hash.slice(1)).get('lang')==='zh-CN'
  ? ${JSON.stringify(zhCN).replaceAll('<','\\u003c')} : null
if(copy){
  document.documentElement.lang='zh-CN'
  document.querySelector('h1').textContent=copy.title
  document.querySelector('#capabilities').textContent=copy.capabilities+(${!!projects}?copy.projects:'')
  statusText.textContent=copy.trust+(${remember}?copy.remember:copy.temporary)
  cancel.textContent=copy.cancel
  allow.textContent=copy.allow
}
cancel.onclick=()=>window.close()
function retry(){
  allow.disabled=true
  statusText.textContent=copy?.retry??'Return to the editor and choose Connect again.'
}
if(!editor||editor.closed)retry()
allow.onclick=async event=>{
  if(!event.isTrusted||allow.disabled)return
  allow.disabled=true
  try{
    if(editor.closed)return retry()
    const response=await fetch('/v1/approve',{method:'POST',credentials:'omit',redirect:'error',
      headers:{'X-Humanoit-Approval':'${challenge}'}})
    if(!response.ok)return retry()
    const {token}=await response.json()
    editor.postMessage({type:'humanoit-connected',nonce:'${nonce}',token},'${origin}')
    window.close()
  }catch{retry()}
}`)
}
