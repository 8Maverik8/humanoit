// The slider expresses transparency, not opacity. A fully solid probe
// must participate in opaque depth testing; a hidden probe still indents
// the skin because this helper only changes its visualization.
export const defaultProbeTransparency=51
export function applyProbeTransparency(mesh,value,hasProbe){
  const percent=Number.isFinite(value)?Math.max(0,Math.min(100,value)):defaultProbeTransparency
  const material=mesh.material,transparent=percent>0
  material.opacity=1-percent/100
  if(material.transparent!==transparent){
    material.transparent=transparent
    material.needsUpdate=true
  }
  material.depthWrite=!transparent
  mesh.visible=!!hasProbe&&percent<100
  return percent
}
