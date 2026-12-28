// The turned edges that carry a visible line of thread, by sewn piece.
const fronts=[6,7,8,9,10],collar=[3,4,5,6,7,8,9,10]
export function stitchedEdges(pattern,{id,points}={}){
  if(pattern?.shirt&&points?.length===4){
    if(id==='placket')return [1,3]
    if(id==='cuffLeft'||id==='cuffRight')return [0,2]
  }
  if(pattern?.jacket){
    if((id==='frontLeft'||id==='frontRight')&&points?.length===12)return fronts
    if(id==='collar'&&points?.length===11)return collar
  }
}
export const stitchedPanel=(pattern,id)=>!!stitchedEdges(pattern,pattern?.panels.find(p=>p.id===id))
