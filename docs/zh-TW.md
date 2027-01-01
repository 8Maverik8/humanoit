# Humanoit 繁體中文介面

編輯器預設使用英文。開啟**設定 → 一般 → 編輯器**（Settings → General → Editor），在 **Language** 中選擇**繁體中文**，點擊 **Save**（儲存）。介面會立即切換，無須重新載入專案。瀏覽器會記住你的選擇。點擊 **Cancel**（取消）可放棄變更。

## 本機執行

請使用 Node.js 22.12 或更新版本。先依[瀏覽器預覽說明](packages.md#browser-preview)準備私有資源資料夾，並在儲存庫根目錄的 `.env.local` 檔案中將 `HUMANOIT_PREVIEW_HOME` 設為該資料夾的絕對路徑（或執行 `npm run setup:local` 依提示完成設定）。請將私有資源保存在儲存庫之外，接著在儲存庫根目錄執行以下指令：

```sh
npm ci
npm run dev
```

用桌面版 Chrome 或 Edge 開啟[本機編輯器](http://localhost:5848/)，點擊 **New Project**（切換後為**新增專案**）。瀏覽器首次使用時會下載約 83 MB 的角色資料。瀏覽器預覽無須安裝 Companion；布料模擬等本機原生工具需要另外[設定 Companion](companion.md#optional-models-and-solvers)。完整專案介紹請參閱[英文版 README](../README.md)與[編輯器指南](editor.md)。

## 快速試用

1. 在**身體 → 參數**中搜尋「身高」或「Height」，點擊數值即可輸入目標值。固定身高後可繼續調整其他尺寸。
2. 在**臉部 → 表情**中嘗試**微笑**。按 **F** 讓全身置中對齊視窗，按住 **Alt** 並拖曳滑鼠可旋轉視角。
3. 在**頭髮 → 髮型**中可選擇髮型並開啟**編輯髮型**梳理髮束；在**服裝 → 素材庫**中可加入衣物並在**穿搭**與**版型**中調整。
4. 在**設定 → 一般 → 編輯器**中選擇測量單位。透過**匯出**輸出 GLB、OBJ、CSV 或 PNG 前，請先**儲存**可編輯的 `.humanoit` 專案檔。

目前翻譯涵蓋編輯器常用面板、操作提示、設定與匯出選項。獨立的 Companion 連線授權頁、部分專業工具、第三方說明與部分錯誤訊息仍會顯示英文。所有授權條款請以[英文原文](../LICENSES.md)為準。

## 參與翻譯貢獻

介面詞條位於 [zh-TW.json](../src/app/i18n/zh-TW.json)，含數值的動態文案由 [zh-TW.js](../src/app/i18n/zh-TW.js) 內的規則合成，[engine.js](../src/app/i18n/engine.js) 僅負責依目前語言進行合成。新增其他語言時，可複製 `zh-TW.js`、`zh-CN.js` 或 `de.js` 改譯，再於 [locales.js](../src/app/i18n/locales.js) 登記一行，設定內的語言清單便會自動顯示該語系。新增面向使用者的文字時，請保留程式識別字、快捷鍵、單位與副檔名；顯示專案名稱等原始內容的元素可加上 `translate="no"`。

執行 `npm run test:public` 即可檢查詞條與動態規則。安裝桌面版 Chrome 後，可執行 `npm run build:web` 與 `node scripts/qa/editor-locale.mjs` 檢查語言切換、偏好儲存與動態控制項。
