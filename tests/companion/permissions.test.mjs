// What a connection cannot do until the user allows it on Companion's own page.
// A synthetic handler stands for the decoder. No library, private package or
// installed Companion is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {createCompanion,routePermissions} from '../../companion/server.mjs'
import {pairing,permissions} from '../../companion/pairing.mjs'
import {decoderRoute,decoderRoutes,decompressRoute} from '../../services/decoder-catalog.mjs'

const editor='https://editor.test',preview='http://127.0.0.1:5850'
const connect='/connect?origin='+encodeURIComponent(editor)+'&nonce='+randomUUID()
const hash=token=>createHash('sha256').update(token).digest('hex')
const bearer=token=>({authorization:'Bearer '+token})

async function grantsFile(t,content){
  const dir=await mkdtemp(join(tmpdir(),'companion-permissions-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'private','connections.json')
  if(content){
    await mkdir(dirname(file))
    await writeFile(file,JSON.stringify(content))
  }
  return file
}

async function fixture(t,{grantFile,grants}={}){
  const reached=[]
  const server=createCompanion({origins:[editor,preview],port:0,grantFile,grants,
    capabilities:async()=>({packages:{available:true}}),
    services:(req,res)=>{reached.push(req.url);res.end('decoded')}})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const local='http://127.0.0.1:'+server.address().port
  const send=(path,headers={},method='GET',body)=>fetch(local+path,{method,headers:{origin:editor,...headers},body})
  async function approve(challenge,headers={}){
    return fetch(local+'/v1/approve',{method:'POST',headers:{origin:local,'x-humanoit-approval':challenge,...headers}})
  }
  const challengeOf=html=>html.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]
  const connectChallenge=async(remember=false)=>challengeOf(await (await fetch(local+connect+(remember?'&remember=1':''))).text())
  async function pair(remember){
    const response=await approve(await connectChallenge(remember))
    assert.equal(response.status,200)
    return (await response.json()).token
  }
  const ask=(token,name='decoder',headers={},body)=>
    send('/v1/permission',{...bearer(token),'x-humanoit':name,...headers},'POST',body)
  const requestOf=async token=>(await (await ask(token)).json()).request
  const open=(request,headers)=>fetch(local+'/allow?request='+request,{headers})
  const consent=async token=>challengeOf(await (await open(await requestOf(token))).text())
  const allow=async token=>assert.equal((await approve(await consent(token))).status,204)
  // Every decoder route, as [status, body].
  async function decode(token,headers={}){
    const answers=[]
    for(const [path,method,body] of [[decoderRoute,'GET'],[decompressRoute,'POST','HMD1'],
      ['/api/metahuman/library','POST','file']]){
      const response=await send(path,{...bearer(token),...headers},method,body)
      answers.push([response.status,await response.text()])
    }
    return answers
  }
  const refused=async(token,headers)=>{
    const before=reached.length
    for(const [status,body] of await decode(token,headers)){
      assert.equal(status,403)
      assert.equal(JSON.parse(body).permission,'decoder')
    }
    assert.equal(reached.length,before)
  }
  const allowed=async token=>assert.deepEqual(await decode(token),Array(3).fill([200,'decoded']))
  const listed=async token=>(await (await send('/v1/status?feature=packages',bearer(token))).json()).capabilities.packages.permissions
  return {local,send,approve,pair,ask,requestOf,open,consent,allow,connectChallenge,refused,allowed,listed,reached,server,
    close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})}
}

test('every decoder route needs the permission of a closed list',()=>{
  assert.deepEqual([...routePermissions],[...decoderRoutes.keys()].map(path=>[path,'decoder']))
  assert.deepEqual(Object.keys(permissions),['decoder'])
  assert(Object.isFrozen(permissions))
})

test('a connection approved before permissions existed is refused until it is allowed',async t=>{
  const token=randomBytes(32).toString('base64url')
  const file=await grantsFile(t,{[hash(token)]:editor})
  const {refused,allow,allowed,listed}=await fixture(t,{grantFile:file})
  await refused(token)
  assert.deepEqual(await listed(token),[])
  await allow(token)
  await allowed(token)
  assert.deepEqual(await listed(token),['decoder'])
  assert.deepEqual(JSON.parse(await readFile(file)),{[hash(token)]:{origin:editor,permissions:['decoder']}})
})

