import {test} from 'node:test'
import assert from 'node:assert/strict'
import {translate,useLocale} from '../../src/app/i18n/engine.js'
import {loadLocale} from '../../src/app/i18n/locales.js'

test('Simplified Chinese distinguishes hair, garment damage, anatomy and punctuation terms',async()=>{
  useLocale(await loadLocale('zh-CN'))
  const expected=[
    ["Adjust the current shape by section or lock group. Release to fit and reset the slider. Esc cancels a drag.","按分区或发束组调整当前形状。松开即拟合并重置滑块。Esc 取消拖动。"],
    ["Allow runs","允许抽丝"],
    ["Delete lock group","删除发束组"],
    ["Uses the current Section and Lock group. Start at 0.5 to curl the lower half. Undo before trying another setting.","使用当前分区和发束组。从 0.5 开始可卷曲下半部分。尝试其他设置前请先撤销。"],
    ["Update “","更新“"],
    ["Upper forearm","前臂上部"],
    ["Vermilion ·","唇红 ·"],
    ["Vermilion · Humanoit relief","唇红 · Humanoit 浮雕"],
    ["Choose a lock group or section to apply this brush to all its guides.","请选择一个发束组或分区，将此笔刷应用到其全部引导线。"],
    ["Medial heel-to-ball tangent compared to the medial first-toe tangent.","足跟至前掌的内侧切线与第一趾内侧切线的夹角。"],
    ["Turn on Allow runs for this region to tear it.","请为此区域开启“允许抽丝”才能将其撕裂。"],
    ["The Roots brush varies color length by lock. In Strands, Hairline softness fades each fiber in at the scalp. Tip fullness keeps more thickness near the ends.","发根笔刷按发束改变颜色长度。在发丝模式下，发际柔和度让每根纤维从头皮渐显。发梢饱满度让末端保持更多粗细。"],
  ]
  for(const [source,translation] of expected){
    assert.equal(translate(source),translation,source)
    assert.equal(translate(translation),translation,source)
  }
})
