// Reads the grooms of a MetaHuman: the strands of a GroomAsset, the head which a
// GroomBindingAsset ties them to and the surface of that head. Positions come out
// in metres with Y and Z swapped, the axes of Humanoit. Every count is checked
// against the file and the limits before anything is allocated for it.
import {readPackage,readProperties,readPayload,objectPath} from './uasset.js'
import {readCompressed} from './compressed.js'
import {blake3} from './blake3.js'
import {HEAD} from '../head/archive.js'

// The limits of a stored groom, see hair-studio/groom/format.js.
export const maxStrands=200000,maxPoints=(1<<22)-1
const maxRadius=.005,maxCoordinate=10
// The limits of a description, which also counts the guide strands. Its points are
// hardly more than maxPoints, so a hairstyle near that limit is read only with few
// or no guides.
const maxSourceStrands=2**19,maxSourcePoints=2**22,maxPayload=128*2**20
const maxGroups=64,maxAttributes=64,maxElements=2**23,maxVertices=2**21,maxUniqueNames=256
const inTrailer=0x200

const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged groom · '+label)}
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
const latin=new TextDecoder('latin1'),wide=new TextDecoder('utf-16le')

class Cursor{
  constructor(a){this.a=a;this.v=new DataView(a.buffer,a.byteOffset,a.byteLength);this.pos=0}
  get left(){return this.a.length-this.pos}
  // Moves over n bytes and returns where they start.
  at(n){
    const p=this.pos
    check(Number.isSafeInteger(n)&&n>=0&&n<=this.left,'truncated data')
    this.pos+=n
    return p
  }
  u8(){return this.a[this.at(1)]}
  i32(){return this.v.getInt32(this.at(4),true)}
  u32(){return this.v.getUint32(this.at(4),true)}
  i64(){const n=Number(this.v.getBigInt64(this.at(8),true));check(Number.isSafeInteger(n),'large number');return n}
  bytes(n){const p=this.at(n);return this.a.subarray(p,p+n)}
  count(min,max,label){const n=this.i32();check(n>=min&&n<=max,label);return n}
  expect(value,label){check(this.i32()===value,label)}
  // A length with the terminator included, negative for UTF-16.
  string(){
    const n=this.i32()
    if(!n)return ''
    const width=n<0?2:1,bytes=this.bytes(Math.abs(n)*width)
    check(bytes.length<=2048&&!bytes[bytes.length-1]&&!bytes[bytes.length-width],'string')
    return (n<0?wide:latin).decode(bytes.subarray(0,bytes.length-width))
  }
}

function only(pkg,cls){
  const found=pkg.exports.filter(e=>e.cls===cls)
  check(found.length===1,'one '+cls+' is expected')
  return found[0]
}

// The data of a payload, with the checks of readSharedTexture in texture.js: its
// id, its size and, unless the decompressor did that, its BLAKE3.
async function unpack(pkg,record,decompress,hash){
  const {data,rawHash,checked}=await readCompressed(readPayload(pkg,record),decompress,record.size)
  check(hex(rawHash.subarray(0,20))===record.id,'payload id')
  check(data.length===record.size,'data size')
  if(checked!==true){
    const digest=hash(data)
    check(rawHash.every((x,i)=>x===digest[i]),'the data does not match its checksum')
  }
  return data
}

// The native data of a GroomAsset: no object id, three flag bytes and the record
// of its HairDescription.
function descriptionRecord(pkg,item,end){
  const c=new Cursor(pkg.a.subarray(end,item.offset+item.size))
  check(c.left===55,'native data of the groom')
  c.expect(0,'object id')
  check(c.u8()===0&&c.u8()===0&&c.u8()===1,'native flags of the groom')
  const flags=c.u32()
  check(flags&inTrailer,'payload layout')
  c.at(16)
  const id=hex(c.bytes(20)),size=c.i64()
  check(size>0&&size<=maxPayload,'payload size')
  return {flags,id,size}
}

function number(values,key,where,max){
  const x=values?.[key]
  check(typeof x==='number'&&x>=0&&x<=max,'no usable '+key+' in '+where)
  return x
}

