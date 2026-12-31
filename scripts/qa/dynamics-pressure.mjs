import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'

const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},
  // The pressure fixture supplies its own synthetic body. Importing the
  // inspector must not start a request for the private character tables.
  plugins:[{name:'synthetic-pressure',enforce:'pre',load(id){
    if(id.endsWith('/src/epic/tables.js'))return 'export default {}'
    if(id.endsWith('/src/posing/solver-data.js'))return 'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'
  }}],
  optimizeDeps:{entries:['scripts/qa/dynamics-pressure.html']}})
let browser
try{
  await server.listen()
  const executablePath=process.env.CHROMIUM_PATH||(['/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync))
  browser=await chromium.launch(executablePath?{executablePath,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']}:{channel:'chrome'})
  const page=await browser.newPage({viewport:{width:980,height:740}})
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/scripts/qa/dynamics-pressure.html')
  await page.waitForFunction(()=>window.pressureQA).catch(e=>{throw errors.length?Error(errors.join('\n')):e})
  const read=()=>page.evaluate(()=>pressureQA.state())
  const slider=page.getByRole('slider',{name:'Probe transparency'})
  assert.equal(await slider.isVisible(),false)
  await page.getByRole('checkbox',{name:'Show probe',exact:true}).check()
  assert.equal(await slider.isVisible(),true)
  // The label, control and value must share one row, including at a narrow panel.
  for(const width of [320,240]){
    await page.locator('#tools').evaluate((el,w)=>el.style.width=w+'px',width)
    const layout=await slider.evaluate(el=>{
      const row=el.parentElement,[label,bar,value]=row.children
      const bounds=[label,bar,value].map(x=>x.getBoundingClientRect())
      return {centers:bounds.map(r=>r.top+r.height/2),left:bounds.map(r=>r.left),
        right:bounds.map(r=>r.right),barWidth:bounds[1].width}
    })
    assert.ok(Math.max(...layout.centers)-Math.min(...layout.centers)<2)
    assert.ok(layout.right[0]<=layout.left[1]&&layout.right[1]<=layout.left[2])
    assert.ok(layout.barWidth>20)
  }
  const before=await read()
  assert.equal(before.opacity,.49);assert.equal(before.hasProbe,true)
  await slider.focus();await slider.press('End')
  const invisible=await read()
  assert.equal(invisible.opacity,0);assert.equal(invisible.visible,false)
  assert.equal(invisible.maximum,before.maximum);assert.equal(invisible.updates,before.updates)
  await slider.press('Home')
  const solid=await read()
  assert.equal(solid.opacity,1);assert.equal(solid.visible,true)
  assert.equal(solid.transparent,false);assert.equal(solid.depthWrite,true)
  await page.getByRole('checkbox',{name:'Show probe',exact:true}).uncheck()
  assert.equal(await slider.isVisible(),false)
  await page.evaluate(()=>pressureQA.page('Pressure'))
  const psi=page.getByRole('slider',{name:'Pressure',exact:true})
  const noLoad=await read()
  assert.equal(await psi.isVisible(),false)
  await page.getByRole('checkbox',{name:'Enable external pressure'}).check()
  assert.equal(await psi.isVisible(),true)
  await psi.focus();await psi.press('End')
  await page.waitForFunction(()=>pressureQA.state().pressure?.psi===20)
  const loaded=await read()
  assert.ok(loaded.maximum>.001)
  assert.equal(loaded.updates,noLoad.updates,'a PSI edit must not run another outfit update')
  assert.deepEqual(loaded.authored,noLoad.authored)
  assert.deepEqual(loaded.bake,noLoad.bake)
  assert.equal('externalPressure' in loaded.authored,false);assert.equal('externalPressure' in loaded.bake,false)
  await page.getByRole('checkbox',{name:'Enable external pressure'}).uncheck()
  assert.equal(await psi.isVisible(),false)
  assert.equal((await read()).maximum,0)
  await page.getByRole('checkbox',{name:'Enable external pressure'}).check()
  assert.ok((await read()).maximum>.001)
  await page.evaluate(()=>pressureQA.page('Probe'))
  assert.equal((await read()).pressure.psi,20)
  await page.evaluate(()=>pressureQA.page('Material'))
  assert.equal((await read()).pressure.psi,20)
  await page.evaluate(()=>pressureQA.page('Shape','Body'))
  assert.equal((await read()).pressure.psi,20)
  await page.evaluate(()=>pressureQA.rebind())
  assert.equal((await read()).pressure.psi,20)
  await page.evaluate(()=>pressureQA.page('Library','Animation'))
  const cached=await page.evaluate(()=>pressureQA.decoded())
  assert.equal(cached.sourceUnchanged,true);assert.equal(cached.sourcePressure,null)
  assert.equal((await read()).pressure.psi,20)
  await page.getByRole('checkbox',{name:'Dynamics',exact:true}).uncheck()
  assert.equal((await read()).pressure,null)
  await page.getByRole('checkbox',{name:'Dynamics',exact:true}).check()
  assert.equal((await read()).pressure.psi,20)
  await page.evaluate(()=>pressureQA.clear(true))
  assert.equal((await read()).pressure.psi,20)
  // Cached samples have no contact guides, and may be shown before the
  // first live Dynamics engine has bound the probe's default pick.
  await page.evaluate(()=>pressureQA.page('Pressure','Dynamics',true))
  const parked=await read()
  await psi.press('Home')
  assert.equal((await read()).pressure,null)
  await psi.press('End')
  assert.equal((await read()).pressure.psi,20)
  assert.equal((await read()).updates,parked.updates,'a paused take must not be resampled')
  await page.evaluate(()=>pressureQA.page('Ring','Dynamics',true))
  await page.getByRole('button',{name:'Focus ring'}).click()
  assert.match((await read()).notice,/show the ring/)
  await page.evaluate(()=>pressureQA.page('Probe','Dynamics',true))
  await page.getByRole('checkbox',{name:'Show probe',exact:true}).check()
  assert.equal((await read()).visible,false)
  await page.evaluate(()=>pressureQA.page('Probe'))
  assert.equal((await read()).hasProbe,true)
  assert.equal((await read()).visible,true)
  await page.evaluate(()=>pressureQA.page('Pressure'))
  assert.equal(await psi.inputValue(),'20')
  await page.evaluate(()=>pressureQA.clear())
  assert.equal((await read()).maximum,0)
  assert.equal((await read()).pressure,null)
  assert.equal(await page.getByRole('checkbox',{name:'Enable external pressure'}).isChecked(),false)
  assert.deepEqual(errors,[])
  console.log('Dynamics pressure browser checks passed: probe visibility/opacity, no re-solve, persistent load, cached surface, pause, reset, and bake isolation.')
}finally{await browser?.close();await server.close()}
