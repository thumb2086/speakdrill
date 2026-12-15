# LESSONS.md — speakdrill 踩坑紀錄（以免再犯）

> 每一條都來自真實發生過的事故。寫在改 code 之前先讀一遍。

---

## 1. 不要憑肉眼「覺得正則不對」就改（v0.2.14 → v0.2.24 事故）

**症狀**：使用者 TUI 跑課，每句都是 0~7 分、`#0` 無限重試，整課永遠完不成。

**根因**：MyET10 實際 console 輸出是：

```
CallApp:<FlashGame Action="RENEW" SentenceIdxArray="0" APSessionID="291866" />
```

我在 v0.2.14 把原本**其實正確**的正則（能匹配上面格式）「修」成
`RENEW\s+SentenceIdxArray="..."`——少了前面的 `Action="RENEW"`，永遠不匹配。
後果：`cur_idx` 恆為 `None` → **TTS 從來沒播放** → 麥克風只收到環境雜音 → 每句 5 分
→ 全部 ✗ 重試到 max_retry 放棄。

**修正**（v0.2.24）：`Action="RENEW"\s+SentenceIdxArray="([0-9]+)"`，全課 9/9 完成、平均 91.2。

**規則**：
1. 正則／解析器看起來不對 → **先抓真實樣本再改**。用 `SPEAKDRILL_DEBUG=1`（見下）
   讓程式印出 console event 原文，對照實際格式寫 regex，不要腦補。
2. 改完**一定要實測跑完一整課**，看到 `▶ #n` 出現、分數 80+、`✓ <LessonID> 平均 xx`，
   才能宣稱修好。`cargo build --release` 成功 ≠ 功能正常。
3. 子代理／文件說的「應該是 clamp／索引／型別問題」只是假設。
   **實際 log 優先於任何診斷。**

---

## 2. `SPEAKDRILL_DEBUG=1` 是標準除錯入口

TUI／CLI 執行時設環境變數即可看到 MyET 的 console event 原文與對話框內容：

```powershell
$env:SPEAKDRILL_DEBUG="1"      # PowerShell：不是 CMD 的 set X=Y
speakdrill                      # 或 speakdrill run --lesson ...  
```

log 會出現：

```
[cd] CallApp:<FlashGame Action="RENEW" SentenceIdxArray="0" APSessionID="..." />
RESUME_DIALOG|<對話框內文前 300 字>
```

- `[cd]` = MyET console event 原文（從 CDP `Runtime.consoleAPICalled` 抓到的）
- `RESUME_DIALOG|` = 「繼續進行未完成的句子」對話框出現時印出的 body 前 300 字

**沒看到 `[cd]` 開頭的行 → 代表根本沒抓到 console event，先查 CDP 連線／debug port，再查正則。**

---

## 3. 「修完」的定義：跑完整一課驗收

本專案的驗收標準（依序）：

1. `cargo build --release` 成功
2. `speakdrill doctor` 全部正常
3. **`SPEAKDRILL_DEBUG=1 speakdrill run --lesson <某一課>` 跑完整課**：
   - 有 `▶ #n`（TTS 有播）
   - 每句分數 ≥ pass_score（預設 80）
   - 結尾印出 `✓ <LessonID> 平均 xx（N 句 / xx 秒）`
4. 若改的是 TUI／GUI 流程：啟動後目錄載入正常、課本列表有完成率
5. 才考慮 bump 版本、tag、push、等 CI、npm 安裝驗證

v0.2.14 的事故就是在第 3 步缺席的情況下發布的。**不准跳過。**

---

## 4. PowerShell 與 git 的相處規則

**事故**：`git commit -m "fix: ... \d+ ..."`
→ PowerShell 雙引號內 `\d`／`\"` 不會照 bash 規則處理；`\"` 不是跳脫，字串提前結束，
後半段被當成指令執行 → `\d+: 無法辨識…`，commit 失敗，
但 **tag v0.2.24 已經建到舊 commit**。事後只好刪 tag、重建、`git push --force` tag。

