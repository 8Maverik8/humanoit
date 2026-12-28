import * as T from 'three'
import {mouthLight,apertureGLSL,oralLightGLSL} from './oral-aperture.js'
import {normals} from '../math/mesh.js'

// A project's own maps of the teeth, gums and tongue on the character's mouth
// mesh. One set for each four attachment ids. Figures own it through their
// attachments and live meshes use it: the images close when neither is left.
export const mouthMapNames=['color','roughness','specular','normal']
const sets=new Map()
const setKey=ids=>mouthMapNames.map(name=>ids[name]).join()

function texture(image,srgb){
  const map=new T.Texture(image)
  // flipY has no effect on an ImageBitmap: the mesh counts its rows from the top.
  map.flipY=false
  map.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
  map.anisotropy=8
  map.needsUpdate=true
  return map
}
// Counts an owner or a user of a set and returns its release, which acts once.
function hold(set,kind){
  set[kind]++
  let held=true
  return ()=>{
    if(!held)return
    held=false
    set[kind]--
    if(set.owners||set.users)return
    sets.delete(set.key)
    for(const name of mouthMapNames){set.textures[name].dispose();set.images[name].close()}
  }
}
// Takes over the four images and returns the release of this owner.
export function holdMouthMaps(ids,images){
  const key=setKey(ids)
  let set=sets.get(key)
  if(set)for(const name of mouthMapNames)images[name].close()
  else{
    const textures=Object.fromEntries(mouthMapNames.map(name=>[name,texture(images[name],name==='color')]))
    sets.set(key,set={key,images,textures,owners:0,users:0})
  }
  return hold(set,'owners')
}
// The loaded set that a look selects, or null for the generated mouth.
export function lookMouthMaps(look){
  const saved=look?.mouthMaps
  if(look?.textureOverrides!==true||saved?.enabled!==true)return null
  if(!mouthMapNames.every(name=>/^[0-9a-f]{64}$/.test(saved.ids?.[name])))return null
  const set=sets.get(setKey(saved.ids))
  return set?.owners?set:null
}

// A lamp's shadow map and oralLight see the same lips: per lamp the darker of
// the two applies, not their product. A lamp without a shadow leaves 1.
function mouthLights(){
  return 'float lampShadow=1.;\n'+T.ShaderChunk.lights_fragment_begin
    .replace(/directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? .*? : 1\.0;)/g,'lampShadow=$1')
    .replaceAll('RE_Direct( directLight,',
      'directLight.color*=min(lampShadow,oralLight(directLight.direction)); lampShadow=1.; RE_Direct( directLight,')
}

function mouthMaterial({color,roughness,specular,normal},lamp){
  const mat=new T.MeshPhysicalMaterial({name:'Native teeth maps',side:T.DoubleSide,ior:1.5,metalness:0,
    map:color,roughness:1,roughnessMap:roughness,specularIntensity:1,specularIntensityMap:specular,normalMap:normal})
  mat.onBeforeCompile=p=>{
    Object.assign(p.uniforms,lamp.uniforms)
    p.vertexShader='uniform vec3 lipCentre; varying vec3 localMouth;\n'+p.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nlocalMouth=position-lipCentre;')
    p.fragmentShader=`
      uniform mat4 modelViewMatrix;
      uniform vec2 opening;
      varying vec3 localMouth;
      ${apertureGLSL}
      ${oralLightGLSL}
    `+p.fragmentShader
      .replace('#include <lights_fragment_begin>',mouthLights())
      // The room light fades behind the lips as on the generated crowns.
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        reflectedLight.indirectDiffuse*=mix(.287,.80,smoothstep(-.046,-.002,localMouth.z));
        reflectedLight.indirectSpecular*=mix(.25,.80,1.-smoothstep(.003,.034,-localMouth.z));`)
  }
  return mat
}

// The posed points of the character's mouth, with its own UVs and triangles.
export function nativeMouth(group,head,mirrorVertex,set){
  const release=hold(set,'users')
  const {teeth,toothUV}=head.layout
  const g=new T.BufferGeometry()
  g.setIndex(new T.BufferAttribute(teeth,1))
  const points=()=>new T.BufferAttribute(new Float32Array(toothUV.length/2*3),3).setUsage(T.DynamicDrawUsage)
  const position=points(),normal=points()
  g.setAttribute('position',position)
  g.setAttribute('normal',normal)
  g.setAttribute('uv',new T.BufferAttribute(toothUV.map((v,i)=>i%2?1-v:v),2))
  const lamp=mouthLight(mirrorVertex)
  const mesh=new T.Mesh(g,mouthMaterial(set.textures,lamp))
  mesh.name='Teeth'
  mesh.receiveShadow=true
  // GLB and OBJ exports refuse a mesh with this mark.
  mesh.userData.nativeMouth=true
  group.add(mesh)
  let previous
  return {
    update(current){
      lamp.update(current.anchor,true)
      if(previous===current.teeth)return
      previous=current.teeth
      position.array.set(previous)
      normals(position.array,teeth,normal.array)
      position.needsUpdate=normal.needsUpdate=true
      g.computeBoundingSphere()
    },
    dispose(){mesh.removeFromParent();g.dispose();mesh.material.dispose();release()}
  }
}
