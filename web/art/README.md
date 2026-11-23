# Safety coupling

The two steel contacts represent capped ordinary spending. They stay coupled during silent key theft. The continuous orange conductor represents authorization with the enrolled ML-DSA-87 key. This is a mechanical analogy, not an image of a physical vault.

`coupling.mjs` renders an authoring-only Three.js scene; the app serves two stills and a silent, scroll-scrubbed film. To reproduce the media, bundle the module for a browser (e.g. from `web`, `node_modules/.bin/esbuild art/coupling.mjs --bundle --format=iife --global-name=Coupling --outfile=model.js`). Load the bundle in a WebGL2-capable browser. Save the base64 PNG returned by `Coupling.renderFrame(i / 48)` for i = 0 through 48 as `frame00.png` through `frame48.png`.

Encode the endpoint stills with ImageMagick WebP quality 85 and the film with:

```sh
ffmpeg -framerate 24 -i frame%02d.png -vf 'scale=900:616:flags=lanczos,format=yuv420p' -c:v libx264 -crf 21 -preset slow -g 1 -movflags +faststart coupling-turn.mp4
```
