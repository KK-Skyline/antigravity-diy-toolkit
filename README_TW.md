<a id="top"></a>

# Antigravity Skin

[简体中文](README.md) · **繁體中文** · [English](README_EN.md)

**Live Wallpapers & Glass UI for Google Antigravity**

為 Google Antigravity 帶來動態桌布、玻璃換膚與可讀性調整，支援 Wallpaper Engine 和可選簡繁中文化。也可以只換膚，保留英文介面。

[快速開始](#快速開始) · [常用指令碼](#常用指令碼) · [技術路線](#技術路線) · [命令列參數與外掛設定](#命令列參數與外掛設定)

![由下而上依序是動態桌布、暗角遮罩、主介面與壓克力表面](assets/readme/four-layers.png)

*四層合成示意圖，非實機截圖。按 Alt+R 可調整可讀性。*

[`MITNC-1.0`](LICENSE)  [`Windows · 2.43.0 · 部分核驗`](docs/VERIFY-2.43.0.md)  `Node.js ≥ 22.12`

[下載 v2.3.0](https://github.com/KK-Skyline/antigravity-skin/releases/download/v2.3.0/antigravity-diy-toolkit-v2.3.0.zip) · 冰花雷雨微氣候、無縫置中黑幕、左欄對比度防閃與 Antigravity 2.43.0 相容

## 這是什麼

這是一個為 Antigravity 做的漢化、桌布與介面美化專案。它會把你在 Wallpaper Engine 裡訂閱、已經下載到本機的相容桌布接進來播放。桌布好看歸好看，程式碼和文字也得看得清楚，所以我又做了底部遮罩和可讀性小面板，介面透明度、遮罩強度都能順手調整。桌布選擇庫的介面也試過不少版本，最後先放出這版——原本那套藍色太淡了，我想讓它順眼一點。

以 `--wallpaper` 安裝後，從側邊欄「桌布」選一張背景。文字看不清楚時，點右下角 `◐` 或按 `Alt+R`，調高畫布不透明度或桌布遮罩強度。想改變桌布本身的亮度、模糊程度，請回到桌布選關頁。

> [!CAUTION]
> 授權：本工具包中的原創原始碼與專案文件採用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)，不授予 Anthropic 及第 2 條列明的其他排除對象任何權利。第三方程式碼、詞典與素材仍適用各自的原授權條款，包括 MIT；完整說明見[第三方聲明](THIRD_PARTY_NOTICES.md)。
>
> 使用界線：本工具會修改 Google Antigravity 的 `app.asar`。Google 通用條款禁止修改其軟體；私有倉庫不會改變這項條款。參見 [Google Antigravity 附加條款](https://antigravity.google/terms)及其引用的 [Google 通用條款](https://policies.google.com/terms)。

## 先說說現在的版本邊界

**Windows · Antigravity 2.43.0** 的 12 月 22 日紀錄包括 14/14 個錨點、三種外掛組合的沙箱檢查，以及 `--wallpaper --close-app` 重新注入後的實機確認（置中黑幕無 16px 柵格、輸入艙壓克力正常、左欄文字無黑閃）。該次未開 CDP，也未逐條檢查 `2.43.0` 新增翻譯（社群詞典仍固定在 `v2.42.0`）。上一版 `2.42.0` 紀錄一併保留。 [2.43.0](docs/VERIFY-2.43.0.md) · [2.42.0](docs/VERIFY-2.42.0.md) · [HANDOFF](HANDOFF.md)

Antigravity 以後還會更新。先照下面的自檢跑一遍，再決定要重新注入，還是修錨點。

## 快速開始

### 1. 環境準備

- **平台範圍**：原版 Scene/Web 播放依賴 Windows x64 原生模組與 Wallpaper Engine，相容性因作品而異。macOS 有中文化、還原指令碼與 Hub 入口，不保證原版場景播放。
- 安裝 **Node.js >= 22.12.0**。播放和挑選 Wallpaper Engine 桌布，需要本機已安裝 Wallpaper Engine，並有已經下載到本機的訂閱內容。
- 部分場景桌布的處理和「超清」靜態圖會呼叫本機 Python 腳本，用到時還需要 Pillow；影片高清靜格處理還會用 PyAV。不需要這些功能的話，可以先放一邊。
- 克隆倉庫或下載 ZIP 解壓縮後，在專案根目錄安裝相依套件：

  ```powershell
  git clone https://github.com/KK-Skyline/antigravity-skin.git
  cd antigravity-skin
  npm ci --omit=dev
  ```

### 2. 首次安裝（建立目前版本的基準）

第一次使用，或 Antigravity 剛更新版本後，先結束 Antigravity，確認本機 `app.asar` 的來源，再在專案根目錄執行一次帶 `--confirm-unverified-baseline` 的安裝指令：

```powershell
# 繁體中文化 + 桌布換膚
node localization_engine.js --tw --wallpaper --confirm-unverified-baseline

# 只要桌布換膚，不安裝中文化
node localization_engine.js --wallpaper --only-skin --confirm-unverified-baseline

# 繁體中文，不啟用桌布。預設也載入主題與開發工具外掛。
node localization_engine.js --tw --confirm-unverified-baseline
```

> 首次指令會備份並注入。確認參數表示你已核對來源，不代表工具驗過官方簽章。Hub 可以先開啟，但套用桌布需要已確認的基準。首次安裝後仍須選取並套用桌布。

### 3. 挑一張桌布：先去選關，想細看再進桌布庫

用 `--wallpaper` 安裝後，可以從用戶端左側欄「新建工作階段 / 自動化 / 外掛」下方的「桌布」進入；英文介面裡它叫 `Wallpaper`。另外還有「檔案」選單裡的入口，以及 Windows 的 `Ctrl+Alt+W`、macOS 的 `Cmd+Alt+W`。沒有側欄的舊版介面會退回頂列按鈕。入口只負責按需叫醒本地服務；從終端機或批次檔啟動時，關掉視窗或按 `Ctrl+C` 就能退出，從用戶端叫起來的服務則可以在用戶端重啟後繼續留在背景。

也可以手動啟動：Windows 按兩下 `雙擊開啟-桌布選擇庫.bat`，或在倉庫根目錄執行：

```powershell
node wallpaper_hub_server.js --open-browser
```

請透過用戶端、指令碼或啟動指令開啟 Hub。在新分頁直接輸入 `http://127.0.0.1:3210` 會轉到選關頁，但沒有有效工作階段時無法讀取桌布庫。

- **選關頁**：現在打開後會直接進入新的桌布選關頁。點頂部標籤或按 `Q` / `E`，在全部、場景、影片、網頁之間切換；按 `/` 搜尋名稱、標籤或工作坊 ID；左右方向鍵移動，`Home` / `End` 到首尾，`Enter` 進入目前桌布，滾輪可以翻看這一整排。焦點桌布的色調會被介面借去當強調色。
- **調參並套用**：進入一張桌布後，右側面板可以調透明度（15–100%，預設 68%）、模糊（0–25，預設 0）、亮度（50–150，預設 105）、對比（50–160，預設 110）、飽和度（30–180，預設 110）和暗角（0–50，預設 18）。
- **幀率與超清**：原版 Wallpaper Engine 播放可選跟隨引擎、30 或 60 格，上限為每秒 60 格。Scene 和 Web 共用這項設定，實際效果取決於作品。一般影片與圖片不受影響。「超清」用於預覽靜態影格，會嘗試取得高解析度圖片，也可能重新取樣或保留原圖。
- **確認結果**：按「套用這張」後，工具會儲存設定並嘗試重新啟動用戶端。「已準備」表示仍在等待顯示。若提示手動啟動，請開啟 Antigravity，等 Hub 回報已顯示，再回工作台確認。查詢中斷時重新開啟選關頁查看狀態。按 `Esc` 或「返回选关」退出編輯。
- **切換語言**：點左上角「← 进入壁纸库」開啟管理頁（`/library`），右上角可選簡、繁、EN。回到選關頁後，套用按鈕與部分提示會沿用已儲存的語言偏好。未設定時參考安裝語言和瀏覽器語言。分類與返回按鈕等仍顯示簡體中文。

**使用與排查**：

- 從網頁套用桌布會重新走一次帶 `--wallpaper` 的安裝流程，用的是預設選項。也就是說，`--tw`、`--only-skin` 以及你臨時加過的外掛開關可能被重設，介面語言也可能回到預設的簡體中文。套用完記得回到命令列補上自己想要的語言和選項。
- 自訂目錄首次安裝時同時指定 `--wallpaper` 和 `--install-dir`。安裝程式會登記目錄。從目標用戶端重新開啟 Hub 即可綁定該安裝，找不到有效登記時才嘗試自動偵測。 [First apply](docs/FIRST_APPLY.md)
- 如果提示 `3210` 連接埠已被佔用，先確認是哪個服務在用，再處理衝突。工具只監聽本機回環位址，但沒驗證過的程序佔了埠，也不該隨手放過去。

### 4. Antigravity 更新後中文化或桌布不見了？

Google 更新 Antigravity 時會覆蓋 `app.asar`，之前的中文化和桌布自然就不見了。倉庫裡放了只讀的相容性檢查工具和給 AI 助手看的 [AGENTS.md](AGENTS.md)。我沒有把「點一下永遠修好」寫成承諾；更實在的做法，是讓工具先說清楚哪裡斷了。

1. 用 Antigravity（或 Claude Code、Cursor、Codex）打開本專案的資料夾。
2. 對 AI 助手說一句：

   > `Antigravity 更新了，幫我按 AGENTS.md 檢查新版本相容性；如果相容就給我重新注入指令，如果有失效請先在本地修好並跑通回歸測試。`

3. 助手會先用 `npm run check:update` 和 `npm run audit:harness` 做只讀檢查：
   - **只是換了檔案、鉤子沒變**：若核驗結論是 `COMPATIBLE`，退出用戶端，再跑一次第 2 步裡帶 `--confirm-unverified-baseline` 的安裝指令；
   - **介面殼層或鉤子真的變了**：按失效的錨點逐個外掛修，補好對應的測試，再由你決定要不要重裝。去識別化後的修復也很歡迎提 PR，詳細流程在 [維護與自迭代手冊](docs/SELF_ITERATION_RUNBOOK.md) 裡。

## 常用指令碼

這些腳本只是把常用參數交給 `localization_engine.js` 或 `wallpaper_hub_server.js`。要傳自訂安裝目錄等參數，請直接走命令列。

### Windows（`.bat`）

| 腳本檔案 | 做什麼 |
| :--- | :--- |
| `双击打开-壁纸选择库.bat` | 啟動本地 Hub，並用預設瀏覽器打開桌布選擇頁 |
| `雙擊開啟-桌布選擇庫.bat` | 同上，繁體中文腳本入口 |
| `Open Wallpaper Hub.bat` | 同上，英文腳本入口 |
| `双击安装中文汉化.bat` | 安裝簡體中文；會問左上角品牌名要顯示英文、隱藏還是中文 |
| `双击安装繁体中文.bat` | 安裝繁體中文；同樣可選品牌名顯示方式 |
| `双击换肤-联动壁纸引擎背景.bat` | 預設以簡體中文安裝，加上 Wallpaper Engine 桌布與配套透明主題 |
| `双击换肤-切换黑曜石质感蓝黑主题.bat` | 切到黑曜石質感藍黑主題；不帶 `--only-skin` 時，簡體中文也會一起啟用 |
| `双击换肤-壁纸引擎+黑曜石质感蓝.bat` | Wallpaper Engine 動態背景加上黑曜石質感藍黑主題 |
| `雙擊換膚-連動桌布引擎(繁體中文).bat` | 繁體中文加上 Wallpaper Engine 桌布與壓克力主題 |
| `双击换肤-还原官方默认主题.bat` | 未用 `plugins.config.json` 覆寫相關選項時，以預設參數重裝：保留簡體中文，不啟用預設關閉的桌布類外掛；仍會啟用 `theme-studio`，不是官方外觀或卸載 |
| `Install Skin + Wallpaper (English UI).bat` | 英文介面；安裝桌布與壓克力透明主題 |
| `双击卸载还原官方英文.bat` | 從儲存的基準還原注入前狀態 |
| `Restore Official Antigravity.bat` | 同上，英文腳本入口 |
| `一键彻底还原官方英文(保底防炸).bat` | 另一個還原入口，同樣從基準還原；名字很誇張，不代表驗證過官方簽章 |

`双击换肤-还原官方默认主题.bat` 不是卸載，也不是官方外觀開關：它不帶 `--wallpaper`，在未改 `plugins.config.json` 相關選項時不會啟用 `wallpaper-engine`、`theme-acrylic`、`fx-rain` 和 `wallpaper-hub-launcher`，但仍會啟用 `theme-studio`。這個設定檔也能反過來停用中文化、改語言，或讓桌布類外掛繼續生效。要回到注入前的狀態，請用表格裡的基準還原入口，例如 `双击卸载还原官方英文.bat` 或 `Restore Official Antigravity.bat`。

`一键彻底还原官方英文(保底防炸).ps1` 是同一個還原入口的 PowerShell 版本。還原時備份會保留；鎖、待恢復標記和基準不一致時，不要為了「先跑起來」手動刪掉它們。

### macOS（`.command`）

- `双击安装中文汉化.command`：安裝簡體中文，會詢問品牌名顯示方式。
- `双击安装繁体中文.command`：安裝繁體中文，也會詢問品牌名顯示方式。
- `双击卸载还原官方英文.command`、`Restore Official Antigravity.command`：從儲存的基準還原。

這幾個入口會透過 `sudo` 提權，把改動落在 `/Applications/Antigravity.app`。桌布庫可以直接用 `node wallpaper_hub_server.js --open-browser` 啟動；其他參數請看 `node localization_engine.js --help`，說明語言可以另外加 `--lang zh-CN`、`--lang zh-TW` 或 `--lang en`。

## 作者的開發

說起來，它也是個能把作者的 token、錢包和精神一起榨乾的傢伙：後期雖然請了 DSH 來搭把手，成本還是居高不下；常常是 AI 自己跑著，我守到深夜，還老擔心它突然就停下來。好在折騰了這麼久，它終於能在我自己的 Antigravity 裡跑起來了。至於離「完美」還差多少，也許得你裝上試試才知道。

雖然寫程式基本靠自然語言，但身為一個指揮 AI 搞 vibe 的人類，我覺得自己好歹也付出了勞動（叉腰）。

技術細節都是 Gemini 4 Neon 幫忙整理的（後來額度也不夠了┭┮﹏┭┮，乾脆改用 ds……）。我看不懂，我是原始人，平常只負責復現 qxc 的「咆哮式編程」。在燒掉 GPT Pro 200 美元額度裡的九成之後，我也終於用上了 DeepSeek——沒錯，就是那個快取命中很高、又慷慨大方的大模型。不過就算這樣，後面的開發我還是自掏七十塊人民幣充了 token。

一開始我的想法很簡單：隨便做一個，能用就好。後來發現抖音（陸抖）上有十幾個收藏，雖然從沒收到別人的星星，唯一一顆還是自己點的，但最起碼有人 clone 到本地用過吧？或許吧。就衝著這個，我還是決定為愛發電，把剩下的內容都做完。

我個人的開發經驗不太夠，做出來的小玩意難免有些瑕疵。遇到問題歡迎直接在 issue 回報；有餘力的也歡迎順手提個 PR，我空了就看，沒問題就合進主分支。先謝謝各位……（下跪）

## 技術路線

沒有另做一個用戶端，也沒有替 Antigravity 再套一層新殼。它還是原本那個 Electron 應用程式；我只是在它的資源包裡加了幾層可開關的外掛，再替桌布、介面與用戶端之間接上一條只在本機走的通道。拆開來看，大概是這幾件事。

**先留退路，再動 `app.asar`。** `localization_engine.js` 負責找到用戶端、備妥基準再安裝。動手之前，先備份目前版本到用戶端目錄之外並記下 SHA-256；安裝時有單實例鎖和中斷恢復。寫入走記憶體增量路徑，只處理相關的 `dist/` 內容，再改寫 ASAR 的標頭與各分塊的 `integrity`，需要時也能退回完整解包再打包的路徑。`--confirm-unverified-baseline` 只是你確認安裝包的來源，不是工具替你驗過 Google 的簽章。真要回到原版，靠的也是那份放在外面的基準。

**外掛與入口。** 九個外掛依 `layerOrder` 載入，樣式和執行程式透過 `dist/preload.js` 注入。選單、系統匣和更新對話框由主程序修補。外掛清單與進階開關見下文，開發工具和舊版特效不屬於日常介面按鈕。

**四層畫面如何合成。** 底層可以是靜態圖、影片或原版 Scene/Web 播放畫布。往上依序是暗角遮罩、React 主介面與使用 `backdrop-filter` 的壓克力表面。影片與原版畫布約每 2.5 秒取樣一次；在玻璃模式下，左側欄與底部輸入區會各自依背後桌布區域自適應透明度、強調色和文字／圖示深淺對比度，對話閱讀遮罩會在底部輸入區前漸隱留空。

**縮放與恢復。** 在支援 DWM 隱藏預覽視窗的 Windows x64 系統上，調整工作區大小時會沿用原版 Scene/Web 預覽，減少重新啟動造成的停頓。視窗最小化或隱藏時暫停預覽，返回後繼續。依系統時鐘運作的網頁桌布可能跳到目前時間。視窗比例變化較大時，畫面邊緣可能被裁切。若系統無法隱藏預覽視窗，調整大小時仍可能重建預覽。

**自動效果。** 在符合條件的輸入區，`theme-studio` 會顯示八秒循環的光學邊框，並在輸入區上方執行微氣候動畫（預設 `frost-storm`：斜向細雨、旋轉六角冰花與克制微電弧，不閃全螢幕；可點左側欄「桌布」下方的「微氣候」列，或透過 `composerWeather` 切回 `snow` 冬雪或 `off` 關閉）。動畫在背景暫停，也會遵循系統的減少動態效果偏好。

**只翻該翻的地方。** 介面裡的簡繁文字主要交給固定版本的社群 DOM 翻譯引擎和詞典，簡繁各有一套八千多條的詞庫，鍵名已經對齊；主程式的選單、系統匣與更新對話框另外走一套補丁。程式碼區塊、編輯器、對話正文和內建瀏覽器內容會盡量避開，免得把你自己的字也一起「中文化」了。繁體中文使用獨立詞庫，安裝時也可以明確選擇不要中文化。

**桌布走本機，不繞遠路。** `wallpaper_hub_server.js` 是個只監聽 `127.0.0.1:3210` 的本地小管家，負責讀取 Steam 的遊戲庫設定和已經下載到本機的工作坊項目，再把瀏覽器裡的選擇交給安裝器，在鎖內寫入桌布設定。用戶端側邊欄的「桌布」只是把它按需叫起來；用戶端關了，它仍可以留在背景。服務只認帶身分金鑰的工作階段，並檢查 Host、Origin 與 CSP；第一次請從用戶端入口開啟。

Hub 預設開啟選關頁。WebGL 初始化失敗或分頁儲存空間無法使用時，會嘗試回到管理頁。

圖片可以直接鋪底；MP4/WebM 則由主程式提供受信任頂層視窗一條帶 Range 的本機串流，讓原生 `<video>` 需要多少讀多少，不把整段影片一股腦塞進記憶體。Scene/Web 作品能不能用，還得看原版 Wallpaper Engine 和具體作品；某一個場景跑得起來，也不代表整個創意工作坊都能直接搬進來。

**最後，替用戶端更新留一盞燈。** Antigravity 一升級，常常會把 `app.asar` 換回官方原版，之前注入的東西自然就不見了。`npm run check:update` 只讀檢查版本，`npm run audit:harness` 用 14 個主程式鉤子錨點和三套外掛組合的沙箱環境做相容性稽核。若結論是相容，更新基準再裝一次就好；若不相容，它會指出失效的位置，交給人或 AI 按外掛去修。工具不保證永遠跟得上新版用戶端，但它盡量讓「哪裡斷了」變成一件看得見的事。

## 命令列參數與外掛設定

```bash
# 繁體中文 + 桌布換膚（預設要求先退出用戶端；加 --close-app 會關掉並在完成後重開）
node localization_engine.js --tw --wallpaper
node localization_engine.js --tw --wallpaper --close-app

# 只換膚，不安裝中文化（--only-skin 與 --no-i18n 等價）
node localization_engine.js --wallpaper --only-skin

# 藍黑主題；要保留英文介面，記得帶上 --only-skin
node localization_engine.js --dark-blue --only-skin

# 左上角品牌名只有三種選擇：english / hidden / translated
node localization_engine.js --tw --brand-title hidden

# 依外掛 ID 精確開關
node localization_engine.js --tw --wallpaper --disable fx-rain

# 還原為已儲存的基準
node localization_engine.js --huifu
node localization_engine.js --huifu --confirm-unverified-baseline
```

九個外掛 ID 是：`i18n-zh`（簡繁介面翻譯）、`devtools`（開發者工具解鎖）、`theme-obsidian-blue`（藍黑主題）、`wallpaper-engine`（桌布與本機媒體串流）、`theme-acrylic`（壓克力透明）、`fx-rain`（雨滴 Canvas）、`theme-studio`（現代介面引擎）、`wallpaper-hub-launcher`（桌布入口）、`readability-control`（可讀性面板）。

- **外掛選擇**：`--wallpaper` 會載入 `wallpaper-engine`、`theme-acrylic`、`fx-rain` 與 `wallpaper-hub-launcher`，並預設啟用依賴桌布外掛的 `readability-control`。`--enable` 與 `--disable` 優先於預設值和檔案設定，只影響本次解析，不改寫設定檔。
- **隱藏與舊版功能**：`theme-studio` 預設載入，但切換面板與快速鍵預設關閉（`showSwitcher: false`）。藍黑主題透過指令碼或 `--dark-blue` 選擇。`fx-rain` 是早期相容外掛，沒有介面開關。預設 `auto` 模式等待雨效訊號，載入外掛不代表會出現雨滴。可用 `--disable fx-rain` 停用，不影響桌布作品本身的雨景。
- **持久化設定**：把 `plugins.config.example.json` 複製成 `plugins.config.json`（已被 `.gitignore` 忽略），改外掛開關和參數，再執行 `node localization_engine.js`。範例檔只示範了部分較早的設定項，完整欄位請看各外掛自己的 README，尤其是 [plugins/theme-studio/README.md](plugins/theme-studio/README.md) 和 [plugins/readability-control/README.md](plugins/readability-control/README.md)。
- **入口設定**：`showTopLeftButton` 控制側邊欄或頂列入口，`showMenuItem` 同時控制選單項目和快速鍵。`openMode: "window"` 在用戶端視窗內開啟 Hub。`--disable wallpaper-hub-launcher` 停用啟動入口。詳見[可讀性預設與範圍](plugins/readability-control/README.md)。
- **排障回退**：快速寫入遇到異常時，可設環境變數 `AG_DISABLE_FAST_ASAR=1`，改走完整解包再打包的路徑。
- **更新自檢**：`npm run check:update` 查版本，`npm run audit:harness` 跑錨點與沙箱稽核。它們是只讀檢查，不等於把整套用戶端功能都跑了一遍；結果怎麼看、下一步做什麼，以 [AGENTS.md](AGENTS.md) 和 [維護手冊](docs/SELF_ITERATION_RUNBOOK.md) 為準。

---

## 詞典維護與已知限制

- **介面翻譯**統一走[社群渲染引擎](plugins/i18n-zh/README.md)。簡體使用固定版本的社群詞典，繁體使用 `dicts_tw/` 裡對齊的詞條；較早的簡體詞典只留作比對。改完執行 `npm run test:localization`，詞典鍵對齊由 `npm run test:dicts` 檢查。
- **手動補詞**：繁中在 `dicts_tw/` 依類別編輯 `common.json`、`page_settings.json` 或 `menu_nav.json`。簡中採用[社群詞典](plugins/i18n-zh/vendor/antigravity-cn-community/src/dictionary.js)，修改舊 `dicts/` 不會生效。
- **已知限制**：翻譯引擎照介面文字比對，對話裡和介面一模一樣的英文片語也可能顯示成中文；真正送出去的內容不變。詞庫鍵名對齊只說明兩邊鍵的集合一致，不等於逐條驗收過譯文，動態規則仍可能讓繁體介面出現簡體中文。另外，2.42.0 新增的設定分段、外掛審核確認等文案還沒有逐條核對，可能仍有漏翻。
- **介面不只一個表面**：`theme-acrylic` 的分區自適應透明層、`theme-studio` 的現代介面和 `readability-control` 的遮罩是三層不同的東西，會同時作用在介面上。玻璃模式下左欄與輸入區會自動隨背後桌布調整深淺與對比度；正文閱讀區若文字看不清，優先去可讀性面板調高不透明度或遮罩強度，不必先把桌布換掉。

---

## 隱私、安全與維運界線

- Wallpaper Hub 只監聽 `127.0.0.1:3210`，工作階段、Host、Origin、CSP 等檢查都在倉裡，可以自己看。使用前請自行核對腳本與相依套件。
- 桌布 ID 與視覺參數儲存在目前使用者的私有狀態目錄。Windows 是 `%LOCALAPPDATA%\antigravity2-cn\wallpaper\wallpaper_config.json`，macOS 是 `~/Library/Application Support/antigravity2-cn/wallpaper/wallpaper_config.json`。工具包目錄裡的舊設定只供第一次遷移時讀取。
- 桌布是你在本機 Wallpaper Engine 裡已經訂閱的內容；倉庫不附帶桌布、用戶端安裝包或任何繞過正版的途徑。是否允許把某張桌布用於目前的用戶端，仍以原軟體和內容作者的要求為準。
- 安裝鎖只憑 PID 判斷程序是否還活著，極端情況下 PID 被重複使用，可能保守地拒絕寫入。請確認沒有安裝器在跑，再核對鎖、待恢復標記與基準，不要盲刪。最後的程序檢查和檔案替換之間仍有一個很窄的競態空窗；macOS 的簽章權限、Windows 的檔案鎖定行為，都以目標機器實測為準。

---

## 授權與使用範圍

本專案目前版本中的原創原始碼與專案文件採用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)。除 Anthropic 等排除對象外，使用者可依授權條款使用、修改、散布本專案，亦可用於商業用途。第 2 條涵蓋為 Anthropic 或其關係企業利益運作的 Claude、Claude Code 等系統。獨立使用者仍可為自己的目的自行選擇工具，但這不賦予 Anthropic 保留本專案內容或用來訓練、評估模型的權利。詳見[授權全文](LICENSE)。

此前依 MIT 或 PolyForm Noncommercial 1.0.0 授權發布的版本，其使用者仍保有當時取得的權利；上游專案、詞典、相依套件與素材也繼續適用各自的原授權，不因本專案更換授權而改授。完整說明見[第三方聲明](THIRD_PARTY_NOTICES.md)，舊 MIT 授權全文與原著作權聲明保存在 [LICENSES/MIT.txt](LICENSES/MIT.txt)。

---

## 致謝與回饋

- 衍生自 [qqxpee/antigravity2-cn](https://github.com/qqxpee/antigravity2-cn)，部分詞典源自 [yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)。現在的介面翻譯還使用了 [antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization) 的渲染引擎與詞典（固定到 `79269b1`，對應其 v2.42.0），其著作權與授權聲明都保留著；完整的來源、版本和雜湊見[第三方聲明](THIRD_PARTY_NOTICES.md)。
- 新桌布選關頁的視覺使用 Three.js r170（MIT）。授權與來源版本隨相依套件一起放在 `design/hub-redesign/vendor/three/`。
- 社區漢化、桌布選關與原生預覽的更多來源，寫在[專案來源與設計參考](docs/PROJECT_REFERENCES.md)和[原生建置說明](native-src/README.md)裡。
- 本倉庫不包含 Google Antigravity 或 Wallpaper Engine 的安裝檔案，也不擁有這些名字和商標。相關權利歸各自權利人所有。
- 用著不順、發現漏翻，或是有想法，歡迎到 [Issues](https://github.com/KK-Skyline/antigravity-skin/issues) 說一聲；修得不錯也歡迎提 PR。

[↑ 回到頂端](#top)