**規則**：
1. commit message 只要含**雙引號或反斜線**（尤其正則 `\d`、`\s`）→ 一律寫檔 + `git commit -F <file>`。
2. PowerShell 雙引號字串的跳脫字元是反引號 `` ` ``，不是 `\`。跨 shell 相容的 message 用 `-F`。
3. tag 推上去才發現指錯 commit → `git tag -d <tag>` 本地刪、重建、`git push --force origin <tag>`；
   CI 的 `verify` job 會核對 tag ↔ Cargo.toml ↔ npm/package.json 版本一致才放行，所以 force 後要確認 CI 重跑。
4. PowerShell 環境變數：`$env:NAME="value"`，不要用 CMD 的 `set NAME=value`。

---

## 5. MyET 對話框／UI 文字不要寫死完整句子

**現象**：`繼續進行未完成的句子` 對話框，早期版本用完整字串 `body.includes('繼續進行未完成的句子')`
比對，不同 MyET build 文案不同就匹配不到。

**現在的做法**：
- 用寬鬆關鍵字 `未完成` 匹配 body
- 按鈕用**多候選**依序嘗試：`['否','不要','從頭開始','重新開始','重來']`（resume='是' 時用 `['是','繼續','繼續練習']`）
- 匹配到就 `console.log('RESUME_DIALOG|' + body.slice(0,300))`，方便事後確認實際文案
- 對話框配 `SPEAKDRILL_DEBUG=1` 才會留 log

**規則**：凡是依賴「App 畫面上的文字」的判斷，都必須寬鬆匹配 + 多候選 + 除錯輸出，
**不要**依賴某一個 build 的完整文案。

---

## 6. 驗證「修好」的操作順序（除錯 SOP）

```
1. speakdrill doctor            # 先確認 CDP/裝置/TTS 全部 OK；不 OK 先修環境
2. $env:SPEAKDRILL_DEBUG="1"
   speakdrill run --lesson <一課>   # 看 [cd]、▶、✗、平均
3. 定位問題層次：
   - 沒有 [cd] 行         → CDP 沒連上／沒抓到 console → 查 cdp.rs、debug port、自動啟動
   - 有 [cd] 但沒有 ▶     → cur_idx 沒抓到 → 查 RENEW 正則（見第 1 條）
   - 有 ▶ 但分數全 ✗      → TTS 播放或 per-app 麥克風／音量問題 → 查 doctor、audio.rs
   - 對話框卡住        → 查 RESUME_DIALOG 行，依實際文案改候選按鈕
4. 修完 → 重跑第 2 步 → 全課通過 → 才發版
```

---

## 7. commit message 暫存檔不要放 repo 根目錄（連犯兩次）

**事故**：`git add -A` 把 `.thumb-work-commit.txt`／`commitmsg.txt` 一起提交進 repo
（v0.2.24 發布與本次 refactor 各一次），事後只能再補一個 `git rm` 的 chore commit 清掉。

**規則**：
1. commit message 暫存檔一律寫到 `C:\Users\CPXru\.thumb-work\`，**不要**放在 repo 根目錄。
2. `git add` 用明確路徑（`git add README.md crates/...`），**不要用 `git add -A`**。
3. 「先 `add` 再 `Remove-Item` 暫存檔」的順序必然踩雷，直接把暫存檔放 repo 外才一勞永逸。

## 8. 小結（每條一行版）

| # | 一句話 |
|---|---|
| 1 | 正則先抓真實樣本（`SPEAKDRILL_DEBUG=1`）再改，不要肉眼改 |
| 2 | `SPEAKDRILL_DEBUG=1` 印 `[cd]` 與 `RESUME_DIALOG|`，是標準除錯入口 |
| 3 | 「修好」= 跑完整一課看到 `✓ 平均 xx`，不是 build 過 |
| 4 | commit message 含雙引號／反斜線 → 寫檔 + `git commit -F`；tag 指錯 → `push --force` |
| 5 | 依賴 App 畫面文字的判斷：寬鬆匹配 + 多候選按鈕 + 除錯輸出 |
| 6 | 除錯順序：doctor → DEBUG run → 依 [cd]/▶/✗ 定位層次 → 修 → 重跑驗收 |
| 7 | commit message 暫存檔寫到 `.thumb-work\`，`git add` 用明確路徑不用 `-A` |
| 11 | MyET「學習時間」只顯示 client 端讀到的值，不是 actual practice（被 idle 灌多）；不要用顯示/驗收代替實際單課測試 |
| 12 | 外部工具（piper）崩潰時 `stdout/stderr` 常全空 + 非 0 exit（如 `0xC0000409`）：一定要把 exit code 帶回錯誤訊息，且「doctor 只檢查檔案存在」診斷不出壞模型 —— 自我測試（實際跑一次）才抓得到 |
| 13 | 大型下載資源加「大小 + SHA-256 對上游 oid」雙重驗證；對不上就自動重抓 + 刪除壞檔，不準存在 `>=1KB` 的寬鬆檢查把殘缺檔案當成正常 |
| 14 | **piper 無法開啟含非 ASCII 字元的模型路徑**（中文使用者名稱 → 每一句都 0xC0000409、無任何輸出）：先把路徑改成純 ASCII 再排其他問題；安裝路徑也要納入診斷面 |
| 15 | 「解析不到句子」不一定是 bug — LLBS／ETS 課本的 `Type="ETS"`、`LineCount="0"` 沒有逐句設計；排錯先問「這課本有逐句練習嗎？」 |

---

## 9. 跑課網址的 CodeName 必須與目錄一致（v0.2.29）

**症狀**：TUI 選了 BKM-B2B，MyET 頁面卻顯示「2A/Unit 5.1」，第一句 2 分。

**根因**：`pipeline::run_lesson` 不分課程，一律把 `cfg.code`（設定檔的 BKM_2A）帶進 `ScoringPage.aspx` 的 `CodeName=`。
課程屬於 B2B，頁面開的是 2A → 內容對不上。

**修正（v0.2.29）**：目錄抓課程時就把當時用的 CodeName 存進 `LessonRef.code`，跑課網址用這個。
舊快取沒有 `code` 欄位 → `#[serde(default)]` + 讀取時以目前 CodeName 覆寫，相容。
`speakdrill run --lesson X`（無 `--code` 參數）也改為先在設定的 CodeName 找，找不到就掃所有目錄定位。

