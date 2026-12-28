// The parameter values of a shared material instance, as the engine resolves
// them: the nearest value up its chain of parents, otherwise the default of the
// parameter expression in the master material or in a function it calls. The
// values come from the user's files. None are kept here.
import {readPackage,readProperties,objectPath} from './uasset.js'

const maxDepth=16
// The mount of the content folder of the MetaHuman Character plugin.
const mount='/metahumancharacter/'
const check=(ok,label)=>{if(!ok)throw Error('Unsupported material · '+label)}

// The file of an asset of that content, 'Folder/Name.uasset', from its object
// path. Undefined for anything else.
export function contentName(path){
  if(path?.slice(0,mount.length).toLowerCase()!==mount)return
  return path.slice(mount.length).split('.')[0]+'.uasset'
}

// The name under which an asset is asked for: that of the shared content, or the
// whole engine path for a file of the package, '/Game/…/Name.uasset'. Undefined
// for anything else.
export function assetName(path){
  return /^\/game\//i.test(path??'')?path.split('.')[0]+'.uasset':contentName(path)
}

const global=info=>!info?.Association||info.Association.endsWith('GlobalParameter')
// Parameter names are not case sensitive.
const key=name=>name.toLowerCase()
const colour=()=>({R:0,G:0,B:0,A:0})

// A class default is not stored: 0, black, false or no texture.
const expressions=[
  [/^MaterialExpressionScalarParameter$/,'scalar',v=>v.DefaultValue??0],
  [/^MaterialExpressionVectorParameter$/,'vector',v=>v.DefaultValue??colour()],
  [/^MaterialExpressionStatic(Switch|Bool)Parameter$/,'switch',v=>v.DefaultValue??false],
  [/^MaterialExpressionTexture\w*Parameter\w*$/,'texture',(v,path)=>path('Texture')??null]
]
const instanceLists=[
  ['ScalarParameterValues','scalar',v=>v.ParameterValue??0],
  ['VectorParameterValues','vector',v=>v.ParameterValue??colour()],
  ['TextureParameterValues','texture',(v,path,at)=>path(at+'.ParameterValue')??null]
]
// Properties without which a value or the chain would be wrong.
const needed=/^(Parent|MaterialFunction|ParameterName|DefaultValue|Texture|(Scalar|Vector|Texture)ParameterValues|StaticParametersRuntime)\b/

const kinds=()=>({scalar:new Map(),vector:new Map(),texture:new Map(),switch:new Map()})

function read(pkg,item){
  const {values,unread,more,refs}=readProperties(pkg,item)
  check(!more&&!unread.some(u=>needed.test(u.path)),'a value of '+item.name+' was not read')
  return {values,path:at=>refs.has(at)?objectPath(pkg,refs.get(at)):undefined}
}

// name: the file of the instance, see assetName. load(name) returns the bytes of
// a file of the content folder, or nothing when it is not there. Files of a
// package are followed only from an instance of the package. Returns the files of
// the chain and scalar, vector, texture and switch, each giving
// {value, from, default} or undefined. A texture is its object path.
export async function resolveInstance(name,load){
  const overrides=kinds(),defaults=kinds(),chain=[],seen=new Set(),functions=new Map()
  const fileOf=name.startsWith('/')?assetName:contentName

  async function open(file){
    const bytes=await load(file)
    check(bytes,'missing file '+file)
    const pkg=readPackage(bytes),stem=key(file.slice(file.lastIndexOf('/')+1,-7))
    const item=pkg.exports.find(e=>key(e.name)===stem&&/^Material(InstanceConstant|Function)?$/.test(e.cls))
    check(item,'no material in '+file)
    return {pkg,item}
  }

  // The defaults of the expressions of one asset and of the functions it calls.
  async function collect(pkg,file,depth,stack){
    for(const item of pkg.exports){
      if(item.cls==='MaterialExpressionMaterialFunctionCall'){
        const {path}=read(pkg,item),called=path('MaterialFunction')
        // Functions of the engine are not part of this content.
        const next=fileOf(called)
        if(next)await visit(next,depth+1,stack)
        continue
      }
      const expression=expressions.find(([cls])=>cls.test(item.cls))
      if(!expression)continue
      const {values,path}=read(pkg,item)
      if(!values.ParameterName||values.ParameterName==='None')continue
      const [,kind,value]=expression,id=key(values.ParameterName),next=value(values,path)
      const known=defaults[kind].get(id)
      if(!known)defaults[kind].set(id,{value:next,from:file,default:true})
      else if(JSON.stringify(known.value)!==JSON.stringify(next))known.conflict=file
    }
  }

  async function visit(file,depth,stack){
    const id=key(file)
    check(!stack.has(id),'material functions call each other at '+file)
    check(depth<=maxDepth,'material functions nested too deep')
    // The same function called from two places is read once. Its own depth is
    // that of its first call.
    if(functions.has(id))return
    const {pkg,item}=await open(file)
    check(item.cls==='MaterialFunction','not a material function: '+file)
    stack.add(id)
    await collect(pkg,file,depth,stack)
    stack.delete(id)
    functions.set(id,true)
  }

  for(let file=name;;){
    check(!seen.has(key(file)),'the parents form a loop at '+file)
    check(chain.length<=maxDepth,'more than '+maxDepth+' parents')
    seen.add(key(file))
    chain.push(file)
    const {pkg,item}=await open(file)
    if(item.cls==='Material'){
      await collect(pkg,file,0,new Set())
      break
    }
    check(item.cls==='MaterialInstanceConstant','not a material: '+file)
    const {values,path}=read(pkg,item)
    const set=(kind,info,value)=>{
      if(!info?.Name||!global(info))return
      const id=key(info.Name)
      if(!overrides[kind].has(id))overrides[kind].set(id,{value,from:file,default:false})
    }
    for(const [list,kind,value] of instanceLists)
      (values[list]??[]).forEach((v,i)=>set(kind,v.ParameterInfo,value(v,path,list+'['+i+']')))
    for(const v of values.StaticParametersRuntime?.StaticSwitchParameters??[])
      if(v.bOverride)set('switch',v.ParameterInfo,v.Value??false)
    const parent=fileOf(path('Parent'))
    check(parent,'the parent of '+file+' is not part of the shared content')
    file=parent
  }

  const lookup=kind=>parameter=>{
    const id=key(parameter),own=overrides[kind].get(id)
    if(own)return own
    const found=defaults[kind].get(id)
    if(!found)return
    check(!found.conflict,'two defaults of '+parameter+', in '+found.from+' and '+found.conflict)
    return {value:found.value,from:found.from,default:true}
  }
  return {chain,scalar:lookup('scalar'),vector:lookup('vector'),texture:lookup('texture'),switch:lookup('switch')}
}