test('connecting gives no permission and the permission belongs to one connection',async t=>{
  const file=await grantsFile(t)
  const first=await fixture(t,{grantFile:file})
  const temporary=await first.pair()
  const remembered=await first.pair(true)
  const other=await first.pair(true)
  for(const token of [temporary,remembered,other])await first.refused(token)
  await first.allow(remembered)
  await first.allowed(remembered)
  await first.refused(temporary)
  await first.refused(other)
  // The token of one origin means nothing from another.
  for(const [status] of [await first.send(decoderRoute,{...bearer(remembered),origin:preview})].map(r=>[r.status]))
    assert.equal(status,401)
  await first.allow(temporary)
  await first.allowed(temporary)
  assert.deepEqual(JSON.parse(await readFile(file))[hash(other)],editor)
  await first.close()
  const second=await fixture(t,{grantFile:file})
  await second.allowed(remembered)
  await second.refused(other)
  assert.equal((await second.send(decoderRoute,bearer(temporary))).status,401)
})

test('the permission page can neither be had nor reused by anything else',async t=>{
  const fx=await fixture(t)
  const token=await fx.pair(),other=await fx.pair()
  assert.equal((await fx.ask(randomBytes(32).toString('base64url'))).status,401)
  assert.equal((await fx.ask(token,'decoder',{origin:preview})).status,401)
  assert.equal((await fx.ask(token,'decoder',{origin:editor+'.other'})).status,403)
  for(const name of ['library','decoder, decoder','__proto__','constructor',''])
    assert.equal((await fx.ask(token,name)).status,400,name)
  assert.equal((await fx.ask(token,'decoder',{},'payload')).status,400)
  assert.equal((await fx.send('/v1/permission',bearer(token))).status,405)
  for(const query of ['unknown','',await fx.requestOf(token)+'&extra=x'])assert.equal((await fx.open(query)).status,400,query)
  const request=await fx.requestOf(token)
  assert.equal((await fx.open(request,{'sec-fetch-dest':'iframe'})).status,403)
  const page=await fx.open(request,{'sec-fetch-dest':'document'})
  assert.equal(page.status,200)
  assert.equal(page.headers.get('access-control-allow-origin'),null)
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  const html=await page.text()
  assert(html.includes(editor)&&html.includes(permissions.decoder))
  assert(html.includes('The permission ends when you disconnect, quit Companion or the temporary session expires.'))
  // The same permission keeps the file which the user chose.
  assert.match(permissions.decoder,/^keep the Oodle library which you choose /)
  assert.match(permissions.decoder,/run it on this computer/)
  assert(!html.includes(token)&&!html.includes('postMessage'))
  assert.equal((await fx.open(request)).status,400)
  const challenge=html.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]
  // A request is not a challenge, and only Companion's own page may redeem one.
  assert.equal((await fx.approve(await fx.requestOf(other))).status,403)
  assert.equal((await fx.approve(challenge,{origin:editor})).status,403)
  assert.equal((await fx.approve(challenge,{'sec-fetch-site':'cross-site'})).status,403)
  await fx.refused(token)
  const granted=await fx.approve(challenge)
  assert.equal(granted.status,204)
  assert.equal(await granted.text(),'')
  assert.equal((await fx.approve(challenge)).status,403)
  await fx.allowed(token)
  await fx.refused(other)
  // A connect challenge gives a new connection, never a permission.
  const made=await (await fx.approve(await fx.connectChallenge())).json()
  await fx.refused(made.token)
  await fx.refused(other)
})

