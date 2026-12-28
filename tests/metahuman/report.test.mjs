import test from 'node:test'
import assert from 'node:assert/strict'
import {checkedReport,replaceRows} from '../../src/metahuman/report.js'

const row=(part,read='read',use='applied',more={})=>({part,read,use,...more})
const report=(rows,more={})=>({version:1,name:'Hero',engineVersion:'5.6',rows,...more})
const size=v=>new TextEncoder().encode(JSON.stringify(v)).length

test('a report keeps the known fields only',()=>{
  const input=report([row('face state','read','applied',{source:'character',reason:'',deviation:7,extra:'x'}),
    row('a','maybe'),row('b','read','maybe'),row(''),null,'text',row(3)],{extra:1})
  assert.deepEqual(checkedReport(input),report([row('face state','read','applied',{source:'character'})]))
})

test('a saved report does not change when it is checked again',()=>{
  const checked=checkedReport(report([row('a','unread','not-applied',{reason:'<img src=x onerror=alert(1)>'})]))
  assert.equal(checked.rows[0].reason,'<img src=x onerror=alert(1)>')
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(checked))),checked)
})

test('what is not a report is dropped',()=>{
  for(const input of [undefined,null,1,'text',[],{},report('rows'),report([],{version:2})])
    assert.equal(checkedReport(input),undefined)
  assert.deepEqual(checkedReport(report([],{name:5,engineVersion:null})),report([],{name:'',engineVersion:''}))
})

test('long strings, many rows and large reports are limited',()=>{
  const long='é'.repeat(5000)
  const some=checkedReport(report(Array.from({length:300},(_,i)=>row('part '+i)),{name:long}))
  assert.equal(some.rows.length,200)
  assert.equal(some.name.length,300)
  const full=checkedReport(report(Array.from({length:200},()=>row(long,'read','applied',{source:long,reason:long,deviation:long}))))
  assert.ok(full.rows.length>0&&full.rows.length<200)
  assert.ok(size(full)<=1e5,String(size(full)))
  assert.equal(full.rows[0].reason.length,300)
})

test('rows of some parts are replaced where the first of them was',()=>{
  const before=report([row('a'),row('Hair','needs-epic','not-applied'),row('b'),row('Eyelashes','absent','not-applied'),row('c')])
  const copy=structuredClone(before)
  const after=replaceRows(before,['Hair','Eyelashes'],[row('Eyelashes','read','applied',{source:'x',reason:''}),row('Hair')])
  assert.deepEqual(after.rows,[row('a'),row('Eyelashes','read','applied',{source:'x'}),row('Hair'),row('b'),row('c')])
  assert.deepEqual(before,copy)
  assert.deepEqual(replaceRows(report([row('a')]),['Hair'],[row('Hair')]).rows,[row('a'),row('Hair')])
})

test('rows which a function picks, those of one item, are replaced and no others',()=>{
  const one='/Game/one',two='/Game/two'
  const before=report([row('outfit','read','applied',{source:two}),row('Outfits','unread','not-applied',{source:one}),
    row('outfit','read','applied',{source:'/Game/three'}),row('outfit hidden skin','unread','not-applied',{source:one})])
  const added=[row('outfit','read','applied',{source:one})]
  assert.deepEqual(replaceRows(before,item=>item.source===one,added).rows,[before.rows[0],...added,before.rows[2]])
})

test('replaced rows stay within the limits, and the rows left out are counted',()=>{
  const last=n=>row('report','read','not-applied',{reason:n+' more rows were left out.'})
  const full=report([row('Hair','needs-epic','not-applied'),...Array.from({length:198},(_,i)=>row('part '+i)),last(7)])
  const added=Array.from({length:4},()=>row('Hair'))
  const after=replaceRows(full,['Hair'],added)
  assert.equal(after.rows.length,200)
  assert.deepEqual(after.rows.slice(0,4),added)
  assert.equal(after.rows.at(-2).part,'part 194')
  assert.deepEqual(after.rows.at(-1),last(10))
  assert.deepEqual(checkedReport(JSON.parse(JSON.stringify(after))),after)
  // The size limit counts as the row limit does.
  const long='é'.repeat(300)
  const heavy=report(Array.from({length:150},(_,i)=>row('part '+i,'read','applied',{reason:long})))
  const next=replaceRows(heavy,['Hair'],[row('Hair','read','applied',{reason:long,source:long,deviation:long})])
  assert.ok(size(next)<=1e5)
  assert.ok(next.rows.some(item=>item.part==='Hair'))
  assert.equal(next.rows.at(-1).reason,(151-(next.rows.length-1))+' more rows were left out.')
})

test('pictures are kept for the items of the rows, within their limits',()=>{
  const url=n=>'data:image/jpeg;base64,'+'A'.repeat(n)
  const sources=Array.from({length:14},(_,i)=>'/Game/item'+i)
  const rows=sources.map(source=>row('Outfits','unread','not-applied',{source}))
  const pictures={'/Game/other':url(4),[sources[0]]:url(19977),[sources[1]]:url(19978),
    [sources[2]]:'data:image/png;base64,AAAA',[sources[3]]:url(4)+'"',[sources[4]]:5}
  assert.deepEqual(Object.keys(checkedReport(report(rows,{pictures})).pictures),[sources[0]])
  const many=Object.fromEntries(sources.map(source=>[source,url(4)]))
  assert.equal(Object.keys(checkedReport(report(rows,{pictures:many})).pictures).length,12)
  for(const none of [undefined,'text',[],{}])assert.ok(!('pictures' in checkedReport(report(rows,{pictures:none}))))
})

test('pictures do not push rows out',()=>{
  const long='é'.repeat(300)
  const rows=Array.from({length:150},(_,i)=>row('part '+i,'read','applied',{source:'/Game/item'+i,reason:long}))
  const pictures=Object.fromEntries(Array.from({length:12},(_,i)=>['/Game/item'+i,'data:image/jpeg;base64,'+'A'.repeat(19000)]))
  const bare=checkedReport(report(rows)),full=checkedReport(report(rows,{pictures}))
  assert.equal(full.rows.length,bare.rows.length)
  const next=replaceRows(full,['Hair'],[row('Hair')])
  assert.equal(next.rows.length,replaceRows(bare,['Hair'],[row('Hair')]).rows.length)
  assert.deepEqual(next.pictures,pictures)
})
