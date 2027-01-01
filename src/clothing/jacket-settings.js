import {isSheer} from './shader-settings.js'

// Millimetres as [min, max, default]. Ease is the room added around the whole
// body or limb, over any clothes underneath.
export const jacketFits={
  Slim:{chestEase:150,waistEase:120,sleeveEase:105},
  Regular:{chestEase:185,waistEase:165,sleeveEase:125},
  Relaxed:{chestEase:240,waistEase:240,sleeveEase:150}
}
export const jacketRanges={
  chestEase:[110,320,185],waistEase:[90,340,165],sleeveEase:[80,220,125],length:[-140,120,0],
  sleeveLength:[-60,50,0],lapel:[60,105,82],cuffEase:[60,170,100]
}
export function jacketSettings(input={}){
  return {...Object.fromEntries(Object.entries(jacketRanges).map(([k,[a,b,v]])=>
    [k,Number.isFinite(input[k])?Math.max(a,Math.min(b,input[k])):v])),vent:input.vent!==false}
}

// Check the panels, so transparent hardware alone never changes coverage.
export function opaqueJacket({pattern,regions}){
  return pattern.panels.every(({id})=>{
    const m=(regions[id]??regions.whole).material
    return m?.opacity===1&&!m.opacityMap&&!isSheer(m.shader)
  })
}
