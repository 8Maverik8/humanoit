// Reads an OutfitClothing package into one garment, its skeleton, the body it was
// made on with the head preview, the maps of its material and where it came from.
// Nothing is fitted or applied to a scene. Everything is found from the main
// asset through package references, and read as stored: centimetres, Unreal's
// left-handed axes with z up, UV origin at the top left, triangles in their
// stored winding.
import {readPackage,readProperties,readRecords,readPayload,readWired,objectPath} from './uasset.js'
import {readCompressed} from './compressed.js'
import {textureInfo,checkTexture,readSharedTexture} from './texture.js'
import {itemPath} from './groom-look.js'
import {resolveInstance,assetName} from './material.js'
import {createBaker,srgbByte,linearByte,bakeLimits} from './material-bake.js'

export const clothingLimits={vertices:40000,triangles:80000,influences:12,joints:1024,
  bodyVertices:100000,bodyTriangles:200000,mesh:128*2**20,
  // Unpacked bytes of the textures which are read for one item of clothing.
  pixels:512*2**20}
// The vertices of a MetaHuman body come first, the parts of the head after them.
export const bodyVertexCount=30455

const maxText=200,maxRows=100,maxNumbers=64,maxParents=8
// Rows kept free for the counts of what is left out.
const summaryRows=4
// A damaged file of these classes costs a map or a setting, not a mesh.
const optional=new Set(['Texture2D','Material','MaterialInstanceConstant'])
const check=(ok,label)=>{if(!ok)throw Error('Unsupported MetaHuman clothing · '+label)}
const short=v=>String(v).slice(0,maxText)
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
const leaf=path=>path.slice(path.lastIndexOf('/')+1,-'.uasset'.length)
const roles={baseColor:/^(base[ _]?colou?r|albedo|diffuse)$/i,normal:/^normal([ _]?map)?$/i,orm:/^orm$/i}
const isRole=name=>Object.values(roles).some(r=>r.test(name))

function cursor(a,pos=0){
  const v=new DataView(a.buffer,a.byteOffset,a.byteLength)
  const at=n=>{
    check(Number.isSafeInteger(n)&&n>=0&&pos+n<=a.length,'truncated data')
    pos+=n
    return pos-n
  }
  const i32=()=>v.getInt32(at(4),true)
  const count=(max,label)=>{const n=i32();check(n>=0&&n<=max,label);return n}
  return {v,at,i32,count,u32:()=>v.getUint32(at(4),true),f64:()=>v.getFloat64(at(8),true),
    get pos(){return pos},get left(){return a.length-pos},
    string(){
      const n=i32(),size=n<0?-2*n:n
      check(size<=2048,'string length')
      const p=at(size)
      return new TextDecoder(n<0?'utf-16le':'utf-8').decode(a.subarray(p,p+Math.max(0,size-(n<0?2:1))))
    }}
}

// Native data of a skeletal mesh after its properties: object id, strip flags,
// bounds, material slots and then the reference skeleton.
function readSkeleton(asset,item){
  const c=cursor(asset.a.subarray(0,item.offset+item.size),readProperties(asset,item).end)
  const name=()=>{
    const index=c.i32(),number=c.i32()
    check(index>=0&&index<asset.names.length&&number>=0,'name index')
    return asset.names[index]+(number?'_'+(number-1):'')
  }
  const flag=()=>{const x=c.i32();check(x===0||x===1,'skeletal mesh layout');return x}
  if(flag())c.at(16)
  c.at(2+56)
  for(let i=c.count(64,'material slots');i>0;i--){
    c.at(4+8)
    if(flag())c.at(8)
    c.at(4+4+16+4)
  }
  const count=c.count(clothingLimits.joints,'joint count')
  // A name, a parent and an empty string at least.
  check(count>0&&count*16<=c.left,'joint count')
  const seen=new Set()
  const joints=Array.from({length:count},(_,i)=>{
    const joint={name:name(),parent:c.i32()}
    c.string()
    check(i?joint.parent>=0&&joint.parent<i:joint.parent===-1,'joint parent')
    check(!seen.has(joint.name.toLowerCase()),'duplicate joint name')
    seen.add(joint.name.toLowerCase())
    return joint
  })
  check(c.i32()===count&&count*80<=c.left,'joint pose count')
  for(const joint of joints){
    const x=Array.from({length:10},c.f64)
    check(x.every(Number.isFinite)&&Math.abs(Math.hypot(...x.slice(0,4))-1)<1e-3,'joint pose')
    Object.assign(joint,{rotation:x.slice(0,4),translation:x.slice(4,7),scale:x.slice(7)})
  }
  return joints
}

// Bytes of one value by attribute type: vectors of 4, 3 and 2 floats, float,
// int, bool, name (a string, so no fixed size) and transform.
const sizes=[16,12,8,4,4,1,0,80]

