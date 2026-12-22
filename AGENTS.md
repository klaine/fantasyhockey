# AGENTS.md

Guidance for AI coding agents working in **Korvatunturi Square / Korvatunturi Clash** (`lapland-fantasy-hockey`), a 3D Lapland fantasy ice hockey game and winter village built with TypeScript, Three.js, Vite, Web Audio synthesis, and serverless WebRTC phone controllers.

---

## Commands & Verification

```bash
npm install        # Install dependencies
npm run dev        # Start Vite dev server (port 5173, host: true for LAN testing)
npm run build      # Type-check (`tsc --noEmit`) + production bundle (`vite build` -> dist/)
npm run preview    # Serve production build locally
npm run simulate   # Play AI-vs-AI matches without a browser and print shot/save/pass stats (-- 6 pro 1 [--arenas] [--shootout])
```

- **Required gate:** Always run `npm run build` before finishing changes. There is no unit test suite, ESLint, or Prettier configured in this repo, so strict TypeScript compilation plus a clean Vite bundle is the primary automated check.
- **TypeScript strictness:** `tsconfig.json` enforces `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, and `noFallthroughCasesInSwitch: true`.
- **Deployment:** `.github/workflows/deploy.yml` builds with Node 22 (`npm ci && npm run build`) and deploys `./dist` to GitHub Pages on pushes to `main`. Because `vite.config.ts` uses `base: './'`, all runtime references to `public/` assets must use relative paths (e.g., `./models/Knight.glb`), never leading-slash absolute paths.

---

## Architecture Overview

### Dual-Mode Entrypoint (`src/main.ts`)

`src/main.ts` checks for `?controller=<ROOM>` in `window.location.search` and dynamically imports one of two bundles:

1. **Desktop 3D Game** (`src/desktopBootstrap.ts`) — Preloads KayKit GLB rigs, creates the Three.js scene/village/rink/crowd/game controller, and runs the `requestAnimationFrame` loop.
2. **Phone Gamepad Mode** (`src/controller/PhoneControllerApp.ts`) — Renders a lightweight touch controller UI connected over WebRTC (`trystero`).

> **Invariant:** Keep the dynamic-import split intact. `src/main.ts` and `src/controller/PhoneControllerApp.ts` (plus `protocol.ts`) must **never** statically import `three`, `desktopBootstrap`, or any 3D/world modules so phone clients stay tiny and load instantly.

### Directory Map

| Path | Responsibility |
| --- | --- |
| `index.html`, `src/style.css` | Static shell (`#scene-canvas`, atmosphere panel, `#game-ui-root`) and all desktop + phone controller styling (vanilla DOM/CSS, no UI framework). |
| `src/config/settings.ts` | `QUALITY_PRESETS`, `CAMERA_PRESETS`, `RINK_DIMENSIONS` (IIHF 60×28 m), and `MATCH_CONFIG`. |
| `src/config/teams.ts` | All 4 teams (`nordic`, `sami`, `santa`, `trolls`), 24 skaters/goalies, stats, appearances, `SkillId`, and `CoachSpellId` specs. |
| `src/core/` | `Engine.ts` (WebGLRenderer, `PostPipeline.ts` for scene → glow → screen, procedural HDR PMREM env map, software-GPU detection), `CameraRig.ts` (OrbitControls + Broadcast/Action match cams + 6 replay cams + camera shake), `AssetFactory.ts` (seeded procedural PBR canvas textures + Sobel normal maps), `ModelLibrary.ts` (GLTF loader + `SkeletonUtils.clone` cache). |
| `src/game/` | `GameController.ts` (match state machine, pause/resume, rules, faceoffs, offsides, penalties, skills, scoring, HUD snapshot), `ReplayManager.ts` (30s rolling recorder & goal highlight clips), `Physics.ts` (rounded-rink bounds, goal cage/post/net collisions, offside checks, stick anti-clipping), `Skater.ts`, `Goalie.ts`, `Puck.ts`, `Referee.ts`, `CoachManager.ts`, `HazardsAndVFX.ts`, `AIController.ts` (individual decisions), `TeamTactics.ts` (team formations by situation: breakout, rush, cycle, power play, forecheck, neutral, own zone), `Faceoff.ts` (timed draws), `Shootout.ts` (shootout score keeping), `InputManager.ts` (`InputManager` for P1 + `RemotePlayerInput` for P2). |
| `src/visuals/` | `CharacterBuilder.ts` (KayKit skeletons + heads/headgear/hair/sticks + animation state map + arm and stick IK), `SkatingPose.ts` (procedural legs, hips and torso + per-team proportions), `HockeyBody.ts` (jerseys, pants, gloves, goalie gear + baking each player into one skinned mesh), `FaceRig.ts` (blinking, gaze, moods), `CrowdSystem.ts` (instanced spectators & south bleachers), `RinkMarkers.ts` (under-skater indicator rings/arrows), `LineupGallery.ts` (character showcase pose gallery). |
| `src/world/` | Static/animated Lapland environment: `Rink.ts`, `Terrain.ts`, `Village.ts`, `ChristmasTree.ts`, `Decorations.ts`, `Forest.ts`, `Lighting.ts`, `Particles.ts`. |
| `src/shaders/` | Custom GLSL sky dome (`skyShader.ts`) and northern lights ribbons (`auroraShader.ts`). |
| `src/ui/` | `Overlay.ts` (loading screen, camera presets, atmosphere/quality panel, FPS/GPU readout) and `MatchHUD.ts` (main menu, team select, scorebug, banners, QR phone pairing modal). |
| `src/audio/` | `SoundEngine.ts` — zero-asset procedural Web Audio API synthesizer for all SFX. |
| `src/controller/` | `protocol.ts` (shared packet interfaces, `CTRL_BTN` bitmask, room-code helpers), `PhoneHostBridge.ts` (desktop WebRTC host for Home P1 & Away P2), `PhoneControllerApp.ts` (mobile touch gamepad). |
| `public/models/` | 5 CC0 KayKit Adventurers rigged `.glb` models + `KAYKIT_CC0_LICENSE.txt` (keep license file intact). |

