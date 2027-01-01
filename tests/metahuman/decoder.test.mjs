// The decoder service and the page's decompress function, with a stand-in
// library built from standin.c. Epic's Oodle library is never needed here.
import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess,{execFileSync,spawn,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {EventEmitter,once} from 'node:events'
import {existsSync,mkdirSync,mkdtempSync,promises,readFileSync,readdirSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {createServer,request as httpRequest} from 'node:http'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {fileURLToPath} from 'node:url'
import {localDecoder,metahumanDecoder} from '../../services/metahuman-decoder.mjs'
import production from '../../services/metahuman-decoder/pins.json' with {type:'json'}
import * as catalog from '../../services/package-catalog.mjs'
import {decoderLimits,decoderRequest,decoderRoute,decompressRoute} from '../../services/decoder-catalog.mjs'
import {companionDecompressor,decoderHelp,decoderMessages} from '../../src/platform/metahuman-decoder.js'
import {readCompressed} from '../../src/metahuman/compressed.js'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const work=mkdtempSync(join(tmpdir(),'humanoit-standin-'))
const windows=process.platform==='win32'
const libraryName=windows?'decoder.dll':'decoder'
// The one name under which the service keeps a chosen library.
const own='humanoit-oodle',libraryRoute='/api/metahuman/library'
test.after(()=>rmSync(work,{recursive:true,force:true}))
process.env.HUMANOIT_TEST_KEY='must not reach the library'

function compile(name,...flags){
  const out=join(work,name+(windows?'.dll':''))
  const source=fileURLToPath(new URL('./standin.c',import.meta.url))
  // On Windows run from an x64 MSVC developer shell (vcvars64.bat).
  if(windows)execFileSync('cl',['/nologo','/LD','/MT',...flags,source,
    '/Fo'+join(work,name+'.obj'),'/Fe'+out,'/link','/IMPLIB:'+join(work,name+'.lib')],
    {cwd:work,stdio:'pipe',windowsHide:true})
  else execFileSync('cc',['-shared','-fPIC',...flags,'-o',out,source],{stdio:'pipe'})
  return readFileSync(out)
}
let library,broken,python,skip=false
try{
  python=execFileSync(windows?'python':'python3',['-c','import sys;print(sys.executable)'],
    {encoding:'utf8',windowsHide:true}).trim()
  const compiler=spawnSync(windows?'cl':'cc',windows?[]:['--version'],{windowsHide:true})
  if(compiler.error)throw compiler.error
}catch(error){skip='A C compiler (MSVC on Windows) and Python are needed for the stand-in · '+error.message.split('\n')[0]}
if(!skip){
  library=compile('standin')
  broken=compile('broken','-DBROKEN')
}

const pin=bytes=>({[process.platform]:{bytes:bytes.length,sha256:digest(bytes)}})

// The stand-in's packing: (length, value) pairs.
function pack(raw,first){
  const out=first?[first,0]:[]
  for(let i=0;i<raw.length;){
    let run=1
    while(run<255&&raw[i+run]===raw[i])run++
    out.push(run,raw[i])
    i+=run
  }
  return Buffer.from(out)
}
const block=(raw,first)=>({data:pack(raw,first),rawSize:raw.length})
const request=blocks=>Buffer.concat(decoderRequest(blocks))
const first=Buffer.concat([Buffer.alloc(700,7),Buffer.alloc(300,9)]),second=Buffer.alloc(600,3)
const good=request([block(first),block(second)])
const failing=code=>request([block(Buffer.alloc(100,1),code)])

// A decoder over HTTP with its own library folder and temporary folder. The
// interpreter is the real Python executable on every platform. Observe only
// this fixture's execFile calls; the process and native library remain real.
async function fixture(t,{files={[own]:library},before=()=>{},...options}={}){
  const root=mkdtempSync(join(work,'case-')),folder=join(root,'Oodle'),temp=join(root,'temp'),calls=[]
  mkdirSync(folder)
  mkdirSync(temp)
  for(const [name,bytes] of Object.entries(files))if(bytes)writeFileSync(join(folder,name),bytes)
  const execute=childProcess.execFile
  t.mock.method(childProcess,'execFile',(program,args,settings,callback)=>{
    if(settings?.cwd?.startsWith(join(temp,'humanoit-decoder-'))){
      program=before({program,args,settings})??program
      const job=execute(program,args,settings,callback)
      if(job.pid)calls.push(args[3])
      return job
    }
    return execute(program,args,settings,callback)
  })
  // A test can own several fixtures. Restore their stacked spies together
  // before synchronizing the service's named import.
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports()})
  syncBuiltinESMExports()
  // The stand-in runs natively even on Linux ARM64, which has no publisher
  // build. Use a supported catalog target except in explicit platform cases.
  const arch=process.platform==='linux'&&process.arch==='arm64'?'x64':process.arch
  const decoder=metahumanDecoder({folder,temp,arch,inputs:library?pin(library):{},
    python:async()=>python,...options})
  const server=createServer((req,res)=>decoder(req,res,()=>res.writeHead(418).end()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>{
    server.close(resolve)
    server.closeAllConnections()
  }))
  const origin='http://127.0.0.1:'+server.address().port
  const post=(body,headers={},init={})=>fetch(origin+decompressRoute,{method:'POST',body,
    headers:{origin,'content-type':'application/octet-stream',...headers},...init})
  const state=async()=>(await fetch(origin+decoderRoute)).json()
  const runs=()=>calls
  const left=()=>readdirSync(temp)
  return {root,folder,temp,origin,post,state,runs,left,decoder}
}
const bytes=async response=>Buffer.from(await response.arrayBuffer())
async function until(check){
  for(let i=0;i<500&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10))
  assert(check())
}

