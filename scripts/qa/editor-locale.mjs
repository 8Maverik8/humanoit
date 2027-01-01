// Run after npm run build:web. Uses a temporary browser context and no character data.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {webServer} from '../../deploy/web.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
const server=webServer()
try{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:800}})
  page.setDefaultTimeout(7000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const button=name=>page.getByRole('button',{name,exact:true})
  // English is the default, whatever the browser language is.
  await page.goto(origin)
  await button('New Project').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
  // A stored choice is used on the next visit, without reloading a project.
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('zh-CN')))
  await page.reload()
  await button('新建项目').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN')
  // Search keeps the typed value while the interface is translated.
  await button('浏览模板').click()
  const search=page.getByRole('textbox')
  await search.fill('Body')
  assert.equal(await search.inputValue(),'Body')
  // Verify the same rendering path for mounted, updated and protected content.
  await page.evaluate(()=>{
    const probe=document.createElement('div')
    probe.id='locale-probe'
    probe.innerHTML='<span>Height</span><code>Body</code><span translate="no">Face</span><select><option value="Body">Body</option></select>'
    document.body.append(probe)
  })
  const probe=page.locator('#locale-probe')
  const label=probe.locator('span').first()
  assert.equal(await label.textContent(),'身高')
  assert.equal(await probe.locator('code').textContent(),'Body')
  assert.equal(await probe.locator('span').last().textContent(),'Face')
  assert.equal(await probe.locator('select').inputValue(),'Body')
  assert.equal(await probe.locator('option').textContent(),'身体')
  await label.evaluate(node=>node.textContent='Frame 3 / 25')
  assert.equal(await label.textContent(),'第 3 帧，共 25 帧')
  // Switching back restores the source strings.
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('en')))
  await page.reload()
  await button('New Project').waitFor()
  await page.evaluate(()=>{
    const probe=document.createElement('div')
    probe.id='locale-probe'
    probe.innerHTML='<span>Height</span><select><option value="Body">Body</option></select>'
    document.body.append(probe)
  })
  assert.equal(await page.locator('#locale-probe span').textContent(),'Height')
  assert.equal(await page.locator('#locale-probe option').textContent(),'Body')
  // Traditional Chinese (Taiwan) follows the same stored-choice and rendering path.
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('zh-TW')))
  await page.reload()
  await button('新增專案').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-TW')
  await button('探索範本').click()
  const zhTwSearch=page.getByRole('textbox')
  await zhTwSearch.fill('Body')
  assert.equal(await zhTwSearch.inputValue(),'Body')
  await page.evaluate(()=>{
    const probe=document.createElement('div')
    probe.id='locale-probe'
    probe.innerHTML='<span>Height</span><code>Body</code><span translate="no">Face</span><select><option value="Body">Body</option></select>'
    document.body.append(probe)
  })
  const zhTwProbe=page.locator('#locale-probe')
  const zhTwLabel=zhTwProbe.locator('span').first()
  assert.equal(await zhTwLabel.textContent(),'身高')
  assert.equal(await zhTwProbe.locator('code').textContent(),'Body')
  assert.equal(await zhTwProbe.locator('span').last().textContent(),'Face')
  assert.equal(await zhTwProbe.locator('select').inputValue(),'Body')
  assert.equal(await zhTwProbe.locator('option').textContent(),'身體')
  await zhTwLabel.evaluate(node=>node.textContent='Frame 3 / 25')
  assert.equal(await zhTwLabel.textContent(),'第 3 影格，共 25 影格')
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('en')))
  await page.reload()
  await button('New Project').waitFor()
  // German follows the same stored-choice and rendering path.
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('de')))
  await page.reload()
  await button('Neues Projekt').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'de')
  await button('Vorlagen durchsuchen').click()
  const germanSearch=page.getByRole('textbox')
  await germanSearch.fill('Body')
  assert.equal(await germanSearch.inputValue(),'Body')
  await page.evaluate(()=>{
    const probe=document.createElement('div')
    probe.id='locale-probe'
    probe.innerHTML='<span>Height</span><code>Body</code><span translate="no">Face</span><select><option value="Body">Body</option></select>'
    document.body.append(probe)
  })
  await page.evaluate(()=>{
    const probe=document.getElementById('locale-probe')
    probe.insertAdjacentHTML('beforeend','<textarea placeholder="Height">Body</textarea><textarea translate="no" placeholder="Height">Body</textarea>')
  })
  const germanProbe=page.locator('#locale-probe')
  const fields=germanProbe.locator('textarea')
  assert.equal(await fields.first().getAttribute('placeholder'),'Größe')
  assert.equal(await fields.first().inputValue(),'Body')
  assert.equal(await fields.last().getAttribute('placeholder'),'Height')
  await fields.last().evaluate(node=>node.setAttribute('placeholder','Hair'))
  assert.equal(await fields.last().getAttribute('placeholder'),'Hair')
  const germanLabel=germanProbe.locator('span').first()
  assert.equal(await germanLabel.textContent(),'Größe')
  assert.equal(await germanProbe.locator('code').textContent(),'Body')
  assert.equal(await germanProbe.locator('span').last().textContent(),'Face')
  assert.equal(await germanProbe.locator('select').inputValue(),'Body')
  assert.equal(await germanProbe.locator('option').textContent(),'Körper')
  await germanLabel.evaluate(node=>node.textContent='Frame 3 / 25')
  assert.equal(await germanLabel.textContent(),'Bild 3 / 25')
  await page.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('en')))
  await page.reload()
  await button('New Project').waitFor()
  assert.deepEqual(errors,[])
  // A shared ?lang= link overrides the stored choice. This URL skips the
  // launcher, so only the document language is checked here.
  const link=await browser.newPage({locale:'en-US',viewport:{width:1280,height:800}})
  await link.goto(origin+'/?lang=zh-CN')
  await link.waitForFunction(()=>document.documentElement.lang==='zh-CN')
  await link.close()
  const zhTwLink=await browser.newPage({locale:'zh-TW',viewport:{width:1280,height:800}})
  await zhTwLink.goto(origin)
  await zhTwLink.getByRole('button',{name:'New Project',exact:true}).waitFor()
  assert.equal(await zhTwLink.locator('html').getAttribute('lang'),'en')
  await zhTwLink.goto(origin+'/?lang=zh-TW')
  await zhTwLink.waitForFunction(()=>document.documentElement.lang==='zh-TW')
  await zhTwLink.goto(origin+'/?lang=ZH-tw')
  await zhTwLink.waitForFunction(()=>document.documentElement.lang==='zh-TW')
  await zhTwLink.close()
  const germanLink=await browser.newPage({locale:'en-US',viewport:{width:1280,height:800}})
  await germanLink.goto(origin+'/?lang=de')
  await germanLink.waitForFunction(()=>document.documentElement.lang==='de')
  await germanLink.close()
  const vi=await browser.newPage({locale:'vi-VN',viewport:{width:1280,height:800}})
  await vi.goto(origin)
  await vi.getByRole('button',{name:'New Project',exact:true}).waitFor()
  assert.equal(await vi.locator('html').getAttribute('lang'),'en')
  await vi.evaluate(()=>localStorage.setItem('forma.ui.language',JSON.stringify('vi')))
  await vi.reload()
  await vi.getByRole('button',{name:'Dự án mới',exact:true}).waitFor()
  assert.equal(await vi.locator('html').getAttribute('lang'),'vi')
  await vi.goto(origin+'/?lang=vi-VN')
  await vi.waitForFunction(()=>document.documentElement.lang==='vi')
  await vi.close()
  await checkChineseRoundTrip(browser)
  console.log('Editor locale checks passed')
}finally{
  await browser.close()
  server.close()
}

