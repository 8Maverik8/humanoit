import {Vector3} from 'three'
import {edgeLength,insidePanel,sampleEdge} from './pattern.js'
import {jacketSettings} from './jacket-settings.js'
import {layerTree} from './cloth-contact.js'
import {armClearance,clamp,dimensions,dropAt,layOnLap,measureShirt,mix,ramp,round,sewChains,smooth,
  torsoBlock,torsoPose} from './dress-shirt.js'

// All drafting dimensions are millimetres. The jacket is cut over the same
// block as the shirt, let out for the clothes worn underneath.
const overlap=21,sideFront=.8,sideBack=.76,vent=36,roll=2.6,standBack=27,fullness=1.05
const lerp=(a,b,t)=>({x:mix(a.x,b.x,t),y:mix(a.y,b.y,t)})
const quad=(a,c,b,t)=>lerp(lerp(a,c,t),lerp(c,b,t),t)
// Both halves of a quadratic edge, cut where it crosses a draft line.
function split(a,c,b,x){
  let l=0,h=1
  for(let i=0;i<30;i++){const t=(l+h)/2;if(quad(a,c,b,t).x<x)l=t;else h=t}
  return [lerp(a,c,l),quad(a,c,b,l),lerp(c,b,l)]
}

function plan(body,frame,s){
  const base=measureShirt(body,frame),k=base.scale
  // A thin pad squares the shoulder and carries the sleeve past its tip.
  const m={...base,tip:base.tip+9*k,top:base.top+8*k,slope:base.slope*.88}
  const d=dimensions(m,{chestEase:s.chestEase,waistEase:s.waistEase,collarEase:68*k,length:0})
  d.waist=Math.max(d.chest*.8,(m.waist+s.waistEase)/4)
  d.seat=Math.max(d.chest*.94,(m.seat+s.chestEase*.8)/4)
  d.hem=m.chestY-m.hipY+92*k+s.length;d.tail=0;d.nape-=8*k
  const F=d.frontChest,B=d.backChest,waist=F+d.waistDrop,button=waist-22*k,open=button-15*k
  const width=(y,c=F)=>y<c+d.waistDrop?mix(d.chest,d.waist,smooth(ramp(c,c+d.waistDrop,y))):
    mix(d.waist,d.seat,smooth(ramp(c+d.waistDrop,c+d.hem,y)))
  // The lapel turns along a straight line from the top button to a point
  // just inside the shoulder at the neck.
  const from={x:-overlap*k,y:open},to={x:d.neckX-15*k,y:0},length=Math.hypot(to.x-from.x,to.y-from.y)
  const along={x:(to.x-from.x)/length,y:(to.y-from.y)/length},out={x:along.y,y:-along.x}
  const past=p=>(p.x-from.x)*out.x+(p.y-from.y)*out.y
  const mirror=p=>{const t=2*past(p);return {x:p.x-t*out.x,y:p.y-t*out.y}}
  // Seen from the front: the end of the seam with the collar, the corner of
  // the lapel, and the corner of the collar above the notch.
  const at=(y,w)=>{const x=mix(to.x,from.x,y/from.y);return {x:x-w*out.x,y:y-w*out.y}}
  const notch=at(104*k,s.lapel*.54*k),peak=at(114*k,s.lapel*k)
  const tip={x:notch.x+27*k,y:notch.y-22*k}
  // The neck seam bends where it meets the roll line.
  const cross=at(82*k,0),G=mirror(notch),neck={x:d.neckX,y:0}
  let l=0,h=1
  for(let i=0;i<30;i++){const t=(l+h)/2;if(past(quad(G,cross,neck,t))>0)l=t;else h=t}
  const curve={points:[{...G,cx:cross.x,cy:cross.y},neck]},total=edgeLength(curve,0)
  const q=lerp(G,cross,l),turn=edgeLength({points:[{...G,cx:q.x,cy:q.y},quad(G,cross,neck,l)]},0)/total
  return {cross,turn,G,neck,k,m,d,F,B,waist,button,open,width,from,to,along,out,past,mirror,notch,peak,tip}
}