// What the asset says about each group of strands.
function groupSettings(values){
  const rendering=values.HairGroupsRendering,info=values.HairGroupsInfo
  check(Array.isArray(rendering)&&Array.isArray(info)&&rendering.length===info.length&&
    rendering.length>=1&&rendering.length<=maxGroups,'no usable HairGroupsRendering and HairGroupsInfo')
  return rendering.map((group,i)=>{
    const geometry=group.GeometrySettings,override=geometry?.HairWidth_Override
    check(typeof override==='boolean','no usable HairWidth_Override in GeometrySettings')
    return {
      // Without the override the widest point keeps its authored width.
      width:override?number(geometry,'HairWidth','GeometrySettings',1):null,
      root:number(geometry,'HairRootScale','GeometrySettings',100),
      tip:number(geometry,'HairTipScale','GeometrySettings',100),
      shadow:number(group.ShadowSettings,'HairShadowDensity','ShadowSettings',100),
      curves:count(info[i],'NumCurves'),
      vertices:count(info[i],'NumCurveVertices'),
      slot:group.MaterialSlotName
    }
  })
}

function count(info,key){
  const x=info?.[key]
  check(Number.isSafeInteger(x)&&x>=0,'no usable '+key+' in HairGroupsInfo')
  return x
}

// A hairstyle above the limits is refused by name before its data is unpacked.
// NumCurveVertices counts one more vertex than each strand has points.
function checkSize(groups){
  let strands=0,points=0
  for(const group of groups){
    check(group.vertices>=group.curves,'no usable HairGroupsInfo')
    strands+=group.curves;points+=group.vertices-group.curves
  }
  for(const [n,max,label] of [[points,maxPoints,'points'],[strands,maxStrands,'strands']])
    if(n>max)throw Error('The hairstyle has '+n+' '+label+', more than '+max)
}

// The material of each group, by the slot the group names, or null.
function groupMaterials(pkg,{HairGroupsMaterials:list},refs,groups){
  return groups.map(({slot})=>{
    const i=slot===undefined||!Array.isArray(list)?-1:list.findIndex(x=>x?.SlotName===slot)
    const ref=refs.get('HairGroupsMaterials['+i+'].Material')
    return ref===undefined?null:objectPath(pkg,ref)??null
  })
}

const valueSizes=[16,12,8,4,4,1],nameType=6
const wanted={
  'vertex.position':[1,true],'vertex.groom_width':[3,true],
  'strand.vertexcount':[4,true],'strand.groom_guide':[4,false],'strand.groom_group_id':[4,false]
}

// The values of an attribute with a variable number of them per element, in
// chunks of 256 elements: the values, then where each element starts, how many
// it has and how many it may have. None of them is used.
function skipVariable(c,size,elements,key){
  const chunks=c.i32()
  check(chunks===Math.ceil(elements/256),'chunk count of '+key)
  for(let k=0;k<chunks;k++){
    const values=c.i32()
    check(values>=0&&values<=c.left/size,'value count of '+key)
    c.at(size*values)
    const n=Math.min(256,elements-256*k)
    c.expect(n,'chunk size of '+key)
    const ranges=c.at(12*n)
    for(let i=0;i<n;i++){
      const [start,used,max]=[0,n,2*n].map(part=>c.v.getInt32(ranges+4*(part+i),true))
      check(start>=0&&used>=0&&used<=max&&start+max<=values,'value range of '+key)
    }
  }
  c.expect(elements,'element count of '+key)
  c.expect(0,'default of '+key)
  c.expect(0,'default of '+key)
}