---

## Coordinate System & Domain Invariants

Always respect these conventions (defined in `src/config/settings.ts` and `src/game/Physics.ts`):

- **Scale:** `1` Three.js unit = `1 meter`.
- **Rink bounds:** Centered at `(0, 0)` on XZ:
  - Length along **X**: `60.0 m` (`x ∈ [-30, +30]`), corner radius `8.5 m`.
  - Width along **Z**: `28.0 m` (`z ∈ [-14, +14]`).
  - Ice surface height: `y = RINK_DIMENSIONS.iceY` (`0.14`).
- **Lines & goals:**
  - Goal lines at `x = ±26.0` (`getGoalLineX()`). Goal mouths span `|z| < 0.915`, `y < iceY + 1.22`; cages extend `1.12 m` behind the goal line (`[-27.12, -26.0]` West and `[26.0, 27.12]` East). Skaters can skate behind the nets.
  - Blue lines at `x = ±7.14` (`getBlueLineX()`), half-width `0.16 m`. Neutral faceoff dots at `x = ±5.64`.
- **Team directions:**
  - `home` defends the **West (`-X`)** net and attacks **East (`+X`)**.
  - `away` defends the **East (`+X`)** net and attacks **West (`-X`)**.
- **World layout:**
  - **South (`+Z`)**: spectator bleachers, penalty box area, Broadcast Camera (`z ≈ +30`).
  - **North (`-Z`)**: team benches and coaches (`z ≈ -14.78`), facing `+Z` onto the ice, with the Aurora vista behind them.
- **Match phases (`MatchPhase`):** `'menu' | 'showcase' | 'lineup' | 'replay' | 'faceoff' | 'playing' | 'goal' | 'period_break' | 'finished'`. A shootout has no phase of its own: `shootout` is set and attempts run through `faceoff` → `playing` → `goal`.
- **Who is on the ice:** `homeSkaters`/`awaySkaters` hold only the skaters taking part (six with the goalie pulled, one or none in a shootout). `homeRoster`/`awayRoster` hold everyone, in a fixed order that replays rely on. Absent players are parked at `OFF_ICE_Y`/`OFF_ICE_Z`, and a goalie's `duty` says whether the net is guarded.

---

## Subsystem Guidelines & Common Tasks

### 1. Adding or Modifying Teams, Characters, Skills, or Coach Spells

- **Data source of truth:** `src/config/teams.ts` (`TEAMS`, `SkillId`, `CoachSpellId`, `CharacterSpec`, `CoachSpec`). Every team has a 6-player roster (`G`, `LD`, `RD`, `LW`, `C`, `RW`) and 3 tiered coach spells (costs `35 / 65 / 100`).
- **Character skills:** Wired in `GameController.ts` (activation/effects), `Skater.ts` / `Goalie.ts` (per-actor VFX & state timers), `HazardsAndVFX.ts` (ice patches, decoys, projectiles, rings), and `SoundEngine.ts` (SFX).
- **Coach spells:** Managed by `CoachManager.ts` (meter, active spell timers, `ActiveTeamAura`, plus `auroraBoostAmount` and `snowBoostAmount` which `desktopBootstrap.ts` feeds into `auroraShader`, `skyShader`, `Lighting`, and `Particles`), with rink-level hazards/entities spawned in `HazardsAndVFX.ts` and `GameController.ts`.
- **AI awareness:** If a new rule, hazard, or mechanic affects positioning or zone entry, check `AIController.ts` (which already handles difficulty scaling and offside avoidance).

