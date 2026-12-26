import {test} from 'node:test'
import assert from 'node:assert/strict'
import {translate,useLocale} from '../../src/app/i18n/engine.js'
import {base,findLocale,loadLocale,preferredLocale} from '../../src/app/i18n/locales.js'
import labels from '../../src/app/i18n/zh-CN.json' with {type:'json'}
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
