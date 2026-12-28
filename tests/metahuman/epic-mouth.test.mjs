// The mouth from the shared assets of the user's Unreal. Every number and
// texture here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {unzlibSync} from 'fflate'
import {bakeMouth,mouthNumbers} from '../../src/metahuman/epic-mouth.js'

const scalars={
  'Plaque Amount':0,'Tongue Basecolor Hue':0,'Tongue Basecolor Saturation':0,'Tongue Basecolor Value':1,
  'Gums Normal Strength':1,'Teeth Normal Strength':1,'Tongue Normal Strength':1,
  'Gums Basecolor Hue':0,'Gums Basecolor Saturation':0,'Gums Basecolor Value':1,
  'Teeth Basecolor Hue':0,'Teeth Basecolor Saturation':0,'Teeth Basecolor Value':.5,
  'Gum Line Basecolor Hue':0,'Gum Line Basecolor Saturation':0,'Gum Line Basecolor Value':.25,
  'Gum Line Roughness Offset':.1,'Mouth Occlusion Amount':2,'Teeth Sharp Normal Strength':1,
  'Gums Roughness':.2,'Teeth Roughness':.4,'Tongue Roughness':.6,
  'Gums Specular':.1,'Teeth Specular':.2,'Tongue Specular':.3,
  'Gums Detail Normal Strength':0,'Teeth Detail Normal Strength':0,'Tongue Detail Normal Strength':0,
  'Gums Micro Normal Strength':0,'Teeth Micro Normal Strength':0,'Tongue Micro Normal Strength':0,
  'Gums Micro Normal Tiling':1,'Teeth Micro Normal Tiling':1,'Tongue Micro Normal Tiliing':1}
const white=[1,1,1]
const vectors={'Tongue Basecolor Multiply':white,'Gums Basecolor Multiply':[.5,1,1],
  'Teeth Basecolor Multiply':white,'Teeth Edge Color Multiply':[1,.5,1],'Gum Line Basecolor Multiply':white}
const switches={'Use Detail Normal':true,'Use Micro Normal':true,'Use Mouth Occlusion':true,
  'Use Gum Line Adjustments':true}
const mount='/MetaHumanCharacter/'
const textureNames={BaseColor:'Teeth/Base',Normal:'Teeth/Normal','Detail Normal':'Teeth/Detail'}
const material=(changes={})=>{
  const set={scalars:{...scalars,...changes.scalars},vectors:{...vectors,...changes.vectors},
    switches:{...switches,...changes.switches},textures:{...textureNames,...changes.textures}}
  const found=value=>value===undefined?undefined:{value}
  return {scalar:name=>found(set.scalars[name]),switch:name=>found(set.switches[name]),
    vector:name=>found(set.vectors[name]&&{R:set.vectors[name][0],G:set.vectors[name][1],B:set.vectors[name][2]}),
    texture:name=>found(set.textures[name]&&mount+set.textures[name]+'.x')}
}

test('the numbers and the textures come from the material',()=>{
  const {numbers,textures}=mouthNumbers(material())
  assert.equal(textures.base,'Teeth/Base.uasset')
  assert.equal(textures.detail,'Teeth/Detail.uasset')
  assert.match(textures.masks1,/T_Teeth_Masks_001/)
  assert.equal(numbers.parts.tongue.tiling,1)
  assert.equal(numbers.parts.teeth.roughness,.4)
})

test('what the bake does not draw is refused',()=>{
  const cases=[
    [{scalars:{'Plaque Amount':.1}},/plaque/],
    [{switches:{'Use Baked Material':true}},/baked/],
    ...Object.keys(switches).map(name=>[{switches:{[name]:false}},new RegExp(name+' is off')]),
    ...['Hue','Saturation'].map(name=>[{scalars:{['Tongue Basecolor '+name]:.1}},/tongue/]),
    [{scalars:{'Tongue Basecolor Value':.9}},/tongue/],
    [{vectors:{'Tongue Basecolor Multiply':[1,.9,1]}},/tongue/],
    ...['Gums','Teeth','Tongue'].map(part=>[{scalars:{[part+' Normal Strength']:.5}},
      new RegExp(part+' Normal Strength is not 1')]),
    [{scalars:{'Teeth Roughness':undefined}},/no value of Teeth Roughness/],
    [{textures:{Normal:undefined}},/no texture Normal/]
  ]
  for(const [changes,reason] of cases)assert.throws(()=>mouthNumbers(material(changes)),reason)
})

// A texture of one colour.
const flat=(...data)=>({width:1,height:1,channels:data.length,depth:8,data})
const level=127.5
const textures=(changes={})=>({base:{width:2,height:2,channels:4,depth:8,data:Array(4).fill([188,188,188,255]).flat()},
  masks1:flat(0,0,0,0),masks2:flat(255,0,0,255),normal:flat(level,level,255,255),detail:flat(level,level,255,255),
  sharp:flat(level,level,255,255),micro:flat(level,level,255,255),...changes})