const script=fileURLToPath(new URL('../../services/metahuman-decoder/decode.py',import.meta.url))
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Calls the handler without a socket, to set what no real client can.
function direct(decoder,{url=decoderRoute,method='GET',body,address='127.0.0.1'}={}){
  const host='127.0.0.1:1'
  const req=Object.assign(Readable.from(body?[body]:[]),{url,method,socket:{remoteAddress:address},
    headers:{host,...body&&{origin:'http://'+host,'content-type':'application/octet-stream'}}})
  const res=Object.assign(new EventEmitter(),{status:0,writableEnded:false,destroyed:false,
    setHeader(){},
    writeHead(status){this.status=status;return this},
    end(data){
      this.answer=String(data??'')
      this.writableEnded=true
    }})
  const leave=()=>{
    res.destroyed=true
    res.emit('close')
  }
  return {res,leave,done:decoder(req,res)}
}
const upload={url:decompressRoute,method:'POST',body:good}

test('unpacks blocks with a known library, tests it once and leaves nothing behind',{skip},async t=>{
  const args=[]
  const {post,state,runs,left}=await fixture(t,{before:call=>{
    assert.equal(call.program,python)
    assert.equal(call.settings.env.HUMANOIT_TEST_KEY,undefined)
    if(windows)assert.equal(call.settings.env.PATH,'')
    args.push([...call.args])
  }})
  assert.deepEqual(await state(),{available:true,version:production.version})
  for(let i=0;i<2;i++){
    const response=await post(good)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('content-type'),'application/octet-stream')
    assert.deepEqual(await bytes(response),Buffer.concat([first,second]))
  }
  assert.deepEqual(runs(),['check','decompress','decompress'])
  // Isolated mode keeps the folder and the user's settings out of Python.
  assert.deepEqual(args,['check','decompress','decompress'].map(mode=>['-I','-B',script,mode]))
  assert.deepEqual(left(),[])
})

test('loads the library from a folder which only its owner can open',
  {skip:skip||(windows?'POSIX modes do not establish Windows ACLs.':false)},async t=>{
  const modes=[]
  const {post}=await fixture(t,{before:({settings:{cwd}})=>{
    modes.push(statSync(cwd).mode&0o777,statSync(join(cwd,libraryName)).mode&0o777)
  }})
  assert.equal((await post(good)).status,200)
  assert.deepEqual(modes,[0o700,0o600,0o700,0o600])
})

test('a file swapped between the check and the start of the process is not loaded',{skip},async t=>{
  const {post,folder,runs}=await fixture(t,{before:()=>writeFileSync(join(folder,own),'damaged\n')})
  const response=await post(good)
  assert.equal(response.status,200)
  assert.deepEqual(await bytes(response),Buffer.concat([first,second]))
  assert.equal(readFileSync(join(folder,own),'utf8'),'damaged\n')
  assert.equal(runs().length,2)
  // The changed file is read again with the next request.
  assert.deepEqual(await (await post(good)).json(),{reason:'library'})
})

test('runs nothing unless the file under our name has the pinned digest',{skip},async t=>{
  const changed=Buffer.from(library)
  changed[changed.length-1]^=1
  const cases=[
    ['library',{files:{}}],
    ['library',{files:{[own]:changed}}],
    ['library',{files:{[own]:Buffer.concat([library,Buffer.from('x')])}}],
    // The right bytes under another name do not count.
    ['library',{files:{decoder:library,'liboo2core.dylib':library}}],
    ['platform',{platform:'linux',arch:'arm64'}],
    ['python',{python:async()=>{throw Error('/private/path')}}]
  ]
  for(const [reason,options] of cases){
    const {post,state,runs,left}=await fixture(t,options)
    assert.deepEqual(await state(),{available:false,reason})
    const response=await post(good)
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{reason})
    assert.deepEqual(runs(),[])
    assert.deepEqual(left(),[])
  }
  const linked=await fixture(t,{files:{}})
  writeFileSync(join(linked.root,'real'),library)
  symlinkSync(join(linked.root,'real'),join(linked.folder,own))
  assert.deepEqual(await linked.state(),{available:false,reason:'library'})
  assert.deepEqual(linked.runs(),[])
})