const sides=[['Left',1],['Right',-1]]
export function draftJacket(body,frame,options={}){
  const jacket=jacketSettings(options),c=plan(body,frame,jacket),{k,m,d,F,B}=c
  const panels=[],seams=[],buttons=[],tacks=[]
  const at=(x0,y0,side=1)=>(p,q)=>({x:round(x0+side*p.x),y:round(y0+p.y),...(q?{cx:round(x0+side*q.x),cy:round(y0+q.y)}:{})})
  const add=(id,name,placement,x,y,points,extra)=>panels.push({id,name,placement,layout:{x,y},points,...extra})
  const seam=(a,i,b,j,reverse=false)=>seams.push({a:{panel:a,edge:i},b:{panel:b,edge:j,...(reverse?{start:1,end:0}:{})}})
  const P=(x,y)=>({x,y})
  const hem=F+d.hem,low=B+d.hem,shift=F-B,across=m.tip-16*k
  const [chest,waistW,seat]=[d.chest,d.waist,d.seat]
  // Rows of a vertical seam at a share of the width around the body.
  const line=(share,c)=>[P(share*chest,c),P(share*waistW,c+d.waistDrop),P(share*seat,c+d.hem)]
  const bend=(a,b,t)=>P(mix(a.x,b.x,t),mix(a.y,b.y,.5))
  const armFront=P(across,mix(d.drop,F,.58)),armCurve=P(across+2*k,F-2*k)
  const frontCut=split(armFront,armCurve,P(chest,F),sideFront*chest)
  const ab=m.tip-11*k,armBack=P(ab,mix(d.drop,B,.55)),backCurve=P(ab+3*k,B-2*k)
  const backCut=split(armBack,backCurve,P(chest,B),Math.max(sideBack*chest,mix(ab,chest,.3)))
  const [,fw,fh]=line(sideFront,F),[,bw,bh]=line(sideBack,B)
  const neck=P(d.neckX,0),G=c.mirror(c.notch),T=c.mirror(c.peak),{cross}=c
  const quarter=P(16*k,hem+4*k)
  for(const [name,s] of sides){
    const x=s>0?720:280,p=at(x,0,s)
    // Neck, shoulder, armhole, side, hem, cut-away front edge and lapel.
    add('front'+name,name+' front','front',x,0,[
      p(neck),p(P(m.tip,d.drop),P(across-2*k,mix(d.drop,armFront.y,.45))),p(armFront,frontCut[0]),
      p(frontCut[1],bend(frontCut[1],fw,.62)),p(fw,bend(fw,fh,.3)),p(fh),p(P(82*k,hem+4*k),quarter),
      p(P(-overlap*k*.6,c.button+118*k),P(-overlap*k,c.button+60*k)),p(P(c.from.x,c.button+12*k)),p(c.from,lerp(c.from,T,.55).x<c.from.x?P(mix(c.from.x,T.x,.62)-7*k,mix(c.from.y,T.y,.5)):undefined),
      p(T),{...p(G,cross),pin:true}
    ],{spacing:12})
    // Side body, from the front seam under the arm to the back seam.
    // Each row is centred on the side of the body, so the piece stands upright.
    const u=q=>P(2*chest-q.x,q.y+shift),turn=(q,w)=>P(w+chest-q.x,q.y+shift),level=(q,w)=>P(q.x+chest-w,q.y)
    const fwT=level(fw,waistW),fhT=level(fh,seat)
    const sx=x+s*230,r=at(sx,0,s),bwT=turn(bw,waistW),bhT=turn(bh,seat)
    add('side'+name,name+' side','front',sx,0,[
      r(frontCut[1],frontCut[2]),r(P(chest,F),u(backCut[2])),r(u(backCut[1]),bend(u(backCut[1]),bwT,.62)),r(bwT,bend(bwT,bhT,.3)),
      r(bhT),r(fhT,bend(fwT,fhT,.3)),r(fwT,bend(frontCut[1],fwT,.62))
    ])
    // Back. The right side carries the underlap of the vent.
    const bx=s>0?1330:1290,b=at(bx,0,s),slit=B+d.waistDrop+62*k,under=s<0&&jacket.vent
    add('back'+name,name+' back','back',bx,0,[
      {...b(P(0,d.backNeck),P(d.neckX*.64,d.backNeck)),pin:true},b(neck),b(P(m.tip,d.drop),P(ab-2*k,mix(d.drop,armBack.y,.45))),b(armBack,backCut[0]),
      b(backCut[1],bend(backCut[1],bw,.62)),b(bw,bend(bw,bh,.3)),b(bh),
      ...(under?[b(P(-vent*k,low)),b(P(-vent*k,slit+14*k))]:[b(P(0,low))]),b(P(0,slit))
    ])
    seam('front'+name,0,'back'+name,1)
    seam('front'+name,3,'side'+name,6,true);seam('front'+name,4,'side'+name,5,true)
    seam('back'+name,4,'side'+name,2);seam('back'+name,5,'side'+name,3)
  }
  seam('backLeft',8,'backRight',jacket.vent?9:8)
  if(!jacket.vent)seam('backLeft',7,'backRight',7)

  // Sleeve in two pieces. The seams run along the hollow and the back of
  // the arm, out of sight from the front.
  const length=(id,e)=>edgeLength(panels.find(p=>p.id===id),e)
  const hole=name=>length('front'+name,1)+length('front'+name,2)+length('side'+name,0)+length('side'+name,1)+length('back'+name,2)+length('back'+name,3)
  for(const [index,[name,s]] of sides.entries()){
    // Each sleeve is cut to its own arm.
    const arm=m.sleeves[name],w=(arm.bicep+52*k+jacket.sleeveEase-40)/2,target=hole(name)/2+9*k
    const cap=h=>[P(0,0),P(w*.29,0),P(w*.5,h*.42),P(w*.742,h*.92),P(w,h)]
    let lo=30*k,hi=240*k
    for(let i=0;i<24;i++){
      const h=(lo+hi)/2,[a,q,b,r,e]=cap(h),points=[{...a,cx:q.x,cy:q.y},{...b,cx:r.x,cy:r.y},e]
      if(edgeLength({points},0)+edgeLength({points},1)<target)lo=h;else hi=h
    }
    const rise=(lo+hi)/2,[c0,c1,c2,c3,c4]=cap(rise),share=.72,cut=split(c2,c3,c4,share*w)
    const start=m.tip-arm.joint,end=arm.arm+jacket.sleeveLength-15*k-start,cuff=(arm.cuff+jacket.cuffEase)/2
    const x=2050+index*760,p=at(x,0),placement=s>0?'leftArm':'rightArm',n=q=>P(-q.x,q.y),v=q=>P(2*w-q.x,q.y)
    const hand=P(share*cuff,end),elbow=P(mix(share*w,share*cuff,.42)+2*k,mix(cut[1].y,end,.5))
    add('sleeve'+name,name+' sleeve',placement,x,-start,[
      p(n(cut[1]),n(cut[0])),p(n(c2),n(c1)),p(c0,c1),p(c2,cut[0]),p(cut[1],elbow),p(hand),p(n(hand),n(elbow))
    ])
    const far=P(2*cuff-hand.x,end),knee=P(2*mix(w,cuff,.45)-elbow.x,elbow.y)
    add('underSleeve'+name,name+' under sleeve',placement,x,-start,[
      p(cut[1],cut[2]),p(c4,v(cut[2])),p(v(cut[1]),knee),p(far),p(hand,elbow)
    ])
    // Draft x turns towards the back on the left arm, the front on the right.
    const top=['sleeve'+name,'underSleeve'+name]
    const first=[[top[0],1,1,0],[top[0],0,1,0],[top[1],1,1,0]],second=[[top[0],2],[top[0],3],[top[1],0]]
    sewChains(panels,seams,[['front'+name,1],['front'+name,2],['side'+name,0]],s>0?first:second)
    sewChains(panels,seams,[['back'+name,2],['back'+name,3],['side'+name,1,1,0]],s>0?second:first)
    seam(top[0],4,top[1],4,true);seam(top[0],6,top[1],2,true)
    for(let i=0;i<3;i++){
      const y=end-(22+17*i)*k
      buttons.push({panel:top[0],...p(P((s>0?1:-1)*(mix(share*w,share*cuff,ramp(cut[1].y,end,y))-13*k),y)),size:15})
    }
  }

  // Collar, a single piece that stands at the back and joins each lapel.
  const front=length('frontLeft',11),half=front+length('backLeft',0),L=2*half,q=at(500,-420*k)
  const stand=collarRise(c,front,half),leaf=collarRows(c,front,half),outer=t=>stand(t)+leaf(t)
  // A quadratic edge through the middle of each stretch.
  const turn=front*c.turn,stops=[0,turn,front,half]
  const via=stops.slice(1).map((t1,i)=>{const t0=stops[i],t=(t0+t1)/2;return [t,2*outer(t)-(outer(t0)+outer(t1))/2]})
  const Q=(t,y)=>q(P(t*fullness,y)),V=(t,y,[u,v])=>q(P(t*fullness,y),P(u*fullness,v)),flip=([u,v])=>[L-u,v]
  add('collar','Collar','front',500,-420*k,[
    Q(0,0),Q(front,0),Q(L-front,0),Q(L,0),V(L,outer(0),flip(via[0])),V(L-turn,outer(turn),flip(via[1])),V(L-front,outer(front),flip(via[2])),
    V(half,outer(half),via[2]),V(front,outer(front),via[1]),V(turn,outer(turn),via[0]),Q(0,outer(0))
  ],{spacing:9})
  // Rows run from the wearer's left lapel, behind the neck to the right.
  seam('collar',0,'frontLeft',11)
  sewChains(panels,seams,[['collar',1]],[['backLeft',0,1,0],['backRight',0]])
  seam('collar',2,'frontRight',11,true)

  // One button is done up. The lower one stays open, as it is worn.
  const f=at(720,0),g=at(280,0,-1)
  for(const y of [c.button,c.button+98*k])buttons.push({panel:'frontLeft',...f(P(0,y)),size:20})
  tacks.push({a:{panel:'frontLeft',...f(P(0,c.button))},b:{panel:'frontRight',...g(P(0,c.button))},length:7,strength:1})
  // Worn open, the lower button still hangs over its buttonhole.
  const loose={x:0,y:c.button+98*k}
  tacks.push({a:{panel:'frontLeft',...f(loose)},b:{panel:'frontRight',...g(loose)},length:16,strength:.35})
  // Hidden stitches hold the lapels to the chest, so they stay turned when
  // the wearer leans forward.
  for(const [name,s] of sides)for(const [low,edge] of [[.06,.8],[.42,.72]]){
    const p=at(s>0?720:280,0,s),roll=lerp(c.to,c.from,mix(c.peak.y/c.from.y,1,low)),end=lerp(c.peak,c.from,low),q=lerp(roll,end,edge)
    tacks.push({a:{panel:'front'+name,...p(c.mirror(q))},b:{panel:'front'+name,...p(q)},length:round(6*k),strength:1})
  }
  // Catch each collar point to the canvas below it, just shy of the edge.
  // The stay follows the front as the wearer turns, leaving the fold free.
  for(const [name,s] of sides){
    const panel='front'+name,place=s>0?f:g
    const support=panels.find(p=>p.id===panel)
    const b={panel,...place(lerp(c.notch,c.tip,.8))}
    if(insidePanel(support,b))tacks.push({a:{panel:'collar',...Q(s>0?0:L,.8*outer(0))},b,length:round(7*k),strength:.85})
    // Keep the leaf over the crest of the shoulder. This point on the
    // seam follows the sleeve as the arm rises, unlike a pin to the skin.
    const t=clamp((collarEdge(c,1).x-d.neckX)/(m.tip-d.neckX),.18,.82)
    const a={panel:'collar',...Q(s>0?front:L-front,outer(front))}
    tacks.push({a,b:{panel,...sampleEdge(support,0,t)},length:round(5.5*k),strength:.85})
  }
  return {kind:'custom',jacket,panels,seams,tacks,pins:[],spacing:14,buttons}
}

