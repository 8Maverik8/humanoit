import {BufferAttribute,BufferGeometry,CapsuleGeometry,Quaternion,Vector3} from 'three'
import {visitBodyAnatomy,buildBodyTree} from '../../src/character/body-tree.js'

// Entirely synthetic geometry and joint locations; no character asset.
export function pressureFixture(){
  const jointNames=[]
  visitBodyAnatomy(name=>{jointNames.push(name);return jointNames.length-1})
  const body={engine:'epic',jointNames,...buildBodyTree(jointNames,2)}
  const j=new Float32Array(jointNames.length*3)
  const q=Float32Array.from({length:jointNames.length*4},(_,i)=>i%4===3?1:0)
  const ids=Object.fromEntries(jointNames.map((name,i)=>[name,i]))
  const at=name=>new Vector3().fromArray(j,3*ids[name])
  const place=(name,p)=>j.set(p,3*ids[name])
  for(const [id,p] of Object.entries({root:[0,0,0],pelvis:[0,.88,0],
    spine_01:[0,1.03,0],spine_02:[0,1.13,0],spine_03:[0,1.23,0],
    spine_04:[0,1.32,0],spine_05:[0,1.42,0],neck_01:[0,1.48,0],
    neck_02:[0,1.54,0],head:[0,1.6,0]}))place(id,p)
  const specs=[
    ['pelvis',[0,.92,0],[.14,.10,.09]],
    ['spine_01',[0,1.13,0],[.115,.11,.08]],
    ['spine_03',[0,1.36,0],[.16,.14,.085]],
    ['neck_01',[0,1.54,0],[.045,.052,.045]],
    ['head',[0,1.67,0],[.075,.105,.085]]
  ]
  for(const side of ['l','r']){
    const x=side==='l'?1:-1
    const put=(name,a)=>place(name+'_'+side,[x*a[0],a[1],a[2]])
    put('upperarm',[.21,1.39,0]);put('lowerarm',[.48,1.39,0]);put('hand',[.72,1.39,0]);put('middle_01',[.79,1.39,0])
    put('thigh',[.105,.88,0]);put('calf',[.105,.48,0]);put('foot',[.105,.08,0]);put('ball',[.105,.04,.12])
    for(const [name,center,radii,tip] of [
      ['upperarm',[.345,1.39,0],[.065,.132,.06],'lowerarm'],
      ['lowerarm',[.60,1.39,0],[.045,.12,.046],'hand'],
      ['hand',[.78,1.39,0],[.041,.075,.026],'middle_01'],
      ['thigh',[.105,.68,0],[.075,.20,.08],'calf'],
      ['calf',[.105,.28,0],[.056,.20,.06],'foot'],
      ['foot',[.105,.045,.09],[.05,.085,.04],'ball']
    ])specs.push([name+'_'+side,[x*center[0],...center.slice(1)],radii,tip+'_'+side])
  }
  const positions=[],triangles=[],jointIds=[],weights=[],offsets=[0],parts={}
  for(const [joint,center,[rx,ry,rz],tip] of specs){
    const y=tip?at(tip).sub(at(joint)).normalize():new Vector3(0,1,0)
    const rot=new Quaternion().setFromUnitVectors(new Vector3(0,1,0),y)
    const cap=Math.min(ry,Math.sqrt(rx*rz)),shaft=ry-cap
    const geometry=new CapsuleGeometry(1,2*shaft/cap,8,20)
    const start=positions.length/3,p=geometry.attributes.position,v=new Vector3()
    for(let i=0;i<p.count;i++){
      v.fromBufferAttribute(p,i)
      v.multiply(new Vector3(rx,cap,rz)).applyQuaternion(rot).add(new Vector3(...center))
      positions.push(...v.toArray());jointIds.push(ids[joint]);weights.push(1);offsets.push(jointIds.length)
    }
    for(const i of geometry.index.array)triangles.push(start+i)
    parts[joint]={start,end:positions.length/3}
    geometry.dispose()
  }
  const frame={restPositions:Float32Array.from(positions),positions:Float32Array.from(positions),
    restJoints:j.slice(),joints:j.slice(),restRotations:q.slice(),rotations:q.slice(),
    skin:{offsets:Uint32Array.from(offsets),jointIds:Uint16Array.from(jointIds),weights:Float32Array.from(weights)}}
  body.triangles=Uint32Array.from(triangles)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(frame.positions,3))
  geometry.setIndex(new BufferAttribute(body.triangles,1));geometry.computeVertexNormals()
  return {body,frame,geometry,ids,parts}
}