test('a library which fails its own data is not used and is tested again',{skip},async t=>{
  const {post,state,runs,left}=await fixture(t,{files:{[own]:broken},inputs:pin(broken)})
  assert.deepEqual(await state(),{available:false,reason:'self-test'})
  assert.equal((await post(good)).status,503)
  assert.deepEqual(runs(),['check','check'])
  assert.deepEqual(left(),[])
})

// The time of the test is below the alarm of the process, which would else hide
// a signal that does not stop it.
test('a short result, an error, a crash and a hang fail without details',{skip,timeout:25000},async t=>{
  const {post,left,runs}=await fixture(t,{timeout:5000})
  for(const code of [0xf1,0xf2,0xf3,0xf4]){
    const response=await post(failing(code))
    assert.equal(response.status,422,'code '+code)
    assert.deepEqual(await response.json(),{error:decoderMessages.failed})
    assert.deepEqual(left(),[])
  }
  assert.equal(runs().length,5)
  assert.equal((await post(good)).status,200)
})

test('an answer of another length is refused, even after a clean exit',{skip},async t=>{
  // Something writes to the output besides the unpacked bytes.
  const {post,left}=await fixture(t,{before:({args})=>{
    if(args[3]==='decompress')args.splice(2,2,'-c',
      'import runpy,sys; sys.stdout.buffer.write(b"x"); sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name="__main__")',
      script,'decompress')
  }})
  assert.equal((await post(good)).status,422)
  assert.deepEqual(left(),[])
})

test('one job at a time, and leaving a request stops its process',{skip},async t=>{
  const {post,left,runs,temp}=await fixture(t,{timeout:60000})
  const controller=new AbortController()
  const slow=post(failing(0xf4),{},{signal:controller.signal})
  const gone=assert.rejects(slow,{name:'AbortError'})
  await until(()=>runs().length===2)
  const busy=await post(good)
  assert.equal(busy.status,409)
  assert.equal(left().length,1)
  if(!windows){
    const dir=join(temp,left()[0])
    await until(()=>existsSync(join(dir,'standin-hung')))
    assert.equal(existsSync(join(dir,libraryName)),false,'the running decoder already unlinked its copy')
  }
  const started=Date.now()
  controller.abort()
  await gone
  await until(()=>!left().length)
  assert(Date.now()-started<10000)
  assert.equal((await post(good)).status,200)
})

test('a request which ends while its folder is made starts no process',{skip},async t=>{
  const {decoder,runs,left}=await fixture(t)
  assert.equal((await decoder.status()).reason,undefined)
  let request
  const make=promises.mkdtemp
  const mock=t.mock.method(promises,'mkdtemp',(...args)=>{
    request.leave()
    return make(...args)
  })
  const restore=()=>{
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  t.after(restore)
  syncBuiltinESMExports()
  request=direct(decoder,upload)
  await request.done
  assert.equal(mock.mock.callCount(),1)
  assert.equal(request.res.status,0)
  assert.deepEqual(runs(),['check'])
  assert.deepEqual(left(),[])
  restore()
  const next=direct(decoder,upload)
  await next.done
  assert.equal(next.res.status,200)
})

test('a Python which has gone is asked for again, and the reason is python',{skip},async t=>{
  const missing=join(work,'missing-python')
  let asked=0,installed=true
  // Exercise a real ENOENT without moving or copying the installed Python.
  const {post,state,left}=await fixture(t,{python:async()=>{asked++;return python},
    before:()=>installed?python:missing})
  assert.equal((await post(good)).status,200)
  installed=false
  const response=await post(good)
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{reason:'python'})
  assert.deepEqual(await state(),{available:false,reason:'python'})
  assert.equal(asked,2)
  assert.deepEqual(left(),[])
  installed=true
  assert.equal((await post(good)).status,200)
})

test('one Python check is shared, and a request which ends stops waiting for it',{skip,timeout:10000},async t=>{
  let asked=0,ready
  const check=new Promise(resolve=>{ready=resolve})
  const {decoder}=await fixture(t,{python:()=>{asked++;return check}})
  const first=direct(decoder,upload)
  await until(()=>asked===1)
  const states=[direct(decoder),direct(decoder)]
  first.leave()
  await first.done
  const next=direct(decoder,upload)
  await wait(200)
  assert.equal(next.res.status,0,'it waits and is not told that the service is busy')
  assert.equal(asked,1)
  ready(python)
  await Promise.all([next,...states].map(request=>request.done))
  assert.deepEqual([next,...states].map(request=>request.res.status),[200,200,200])
  assert.equal(asked,1)
})