// The values of a name attribute, none of which is used. Unreal 5.8 stores the
// different names once, then an index byte for each value where there is more
// than one of them, earlier versions store every name.
function skipNames(c,values,key){
  const count=c.i32()
  check(count===values,'value count of '+key)
  // The new layout starts with the number of different names, at least 1, and the
  // length of one of them, negative for UTF-16. The old one starts with the
  // length of the first name and its characters. Those of one UTF-16 character
  // could pass for a length, but its own length is negative.
  const first=c.left>=8?c.v.getInt32(c.pos,true):0
  const second=first>=1?Math.abs(c.v.getInt32(c.pos+4,true)):0
  if(second>=1&&second<=2048){
    const unique=c.count(1,maxUniqueNames,'unique names of '+key)
    for(let i=0;i<unique;i++)c.string()
    if(unique>1){
      check(c.u8()===0,'name index size of '+key)
      for(const index of c.bytes(count))check(index<unique,'name index of '+key)
    }
  }else{
    check(count<=c.left/4,'value count of '+key)
    for(let i=0;i<count;i++)c.string()
  }
  // The default value.
  c.string()
}

// The attribute sets of a HairDescription. Only the place of the values which
// are used is kept, nothing is copied.
function hairDescription(data){
  const c=new Cursor(data),found={}
  let hasColors=false
  const vertices=c.count(1,maxSourcePoints,'vertex count'),strands=c.count(1,maxSourceStrands,'strand count')
  for(const [set,expected] of [['vertex',vertices],['strand',strands],['groom']]){
    const elements=c.count(0,maxSourcePoints,set+' elements')
    check(expected===undefined||elements===expected,set+' elements')
    const names=new Set()
    for(let k=c.count(0,maxAttributes,'attribute count');k>0;k--){
      const name=c.string(),key=set+'.'+name
      check(!names.has(name),'attribute twice · '+key)
      names.add(name)
      // Extent 0 is a variable number of values, which only an unused attribute has.
      const type=c.count(0,nameType,'attribute type of '+key),extent=c.count(0,16,'attribute extent of '+key)
      c.expect(elements,'element count of '+key)
      c.expect(1,'channel count of '+key)
      // The channel of a fixed attribute starts with its extent again.
      if(extent)c.expect(extent,'channel extent of '+key)
      if(key==='vertex.groom_color')hasColors=true
      let at
      if(!extent){
        check(type!==nameType&&!Object.hasOwn(wanted,key),'attribute extent of '+key)
        skipVariable(c,valueSizes[type],elements,key)
      }else if(type===nameType){
        skipNames(c,elements*extent,key)
      }else{
        const size=valueSizes[type]
        c.expect(size,'value size of '+key)
        c.expect(elements*extent,'value count of '+key)
        at=c.at(size*elements*extent)
        c.at(size)
      }
      c.i32()
      if(Object.hasOwn(wanted,key)){
        check(type===wanted[key][0]&&extent===1,'type of '+key)
        found[key]=at
      }
    }
  }
  check(!c.left,'bytes are left after the description')
  for(const [key,[,needed]] of Object.entries(wanted))check(!needed||found[key]!==undefined,'no '+key)
  return {view:c.v,vertices,strands,found,hasColors}
}

