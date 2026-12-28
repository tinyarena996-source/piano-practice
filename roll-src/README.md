# 琴捲（roll）

接鋼琴用的練習網頁。`roll/` 是網站實際讀的成品，這個資料夾是原始碼。

- 網址：https://tinyarena996-source.github.io/piano-practice/roll/
- 曲子在私人資料夾，不在這個 repo。成品裡的 `songs.enc`、`sheets.enc` 是加密過的。

| 檔案 | 做什麼 |
|---|---|
| `js/music.js` | 讀曲子、分四個難度 |
| `js/judge.js` | 判斷彈對彈錯（跟拍、等我）、逐步加速的規則 |
| `js/player.js` | 時間、循環、節拍聲、伴奏排程 |
| `js/midi.js` / `js/audio.js` | 鋼琴訊號進出 / 這台裝置的聲音 |
| `js/stage.js` | 畫紙捲、鍵盤、整首長條 |
| `js/store.js` / `js/vault.js` | 練習紀錄 / 解密 |
| `js/main.js` | 畫面和按鈕 |

重新組裝（需要 node，以及 python 的 fonttools、brotli）：

```
npm i
npm test
node build.mjs <私人資料夾> <ChironGoRoundTC 字型檔>
```

字型檔只在文字有變動時需要：<https://github.com/google/fonts/tree/main/ofl/chirongoroundtc>（OFL 授權）。
加新歌：把 JSON 放進私人資料夾的 `piano_app/songs/`，再重新組裝。

鋼琴取樣：Salamander Grand Piano V3，Alexander Holm，CC BY 3.0。
