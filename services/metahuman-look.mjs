// Gives the local editor the files of the MetaHuman shared look which the user
// copied from their own Unreal Engine. Only the files of the catalogue are read,
// by id. The page neither sends nor gets a path, and no folder is listed.
import {constants} from 'node:fs'
import {open,readdir,realpath,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {classDefaultsId,fileLimit,lookFiles,lookFileRoute,lookFolderMessage,lookInventory,lookLimit,
  lookMaxPoints,lookRoute} from './metahuman-look-catalog.mjs'
import {humanoitPaths} from './humanoit-home.mjs'

const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])

// The file of a catalogue name, without regard to case. base is a real path, so
// a path which is its own real path has no link in it and stays inside.
async function locate(base,name,limit,list){
  let path=base
  for(const part of name.split('/')){
    const names=await list(path),wanted=part.toLowerCase()
    const found=names.includes(part)?part:names.find(entry=>entry.toLowerCase()===wanted)
    if(!found)return
    path=join(path,found)
  }
  if(await realpath(path)!==path)return
  const info=await stat(path)
  if(info.isFile()&&info.size<=limit)return path
}

// set says that the user named the folder. Nothing is kept between requests: a
// disk may be connected or removed at any time.
export function metahumanLook({folder,set,files=lookFiles,limit=lookLimit}={}){
  if(folder===undefined){
    const paths=humanoitPaths()
    folder=paths.metahuman
    set??=paths.metahumanSet
  }
  const byRoute=new Map(files.map(file=>[lookFileRoute(file.id),file]))
  const served=route=>route===lookRoute||byRoute.has(route)

  // A file may have a limit of its own, smaller or larger.
  const most=file=>fileLimit(file,limit)
  // A groom with too many points is counted as installed at any size, but never read: the
  // editor refuses it by its points.
  const counted=file=>file.points>lookMaxPoints?Infinity:most(file)

  // {base} when the folder can be opened and listed. Otherwise state is
  // 'missing' for a default folder which was never made, and 'folder' when a
  // folder which should be there cannot be used.
  async function root(){
    try{
      const base=await realpath(folder)
      await readdir(base)
      return {base}
    }catch(e){return {state:!set&&e.code==='ENOENT'?'missing':'folder'}}
  }

  // Looks up files of one request, listing each folder once.
  function finder(base,cap=most){
    const folders=new Map()
    const list=path=>{
      if(!folders.has(path))folders.set(path,readdir(path).catch(()=>[]))
      return folders.get(path)
    }
    return async file=>base?locate(base,file.name,cap(file),list).catch(()=>undefined):undefined
  }

  async function present(base){
    const find=finder(base,counted),ids=[]
    for(const file of files)if(await find(file))ids.push(file.id)
    return ids
  }

  async function read(file){
    const path=await finder((await root()).base)(file)
    if(!path)return
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    try{
      // The opened file is checked again.
      const info=await handle.stat()
      if(info.isFile()&&info.size<=most(file))return await handle.readFile()
    }finally{await handle.close()}
  }

  async function handle(req,res,next){
    if(!served(req.url))return next()
    const {host,origin}=req.headers
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    const json=(code,data)=>res.writeHead(code,{'Content-Type':'application/json'}).end(JSON.stringify(data))
    const expected=(req.socket.encrypted?'https://':'http://')+host
    // A browser leaves Origin out of a same-origin GET.
    if(!loopback.has(req.socket.remoteAddress)||!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
       origin!==undefined&&origin!==expected||
       req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')
      return json(403,{error:'Local requests only.'})
    if(req.method!=='GET')return json(405,{error:'Unsupported method.'})
    // A disk can go away during a request, so the folder is checked after it.
    const gone=async()=>(await root()).state==='folder'
    const noFile=async()=>await gone()?json(404,{error:lookFolderMessage,reason:'folder'})
      :json(404,{error:'The file is not in the folder.'})
    try{
      if(req.url===lookRoute){
        const ids=await present((await root()).base)
        if(await gone())return json(200,{reason:'folder',groups:lookInventory([],files),classDefaults:false})
        return json(200,{groups:lookInventory(ids,files),classDefaults:ids.includes(classDefaultsId)})
      }
      const file=byRoute.get(req.url),bytes=file&&await read(file)
      if(!bytes)return await noFile()
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length}).end(bytes)
    }catch{
      // Errors of the file system name private paths, so they stay here.
      if(await gone())return await noFile()
      json(500,{error:'The file could not be read.'})
    }
  }
  return handle
}

export function localLook(options){
  return {
    name:'humanoit-metahuman-look',
    configureServer(server){server.middlewares.use(metahumanLook(options))}
  }
}