// Walks a whole FMeshDescription. Only the places of the values are kept, so
// nothing is allocated for a count before it is known to fit in the data.
// counted: names are stored as their number of values, the number of strings
// which follow and those strings.
function walk(data,limits,counted){
  const c=cursor(data),elements=new Map()
  const most=Math.max(3*limits.triangles,limits.vertices)
  const values=(type,n)=>{
    const size=sizes[type]
    if(!size){
      check(c.i32()===n&&(counted||n<=c.left),'attribute count')
      const stored=counted?c.count(n,'attribute count'):n
      check(stored<=c.left,'attribute count')
      for(let i=0;i<stored;i++)c.string()
      return
    }
    // Names and transforms are written one by one, without the element size.
    if(type===7)check(c.i32()===n,'attribute count')
    else{
      check(c.i32()===size,'attribute element size')
      check(c.i32()===n,'attribute count')
    }
    return c.at(n*size)
  }
  for(let t=c.count(32,'element types');t>0;t--){
    const element=c.string(),channels=c.count(8,'element channels')
    check(!elements.has(element),'repeated element type')
    const list=[]
    elements.set(element,list)
    for(let channel=0;channel<channels;channel++){
      const bits=c.count(most,element+' count'),words=c.at(4*Math.ceil(bits/32))
      for(let i=0;i<bits;i+=32){
        const mask=bits-i<32?2**(bits-i)-1:0xffffffff
        check((c.v.getUint32(words+i/8,true)&mask)>>>0===mask,element+' with holes')
      }
      check(c.i32()===0,element+' with holes')
      const number=c.count(most,element+' count'),attributes=new Map()
      check(number===bits,element+' count')
      list.push({number,attributes})
      for(let a=c.count(64,'attributes');a>0;a--){
        const key=c.string().trim(),type=c.u32(),extent=c.count(64,'attribute extent')
        check(type<sizes.length,'attribute type')
        check(c.i32()===number,'attribute count')
        const out={type,extent,channels:[]}
        for(let k=c.count(8,'attribute channels');k>0;k--){
          if(extent){
            check(c.i32()===extent,'attribute extent')
            const n=number*extent
            out.channels.push({count:n,at:values(type,n)})
            continue
          }
          // Values of any length per element, in chunks of up to 256 elements.
          check(sizes[type]>0,'attribute layout')
          const chunks=c.count(Math.ceil(number/256),'attribute chunks'),parts=[]
          let elementsSeen=0
          for(let i=0;i<chunks;i++){
            const n=c.i32()
            check(n>=0&&n*sizes[type]<=c.left,'attribute count')
            const at=c.at(n*sizes[type]),size=c.count(256,'attribute chunk size')
            // Where each element starts, how many values it has and its room.
            parts.push({at,values:n,size,table:c.at(12*size)})
            elementsSeen+=size
          }
          check(elementsSeen===number&&c.i32()===number&&c.i32()===0,'attribute chunks')
          out.channels.push({parts})
        }
        // The default value and the flags. A single bool is written as 4 bytes.
        if(type===6)c.string()
        else c.at(type===5?4:sizes[type])
        c.at(4)
        check(!attributes.has(key),'repeated attribute')
        attributes.set(key,out)
      }
    }
  }
  check(!c.left,'bytes are left after the mesh')
  return {view:c.v,elements}
}

// Newer engines store the names with a second count. A mesh which is neither
// fails with the reason of the older layout.
function walkEither(data,limits){
  try{return walk(data,limits)}catch(error){
    try{return walk(data,limits,true)}catch{throw error}
  }
}

// garment: the UV and the one material are needed too.
function meshDescription(data,{vertices,triangles},garment){
  const {view,elements}=walkEither(data,{vertices,triangles})
  const element=name=>{
    const list=elements.get(name)
    check(list?.length===1,'mesh without '+name)
    return list[0]
  }
  const attribute=(of,name,type,extent)=>{
    const found=of.attributes.get(name)
    check(found&&found.type===type&&found.extent===extent&&found.channels.length>0,'mesh attribute '+name)
    return found.channels[0]
  }
  const ints=({at,count},below,label)=>Uint32Array.from({length:count},(_,i)=>{
    const x=view.getInt32(at+4*i,true)
    check(x>=0&&x<below,label)
    return x
  })
  const floats=({at},count)=>Float32Array.from({length:count},(_,i)=>{
    const x=view.getFloat32(at+4*i,true)
    check(Number.isFinite(x),'a value which is not a finite number')
    return x
  })
  const points=element('Vertices'),corners=element('VertexInstances'),faces=element('Triangles')
  check(points.number>0&&points.number<=vertices,'vertex count')
  check(faces.number>0&&faces.number<=triangles,'triangle count')
  const positions=floats(attribute(points,'Position',1,1),3*points.number)
  const vertexOf=ints(attribute(corners,'VertexIndex',4,1),points.number,'vertex index')
  const cornerOf=ints(attribute(faces,'VertexInstanceIndex',4,3),corners.number,'vertex instance index')
  const out={vertexCount:points.number,triangleCount:faces.number,positions,vertexOf,cornerOf}
  if(garment){
    check(element('PolygonGroups').number===1,'only one material is supported')
    // U may run beyond 0..1, so whoever draws the maps has to repeat them.
    out.uv=floats(attribute(corners,'TextureCoordinate',2,1),2*corners.number)
    out.furtherUvs=corners.attributes.get('TextureCoordinate').channels.length-1
    out.storedNormals=corners.attributes.has('Normal')
  }
  out.skin=skinWeights(view,points)
  return out
}

// Each value is a joint index in the high half and a 16 bit weight in the low.
function skinWeights(view,points){
  const found=points.attributes.get('SkinWeights')
  check(found&&found.type===4&&!found.extent&&found.channels.length>0,'mesh attribute SkinWeights')
  const lists=[]
  for(const {at,values,size,table} of found.channels[0].parts)for(let e=0;e<size;e++){
    const start=view.getInt32(table+4*e,true),count=view.getInt32(table+4*(size+e),true)
    check(count>0&&count<=clothingLimits.influences,'influence count')
    check(start>=0&&start+count<=values,'influence range')
    lists.push(Array.from({length:count},(_,k)=>view.getUint32(at+4*(start+k),true)))
  }
  return lists
}

function packSkin(lists,joints){
  const influences=lists.reduce((n,list)=>Math.max(n,list.length),0)
  const indices=new Uint16Array(lists.length*influences),weights=new Float32Array(lists.length*influences)
  lists.forEach((list,v)=>{
    const sum=list.reduce((n,x)=>n+(x&65535),0)
    check(sum>0,'a vertex without weight')
    list.forEach((x,k)=>{
      check(x>>>16<joints,'joint index')
      indices[v*influences+k]=x>>>16
      weights[v*influences+k]=(x&65535)/sum
    })
  })
  return {influences,indices,weights}
}

// One vertex for every pair of a mesh vertex and a UV.
function split({positions,uv,vertexOf,cornerOf}){
  const seen=new Map(),meshVertex=[],from=[]
  const triangles=cornerOf.map(corner=>{
    const vertex=vertexOf[corner],key=vertex+','+uv[2*corner]+','+uv[2*corner+1]
    let out=seen.get(key)
    if(out===undefined){
      seen.set(key,out=meshVertex.length)
      meshVertex.push(vertex);from.push(corner)
    }
    return out
  })
  return {triangles,meshVertex:Uint32Array.from(meshVertex),
    positions:Float32Array.from({length:3*meshVertex.length},(_,i)=>positions[3*meshVertex[i/3|0]+i%3]),
    uv:Float32Array.from({length:2*from.length},(_,i)=>uv[2*from[i>>1]+(i&1)])}
}