// Runs the script of a permission page against a document of its few parts.
function run(html,{focused}){
  const sent=[],events=new EventTarget()
  const elements={'#allow':{disabled:false},'#cancel':{},'[role=status]':{}}
  const document={visibilityState:'visible',focused,hasFocus(){return this.focused},
    querySelector:selector=>elements[selector],addEventListener:events.addEventListener.bind(events)}
  const window={close(){this.closed=true},addEventListener:events.addEventListener.bind(events)}
  const fetching=async(url,options)=>{
    sent.push([url,options.method,options.headers['X-Humanoit-Approval']])
    return {ok:true}
  }
  new Function('document','window','fetch',html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1])(document,window,fetching)
  const focus=value=>{
    document.focused=value
    events.dispatchEvent(new Event(value?'focus':'blur'))
  }
  const click=(isTrusted=true)=>elements['#allow'].onclick({isTrusted})
  return {sent,window,focus,click,button:elements['#allow']}
}

test('the Allow button works only for a trusted click on a page which had the focus for a moment',async t=>{
  const fx=await fixture(t)
  const token=await fx.pair()
  const [first,second]=[await (await fx.open(await fx.requestOf(token))).text(),
    await (await fx.open(await fx.requestOf(token))).text()]
  t.mock.timers.enable({apis:['setTimeout']})
  // Focused on load.
  const loaded=run(first,{focused:true})
  await loaded.click()
  t.mock.timers.tick(499)
  await loaded.click()
  assert.deepEqual(loaded.sent,[])
  t.mock.timers.tick(1)
  await loaded.click(false)
  assert.deepEqual(loaded.sent,[])
  await loaded.click()
  await loaded.click()
  const challenge=first.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]
  assert.deepEqual(loaded.sent,[['/v1/approve','POST',challenge]])
  assert.equal(loaded.window.closed,true)
  // Focused later, and lost again before the delay ran out.
  const later=run(second,{focused:false})
  t.mock.timers.tick(1000)
  await later.click()
  later.focus(true)
  t.mock.timers.tick(400)
  later.focus(false)
  t.mock.timers.tick(1000)
  assert.equal(later.button.disabled,true)
  later.focus(true)
  t.mock.timers.tick(400)
  await later.click()
  assert.deepEqual(later.sent,[])
  t.mock.timers.tick(100)
  await later.click()
  assert.equal(later.sent.length,1)
})

test('the permission page says when the permission also survives a restart',async t=>{
  const fx=await fixture(t,{grantFile:await grantsFile(t)})
  const text=async remember=>(await fx.open(await fx.requestOf(await fx.pair(remember)))).text()
  const restart='The permission stays after Companion restarts until you choose Disconnect in Humanoit.'
  const ends='The permission ends when you disconnect'
  const temporary=await text(false),saved=await text(true)
  assert(!temporary.includes(restart)&&temporary.includes(ends))
  assert(saved.includes(restart)&&!saved.includes(ends)&&!saved.includes('connection lasts'))
})

test('requests and challenges expire, and need the connection which asked',async t=>{
  const fx=await fixture(t)
  const token=await fx.pair()
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const request=await fx.requestOf(token)
  t.mock.timers.tick(2*60_000)
  assert.equal((await fx.open(request)).status,400)
  const challenge=await fx.consent(token)
  t.mock.timers.tick(2*60_000)
  assert.equal((await fx.approve(challenge)).status,403)
  await fx.refused(token)
  const late=await fx.consent(token)
  assert.equal((await fx.send('/v1/disconnect',bearer(token),'POST')).status,204)
  assert.equal((await fx.approve(late)).status,403)
  assert.equal((await fx.send(decoderRoute,bearer(token))).status,401)
})

test('turning off remembering keeps the permission, disconnect removes it',async t=>{
  const file=await grantsFile(t)
  const fx=await fixture(t,{grantFile:file})
  const token=await fx.pair(true)
  await fx.allow(token)
  assert.equal((await fx.send('/v1/session',bearer(token),'POST')).status,204)
  assert.deepEqual(JSON.parse(await readFile(file)),{})
  await fx.allowed(token)
  assert.equal((await fx.send('/v1/disconnect',bearer(token),'POST')).status,204)
  assert.equal((await fx.send(decoderRoute,bearer(token))).status,401)
  const next=await fixture(t,{grantFile:file})
  assert.equal((await next.send(decoderRoute,bearer(token))).status,401)
})

