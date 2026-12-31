// Experimental uniform pressure preview. This is a bounded, quasi-static
// displacement field, not a calibrated tissue constitutive model or FEA.
// The regional tissue envelope and displacements are in metres.
import {zone} from './contact.js'
import {finishPatch,reconstruct} from './refine.js'
import {normals} from '../math/mesh.js'

export const maxExternalPressurePsi=20
export const pascalsPerPsi=6894.757293168
const maxTravel=.025,clearancePadding=.0005
// Illustrative bounds on effective tissue thickness, not anatomy
// measurements or actual clearance to bones.
const thickness={torso:.075,legs:.055,arms:.040,feet:.020,hands:.014,head:.012,neck:.026}
const stiffness={torso:1,legs:1,arms:1,feet:.8,hands:.8,head:.55,neck:.8}
const groups=Object.keys(thickness)
const materialGroup=name=>name==='head'?'head':/^neck/.test(name)?'neck':/^ankle/.test(name)?'feet':zone(name??'')
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
export const sanitizePsi=value=>Number.isFinite(value)?clamp(value,0,maxExternalPressurePsi):0

// Keep the original pose for redraws and consumers of the unmodified skin.
const pressureSource=Symbol('external pressure source')
export function withoutExternalPressure(frame){
  const source=frame?.[pressureSource]
  if(!source)return frame
  // Playback adds these flags after the live solve. Preserve them when a
  // garment or groom reads the pose, and when redrawing a paused frame.
  const {hairPlayback,routinePreview,weightOnly}=frame
  if(hairPlayback===source.hairPlayback&&routinePreview===source.routinePreview&&weightOnly===source.weightOnly)return source
  return {...source,hairPlayback,routinePreview,weightOnly}
}

/** Preview-only post-pose deformation, valid for live or decoded meshes.
 * Bind once per skin; blend all regional influences without modifying the
 * solver, cached animation or authored arrays.
 */
export function createExternalPressurePreview(body,model){
  const n=body.anchor.length/3,baseEnvelope=new Float32Array(n)
  // Use all sparse influences, rather than a dominant bone that creates
  // abrupt transitions at the shoulder, wrist, or neck.
  const mixture=new Float32Array(n*groups.length)
  const names=body.jointNames,skin=model.skin??body
  for(let i=0;i<n;i++){
    let total=0
    if(skin.offsets?.length===n+1)for(let k=skin.offsets[i];k<skin.offsets[i+1];k++){
      const group=materialGroup(names[skin.jointIds[k]]),w=skin.weights[k]
      if(!(w>0))continue
      mixture[i*groups.length+groups.indexOf(group)]+=w;total+=w
    }
    if(total<=0)mixture[i*groups.length]=1
    else for(let g=0;g<groups.length;g++)mixture[i*groups.length+g]/=total
    for(let g=0;g<groups.length;g++)baseEnvelope[i]+=mixture[i*groups.length+g]*thickness[groups[g]]
  }
  // Cache only material-space quantities. The pose and the decoder's
  // normals change each tick, even when the frame object is reused.
  let lastPsi,lastFactors,lastParents,response,envelope,soft
  function bindResponse(psi,factors,patch){
    if(lastPsi===psi&&lastParents===patch?.parents&&factors.every((v,i)=>v===lastFactors[i]))return
    lastPsi=psi;lastFactors=factors;lastParents=patch?.parents
    const count=patch?.count??n
    if(response?.length!==count)response=new Float32Array(count)
    const pa=psi*pascalsPerPsi,nominal=.55*pa/(pa+50000)
    soft=false
    for(let i=0;i<n;i++){
      let sum=0
      for(let g=0;g<groups.length;g++)sum+=mixture[i*groups.length+g]*factors[g]
      response[i]=clamp(sum*nominal,0,.55);soft||=response[i]>0
    }
    if(!patch){envelope=baseEnvelope;return}
    if(envelope===baseEnvelope||envelope?.length!==count)envelope=new Float32Array(count)
    envelope.set(baseEnvelope)
    for(let i=n,j=0;i<count;i++,j+=2){
      const a=patch.parents[j],b=patch.parents[j+1]
      envelope[i]=(envelope[a]+envelope[b])*.5
      response[i]=(response[a]+response[b])*.5
    }
  }
  return function preview(input,value,softness){
    const source=withoutExternalPressure(input),psi=sanitizePsi(value)
    if(!psi||!source||source.positions?.length!==3*n||source.normals?.length!==3*n)return source
    const pa=psi*pascalsPerPsi
    const factors=groups.map(g=>Math.max(0,softness(g==='head'||g==='neck'?'torso':g)||0)*stiffness[g])
    const patch=source.refinement
    bindResponse(psi,factors,patch)
    const load={psi,kilopascals:pa*.001,samples:n,peak:0,mean:0}
    const result={...source,[pressureSource]:source,externalPressure:load}
    if(source.dynamics)result.dynamics={...source.dynamics,externalPressure:load}
    if(!soft)return result
    const p=(patch?.positions??source.positions).slice()
    const refined=patch&&{...patch,positions:p,normals:new Float32Array(p.length),weights:patch.weights.slice(),used:false}
    let g=patch?.normals??source.normals
    if(refined&&source.airToeAmount>0){
      // Foot inspection changes the coarse pose after the contact solve.
      // Carry the subdivision with it instead of restoring the planted leg.
      reconstruct(refined,source.positions,source.normals,patch.weights)
      g=refined.normals
    }
    let sum=0
    for(let i=0,k=0;i<response.length;i++,k+=3){
      const x=p[k],y=p[k+1],z=p[k+2],nx=g[k],ny=g[k+1],nz=g[k+2]
      const len=Math.sqrt(nx*nx+ny*ny+nz*nz),cap=envelope[i],strain=response[i]
      let depth=0
      if(strain>0&&cap>0&&Number.isFinite(x+y+z+len)&&len>1e-8){
        // A blended, illustrative tissue envelope, not real bone clearance.
        depth=Math.min(maxTravel,Math.max(0,cap-clearancePadding)*strain)
        p[k]-=depth*nx/len;p[k+1]-=depth*ny/len;p[k+2]-=depth*nz/len
      }
      if(i<n){sum+=depth;load.peak=Math.max(load.peak,depth)}
    }
    load.mean=n?sum/n:0
    if(patch){
      // Preserve the feathered normals at a moving contact boundary.
      // finishPatch writes its weights, so do not lend it the solver's.
      result.positions=p.subarray(0,3*n)
      result.normals=new Float32Array(3*n)
      finishPatch(refined,result)
    }else{
      result.positions=p;result.normals=normals(p,body.triangles)
    }
    return result
  }
}
