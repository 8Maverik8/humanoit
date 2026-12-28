import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {audiences,importedCatalog,lengths,slowLoad} from '../../src/hair-studio/catalog.js'
import {groomReasons,styleBlock} from '../../src/app/metahuman-wardrobe.js'
import {lockMessage} from '../../src/rig/schema.js'
import {searchable,translate,useLocale} from '../../src/app/i18n/engine.js'
import {base,findLocale,loadLocale,preferredLocale} from '../../src/app/i18n/locales.js'
import labels from '../../src/app/i18n/zh-CN.json' with {type:'json'}
import indonesian from '../../src/app/i18n/id.json' with {type:'json'}
import turkish from '../../src/app/i18n/tr.json' with {type:'json'}
import german from '../../src/app/i18n/de.json' with {type:'json'}

test('English is the default and a language is used only when it is chosen',()=>{
  assert.equal(base,'en')
  assert.equal(preferredLocale(),'en')
  assert.equal(preferredLocale(null,undefined,''),'en')
  assert.equal(preferredLocale('fr-FR'),'en')
  assert.equal(preferredLocale('de'),'de')
  assert.equal(preferredLocale('DE'),'de')
  assert.equal(preferredLocale('zh-CN'),'zh-CN')
  assert.equal(preferredLocale('ZH-cn'),'zh-CN')
  assert.equal(preferredLocale('unknown','zh-CN'),'zh-CN')
  assert.equal(preferredLocale('unknown','de'),'de')
  assert.equal(findLocale('de').label,'Deutsch')
  assert.equal(findLocale('zh-CN').label,'简体中文')
  assert.equal(findLocale('xx'),null)
  assert.equal(findLocale(null),null)
})

test('navigation and translated phrases preserve values, units and shortcuts',async()=>{
  useLocale(await loadLocale('zh-CN'))
  for(const tab of ['Presets','Body','Face','Eyes','Hair','Hands','Feet','Style','Clothing','Pose','Dynamics','Animation']){
    assert.match(translate(tab),/\p{Script=Han}/u)
  }
  assert.equal(translate('Create new'),'新建')
  assert.equal(translate('No hair'),'无头发')
  assert.equal(translate('Face fidelity'),'面部精细度')
  assert.equal(translate('480 guides'),'480 根引导线')
  assert.equal(translate('438 locks · 121 motion guides'),'438 个发束 · 121 条运动引导线')
  assert.equal(translate('  Height '),'  身高 ')
  assert.equal(translate('Save project (⌘S)'),'保存项目 (⌘S)')
  assert.equal(translate('Pin Upper Torso group'),'固定上躯干组')
  assert.equal(translate('Frame 3 / 25'),'第 3 帧，共 25 帧')
  assert.equal(translate('With sculpt 168.49 cm'),'雕刻后 168.49 cm')
  assert.equal(translate('Export Body · Test'),'导出 Body · Test')
})

test('German navigation and translated phrases preserve values, units and shortcuts',async()=>{
  useLocale(await loadLocale('de'))
  assert.equal(translate('Presets'),'Vorlagen')
  assert.equal(translate('Body'),'Körper')
  assert.equal(translate('Face'),'Gesicht')
  assert.equal(translate('Eyes'),'Augen')
  assert.equal(translate('Hair'),'Haare')
  assert.equal(translate('Create new'),'Neu erstellen')
  assert.equal(translate('No hair'),'Keine Haare')
  assert.equal(translate('Waves'),'Wellen')
  assert.equal(translate('Face fidelity'),'Gesichtsdetail')
  assert.equal(translate('Reset Hairstyle'),'Frisur zurücksetzen')
  assert.equal(translate('Opened Body'),'Geöffnet Body')
  assert.equal(translate('Apply Shadow Blonde'),'Anwenden Schattenblond')
  assert.equal(translate('Nano Banana · generating 1 of 4…'),'Nano Banana · erzeugt 1 von 4…')
  assert.equal(translate('Brow color #161618'),'Brauenfarbe #161618')
  assert.equal(translate('Decrease Soul patch density (−1 links to chin)'),'Verringern Fliegendichte (−1 koppelt an Kinn)')
  assert.equal(translate('Crew cut'),'Crew-Schnitt')
  assert.equal(translate('Design'),'Entwurf')
  assert.equal(translate('480 guides'),'480 Führungen')
  assert.equal(translate('438 locks · 121 motion guides'),'438 Locken · 121 Bewegungsführungen')
  assert.equal(translate('Color #161618'),'Farbe #161618')
  assert.equal(translate('Save group'),'Gruppe speichern')
  assert.equal(translate('Decrease Wind'),'Verringern Wind')
  assert.equal(translate('Wind value'),'Wind Wert')
  assert.equal(translate('Hands'),'Hände')
  assert.equal(translate('Feet'),'Füße')
  assert.equal(translate('Style'),'Stil')
  assert.equal(translate('Clothing'),'Kleidung')
  assert.equal(translate('Pose'),'Pose')
  assert.equal(translate('Dynamics'),'Dynamik')
  assert.equal(translate('Animation'),'Animation')
  assert.equal(translate('  Height '),'  Größe ')
  assert.equal(translate('Save project (⌘S)'),'Projekt speichern (⌘S)')
  assert.equal(translate('Pin Upper Torso group'),'Fixieren Oberer Rumpf Gruppe')
  assert.equal(translate('Frame 3 / 25'),'Bild 3 / 25')
  assert.equal(translate('With sculpt 168.49 cm'),'Mit Sculpt 168.49 cm')
  assert.equal(translate('Export Body · Test'),'Body · Test exportieren')
})