// The parent stands for Companion. SIGKILL leaves it no chance to stop Python.
test('a hung process ends when its parent was killed',{skip,timeout:20000},async t=>{
  const dir=mkdtempSync(join(work,'orphan-'))
  writeFileSync(join(dir,libraryName),library)
  const parent=spawn(process.execPath,['-e',`
    const [python,script,cwd,body]=process.argv.slice(1)
    // The stand-in refuses a process which sees the settings of its host.
    const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot,PATH:''}:{}
    const job=require('node:child_process').execFile(python,['-I','-B',script,'decompress','2'],{cwd,env,windowsHide:true},()=>{})
    job.stdin.end(Buffer.from(body,'base64'))
    process.stdout.write(String(job.pid))
  `,python,script,dir,failing(0xf4).toString('base64')],{stdio:['ignore','pipe','inherit'],windowsHide:true})
  const [output]=await once(parent.stdout,'data')
  const child=Number(output)
  const alive=()=>{
    try{return process.kill(child,0)}
    catch{return false}
  }
  t.after(()=>{
    parent.kill('SIGKILL')
    if(alive())process.kill(child,'SIGKILL')
  })
  assert(child>0)
  await until(()=>existsSync(join(dir,'standin-hung')))
  const gone=once(parent,'exit')
  parent.kill('SIGKILL')
  await gone
  // Windows terminates the child with its parent. On Unix the child's own
  // alarm must stop a native call even after the parent can no longer do so.
  if(windows){
    await until(()=>!alive())
    return
  }
  await wait(500)
  assert(alive(),'the process hangs without its parent')
  await until(()=>!alive())
  // Without a number the limit is 35 seconds, above the 30 of the service.
  const left=execFileSync(python,['-I','-B','-c',[
    'import runpy,signal,sys',
    'try: runpy.run_path(sys.argv[1])["main"]("check")',
    'except OSError: print(signal.alarm(0))'
  ].join('\n'),script],{cwd:mkdtempSync(join(work,'empty-')),encoding:'utf8'})
  assert(Number(left)>30&&Number(left)<=35,left)
})

test('refuses every request beyond the format and its limits before any process',async t=>{
  assert.deepEqual(decoderLimits,{raw:256*2**20,block:16*2**20,blocks:262144})
  const {post,runs}=await fixture(t,{files:{},python:async()=>assert.fail('No process is needed.')})
  const table=(rows,data=0)=>{
    const out=Buffer.alloc(8+8*rows.length+data)
    out.write('HMD1')
    out.writeUInt32LE(rows.length,4)
    rows.forEach(([packed,raw],i)=>{
      out.writeUInt32LE(packed,8+8*i)
      out.writeUInt32LE(raw,12+8*i)
    })
    return out
  }
  const counted=count=>{
    const out=table([[1,2]],1)
    out.writeUInt32LE(count,4)
    return out
  }
  const cases={
    'wrong magic':[400,Buffer.concat([Buffer.from('HMD2'),good.subarray(4)])],
    'short header':[400,Buffer.from('HMD1')],
    'no blocks':[400,counted(0)],
    'too many blocks':[413,counted(262145)],
    'truncated table':[400,counted(262144)],
    'one byte more':[400,Buffer.concat([good,Buffer.alloc(1)])],
    'one byte less':[400,good.subarray(0,-1)],
    'empty block':[400,table([[0,2]])],
    'stored block':[400,table([[2,2]],2)],
    'empty result':[400,table([[1,0]],1)],
    'large block':[413,table([[1,16*2**20+1]],1)],
    'large sum':[413,table(Array(17).fill([1,16*2**20]),17)]
  }
  for(const [name,[status,body]] of Object.entries(cases))assert.equal((await post(body)).status,status,name)
  assert.equal((await post(good,{'content-type':'text/plain'})).status,400)
  // The largest allowed table passes the checks and fails only for the library.
  assert.equal((await post(table(Array(16).fill([1,16*2**20]),16))).status,503)
  assert.deepEqual(runs(),[])
  const small=await fixture(t,{files:{},limits:{raw:1000,block:1000,blocks:2}})
  assert.equal((await small.post(Buffer.alloc(1025))).status,413)
  assert.equal((await small.post(Buffer.alloc(1024))).status,400)
})

test('answers only its own loopback page',async t=>{
  const {origin,post,decoder}=await fixture(t,{files:{}})
  const get=headers=>new Promise((resolve,reject)=>httpRequest(origin+decoderRoute,{headers},res=>{
    res.resume()
    resolve(res.statusCode)
  }).on('error',reject).end())
  assert.equal(await get({}),200)
  assert.equal(await get({origin,'sec-fetch-site':'same-origin'}),200)
  for(const headers of [{origin:'https://other.test'},{origin:'null'},{host:'other.test'},{'sec-fetch-site':'cross-site'},
    {'sec-fetch-site':'same-site'}])
    assert.equal(await get(headers),403,JSON.stringify(headers))
  assert.equal((await post(good,{origin:'https://other.test'})).status,403)
  assert.equal(await new Promise(resolve=>httpRequest(origin+decompressRoute,{method:'POST',
    headers:{'content-type':'application/octet-stream'}},res=>{res.resume();resolve(res.statusCode)}).end(good)),403)
  assert.equal((await fetch(origin+decompressRoute,{headers:{origin}})).status,405)
  assert.equal((await fetch(origin+decoderRoute+'?path=x')).status,418)
  let used
  localDecoder({folder:decoder.folder}).configureServer({middlewares:{use:handler=>{used=handler}}})
  assert.equal(typeof used,'function')
  // A connection from another computer, whatever its headers claim.
  for(const [address,status] of [['127.0.0.1',200],['::1',200],['::ffff:127.0.0.1',200],
    ['192.168.1.5',403],['::ffff:10.0.0.1',403],['2001:db8::1',403]]){
    const request=direct(decoder,{address})
    await request.done
    assert.equal(request.res.status,status,address)
  }
})