### 2. Character Rigs & Skeletal Animations

- `ModelLibrary.loadAll()` loads all 5 `.glb` files once during startup; `ModelLibrary.clone(key)` clones rigs via `SkeletonUtils.clone()` and disables `frustumCulled` on skinned meshes to prevent edge popping.
- **Bone name quirk:** Three.js `GLTFLoader` strips punctuation from node names (e.g., `handslot.r` becomes `handslotr`). `ModelLibrary.clone()` stores both raw and alphanumeric-lowercase normalized keys in `bones`—use the normalized lookup helpers in `CharacterBuilder.ts`.
- **Pose order each frame:** clip mixer → `SkatingPose.apply()` (legs/hips/torso, weighted per state by `POSE_WEIGHTS`) → arm IK → stick. Drive the body by writing `rig.body.motion` (speed, turn, brake, butterfly…); do not add running clips for legs. New motion fields must be listed in `SAMPLED` or replays will miss them.
- **Stick and puck:** `Skater.updateCarry()` decides where the carried puck goes (spring, side-to-side handling, shielding, dekes) and which face of the blade it is on; `alignStickToPuck()` then puts the rigid stick against the puck with `holdBladeAt()`, which moves the hands instead of stretching the shaft. `receivePuck()` starts the carry from where the puck really is, and `reachForPuck()` aims the blade where a loose puck will pass. Blade state lives in `body.motion` so replays match. `SKATER_STICK_LEN` sets both the model and the reach.
- **Reach affects gameplay:** pickups and shots start from the blade, so changing the stick, `updateCarry()`, arms or proportions changes match results. Compare `npm run simulate` before and after.
- **Player meshes are baked:** `bakeBody()` merges every plain part into one draw call at build time and removes the originals. Anything that must move afterwards has to hang from a `THREE.Bone` (see `FaceRig`) or be passed in `extraBones`. Textured or transparent parts stay separate.
- **Two bodies per player:** `bakeBody()` also makes `hockey_body_light`, a simplified copy on the same skeleton. Only the arena light's shadows and the ice reflection draw it (`src/core/layers.ts`); the camera sees the full one. Mark parts that should stay out of the reflection with `userData.viewOnly`. Coaches pass `onIce = false` and get no light body.
- **Stick anti-clipping:** Stick blade world coordinates are constrained against boards, goal cages, ice floor, and other skaters via `constrainStickTipWorld()` in `src/game/Physics.ts`. Preserve this when modifying animations or handedness.

### 3. Input & WebRTC Phone Controllers

- **P1 (`home`)** reads from `InputManager` (WASD/Arrows, mouse steer/aim + LMB shoot/check, RMB pass/poke, MMB trick, wheel switch, gamepad, or `'home'` phone controller).
- **P2 (`away`)** reads from `RemotePlayerInput` fed by `PhoneHostBridge` when a second phone joins (or a phone swaps to Away).
- **Protocol changes:** Update `src/controller/protocol.ts`, `src/controller/PhoneHostBridge.ts`, and `src/controller/PhoneControllerApp.ts` together. Note that `PhoneHostBridge` requires `window.isSecureContext` (`https://` or `localhost`) for WebRTC and uses `trystero` public signaling relays (no custom backend server).
- **Aim snapshot quirk:** `InputManager` snapshots aim direction when pass is pressed (`passSnapAimX/Z`) so skating past the cursor before mouse-up does not reverse a pass. Preserve this when touching pass input.

### 4. Rendering, Lighting, Shadows & Performance

