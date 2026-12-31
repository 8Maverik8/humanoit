// Radiance headers permit comment lines. Keep our namespaced payload on
// short ASCII comment lines so ordinary RGBE readers ignore it; do not
// re-encode pixels, modify unrelated header fields, or hash a file into itself.
import {backgroundLimit,checkedCalibration,hdriShadowDefaults} from './background-settings.js'
import {validLightProbe} from './hdr-light-probe.js'
import {panoramaSize} from './background-texture.js'

const prefix='# HUMANOIT_SCENE_'
const begin=prefix+'BEGIN',end=prefix+'END',data=prefix+'DATA '
const limit=16384,headerLimit=65536,encodedLimit=4*Math.ceil(limit/3)
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true})
const error=()=>Error('Invalid embedded Humanoit HDR scene metadata.')
function header(raw){
  if(!(raw instanceof Uint8Array)||!raw.length||raw.length>backgroundLimit)throw Error('Invalid HDR file size.')
  const {width,height}=panoramaSize(raw,'hdr')
  // Only inspect header lines, never decode binary RGBE scanlines.
  const scan=raw.subarray(0,headerLimit)
  let pos=0,blank=-1,resolution=-1,first=-1,last=-1,closed=false,encoded=''
  const text=new TextDecoder()
  while(pos<scan.length){
    const start=pos,nl=scan.indexOf(10,pos)
    if(nl<0||nl>=headerLimit)break
    pos=nl+1
    const line=text.decode(raw.subarray(start,nl)).replace(/\r$/,'')
    if(/^-Y\s+\d+\s+\+X\s+\d+\s*$/.test(line)){
      resolution=start;break
    }
    if(line==='')blank=start
    if(line===begin){
      if(first!==-1||blank!==-1)throw error()
      first=start
    }else if(line.startsWith(data)){
      if(first===-1||closed||blank!==-1)throw error()
      const chunk=line.slice(data.length)
      if(!/^[A-Za-z0-9+/=]{1,96}$/.test(chunk))throw error()
      encoded+=chunk
      if(encoded.length>encodedLimit)throw error()
    }else if(line===end){
      if(first===-1||closed||!encoded||blank!==-1)throw error()
      last=pos;closed=true
    }else if(line.startsWith(prefix)||first!==-1&&!closed)throw error()
  }
  if(resolution===-1||first!==-1&&!closed)throw error()
  return {insert:blank===-1?resolution:blank,resolution,first,last,encoded,width,height,
    newline:scan[scan.indexOf(10)-1]===13?'\r\n':'\n'}
}
function assetFor(raw,h){
  return {id:'0'.repeat(64),name:'embedded.hdr',format:'hdr',size:raw.length,width:h.width,height:h.height}
}
function unpack(h,raw){
  if(!h.encoded)return null
  let item
  try{
    const binary=atob(h.encoded)
    if(binary.length>limit||btoa(binary)!==h.encoded)throw error()
    item=JSON.parse(decoder.decode(Uint8Array.from(binary,c=>c.charCodeAt(0))))
  }catch{throw error()}
  if(!item||item.version!==1||!item.settings||Object.hasOwn(item.settings,'id')||
    Object.keys(item).some(k=>!['version','settings','metadata','fov'].includes(k)))throw error()
  const asset=assetFor(raw,h)
  const checked=checkedCalibration({...item,version:3,id:asset.id,settings:{...item.settings,id:asset.id}},asset)
  const {id,...settings}=checked.settings
  return {version:1,settings,...(checked.fov===undefined?{}:{fov:checked.fov}),
    ...(checked.metadata===undefined?{}:{metadata:checked.metadata})}
}
// A separate namespaced block keeps the original scene wire format readable
// by Humanoit versions which do not know about HDRI shadows.
const shadowPrefix='# HUMANOIT_HDR_SHADOW_'
function shadowBlock(raw,h){
  const parts=[];let start=-1,stop=-1,invalid=false,pos=0
  const text=new TextDecoder()
  while(pos<h.resolution){
    const at=pos,nl=raw.indexOf(10,pos)
    if(nl<0||nl>=h.resolution)break
    pos=nl+1
    const line=text.decode(raw.subarray(at,nl)).replace(/\r$/,'')
    if(line===shadowPrefix+'BEGIN'){
      if(start!==-1)invalid=true
      else start=at
    }else if(line.startsWith(shadowPrefix+'DATA ')){
      const part=line.slice((shadowPrefix+'DATA ').length)
      if(start<0||stop>=0||!/^[A-Za-z0-9+/=]{1,96}$/.test(part))invalid=true
      else parts.push(part)
    }else if(line===shadowPrefix+'END'){
      if(start<0||stop>=0)invalid=true
      else stop=pos
    }else if((start>=0&&stop<0)||line.startsWith(shadowPrefix))invalid=true
  }
  if(start<0||stop<0||invalid)return {start,stop,valid:false}
  try{
    const encoded=parts.join('')
    if(encoded.length>encodedLimit)throw error()
    const binary=atob(encoded)
    if(binary.length>limit||btoa(binary)!==encoded)throw error()
    const result=JSON.parse(decoder.decode(Uint8Array.from(binary,c=>c.charCodeAt(0))))
    if(result?.version!==1||!result.settings||Object.keys(result.settings).some(k=>!Object.hasOwn(hdriShadowDefaults,k)))throw error()
    return {start,stop,valid:true,result}
  }catch{return {start,stop,valid:false}}
}
export function readEmbeddedHdrScene(raw){
  const h=header(raw),scene=unpack(h,raw)
  if(!scene)return null
  const block=shadowBlock(raw,h)
  if(!block.valid)return scene
  try{
    const asset=assetFor(raw,h)
    const checked=checkedCalibration({version:3,id:asset.id,settings:{...scene.settings,...block.result.settings,
      hdriShadowResolution:block.result.resolution??block.result.settings.hdriShadowResolution??hdriShadowDefaults.hdriShadowResolution,id:asset.id}},asset)
    const {id,...settings}=checked.settings
    return {...scene,settings}
  }catch{return scene} // derived/optional extension must not break original defaults
}
export async function hdrPixelDigest(raw){
  const h=header(raw)
  const digest=await crypto.subtle.digest('SHA-256',raw.subarray(h.resolution))
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function verifiedEmbeddedLightProbe(raw){
  try{
    const block=shadowBlock(raw,header(raw)),probe=block.result?.probe
    if(block.valid&&validLightProbe(probe)&&/^[a-f0-9]{64}$/.test(probe.pixelDigest)&&probe.pixelDigest===await hdrPixelDigest(raw))
      return {version:probe.version,regions:probe.regions,ambient:probe.ambient}
  }catch{}
  return null
}
function embedShadowBlock(raw,settings,probe){
  const h=header(raw),existing=shadowBlock(raw,h)
  // An invalid block is not trusted or silently overwritten.
  if(existing.start>=0&&!existing.valid)throw Error('Invalid embedded HDR shadow metadata.')
  const oldProbe=existing.result?.probe
  probe=probe??oldProbe
  // Always record the selected quality, even if it is the current default.
  // Portable HDRs must not change quality when opened by a version with a
  // different default (older versions of this extension default to Off).
  // Keep resolution outside the legacy settings object so older shadow
  // readers can still restore quality, strength, softness and the probe.
  const {hdriShadowResolution,...legacySettings}=settings
  const payload={version:1,settings:legacySettings,resolution:hdriShadowResolution,...(validLightProbe(probe)&&/^[a-f0-9]{64}$/.test(probe.pixelDigest)?{probe}:{})}
  const bytes=encoder.encode(JSON.stringify(payload))
  if(bytes.length>limit)throw Error('Embedded shadow metadata exceeds 16 KiB.')
  const b64=btoa(String.fromCharCode(...bytes))
  const lines=[shadowPrefix+'BEGIN',...b64.match(/.{1,96}/g).map(part=>shadowPrefix+'DATA '+part),shadowPrefix+'END']
  const data=encoder.encode(lines.join(h.newline)+h.newline)
  const start=existing.start<0?h.insert:existing.start,stop=existing.stop<0?start:existing.stop
  if(h.insert+data.length-(stop-start)>=headerLimit||raw.length+data.length-(stop-start)>backgroundLimit)
    throw Error('Embedded shadow metadata exceeds the supported HDR size.')
  const out=new Uint8Array(raw.length+data.length-(stop-start))
  out.set(raw.subarray(0,start));out.set(data,start);out.set(raw.subarray(stop),start+data.length)
  return out
}
// Convert an embedded record to a local, exact-content-ID calibration only
// after the asset itself has been imported and its hash calculated.
export function embeddedCalibration(scene,asset){
  if(!scene)return null
  if(asset.format!=='hdr'||scene.version!==1)throw error()
  return checkedCalibration({...scene,version:3,id:asset.id,settings:{...scene.settings,id:asset.id}},asset)
}
export function embedHdrScene(raw,asset,record,probe){
  const h=header(raw)
  // Reject damaged existing metadata rather than silently overwriting it.
  unpack(h,raw)
  if(asset.format!=='hdr'||asset.size!==raw.length||asset.width!==h.width||asset.height!==h.height)throw Error('HDR attachment does not match the original file.')
  const valid=checkedCalibration(record,asset),{id,...settings}=valid.settings
  const shadowSettings=Object.fromEntries(Object.keys(hdriShadowDefaults).map(k=>[k,settings[k]]))
  for(const key of Object.keys(hdriShadowDefaults))delete settings[key]
  // The old wire field remains only for legacy calibration compatibility.
  const scene={version:1,settings,...(valid.fov===undefined?{}:{fov:valid.fov}),
    ...(valid.metadata===undefined?{}:{metadata:valid.metadata})}
  const bytes=encoder.encode(JSON.stringify(scene))
  if(bytes.length>limit)throw Error('Embedded scene metadata exceeds 16 KiB.')
  const b64=btoa(String.fromCharCode(...bytes))
  const lines=[begin,...b64.match(/.{1,96}/g).map(part=>data+part),end]
  const block=encoder.encode(lines.join(h.newline)+h.newline)
  const start=h.first===-1?h.insert:h.first,stop=h.last===-1?start:h.last
  if(h.insert+block.length-(stop-start)>=headerLimit||raw.length+block.length-(stop-start)>backgroundLimit)
    throw Error('Calibrated HDR exceeds the supported file or header size.')
  const out=new Uint8Array(raw.length+block.length-(stop-start))
  out.set(raw.subarray(0,start));out.set(block,start);out.set(raw.subarray(stop),start+block.length)
  return embedShadowBlock(out,shadowSettings,probe)
}