// The page's function against a decoder, as in the dev server.
function page(origin,extra={}){
  const calls=[]
  const localFetch=(key,url,options)=>{
    calls.push([options.method??'GET',url])
    return fetch(origin+url,{...options,headers:{...options.headers,origin}})
  }
  return {calls,deps:{web:false,localFetch,...extra}}
}
const container=raw=>{
  const data=pack(raw),head=Buffer.alloc(68)
  head.writeUInt32BE(0xb7756362,0)
  head.set([3,8,0,20],8)
  head.writeUInt32BE(1,12)
  head.writeBigUInt64BE(BigInt(raw.length),16)
  head.writeBigUInt64BE(BigInt(68+data.length),24)
  head.writeUInt32BE(data.length,64)
  return new Uint8Array(Buffer.concat([head,data]))
}
const unpackable={method:3,compressor:8,rawSize:first.length,blocks:[block(first)]}

test('the page asks once at the first compressed buffer and sends blocks only',{skip},async t=>{
  const {origin,runs}=await fixture(t)
  const {calls,deps}=page(origin)
  const decompress=companionDecompressor({deps})
  assert.deepEqual(calls,[])
  const results=await Promise.all([readCompressed(container(first),decompress),readCompressed(container(second),decompress)])
  assert.deepEqual(Buffer.from(results[0].data),first)
  assert.deepEqual(Buffer.from(results[1].data),second)
  assert.deepEqual(calls,[['GET',decoderRoute],['POST',decompressRoute],['POST',decompressRoute]])
  assert.equal(runs().length,3)
  await assert.rejects(decompress({...unpackable,method:4}),{message:decoderMessages.failed})
  await assert.rejects(decompress({...unpackable,blocks:[block(first,0xf2)]}),error=>
    error.message===decoderMessages.failed&&!error.code)
})

test('a stored buffer needs no request',async()=>{
  const {calls,deps}=page('http://127.0.0.1:9')
  const stored=new Uint8Array(68)
  const view=new DataView(stored.buffer)
  view.setUint32(0,0xb7756362)
  view.setBigUint64(16,4n)
  view.setBigUint64(24,68n)
  assert.equal((await readCompressed(stored,companionDecompressor({deps}))).data.length,4)
  assert.deepEqual(calls,[])
})

test('the page explains what is missing and stops asking',async()=>{
  const reply=(value,status=200)=>async()=>new Response(typeof value==='string'?value:JSON.stringify(value),{status})
  const companion=services=>({web:true,ensureCompanion:async()=>true,currentCompanion:()=>({services})})
  const cases=[
    ['companion',{web:false,localFetch:async()=>{throw Error('offline')}}],
    ['companion',{web:false,localFetch:reply('<html>',200)}],
    ['companion',{web:false,localFetch:reply('Not found',404)}],
    ['companion',{web:false,localFetch:reply({error:'Local requests only.'},403)}],
    ['companion',{...companion({}),ensureCompanion:async()=>false}],
    ['update',companion({packages:{available:true,api:1}})],
    // The cached list of permissions does not decide, the answer does.
    ['permission',{...companion({packages:{decoder:1,permissions:['decoder']}}),
      localFetch:reply({permission:'decoder'},403)}],
    ['library',{web:false,localFetch:reply({available:false,reason:'library'})}],
    ['platform',{web:false,localFetch:reply({available:false,reason:'platform'})}],
    ['many',{web:false,localFetch:reply('Too many requests',429)}],
    ['python',{...companion({packages:{decoder:1}}),localFetch:reply({available:false,reason:'python'})}],
    ['selftest',{web:false,localFetch:reply({available:false,reason:'self-test'})}]
  ]
  for(const [name,extra] of cases){
    const asked=[]
    const localFetch=extra.localFetch??(async()=>assert.fail('No request is allowed.'))
    const decompress=companionDecompressor({deps:{...extra,localFetch:(...args)=>{
      asked.push(args[1])
      return localFetch(...args)
    }}})
    for(let i=0;i<2;i++)await assert.rejects(decompress(unpackable),error=>{
      assert.equal(error.message,decoderMessages[name],name)
      assert.equal(error.code,'decompressor')
      // A setup link wherever the user has something to do outside the editor.
      assert.equal(error.help,{library:decoderHelp,companion:decoderHelp,python:decoderHelp,selftest:decoderHelp,
        update:'https://github.com/azakhary/humanoit/blob/dev/docs/companion.md#restart-or-update'}[name],name)
      assert.equal(error.permission,name==='permission'?'decoder':undefined)
      return true
    })
    // No package data is sent to a Companion which cannot or may not take it.
    assert(asked.length<=1&&!asked.includes(decompressRoute),name)
  }
})

