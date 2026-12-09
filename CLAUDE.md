@AGENTS.md

## Branching rules (from Vaibhav)

- Never push to `main`. Each portfolio version lives on its own branch (e.g. `v2-3d`) and is deployed from that branch once it's done, so earlier versions stay intact.
- Commit and push only to the version branch you're working on.

## v3 structure (branch `v3-endless-ride`)

- `/` is the endless ride (`src/ride/`). `/world` is the v2 drivable world, `/galaxy` the scroll galaxy, `/resume` the recruiter view.
- The ride follows three skills from github.com/MengTo/Skills: endless-riding-parallax, scroll-fisheye-dolly-zoom and ride-particles-and-clouds. Plain three.js, no React Three Fiber: `Ride.tsx` owns the DOM interface and mounts `engine/Engine.ts` on a canvas.
- Everything is placed by station (metres along the road). One lap is `LOOP` = 3600 m and one day. Cumulative travel stays a JS double; shaders only get `travel % LOOP`, so every placement function must be LOOP-periodic.
- `engine/road.ts` holds the road curve and bank profile twice, in JS and in GLSL. Change both together. `npm run check:ride` verifies lap closure and the lens maths.
- `content.ts` decides where chapters, signs and captions sit on the lap; copy still comes from `src/content/portfolio.ts`.
- `engine/atmosphere.ts` has the day keys (light, sky, fog per station) and the lighting/fog GLSL every material shares. Lit surfaces are clamped below the bloom threshold; only lamps, neon and the sun bloom.
- GLSL ES 3 reserves words such as `patch`; a shader that uses one fails only at runtime, so check the console after shader edits.
- `window.__ride.debug({ s, shot, gas, lens, speed })` freezes the ride for automated screenshots and `window.__ride.probe()` reports where the rider lands on screen. `?q=low|mid|high` forces a quality tier.

## v2 structure

- On `v2-3d`, `/` is the drivable world (`src/world/`), `/galaxy` the scroll galaxy (`src/components/galaxy/`), `/resume` the recruiter view.
- World text convention: `StaticLine`/physics letters read for a viewer arriving from the group's -z side; `SignLine` faces +z like plain Text3D, so turn its parent to face the driver.
- `window.__car()`, `window.__teleport(x,z,yaw)` and `window.__look(...)` exist for automated checks (Playwright scripts in the session scratchpad).

## Galaxy structure

- `src/content/portfolio.ts` holds all copy and data. Both the 3D view and `/resume` read from it.
- `src/components/galaxy/` is the WebGL scene: `layout.ts` places stars and camera stops, `ScrollDriver.tsx` maps scroll to camera stops and per-story progress, `store.ts` shares state between DOM and scene, `story.ts` gives set pieces their weight/progress.
- Story regions (`<Region story>`) are tall with a sticky column; their set pieces read `storyProgress(id)` (0..1 over the first 62% of the scroll) and `storyWeight(id)`.
- Lint runs the React Compiler rules: never mutate values returned from hooks in `useFrame`; mutate via refs or module-level scratch objects.
- Fonts are self-hosted from `src/fonts/` (no Google Fonts fetch at build time).
