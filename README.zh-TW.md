# glsl-xray

[English](README.md)

貼上 fragment shader，每一行旁邊都看得到當下的畫面。

![光線步進的 shader，每行旁邊有小圖，其中一行放大顯示](docs/page.png)

Shader 沒辦法印出數值，要找出錯的那一行，通常只能一直改最後一行來看。這個工具把每一行在每個像素上的值一次全部畫出來。

- **迴圈：** 選一行，拉滑桿看它第一次到最後一次的樣子。
- **分支：** 沒跑到那一行的像素畫斜線，不會亂填顏色。
- **執行次數：** 看每個像素把一行跑了幾次，例如光線步進走了幾步。
- **數字：** 點一個像素看精確的值。NaN 和無限大是洋紅色。
- **圖片：** `iChannel0` 到 `3` 和 `sampler2D` uniform 都能用。可以選雜訊、石頭、棋盤格、座標，或用你自己的圖片。
- **連結：** 分享連結裡就是整支 shader，不會上傳任何東西。你自己的圖片不會放進連結。

## 執行

建置需要 Node 22.18 以上，瀏覽器要支援 WebGL2。

```
npm install
npm run build
```

打開 `dist/index.html`，整個工具就是這一個檔案。只有字型從外部載入，沒有網路也能用。

## 看得懂哪些 shader

| Shader | 支援嗎 |
| :-- | :-- |
| Shadertoy 的 `mainImage` | 可以，含 `iTime`、`iResolution`、`iMouse`、`iFrame`、`iDate` |
| WebGL1（`gl_FragColor`） | 可以，含 `u_time`、`u_resolution`、`u_mouse` 這類名稱 |
| WebGL2（`#version 300 es`） | 可以，限一個顏色輸出 |
| 自己的數字、向量、bool uniform | 可以，會出現滑桿 |
| 名稱含 uv、tex 或 coord 的 `vec2` 輸入 | 可以，整張圖從 0 到 1 |
| 平面材質：`iChannel0` 到 `3`、`sampler2D` uniform | 可以，用內建圖片或你自己的 |
| 巨集、`#if`、struct、陣列、`out` 參數、`switch`、`discard` | 可以 |
| Shadertoy 的 buffer、cube map、3D 和整數材質、材質陣列、矩陣或陣列 uniform、其他輸入、多個輸出 | 不行，會說是哪一行 |
| 要看的值超過 500 個 | 不行，會直接說 |

矩陣、陣列和 struct 沒辦法用一張圖表示，那幾行會直接註明。

## 原理

一般做法是把 shader 切到某一行，再畫那一行。glsl-xray 執行完整的 shader，只編譯一次，在每個敘述後面放一個記錄點，再用一個數字決定由哪個記錄。所以迴圈、提早離開和函式呼叫，都和沒加記錄點時一樣。

取回的是原始位元，不是顏色，因此你讀到的數字就是 shader 當時的數字，上色是之後才做的。

每次打開 shader，都會拿最後畫面和原本的 shader 比對。超過 0.5% 的像素相差多於 2（滿分 255）時，會藏起每行的圖並說明原因。

## 怎麼驗證

`npm test` 用 [headless-gl](https://github.com/stackgl/headless-gl) 繪圖：Chrome 使用的 ANGLE shader 編譯器，以 CPU 執行。

- **範例：** 每個有值的行，都和另一支只用文字插入做出來的 shader 比對。直接寫在 main 裡的行，還會和真的停在那一行的 shader 比對。
- **隨機程式：** 60 支含迴圈和分支的隨機程式，同時寫成 GLSL 和 JavaScript，每一行、最多 12 次執行都要一致。
- **材質：** 三種寫法的 shader 都拿某一行讀到的值，和圖片本身的位元組比對。
- **麻煩的寫法：** 同名變數、switch 往下掉、函式裡的 `discard`、巨集、NaN 等等，和手算的答案比對。
- **網頁：** 建置好的檔案在 jsdom 裡執行，底下是真的 WebGL。

沒有驗證：還沒有人親手試過，所以真的顯示卡、真的瀏覽器版面和觸控都沒測。上面那張圖是用列印工具把網頁輸出排版而成，不是瀏覽器截圖。

## 使用前先知道

- 這裡的 `iChannel` 一律是平面圖片。程式碼看不出它在 Shadertoy 上原本是 buffer 還是 cube map，請換一張接近的圖。
- 自己的圖片會縮到長邊 1024 像素以內。在 WebGL1 的 shader 裡，邊長不是 2 的次方的圖不能重複，和一般瀏覽器一樣。
- 每一行顯示的是整個敘述做完之後的值。
- `for` 那一行顯示每一圈開始時的計數器，括號裡的其他變化不會顯示。
- 多出來的程式可能讓編譯器在最後幾位數有不同的進位。
- 被丟掉的像素旁邊，`dFdx`、`dFdy`、`fwidth` 的值由顯示卡決定，任何 shader 都是如此。
- 長的 shader 要等一下才會打開。用 CPU 繪圖時，114 個值花 0.5 秒，334 個值花 2.6 秒。

## 授權

MIT。十一個範例 shader 都是為這個專案寫的。網頁從 Google Fonts 載入 IBM Plex 和 Noto Sans TC，兩者都採 SIL Open Font License。