test('a refused or damaged answer fails that import',async()=>{
  const state=()=>new Response('{"available":true}')
  const run=response=>companionDecompressor({deps:{web:false,
    localFetch:async(_,url)=>url===decoderRoute?state():response}})(unpackable)
  await assert.rejects(run(new Response('{"reason":"library"}',{status:503})),{message:decoderMessages.library})
  await assert.rejects(run(new Response('{"permission":"decoder"}',{status:403})),{permission:'decoder'})
  await assert.rejects(run(new Response('short')),{message:decoderMessages.failed})
  // Too large concerns this buffer alone, so others may still be unpacked.
  const large=new Response('{}',{status:413})
  await assert.rejects(run(large),error=>
    error.message==='This part of the package is too large to unpack.'&&!error.code)
  assert.equal(large.bodyUsed,true)
})

test('the new messages say what really happened',()=>{
  assert.equal(decoderMessages.selftest,'The Oodle library did not pass the test run on this computer.')
  assert.equal(decoderMessages.many,'Too many requests. Try again in a minute.')
  assert.equal(decoderMessages.python,
    'Companion needs its Python tools. Add them with the character tools setup, as the setup instructions show, then import again.')
})

test('a connection which is lost during the answer ends the import',async()=>{
  const lost={ok:true,status:200,arrayBuffer:async()=>{throw TypeError('network error')}}
  const run=companionDecompressor({deps:{web:false,
    localFetch:async(_,url)=>url===decoderRoute?new Response('{"available":true}'):lost}})
  await assert.rejects(run(unpackable),{message:decoderMessages.companion,code:'decompressor'})
})

// The page against a service which answers the statuses in turn, then the last.
function busyPage(statuses,signal){
  const posts=[]
  // Advance only the retry clock. Other requests may still have real HTTP
  // timers pending, even after the fixture has finished closing its sockets.
  let elapsed=0
  const clock=signal?{}:{now:()=>elapsed,pause:async ms=>{elapsed+=ms}}
  const answer=value=>({ok:value<300,status:value,json:async()=>({available:true}),
    arrayBuffer:async()=>new ArrayBuffer(first.length)})
  const localFetch=async(_,url)=>{
    if(url===decoderRoute)return answer(200)
    posts.push(elapsed)
    return answer(statuses[Math.min(posts.length,statuses.length)-1])
  }
  const job=companionDecompressor({signal,deps:{web:false,localFetch,...clock}})(unpackable)
  return {posts,job}
}
const settle=async()=>{
  for(let i=0;i<5;i++)await new Promise(setImmediate)
}
test('the page asks a busy service each second until it takes the job',async()=>{
  const {posts,job}=busyPage([409,409,200])
  assert.equal((await job).length,first.length)
  assert.deepEqual(posts,[0,1000,2000])
})

test('a service which stays busy for 35 seconds, or a limit of requests, is named so',async()=>{
  for(const [statuses,asked,name] of [[[409],36,'busy'],[[429],1,'many'],[[409,429],2,'many']]){
    const {posts,job}=busyPage(statuses)
    await assert.rejects(job,{message:decoderMessages[name],code:'decompressor'})
    assert.equal(posts.length,asked,statuses.join())
  }
})

test('cancelling ends the wait for a busy service',{timeout:5000},async()=>{
  const controller=new AbortController()
  const {posts,job}=busyPage([409],controller.signal)
  const gone=assert.rejects(job,{name:'AbortError'})
  await settle()
  controller.abort()
  await gone
  assert.equal(posts.length,1)
})

test('cancelling stops the page and the process',{skip},async t=>{
  const {origin,runs,left}=await fixture(t,{timeout:60000})
  const controller=new AbortController()
  const {deps}=page(origin)
  const decompress=companionDecompressor({signal:controller.signal,deps})
  const job=decompress({method:3,rawSize:100,blocks:[block(Buffer.alloc(100,1),0xf4)]})
  const gone=assert.rejects(job,{name:'AbortError'})
  await until(()=>runs().length===2)
  controller.abort()
  await gone
  await until(()=>!left().length)
  await assert.rejects(decompress(unpackable),{name:'AbortError'})
})