// Follow the sewn spans after an outline edit. Inserting or removing a
// point can renumber the neckline or divide it across several edges.
function neckline({panels,seams}){
  const find=id=>panels.find(p=>p.id===id)
  const spans=seams.filter(s=>s.a.panel==='collar'||s.b.panel==='collar')
    .map(({a,b})=>a.panel==='collar'?[a,b]:[b,a])
    .sort(([a],[b])=>a.edge-b.edge||Math.min(a.start??0,a.end??1)-Math.min(b.start??0,b.end??1))
  function path(id){
    let length=0
    const parts=[]
    for(const [collar,span] of spans){
      if(span.panel!==id&&!span.panel.startsWith(id+'-'))continue
      const panel=find(span.panel)
      if(!panel?.layout)return
      const reverse=(collar.start??0)>(collar.end??1)
      const start=span.start??0,end=span.end??1,from=length
      length+=edgeLength(panel,span.edge,start,end)
      parts.push({panel,from,to:length,edge:span.edge,start:reverse?end:start,end:reverse?start:end})
    }
    if(!length)return
    return {length,at(t){
      const s=t*length,{panel,edge,from,to,start,end}=parts.find(p=>p.to>=s)??parts.at(-1)
      const p=sampleEdge(panel,edge,mix(start,end,(s-from)/(to-from||1)))
      return {x:p.x-panel.layout.x,y:p.y-panel.layout.y}
    }}
  }
  const front=path('frontLeft'),back=path('backLeft')
  if(front&&back)return {front,back,half:front.length+back.length}
}

