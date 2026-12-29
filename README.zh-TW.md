<div align="center">

<h1>glsl-xray 🩻</h1>

<p align="center">
  <img src="https://img.shields.io/badge/shader-WebGL1%20%C2%B7%20WebGL2%20%C2%B7%20Shadertoy-0b7285?style=for-the-badge" alt="shader: WebGL1 · WebGL2 · Shadertoy">
  <img src="https://img.shields.io/badge/%E5%9F%B7%E8%A1%8C-%E5%9C%A8%E4%BD%A0%E7%9A%84%E7%80%8F%E8%A6%BD%E5%99%A8%E8%A3%A1-1f6feb?style=for-the-badge" alt="執行: 在你的瀏覽器裡">
  <img src="https://img.shields.io/badge/node-%E5%BB%BA%E7%BD%AE%E9%9C%80%E8%A6%81%2022.18%2B-339933?style=for-the-badge" alt="node: 建置需要 22.18+">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-d9480f?style=for-the-badge" alt="授權: MIT">
</p>

<h3><a href="README.md">English</a> | 繁體中文</h3>

貼上 fragment shader，<b>每一行旁邊都看得到當下的畫面</b>。

<br>

![瀏覽器裡的光線步進 shader：每行旁邊有小圖和數值範圍，右邊是最後的畫面](docs/browser-zh.png)

</div>

Shader 沒辦法印出數值，要找出錯的那一行，通常只能一直改最後一行來看。這個工具把每一行在每個像素上的值一次全部畫出來。

## 功能特色 🎯

- [x] **每一行旁邊都有一張圖**，並寫出最小值和最大值
- [x] **迴圈：** 選一行，拉滑桿看它第一次到最後一次的樣子
- [x] **分支：** 沒跑到那一行的像素畫斜線，不會亂填顏色
- [x] **執行次數：** 看每個像素把一行跑了幾次，例如光線步進走了幾步
- [x] **數字：** 點一個像素看精確的值，NaN 和無限大是洋紅色
- [x] **圖片：** `iChannel0` 到 `3` 和 `sampler2D` uniform 都能用，可以選內建圖片或自己的圖片
- [x] **連結：** 分享連結裡就是整支 shader，不會上傳任何東西，你自己的圖片也不會放進去
- [x] **11 個範例**可以直接玩，其中一個是故意寫壞的

## 看清楚其中一行 📺

![光線步進的其中一行放大顯示，下面可以切換第幾次執行](docs/page.png)

選一行，它的畫面就會放大。迴圈裡的行可以拉下面的滑桿，從第一次看到最後一次。

| 顯示方式 | 顏色的意思 |
| :-- | :-- |
| **調整顏色** | 把最小到最大的範圍拉開，差別比較明顯 |
| **原本顏色** | 照螢幕會顯示的顏色 |
| **執行次數** | 每個像素跑了這一行幾次 |

## 環境需求 📦

| | |
| :-- | :-- |
| 建置 | Node 22.18 以上 |
| 使用 | 支援 WebGL2 的瀏覽器 |

## 快速開始 🚀

```shell
git clone https://github.com/jackychenlu/glsl-xray.git
cd glsl-xray
npm install
npm run build
```

打開 `dist/index.html`，整個工具就是這一個檔案。只有字型從外部載入，沒有網路也能用。

1. 選一個範例，或按**編輯**貼上自己的 shader。
2. 從上往下看，找到第一張不對勁的圖，問題就在那一行或它的上一行。
3. 點一下畫面，看那個像素的精確數字。
4. 按**分享**，複製一個裝著整支 shader 的連結。

## 看得懂哪些 shader 📋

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

## 運作方式 🧭

```mermaid
flowchart LR
    A["你的 shader"] --> B["在每個敘述後面<br>加一個記錄器"]
    B --> C["只編譯一次"]
    C --> D["輪流讓第 1、2、3…<br>個記錄器收聽"]
    D --> E["從 GPU 讀回<br>原始位元"]
    E --> F["最後才選顏色，<br>一行一張圖"]
    A --> G["畫一次沒改過的<br>shader"]
    G --> H{"最後畫面<br>一樣嗎？"}
    C --> H
    H -- "不一樣" --> I["藏起每一行的圖，<br>並說明原因"]
```