// The body, and what the same mesh has beyond it: the preview of the head. That
// is not only skin, so the fitting step must select the neck itself.
function bodyParts({vertexCount,positions,vertexOf,cornerOf,skin},skeleton){
  check(vertexCount>=bodyVertexCount,'the body mesh has fewer than '+bodyVertexCount+' vertices')
  const triangles=[],rest=[]
  for(let i=0;i<cornerOf.length;i+=3){
    const three=[0,1,2].map(k=>vertexOf[cornerOf[i+k]])
    const inside=three.filter(v=>v<bodyVertexCount).length
    check(inside===0||inside===3,'a body triangle joins the body to other parts')
    if(inside)triangles.push(...three)
    else rest.push(...three.map(v=>v-bodyVertexCount))
  }
  check(triangles.length,'the body mesh has no triangles')
  // The weights of the whole mesh have to be sound, only the body keeps them.
  packSkin(skin,skeleton.length)
  return {
    body:{positions:positions.slice(0,3*bodyVertexCount),triangles:Uint32Array.from(triangles),
      skin:packSkin(skin.slice(0,bodyVertexCount),skeleton.length),joints:skeleton.map(j=>j.name)},
    head:rest.length?{positions:positions.slice(3*bodyVertexCount),triangles:Uint32Array.from(rest)}:null
  }
}

const exportsOf=(asset,cls)=>asset.exports.filter(e=>e.cls===cls)
const referred=(asset,found,at)=>{
  const index=found.refs.get(at)
  return index===undefined?undefined:objectPath(asset,index)
}

// The files of an opened package by the paths which assets refer to. read is
// how an entry is taken from the package.
function packageFiles(pkg,{decompress,hash},read=entry=>pkg.read(entry)){
  const names=new Map(Array.from(pkg.files.keys(),name=>[name.toLowerCase(),name]))
  // The entry of an engine path, /Game/…/Name.Name, when the package has it.
  const locate=path=>{
    const at=String(path??'').split('.')[0].toLowerCase()
    return at.startsWith(pkg.folder)?names.get(at.slice(pkg.folder.length)+'.uasset'):undefined
  }
  const open=entry=>readPackage(read(entry))

  // Visits root and every package which it leads to. follow gets the classes of
  // the objects imported from a package and says whether to open it. Returns the
  // files which cannot be read and the classes imported from each file.
  function reach(root,visit,follow=()=>true){
    const queue=[root],visited=new Set(queue),damaged=new Map(),imported=new Map()
    for(let i=0;i<queue.length;i++){
      let asset
      try{asset=open(queue[i])}catch(e){damaged.set(queue[i],String(e?.message??e));continue}
      visit(queue[i],asset)
      const packages=[],here=new Map()
      for(const item of asset.importTable){
        if(item.outer===0){
          const entry=locate(item.name)
          if(entry)packages.push(entry)
          continue
        }
        let top=item
        // The limit ends a loop of outers.
        for(let n=0;top&&top.outer<0&&n<16;n++)top=asset.importTable[-1-top.outer]
        const entry=top?.outer===0?locate(top.name):undefined
        if(!entry)continue
        for(const map of [imported,here]){
          if(!map.has(entry))map.set(entry,new Set())
          map.get(entry).add(item.className)
        }
      }
      for(const entry of packages)if(!visited.has(entry)&&follow([...here.get(entry)??[]])){
        visited.add(entry)
        queue.push(entry)
      }
    }
    return {damaged,imported}
  }

  async function lod0(entry,limits,garment){
    const asset=open(entry)
    const meshes=exportsOf(asset,'SkeletalMesh')
    check(meshes.length===1,'expected one skeletal mesh in '+leaf(entry))
    const model=readProperties(asset,meshes[0]).values.SourceModels?.[0]
    const holders=exportsOf(asset,'SkeletalMeshDescriptionBulkData').filter(e=>e.name===model?.MeshDescriptionBulkData)
    check(holders.length===1,'no editable LOD0 mesh in '+leaf(entry))
    const [record]=readRecords(asset,holders[0],1).records
    check(record.size>0&&record.size<=clothingLimits.mesh,'mesh data size')
    const out=await readCompressed(readPayload(asset,record),decompress,record.size)
    check(out.data.length===record.size,'payload size mismatch')
    check(hex(out.rawHash.subarray(0,20))===record.id,'payload id mismatch')
    if(out.checked!==true){
      const digest=hash(out.data)
      check(out.rawHash.every((x,i)=>x===digest[i]),'the mesh does not match its checksum')
    }
    const mesh=meshDescription(out.data,limits,garment)
    check(mesh.vertexCount===model.VertexCount&&mesh.triangleCount===model.TriangleCount,'the mesh is not the one described')
    return {mesh,skeleton:readSkeleton(asset,meshes[0])}
  }

  return {read,locate,open,reach,lod0}
}

const garmentOf=(mesh,skeleton)=>({vertexCount:mesh.vertexCount,...split(mesh),skin:packSkin(mesh.skin,skeleton.length)})
const bodyLimits={vertices:clothingLimits.bodyVertices,triangles:clothingLimits.bodyTriangles}

