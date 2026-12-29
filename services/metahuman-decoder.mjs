// Unpacks the Oodle blocks of MetaHuman packages with the library which the
// user copied from their own Unreal Engine installation. Only a file with a
// known SHA-256 is loaded, from a private copy, in a short Python process.
// Neither the page nor a package supplies a path, a file name or a digest.
// The process contains a crash of the library. It is not a sandbox.
// --check prints the state and the digests of the files. It changes nothing.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {constants,realpathSync} from 'node:fs'
import {mkdtemp,open,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import pins from './metahuman-decoder/pins.json' with {type:'json'}
import {checkCharacterTools} from './character-tools/setup.mjs'
import {decoderLimits,decoderRoute,decoderRoutes} from './decoder-catalog.mjs'
import {humanoitPaths} from './humanoit-home.mjs'

const script=fileURLToPath(new URL('./metahuman-decoder/decode.py',import.meta.url))
const platforms=new Set(['darwin-arm64','darwin-x64','win32-x64','linux-x64'])
const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
const maxFiles=20,maxLibrary=4*2**20
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const refuse=(status,message)=>Object.assign(Error(message),{status})
const characterPython=async()=>(await checkCharacterTools()).python

// Stops waiting when the request is gone. The job itself goes on for others.
function unlessAborted(job,signal){
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    job.finally(()=>signal.removeEventListener('abort',abort)).then(resolve,reject)
    if(signal.aborted)abort()
  })
}

// Regular files only. The bytes read here are the ones checked and loaded.
async function readLibrary(file){
  let handle
  try{
    handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    const stat=await handle.stat()
    if(stat.isFile()&&stat.size<=maxLibrary)return await handle.readFile()
  }catch{
  }finally{await handle?.close()}
}

async function libraries(folder){
  const entries=await readdir(folder,{withFileTypes:true}).catch(()=>[])
  const names=entries.filter(entry=>entry.isFile()&&!entry.name.startsWith('.'))
    .map(entry=>entry.name).sort().slice(0,maxFiles)
  const found=[]
  for(const name of names){
    const bytes=await readLibrary(join(folder,name))
    if(bytes)found.push({name,bytes,sha256:digest(bytes)})
  }
  return found
}

// Returns the size of the answer. Nothing runs before the whole request fits.
function checkRequest(body,limits){
  const damaged=()=>refuse(400,'Invalid decompression request.')
  const large=()=>refuse(413,'The compressed data is too large.')
  if(body.length<16||body.toString('latin1',0,4)!=='HMD1')throw damaged()
  const count=body.readUInt32LE(4)
  if(!count)throw damaged()
  if(count>limits.blocks)throw large()
  const start=8+8*count
  if(start>body.length)throw damaged()
  let packed=0,size=0
  for(let i=8;i<start;i+=8){
    const length=body.readUInt32LE(i),unpacked=body.readUInt32LE(i+4)
    if(unpacked>limits.block)throw large()
    if(!length||length>=unpacked)throw damaged()
    packed+=length
    size+=unpacked
    if(size>limits.raw)throw large()
  }
  if(start+packed!==body.length)throw damaged()
  return size
}