一般做法是把 shader 切到某一行，再畫那一行。glsl-xray 執行完整的 shader，只編譯一次，在每個敘述後面放一個記錄點，再用一個數字決定由哪個記錄。所以迴圈、提早離開和函式呼叫，都和沒加記錄點時一樣。

取回的是原始位元，不是顏色，因此你讀到的數字就是 shader 當時的數字，上色是之後才做的。

每次打開 shader，都會拿最後畫面和原本的 shader 比對。超過 0.5% 的像素相差多於 2（滿分 255）時，會藏起每行的圖並說明原因。

## 怎麼驗證 ✅

`npm test` 用 [headless-gl](https://github.com/stackgl/headless-gl) 繪圖：Chrome 使用的 ANGLE shader 編譯器，以 CPU 執行。

- **範例：** 每個有值的行，都和另一支只用文字插入做出來的 shader 比對。直接寫在 main 裡的行，還會和真的停在那一行的 shader 比對。
- **隨機程式：** 60 支含迴圈和分支的隨機程式，同時寫成 GLSL 和 JavaScript，每一行、最多 12 次執行都要一致。
- **材質：** 三種寫法的 shader 都拿某一行讀到的值，和圖片本身的位元組比對。
- **麻煩的寫法：** 同名變數、switch 往下掉、函式裡的 `discard`、巨集、NaN 等等，和手算的答案比對。
- **網頁：** 建置好的檔案在 jsdom 裡執行，底下是真的 WebGL。

沒有驗證：還沒有人親手試過。這份說明的第一張圖是在 Linux 上用 Chromium 158 拍的，沒有用顯示卡，所以確定能開、畫得出來；真的顯示卡、手機和觸控都沒測。第二張圖是用列印工具把網頁輸出排版而成，不是瀏覽器截圖。

## 使用前先知道 ⚠️

- 這裡的 `iChannel` 一律是平面圖片。程式碼看不出它在 Shadertoy 上原本是 buffer 還是 cube map，請換一張接近的圖。
- 自己的圖片會縮到長邊 1024 像素以內。在 WebGL1 的 shader 裡，邊長不是 2 的次方的圖不能重複，和一般瀏覽器一樣。
- 每一行顯示的是整個敘述做完之後的值。
- `for` 那一行顯示每一圈開始時的計數器，括號裡的其他變化不會顯示。
- 多出來的程式可能讓編譯器在最後幾位數有不同的進位。
- 被丟掉的像素旁邊，`dFdx`、`dFdy`、`fwidth` 的值由顯示卡決定，任何 shader 都是如此。
- 長的 shader 要等一下才會打開。用 CPU 繪圖時，114 個值花 0.5 秒，334 個值花 2.6 秒。

## 常見問題 🤔

### ❓ 我的 shader 被拒絕了

它會指出是哪一行不支援。常見的原因是 Shadertoy 的 buffer、cube map、3D 材質或矩陣 uniform，完整清單在[看得懂哪些 shader](#看得懂哪些-shader-)。

### ❓ 每一行的圖都不見了

加了記錄器的版本，最後畫面和原本的不同，每一行的圖就不一定可靠，所以全部藏起來。頁面會寫出差了多少。

### ❓ 材質看起來和 Shadertoy 上不一樣

從程式碼看不出 `iChannel` 後面原本是哪張圖。請選一張接近的，或載入自己的圖片。

## 參與開發 🛠️

`npm test` 會先建置頁面，再跑上面所有檢查。頁面在 `site/`，加記錄器的部分是 `src/instrument.ts`，範例在 `src/examples.ts`。

## 授權 📝

MIT。十一個範例 shader 都是為這個專案寫的。網頁從 Google Fonts 載入 IBM Plex 和 Noto Sans TC，兩者都採 SIL Open Font License。

授權條文見 [LICENSE](LICENSE)。