test('a permission which cannot be stored is not granted',async t=>{
  const file=await grantsFile(t)
  const fx=await fixture(t,{grantFile:file})
  const token=await fx.pair(true)
  const challenge=await fx.consent(token)
  // A folder in the place of the file makes the write fail.
  await rm(file)
  await mkdir(join(file,'blocked'),{recursive:true})
  assert.equal((await fx.approve(challenge)).status,500)
  await fx.refused(token)
})

test('decoder permission and preset access remain independent across restart and folder changes',async t=>{
  const original=await grantsFile(t)
  const folder='companion-1234567890abcdef',other='companion-1111111111111111'
  const saved=pairing(original)
  const plain=saved.approve(saved.begin(editor,true))
  const both=saved.approve(saved.begin(editor,true,folder))
  const justFolder=saved.approve(saved.begin(editor,true,folder))
  const session=saved.approve(saved.begin(editor,false,folder))
  const invalid=saved.approve(saved.begin(editor,true,'not-a-project-folder'))
  for(const token of [plain,both,session,invalid]){
    const request=saved.requestPermission(token,'decoder')
    assert.equal(saved.approve(saved.openPermission(request).challenge),true)
    assert.ok(saved.allows(token,'decoder'))
    assert.equal(saved.permitsLibrary(token,folder),token===both||token===session)
    assert.equal(saved.permitsLibrary(token,other),false)
  }
  const again=pairing(original)
  for(const token of [plain,both,justFolder,session,invalid]){
    assert.equal(again.allows(token,'decoder'),[plain,both,invalid].includes(token))
    assert.equal(again.permitsLibrary(token,folder),[both,justFolder].includes(token))
    assert.equal(again.permitsLibrary(token,other),false)
  }
  again.sessionOnly(both)
  assert.ok(again.allows(both,'decoder')&&again.permitsLibrary(both,folder))
  assert.equal(pairing(original).permitsLibrary(both,folder),false)
  again.disconnect(both)
  assert.equal(again.allows(both,'decoder'),false)
  assert.equal(again.permitsLibrary(both,folder),false)
})

test('a hand edited file gives only listed permissions to well formed entries',async t=>{
  const entries=[
    {origin:editor,permissions:['library','look','__proto__',['decoder']]},
    {origin:editor,permissions:'decoder'},
    {origin:editor,permissions:{decoder:true}},
    {origin:editor,decoder:true},
    editor
  ]
  const tokens=entries.map(()=>randomBytes(32).toString('base64url'))
  const broken=randomBytes(32).toString('base64url')
  const file=await grantsFile(t,Object.fromEntries([
    ...tokens.map((token,i)=>[hash(token),entries[i]]),[hash(broken),{permissions:['decoder']}]]))
  const fx=await fixture(t,{grantFile:file})
  for(const token of tokens)await fx.refused(token)
  assert.equal((await fx.send(decoderRoute,bearer(broken))).status,401)
})

test('a shared object which does not know the permissions is never asked',async t=>{
  const token=randomBytes(32).toString('base64url')
  const file=await grantsFile(t,{[hash(token)]:editor})
  const never=()=>assert.fail('The old object must not be used.')
  // As the installed release before permissions hands it over, and as one
  // which knows fewer names than this release.
  const old={supportsRemember:true,begin:never,approve:never,authenticate:never,sessionOnly:never,disconnect:never,clear:never}
  for(const shared of [old,{...old,allows:()=>true,permissions:[]}]){
    const fx=await fixture(t,{grantFile:file,grants:shared})
    await fx.refused(token)
    const temporary=await fx.pair()
    await fx.refused(temporary)
    await fx.allow(temporary)
    await fx.allowed(temporary)
    await fx.close()
    const next=await fixture(t,{grantFile:file})
    assert.equal((await next.send(decoderRoute,bearer(temporary))).status,401)
  }
})

test('a usable shared object is kept, with its connections, when a server closes',async t=>{
  const shared=pairing()
  const first=await fixture(t,{grants:shared})
  const token=await first.pair()
  await first.allow(token)
  await first.close()
  const second=await fixture(t,{grants:shared})
  await second.allowed(token)
})

