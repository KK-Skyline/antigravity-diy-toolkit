# Antigravity 繁體中文化與換膚工具

> 授權：本工具包的原始碼採 [MIT](LICENSE)；第三方內容與素材不因本倉庫的授權而取得額外權利。請參閱[第三方聲明](THIRD_PARTY_NOTICES.md)。
>
> 使用界線：本工具會修改 Google Antigravity 的 pp.asar。Google 通用條款禁止修改其軟體；私人倉庫不改變此條款。請參閱 [Google Antigravity 附加條款](https://antigravity.google/terms)及其引用的 [Google 通用條款](https://policies.google.com/terms)。

[简体中文](README.md) | **繁體中文** | [English](README_EN.md)

---

## 這是什麼

給 **Google Antigravity 2.0+（已實測適配至 2.36.0，詞庫與動態規則已擴充涵蓋 2.37.0 / 2.38.0+ 介面）** 使用的中文化、動態桌布換膚與 AI 自我修復工具。以增量方式向 `app.asar` 注入指令碼與樣式，提供簡繁中文化、雙主題與深空黑曜輸入艙換膚、Wallpaper Engine 動態背景與頂列一鍵選桌布，也支援只換膚、不中文化。

- **8 個外掛模組**：簡繁中文化（`i18n-zh`）、開發人員工具解鎖（`devtools`）、藍黑深色主題（`theme-obsidian-blue`）、Wallpaper Engine 桌布（`wallpaper-engine`）、壓克力透明層（`theme-acrylic`）、雨滴畫布（`fx-rain`）、頂列桌布選擇庫入口（`wallpaper-hub-launcher`）與現代介面引擎（`theme-studio`）都拆成 `plugins/*` 獨立外掛，可依需求開關；支援 `--only-skin` / `--no-i18n` 純換膚模式。
  - **Modern UI Studio（`theme-studio`）**：前端切換面板預設**隱藏**（`showSwitcher: false`），不會在用戶端掛載浮動切換膠囊；底層樣式、動效與設定方式請見 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
- **頂列一鍵選桌布與桌布選擇庫（Wallpaper Hub）**：自動讀取本機 Steam 工作坊已訂閱的桌布（影片桌布直接播放，場景桌布擷取高畫質圖並支援雨滴粒子）。用戶端頂列「視窗」右側提供同高的「桌布」膠囊按鈕（另有「檔案」選單項目與 `Ctrl+Alt+W` / `Cmd+Alt+W` 快速鍵，相容 2.36+ 沒有 `testid` 的頂列），按需在背景啟動並開啟 `http://127.0.0.1:3210`，可瀏覽、搜尋並微調不透明度、模糊度、亮度、對比與飽和度；用戶端重新啟動或更新後，背景服務仍可繼續執行。
- **兩套外觀與常駐輸入艙細節**：
  - **壓克力透明主題**：自動從目前桌布擷取主色，穿透 2.34+–2.37+ 的 Shell/Sheet 版面與內建瀏覽器三層檢視（`data-has-browser-hole`），保留透明標題列與浮動側欄層次；
  - **藍黑深色主題**：低對比深藍黑配色，可單獨使用或與桌布疊加；
  - **輸入艙常駐光學邊框、冬季動畫與語音按鈕圖示保護**：`Prompt Composer` 保持常駐 8 秒光學巡航邊框（AI 執行中維持純淨色相、沒有泛白波紋），輸入艙上方常駐冬季飄雪動畫（尊重 `prefers-reduced-motion: reduce`、頁面隱藏時暫停、`pointer-events: none`），並完整保留 `Start voice mode` 按鈕的官方底色與黑色圖示。
- **簡繁中文化（8,000+ 組鍵對齊詞條）**：涵蓋主介面（設定、代理與 Swarm、語音模式、內建瀏覽器資料與 Cookie/Chrome 匯入、MCP 與官方外掛市集、知識庫、自動化、環境變數與網路金鑰、上下文與額度提示、遠端/WSL、擴充功能市集與底部終端機）、頂部選單、系統匣（含動態 WSL 項目）與更新對話框；自動略過程式碼區塊、編輯器、圖示字型、對話內文與內建瀏覽器區域。
- **記憶體增量寫入與基準版本備份**：單次掃描並在記憶體中直接改寫 `dist/`（每次寫入約 2 秒）。桌布由受信任的用戶端視窗在執行時載入。安裝前會保留帶 SHA-256 校驗的外部版本化基準備份，可隨時還原。
  > 說明：基準 pointer 的中繼資料摘要可用來發現檔案不一致，但不能證明官方簽章，也無法抵禦能同時改寫本機檔案的攻擊者。
- **更新後由 AI 自我檢查與修復**：內建唯讀更新檢測（`npm run check:update`）、14 個錨點加三種模式的沙箱相容性稽核（`npm run audit:harness`）與根目錄 [AGENTS.md](AGENTS.md)。用戶端更新覆蓋 `app.asar` 後，可直接請 AI 核對相容性，並一鍵還原或自動修補。

---

## 效果預覽

| 歡迎頁與登入引導 | 主編輯器與選單 | 設定面板 |
| :---: | :---: | :---: |
| ![歡迎頁與登入引導](showimg/showlogin_tw.png) | ![主編輯器與選單](showimg/showmain_tw.png) | ![設定面板](showimg/showmenu_tw.png) |

---

## 快速開始

### 1. 環境準備

- 安裝 **Node.js >= 22.12.0**（處理部分場景桌布還需要本機有 Python 與 Wallpaper Engine）。
- 複製倉庫或下載 ZIP 解壓縮後，在專案根目錄安裝相依套件（執行時不會連網下載 ASAR 工具）：
  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-diy-toolkit.git
  cd antigravity-diy-toolkit
  npm ci --omit=dev
  ```

### 2. 首次安裝（建立目前版本的基準備份）

第一次使用，或 Antigravity 剛更新版本後，請先結束 Antigravity，確認本機 `app.asar` 來源無誤，再在專案根目錄執行一次帶 `--confirm-unverified-baseline` 的安裝指令：

```powershell
# 繁體中文化 + 桌布換膚
node localization_engine.js --tw --wallpaper --confirm-unverified-baseline

# 只要桌布換膚，不安裝中文化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 只要繁體中文化
node localization_engine.js --tw --confirm-unverified-baseline
```

> 這個指令會建立目前版本的基準備份，並同時完成本次注入（不是只備份）；確認旗標不代表工具已驗證官方簽章。尚未建立基準備份前，直接執行指令碼或從網頁套用都會停止。

### 3. 用網頁挑選桌布（桌布選擇庫）

建立基準備份後，就可以在本機網頁挑選並微調 Wallpaper Engine 桌布。

- **用戶端入口（Antigravity 2.x）**：以 `--wallpaper` 安裝後，點選頂列「視窗」右側的「桌布」按鈕，或在「檔案」選單選擇「桌布選擇庫」。快速鍵為 Windows 的 `Ctrl+Alt+W` 或 macOS 的 `Cmd+Alt+W`。入口會按需啟動選擇庫，並在系統瀏覽器開啟 `http://127.0.0.1:3210`。
- **Windows 按兩下**：在倉庫資料夾按兩下 **`雙擊開啟-桌布選擇庫.bat`**，會啟動本機服務並在預設瀏覽器建立工作階段。
- **命令列**：在倉庫根目錄執行：
  ```powershell
  node wallpaper_hub_server.js --open-browser
  ```
  服務通過本機身分驗證後會開啟預設瀏覽器；手動輸入網址只會看到空白頁面。

**介面語言**：桌布選擇庫支援簡體中文、繁體中文與英文。第一次開啟時會跟隨用戶端的安裝語言（`--tw` 為繁體，`--only-skin` 為英文），也可以隨時用右上角的 `简 / 繁 / EN` 切換，選擇會被記住。

**使用與疑難排解**：
- 點選任一桌布卡片展開右側面板，調好參數後點 **「套用」**，用戶端會自動重新啟動並套用；
- 網頁套用沿用選擇庫自動找到的安裝資料夾與預設安裝選項。從純換膚模式進入時，套用可能重新啟用中文化，也可能重設 `--tw` 與臨時外掛開關。若安裝只能透過 `--install-dir` 找到，網頁套用會失敗；
- 若提示連接埠 `3210` 已被佔用，請先確認是哪個服務在使用，再處理衝突；
- 從終端機或批次檔啟動時，關閉視窗或按 `Ctrl+C` 即可結束服務。從用戶端啟動時，選擇庫會在背景執行，用戶端重新啟動後仍可使用。

### 4. Antigravity 更新後中文化或桌布不見了？（AI 自我檢查與修復）

Google 更新 Antigravity 時會覆蓋 `app.asar`，之前的中文化與桌布會暫時消失。倉庫已內建唯讀相容性檢查工具與根目錄 [AGENTS.md](AGENTS.md)，任何使用者都可以請 AI 助手自行處理：

1. 用 Antigravity（或 Claude Code / Cursor / Codex）開啟本專案資料夾；
2. 直接對 AI 傳送：
   > `Antigravity 更新了，請依照 AGENTS.md 檢查新版本相容性；如果相容就給我重新注入的指令，如果有失效，請先在本機修好並跑完回歸測試。`
3. AI 會自動執行唯讀檢查（`npm run check:update` + `npm run audit:harness`）：
   - **大多數小版本更新**（只覆蓋檔案、掛鉤沒變）：直接確認 `COMPATIBLE`，結束用戶端後執行一次帶 `--confirm-unverified-baseline` 的指令，約 2 秒即可恢復；
   - **大版本改了介面外殼或掛鉤**：AI 會依失效錨點在本機修復並跑完整套回歸測試，驗證通過後即可恢復使用（也歡迎去識別化後提 PR，協助其他使用者更新，詳細流程見 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)）。

