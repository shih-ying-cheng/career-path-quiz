# 名人的職前學制
詩穎老師｜九年級輔導活動

這份專案包含 GitHub Pages 前端與 Firebase 後端。老師用 Firebase 電子郵件和密碼登入；學生填班級、座號加入，由老師統一開始 8 分鐘倒數。

## 1. Firebase Console

1. 建議為此活動建立新專案，避免更動其他活動的資料庫規則。
2. 新增網頁應用程式，記下 Web API Key 與 Firebase Project ID。
3. 在 Authentication 啟用 Email/Password，在 Users 新增自己的教師帳號。
4. 在 Realtime Database 建立鎖定模式的資料庫，複製完整資料庫網址。
5. 部署 Cloud Functions 需要 Blaze。請在自己的 Firebase Console 確認方案後再部署。

## 2. 填寫設定

- 編輯 `docs/firebase-config.js`。填入 Web API Key，並把 `apiBase` 裡的 `YOUR_FIREBASE_PROJECT_ID` 換成 Project ID。
- 將 `functions/.env.example` 複製為 `functions/.env.你的專案ID`，填入以下三項。
  - `QUIZ_ORIGIN` 是 `https://你的GitHub帳號.github.io`，只有網域，沒有儲存庫路徑或尾端斜線。
  - `QUIZ_DATABASE_URL` 是剛剛複製的完整資料庫網址。
  - `QUIZ_TEACHER_EMAIL` 是 Firebase Authentication 中設定的教師電子郵件。
- 教師密碼只在 Firebase Console 和遊戲的登入欄使用。

## 3. 部署 Firebase 後端

在解壓縮後的專案根目錄執行。需要 Node.js 22 和 Firebase CLI。

```bash
npm install --prefix functions
npx firebase-tools login
npx firebase-tools deploy --only database,functions --project 你的Firebase專案ID
```

部署資料庫規則會更新該資料庫的規則。若共用既有資料庫，請保留原本規則並先確認 `careerQuiz` 禁止網頁客戶端直接讀寫，再部署 Functions。部署輸出若顯示不同 Function URL，以實際網址更新 `apiBase`。

## 4. 發布 GitHub Pages

1. 將解壓縮後專案內的檔案上傳至 GitHub。GitHub Pages 需要 `docs` 資料夾，內含 HTML、設定和圖片。
2. 在 GitHub 儲存庫進入 Settings → Pages，選 Deploy from a branch。
3. 選 `main` 與 `/docs`，儲存後從 Pages 頁面開啟正式網址。
4. 不要把真實的 `functions/.env.你的專案ID` 或任何密碼上傳到 GitHub。Git 指令會依 .gitignore 略過該檔；若在 GitHub 網頁手動上傳，只上傳 `docs` 即可。

## 5. 試跑

1. 老師登入後到「建立班級」，輸入測試班級（例如 901），建立場次。
2. 在另一個瀏覽器視窗，以同班級、不同座號加入。
3. 老師按「開始計時」，確認學生端顯示第 1 題與共同截止時間。
4. 交卷後在「查詢班級成績」確認答題分數、名次與加分。1–5 名加 3 分，6–10 名加 2 分，第 11 名起加 1 分。

這個版本每班保存最近一場。新場次會取代該班上一場的排行榜。網站與 Firebase 的正式網址需等你部署後才會生效。