test('unknown phrases and translated text survive repeated rendering',async()=>{
  useLocale(await loadLocale('zh-CN'))
  for(const text of ['Example.model.glb','https://example.org/Body','pose_01','constructor','__proto__','Body.humanoit','123.4 cm','#ABCDEF','']){
    assert.equal(translate(text),text)
  }
  for(const [key,value] of Object.entries(labels)){
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
})

test('German catalog entries survive repeated rendering',async()=>{
  useLocale(await loadLocale('de'))
  for(const [key,value] of Object.entries(german)){
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
})

test('Turkish has no stale phrases and composes dynamic labels',async()=>{
  assert.equal(preferredLocale('TR'),'tr')
  assert.equal(findLocale('tr').label,'Türkçe')
  useLocale(await loadLocale('tr'))
  assert.equal(translate('  Height '),'  Boy ')
  assert.equal(translate('Save project (⌘S)'),'Projeyi kaydet (⌘S)')
  assert.equal(translate('Pin Upper Torso group'),'Sabitle: Üst gövde grubu')
  assert.equal(translate('Frame 3 / 25'),'Kare 3 / 25')
  assert.equal(translate('12 guides'),'12 kılavuz')
  assert.equal(translate('With sculpt 168.49 cm'),'Şekillendirmeyle 168.49 cm')
  assert.equal(translate('Export Body · Test'),'Dışa aktar: Body · Test')
  for(const [key,value] of Object.entries(turkish)){
    assert.ok(Object.hasOwn(labels,key),key)
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
})

// Quoted texts of these sources which are not words of the interface: icons,
// names and keys.
const notWords=new Set(['AbortError','Beard','Check','ChevronLeft','ChevronRight','DETAILS','Ellipsis','Enter','Eye',
  'FileText','Focus','Folder','FolderOpen','Hair.Brows & lashes..Eyebrows','Humanoit','MetaHuman','NFC','Plus',
  'RefreshCw','RotateCcw','Scissors','Trash2','Upload'])
// The files of the library, and the parts of two larger files which belong to
// it, from one line of code to another.
const hairSources=[['hair-studio/library.js'],['hair-studio/shelf.js'],['hair-studio/face-library.js'],
  ['hair-studio/catalog-fields.js'],['hair-studio/groom/panel.js'],['hair-studio/presets.js'],['hair-studio/tile-list.js'],
  ['app/parts.js','// The lists of brows and lashes come after the brush',"if(ctx.sub==='Scene')"],
  ['hair-studio/panel.js',"const open=button('Import'",'area.append(libraryPanel(']]

// The words which the hairstyle library and the sections of brows and lashes
// show: every whole phrase quoted in their source, and the texts which they take
// from the catalogue and the wardrobe.
function hairWords(){
  const words=new Set()
  for(const [file,from,to] of hairSources){
    let source=readFileSync(new URL('../../src/'+file,import.meta.url),'utf8')
    if(from){
      const start=source.indexOf(from),end=source.indexOf(to,start)
      assert.ok(start>=0&&end>start,file+': '+from)
      source=source.slice(start,end)
    }
    for(const [,text] of source.matchAll(/'((?:[^'\\\n]|\\.)*)'/g))
      if(/^[A-Z].*[^ “]$/.test(text)&&!notWords.has(text))words.add(text)
  }
  for(const [,name] of [...lengths,...audiences])words.add(name)
  for(const block of [styleBlock({heavy:true}),styleBlock({unsupported:true})]){
    words.add(block.caption)
    words.add(block.reason)
  }
  for(const state of ['companion','update','folder','missing'])
    for(const reason of Object.values(groomReasons({state})))words.add(reason)
  // The last step of the Create screen points to the library.
  const review=readFileSync(new URL('../../src/hair-studio/panel.js',import.meta.url),'utf8')
  words.add(review.match(/'(Find this cut[^']*)'/)[1])
  // The title of a blocked tile, and the message of a change without a folder.
  for(const word of ['Create hairstyle',slowLoad,lockMessage,'Choose a Projects folder to change built-in styles.',
    'Choose a Projects folder to save presets.','This preset was removed from the library.',
    'This preset is not in the library folder.'])
    words.add(word)
  // The one catalog which the editor names itself.
  words.add(importedCatalog)
  return words
}

test('the window of an imported character is translated in every language',()=>{
  const keys=['Imported character','Can be used on other characters','This character has','In the file, not added yet',
    'In library','Import failed','Setup instructions','Beard','Mustache','Add','Add to library','Close','Catalog',
    'Imported','Body','Face','Skin','Eyes','Hair','Brows','Lashes','Makeup','Project changed',
    'Missing source file. Open the bundled Humanoit project to restore it.','Choose a name and a finished hairstyle.',
    'Choose a Projects folder to save presets.',
    'Reconnect Humanoit Companion or choose a Projects folder to change the hair library.']
  for(const [id,catalog] of Object.entries({'zh-CN':labels,de:german,tr:turkish,id:indonesian}))
    assert.deepEqual(keys.filter(key=>!catalog[key]?.trim()),[],id)
})

test('the reasons for clothing which is not worn are translated in every language',()=>{
  const keys=['The import of clothing was cancelled.','Not enough memory to read this item.',
    'The file is not in the package.','Only outfit items are read.','This is not a wardrobe item.',
    'The outfit of this item is not in the package.','The location of the files is not determined.',
    'The item is an Epic asset.','No decompressor is available.']
  // Each is a text which the code writes into the report.
  const code=['app/metahuman-outfit.js','metahuman/clothing-source.js','metahuman/read.js','metahuman/worker.js']
    .map(file=>readFileSync(new URL('../../src/'+file,import.meta.url),'utf8')).join('')
  assert.deepEqual(keys.filter(key=>!code.includes("'"+key+"'")),[])
  for(const [id,catalog] of Object.entries({'zh-CN':labels,de:german,tr:turkish,id:indonesian}))
    assert.deepEqual(keys.filter(key=>!catalog[key]?.trim()),[],id)
})

// Hair length has keys of its own, so that it does not read as body height.
test('the hairstyle library is translated in every language',async()=>{
  const keys=hairWords()
  for(const known of ['Audience','Loading strands…','Lash color','Too heavy','Short hair','Medium hair','Tiles per page',
    'Catalog','The styles stay in the library.','Natural','Frame eyelashes','Shape and thickness','Brow fill',
    'Imported','Delete style?','The file of this style could not be read.'])
    assert.ok(keys.has(known),known)
  for(const [id,catalog] of Object.entries({'zh-CN':labels,de:german,tr:turkish,id:indonesian}))
    assert.deepEqual([...keys].filter(key=>!catalog[key]?.trim()),[],id)
  useLocale(await loadLocale('zh-CN'))
  assert.equal(translate('Short hair'),'短发')
  assert.equal(translate('Create new'),'新建')
  useLocale(await loadLocale('de'))
  assert.equal(translate('Short hair'),'Kurzes Haar')
  useLocale(null)
})

test('composed hair library messages are translated with their known cause',async()=>{
  const read='Could not read the hair library on disk. '
  const one='Could not copy 1 saved hairstyle to the Projects folder. It stays in this browser. '
  const many='Could not copy 3 saved hairstyles to the Projects folder. They stay in this browser. '
  const known='A copy does not match its original.',unknown='EACCES: permission denied, open \'a.json\''
  for(const [id,space,catalog,texts] of [
    ['de',' ',german,['Die Haarbibliothek auf dem Datenträger konnte nicht gelesen werden.',
      '1 gespeicherte Frisur konnte nicht in den Projektordner kopiert werden. Sie bleibt in diesem Browser.',
      '3 gespeicherte Frisuren konnten nicht in den Projektordner kopiert werden. Sie bleiben in diesem Browser.']],
    ['id',' ',indonesian,['Tidak dapat membaca pustaka rambut di disk.',
      'Tidak dapat menyalin 1 gaya rambut tersimpan ke folder Projects. Gaya rambut itu tetap ada di browser ini.',
      'Tidak dapat menyalin 3 gaya rambut tersimpan ke folder Projects. Gaya rambut itu tetap ada di browser ini.']],
    ['tr',' ',turkish,['Diskteki saç kitaplığı okunamadı.',
      'Kaydedilmiş 1 saç modeli Projeler klasörüne kopyalanamadı. Saç modeli bu tarayıcıda kalıyor.',
      'Kaydedilmiş 3 saç modeli Projeler klasörüne kopyalanamadı. Saç modelleri bu tarayıcıda kalıyor.']],
    ['zh-CN','',labels,['无法读取磁盘上的发型库。',
      '有 1 个已保存的发型无法复制到项目文件夹。它仍保存在此浏览器中。',
      '有 3 个已保存的发型无法复制到项目文件夹。它们仍保存在此浏览器中。']]
  ]){
    useLocale(await loadLocale(id))
    assert.ok(catalog[known],id)
    for(const [index,source] of [read,one,many].entries()){
      for(const [cause,shown] of [[known,catalog[known]],[unknown,unknown]]){
        const text=translate(source+cause)
        assert.equal(text,texts[index]+space+shown)
        assert.equal(translate(text),text)
      }
      assert.equal(translate(source),texts[index]+' ')
    }
  }
  useLocale(null)
})

test('the words of catalogs are translated, the names of the user are not',async()=>{
  const busy='The library is busy. Try again.'
  for(const [id,space,catalog,texts] of [
    ['de',' ',german,['1 Stil konnte nicht geändert werden.','3 Stile konnten nicht geändert werden.']],
    ['id',' ',indonesian,['Tidak dapat mengubah 1 gaya.','Tidak dapat mengubah 3 gaya.']],
    ['tr',' ',turkish,['1 stil değiştirilemedi.','3 stil değiştirilemedi.']],
    ['zh-CN','',labels,['有 1 个样式无法更改。','有 3 个样式无法更改。']]
  ]){
    for(const word of ['selected',busy,'This hairstyle is not in the library folder.',
      '“Delete catalog” keeps the hairstyles in the library.','The styles stay in the library.',
      'Choose a Projects folder to change built-in styles.'])
      assert.ok(catalog[word]?.trim(),id+' '+word)
    useLocale(await loadLocale(id))
    for(const [index,source] of ['Could not update 1 style. ','Could not update 3 styles. '].entries()){
      const text=translate(source+busy)
      assert.equal(text,texts[index]+space+catalog[busy])
      assert.equal(translate(text),text)
    }
    assert.notEqual(translate('Manage Film'),'Manage Film',id)
    assert.ok(translate('Manage Film').endsWith('Film'),id)
  }
  useLocale(null)
})

test('search matches Turkish dotted and dotless letters',()=>{
  for(const [label,typed] of [['İris','iris'],['İris','İris'],['Işık','ışık'],['Işık','IŞIK'],['Height','HEIGHT']]){
    assert.ok(searchable(label).includes(searchable(typed)),label+' '+typed)
  }
})

test('Indonesian has no stale phrases and puts the head noun first',async()=>{
  useLocale(await loadLocale('id'))
  for(const [key,value] of Object.entries(indonesian)){
    assert.ok(Object.hasOwn(labels,key),key)
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
  for(const [key,value] of Object.entries({
    'Pin Upper Torso group':'Sematkan grup torso atas',
    'Save project (⌘S)':'Simpan proyek (⌘S)',
    'Left Knee':'Lutut kiri',
    'Left elbow':'Siku kiri',
    'Reset Proportions Head size to starting point · 0%':'Atur ulang Proporsi · Ukuran kepala ke titik awal · 0%',
    '12 guides':'12 garis pandu',
    'Lock group':'Grup untaian',
    '3 pinned · 2 auto':'3 disematkan · 2 otomatis',
    'Frame 3 / 25':'Frame 3 dari 25',
    'With sculpt 168.49 cm':'Dengan pahatan 168.49 cm',
    'Export Body · Test':'Ekspor Body · Test',
    'Hide Material':'Sembunyikan material',
    'Remove front reference':'Hapus referensi depan',
    'Focus distance value':'Nilai jarak fokus',
    'Loaded Body.glb':'Dimuat Body.glb'
  })){
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
  for(const text of ['Example.model.glb','pose_01','constructor','Remove My take','123.4 cm'])assert.equal(translate(text),text)
})

test('another language only needs a definition and a registry entry',async()=>{
  useLocale({id:'xx',label:'Test',catalog:{Height:'Tall','Pin Arm group':'Pin Arm gruppe'},rules:{suffixes:{' group':' gruppe'}}})
  assert.equal(translate('Height'),'Tall')
  assert.equal(translate('Pin Arm group'),'Pin Arm gruppe')
  assert.equal(translate('Weight'),'Weight')
  useLocale(null)
  assert.equal(translate('Height'),'Height')
  assert.equal((await loadLocale('zh-CN')).id,'zh-CN')
  assert.equal((await loadLocale('de')).id,'de')
  assert.equal((await loadLocale('xx')).id,'en')
})
