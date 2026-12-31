import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {resolve} from 'node:path'
const server=await createServer({configFile:false,cacheDir:resolve('node_modules/.vite-hdri-shadow'),optimizeDeps:{noDiscovery:true,include:['three']},server:{host:'127.0.0.1',port:0,hmr:false}})
await server.listen()
let browser
try{
  browser=await chromium.launch({...(process.env.HUMANOIT_BROWSER_PATH?{executablePath:process.env.HUMANOIT_BROWSER_PATH}:{channel:'chrome'}),
    args:process.argv.includes('--hardware')?[]:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const query=new URLSearchParams()
  if(process.argv.includes('--benchmark'))query.set('benchmark','1')
  if(process.argv.includes('--ultra'))query.set('ultra','1')
  const frames=process.argv.find(arg=>arg.startsWith('--frames='))
  if(frames)query.set('frames',frames.slice('--frames='.length))
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/scripts/qa/hdri-shadow.html?'+query)
  await page.waitForFunction(()=>!!window.result,{},{timeout:process.argv.includes('--benchmark')?600000:180000})
  const report=await page.evaluate(()=>window.result)
  console.log(JSON.stringify({...report,errors},null,2))
  if(!report.ok||errors.length)process.exitCode=1
}finally{await browser?.close();await server.close()}