// The import of a library which the user chose.
async function importer(t,{files={},missing=false,...options}={}){
  // A stand-in of any bytes is enough where nothing is run.
  const bytes=library??Buffer.from('stand-in library')
  const service=await fixture(t,{files,inputs:pin(bytes),...options})
  if(missing)rmSync(service.folder,{recursive:true})
  const send=(body=bytes,headers={})=>fetch(service.origin+libraryRoute,{method:'POST',body,
    headers:{origin:service.origin,'content-type':'application/octet-stream',...headers}})
  const answer=async body=>{
    const response=await send(body)
    return [response.status,await response.json()]
  }
  const listed=()=>existsSync(service.folder)?readdirSync(service.folder).sort():null
  return {...service,bytes,send,answer,listed}
}

test('the chosen library is kept under one private name and can then be used',{skip},async t=>{
  const {answer,listed,folder,post,state,left}=await importer(t,{missing:true})
  assert.deepEqual(await state(),{available:false,reason:'library'})
  const usable={available:true,version:production.version}
  assert.deepEqual(await answer(),[200,usable])
  assert.deepEqual(listed(),[own])
  const file=join(folder,own),first=statSync(file)
  assert.deepEqual(readFileSync(file),library)
  if(!windows)assert.deepEqual([statSync(folder).mode&0o777,first.mode&0o777],[0o700,0o600])
  assert.deepEqual(await state(),usable)
  assert.equal((await post(good)).status,200)
  // A second import finds the file and writes nothing.
  assert.deepEqual(await answer(),[200,usable])
  assert.deepEqual([statSync(file).ino,statSync(file).mtimeMs],[first.ino,first.mtimeMs])
  assert.deepEqual(listed(),[own])
  assert.deepEqual(left(),[])
})

test('a damaged file under our name reads as not added and can be replaced',{skip},async t=>{
  const {answer,listed,folder,state}=await importer(t,{files:{[own]:'damaged'}})
  assert.deepEqual(await state(),{available:false,reason:'library'})
  assert.deepEqual(await answer(),[200,{available:true,version:production.version}])
  assert.deepEqual(listed(),[own])
  assert.deepEqual(readFileSync(join(folder,own)),library)
})

test('a link under our name is replaced and its target is left alone',
  {skip:skip||(windows?'Links need extra rights on Windows.':false)},async t=>{
  const {answer,folder,root}=await importer(t)
  writeFileSync(join(root,'target'),'untouched')
  symlinkSync(join(root,'target'),join(folder,own))
  assert.equal((await answer())[0],200)
  assert.equal(readFileSync(join(root,'target'),'utf8'),'untouched')
  assert.deepEqual(readFileSync(join(folder,own)),library)
})

test('a library which was accepted but cannot run says why',{skip},async t=>{
  const {answer,listed}=await importer(t,{python:async()=>{throw Error('/private/path')}})
  assert.deepEqual(await answer(),[200,{available:false,reason:'python'}])
  assert.deepEqual(listed(),[own])
})

test('only the pinned bytes of this platform are written',async t=>{
  const service=await importer(t,{missing:true})
  const {bytes,answer,send,listed}=service
  const changed=Buffer.from(bytes)
  changed[changed.length-1]^=1
  const wrong='This is not the Oodle library which Humanoit has checked. Choose the file listed for this computer.'
  for(const body of [changed,bytes.subarray(1),Buffer.concat([bytes,Buffer.from('x')]),Buffer.alloc(0)])
    assert.deepEqual(await answer(body),[422,{error:wrong}])
  assert.deepEqual(await answer(Buffer.alloc(4*2**20+1,1)),
    [413,{error:'This file is too large to be the Oodle library.'}])
  assert.equal((await send(bytes,{'content-type':'text/plain'})).status,400)
  for(const headers of [{origin:'http://other.test'},{origin:'null'},{'sec-fetch-site':'cross-site'}])
    assert.equal((await send(bytes,headers)).status,403)
  assert.equal((await fetch(service.origin+libraryRoute)).status,405)
  assert.equal(listed(),null)

  const other=await importer(t,{missing:true,platform:'linux',arch:'arm64'})
  assert.deepEqual(await other.answer(),[422,{error:'Oodle packages cannot be opened on this computer.'}])
  assert.equal(other.listed(),null)
})

test('no environment variable moves the library or stops an import',{skip},async t=>{
  const before=process.env.HUMANOIT_OODLE
  process.env.HUMANOIT_OODLE=join(work,'named-by-the-user')
  t.after(()=>{if(before===undefined)delete process.env.HUMANOIT_OODLE;else process.env.HUMANOIT_OODLE=before})
  const {answer,listed}=await importer(t,{missing:true})
  assert.equal((await answer())[0],200)
  assert.deepEqual(listed(),[own])
})