// Marks along the roll of the lapels and the fold of the collar, so both turn
// over on clean lines.
export function jacketFolds(pattern,body,frame){
  const c=plan(body,frame,pattern.jacket),{k}=c,out=[],find=id=>pattern.panels.find(p=>p.id===id)
  const cap=Math.PI*roll*k,start=24*k,length=Math.hypot(c.to.x-c.from.x,c.to.y-c.from.y)
  const collar=find('collar'),neck=collar?.layout&&neckline(pattern)
  for(const [name,s] of sides){
    const id='front'+name,layout=find(id)?.layout
    if(!layout)continue
    const end=length-74*k,n=Math.max(1,Math.round((end-start)/(9*k)))
    for(let i=0;i<=n;i++)for(const w of [0,cap]){
      const t=mix(start,end,(i+(w?.5:0))/n)
      out.push({panel:id,x:layout.x+s*(c.from.x+t*c.along.x+w*c.out.x),y:layout.y+c.from.y+t*c.along.y+w*c.out.y})
    }
  }
  const half=neck?.half??0,rise=neck&&collarRise(c,neck.front.length,half)
  for(let i=1,n=Math.min(512,Math.round(2*half/(8*k)));i<n;i++){
    const s=2*half*i/n,h=rise(s)
    if(h>5*k)out.push({panel:'collar',x:collar.layout.x+s*fullness,y:collar.layout.y+h})
  }
  // The facing of a lapel and the leaf of the collar lie over the rest: 1 in
  // the turn itself, 2 beyond it.
  const level=past=>past>7*k?2:past>k?1:0
  const turned=(panel,p)=>{
    if(!panel.layout)return 0
    const x=p.x-panel.layout.x,y=p.y-panel.layout.y
    if(panel===collar&&rise)return level(y-rise(x/fullness))
    return panel.id.startsWith('front')&&y<c.from.y?level(c.past({x:/Right(?:-|$)/.test(panel.id)?-x:x,y})):0
  }
  return {marks:out,turned}
}

