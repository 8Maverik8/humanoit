// What a preset keeps of a style. Each kind of style reads its look from a
// project, checks a saved one, tells two apart and puts one on. original(state)
// is the look the style has of its own, and color(look) the color a look has of
// its own, if any. key(look) is equal for looks which show the same. A look is
// plain data, as it lies on disk. read shares it with the project, so a look
// which is kept is copied first.
import {Color} from 'three'
import {canonical} from '../platform/library-file.js'
import {lashColor} from '../portrait/lash-color.js'
import {browKeys} from '../app/reset.js'
import {defaults} from '../portrait/complexion.js'
import {lashSettings} from '../portrait/head-properties.js'
import {settings,validateGroom,defaultAccent} from './curves.js'
import {detailDefaults} from './strand-detail.js'
import {checkedGrooms,groomSlots} from './groom/project.js'
import {groomDefaults} from './groom/render.js'

const isColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)
const passes=check=>{try{check();return true}catch{return false}}

// A click on the style which is worn puts its own look back: one step, which
// keeps the camera and headwear, and none where nothing differs.
export function restoreLook(ctx,look){
  const own=look.original(ctx.s)
  if(look.key(look.read(ctx.s))!==look.key(own))ctx.edit(state=>look.apply(state,own),'commit',{panel:true})
}

// The name and ID of the worn style, which a preset neither keeps nor changes.
const identity=['title','libraryId','recentId']
const part=(groom,own)=>Object.fromEntries(Object.entries(groom??{}).filter(([key])=>identity.includes(key)===own))

// The whole recipe and the color. cut is the one of the style, mesh whether it
// has one. A preset of a style which is still to be loaded needs no original.
export function hairLook({cut,mesh,original}){
  // A recipe gains the defaults only once they are touched, and the renderer
  // reads an absent setting as one of these.
  const recipe=groom=>{
    const own=part(groom,false)
    return canonical({...settings(cut),...detailDefaults,strandDetail:false,renderMode:'hybrid',accent:defaultAccent,
      adaptiveStrands:!!own.strandOnly,...own})
  }
  return {
    original,
    color:look=>look.color?.toLowerCase(),
    read:state=>({groom:part(state.look.groom,false),color:state.look.hairColor}),
    valid:({groom,color})=>isColor(color)&&!!groom&&!groom.pending&&groom.cut===cut&&
      passes(()=>validateGroom(groom,mesh)),
    key:({groom,color})=>recipe(groom)+' '+color?.toLowerCase(),
    // The mesh, headwear and strands stay as they are.
    apply(state,{groom,color}){
      state.look.groom={...structuredClone(part(groom,false)),...part(state.look.groom,true)}
      state.look.hairColor=color
    }
  }
}

// Color and thickness of MetaHuman strands, and for hair its length and density.
// The color null follows the file.
export function strandLook(slot){
  const keys=slot==='hair'?['color','width','length','density']:['color','width']
  const full=look=>Object.fromEntries(keys.map(key=>[key,look?.[key]??groomDefaults[key]]))
  return {
    color:look=>look?.color?.toLowerCase(),
    original:()=>full(),
    read:state=>full(state.look.grooms?.[slot]),
    valid:look=>passes(()=>checkedGrooms({[slot]:look},{[groomSlots[slot]]:{}})),
    key:look=>{
      const {color,...shape}=full(look)
      return canonical(shape)+' '+(color?.toLowerCase()??'')
    },
    // Only what differs from the default is kept, and shine and shadow stay.
    apply(state,look){
      const next={...state.look.grooms?.[slot]},to=full(look),from=full()
      for(const key of Object.keys(to)){
        if(to[key]===from[key])delete next[key]
        else next[key]=to[key]
      }
      const grooms={...state.look.grooms,[slot]:next}
      if(!Object.keys(next).length)delete grooms[slot]
      if(Object.keys(grooms).length)state.look.grooms=grooms
      else delete state.look.grooms
    }
  }
}

// The settings under Adjust of the built-in brows. An absent one is its default,
// and brows without a color follow the hair.
const browDefaults={browColor:null,browDensity:defaults.browDensity,browFill:0,browLength:defaults.browLength,
  browSoftness:defaults.browSoftness}
export function browLook(){
  const full=look=>Object.fromEntries(browKeys.map(key=>[key,look?.[key]??browDefaults[key]]))
  return {
    color:look=>full(look).browColor?.toLowerCase(),
    // The brows of a new character start with this color.
    original:()=>({...full(),browColor:defaults.browColor}),
    read:state=>full(state.look),
    valid:look=>Object.entries(full(look)).every(([key,value])=>key==='browColor'?value===null||isColor(value):
      Number.isFinite(value)&&value>=0&&value<=100),
    key:look=>{
      const {browColor,...shape}=full(look)
      return canonical(shape)+' '+(browColor?.toLowerCase()??'')
    },
    apply(state,look){
      for(const [key,value] of Object.entries(full(look))){
        if(value===browDefaults[key])delete state.look[key]
        else state.look[key]=value
      }
      state.look.shade='studio'
    }
  }
}

// The sliders of the eyelashes store single precision, so compare as such.
const single=value=>Array.isArray(value)?value.map(single):typeof value==='number'?Math.fround(value):value
export function lashLook(){
  return {
    color:look=>'#'+new Color(...lashColor(lashSettings(look))).getHexString(),
    original:()=>lashSettings(),
    read:state=>lashSettings(state.look.creatorLashes),
    valid:look=>passes(()=>lashSettings(look)),
    key:look=>canonical(Object.fromEntries(Object.entries(lashSettings(look)).map(([key,value])=>[key,single(value)]))),
    apply(state,look){
      state.look.creatorLashes=lashSettings(look)
      state.look.shade='studio'
    }
  }
}