**教訓**：
1. 任何「全域設定」被用於「每個項目各自不同」的資料，一定會錯 — 要把來源存到項目上（`LessonRef.code`）。
2. 選單做對不代表跑進去也對；要沿著資料鏈一路檢查到「實際發出的 HTTP 請求」。

---

## 10. `readyState=complete` ≠ 資料填完（v0.2.30 事故）

**症狀**：MyET 重開後 TUI 顯示「MyET 官方累計 0.0 小時」，全部課本 0%。

**根因**（兩個獨立的賽跑）：
1. MyET 開機比 CDP port 早好，TUI 自動啟動後立刻抓目錄 → `CategoryLessonScores.aspx` 的 best_score 全是 null → 落回只有課名的 `CatalogPage.aspx` → **劣化結果被寫進快取蓋掉好資料** → 全部 0%。
2. Dashboard.aspx 的官方值（學習時間/LV/證書）是 **JS 非同步填進去的**，HTML 先畫 placeholder（時間 `0.0 分`、證書/LV 空），readyState=complete 就讀會直接吃到 placeholder。

**修正**：
- 目錄抓取前先等 `readyState==complete 且 URL 含 AudreyWeb`（最多 30 秒）。
- 官方統計改直接讀元素 id（`lblLearnTimeValue`/`Unit`、`divCertificateValue`、`lblExpValue`），輪詢到「證書與 LV 皆非空」才採用；讀不到才退回 innerText regex。
- 目錄快取保護：refresh=false 且「新抓 0 個有成績、舊快取 ≥1 個」→ 保留舊快取不覆蓋。

**教訓**：
1. 凡是「App 畫面上的數字」，先問一句：**這是 SSR 內容還是 JS 填的？** 填的是 → 直接讀元素 id + 輪詢非空，別讀 innerText。
2. 任何會**毀掉好資料**的覆寫路徑（寫快取/寫設定）都要有保留舊值的保護條件。
3. `shell.remove_item` 之外，「讀取+寫快取」也是一種破壞性動作，要像對待刪除一樣謹慎。

---

## 11. MyET「學習時間」是空時數膨脹（v0.2.55 觀測）

**症狀**：MyET 顯示的線上累計時間遠大於實際練習時數，例如 12 分鐘沒練的空 Idle 也會 +1.3 小時，只對 `op=GetAccOnlinePeriod` 的後端 Account + Redis 真實累加來自帳號存活時間，與 Path / Lesson 完成紀錄繫不到一起，所以：
- 它不是「你練了幾小時」
- 它是「你 session 開過多久」
- 只收集到不存在的任何對端參數，也沒 client-side heartbeat