async function readBody(req,limit){
  const chunks=[]
  let length=0
  // Leaving the loop must keep the socket open for the answer.
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    length+=chunk.length
    if(length>limit)throw refuse(413,'The compressed data is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks,length)
}

// No keys or settings of this process reach the library.
function environment(dir){
  const env={HOME:dir,TMPDIR:dir,LANG:'en_US.UTF-8'}
  // On Windows an omitted PATH is inherited by the child process. Python is
  // an absolute executable path and the library is loaded by absolute path.
  if(process.platform==='win32')Object.assign(env,{SystemRoot:process.env.SystemRoot,USERPROFILE:dir,TEMP:dir,TMP:dir,PATH:''})
  return env
}

export function metahumanDecoder({folder=humanoitPaths().oodle,inputs=pins.inputs,python=characterPython,
  platform=process.platform,arch=process.arch,temp=tmpdir(),timeout=30000,limits=decoderLimits}={}){
  const pin=platforms.has(platform+'-'+arch)?inputs[platform]:undefined
  const tested=new Map()
  let interpreter,finding,busy=false

  // One check at a time, shared by everyone who asks during it.
  const findPython=()=>finding??=Promise.resolve().then(python).finally(()=>{finding=undefined})

  async function run(program,library,mode,input,signal){
    const dir=await mkdtemp(join(temp,'humanoit-decoder-'))
    try{
      await writeFile(join(dir,process.platform==='win32'?'decoder.dll':'decoder'),library.bytes,{mode:0o600,flag:'wx'})
      signal?.throwIfAborted()
      return await new Promise((resolve,reject)=>{
        const job=execFile(program,['-I','-B',script,mode],{cwd:dir,env:environment(dir),encoding:'buffer',
          windowsHide:true,timeout,killSignal:'SIGKILL',maxBuffer:limits.raw+1},(error,stdout)=>{
          signal?.removeEventListener('abort',abort)
          if(error?.code==='ENOENT'){
            // The interpreter has gone. Look for it again with the next request.
            interpreter=undefined
            tested.clear()
            reject(Object.assign(Error('Python is missing.'),{reason:'python'}))
          }else if(error)reject(error)
          else resolve(stdout)
        })
        // Wait for the exit before the folder is removed.
        const abort=()=>job.kill('SIGKILL')
        signal?.addEventListener('abort',abort,{once:true})
        job.stdin.on('error',()=>{}) // The process may exit before reading.
        job.stdin.end(input)
      })
    }finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}
  }

  // Once per library. A failure is tried again with the next request.
  function selfTest(program,library){
    let job=tested.get(library.sha256)
    if(!job){
      job=run(program,library,'check').then(out=>{
        if(out.toString()!=='ok')throw Error('Self-test failed.')
      })
      tested.set(library.sha256,job)
      job.catch(()=>tested.delete(library.sha256))
    }
    return job
  }

  // {library,program} when it can be used, otherwise {reason}.
  async function status(){
    if(!pin)return {reason:'platform'}
    const found=await libraries(folder)
    const library=found.find(file=>file.bytes.length===pin.bytes&&file.sha256===pin.sha256)
    if(!library)return {reason:found.length?'unknown-library':'library'}
    try{interpreter??=await findPython()}
    catch{return {reason:'python'}}
    const program=interpreter
    try{await selfTest(program,library)}
    catch(error){return {reason:error.reason??'self-test'}}
    return {library,program}
  }

  async function handle(req,res,next){
    const methods=decoderRoutes.get(req.url)
    if(!methods)return next()
    const {host,origin}=req.headers
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    const json=(code,data)=>res.writeHead(code,{'Content-Type':'application/json'}).end(JSON.stringify(data))
    const expected=(req.socket.encrypted?'https://':'http://')+host
    // A browser leaves Origin out of a same-origin GET, never out of a POST.
    if(!loopback.has(req.socket.remoteAddress)||!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
       (origin!==undefined||req.method!=='GET')&&origin!==expected||
       req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')
      return json(403,{error:'Local requests only.'})
    if(!methods.includes(req.method))return json(405,{error:'Unsupported method.'})
    if(req.url===decoderRoute){
      const {reason}=await status()
      return json(200,reason?{available:false,reason}:{available:true,version:pins.version})
    }
    if(req.headers['content-type']!=='application/octet-stream')return json(400,{error:'Invalid decompression request.'})
    if(busy){
      req.resume()
      return json(409,{error:'Another package is being unpacked.'})
    }
    busy=true
    const controller=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)controller.abort()})
    try{
      const body=await readBody(req,8+8*limits.blocks+limits.raw)
      const size=checkRequest(body,limits)
      const {library,program,reason}=await unlessAborted(status(),controller.signal)
      if(reason)return json(503,{reason})
      controller.signal.throwIfAborted()
      const out=await run(program,library,'decompress',body,controller.signal)
      if(out.length!==size)throw Error('Wrong size.')
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':size}).end(out)
    }catch(error){
      if(res.destroyed)return
      req.resume()
      if(error.reason)return json(503,{reason:error.reason})
      // Errors of the process name private paths, so they stay here.
      json(error.status??422,{error:error.status?error.message:'The Oodle library could not unpack this data.'})
    }finally{busy=false}
  }
  return Object.assign(handle,{status,files:()=>libraries(folder),folder,pin,version:pins.version})
}

export function localDecoder(options){
  return {
    name:'humanoit-metahuman-decoder',
    configureServer(server){server.middlewares.use(metahumanDecoder(options))}
  }
}

async function main(args){
  if(args.length!==1||args[0]!=='--check')throw Error('Use metahuman-decoder.mjs --check.')
  const decoder=metahumanDecoder()
  const {reason}=await decoder.status()
  console.log(reason?'Oodle decoder not available · '+reason:'Oodle decoder ready · '+decoder.version)
  console.log('Folder · '+decoder.folder)
  for(const {name,bytes,sha256} of await decoder.files())
    console.log(sha256+'  '+bytes.length+'  '+(sha256===decoder.pin?.sha256?'known':'unknown')+'  '+name)
}

if(process.argv[1]?.endsWith('metahuman-decoder.mjs')&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch(error=>{
    console.error(error.message)
    process.exitCode=1
  })
