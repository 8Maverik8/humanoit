// What a preset keeps of each kind of style, on made up projects.
import assert from 'node:assert/strict'
import test from 'node:test'
import {browLook,hairLook,lashLook,restoreLook,strandLook} from '../../src/hair-studio/looks.js'
import {settings} from '../../src/hair-studio/curves.js'
import {fitDefaults} from '../../src/hair-studio/import.js'
import {lashDefaults} from '../../src/portrait/head-properties.js'

// A look as it comes back from disk.
const stored=value=>JSON.parse(JSON.stringify(value))
const project=(look={},attachments={})=>({look:{shade:'clay',...look},head:{},attachments})

// A preset of one project, put on another, shows the same there.
function carries(kind,source,target){
  const saved=stored(kind.read(source))
  assert.equal(kind.valid(saved),true)
  const next=structuredClone(target)
  kind.apply(next,saved)
  assert.equal(kind.key(kind.read(next)),kind.key(saved))
  assert.equal(kind.key(kind.read(stored(next))),kind.key(saved))
  return next
}

// The click on the worn style, on this project. Returns the project after it
// and the edits it made.
function restored(kind,state){
  const next=structuredClone(state),edits=[]
  restoreLook({s:state,edit:(change,type,options)=>{edits.push([type,options]);change(next)}},kind)
  return {next,edits}
}
const oneStep=[['commit',{panel:true}]]

const bob=(more={})=>({...settings('bob'),...more})
const cut=()=>hairLook({cut:'bob',mesh:false,
  original:state=>({groom:settings('bob'),color:state.look.hairColor})})

test('a hairstyle keeps its whole recipe and color, not its name',()=>{
  const kind=cut()
  const worn=project({hairColor:'#AA0000',groom:bob({length:140,title:'Mine',libraryId:'x',edits:[{op:'Comb'}]})})
  const read=kind.read(worn)
  assert.deepEqual([read.color,read.groom.length,read.groom.title,read.groom.libraryId],['#AA0000',140,undefined,undefined])
  const target=project({hairColor:'#000000',head:'cap',showHair:false,groom:bob({title:'Bob',recentId:'r'})},{groom:{id:'m'}})
  const other={...target,look:{...target.look}}
  const saved=stored(kind.read(worn))
  kind.apply(other,saved)
  // The name and ID of the worn style stay, and so do the mesh and headwear.
  assert.deepEqual([other.look.groom.title,other.look.groom.recentId,other.look.groom.length,other.look.hairColor],
    ['Bob','r',140,'#AA0000'])
  assert.equal('libraryId' in other.look.groom,false)
  assert.deepEqual([other.look.head,other.look.showHair,other.look.shade,other.attachments.groom],['cap',false,'clay',{id:'m'}])
  // The recipe is a copy of its own.
  other.look.groom.edits.length=0
  assert.equal(saved.groom.edits.length,1)
})

test('a setting at its default equals an absent one, and the color ignores its case',()=>{
  const kind=cut(),plain={groom:settings('bob'),color:'#aa0000'}
  const touched={groom:bob({rootLength:0,strandDepth:65,strandDetail:false,title:'T'}),color:'#AA0000'}
  assert.equal(kind.key(touched),kind.key(plain))
  assert.notEqual(kind.key({...plain,groom:bob({rootLength:1})}),kind.key(plain))
  assert.notEqual(kind.key({...plain,color:'#aa0001'}),kind.key(plain))
})