**觀測到的資訊**：
- GET-Hours value 來自 `POST AJaxServices.aspx?op=GetAccOnlinePeriod` → `{"Online": 77217, "Detail": {"value": "21.5", "unit": "時"}}`
- 過兩次連讀都得到完全一致的值 → 不見任何增量直到 SESSION 關閉/重啟後刷新
- 沒 client heartbeat（CDP Network 45 秒收集 0 個 XHR）
- Dashboard 首次載入會打 `SetAccOnlinePeriod()`，資訊跟著 fill
- 官方 API 回的 `Online` 是精確秒數 ≈ 21.45 小時 × 3600 = 77220 秒（差 < 0.05%）

**目前狀態**：使用者明確表明不處理、顯示不動、display 不改；只確認機制存在並留下記錄。

**教訓**：
1. 使用者提到的「bug」有時是機制不是失誤 — 你必須先逆向搞懂再判定是不是要改
2. CDP Network 不見得就看出來 — 會有靜態結果只在 reload/restart 時反映，不一定是即時更新

---

## 12. Piper 崩潰全空訊息（v0.2.57 修正）

**症狀**：使用者的裝置（非開發機）每課第一句合成失敗：`句子 #0 合成失敗：piper 失敗：` —— 冒號後面一片空白。

**根因**（兩層）：

1. speakdrill 呼叫 piper 時把 `stdout` 設為 `Stdio::null()`，崩潰時什麼都不印的 piper 留給我們空的 `stderr`，而我們又沒把 exit code 帶進錯誤訊息 → 訊息全空。
2. 使用者端的真正問題：Piper 聲音模型 `en_US-lessac-medium.onnx`（約 63 MB）下載不完整／損毀。以截斷 2 MB 的模型實測，piper 會以 `0xC0000409`（STATUS_STACK_BUFFER_OVERRUN / FAST_FAIL）崩潰，stdout 與 stderr 皆空、不產生 wav —— 與截圖完全一致。
3. 加重因素：`curl` 只檢查檔案 ≥ 1 KB；`doctor` 只檢查檔案存在 → 壞模型全程沒被發現。

**修正（v0.2.57）**：

- `tts.rs`：`stdout` 改為 pipe 捕捉，失敗訊息包含 **exit code（含 0xXXXXXXXX）+ stdout + stderr**（截斷 400 字）。
- `piper.rs`：新增 `piper_self_test()` — 實際合成「Hello.」，fresh install 與既有安裝都會過（約 1 秒）。
- `doctor`：TTS 檢查改為真的合成一句，不再只看 `exists()`。
- 新增 `#[ignore]` 測試 `piper::tests::corrupt_model_reports_exit_code`（需本機已安裝 piper）記錄此事故。

**損毀模型的標準症狀對照**：

| exit code | 常見原因 |
|---|---|
| `0xC0000409` | 模型 onnx 損毀／不完整（本機截斷 2 MB 實測重現） |
| `0xC0000005` | 防毒軟體擋下 piper.exe 子程序 |
| 啟動失敗（spawn 錯） | 執行檔不存在／架構不符／DLL 缺失 |

**教訓**：

1. 呼叫外部工具一定要把 exit code 帶進錯誤訊息 —— 「什麼都沒印」是崩潰行為不是訊息內容。
2. 任何「檔案存在 = 正常」的假設都是錯的，尤其下載的大型資源：自我測試（真的用一次）才準。
3. 除錯順序遇到「錯誤訊息空白」：先找到工具的 stdout/stderr 實際去向（null？pipe？），再查工具自己的行為。

---

## 13. 用 SHA-256 對上游 oid 驗證模型完整性（v0.2.59）

**症狀**：使用者的 `init` 走完後，執行任何課還是 `piper 失敗（exit 0xC0000409）`。`doctor` 的「全檔案存在」檢查通過，因為 `curl` 只驗 `>= 1024` bytes。

**根因**：63 MB 下載半路中斷 → 殘缺但非零的 onnx 留在磁碟上 → piper 載入時崩潰。

**修正（v0.2.59）**：

- `piper.rs` 新增常數 `MODEL_SHA256` / `MODEL_JSON_SHA256` / `MODEL_SIZE` / `MODEL_JSON_SIZE`（對上 HuggingFace `resolve/v1.0.0` 的 LFS oid，與本機實測可用模型交叉驗證一致）。
- `model_integrity()`：大小 + SHA-256 雙檢（檔案）；onnx 與 onnx.json 都驗。
- `download_verified()`：下載即驗，不符就**刪除**並提示重跑 init（避免壞檔案被 `piper_paths()` 誤認為已安裝）。
- `ensure_piper()`：已安裝的 piper 先驗模型，壞了**自動重抓**，不需要使用者手動刪資料夾；fresh install 也走同一條驗證。
- 新增 `#[ignore]` 測試 `model_integrity_detects_truncated_model`（健康模型應通過；截斷 2MB 案例應報「大小不符」）。