---

## 常用指令碼（Windows）

| 指令碼 | 說明 |
| :--- | :--- |
| `雙擊開啟-桌布選擇庫.bat` | 啟動本機桌布選擇庫網頁（`http://127.0.0.1:3210`） |
| `双击安装繁体中文.bat` | 安裝繁體中文化（可選擇左上角品牌顯示方式） |
| `雙擊換膚-連動桌布引擎(繁體中文).bat` | 繁體中文化 + Wallpaper Engine 桌布與壓克力主題 |
| `双击卸载还原官方英文.bat` | 從已儲存的基準版本還原為未注入狀態 |
| `一键彻底还原官方英文(保底防炸).bat` | 同上，預設要求先結束用戶端；檔名不代表已驗證官方來源 |

macOS 請使用 `双击安装繁体中文.command` 與 `双击卸载还原官方英文.command`。簡體中文指令碼見 [README.md](README.md#常用脚本windows)，英文指令碼見 [README_EN.md](README_EN.md#scripts)。執行 `node localization_engine.js --tw --help`（或搭配 `--lang zh-TW` / `--lang zh-CN` / `--lang en`）可查看全部參數的多語說明。

---

## 命令列參數與外掛設定

```bash
# 繁體中文 + 桌布換膚（預設要求已結束用戶端；若用戶端正在執行，加上 --close-app 會自動關閉並重新開啟）
node localization_engine.js --tw --wallpaper
node localization_engine.js --tw --wallpaper --close-app

# 純換膚，不安裝中文化（--only-skin 與 --no-i18n 相同）
node localization_engine.js --wallpaper --only-skin

# 藍黑主題
node localization_engine.js --tw --dark-blue

# 左上角品牌名稱：english / hidden / translated
node localization_engine.js --tw --brand-title english

# 依外掛 ID 精確開關（可用：i18n-zh, devtools, theme-obsidian-blue, wallpaper-engine, theme-acrylic, fx-rain, wallpaper-hub-launcher, theme-studio）
node localization_engine.js --tw --enable wallpaper-engine,theme-acrylic --disable fx-rain

# 還原為已儲存的基準版本
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

- **持久化外掛設定**：把 `plugins.config.example.json` 複製為 `plugins.config.json`（已被 `.gitignore` 排除），依需求修改各外掛開關與參數後，直接執行 `node localization_engine.js` 即可生效。命令列參數優先於設定檔：使用 `--wallpaper` 時會自動啟用 `wallpaper-hub-launcher`（如需關閉請加上 `--disable wallpaper-hub-launcher`）；不使用 `--wallpaper` 時，可在 `plugins.config.json` 中單獨設為 `true`。`theme-studio` 的前端切換面板預設隱藏（`showSwitcher: false`），完整欄位說明見 [plugins/theme-studio/README.md](plugins/theme-studio/README.md)。
- **桌布選擇庫入口**：`--wallpaper --only-skin`（`--no-i18n`）同樣會啟用入口，並在左側邊欄「新建工作階段 / 自動化 / 外掛」下方顯示英文 `Wallpaper` 導覽項（無側欄舊版面回退至頂列右側）與 `File` 選單下的 `Wallpaper Hub...`；如需完全隱藏入口並讓 `dist/menu.js` 保持零改動，請加上 `--disable wallpaper-hub-launcher`。可在外掛設定中分別控制 `showTopLeftButton` 與 `showMenuItem`，或把 `openMode` 設為 `"window"` 在用戶端內開啟（若希望用戶端重新啟動後網頁仍保留，請維持預設的 `"browser"` 系統瀏覽器模式）。
- **疑難排解回退**：遇到異常時，可設定環境變數 `AG_DISABLE_FAST_ASAR=1`，改用完整解包再打包的模式。
- **版本更新自我檢查與相容性稽核**：執行 `npm run check:update` 偵測新版本，執行 `npm run audit:harness` 進行唯讀錨點與三模式沙箱稽核；代理自我迭代的維護流程見 [docs/SELF_ITERATION_RUNBOOK.md](docs/SELF_ITERATION_RUNBOOK.md)。

---

## 詞典維護與已知限制

- **補充或修正翻譯**：介面詞典位於 `dicts/`（簡體）與 `dicts_tw/`（繁體），兩邊必須 100% 鍵對齊（以 `npm run test:dicts` 檢查）。最省事的做法是用 AI 助手開啟本專案資料夾，傳送漏譯畫面的截圖或原文，例如「把這張截圖裡沒有中文化的選項補進簡體與繁體詞典」；改好後結束用戶端，重新執行安裝指令即可生效。
- **手動編輯**：在對應的 JSON 中加入 `"Original English Text": "繁體中文翻譯"`；`common.json` 放通用詞彙，`page_settings.json` 放設定面板，`menu_nav.json` 放選單。
- **已知限制**：中文化引擎依介面文字比對。聊天中與介面完全相同的英文片語，可能被顯示為中文；送出的內容以原文為準。

---

## 隱私、安全與維運界線

- 桌布選擇庫只監聽 `127.0.0.1:3210` 本機回送位址；使用前請自行檢查指令碼與相依套件。
- 桌布 ID 與視覺參數由桌布選擇庫儲存在目前使用者的私人狀態資料夾。Windows 的設定路徑為 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 為 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包原有的設定可供第一次遷移時讀取。
- 安裝鎖只依 PID 判斷程序是否存活，極端情況下（PID 被重複使用）可能保守地拒絕寫入；請確認沒有安裝程式在執行，並核對鎖定檔、待還原標記與基準備份後再處理，不要直接刪除。最後一次程序檢查與檔案替換之間仍有競態空窗，macOS 簽章權限與 Windows 檔案鎖定行為都以目標機器實測為準。

---

## 致謝與回饋

- 衍生自 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，部分詞典源自 [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)。兩者皆採 MIT 授權；本倉庫保留其著作權與授權聲明，詳見 [第三方聲明](THIRD_PARTY_NOTICES.md)。
- 本倉庫不包含 Google Antigravity 或 Wallpaper Engine 的任何安裝檔案，相關商標歸各自權利人所有。
- 問題或建議請到 [Issues](https://github.com/KK-Skyline/antigravity-diy-toolkit/issues) 回報。