// pkg: an opened package, see package.js. decompress: see compressed.js. hash
// is the checksum of the engine (BLAKE3). encode turns the RGBA pixels of one
// map into an image, and may tell its size, deviation and dropped alpha.
export async function readClothing(pkg,{decompress,hash,encode}){
  check(pkg.kind==='OutfitClothing','this is not an outfit clothing package')
  check(pkg.folder,'the location of the files is not determined')
  const report=[]
  let dropped=0
  const row=(part,read,use,source,reason,deviation)=>({part:short(part),read,use,
    ...source&&{source:short(source)},...reason&&{reason:short(reason)},...deviation&&{deviation:short(deviation)}})
  const add=(...fields)=>{
    if(report.length>=maxRows-summaryRows){dropped++;return false}
    report.push(row(...fields))
    return true
  }
  const {locate,open,reach,lod0}=packageFiles(pkg,{decompress,hash})

  const main=open(pkg.root)
  const outfits=exportsOf(main,'ChaosOutfitAsset')
  check(outfits.length===1,'expected one outfit, found '+outfits.length)
  const outfit=readProperties(main,outfits[0])
  const bodies=outfit.values.Bodies,materials=outfit.values.Materials
  check(Array.isArray(bodies)&&bodies.length===1,'expected one body mesh')
  check(Array.isArray(materials)&&materials.length===1,'expected one material')
  const bodyEntry=locate(referred(main,outfit,'Bodies[0]'))
  check(bodyEntry,'the body mesh is not in the package')

  // The garment is the only other skeletal mesh that the main asset leads to.
  const garments=[]
  // Damaged files are judged after the walk, when everything that imports them
  // is known.
  const {damaged,imported}=reach(pkg.root,(entry,asset)=>{
    if(entry!==bodyEntry&&exportsOf(asset,'SkeletalMesh').length)garments.push(entry)
  })
  check(garments.length===1,'expected one garment mesh, found '+garments.length)
  for(const entry of damaged.keys()){
    const classes=[...imported.get(entry)??[]]
    check(classes.length&&classes.every(cls=>optional.has(cls)),'a referenced file is damaged: '+short(leaf(entry)))
  }

  const {mesh,skeleton}=await lod0(garments[0],clothingLimits,true)
  const garment=garmentOf(mesh,skeleton)
  const onBody=await lod0(bodyEntry,bodyLimits)
  const {body,head}=bodyParts(onBody.mesh,onBody.skeleton)

  // The material and its parents. What an instance sets wins over its parent.
  // Names of parameters ignore case, as in Unreal. A value of null is one that
  // is set but unusable: it still hides the parent's.
  const scalars=new Map(),vectors=new Map(),textures=new Map(),nodes=[]
  const unreadRows=[],badValues=[]
  const leftOut={scalars:new Set(),vectors:new Set()}
  // Undefined until something decides it, null when it cannot be known.
  let twoSided
  let path=referred(main,outfit,'Materials[0].MaterialInterface')
  const parents=new Set()
  if(!path)add('material','absent','not-applied',pkg.root,'The outfit refers to no material.')
  while(path){
    const entry=locate(path)
    if(!entry){add('material','absent','not-applied',path,'The material is not in the package.');break}
    if(parents.has(entry)){add('material','unread','not-applied',entry,'The material parents form a loop.');break}
    if(parents.size===maxParents){
      add('material','unread','not-applied',entry,'The material has more than '+maxParents+' levels of parents.')
      break
    }
    parents.add(entry)
    try{
      const asset=open(entry),instances=exportsOf(asset,'MaterialInstanceConstant'),masters=exportsOf(asset,'Material')
      check(instances.length+masters.length===1,'expected one material in '+leaf(entry))
      const item=instances[0]??masters[0],found=readProperties(asset,item),{values}=found
      // Whether a property was stored but could not be read.
      const lost=pattern=>found.more>0||found.unread.some(u=>pattern.test(u.path))
      const keep=(map,key,value,usable)=>{
        if(typeof key!=='string')return
        const name=short(key),id=name.toLowerCase()
        if(map.has(id))return
        if(!usable)badValues.push([name,entry])
        if(map.size<maxNumbers)map.set(id,[name,usable?value:null])
        else leftOut[map===scalars?'scalars':'vectors'].add(id)
      }
      const number=(key,x)=>keep(scalars,key,x,Number.isFinite(x))
      const colour=(key,x)=>{
        const four=x&&[x.R,x.G,x.B,x.A]
        keep(vectors,key,four,!!four?.every(Number.isFinite))
      }
      const texture=(key,target)=>{
        if(typeof key!=='string'||!isRole(short(key)))return
        const id=short(key).toLowerCase()
        if(!textures.has(id))textures.set(id,target)
      }
      if(instances.length){
        for(const x of values.ScalarParameterValues??[])number(x.ParameterInfo?.Name,x.ParameterValue)
        for(const x of values.VectorParameterValues??[])colour(x.ParameterInfo?.Name,x.ParameterValue)
        ;(values.TextureParameterValues??[]).forEach((x,i)=>texture(x.ParameterInfo?.Name,
          referred(asset,found,'TextureParameterValues['+i+'].ParameterValue')))
        const over=values.BasePropertyOverrides
        if(twoSided===undefined){
          if(lost(/^BasePropertyOverrides($|\.(bOverride_)?TwoSided$)/))twoSided=null
          else if(over?.bOverride_TwoSided)twoSided=over.TwoSided===true
        }
        for(const {path:at,reason} of found.unread)if(/ParameterValues/.test(at))unreadRows.push([at,entry,reason])
        path=referred(asset,found,'Parent')
        if(!path)add('material','absent','not-applied',entry,'The material instance refers to no parent.')
        continue
      }
      if(twoSided===undefined)twoSided=lost(/^TwoSided$/)?null:values.TwoSided===true
      for(const node of asset.exports.filter(e=>e.cls.startsWith('MaterialExpression')&&e.cls!=='MaterialExpressionComment')){
        const own=readProperties(asset,node),key=own.values.ParameterName
        if(node.cls==='MaterialExpressionScalarParameter')
          // An absent default is zero, an unread one is not.
          number(key,own.more||own.unread.some(u=>u.path==='DefaultValue')?undefined:own.values.DefaultValue??0)
        else if(node.cls==='MaterialExpressionVectorParameter')colour(key,own.values.DefaultValue)
        else if(node.cls==='MaterialExpressionTextureSampleParameter2D'&&isRole(key))
          texture(key,referred(asset,own,'Texture'))
        else nodes.push({part:node.name,source:entry})
      }
      break
    }catch(e){add('material','unread','not-applied',entry,e.message);break}
  }

  async function map(role){
    const found=[...textures].filter(([key])=>roles[role].test(key))
    const targets=[...new Set(found.map(([,target])=>target))]
    if(!targets.length){add(role,'absent','not-applied','material','The material has no such map.');return null}
    if(targets.length>1){add(role,'unread','not-applied','material','Several textures claim this map.');return null}
    const entry=locate(targets[0])
    if(!entry){add(role,'absent','not-applied',targets[0]??'material','The texture is not in the package.');return null}
    let pixels=false
    try{
      const bytes=pkg.read(entry),asset=readPackage(bytes),name=leaf(entry)
      const item=asset.exports.find(e=>e.cls==='Texture2D')
      check(item,'no texture in '+name)
      const {values}=readProperties(asset,item)
      checkTexture(textureInfo(values))
      pixels=true
      const {width,height,srgb,changed,data}=await readSharedTexture(bytes,{name:item.name,decompress,hash})
      // Unreal normal maps point green down, unless the texture flips it. Here
      // green points up: the pixels are turned once, before they are stored.
      if(role==='normal'&&values.bFlipGreenChannel!==true)for(let i=1;i<data.length;i+=4)data[i]=255-data[i]
      const image=await encode({name,width,height,srgb,data})
      // The green direction of the normal map is told with the map.
      const ignored=changed.filter(k=>role!=='normal'||k!=='bFlipGreenChannel')
      add(role,'read','applied',entry,ignored.length?'Texture settings not applied: '+ignored.join(', '):undefined,
        [image?.alpha&&'alpha is not kept',image?.deviation].filter(Boolean).join('; '))
      return {name:short(name),width:image?.width??width,height:image?.height??height,sourceWidth:width,sourceHeight:height,
        colorSpace:srgb?'srgb':'linear',colorSpaceFrom:values.SRGB===undefined?'inferred':'read',
        ...role==='normal'&&{green:'up'},image}
    }catch(e){
      // Decoding and encoding work within checked bounds, so there a RangeError
      // is a lack of memory. It goes to the worker, which has its own message.
      if(pixels&&e instanceof RangeError)throw e
      add(role,'unread','not-applied',entry,e?.message??e)
      return null
    }
  }
  const maps={}
  for(const role of Object.keys(roles))maps[role]=await map(role)
  if(mesh.furtherUvs)add('uv channels','unread','not-applied',garments[0],mesh.furtherUvs+' further UV channels are not used.')
  if(mesh.storedNormals)add('normals','unread','not-applied',garments[0],'The stored normals are not used.')
  for(const [entry,reason] of damaged)add(leaf(entry),'unread','not-applied',entry,reason)
  for(const [at,entry,reason] of unreadRows)add(at,'unread','not-applied',entry,reason)
  for(const [name,entry] of badValues)add(name,'unread','not-applied',entry,'No finite value is stored for this parameter.')

  // Every entry counts, also the ones nothing refers to. One is read at a time.
  // One entry which cannot be read leaves the package without a hash.
  const contents=[]
  let whole=true
  for(const entry of [...pkg.files.keys()].sort()){
    let bytes
    try{bytes=pkg.read(entry)}catch{
      whole=false
      add(leaf(entry),'unread','not-applied',entry,'The entry cannot be read, so the package has no hash.')
      continue
    }
    contents.push([entry,hex(hash(bytes))])
  }

  let leftNodes=0
  for(const {part,source} of nodes)
    if(!add(part,'unread','not-applied',source,'This material node is not applied.'))leftNodes++
  // These go into the room which add() keeps free.
  const summary=(part,read,count,what)=>{if(count)report.push(row(part,read,'not-applied',undefined,count+what))}
  summary('scalars','read',leftOut.scalars.size,' more values are left out.')
  summary('vectors','read',leftOut.vectors.size,' more values are left out.')
  summary('material nodes','unread',leftNodes,' more material nodes are not applied.')
  summary('report','unread',dropped-leftNodes,' more rows are left out.')

  const values=map=>Object.fromEntries([...map.values()].filter(([,value])=>value!==null))
  return {
    // That the body faces +y is the MetaHuman convention, not read from the file.
    name:short(pkg.name),units:'cm',axes:'Unreal: left-handed, z up; by convention, not read, the body faces +y',
    uvOrigin:'top-left',garment,skeleton,body,head,maps,
    material:{twoSided:twoSided??null,scalars:values(scalars),vectors:values(vectors)},
    report,
    origin:{format:'mhpkg',name:short(pkg.name),engineVersion:short(pkg.engineVersion),
      packageHash:whole?hex(hash(new TextEncoder().encode(JSON.stringify(contents)))):null}
  }
}