// Height of the stand along the collar seam, and the width of the leaf.
function collarRise(c,front,half){
  const {k}=c
  return s=>{
    const t=Math.min(s,2*half-s)
    return standBack*k*(t<front?.62*smooth(ramp(front*c.turn,front,t)):mix(.62,1,smooth(ramp(front,mix(front,half,.7),t))))
  }
}
// In front, the leaf ends on a straight line from the notch to the shoulder.
function collarEdge(c,f){
  const {d,k,m,tip}=c,a=Math.atan(m.slope),end={x:d.neckX+32*k*Math.cos(a),y:32*k*Math.sin(a)}
  return lerp(tip,end,f)
}
function collarRows(c,front,half){
  const rise=collarRise(c,front,half)
  // Points at even steps along the neck seam, which is not how a curve is
  // parametrized.
  const curve={points:[{...c.G,cx:c.cross.x,cy:c.cross.y},c.neck]},n=64,seam=[]
  for(let i=0,l=0;i<=n;i++){
    const p=sampleEdge(curve,0,i/n),q=seam.at(-1)?.p
    seam.push({p,l:l+=q?Math.hypot(p.x-q.x,p.y-q.y):0})
  }
  const at=f=>{
    const v=f*seam[n].l,i=Math.max(1,seam.findIndex(q=>q.l>=v-1e-6)),a=seam[i-1],b=seam[i]
    return lerp(a.p,b.p,(v-a.l)/(b.l-a.l))
  }
  const width=s=>{
    const f=s/front,p=at(f),w=c.past(p),q=w>0?c.mirror(p):p,e=collarEdge(c,f)
    // The turn of the lapel draws the seam in by the length of its bend.
    const bend=clamp(w,0,Math.PI*roll*c.k)*ramp(0,c.turn,f)
    return Math.hypot(e.x-q.x,e.y-q.y,rise(s))+bend+2*c.k*Math.sin(Math.PI*f)
  }
  return s=>{
    const t=Math.min(s,2*half-s)
    return t<front?width(t):mix(width(front),43*c.k,ramp(front,half,t))
  }
}

