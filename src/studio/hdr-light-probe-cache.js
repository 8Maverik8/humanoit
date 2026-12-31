import {lightProbeVersion,validLightProbe} from './hdr-light-probe.js'

// Tiny expendable cache, separate from the PMREM atlas and project data.
// Limit both count and record size; private browsing/quota must not stop a render.
const key='humanoit-hdr-light-probes-v'+lightProbeVersion,limit=24
function read(){
  try{
    const rows=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(rows)?rows.filter(row=>typeof row.id==='string'&&validLightProbe(row.probe)).slice(0,limit):[]
  }catch{return []}
}
export function cachedLightProbe(id){
  const rows=read(),row=rows.find(row=>row.id===id)
  if(row)rememberLightProbe(id,row.probe)
  return row?.probe??null
}
export function rememberLightProbe(id,probe){
  if(!validLightProbe(probe))return
  try{localStorage.setItem(key,JSON.stringify([{id,probe},...read().filter(row=>row.id!==id)].slice(0,limit)))}
  catch{}
}
export function generateLightProbe(source,{makeWorker=()=>new Worker(new URL('./hdr-light-probe-worker.js',import.meta.url),{type:'module'})}={}){
  let worker,timer,settle
  const promise=new Promise((resolve,reject)=>{
    settle=(error,probe)=>{
      clearTimeout(timer);worker?.terminate();worker=null
      if(error)reject(error);else resolve(probe)
    }
    try{
      worker=makeWorker()
      worker.onerror=event=>{event.preventDefault?.();settle(Error(event.message||'HDR light extraction failed.'))}
      worker.onmessageerror=()=>settle(Error('Invalid HDR light extraction response.'))
      worker.onmessage=({data})=>{
        if(data?.error||!validLightProbe(data?.probe))settle(Error(data?.error||'Invalid HDR light probe.'))
        else settle(null,data.probe)
      }
      timer=setTimeout(()=>settle(Error('HDR light extraction timed out.')),120000)
      const {width,height,data}=source.image,pixels=data.slice()
      worker.postMessage({pixels,width,height,textureType:source.type,flipY:source.flipY},[pixels.buffer])
    }catch(error){settle(error)}
  })
  return {promise,cancel:()=>settle(new DOMException('HDR light extraction superseded.','AbortError'))}
}
