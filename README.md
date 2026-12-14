# 練琴室（piano-practice）

個人用的下落音符練琴網頁，給 iPad 搭配電子琴（Web MIDI）練習用。

## 這個 repo 裡有什麼

| 檔案 | 說明 |
|---|---|
| `index.html` | 練琴 App 的網頁。內容已加密，打開後要輸入密碼才看得到 |
| `.nojekyll` | 告訴 GitHub Pages「照原樣發布，不要加工」 |

網址：https://tinyarena996-source.github.io/piano-practice/

## 在 iPad 上怎麼用

1. iOS 的 Safari 不支援 Web MIDI（瀏覽器讀電子琴訊號的功能），所以先到 App Store 下載免費的「Web MIDI Browser」。
2. 用它打開上面的網址，輸入密碼（裝置會記住，下次不用再打）。
3. 電子琴用藍牙 MIDI 或 USB 線接 iPad，在 App 裡按「連接鋼琴」。

## 怎麼更新

這裡的 `index.html` 不是手寫的，是由另一份原始碼自動產生、加密後放上來的。
更新流程：在原始碼那邊重新組裝 → 把產生的加密頁面複製成這裡的 `index.html` → 開 PR 合併 → 幾分鐘後網址就是新版。

## 注意

- 這個 repo 是**公開**的，請不要把密碼或未加密的頁面放進來。
- 內容只供個人練習使用。
