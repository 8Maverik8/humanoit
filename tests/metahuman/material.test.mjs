// The parameters of synthetic material assets. Names and numbers are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveInstance,contentName,assetName} from '../../src/metahuman/material.js'
import {readPackage,readProperties,objectPath} from '../../src/metahuman/uasset.js'
import {asset,object,color,float,bool,struct,list,nameValue} from './fixture.mjs'

const mount='/MetaHumanCharacter/'
const ref=name=>object(mount+'Mats/'+name+'.'+name)
const file=name=>'Mats/'+name+'.uasset'
const info=(name,association)=>struct('MaterialParameterInfo',{Name:nameValue(name),
  ...association?{Association:nameValue(association)}:{}})
const value=(name,property,association)=>struct('ParameterValue',
  {ParameterInfo:info(name,association),...property?{ParameterValue:property}:{}})

const instance=(name,parent,props={})=>asset({exports:[{cls:'MaterialInstanceConstant',name,
  props:{Parent:ref(parent),...props}}]})
const expression=(kind,name,value,extra={})=>({cls:'MaterialExpression'+kind,name:kind+'_'+name,
  props:{ParameterName:nameValue(name),...value?{DefaultValue:value}:{},...extra}})
const call=(path,n=0)=>({cls:'MaterialExpressionMaterialFunctionCall',name:'Call_'+n,props:{MaterialFunction:object(path)}})
const master=(name,expressions)=>asset({exports:[{cls:'Material',name,props:{}},...expressions]})
const fn=(name,expressions)=>asset({exports:[{cls:'MaterialFunction',name,props:{}},...expressions]})
const call_=(name,n)=>call(mount+'Mats/'+name+'.'+name,n)
const folder=assets=>async name=>assets[name.slice(5,-7)]

const assets={
  Child:instance('Child','Middle',{
    ScalarParameterValues:list([value('Depth',float(1)),value('Zero'),value('Layered',float(9),'LayerParameter')]),
    StaticParametersRuntime:struct('StaticParameterSet',{StaticSwitchParameters:list([
      struct('StaticSwitchParameter',{Value:bool(true),ParameterInfo:info('Used'),bOverride:bool(true)}),
      struct('StaticSwitchParameter',{Value:bool(true),ParameterInfo:info('Unused')})])})}),
  Middle:instance('Middle','Base',{
    ScalarParameterValues:list([value('depth',float(2)),value('Width',float(3))]),
    VectorParameterValues:list([value('Tint',color(.25,.5,.75))]),
    TextureParameterValues:list([value('Map',object(mount+'Tex/Other.Other'))])}),
  Base:master('Base',[
    expression('ScalarParameter','Depth',float(5)),expression('ScalarParameter','Width',float(5)),
    expression('ScalarParameter','Height',float(5)),expression('ScalarParameter','Zero',float(5)),
    expression('ScalarParameter','Layered',float(5)),expression('ScalarParameter','Unset'),
    expression('StaticSwitchParameter','Used'),expression('StaticSwitchParameter','Unused'),
    expression('TextureSampleParameter2D','Map',null,{Texture:object(mount+'Tex/Default.Default')}),
    call_('Common',0),call_('Common',1),call_('Outer',2),call('/Engine/Functions/Thing.Thing',3)]),
  Common:fn('Common',[expression('VectorParameter','Shade',color(.125,0,0)),expression('ScalarParameter','Twice',float(1))]),
  Outer:fn('Outer',[call_('Common',0),expression('ScalarParameter','Twice',float(2)),
    expression('ScalarParameter','Height',float(5))])
}

test('the nearest value up the parents wins, otherwise the default',async()=>{
  const material=await resolveInstance(file('Child'),folder(assets))
  assert.deepEqual(material.chain,['Child','Middle','Base'].map(file))
  const read=(kind,name)=>{const found=material[kind](name);return found&&[found.value,found.default]}
  assert.deepEqual(read('scalar','Depth'),[1,false])
  assert.deepEqual(read('scalar','WIDTH'),[3,false])
  assert.deepEqual(read('scalar','Height'),[5,true])
  // A value which is not stored is 0, and it still overrides.
  assert.deepEqual(read('scalar','Zero'),[0,false])
  assert.deepEqual(read('scalar','Unset'),[0,true])
  // Layer parameters are not the global ones.
  assert.deepEqual(read('scalar','Layered'),[5,true])
  assert.deepEqual(read('switch','Used'),[true,false])
  assert.deepEqual(read('switch','Unused'),[false,true])
  assert.deepEqual(read('vector','Tint'),[{R:.25,G:.5,B:.75,A:1},false])
  assert.deepEqual(read('vector','Shade'),[{R:.125,G:0,B:0,A:1},true])
  assert.deepEqual(read('texture','Map'),[mount+'Tex/Other.Other',false])
  assert.equal(material.scalar('Absent'),undefined)
  assert.equal(material.vector('Depth'),undefined)
  // Two different defaults are refused only when asked for.
  assert.throws(()=>material.scalar('Twice'),/two defaults of Twice/)
  const base=await resolveInstance(file('Base'),folder(assets))
  assert.deepEqual(base.texture('Map').value,mount+'Tex/Default.Default')
})

