# 編輯器回歸驗證

從 repository 根目錄執行 `npm --prefix page-editor test`。需先安裝根目錄相依（提供 tsx）與 page-editor 相依。測試使用 Node 內建 runner 及與 React 18.3.1 相符的 react-test-renderer；CSS loader 只替換樣式模組，不替換受測元件。

- `editorTree.test.mjs`：跨父層／祖先索引校正、前後排序、無效目的地、循環、primitive，以及原樹與內容集合保全。
- `ProjectTreeEditor.test.mjs`：mount 真實編輯器元件後觸發拖曳 callbacks，覆蓋 root、before、after、inside、兩個移動入口與選取清除；兩個入口都依 `allowChildren` 接受或拒絕（含 primitive、葉節點、未知元件），拒絕時顯示原因且原樹不變。
- `InspectorPanel.test.mjs`：mount/update/unmount、無選取→Title→Section→無選取→Title、刪除及新作品狀態，不保留舊編輯狀態。
- `inspectorFields.test.mjs`：只選取不編輯時不改寫內容、輸入停頓或 blur 後只寫回一次；媒體清單在編輯中刪除其他項目、離開欄位、取消。
- `projectOperations.test.mjs`：匯入、開啟、儲存、匯出，以及同名（含僅大小寫不同）覆寫確認與磁碟衝突提示；不合格內容在送出任何請求前被擋下並指出欄位，修正後可儲存；fetch 為模擬。
- `projectApi.test.mjs`：在系統暫存目錄以真實 `vite.config.ts` 啟動 API，覆蓋內容 hash 比對與 409、原子寫檔、檔尾換行及 Host／Origin 檢查；以網站的 schema 拒絕不合格內容（PUT 400、GET 500，附欄位路徑），並確認所有實際作品可開啟、儲存且欄位順序不變。實際作品只讀取，不會寫入 `content/projects`。

人工驗證：開啟本地 dev server，在不儲存的測試作品新增 Title 與 Section，選取 Title 輸入可識別內容；以拖曳把 Title 放入後方 Section，確認內容保留並取消選取，再選取／刪除該節點及開啟另一作品，確認 Inspector 正確切換。鍵盤可用 Space 拿起／放下、方向鍵移動。不要為驗證而儲存到正式作品。