// The front is drafted as a round chest. Above it, over the hollow of a collar
// bone or a sloping shoulder, let it down until it nearly rests on the body.
// Cloth that starts in the air drops and crumples the collar sewn to it.
function restFront({body,rest,c,torso}){
  const none=new Vector3(),{k,m,d,F}=c
  if(!body.triangles?.length)return ()=>none
  const skin=layerTree({positions:jacketClearance(body,{...rest,restPositions:rest.positions,restJoints:rest.joints}),indices:body.triangles})
  const step=9*k,half=Math.ceil(m.tip/step),cols=2*half+1,rows=Math.ceil(F/step)+1,reach=.09,gap=11*k
  let drop=new Float32Array(cols*rows)
  const normals=[],a=new Vector3(),b=new Vector3()
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const x=(i-half)*step,top=dropAt(d,m,x),y=Math.max(j*step,top+.01),low=Math.max(y,top+4*k),e=4*k
    const p=torso(x,y),n=a.copy(torso(x+e,low)).sub(torso(x-e,low)).cross(b.copy(torso(x,low+e)).sub(torso(x,low-e))).normalize().negate().clone()
    normals.push(n)
    const [u,v,w]=[n.x*reach,n.y*reach,n.z*reach]
    const room=reach*1000*skin.sweep(p.x*.001,p.y*.001,p.z*.001,-u,-v,-w,0)
    // Keep the shoulder line, the armhole and the fall below the chest.
    const share=(1-smooth(ramp(m.tip*.72,m.tip*.95,Math.abs(x))))*(1-smooth(ramp(F*.45,F*.95,y)))
    drop[j*cols+i]=room<reach*999?Math.max(0,room-gap)*share:0
  }
  // Canvas spans a hollow. Spread the drop wide, but never let the cloth
  // closer to the body than that.
  const most=drop,spread=22
  for(let pass=0;pass<spread;pass++)drop=drop.map((_,at)=>{
    const r=Math.floor(at/cols),q=at%cols
    let sum=0,all=0
    for(let v=Math.max(0,r-1);v<=Math.min(rows-1,r+1);v++)for(let u=Math.max(0,q-1);u<=Math.min(cols-1,q+1);u++){sum+=drop[v*cols+u];all++}
    return pass<spread-3?Math.min(most[at],sum/all):sum/all
  })
  return (x,y)=>{
    const q=clamp(x/step+half,0,cols-1.001),r=clamp(y/step,0,rows-1.001),i=Math.floor(q),j=Math.floor(r),out=new Vector3()
    if(y>=F)return out
    for(const [u,v,w] of [[0,0,(1-q+i)*(1-r+j)],[1,0,(q-i)*(1-r+j)],[0,1,(1-q+i)*(r-j)],[1,1,(q-i)*(r-j)]]){
      const at=(j+v)*cols+i+u
      out.addScaledVector(normals[at],-w*drop[at])
    }
    return out.multiplyScalar(smooth(ramp(0,24*k,y-dropAt(d,m,x))))
  }
}

