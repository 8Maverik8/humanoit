import {test} from 'node:test'
import assert from 'node:assert/strict'
import {searchable,translate,useLocale} from '../../src/app/i18n/engine.js'
import {base,findLocale,loadLocale,preferredLocale} from '../../src/app/i18n/locales.js'
import labels from '../../src/app/i18n/zh-CN.json' with {type:'json'}
import traditionalChinese from '../../src/app/i18n/zh-TW.json' with {type:'json'}
import indonesian from '../../src/app/i18n/id.json' with {type:'json'}
import turkish from '../../src/app/i18n/tr.json' with {type:'json'}
import german from '../../src/app/i18n/de.json' with {type:'json'}
import vietnamese from '../../src/app/i18n/vi.json' with {type:'json'}

test('startup priority is ?lang, saved choice, then English',()=>{
  assert.equal(base,'en')
  assert.equal(preferredLocale(),'en')
  assert.equal(preferredLocale(null,undefined,''),'en')
  assert.equal(preferredLocale('fr-FR'),'en')
  assert.equal(preferredLocale('de'),'de')
  assert.equal(preferredLocale('DE'),'de')
  assert.equal(preferredLocale('zh-CN'),'zh-CN')
  assert.equal(preferredLocale('ZH-cn'),'zh-CN')
  assert.equal(preferredLocale('zh-TW'),'zh-TW')
  assert.equal(preferredLocale('ZH-tw'),'zh-TW')
  assert.equal(preferredLocale('unknown','zh-CN'),'zh-CN')
  assert.equal(preferredLocale('unknown','zh-TW'),'zh-TW')
  assert.equal(preferredLocale('zh'),'en')
  assert.equal(preferredLocale('zh-HK'),'en')
  assert.equal(preferredLocale('unknown','de'),'de')
  assert.equal(preferredLocale(null,'vi'),'vi')
  assert.equal(preferredLocale('vi-VN','de'),'vi')
  assert.equal(findLocale('de').label,'Deutsch')
  assert.equal(findLocale('zh-CN').label,'简体中文')
  assert.equal(findLocale('zh-TW').label,'繁體中文')
  assert.equal(findLocale('xx'),null)
  assert.equal(findLocale(null),null)
})

test('navigation and translated phrases preserve values, units and shortcuts',async()=>{
  useLocale(await loadLocale('zh-CN'))
  for(const tab of ['Presets','Body','Face','Eyes','Hair','Hands','Feet','Style','Clothing','Pose','Dynamics','Animation']){
    assert.match(translate(tab),/\p{Script=Han}/u)
  }
  assert.equal(translate('Procedural hairstyles'),'程序化发型')
  assert.equal(translate('Apply cut'),'应用发型')
  assert.equal(translate('Face fidelity'),'面部精细度')
  assert.equal(translate('480 guides'),'480 根引导线')
  assert.equal(translate('438 locks · 121 motion guides'),'438 个发束 · 121 条运动引导线')
  assert.equal(translate('  Height '),'  身高 ')
  assert.equal(translate('Save project (⌘S)'),'保存项目 (⌘S)')
  assert.equal(translate('Pin Upper Torso group'),'固定上躯干组')
  assert.equal(translate('Frame 3 / 25'),'第 3 帧，共 25 帧')
  assert.equal(translate('With sculpt 168.49 cm'),'雕刻后 168.49 cm')
  assert.equal(translate('Export Body · Test'),'导出 Body · Test')
  assert.equal(translate('Send this image to Meshy for a paid 3D mesh job using your Meshy account?'),'要用你的 Meshy 账户把这张图提交为付费 3D 网格任务吗？')
})