// The wardrobe items which a character package selects and carries itself.

// A reason why an item or a part of it is not read.
const need=(ok,reason)=>{if(!ok)throw Error(reason)}
const memory='Not enough memory to read this item.'
const maxExplanations=3,maxSource=300,neutralGrey=128
// Properties of an expression which do not change what it computes.
const decorative=/^(Preview|PreviewValue|Outputs|Desc|Caption|Slider\w*|\w*Editor[XY])\b/

// The parents of a material, nearest first: the textures which parameters name,
// without a _Tex ending, and whether it draws both sides.
function materialChain({locate,open},path){
  const textures=new Map(),seen=new Set()
  let twoSided,master
  const add=(name,target)=>{
    if(typeof name!=='string'||!target)return
    const key=name.toLowerCase()
    if(!textures.has(key))textures.set(key,{role:name.replace(/[ _]?tex$/i,''),target})
  }
  for(let at=path;at;){
    const entry=locate(at)
    need(entry,'The material is not in the package.')
    need(!seen.has(entry)&&seen.size<maxParents,'The material parents form a loop or are too deep.')
    seen.add(entry)
    const asset=open(entry),instances=exportsOf(asset,'MaterialInstanceConstant'),masters=exportsOf(asset,'Material')
    need(instances.length+masters.length===1,'Expected one material in '+leaf(entry)+'.')
    const found=readProperties(asset,instances[0]??masters[0]),{values}=found
    if(masters.length){
      twoSided??=values.TwoSided===true
      for(const e of asset.exports.filter(e=>/^MaterialExpressionTexture\w*Parameter/.test(e.cls))){
        const own=readProperties(asset,e)
        add(own.values.ParameterName,referred(asset,own,'Texture'))
      }
      master={entry,asset,item:masters[0],values}
      break
    }
    ;(values.TextureParameterValues??[]).forEach((x,i)=>add(x.ParameterInfo?.Name,
      referred(asset,found,'TextureParameterValues['+i+'].ParameterValue')))
    if(values.BasePropertyOverrides?.bOverride_TwoSided)twoSided??=values.BasePropertyOverrides.TwoSided===true
    at=referred(asset,found,'Parent')
  }
  return {textures,twoSided:twoSided??null,master}
}