// The strands which are drawn. Guide strands only steer a simulation.
function renderStrands({view,vertices,strands,found},groups){
  const int=(key,i)=>found[key]===undefined?0:view.getInt32(found[key]+4*i,true)
  const float=(key,i)=>view.getFloat32(found[key]+4*i,true)
  const tally=groups.map(()=>({strands:0,points:0,top:0}))
  let total=0,kept=0,points=0,negativeWidths=0
  for(let i=0;i<strands;i++){
    const n=int('strand.vertexcount',i)
    check(n>=0&&n<=vertices-total,'points of a strand')
    if(!int('strand.groom_guide',i)){
      const group=tally[int('strand.groom_group_id',i)]
      check(group,'group of a strand')
      check(n>=2,'every strand needs two points')
      group.strands++;group.points+=n;kept++;points+=n
      for(let p=total;p<total+n;p++){
        const width=float('vertex.groom_width',p)
        check(Number.isFinite(width),'strand width')
        if(width<0)negativeWidths++
        if(width>group.top)group.top=width
      }
    }
    total+=n
  }
  check(total===vertices,'points of the strands')
  check(kept>=1&&kept<=maxStrands&&points<=maxPoints,'strand and point limits')
  tally.forEach((group,i)=>{
    check(group.strands===groups[i].curves&&group.points+group.strands===groups[i].vertices,
      'strand counts differ from the asset')
    check(!group.strands||group.top>0,'all strand widths are zero')
  })
  const offsets=new Uint32Array(kept+1),positions=new Float32Array(3*points),radii=new Float32Array(points)
  const group=new Uint16Array(kept),limit=Math.fround(maxRadius)
  const step=p=>Math.hypot(positions[3*p]-positions[3*p-3],positions[3*p+1]-positions[3*p-2],positions[3*p+2]-positions[3*p-1])
  for(let i=0,s=0,o=0,from=0;i<strands;from+=int('strand.vertexcount',i++)){
    if(int('strand.groom_guide',i))continue
    const n=int('strand.vertexcount',i),id=int('strand.groom_group_id',i)
    const {width,root,tip}=groups[id],{top}=tally[id],base=width??top
    for(let j=0;j<n;j++){
      const k=found['vertex.position']+12*(from+j)
      // Centimetres, Z up.
      const x=view.getFloat32(k,true)/100,y=view.getFloat32(k+8,true)/100,z=view.getFloat32(k+4,true)/100
      check(Math.abs(x)<=maxCoordinate&&Math.abs(y)<=maxCoordinate&&Math.abs(z)<=maxCoordinate,'strand position')
      positions[3*(o+j)]=x;positions[3*(o+j)+1]=y;positions[3*(o+j)+2]=z
    }
    let length=0,arc=0
    for(let p=o+1;p<o+n;p++)length+=step(p)
    for(let j=0;j<n;j++){
      if(j)arc+=step(o+j)
      // The scale goes from root to tip with the length of the strand.
      const scale=root+(tip-root)*(length?arc/length:0)
      // A negative width draws nothing.
      const radius=Math.fround(base*(Math.max(0,float('vertex.groom_width',from+j))/top)*scale/100)/2
      check(radius<=limit,'strand radius')
      radii[o+j]=radius
    }
    group[s]=id
    o+=n
    offsets[++s]=o
  }
  // One shadow density per groom: that of the group with the most strands.
  const main=tally.reduce((best,g,i)=>g.strands>tally[best].strands?i:best,0)
  return {offsets,positions,radii,group,shadow:groups[main].shadow,
    counts:{strands:kept,points,guides:strands-kept,negativeWidths}}
}

// The arrays encodeGroom takes, the shadow density of the asset, the counts, the
// object path of the material of each group and whether the strands store
// colours. decompress is that of readCompressed.
export async function readGroom(bytes,decompress,{hash=blake3}={}){
  const pkg=readPackage(bytes),item=only(pkg,'GroomAsset')
  const {values,refs,end}=readProperties(pkg,item)
  const groups=groupSettings(values),materials=groupMaterials(pkg,values,refs,groups)
  checkSize(groups)
  const data=await unpack(pkg,descriptionRecord(pkg,item,end),decompress,hash)
  const description=hairDescription(data)
  return {...renderStrands(description,groups),materials,hasColors:description.hasColors}
}

// The full object paths of the groom and of the head it was authored on, the
// number of roots and, where the asset names one, the material section.
export function readBinding(bytes){
  const pkg=readPackage(bytes),item=only(pkg,'GroomBindingAsset')
  const {values,refs}=readProperties(pkg,item)
  const named=key=>{
    const path=refs.has(key)?objectPath(pkg,refs.get(key)):undefined
    check(path,'the binding names no '+key)
    return path
  }
  const infos=values.GroupInfos
  check(Array.isArray(infos)&&infos.length>=1&&infos.length<=maxGroups,'no usable GroupInfos')
  const roots=infos.reduce((n,info)=>n+number(info,'RenRootCount','GroupInfos',maxStrands),0)
  return {groom:named('Groom'),head:named('SourceSkeletalMesh'),roots,section:values.MatchingSection??null}
}