test('a look tells its own color, for the tile of its preset',()=>{
  assert.equal(cut().color({groom:settings('bob'),color:'#AA0000'}),'#aa0000')
  assert.equal(strandLook('brows').color({color:'#AA0000',width:10}),'#aa0000')
  assert.equal(strandLook('brows').color({color:null,width:10}),undefined)
  assert.equal(browLook().color({browColor:'#AA0000'}),'#aa0000')
  assert.equal(browLook().color({}),undefined)
  assert.match(lashLook().color({}),/^#[0-9a-f]{6}$/)
  assert.notEqual(lashLook().color({DyeColor:[1,0,0,1]}),lashLook().color({}))
})

test('the own look of a cut keeps the color which is worn, that of a saved style brings its own',()=>{
  const own=hairLook({cut:'bob',mesh:false,original:()=>({groom:settings('bob'),color:'#112233'})})
  const worn=project({hairColor:'#ffffff',groom:bob({curl:9,title:'Bob'}),head:'cap'})
  const fromCut=restored(cut(),worn)
  assert.deepEqual(fromCut.edits,oneStep)
  assert.deepEqual([fromCut.next.look.hairColor,fromCut.next.look.groom.curl,fromCut.next.look.groom.title,fromCut.next.look.head],
    ['#ffffff',settings('bob').curl,'Bob','cap'])
  const saved=restored(own,worn)
  assert.deepEqual([saved.next.look.hairColor,saved.next.look.groom.curl],['#112233',settings('bob').curl])
  // Nothing differs, nothing is edited.
  assert.deepEqual(restored(cut(),project({hairColor:'#ffffff',groom:settings('bob')})).edits,[])
  assert.deepEqual(restored(own,project({hairColor:'#112233',groom:bob({title:'Bob'})})).edits,[])
})

test('an absent setting is what the renderer takes it for',()=>{
  const color='#112233',without=(groom,...keys)=>Object.fromEntries(Object.entries(groom).filter(([key])=>!keys.includes(key)))
  const same=(kind,a,b)=>kind.key({groom:a,color})===kind.key({groom:b,color})
  const crew=hairLook({cut:'crew',mesh:false,original:()=>({groom:settings('crew'),color})})
  // A short cut starts with strands, but a recipe which says nothing is hybrid.
  const bare=without(settings('crew'),'renderMode')
  assert.equal(same(crew,bare,{...bare,renderMode:'hybrid'}),true)
  assert.equal(same(crew,bare,settings('crew')),false)
  const base=settings('bob')
  assert.equal(same(cut(),base,{...base,accent:'#BC6746'.toLowerCase(),adaptiveStrands:false}),true)
  assert.equal(same(cut(),base,{...base,accent:'#000000'}),false)
  assert.equal(same(cut(),base,{...base,adaptiveStrands:true}),false)
  assert.equal(same(cut(),{...base,strandOnly:true},{...base,strandOnly:true,adaptiveStrands:true}),true)
})

test('a recipe of another cut, a pending one or a broken one is not a look',()=>{
  const kind=cut(),color='#112233'
  for(const bad of [{},{color},{groom:settings('bob')},{groom:settings('bob'),color:'red'},
    {groom:settings('silk'),color},{groom:bob({pending:true}),color},{groom:bob({length:900}),color}])
    assert.equal(kind.valid(bad),false,JSON.stringify(bad).slice(0,80))
  // An imported mesh needs its recipe with a fit.
  const wig=hairLook({cut:'custom',mesh:true})
  const groom={...settings('custom'),fit:fitDefaults,pending:false,density:1}
  assert.equal(wig.valid({groom,color}),true)
  assert.equal(wig.valid({groom:{...groom,fit:undefined},color}),false)
})

test('MetaHuman strands keep color and thickness, shine and shadow stay',()=>{
  const kind=strandLook('brows')
  const source=project({grooms:{brows:{color:'#AA0000',width:180,shadow:10}}})
  assert.deepEqual(kind.read(source),{color:'#AA0000',width:180})
  const next=carries(kind,source,project({grooms:{brows:{width:20,shadow:30},hair:{width:150}}}))
  assert.deepEqual(next.look.grooms,{brows:{width:180,color:'#AA0000',shadow:30},hair:{width:150}})
  // The look of the file leaves nothing of the preset behind.
  const back=restored(kind,next)
  assert.deepEqual([back.next.look.grooms,back.edits],[{brows:{shadow:30},hair:{width:150}},oneStep])
  const bare=project({grooms:{brows:{width:180}}})
  assert.equal('grooms' in restored(kind,bare).next.look,false)
  assert.equal(kind.key(kind.read(project())),kind.key({color:null,width:100}))
  assert.deepEqual(restored(kind,project({grooms:{brows:{shadow:30}}})).edits,[])
  for(const bad of [{width:9},{width:'100'},{color:'red'}])assert.equal(kind.valid(bad),false,JSON.stringify(bad))
})

test('MetaHuman hair keeps its length and density too, and a preset without them is full',()=>{
  const kind=strandLook('hair'),own={color:null,width:100,length:100,density:100}
  const source=project({grooms:{hair:{width:180,length:60,density:150,shadow:10}}})
  assert.deepEqual(kind.read(source),{...own,width:180,length:60,density:150})
  const next=carries(kind,source,project({grooms:{hair:{density:50,shadow:30}}}))
  assert.deepEqual(next.look.grooms,{hair:{width:180,length:60,density:150,shadow:30}})
  assert.deepEqual(kind.original(),own)
  assert.notEqual(kind.key({length:60}),kind.key({}))
  assert.notEqual(kind.key({density:60}),kind.key({length:60}))
  // A preset from before them puts the strands of the file back.
  const old={color:null,width:180}
  assert.equal(kind.valid(old),true)
  kind.apply(next,old)
  assert.deepEqual(next.look.grooms,{hair:{width:180,shadow:30}})
  assert.deepEqual(restored(kind,next).next.look.grooms,{hair:{shadow:30}})
  for(const bad of [{length:19},{density:201}])assert.equal(kind.valid(bad),false,JSON.stringify(bad))
  assert.deepEqual(Object.keys(strandLook('lashes').read(project())),['color','width'])
})

test('built-in brows keep their five settings, and defaults are not written',()=>{
  const kind=browLook()
  const source=project({browColor:'#112233',browDensity:40,browLength:10,hairColor:'#000000'})
  const next=carries(kind,source,project({browFill:50,hairColor:'#ffffff'}))
  assert.deepEqual(next.look,{shade:'studio',hairColor:'#ffffff',browColor:'#112233',browDensity:40,browLength:10})
  // Their own look brings the color which a new character starts with.
  const back=restored(kind,next)
  assert.deepEqual([back.next.look,back.edits],[{shade:'studio',hairColor:'#ffffff',browColor:'#392322'},oneStep])
  assert.deepEqual(restored(kind,project({browColor:'#392322'})).edits,[])
  assert.deepEqual(restored(kind,project({browColor:'#aa0000'})).edits,oneStep)
  assert.equal(kind.key({browDensity:68}),kind.key({}))
  // Without a color they follow the hair, which is saved and put back so.
  assert.equal(kind.read(project()).browColor,null)
  kind.apply(next,kind.read(project()))
  assert.equal('browColor' in next.look,false)
  for(const bad of [{browDensity:101},{browFill:-1},{browLength:'1'},{browColor:'red'}])
    assert.equal(kind.valid(bad),false,JSON.stringify(bad))
})

test('eyelashes keep every setting, and single precision is the same',()=>{
  const kind=lashLook()
  const next=carries(kind,project({creatorLashes:{UpperLength:.3,DyeColor:[.1,.2,.3,1]}}),project())
  assert.deepEqual(next.look.creatorLashes,{...lashDefaults,UpperLength:.3,DyeColor:[.1,.2,.3,1]})
  assert.equal(next.look.shade,'studio')
  assert.equal(next.head.lashes,undefined)
  const rounded={...next.look.creatorLashes,UpperLength:Math.fround(.3),DyeColor:[.1,.2,.3,1].map(Math.fround)}
  assert.equal(kind.key(rounded),kind.key(next.look.creatorLashes))
  assert.notEqual(kind.key({UpperLength:.31}),kind.key({UpperLength:.3}))
  const back=restored(kind,next)
  assert.deepEqual([back.next.look.creatorLashes,back.edits],[lashDefaults,oneStep])
  assert.deepEqual(restored(kind,project()).edits,[])
  for(const bad of [{UpperLength:2},{DyeColor:[1]},{bEnableGrooms:1}])assert.equal(kind.valid(bad),false,JSON.stringify(bad))
})