test('a broken chain is refused',async()=>{
  const reject=(changes,reason,name='Child')=>assert.rejects(resolveInstance(file(name),folder({...assets,...changes})),reason)
  await reject({Base:undefined},/missing file Mats\/Base\.uasset/)
  await reject({Common:undefined},/missing file Mats\/Common\.uasset/)
  await reject({Middle:instance('Middle','Child')},/parents form a loop/)
  await reject({Common:fn('Common',[call_('Outer',0)])},/call each other/)
  await reject({Child:asset({exports:[{cls:'MaterialInstanceConstant',name:'Child',props:{Parent:object('/Game/Own/M.M')}}]})},
    /not part of the shared content/)
  await reject({Child:asset({exports:[{cls:'Texture2D',name:'Child',props:{}}]})},/no material in/)
  await reject({Child:asset({exports:[{cls:'MaterialInstanceConstant',name:'Child',
    props:{ScalarParameterValues:[['TextProperty'],0,()=>{}]}}]})},/was not read/)
  await assert.rejects(resolveInstance(file('Child'),folder({Child:assets.Child.subarray(0,200)})),/Unsupported or damaged asset/)
  const long=Object.fromEntries(Array.from({length:20},(_,i)=>['L'+i,instance('L'+i,'L'+(i+1))]))
  await reject(long,/more than 16 parents/,'L0')
  const deep=Object.fromEntries(Array.from({length:20},(_,i)=>['F'+i,fn('F'+i,[call_('F'+(i+1),0)])]))
  await reject({...deep,Base:master('Base',[call_('F0',0)])},/nested too deep/)
})

test('imports keep their whole path',()=>{
  const pkg=readPackage(assets.Child),item=pkg.exports[0]
  const {refs}=readProperties(pkg,item)
  const index=refs.get('Parent')
  assert.equal(objectPath(pkg,index),mount+'Mats/Middle.Middle')
  const entry=pkg.importTable[-1-index]
  assert.deepEqual([entry.classPackage,entry.className,entry.name,entry.outer<0],['/Script/CoreUObject','Object','Middle',true])
  assert.equal(pkg.imports[-1-index],'Middle')
  assert.equal(objectPath(pkg,1),undefined)
  // A loop of outers ends.
  entry.outer=index
  assert.equal(objectPath(pkg,index),undefined)
  assert.equal(contentName(mount+'A/B.B'),'A/B.uasset')
  assert.equal(contentName('/Engine/A.A'),undefined)
  assert.equal(contentName(undefined),undefined)
  assert.equal(assetName('/Game/A/B.B'),'/Game/A/B.uasset')
  assert.equal(assetName(mount+'A/B.B'),'A/B.uasset')
  assert.equal(assetName('/Engine/A.A'),undefined)
  assert.equal(assetName(undefined),undefined)
})

test('files of a package are followed from an instance of the package only',async()=>{
  const game='/Game/Own/'
  const at=name=>object(game+name+'.'+name)
  const assets_={
    [game+'MI.uasset']:asset({exports:[{cls:'MaterialInstanceConstant',name:'MI',props:{Parent:at('M')}}]}),
    [game+'M.uasset']:asset({exports:[{cls:'Material',name:'M',props:{}},call(game+'MF.MF'),
      expression('ScalarParameter','Depth',float(5))]}),
    [game+'MF.uasset']:fn('MF',[expression('ScalarParameter','Width',float(3))])
  }
  const found=await resolveInstance(game+'MI.uasset',async name=>assets_[name])
  assert.deepEqual(found.chain,[game+'MI.uasset',game+'M.uasset'])
  assert.equal(found.scalar('Width').value,3)
  // A shared instance names no file of a package.
  await assert.rejects(resolveInstance('Mats/MI.uasset',
    async()=>assets_[game+'MI.uasset']),/not part of the shared content/)
})