// The browser client against a real Companion, with a synthetic popup which
// does what the user does on the permission page.
const stored=new Map(),store={
  get:key=>({result:stored.get(key)}),
  put:(value,key)=>({result:stored.set(key,value)}),
  delete:key=>({result:stored.delete(key)})
}
function database(){
  const open={result:{transaction(){
    const tx={objectStore:()=>store}
    setImmediate(()=>tx.oncomplete())
    return tx
  }}}
  setImmediate(()=>open.onsuccess())
  return open
}
const preferences=new Map()
const globals={
  location:{origin:editor,hostname:'editor.test',protocol:'https:'},
  window:Object.assign(new EventTarget(),{open:()=>null}),
  document:Object.assign(new EventTarget(),{hidden:false,documentElement:{lang:'en'}}),
  localStorage:{getItem:key=>preferences.get(key)??null,setItem:(key,value)=>preferences.set(key,value)},
  indexedDB:{open:database}
}
async function client(t,token,fetching){
  for(const [name,value] of Object.entries(globals)){
    const before=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
    t.after(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name])
  }
  t.mock.method(globalThis,'fetch',fetching)
  const [{createConnection},{newGrant,saveGrant}]=await Promise.all([
    import('../../src/platform/web/companion.js'),import('../../src/platform/web/companion-grant.js')])
  await saveGrant(newGrant(token,true))
  return createConnection()
}

test('the client opens the page in the click and believes only Companion',async t=>{
  const fx=await fixture(t,{grantFile:await grantsFile(t)})
  const token=await fx.pair(true)
  const real=globalThis.fetch
  const companion=await client(t,token,(url,{headers,...options}={})=>{
    const all=new Headers(headers)
    all.set('origin',editor)
    return real(String(url).replace('http://127.0.0.1:5868',fx.local),{...options,headers:all})
  })
  assert.equal(await companion.allow('decoder'),false,'not connected')
  assert.equal(await companion.ensure('packages',{interactive:false}),true)
  let opened=0,accept,popup
  globals.window.open=()=>{
    opened++
    return popup={document:{},closed:false,close(){this.closed=true},location:{async replace(url){
      const request=new URL(url).searchParams.get('request')
      const html=await (await real(fx.local+'/allow?request='+request)).text()
      // The page's own request, not the editor's: the mock would give it the editor's origin.
      if(accept)assert.equal((await real(fx.local+'/v1/approve',{method:'POST',
        headers:{origin:fx.local,'x-humanoit-approval':html.match(/'X-Humanoit-Approval':'([\w-]+)'/)[1]}})).status,204)
      popup.closed=true
    }}}
  }
  const cancelled=companion.allow('decoder')
  assert.equal(opened,1,'before any await')
  assert.equal(await cancelled,false)
  await fx.refused(token)
  accept=true
  assert.equal(await companion.allow('decoder'),true)
  await fx.allowed(token)
  // An unknown name, as an older Companion without the route, closes the page.
  assert.equal(await companion.allow('library'),false)
  assert.equal(popup.closed,true)
  globals.window.open=()=>({document:{},closed:false,close(){},location:{replace(){companion.disconnect()}}})
  assert.equal(await companion.allow('decoder'),false,'disconnected while the page was open')
  globals.window.open=()=>null
  stored.clear()
})

test('a connection which an update dropped is not reported as a failed update',async t=>{
  const release='b'.repeat(64)
  let updated=false
  const companion=await client(t,'a'.repeat(43),async url=>{
    if(url==='/companion/manifest.json')return Response.json({protocol:1,downloads:[{platform:'cli',arch:'any',
      size:100,file:'humanoit-companion-cli-'+release.slice(0,16)+'.zip',sha256:release,installerSha256:release}]})
    const {pathname}=new URL(url)
    if(pathname==='/v1/update'){
      updated=true
      return Response.json({release:release.slice(0,16)})
    }
    if(pathname!=='/v1/status')return new Response(null,{status:204})
    return Response.json({service:'humanoit-companion',protocol:1,paired:!updated,
      capabilities:{packages:{available:true,api:1,security:0,release:'old',updates:editor}}})
  })
  // The failure window needs a document with elements, so it would throw here.
  assert.equal(await companion.ensure('packages'),false)
  assert.equal(updated,true)
  stored.clear()
})