**加速 CI 的同步動作**：`codegen-units = 1` → 預設 16（thin LTO 保留）；`cache-on-failure: true`；`npm install -g npm@11` 改為只有版本不足才跑。

**教訓**：

1. 下載的模型/資源驗證要綁定到**內容本身（hash + size）**，不要綁定到行為（「檔案在就好」）或粗糙門檻（>= 1KB）。
2. 驗證標準要取自**上遊的可信聲明（LFS oid/pointer）**，再用本機實測交叉確認，不要自己尻一個 hash。
3. 自動重抓比要求使用者手動刪檔更少失敗步驟 —— 刪除損毀檔案而非覆蓋到一半。

---

## 14. Piper 無法開啟非 ASCII 路徑（v0.2.60-beta.1 修正）

**症狀**：使用者的 `init` 全綠（聲音檔下載完整、hash 驗證通過），但任何課的每一句都 `句子 #0 合成失敗：piper 失敗（exit 0xC0000409）：無輸出`。`doctor` 說 piper 存在、模型驗證也通過，合成卻永遠崩潰。

**根因（一語）**：piper 本體吃不了**含非 ASCII 字元的路徑** —— 使用者名稱是中文（`C:\Users\還是的\...`）時，模型路徑對 piper 而言是無效的 → 啟動後 fastfail（`0xC0000409`），stdout/stderr 皆空。

**實測**：
- 模型路徑不存在 → piper exit `-1073740791`（`0xC0000409`）、無輸出、無 wav。
- 把完全正確的模型複製到中文資料夾 `…\測試資料夾\你好\piper\` → 同一個 `0xC0000409`、無 wav。
- 同一份模型 + json 放在純 ASCII 路徑 → 正常合成。

**修正（v0.2.60-beta.1）**：

- `piper_root()`：piper 安裝位置改解析為 **ASCII-only**。
  - 既有 `%APPDATA%\speakdrill\piper` 若本身全 ASCII → 繼續用（不動顯本機）。
  - 否則 → 機器級 ASCII 位置 `C:\Users\Public\speakdrill\piper`（Windows 保證存在、使用者可寫、永遠 ASCII）。
- `migrate_from_legacy()`：既有安裝在非 ASCII 路徑且模型 intact → **本機複製**（不重抓 84 MB）→ `piper_paths()` 指向新位置 → `init` 自動把 config.json 的 exe/model 路徑重寫為新路徑。
- 全部下載流程不變（仍是 download_verified 驗證 + 自我測試）。

**教訓**：
1. 疑難排解先看**環境**（路徑、使用者名稱、磁碟編碼），再看資料本身 —— 雜湊全對卻還崩潰，兇手常是環境。
2. 「無輸出 + 非零 exit」在 Windows 還有一個高頻場景：**非 ASCII 路徑**（argv / ANSI 轉碼吃不下）。
3. 環境假設（ASCII-only 路徑、Public 資料夾可寫）寫進自動化比寫進文件更能保護下一個使用者。


---

## 15. 預設設定值不能是「保證失敗」的佔位符（v0.2.62 修復）

**症狀**：使用者沒跑過 `init`（或 config.json 不存在）時，每一課每一句都印
`句子 #0 合成失敗：TTS 命令回傳失敗：# 由 speakdrill init 自動設定 Piper；此處保留為相容`。

**根因**：`Config::default()` 的 TTS 引擎是 `Command { template: "# ..." }`（一行註解），
而 `synthesize()` 真的把它交給 `cmd /C` 執行 —— 註解不是命令，必定失敗，
錯誤訊息還把註解原文當成「命令輸出」貼給使用者。

**修法**：
- `TtsEngine::is_unconfigured()`：辨識佔位值。
- `synthesize()`：佔位值直接回可行動訊息「TTS 尚未設定：請先執行 speakdrill init」。
- `Config::load_or_default()`：佔位值但磁碟已有 piper → 自動接上。
- TUI／GUI 開跑前檢查：未設定就 Fatal 停下，不要讓每一句都失敗。
- `doctor`：佔位值算 ✗（原本印 `command: ...` 看起來像正常）。

**教訓**：預設值要嘛能跑、要嘛明確說「尚未設定」；不能是一個會被真的執行、
而且錯誤訊息還會誤導的佔位符。