// The expressions of the master material and of the functions it calls, see
// createBaker.
function materialGraphs({locate,open}){
  const graphs=new Map()
  function graphOf(entry){
    let out=graphs.get(entry)
    if(out)return out
    const asset=open(entry),nodes=new Map()
    const node=k=>{
      if(nodes.has(k))return nodes.get(k)
      const item=asset.exports[k-1]
      if(!item?.cls.startsWith('MaterialExpression'))return
      const found=readWired(asset,item)
      need(!found.more&&found.unread.every(u=>decorative.test(u.path)),'A value of an expression was not read.')
      const made={cls:item.cls,values:found.values,path:at=>referred(asset,found,at)}
      nodes.set(k,made)
      return made
    }
    const outputs=asset.exports.flatMap((e,i)=>e.cls==='MaterialExpressionFunctionOutput'?[i+1]:[])
    graphs.set(entry,out={asset,node,outputs,call:caller=>{
      const called=locate(caller.path('MaterialFunction'))
      return called&&graphOf(called)
    }})
    return out
  }
  return graphOf
}

// The wires of the four baked outputs. What cannot be read is an Error.
function materialOutputs({asset,values}){
  need(values.bUseMaterialAttributes!==true,'The material combines its outputs in one, which is not read.')
  const holder=exportsOf(asset,'MaterialEditorOnlyData')[0]??exportsOf(asset,'Material')[0]
  const found=readWired(asset,holder)
  return name=>{
    need(!found.unread.some(u=>u.path===name)&&!found.more,'The connection of this output was not read.')
    return found.values[name]
  }
}

const rgbaOf=(width,height,pixel)=>{
  const data=new Uint8Array(width*height*4).fill(255)
  for(let y=0,o=0;y<height;y++)for(let x=0;x<width;x++,o+=4)pixel(data,o,x,y)
  return data
}
// One channel of a texture as a byte, G8 standing for all of red, green and blue.
const texel=({data,channels,depth},p,k)=>{
  const x=channels===1?k<3?data[p]:depth===16?65535:255:data[p*channels+k]
  return depth===16?Math.round(x/257):x
}

