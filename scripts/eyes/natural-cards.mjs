// Photographs the natural brows and lashes of the built-in Petite, with plain
// eyes of the skin colour, and writes the two Natural cards. Only the flattened
// pictures are written. It needs the running editor with Petite installed and
// open. Run from the project root with node scripts/eyes/natural-cards.mjs [address].
import {chromium} from 'playwright-core'
import {writeFile} from 'node:fs/promises'

const address=process.argv[2]??'http://127.0.0.1:5857/editor.html'
// The square a tile shows, in a 1000 px photo, and the pixel size of the card.
// A wider card gets the same picture continued at both sides.
const cards=[
  {name:'brows-natural',crop:[55,235,360],size:[256,256],filter:'grayscale(1) brightness(1.12)'},
  {name:'lashes-natural',crop:[100,355,280],size:[240,192],
    filter:'sepia(.55) saturate(1.5) hue-rotate(-8deg) brightness(1.02)'}
]

async function paint(cards){
  const ctx=window.humanoit,{preset,attachments}=ctx.s
  if(preset!=='asian'||Object.keys(attachments).length)
    throw Error('Open the built-in Petite first: the editor shows another character.')
  const eyes=[]
  ctx.stage.scene.traverseVisible(o=>{if(o.isMesh&&(o.name==='Left eye'||o.name==='Right eye'))eyes.push(o)})
  if(eyes.length!==2)throw Error('The eyes of Petite were not found.')
  for(const eye of eyes){
    const plain=[].concat(eye.material)[0].clone()
    for(const key of ['map','normalMap','roughnessMap','emissiveMap','alphaMap'])if(key in plain)plain[key]=null
    plain.onBeforeCompile=()=>{}
    plain.customProgramCacheKey=()=>'plain-eye'
    plain.color.set('#c98f74')
    plain.transparent=false
    plain.opacity=1
    plain.roughness=.75
    eye.material=Array.isArray(eye.material)?eye.material.map(()=>plain):plain
  }
  const {photo}=await import('/src/app/photo.js')
  const shot=photo(ctx,2000,true)
  return cards.map(({crop:[x,y,side],size:[width,height],filter})=>{
    const card=document.createElement('canvas')
    card.width=width
    card.height=height
    const g=card.getContext('2d'),wide=side*width/height
    g.imageSmoothingQuality='high'
    g.filter=filter
    g.drawImage(shot,(x-(wide-side)/2)*2,y*2,wide*2,side*2,0,0,width,height)
    return card.toDataURL('image/webp',.86).split(',')[1]
  })
}

const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  const page=await browser.newPage({viewport:{width:1700,height:1300},deviceScaleFactor:2})
  // The editor in use is only read.
  await page.route('**/api/**',r=>r.request().method()==='GET'?r.continue():r.abort())
  await page.goto(address)
  await page.waitForFunction(()=>window.humanoit,null,{timeout:60000})
  await page.waitForFunction(()=>window.humanoit.stage.scene.getObjectByName('Left eye'),null,{timeout:60000})
    .catch(()=>{throw Error('The eyes of Petite were not found. Is it installed and open?')})
  // Textures and hair arrive after the first meshes.
  await page.waitForTimeout(6000)
  await page.evaluate(()=>{window.humanoit.view.focus('eyes','front',false)})
  await page.waitForTimeout(2500)
  const pictures=await page.evaluate(paint,cards)
  for(const [i,{name}] of cards.entries())
    await writeFile('public/thumbs/features/'+name+'.webp',Buffer.from(pictures[i],'base64'))
}finally{await browser.close()}
