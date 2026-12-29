<div align="center">

<h1>glsl-xray 🩻</h1>

<p align="center">
  <img src="https://img.shields.io/badge/shaders-WebGL1%20%C2%B7%20WebGL2%20%C2%B7%20Shadertoy-0b7285?style=for-the-badge" alt="shaders: WebGL1 · WebGL2 · Shadertoy">
  <img src="https://img.shields.io/badge/runs-in%20your%20browser-1f6feb?style=for-the-badge" alt="runs: in your browser">
  <img src="https://img.shields.io/badge/node-22.18%2B%20to%20build-339933?style=for-the-badge" alt="node: 22.18+ to build">
  <img src="https://img.shields.io/badge/license-MIT-d9480f?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.zh-TW.md">繁體中文</a></h3>

Paste a fragment shader and see <b>the picture at every line</b>.

<br>

![A ray marcher in the browser: a small picture and its range beside every line, and the final picture on the right](docs/browser.png)

</div>

A shader has no print statement, so finding a bad line usually means editing the last one over and over. Here each line shows what it held, for every pixel, all at once.

## Features 🎯

- [x] **A picture beside every line**, with the lowest and highest value it held
- [x] **Loops:** pick a line and slide through its runs, first to last
- [x] **Branches:** pixels that never got to a line are striped instead of filled with a guess
- [x] **Runs:** see how many times each pixel ran a line, such as the steps of a ray marcher
- [x] **Numbers:** tap a pixel for its exact values. NaN and infinity show in magenta
- [x] **Pictures:** `iChannel0` to `3` and `sampler2D` uniforms work, with built-in pictures or your own
- [x] **Links:** a shared link holds the whole shader. Nothing is uploaded, and your own pictures are left out
- [x] **Eleven examples** to start from, one of them broken on purpose

## Looking into one line 📺

![One line of the ray marcher shown large, with buttons to step through its runs](docs/page.png)

Pick a line and its picture gets large. Inside a loop, the slider under it goes from the first run to the last.

| View | What the colours mean |
| :-- | :-- |
| **Fit colours** | Stretched so that the lowest and highest values are easy to tell apart |
| **True colours** | The value as the screen would show it |
| **Runs** | How many times each pixel ran this line |

## Requirements 📦

| | |
| :-- | :-- |
| To build | Node 22.18 or newer |
| To use | A browser with WebGL2 |

## Quick start 🚀

```shell
git clone https://github.com/jackychenlu/glsl-xray.git
cd glsl-xray
npm install
npm run build
```

Open `dist/index.html`. That one file is the whole tool. Only its fonts load from outside, and it works without them.

1. Pick an example, or press **Edit** and paste your own shader.
2. Read down the pictures until one looks wrong. That line, or the one above it, is where to look.
3. Tap the picture to read the exact numbers at a pixel.
4. Press **Share** to copy a link that holds the shader.

## What it can read 📋

| Shader | Supported |
| :-- | :-- |
| Shadertoy `mainImage` | Yes, with `iTime`, `iResolution`, `iMouse`, `iFrame`, `iDate` |
| WebGL1 (`gl_FragColor`) | Yes, with `u_time`, `u_resolution`, `u_mouse` and similar names |
| WebGL2 (`#version 300 es`) | Yes, with one colour output |
| Your own number, vector and bool uniforms | Yes, with sliders |
| `vec2` inputs with uv, tex or coord in the name | Yes, 0 to 1 across the picture |
| Flat textures: `iChannel0` to `3`, `sampler2D` uniforms | Yes, with built-in pictures or your own |
| Macros, `#if`, structs, arrays, `out` parameters, `switch`, `discard` | Yes |
| Shadertoy buffers, cube maps, 3D and integer textures, arrays of textures, matrix or array uniforms, other inputs, several outputs | No, it tells you which line |
| More than 500 values to watch | No, it tells you |

Matrices, arrays and structs have no single picture, so those lines say so.

## How it works 🧭

```mermaid
flowchart LR
    A["Your shader"] --> B["Add a recorder<br>after each statement"]
    B --> C["Compile once"]
    C --> D["Draw with recorder 1, 2, 3 …<br>listening"]
    D --> E["Raw bits back<br>from the GPU"]
    E --> F["Choose colours,<br>one picture per line"]
    A --> G["Draw the untouched<br>shader"]
    G --> H{"Same final<br>picture?"}
    C --> H
    H -- "no" --> I["Hide the line pictures<br>and say why"]
```

Other tools cut the shader off at one line and draw that. glsl-xray runs the whole shader, compiled once, with a recorder after each statement. A number picks the recorder that is listening. Loops, early returns and function calls therefore happen exactly as they would without it.

The values come back as raw bits, not colours, so a number you read is the number the shader had. Colours are chosen afterwards.

Each time a shader opens, its final picture is compared with the untouched shader's. If more than 0.5% of pixels differ by more than 2 out of 255, the line pictures are hidden and the page says why.

## How it is checked ✅

`npm test` draws with [headless-gl](https://github.com/stackgl/headless-gl): the ANGLE shader compiler that Chrome uses, drawing on the CPU.

- **Examples:** each line that holds a value is compared with a second shader made by plain text insertion. Lines directly in main are also compared with a shader that really stops there.
- **Invented programs:** 60 random programs with loops and branches are written in both GLSL and JavaScript. Every line and up to 12 runs of it must match.
- **Textures:** what a line read is compared with the picture's own bytes, in all three kinds of shader.
- **Awkward cases:** hidden names, fall-through, `discard` inside a helper, macros, NaN and more, against answers worked out by hand.
- **The page:** the built file runs in jsdom with real WebGL underneath.

Not checked: no person has tried it by hand yet. The first picture in this README was taken in headless Chromium 158 on Linux, drawing without a graphics card, so the page opens and draws there. A real graphics card, phones and touch are untested. The second picture was laid out from the page's own output by a print tool, not taken in a browser.

## Good to know ⚠️

- An `iChannel` is always a flat picture here. The code can't say that it was a buffer or a cube map on Shadertoy, so set a picture that comes close.
- Pictures from a file are shrunk to 1024 pixels on the longer side. In a WebGL1 shader, one whose sides are not powers of two can't repeat, as in any browser.
- A line shows its value after the whole statement has finished.
- The first line of a `for` shows its counter at the start of each round. Other changes made inside the brackets aren't shown.
- Extra code can make a compiler round the last digits another way.
- Next to a discarded pixel, `dFdx`, `dFdy` and `fwidth` are up to the GPU, here as in any shader.
- Long shaders take a while to open. On the CPU renderer, 114 values took 0.5 seconds and 334 took 2.6.

## Questions 🤔

### ❓ My shader is refused

It names the line it can't handle. The usual reasons are Shadertoy buffers, cube maps, 3D textures or matrix uniforms. See [What it can read](#what-it-can-read-).

### ❓ The line pictures are hidden

The shader with recorders drew a different final picture than your own, so the lines could be wrong too. The page says how far apart they were.

### ❓ My texture looks different from Shadertoy

The code can't say which picture was behind an `iChannel`. Set one that comes close, or load your own.

## Development 🛠️

`npm test` builds the page and runs every check above. The page is in `site/`, the part that adds the recorders is `src/instrument.ts`, and the examples are in `src/examples.ts`.

## License 📝

MIT. The eleven example shaders were written for this project. The page loads IBM Plex and Noto Sans TC from Google Fonts, both under the SIL Open Font License.

See [LICENSE](LICENSE).