// The maps of one material: each output is baked from the graph and, where that
// fails, taken from a texture named for it or left neutral.
async function characterMaps(files,path,{fatal,take,encode}){
  const {locate,read}=files,explanations=[]
  const explain=(part,reason,fields={read:'unread',use:'not-applied'})=>
    explanations.push({part,...fields,reason:short(reason)})
  const attempt=async(part,run)=>{
    try{return await run()}
    catch(e){
      fatal(e)
      explain(part,e?.message??e)
    }
  }
  // The texture settings which are not applied, by texture.
  const changed=new Map()
  const load=async at=>{
    const entry=locate(at)
    need(entry,'A texture of the material is not in the package.')
    const out=await take(entry)
    changed.set(at,out.changed)
    return out
  }
  const chain=await attempt('outfit material',()=>{
    need(path,'The outfit refers to no material.')
    return materialChain(files,path)
  })
  const textures=[...chain?.textures.values()??[]]
  const scalars=new Map(),vectors=new Map()

  let baker,output
  if(chain)await attempt('outfit material',async()=>{
    need(chain.master,'The material has no master.')
    const found=await resolveInstance(assetName(path)??path,file=>{
      const entry=locate(file)
      return entry&&read(entry)
    })
    // Kept for the result: the values which the outputs ask for.
    const lookup=(kind,map)=>name=>{
      const out=found[kind](name)
      if(out&&map)map.set(name,kind==='scalar'?out.value:[out.value.R,out.value.G,out.value.B,out.value.A])
      return out
    }
    const graphOf=materialGraphs(files)
    output=materialOutputs(chain.master)
    baker=createBaker({graph:graphOf(chain.master.entry),load,parameters:{
      scalar:lookup('scalar',scalars),vector:lookup('vector',vectors),
      switch:lookup('switch'),texture:lookup('texture'),peek:lookup('scalar')}})
  })

  // The one texture which parameters of this role name.
  const named=role=>{
    const targets=[...new Set(textures.filter(t=>roles[role].test(t.role)).map(t=>t.target))]
    need(targets.length,'The material has no such map.')
    need(targets.length===1,'Several textures claim this map.')
    return targets[0]
  }
  const image=baker?.image??load

  const notes=new Set()
  async function map(name,width,height,data,fields){
    const image=await encode({name,width,height,srgb:fields.colorSpace==='srgb',data})
    if(image?.deviation)notes.add('A map is '+image.deviation+'.')
    return {name:short(name),width:image?.width??width,height:image?.height??height,sourceWidth:width,sourceHeight:height,
      ...fields,image}
  }
  const baseName=path?path.slice(path.lastIndexOf('.')+1):'material'
  const bake=async(wire,options)=>{
    const out=await baker.bake(wire,options)
    for(const reason of out.notes)notes.add(reason)
    return out.data
  }

  async function baseColor(){
    const made=baker&&await attempt('outfit colour',async()=>{
      const wire=output('BaseColor'),side=await baker.size([wire],notes)
      const rgb=await bake(wire,{side,channels:3,encode:srgbByte})
      return map(baseName+'_BaseColor',side,side,rgbaOf(side,side,(data,o)=>data.set(rgb.subarray(o/4*3,o/4*3+3),o)),
        {colorSpace:'srgb',colorSpaceFrom:'inferred'})
    })
    if(made)return made
    const own=await attempt('outfit colour',async()=>{
      const pixels=await image(named('baseColor'))
      // A grey or linear texture under such a name is a mask, not a colour.
      need(pixels.channels>=3&&pixels.srgb,'The texture named for the colour is not a colour map.')
      const {width,height}=pixels
      return map(baseName+'_BaseColor',width,height,rgbaOf(width,height,(data,o)=>{
        for(let k=0;k<3;k++)data[o+k]=texel(pixels,o/4,k)
      }),{colorSpace:'srgb',colorSpaceFrom:'read'})
    })
    if(own)return own
    const side=bakeLimits.constantSize
    // The first note of the item: the others may be cut.
    explain('outfit colour','A neutral grey stands for the colour.',{read:'unread',use:'replaced',first:true})
    return map(baseName+'_Neutral',side,side,rgbaOf(side,side,(data,o)=>data.fill(neutralGrey,o,o+3)),
      {colorSpace:'srgb',colorSpaceFrom:'inferred'})
  }

  // Red is occlusion, green roughness and blue metalness. unset is what the
  // engine takes for an output which is not connected.
  async function orm(){
    const outputs=[['AmbientOcclusion',1,'outfit occlusion'],['Roughness',.5,'outfit roughness'],
      ['Metallic',0,'outfit metalness']]
    let made=bakeLimits.constantSize,pixels
    // An output which cannot be read does not count for the size, its own
    // attempt below says why.
    if(baker)made=await baker.size(outputs.flatMap(([name])=>{
      try{return [output(name)]}catch{return []}
    }),notes)
    const baked=[]
    for(const [name,unset,part] of outputs)baked.push(baker&&await attempt(part,
      ()=>bake(output(name),{side:made,channels:1,encode:linearByte,unset})))
    if(baked.some(x=>!x))pixels=await attempt('outfit ORM map',()=>image(named('orm')))
    if(!pixels&&baked.every(x=>!x))return null
    // The texture which fills in keeps its own size beside smaller bakes.
    let side=baked.some(x=>x)?made:0
    if(pixels){
      const own=Math.max(pixels.width,pixels.height)
      if(own>bakeLimits.size)notes.add('Maps above '+bakeLimits.size+' pixels are reduced.')
      side=Math.max(side,Math.min(bakeLimits.size,own))
    }
    const at=(x,y,width,height)=>Math.floor((y+.5)*height/side)*width+Math.floor((x+.5)*width/side)
    const data=rgbaOf(side,side,(data,o,x,y)=>{
      const p=pixels&&at(x,y,pixels.width,pixels.height),q=at(x,y,made,made)
      for(let k=0;k<3;k++)data[o+k]=baked[k]?baked[k][q]:pixels?texel(pixels,p,k):linearByte(outputs[k][1])
    })
    return map(baseName+'_ORM',side,side,data,{colorSpace:'linear',colorSpaceFrom:'inferred'})
  }

  // The normal map is not baked: it is the one normal texture which the output
  // reads as it is. Detail which is repeated over it is left out.
  async function normal(){
    return await attempt('outfit normal',async()=>{
      let target
      // Why a normal texture cannot be read at its coordinates, by texture.
      const unusable=new Map()
      if(baker)await attempt('outfit normal',async()=>{
        const plain=new Set()
        let details=false
        await baker.samples(output('Normal'),async(scope,node)=>{
          if(node.values.SamplerType!=='SAMPLERTYPE_Normal')return
          const where=await baker.coordinates(scope,node).catch(e=>{
            fatal(e)
            unusable.set(baker.pathOf(node),e.message)
          })
          if(where==='plain')plain.add(baker.pathOf(node))
          else details=true
        })
        if(plain.size===1)[target]=plain
        if(target&&details)explain('outfit normal detail','Repeated detail normals are not applied.')
      })
      if(!target){
        target=named('normal')
        need(!unusable.has(target),unusable.get(target))
      }
      const pixels=await image(target)
      const {width,height,channels}=pixels
      need(channels>=3,'The normal texture has too few channels.')
      // Unreal normal maps point green down, unless the texture flips it.
      const flip=!pixels.changed.includes('bFlipGreenChannel')
      // That setting is applied here, so it is not named as left out.
      changed.set(target,pixels.changed.filter(k=>k!=='bFlipGreenChannel'))
      const data=rgbaOf(width,height,(data,o)=>{
        for(let k=0;k<3;k++)data[o+k]=texel(pixels,o/4,k)
        if(flip)data[o+1]=255-data[o+1]
      })
      return map(baseName+'_Normal',width,height,data,{colorSpace:'linear',colorSpaceFrom:'read',green:'up'})
    })??null
  }

  const maps={baseColor:await baseColor(),normal:await normal(),orm:await orm()}
  for(const reason of notes)explain('outfit material',reason,{read:'read',use:'applied'})
  const settings=[...new Set([...changed.values()].flat())]
  if(settings.length)explain('outfit texture settings','Texture settings not applied: '+settings.join(', ')+'.',
    {read:'read',use:'applied'})
  return {maps,explanations,material:{twoSided:chain?.twoSided??null,
    scalars:Object.fromEntries(scalars),vectors:Object.fromEntries(vectors)}}
}

// The map of the body skin which the garment hides, as its author painted it:
// stored values, one channel. Null when the item has none.
async function hiddenFaces({locate},wardrobe,{fatal,take},explain){
  try{
    const [holder]=exportsOf(wardrobe,'MetaHumanOutfitEditorPipeline')
    const found=holder&&readProperties(wardrobe,holder)
    const path=found&&referred(wardrobe,found,'BodyHiddenFaceMapTexture.Texture')
    if(!path)return null
    const entry=locate(path)
    need(entry,'The hidden skin map is not in the package.')
    const {width,height,channels,depth,data}=await take(entry)
    need(depth===8,'The hidden skin map has an unexpected format.')
    const out=new Uint8Array(width*height)
    for(let i=0;i<out.length;i++)out[i]=data[i*channels]
    return {width,height,data:out}
  }catch(e){
    fatal(e)
    explain('outfit hidden skin',e?.message??e)
    return null
  }
}

