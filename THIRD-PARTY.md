# Parts from other projects

Runthrough has the [MIT license](LICENSE). These parts come from other projects and keep their own licenses.

| Part | Version | Where it is | License |
| --- | --- | --- | --- |
| [Figtree](https://github.com/erikdkennedy/figtree), the typeface | 2.002. The file is the Latin part from [Fontsource](https://www.npmjs.com/package/@fontsource-variable/figtree) 5.3.1. | `assets/figtree.woff2` | SIL Open Font License 1.1: [text](assets/figtree-LICENSE.txt) |
| [Three.js](https://github.com/mrdoob/three.js), the marble run on the website | r188, only the parts that the website uses | `site/vendor/three.js` | MIT: [text](licenses/three.txt) |
| `EnvironmentScene` of [model-viewer](https://github.com/google/model-viewer), by Google. Three.js changed it into `RoomEnvironment`. | the copy in Three.js r188 | `site/vendor/three.js` | Apache License 2.0: [text](licenses/model-viewer.txt) |

## What goes where

- **The website** has all three parts. `npm run build` copies this file and `licenses/` into `dist/`. There, `assets/` is `app/assets/` and `site/vendor/` is `vendor/`.
- **The npm package, the ZIP file of a release and the app for a computer** have only Figtree. Its license is next to it in `assets/`.
- **The extension for Claude Desktop** (`runthrough.mcpb`) has none of them.

The tests and the build use GitHub Actions (`actions/checkout` and `actions/setup-node`, both MIT). We do not ship them.

## If you add or update a part

Copy the license text from the official repository of the project, without changes. Put it next to the part or in `licenses/`. Then change the table above. Keep the comment at the top of `site/vendor/three.js` when you make that file again.