// Where the only serialized string of this name ends.
function elementStart(data,name){
  const needle=new Uint8Array(5+name.length)
  new DataView(needle.buffer).setInt32(0,name.length+1,true)
  for(let i=0;i<name.length;i++)needle[4+i]=name.charCodeAt(i)
  let found=-1
  for(let p=data.indexOf(needle[0]);p>=0&&p<=data.length-needle.length;p=data.indexOf(needle[0],p+1)){
    let k=1
    while(k<needle.length&&data[p+k]===needle[k])k++
    if(k<needle.length)continue
    check(found<0,'mesh element twice · '+name)
    found=p+needle.length
  }
  check(found>=0,'no mesh element · '+name)
  return found
}

// An element type of a mesh after its name, up to the values of its first
// attribute. The first need elements must exist, all of them without need.
function meshElement(c,attribute,type,extent,max,need){
  c.expect(1,'mesh channels')
  const bits=c.count(1,max,'mesh element count'),words=c.bytes(4*Math.ceil(bits/32))
  const used=need??bits
  check(used<=bits,'the mesh is too small')
  for(let i=0;i<used;i++)check(words[i>>3]&1<<(i&7),'the mesh has removed elements')
  c.i32()
  c.expect(bits,'mesh element count')
  c.count(1,maxAttributes,'mesh attribute count')
  check(c.string()===attribute,'mesh attribute · '+attribute)
  c.expect(type,'mesh attribute type')
  c.expect(extent,'mesh attribute extent')
  c.expect(bits,'mesh attribute count')
  c.expect(1,'mesh attribute channels')
  c.expect(extent,'mesh channel extent')
  const size=valueSizes[type]
  c.expect(size,'mesh value size')
  c.expect(bits*extent,'mesh value count')
  return {count:bits,at:c.at(size*bits*extent)}
}

// The head vertices of a binding head, the first HEAD vertices of its mesh, and
// with triangles the triangles which use only those.
export async function readGroomHead(bytes,decompress,{triangles=false,hash=blake3}={}){
  const pkg=readPackage(bytes)
  only(pkg,'SkeletalMesh')
  check(pkg.trailer.size===1,'one mesh payload is expected')
  const [[id,entry]]=pkg.trailer
  check(entry.rawSize<=maxPayload,'payload size')
  const data=await unpack(pkg,{flags:inTrailer,id,size:entry.rawSize},decompress,hash)
  const c=new Cursor(data),view=c.v
  c.expect(9,'mesh element types')
  check(c.string()==='Vertices','mesh element · Vertices')
  // The attribute name ends with a space.
  const vertices=meshElement(c,'Position ',1,1,maxVertices,HEAD)
  const positions=new Float32Array(3*HEAD)
  for(let i=0;i<HEAD;i++){
    const k=vertices.at+12*i
    const x=view.getFloat32(k,true)/100,y=view.getFloat32(k+8,true)/100,z=view.getFloat32(k+4,true)/100
    check(Math.abs(x)<=maxCoordinate&&Math.abs(y)<=maxCoordinate&&Math.abs(z)<=maxCoordinate,'head position')
    positions[3*i]=x;positions[3*i+1]=y;positions[3*i+2]=z
  }
  if(!triangles)return {positions}
  const element=(name,...rest)=>{c.pos=elementStart(data,name);return meshElement(c,...rest)}
  const instances=element('VertexInstances','VertexIndex',4,1,maxElements)
  const faces=element('Triangles','VertexInstanceIndex',4,3,maxVertices)
  const list=new Uint32Array(3*faces.count),face=[0,0,0]
  let used=0
  for(let t=0;t<faces.count;t++){
    for(let k=0;k<3;k++){
      const instance=view.getInt32(faces.at+4*(3*t+k),true)
      check(instance>=0&&instance<instances.count,'triangle corner')
      const vertex=view.getInt32(instances.at+4*instance,true)
      check(vertex>=0&&vertex<vertices.count,'triangle vertex')
      face[k]=vertex
    }
    if(face[0]<HEAD&&face[1]<HEAD&&face[2]<HEAD){list.set(face,used);used+=3}
  }
  check(used,'no head triangles')
  return {positions,triangles:list.slice(0,used)}
}
