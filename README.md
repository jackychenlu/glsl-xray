# glsl-xray

[繁體中文](README.zh-TW.md)

Paste a fragment shader and see the picture at every line.

![A ray marcher with a small picture beside each line, and one line shown large](docs/page.png)

A shader has no print statement, so finding a bad line usually means editing the last one over and over. Here each line shows what it held, for every pixel, all at once.

- **Loops:** pick a line and slide through its runs, first to last.
- **Branches:** pixels that never got to a line are striped instead of filled with a guess.
- **Runs:** see how many times each pixel ran a line, such as the steps of a ray marcher.
- **Numbers:** tap a pixel for its exact values. NaN and infinity show in magenta.
- **Pictures:** `iChannel0` to `3` and `sampler2D` uniforms work. Pick noise, stones, a checkerboard or coordinates, or use a picture of your own.
- **Links:** a shared link holds the whole shader. Nothing is uploaded, and your own pictures are left out.

## Run it

You need Node 22.18 or newer to build it, and a browser with WebGL2.

```
npm install
npm run build
```

Open `dist/index.html`. That one file is the whole tool. Only its fonts load from outside, and it works without them.

## What it can read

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

## How it works

Other tools cut the shader off at one line and draw that. glsl-xray runs the whole shader, compiled once, with a recorder after each statement. A number picks the recorder that is listening. Loops, early returns and function calls therefore happen exactly as they would without it.

The values come back as raw bits, not colours, so a number you read is the number the shader had. Colours are chosen afterwards.

Each time a shader opens, its final picture is compared with the untouched shader's. If more than 0.5% of pixels differ by more than 2 out of 255, the line pictures are hidden and the page says why.

## How it is checked

`npm test` draws with [headless-gl](https://github.com/stackgl/headless-gl): the ANGLE shader compiler that Chrome uses, drawing on the CPU.

- **Examples:** each line that holds a value is compared with a second shader made by plain text insertion. Lines directly in main are also compared with a shader that really stops there.
- **Invented programs:** 60 random programs with loops and branches are written in both GLSL and JavaScript. Every line and up to 12 runs of it must match.
- **Textures:** what a line read is compared with the picture's own bytes, in all three kinds of shader.
- **Awkward cases:** hidden names, fall-through, `discard` inside a helper, macros, NaN and more, against answers worked out by hand.
- **The page:** the built file runs in jsdom with real WebGL underneath.

Not checked: no person has tried it by hand yet, so a real graphics card, a real browser's layout and touch are all untested. The picture above was laid out from the page's own output by a print tool, not taken in a browser.

## Good to know

- An `iChannel` is always a flat picture here. The code can't say that it was a buffer or a cube map on Shadertoy, so set a picture that comes close.
- Pictures from a file are shrunk to 1024 pixels on the longer side. In a WebGL1 shader, one whose sides are not powers of two can't repeat, as in any browser.
- A line shows its value after the whole statement has finished.
- The first line of a `for` shows its counter at the start of each round. Other changes made inside the brackets aren't shown.
- Extra code can make a compiler round the last digits another way.
- Next to a discarded pixel, `dFdx`, `dFdy` and `fwidth` are up to the GPU, here as in any shader.
- Long shaders take a while to open. On the CPU renderer, 114 values took 0.5 seconds and 334 took 2.6.

## License

MIT. The eleven example shaders were written for this project. The page loads IBM Plex and Noto Sans TC from Google Fonts, both under the SIL Open Font License.