export function jacketLayout(pattern,body,frame,fit,sections){
  const s=pattern.jacket,c=plan(body,frame,s),{k,m,d,F,B}=c
  const rest={...frame,positions:frame.restPositions??frame.positions,joints:frame.restJoints??frame.joints}
  const raw=torsoBlock(m,{...d,tail:0},body,rest,fit,sections,15,true).torso
  // Heavy cloth and its canvas bridge the muscles. Even out the block over a
  // hand's width below the chest, where it follows every section of the body.
  const kernel=[1,4,6,4,1]
  const even=(x,y,back)=>{
    const step=26*k*smooth(ramp(-105*k,-15*k,y-(back?B:F)))
    if(step<.5)return raw(x,y,back)
    const p=new Vector3()
    kernel.forEach((w,i)=>p.addScaledVector(raw(x,y+(i-2)*step,back),w/16))
    return p
  }
  const rested=restFront({body,rest,c,torso:(x,y)=>even(x,y,false)})
  const torso=(x,y,back)=>back?even(x,y,true):even(x,y,false).add(rested(x,y))
  // A point of the cloth, and its direction away from the body.
  const surface=(x,y,back)=>{
    // Read the slope from inside the block, never across the shoulder line.
    const e=4*k,at=(x,y)=>torso(x,Math.max(y,dropAt(d,m,x)+.01),back),low=Math.max(y,dropAt(d,m,x)+e)
    const p=at(x,y),n=at(x+e,low).sub(at(x-e,low)).cross(at(x,low+e).sub(at(x,low-e))).normalize()
    return {p,n:back?n:n.negate()}
  }
  // The left front closes over the right one, and the left back over the
  // underlap of the vent.
  const lift=(side,x,y,back)=>back?
    (side>0&&s.vent?1:0)*4.5*k*(1-smooth(ramp(vent*k,vent*2.6*k,x)))*smooth(ramp(B+d.waistDrop,B+d.waistDrop+62*k,y)):
    side>0?9*k*(1-smooth(ramp(26*k,130*k,x)))*smooth(ramp(c.open-150*k,c.open-40*k,y)):0
  const block=(side,x,y,back,height=0)=>{
    const {p,n}=surface(side*x,y,back)
    return p.addScaledVector(n,height+lift(side,x,y,back))
  }
  function front(side,x,y){
    const p={x,y},s=y<c.open+2*k?c.past(p):0
    if(s<=0)return block(side,x,y,false)
    // Around the turn of the lapel, then flat along the chest.
    const r=roll*k*smooth(ramp(-4*k,46*k,c.open-y)),q={x:x-s*c.out.x,y:y-s*c.out.y}
    const arc=Math.PI*r,t=s<arc?r*Math.sin(s/(r||1)):arc-s,h=s<arc?r*(1-Math.cos(s/(r||1))):2*r
    return block(side,q.x+t*c.out.x,q.y+t*c.out.y,false,h)
  }
  const collar=collarLayout(pattern,c,block,front)
  const pose=torsoPose(body,rest,frame,m),lap=layOnLap(body,rest,frame,d,m)
  const metres=wrap=>(dx,dy)=>pose(wrap(dx,dy).multiplyScalar(.001))
  return panel=>{
    const {id,layout}=panel
    if(!layout)return
    const side=/Right(?:-|$)/.test(id)?-1:1
    if(id==='collar'&&collar)return metres(collar)
    if(id.startsWith('front')){
      const wrap=metres((dx,dy)=>front(side,side*dx,dy))
      return lap?lap(wrap):wrap
    }
    if(id.startsWith('back'))return metres((dx,dy)=>block(side,side*dx,dy,true))
    if(id.startsWith('side'))return metres((dx,dy)=>{
      const w=c.width(dy),x=side*dx+w-d.chest
      return x<=w?block(side,x,dy,false):block(side,2*w-x,dy-(F-B),true)
    })
  }
}