// Test the editor's actual in-place DOM localization and preference functions,
// without loading a private character or changing the production entry point.
// The same mounted controls survive every language switch.
async function checkChineseRoundTrip(browser){
  const source=await createServer({configFile:false,appType:'custom',
    optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:0,hmr:false},
    plugins:[{name:'locale-roundtrip-fixture',configureServer(server){
      server.middlewares.use('/locale-roundtrip',(req,res)=>{
        res.setHeader('Content-Type','text/html; charset=utf-8')
        res.end('<!doctype html><html lang="en"><body><span id="measure">With sculpt -2.35 cm</span><span id="frame">Frame 3 / 25</span><button id="save" title="Save project (Ctrl+S)">Save project (⌘S)</button><input id="number" type="number" value="168.49"><input id="unit" value="12.5 mm"><select id="units"><option value="cm">Centimetres</option></select><code>Save project (⌘S)</code></body></html>')
      })
    }}]})
  try{
    await source.listen()
    const page=await browser.newPage()
    try{
      await page.goto('http://127.0.0.1:'+source.httpServer.address().port+'/locale-roundtrip')
      const result=await page.evaluate(async()=>{
        const {applyLanguage}=await import('/src/app/i18n/editor-locale.js')
        const {loadLocale}=await import('/src/app/i18n/locales.js')
        const {savePreferences,preference,pref}=await import('/src/app/preferences.js')
        const number=document.querySelector('#number'),unit=document.querySelector('#unit')
        const save=document.querySelector('#save'),units=document.querySelector('#units')
        let shortcutEvents=0
        document.addEventListener('keydown',event=>{if(event.ctrlKey&&event.key==='s')shortcutEvents++})
        await savePreferences({units:'cm'})
        const states=[]
        for(const id of ['zh-CN','zh-TW','zh-CN']){
          await savePreferences({language:id})
          applyLanguage(await loadLocale(id))
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true}))
          states.push({language:document.documentElement.lang,storedLanguage:pref('language'),
            measure:document.querySelector('#measure').textContent,frame:document.querySelector('#frame').textContent,
            shortcut:save.title,macShortcut:save.textContent,protectedCode:document.querySelector('code').textContent,
            number:number.value,unit:unit.value,units:units.value,storedUnits:preference('units'),shortcutEvents,
            sameControls:number===document.querySelector('#number')&&unit===document.querySelector('#unit')&&save===document.querySelector('#save')&&units===document.querySelector('#units')})
        }
        return states
      })
      for(const [index,id,measure,frame,shortcut,macShortcut] of [
        [0,'zh-CN','雕刻后 -2.35 cm','第 3 帧，共 25 帧','保存项目 (Ctrl+S)','保存项目 (⌘S)'],
        [1,'zh-TW','雕刻後 -2.35 cm','第 3 影格，共 25 影格','儲存專案 (Ctrl+S)','儲存專案 (⌘S)'],
        [2,'zh-CN','雕刻后 -2.35 cm','第 3 帧，共 25 帧','保存项目 (Ctrl+S)','保存项目 (⌘S)']
      ])assert.deepEqual(result[index],{language:id,storedLanguage:id,measure,frame,shortcut,macShortcut,
        protectedCode:'Save project (⌘S)',number:'168.49',unit:'12.5 mm',units:'cm',storedUnits:'cm',shortcutEvents:index+1,sameControls:true})
      console.log('Chinese locale in-place round trip passed (numbers, units, shortcuts and controls)')
    }finally{await page.close()}
  }finally{await source.close()}
}