test('a linked folder is refused and a linked parent is accepted',
  {skip:skip||(windows?'Links need extra rights on Windows.':false)},async t=>{
  const root=mkdtempSync(join(work,'linked-'))
  mkdirSync(join(root,'real'))
  mkdirSync(join(root,'elsewhere'))
  symlinkSync(join(root,'elsewhere'),join(root,'real','Oodle'))
  const linked=await importer(t,{folder:join(root,'real','Oodle')})
  assert.deepEqual(await linked.answer(),[409,{error:'The Oodle folder is a link. Humanoit does not write through it.'}])
  assert.deepEqual(readdirSync(join(root,'elsewhere')),[])
  writeFileSync(join(root,'elsewhere',own),library)
  assert.deepEqual(await linked.state(),{available:false,reason:'library'})
  assert.deepEqual(await (await linked.post(good)).json(),{reason:'library'})
  assert.deepEqual(linked.runs(),[])
  symlinkSync(join(root,'elsewhere'),join(root,'parent'))
  const through=await importer(t,{folder:join(root,'parent','Oodle')})
  assert.equal((await through.answer())[0],200)
  assert.deepEqual(readdirSync(join(root,'elsewhere','Oodle')),[own])
})

test('a folder which is stored in other letter case is not taken for a link',{skip},async t=>{
  const root=mkdtempSync(join(work,'case-name-'))
  mkdirSync(join(root,'oodle'))
  if(!existsSync(join(root,'Oodle')))return t.skip('This disk tells letter cases apart.')
  const {answer}=await importer(t,{folder:join(root,'Oodle')})
  assert.equal((await answer())[0],200)
  assert.deepEqual(readdirSync(join(root,'oodle')),[own])
})

test('a page which closes during the check frees the service',{skip,timeout:5000},async t=>{
  let asked=0,ready
  const check=new Promise(resolve=>{ready=resolve})
  const {decoder,bytes}=await importer(t,{python:()=>{asked++;return check}})
  const request={url:libraryRoute,method:'POST',body:bytes}
  const closed=direct(decoder,request)
  await until(()=>asked===1)
  closed.leave()
  await closed.done
  const next=direct(decoder,request)
  ready(python)
  await next.done
  assert.equal(next.res.status,200)
})

test('other files in the folder stay as they are',{skip},async t=>{
  const {answer,listed,folder}=await importer(t,{files:{notes:'x'}})
  assert.deepEqual(await answer(),[200,{available:true,version:production.version}])
  assert.deepEqual(listed(),[own,'notes'])
  assert.equal(readFileSync(join(folder,'notes'),'utf8'),'x')
})

test('a failed write leaves no temporary file and names no path',async t=>{
  const {answer,folder,listed}=await importer(t)
  // A folder under the file's name makes the last step fail.
  mkdirSync(join(folder,own))
  assert.deepEqual(await answer(),[500,{error:'Humanoit could not save the file on this computer.'}])
  assert.deepEqual(listed(),[own])
})

test('an import waits its turn behind unpacking',{skip,timeout:10000},async t=>{
  let ready,asked=0
  const check=new Promise(resolve=>{ready=resolve})
  const {decoder,listed}=await importer(t,{files:{[own]:library},python:()=>{asked++;return check}})
  const unpacking=direct(decoder,upload)
  await until(()=>asked===1)
  const import_=direct(decoder,{url:libraryRoute,method:'POST',body:library})
  await import_.done
  assert.equal(import_.res.status,409)
  // The same words must fit a waiting import and a waiting package.
  assert.equal(import_.res.answer,'{"error":"Humanoit is busy with another package. Try again in a moment."}')
  assert.deepEqual(listed(),[own])
  ready(python)
  await unpacking.done
  assert.equal(unpacking.res.status,200)
})

test('the pins name one library for each platform',()=>{
  assert.equal(production.version,'2.9.10')
  assert.deepEqual(Object.keys(production.inputs),['darwin','win32','linux'])
  for(const item of Object.values(production.inputs)){
    assert.match(item.sha256,/^[a-f0-9]{64}$/)
    assert(item.bytes<4*2**20&&item.path.includes('/EpicGames.Oodle/2.9.10/'))
  }
})

test('the package catalog records the library and lists it nowhere else',()=>{
  const record=catalog.oodleLibrary
  assert.equal(record.publisher,'Epic Games')
  assert.equal(record.revision,production.version)
  assert.equal(record.license,'Unreal Engine EULA')
  assert.equal(record.terms,'./licenses/Unreal-Engine.txt')
  assert.equal(record.source,'Engine/Source/Programs/Shared/EpicGames.Oodle/2.9.10/runtimes in your Unreal Engine installation')
  assert.deepEqual(record.files,Object.fromEntries(Object.entries(production.inputs)
    .map(([platform,{path,bytes,sha256}])=>[platform,{path,bytes,sha256}])))
  assert(Object.isFrozen(record)&&Object.isFrozen(record.files)&&Object.values(record.files).every(Object.isFrozen))
  // In either list it would count as installed, or get a download route.
  for(const list of [catalog.groups,catalog.managed])
    assert(!Object.values(list).includes(record)&&!Object.keys(list).some(id=>/oodle/i.test(id)))
})