// Rows across the collar, along its seam. Removing the collar leaves the
// fronts, sides and back in their original arrangement.
function collarLayout(pattern,c,block,front){
  const neck=neckline(pattern)
  if(!neck)return
  const {k,m,d}=c,L1=neck.front.length,half=neck.half,rise=collarRise(c,L1,half),leaf=collarRows(c,L1,half)
  const up=new Vector3(0,1,0),centre=new Vector3(0,0,m.neck.z),count=64
  const chain=[]
  for(let i=0;i<=80;i++){
    const edge=i<=40?neck.front.at(i/40):neck.back.at((i-40)/40)
    const prev=chain.at(-1)
    chain.push({...edge,s:prev?prev.s+Math.hypot(edge.x-prev.x,edge.y-prev.y):0})
  }
  const total=chain.at(-1).s
  const row=(side,s)=>{
    let i=1
    while(i<80&&chain[i].s<s)i++
    const a=chain[i-1],b=chain[i],t=clamp((s-a.s)/(b.s-a.s||1),0,1),x=mix(a.x,b.x,t),y=mix(a.y,b.y,t),back=s>L1
    const seam=back?block(side,x,y,true):front(side,x,y),h=rise(s)
    const lean=seam.clone().sub(centre).setY(0).normalize()
    const fold=seam.clone().addScaledVector(up,h*.97).addScaledVector(lean,-h*.2)
    // The leaf falls away from the neck along the shoulder, and turns with
    // the neckline towards the notch in front and straight down behind.
    const at=!back&&c.past({x,y})>0?c.mirror({x,y}):{x,y},f=back?ramp(L1,total,s):s/L1,goal=back?null:collarEdge(c,f)
    const angle=back?mix(Math.atan(m.slope),Math.PI/2,f**.8):Math.atan2(goal.y-at.y,goal.x-at.x)
    const reach=t=>{
      const px=at.x+t*Math.cos(angle),py=Math.max(at.y+t*Math.sin(angle),dropAt(d,m,px)+k)
      return block(side,px,py,back,(2*roll+(back?2.5:2.5*smooth(f)))*k)
    }
    const width=leaf(s)
    let l=0,g=width*1.6
    for(let i=0;i<16;i++){const t=(l+g)/2;if(reach(t).distanceTo(fold)<width)l=t;else g=t}
    const edge=reach(l)
    // The leaf follows the shoulder below it all the way.
    const start=fold.clone().sub(reach(0))
    const lay=Array.from({length:7},(_,i)=>reach(l*i/6).addScaledVector(start,(1-i/6)**2.5))
    return {seam,fold,edge,lay}
  }
  const bands=sides.map(([,side])=>Array.from({length:count+1},(_,i)=>row(side,total*i/count)))
  // The leaf turns the corner of the shoulder in one sweep. Even out its rows
  // there, more towards the outer edge. Both halves meet behind the neck.
  for(const band of bands)for(let pass=0;pass<8;pass++){
    const old=band.map(r=>r.lay.map(p=>p.clone()))
    for(let i=1;i<=count;i++)for(let j=1;j<7;j++){
      const next=i<count?old[i+1][j]:old[i-1][j].clone().setX(-old[i-1][j].x)
      band[i].lay[j].lerp(old[i-1][j].clone().add(next).multiplyScalar(.5),j/12)
    }
  }
  const between=(band,s,key)=>{
    const v=clamp(s/total,0,1)*count,i=Math.min(count-1,Math.floor(v))
    return key(band[i]).clone().lerp(key(band[i+1]),v-i)
  }
  return (dx,dy)=>{
    const at=dx/fullness,left=at<=half,s=clamp(left?at:2*half-at,0,half)/half*total,band=bands[left?0:1]
    const h=rise(s),w=leaf(s),a=between(band,s,b=>b.seam)
    if(h>0&&dy<h)return a.lerp(between(band,s,b=>b.fold),Math.max(0,dy)/h)
    const t=6*clamp((dy-h)/w,0,1),i=Math.min(5,Math.floor(t))
    return between(band,s,b=>b.lay[i]).lerp(between(band,s,b=>b.lay[i+1]),t-i)
  }
}

// Give the skin room for a shirt below the jacket, for the arrangement and
// the solver only.
export function jacketClearance(body,frame,amount=7){
  const p=armClearance(body,frame,26),t=body.triangles
  if(!t?.length||!body.jointNames)return p
  const rest=frame.restPositions??frame.positions,out=p.slice(),normals=new Float32Array(p.length)
  const a=new Vector3(),b=new Vector3(),n=new Vector3()
  for(let i=0;i<t.length;i+=3){
    a.fromArray(p,3*t[i]);b.fromArray(p,3*t[i+1]).sub(a);n.fromArray(p,3*t[i+2]).sub(a);b.cross(n)
    for(let e=i;e<i+3;e++)for(let c=0;c<3;c++)normals[3*t[e]+c]+=b.getComponent(c)
  }
  const joints=frame.restJoints??frame.joints,y=name=>joints[3*body.jointNames.indexOf(name)+1]
  const scale=(y('neck_01')-y('thigh_l'))/.515,top=y('neck_01')+.055*scale,hand=body.regions?.hand
  for(let i=0;i<p.length;i+=3){
    // Most of all around the neck, for the folded collar of the shirt.
    const h=rest[i+1],near=smooth(ramp(top-.085*scale,top-.035*scale,h))
    const room=(amount+2*near)*.001*scale*(1-smooth(ramp(top,top+.05*scale,h)))*(1-ramp(0,.5,hand?.[i/3]||0))
    if(!room)continue
    n.fromArray(normals,i).normalize()
    for(let c=0;c<3;c++)out[i+c]+=room*n.getComponent(c)
  }
  return out
}