// The rows of a PNG without filters, and its channels.
function decode({bytes}){
  const view=new DataView(bytes.buffer),width=view.getUint32(16),channels={0:1,2:3,6:4}[bytes[25]]
  const idat=[]
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT')idat.push(...bytes.subarray(p+8,p+8+view.getUint32(p)))
  const rows=unzlibSync(Uint8Array.from(idat))
  return {channels,texel:(x=0,y=0)=>Array.from(rows.subarray(y*(width*channels+1)+1+x*channels,
    y*(width*channels+1)+1+(x+1)*channels))}
}
const bake=(changes,numbers={})=>{
  const made=bakeMouth(mouthNumbers(material(numbers)).numbers,textures(changes))
  return Object.fromEntries(Object.entries(made).map(([slot,map])=>[slot.slice(8),decode(map)]))
}
const linear=c=>((c/255+.055)/1.055)**2.4
const srgb=c=>Math.round(255*(c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055))
const g=linear(188)

test('each zone of the masks takes its own colour, roughness and specular',()=>{
  const gums=bake()
  assert.deepEqual(gums.Color.texel(1,1),[srgb(.5*g),188,188])
  assert.deepEqual(gums.Roughness.texel(),[0,51,0])
  assert.deepEqual(gums.Specular.texel(),[255,255,255,51])
  assert.deepEqual([gums.Color.channels,gums.Roughness.channels,gums.Specular.channels,gums.Normal.channels],[3,3,4,3])
  const teeth=bake({masks1:flat(255,0,0,0)})
  assert.deepEqual(teeth.Color.texel(),[srgb(.5*g),srgb(.5*g),srgb(.5*g)])
  assert.deepEqual([teeth.Roughness.texel()[1],teeth.Specular.texel()[3]],[102,102])
  const edge=bake({masks1:flat(255,0,0,0),masks2:flat(255,255,0,255)})
  assert.deepEqual(edge.Color.texel(),[srgb(.5*g),srgb(.25*g),srgb(.5*g)])
  const tongue=bake({masks1:flat(255,0,0,255)})
  assert.deepEqual(tongue.Color.texel(),[188,188,188])
  assert.deepEqual([tongue.Roughness.texel()[1],tongue.Specular.texel()[3]],[153,153])
  const line=bake({masks2:flat(255,0,255,255)})
  assert.equal(line.Color.texel()[1],srgb(.25*g))
  assert.equal(line.Roughness.texel()[1],Math.round(255*.3))
})

test('the occlusion darkens colour and specular by its exponent, not the roughness',()=>{
  const shaded=bake({masks2:flat(127.5,0,0,255)})
  assert.equal(shaded.Color.texel()[1],srgb(g*.25))
  assert.equal(shaded.Specular.texel()[3],Math.round(255*2*.1*.25))
  assert.equal(shaded.Roughness.texel()[1],51)
})

test('hue and saturation move the colour',()=>{
  const red={width:2,height:2,channels:4,depth:8,data:Array(4).fill([255,0,0,255]).flat()}
  const turned=bake({base:red},{scalars:{'Gums Basecolor Hue':1/3},vectors:{'Gums Basecolor Multiply':white}})
  assert.deepEqual(turned.Color.texel(),[0,255,0])
  const grey=bake({base:red},{scalars:{'Gums Basecolor Saturation':-1},vectors:{'Gums Basecolor Multiply':white}})
  assert.deepEqual(grey.Color.texel(),[255,255,255])
})

// A normal which leans by x and y, as the two channels of a texture.
const lean=(x,y)=>flat(127.5*(x+1),127.5*(y+1),255,255)
const byte=v=>Math.round(255*(v*.5+.5))

test('the normal keeps the direction of the texture and adds the parts by their strength',()=>{
  const plain=bake({normal:lean(.6,-.2)})
  const z=Math.sqrt(1-.36-.04)
  assert.deepEqual(plain.Normal.texel(),[byte(.6),byte(-.2),byte(z)])
  const sharp={scalars:{'Teeth Sharp Normal Strength':1}}
  // Only teeth at their edge take the sharp normal.
  const masked=bake({sharp:lean(0,.28),masks1:flat(255,0,0,0),masks2:flat(255,255,0,255)},sharp)
  assert.deepEqual(masked.Normal.texel(),[byte(0),byte(.28),byte(.96)])
  for(const changes of [{masks1:flat(255,0,0,0)},{masks2:flat(255,255,0,255)}])
    assert.deepEqual(bake({sharp:lean(0,.28),...changes},sharp).Normal.texel(),[128,128,255])
  for(const map of ['detail','micro']){
    const key=map==='detail'?'Gums Detail Normal Strength':'Gums Micro Normal Strength'
    assert.deepEqual(bake({[map]:lean(.28,0)}).Normal.texel(),[128,128,255],map+' off')
    assert.deepEqual(bake({[map]:lean(.28,0)},{scalars:{[key]:1}}).Normal.texel(),[byte(.28),128,byte(.96)],map)
  }
})

test('the micro normal repeats by the tiling of its zone',()=>{
  const micro={width:2,height:1,channels:4,depth:8,data:[...lean(.6,0).data,...lean(-.6,0).data]}
  const one=bake({micro},{scalars:{'Gums Micro Normal Strength':1}})
  const two=bake({micro},{scalars:{'Gums Micro Normal Strength':1,'Gums Micro Normal Tiling':2}})
  assert.ok(one.Normal.texel(0)[0]>128&&one.Normal.texel(1)[0]<128)
  assert.deepEqual(two.Normal.texel(0),two.Normal.texel(1))
})
