// The turned edges that carry a visible line of thread, by sewn piece.
export function stitchedEdges(pattern,{id,points}={}){
  if(pattern?.shirt&&points?.length===4){
    if(id==='placket')return [1,3]
    if(id==='cuffLeft'||id==='cuffRight')return [0,2]
  }
  if(pattern?.jacket&&['frontLeft','frontRight','collar'].includes(id)){
    // A split along the lapel or neckline moves subsequent edge numbers.
    // Follow the free run from the cut-away hem to the collar seam.
    const joins=pattern.seams.filter(({a,b})=>a.panel===id||b.panel===id)
      .map(({a,b})=>a.panel===id?[a,b]:[b,a])
    const sewn=new Set(joins.map(([a])=>a.edge))
    const start=id==='collar'?0:2+Math.max(...joins.filter(([,b])=>b.panel.startsWith('side')).map(([a])=>a.edge))
    const end=id==='collar'?points.length:Math.min(...joins.filter(([,b])=>b.panel==='collar').map(([a])=>a.edge))
    if(!Number.isFinite(start)||!Number.isFinite(end))return
    const free=points.map((_,i)=>i).filter(i=>i>=start&&i<end&&!sewn.has(i))
    if(free.length)return free
  }
}
export const stitchedPanel=(pattern,id)=>!!stitchedEdges(pattern,pattern?.panels.find(p=>p.id===id))