test('Traditional Chinese has no stale phrases and composes dynamic labels',async()=>{
  useLocale(await loadLocale('zh-TW'))
  for(const tab of ['Presets','Body','Face','Eyes','Hair','Hands','Feet','Style','Clothing','Pose','Dynamics','Animation']){
    assert.match(translate(tab),/\p{Script=Han}/u)
  }
  assert.equal(translate('Procedural hairstyles'),'程序化髮型')
  assert.equal(translate('Apply cut'),'套用髮型')
  assert.equal(translate('Face fidelity'),'臉部精細度')
  assert.equal(translate('480 guides'),'480 根引導線')
  assert.equal(translate('438 locks · 121 motion guides'),'438 個髮束 · 121 條動態引導線')
  assert.equal(translate('  Height '),'  身高 ')
  assert.equal(translate('Save project (⌘S)'),'儲存專案 (⌘S)')
  assert.equal(translate('Pin Upper Torso group'),'固定上軀幹群組')
  assert.equal(translate('Frame 3 / 25'),'第 3 影格，共 25 影格')
  assert.equal(translate('With sculpt 168.49 cm'),'雕刻後 168.49 cm')
  assert.equal(translate('With sculpt -2.35 cm'),'雕刻後 -2.35 cm')
  assert.equal(translate('Export Body · Test'),'匯出 Body · Test')
  assert.equal(translate('Delete lock group'),'刪除髮束群組')
  assert.equal(translate('Upper forearm'),'前臂上部')
  assert.equal(translate('Allow runs'),'允許抽絲')
  assert.equal(translate('Send this image to Meshy for a paid 3D mesh job using your Meshy account?'),'要使用你的 Meshy 帳號將此影像提交為付費 3D 網格任務嗎？')
  for(const text of ['Example.model.glb','https://example.org/Body','pose_01','constructor','__proto__','Body.humanoit','123.4 cm','#ABCDEF','']){
    assert.equal(translate(text),text)
  }
  assert.equal(Object.keys(traditionalChinese).length,Object.keys(labels).length)
  for(const [key,value] of Object.entries(traditionalChinese)){
    assert.ok(Object.hasOwn(labels,key),key)
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
})

test('switching zh-CN to zh-TW and back preserves numbers, units and shortcuts',async()=>{
  const examples=[
    ['With sculpt 168.49 cm','雕刻后 168.49 cm','雕刻後 168.49 cm'],
    ['With sculpt -2.35 cm','雕刻后 -2.35 cm','雕刻後 -2.35 cm'],
    ['Frame 3 / 25','第 3 帧，共 25 帧','第 3 影格，共 25 影格'],
    ['Save project (⌘S)','保存项目 (⌘S)','儲存專案 (⌘S)'],
    ['Save project (Ctrl+S)','保存项目 (Ctrl+S)','儲存專案 (Ctrl+S)'],
    ['480 guides','480 根引导线','480 根引導線'],
    ['30 fps','30 帧/秒','30 影格/秒']
  ]
  for(const [id,expected] of [['zh-CN',1],['zh-TW',2],['zh-CN',1]]){
    useLocale(await loadLocale(id))
    for(const example of examples)assert.equal(translate(example[0]),example[expected])
    for(const value of ['123.4 cm','12.5 mm','-15°','123.4%','Body.humanoit']){
      assert.equal(translate(value),value)
    }
  }
})

test('German navigation and translated phrases preserve values, units and shortcuts',async()=>{
  useLocale(await loadLocale('de'))
  assert.equal(translate('Presets'),'Vorlagen')
  assert.equal(translate('Body'),'Körper')
  assert.equal(translate('Face'),'Gesicht')
  assert.equal(translate('Eyes'),'Augen')
  assert.equal(translate('Hair'),'Haare')
  assert.equal(translate('Procedural hairstyles'),'Prozedurale Frisuren')
  assert.equal(translate('Apply cut'),'Schnitt anwenden')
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
  assert.equal(translate('Send this image to Meshy for a paid 3D mesh job using your Meshy account?'),'Dieses Bild mit deinem Meshy-Konto als kostenpflichtigen 3D-Mesh-Auftrag an Meshy senden?')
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

test('Vietnamese has no stale phrases and puts the head noun first',async()=>{
  assert.equal(preferredLocale('VI'),'vi')
  assert.equal(findLocale('vi').label,'Tiếng Việt')
  useLocale(await loadLocale('vi'))
  for(const [key,value] of Object.entries(vietnamese)){
    assert.ok(Object.hasOwn(labels,key),key)
    assert.ok(value.trim(),key)
    assert.equal(translate(key),value)
    assert.equal(translate(value),value)
  }
  for(const [key,value] of Object.entries({
    '12 guides':'12 đường dẫn',
    'Lock group':'Nhóm lọn tóc',
    'Frame 3 / 25':'Khung hình 3 / 25',
    'With sculpt 168.49 cm':'Với điêu khắc 168.49 cm',
    'Export Body · Test':'Xuất Body · Test'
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
  assert.equal((await loadLocale('zh-TW')).id,'zh-TW')
  assert.equal((await loadLocale('de')).id,'de')
  assert.equal((await loadLocale('xx')).id,'en')
})

test('Library filters and layered garment hints use the selected language',async()=>{
  const hint='Shift-click to layer over existing garments'
  for(const id of ['zh-CN','zh-TW','de','tr','id','vi']){
    useLocale(await loadLocale(id))
    for(const key of ['Tops','Bottoms','Dresses','Shoes','Accessories','Stay in Library',hint]){
      assert.notEqual(translate(key),key,id+' '+key)
    }
    for(const piece of ['Dress shirt','Two-button suit jacket']){
      const add=translate('Add '+piece)
      assert.notEqual(translate(piece),piece,id)
      assert.ok(add.toLocaleLowerCase(id).includes(translate(piece).toLocaleLowerCase(id)),id+' '+add)
      assert.ok(!add.startsWith('Add '),id+' '+add)
      assert.equal(translate('Add '+piece+' · '+hint),add+' · '+translate(hint),id)
    }
  }
})