- **Static shadow baking:** `Engine.ts` sets `renderer.shadowMap.autoUpdate = false` because village buildings, trees, and moonlight are static. Whenever you move/add static shadow-casting geometry or change quality/shadow settings, call `engine.markShadowsDirty()`.
- **Live player shadows:** `Engine.splitShadowPass()` wraps three's shadow pass. The arena spotlight (`lighting.playLight`) redraws every frame, but only for meshes under `game.group` with `userData.liveShadow = true`; never set `castShadow` on moving things, or they are baked into the static map.
- **One resolve:** `PostPipeline` replaces three's EffectComposer because every extra full-screen pass on the multisampled target is expensive on dense screens. Add new screen effects to its output shader instead of adding passes.
- **One ice layer:** `applyIceShader()` draws paint, frost, skate cuts and reflections in a single material. Don't put another lit layer over the sheet: it covers most of the screen, so it costs about as much as the rest of the rink.
- **Trees:** `Forest.ts` splits them into wedges around the rink, so those behind the camera are culled. Recompute the bounding spheres after moving any.
- **Ice (`src/world/IceSurface.ts`):** `SkateMarks` collects blade strokes from `GameController.traceSkates()` in a texture that `onIceResurfaced` clears; `IceMirror` (high quality only) renders whatever is on `REFLECT_LAYER`, set with `showInIce()`. New lights must be on that layer too, or every shader gets a second variant.
- **Static merging:** `mergeStatic()` joins non-moving meshes that share a material (village, themes, rink props). It detects moving parts by running the `animate` callback; mark anything else that must stay separate with `userData.keepSeparate`.
- **Tutorial:** `src/game/Tutorial.ts` holds the lessons and progress; `GameController.setupDrill/updateTutorial` place the players and report what they did through `noteTutorial()`. Drills run in the normal `playing` phase, so new match rules need a `!this.tutorial` guard, as they do for the shootout.
- **Trick shots:** a deke arms `Skater.readyTrick`; a tapped shot soon after starts it (`GameController.beginTrick` → `stepTrickShots`). Odds and effects live in `src/game/TrickShots.ts`. `Goalie.buyFake()` is what makes them work, so retune with `npm run simulate`.
- **Game feel:** `GameController.warpTime()` slows time around hits and goals. It runs in the frame loop, outside `update()`, so simulated matches are unaffected. `updateAmbience()` (once per drawn frame) feeds the crowd's tension and the continuous sounds. Pass a side to `crowd.boostExcitement` and call `swingMomentum` for events that favour one team.
- **Resolution:** `Engine.pixelRatioFor()` caps the pixels drawn, and `tuneResolution()` lowers the resolution while frames are slow (it undoes a step that does not help). Anything sized in device pixels must follow `engine.onPixelRatio`.
- **Ice brightness:** the sheet is painted whiter towards the ends to offset the arena light's falloff (`AssetFactory`), and `bloomThreshold` sits just above the lit ice so it never glows. Raise `PLAY_LIGHT` or the ice colour only together with a check for haze over the players.
- **Lights are expensive:** each one is computed for every pixel. Reuse an existing light before adding another.
- **Software WebGL fallback:** `Engine.ts` detects CPU rasterizers (SwiftShader, llvmpipe, Basic Render Driver) and automatically selects `'low'` quality (drawn straight to the canvas, 0 MSAA, 1024 shadow map). Keep quality scaling intact across `Engine`, `Lighting`, `Particles`, and `CrowdSystem`.
- **Hot-loop discipline:** `desktopBootstrap.ts` clamps `delta = Math.min(rawDelta, 0.05)` and pauses simulation when `document.hidden`. Inside per-frame `update(...)` methods and `MatchHUD.sync(...)`:
  - Reuse pre-allocated `THREE.Vector3` scratch vectors and shared `BufferGeometry` objects (`sharedGeo` / `sharedVfxGeo`).
  - Prefer `InstancedMesh` for repeated world/crowd meshes.
  - Avoid DOM reconstruction or unnecessary style/innerHTML writes on every frame in `MatchHUD.sync()` (compare previous values or update targeted text/style nodes).
  - Dispose temporary Three.js geometries/materials when spawning and despawning dynamic VFX or rebuilding match entities.

### 5. Procedural Assets & Audio

- **Textures:** Generated procedurally in `src/core/AssetFactory.ts` using deterministic `mulberry32` PRNG seeds and Sobel height-to-normal conversion. Avoid checking in large binary image assets when a procedural canvas texture fits the art style.
- **Audio:** Synthesized via Web Audio API in `src/audio/SoundEngine.ts`. Always guard with `ensureContext()` (respecting `muted`) and unlock audio on user interaction (`sound.unlock()`).

---

## Working Effectively in This Codebase

- **Large files:** Several core files are intentionally consolidated and large (`GameController.ts` ~2,600 lines, `CharacterBuilder.ts` ~2,300 lines, `HazardsAndVFX.ts` ~1,560 lines, `teams.ts` ~1,090 lines, `Skater.ts` ~1,015 lines). Search for specific symbols/methods and make focused edits rather than reading or rewriting entire files unnecessarily.
- **Keep gameplay and world coupled cleanly:** `desktopBootstrap.ts` is the composition root wiring `world/*`, `shaders/*`, `visuals/CrowdSystem`, `game/GameController`, `ui/*`, and `controller/PhoneHostBridge`. Avoid introducing circular imports between `world/`, `game/`, and `ui/`.
- **Manual verification checklist for gameplay/visual changes:**
  1. Run `npm run build` and verify zero TypeScript errors and that `PhoneControllerApp` remains a small separate chunk.
  2. If changing puck, goalie, AI, rules or character pose code, compare `npm run simulate` before and after (~1 min for 6 matches).
  3. If changing gameplay, verify in `npm run dev` across menu → faceoff → playing → goal/penalty/offside → period end.
  4. If changing phone controller protocol or UI, open `http://localhost:5173/?controller=TEST1` in a second tab to verify the mobile UI and WebRTC pairing without needing a physical phone.
