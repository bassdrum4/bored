# Iron Tide source map

Edit the source fragments here, not a generated full HTML document. The top-level ../iron-tide.html contains the HTML/CSS shell and a static-server fallback. The production deploy and Vite development server assemble the same classic scripts, in the original order, without adding requests at game launch.

- terrain.js.txt: procedural terrain, road network, edits, worker source.
- shaders.js.txt: WebGL shader programs and shared shader helpers.
- assets/forge-models.json: large, generated Shape Forge model data. Do not load this into an AI context when debugging gameplay.
- game/: numbered gameplay fragments; names identify the subsystem. They are raw JavaScript sections of one shared IIFE, not ES modules. Preserve their order in assemble.mjs; do not introduce imports/exports or independent closures.
- assemble.mjs: ordered source manifest and common assembler.

Read only the relevant fragment. Use a search for symbols across game/ when a dependency is elsewhere. Run node --test tests/iron-tide-source.test.cjs before changing the source structure. The combined script is syntax-checked there. Changes to the source files ship with the next normal Bored deployment.