// fatal(error) throws what ends the whole item instead of one part of it.
async function wardrobeItem(pkg,item,{decompress,hash,encode,fatal}){
  // Every entry which is taken for this item.
  const used=new Set()
  const files=packageFiles(pkg,{decompress,hash},entry=>{used.add(entry);return pkg.read(entry)})
  const {locate,open,read,reach,lod0}=files
  // The pixels of one texture file, within the budget of the item. The size is
  // the one the file lists for its payloads, which nothing unpacks beyond.
  let unpacked=0
  const take=async entry=>{
    const bytes=read(entry)
    // A file which is refused takes nothing from the budget.
    let size=0
    for(const {rawSize} of readPackage(bytes).trailer.values()){
      need(rawSize>=0,'A texture file lists a negative size.')
      size+=rawSize
    }
    need(unpacked+size<=clothingLimits.pixels,'The textures of this item are above '+Math.round(clothingLimits.pixels/2**20)+' MiB.')
    unpacked+=size
    return readSharedTexture(bytes,{name:leaf(entry),decompress,hash})
  }
  const entry=locate(item)
  need(entry,'The file is not in the package.')
  const wardrobe=open(entry),items=exportsOf(wardrobe,'MetaHumanWardrobeItem')
  need(items.length===1,'This is not a wardrobe item.')
  const outfitEntry=locate(itemPath(readProperties(wardrobe,items[0]).values.PrincipalAsset))
  need(outfitEntry,'The outfit of this item is not in the package.')
  const main=open(outfitEntry),outfits=exportsOf(main,'ChaosOutfitAsset')
  need(outfits.length===1,'Only outfit items are read.')
  const outfit=readProperties(main,outfits[0])

  const meshes=[],bodies=[]
  const {damaged,imported}=reach(outfitEntry,(entry,asset)=>{
    if(exportsOf(asset,'SkeletalMesh').length)
      (exportsOf(asset,'ChaosOutfitAssetBodyUserData').length?bodies:meshes).push(entry)
  },classes=>!classes.length||!classes.every(cls=>optional.has(cls)))
  // A second mesh may hide in a file which cannot be read.
  for(const entry of damaged.keys()){
    const classes=[...imported.get(entry)??[]]
    need(classes.length&&classes.every(cls=>optional.has(cls)),'A referenced file is damaged: '+leaf(entry)+'.')
  }
  // The outfit may name its body; otherwise only the body's own data tells it.
  const namedBody=locate(referred(main,outfit,'Bodies[0]'))
  const garments=meshes.filter(entry=>entry!==namedBody)
  need(garments.length===1,'Expected one garment mesh, found '+garments.length+'.')
  const bodyEntry=namedBody??(bodies.length===1?bodies[0]:undefined)

  const explanations=[]
  const explain=(part,reason)=>explanations.push({part,read:'unread',use:'not-applied',reason:short(reason)})
  const {mesh,skeleton}=await lod0(garments[0],clothingLimits,true)
  const garment=garmentOf(mesh,skeleton)
  let body=null,head=null
  if(bodyEntry)try{
    const onBody=await lod0(bodyEntry,bodyLimits)
    ;({body,head}=bodyParts(onBody.mesh,onBody.skeleton))
  }catch(e){
    fatal(e)
    explain('outfit body',e?.message??e)
  }
  const bodyMask=await hiddenFaces(files,wardrobe,{fatal,take},explain)
  const materials=outfit.values.Materials
  const made=await characterMaps(files,Array.isArray(materials)&&materials.length===1?
    referred(main,outfit,'Materials[0].MaterialInterface'):undefined,{fatal,take,encode})

  const name=short(leaf(entry).replace(/^WI_/i,''))
  // The source is cut as the rows of the character are, so that both match.
  const source=item.slice(0,maxSource)
  const all=[...explanations,...made.explanations].sort((a,b)=>!!b.first-!!a.first)
  const shown=all.length>maxExplanations?[...all.slice(0,maxExplanations-1),{part:'outfit notes',read:'read',
    use:'not-applied',reason:(all.length-maxExplanations+1)+' more notes are left out.'}]:all
  const report=[{part:'outfit',read:'read',use:'applied',source,reason:'Mesh, weights and maps are read from the package.'},
    ...shown.map(({first,...row})=>({...row,source}))]
  return {used:[...used],clothing:{
    name,units:'cm',axes:'Unreal: left-handed, z up; by convention, not read, the body faces +y',
    uvOrigin:'top-left',garment,skeleton,body,head,bodyMask,maps:made.maps,material:made.material,report,
    origin:{format:'mhpkg',name:short(pkg.name),engineVersion:short(pkg.engineVersion),packageHash:null}
  }}
}

// pkg: an opened character package. items: [{slot,item}], item being the object
// path of a wardrobe item; one which has a reason already is not read. Returns
// one entry for each, {item,slot,used,clothing} or {item,slot,reason}: an item
// which cannot be read costs that item only.
// used names the entries taken for it. clothing is what readClothing returns,
// with bodyMask; its body and head are null when the item carries no body, and
// its origin has no package hash. Items are read one at a time.
export async function readCharacterClothing(pkg,items,{decompress,hash,encode}){
  const out=[]
  for(const {slot,item,reason} of items){
    if(reason){out.push({item,slot,reason});continue}
    // Without a decompressor, unlike after one buffer which cannot be unpacked,
    // nothing more is asked for and the whole item fails.
    let failed
    const unpack=async input=>{
      if(failed)throw failed
      try{return await decompress(input)}
      catch(e){
        if(e?.code==='decompressor')failed=e
        throw e
      }
    }
    const fatal=e=>{
      if(failed)throw failed
      if(e instanceof RangeError)throw e
    }
    try{
      need(pkg.folder,'The location of the files is not determined.')
      const read=await wardrobeItem(pkg,item,{decompress:unpack,hash,encode,fatal})
      if(failed)throw failed
      out.push({item,slot,...read})
    }catch(e){
      const cause=failed??e
      out.push({item,slot,reason:cause instanceof RangeError?memory:short(cause?.message??cause)})
    }
  }
  return out
}
