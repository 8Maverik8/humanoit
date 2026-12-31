// Unpacks the Oodle blocks of MetaHuman packages with the library from the
// user's own Unreal Engine installation. The user chooses it in the editor,
// which sends its bytes here. Only a file with a known SHA-256 is kept, and it
// is checked again before every use and loaded from a private copy, in a short
// Python process. Neither the page nor a package supplies a path, a file name
// or a digest. The process contains a crash of the library. It is not a sandbox.
import {execFile} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {lstat,mkdir,mkdtemp,rename,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {checkCharacterTools} from './character-tools/setup.mjs'
import {decoderLibraryRoute,decoderLimits,decoderRoute,decoderRoutes} from './decoder-catalog.mjs'
import {humanoitPaths} from './humanoit-home.mjs'
import {oodleLibrary} from './package-catalog.mjs'
import {readVerified} from './package-store.mjs'

const script=fileURLToPath(new URL('./metahuman-decoder/decode.py',import.meta.url))
const platforms=new Set(['darwin-arm64','darwin-x64','win32-x64','linux-x64'])
const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
// Far above the size of any library. A larger upload is not read to its end.
const maxLibrary=4*2**20
// The one name under which a chosen library is kept.
const ownName='humanoit-oodle'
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

async function readBody(req,limit,message='The compressed data is too large.'){
  const chunks=[]
  let length=0
  // Leaving the loop must keep the socket open for the answer.
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    length+=chunk.length
    if(length>limit)throw refuse(413,message)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks,length)
}

// Writes the checked bytes under our own name. Nothing else in the folder is
// touched.
async function keep(folder,bytes,record){
  const file=join(folder,ownName)
  try{
    await mkdir(folder,{recursive:true,mode:0o700})
    // A link in place of the folder could lead anywhere. A linked parent, as in
    // a moved home folder, is the user's own layout.
    if((await lstat(folder)).isSymbolicLink())
      throw refuse(409,'The Oodle folder is a link. Humanoit does not write through it.')
    // Anything else under this name, a damaged file or a link, is replaced.
    if(await readVerified(folder,ownName,record).then(()=>true,()=>false))return
    const temporary=join(folder,'.'+randomBytes(12).toString('hex'))
    try{
      await writeFile(temporary,bytes,{mode:0o600,flag:'wx'})
      await rename(temporary,file)
    }finally{await rm(temporary,{force:true})}
  }catch(error){
    // Errors of the file system name private paths, so they stay here.
    throw error.status?error:refuse(500,'Humanoit could not save the file on this computer.')
  }
}

// No keys or settings of this process reach the library.
function environment(dir){
  const env={HOME:dir,TMPDIR:dir,LANG:'en_US.UTF-8',HUMANOIT_DECODER_TEMP_COPY:'1'}
  // On Windows an omitted PATH is inherited by the child process. Python is
  // an absolute executable path and the library is loaded by absolute path.
  if(process.platform==='win32')Object.assign(env,{SystemRoot:process.env.SystemRoot,USERPROFILE:dir,TEMP:dir,TMP:dir,PATH:''})
  return env
}

export function metahumanDecoder({folder=humanoitPaths().oodle,inputs=oodleLibrary.files,
  version=oodleLibrary.revision,python=characterPython,platform=process.platform,arch=process.arch,
  temp=tmpdir(),timeout=30000,limits=decoderLimits}={}){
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
    let library
    // The bytes read and checked here are the ones which are loaded. A missing,
    // damaged or linked file all count as not added.
    try{
      // readVerified resolves the root. Refuse a linked Oodle directory here
      // just as we do when keeping a file, while allowing moved parent folders.
      if(!(await lstat(folder)).isDirectory())return {reason:'library'}
      library={bytes:await readVerified(folder,ownName,pin),sha256:pin.sha256}
    }catch{return {reason:'library'}}
    try{interpreter??=await findPython()}
    catch{return {reason:'python'}}
    const program=interpreter
    try{await selfTest(program,library)}
    catch(error){return {reason:error.reason??'self-test'}}
    return {library,program}
  }

  // What the page is told.
  async function state(){
    const {reason}=await status()
    return reason?{available:false,reason}:{available:true,version}
  }

  async function add(req){
    if(!pin)throw refuse(422,'Oodle packages cannot be opened on this computer.')
    const bytes=await readBody(req,maxLibrary,'This file is too large to be the Oodle library.')
    if(bytes.length!==pin.bytes||digest(bytes)!==pin.sha256)
      throw refuse(422,'This is not the Oodle library which Humanoit has checked. Choose the file listed for this computer.')
    await keep(folder,bytes,pin)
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
    if(req.url===decoderRoute)return json(200,await state())
    const adding=req.url===decoderLibraryRoute
    if(req.headers['content-type']!=='application/octet-stream')
      return json(400,{error:adding?'Choose the Oodle library file.':'Invalid decompression request.'})
    if(busy){
      req.resume()
      return json(409,{error:'Humanoit is busy with another package. Try again in a moment.'})
    }
    busy=true
    const controller=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)controller.abort()})
    try{
      if(adding){
        await add(req)
        return json(200,await unlessAborted(state(),controller.signal))
      }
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
  return Object.assign(handle,{status,folder})
}

export function localDecoder(options){
  return {
    name:'humanoit-metahuman-decoder',
    configureServer(server){server.middlewares.use(metahumanDecoder(options))}
  }
}
