<p align="center">
  <img src="public/assets/lofiverse-logo.webp" width="620" alt="LOFIVERSE" />
</p>

<h1 align="center">LOFIVERSE</h1>
<p align="center"><em>The world is not lost. Not yet.</em></p>
<p align="center"><a href="https://lofiverse.fun"><strong>Play Now → lofiverse.fun</strong></a> · <a href="https://x.com/EJDevX">Developer: @EJDevX</a></p>

> **Public source release — selected assets intentionally excluded. This repository is not independently playable.** Redistribution permission has not been established for the Tripo-derived models/animations and their texture/thumbnail derivatives, the lobby anthem or one reload recording. Their files are **not included**. See [Excluded assets and local setup](#excluded-assets-and-local-setup) and the exact [133-file exclusion manifest](EXCLUDED_ASSETS.json). **[Play the full game at lofiverse.fun](https://lofiverse.fun).**

LOFIVERSE is a single-player winter survival game for desktop and mobile browsers. Explore a snowy open world as Lofi, fight infected creatures, build your survivor's strength and travel between abandoned settlements and remote wilderness.

<p align="center"><img src="public/assets/lobby-foreground.png" width="760" alt="Existing LOFIVERSE Survivor Base artwork featuring Lofi and the Defender" /></p>
<p align="center"><sub>Original project Survivor Base artwork, not a gameplay screenshot.</sub></p>

## Project overview

The following describes implemented functionality in the **full game**, not a claim that the asset-incomplete source repository can reproduce it without additional licensed files.

- **4 × 4 km snowy world:** eight developed destinations connected by roads and trails.
- **Single-player survival:** zombie combat, regional encounters, Bears and the Zombie King.
- **Five vehicles:** Frost, Defender, Raider, Crusher and Titan.
- **Five weapons:** Viper, Rage, Cryo, Havoc and Reaper.
- **Progression:** earn XP, gain levels, collect LG currency and purchase upgrades.
- **Dynamic infection regions:** clear regions and face renewed threats as encounters evolve.
- **FrostLaunch:** launch-platform and hoverboard travel.
- **FrostHoops:** basketball challenges at three locations.
- **Journal and achievements:** track exploration and survival milestones.
- **Casual global rankings:** player-reported progress, not verified competitive scores.
- **Frost ID:** no-email accounts and cloud-save synchronization when the Supabase backend is configured.
- **Browser controls:** keyboard/mouse and touch input, with adjustable graphics and audio.

### Eight destinations

B-01 Survivor Base · Abandoned Town · Pine Forest · Frozen Lake · Military Zone · Frozen Peaks · Roadside Stop · Radio Outpost

Survival Mode is implemented. Adventure Mode is marked **Coming Soon**. Fishing locations are scenery and integration points; casting/fishing gameplay is not implemented. This is not a multiplayer game.

## Play and Frost ID

**[Play Now](https://lofiverse.fun)**

Players can start as guests. Guest progress is stored on the current device; clearing site data can erase it. Frost ID accounts require **no email address**. Login uses a unique secret code, and cloud saves support progress synchronization between devices.

**Never share your secret login code.** Store it securely. It is an account credential, not a public player ID. There is no email-based recovery guarantee. When a cloud-save conflict occurs, choose the complete device or cloud save carefully; inventories and balances are not automatically merged. Avoid playing the same account simultaneously in multiple tabs.

Cloud features require operator setup. This source release does not include a production database, player records or credentials, and does not certify the current online deployment.

## Recommended devices

These are **recommendations, not verified minimum specifications**. Performance varies with GPU, browser, thermal limits, scene complexity and device settings.

| Platform | Recommendations |
| --- | --- |
| PC | **4 GB RAM or higher**, a modern WebGL-compatible browser and hardware acceleration enabled. |
| Mobile | **4 GB RAM or higher**, a modern WebGL-compatible browser, **LOW** graphics, **30 FPS** and **80%** render resolution. Play in landscape orientation. |

Physical iOS/Android compatibility and sustained performance have not been certified by this release preparation.

## Technology

- Vanilla JavaScript ES modules, HTML and CSS; no React or Phaser runtime.
- **Three.js** for WebGL rendering, glTF assets, instancing and streamed-world presentation.
- Canvas 2D maps and UI effects; Web Audio and native media elements for audio/video.
- **Vite 6** for development and static production builds.
- **Supabase JS 2**, PostgreSQL migrations and a Deno Edge Function for Frost ID/cloud features.
- Node's built-in test runner for focused unit and security-contract checks.
- Compressed GLBs, Meshopt, KTX2/Basis texture transcoding and local image fallbacks.

Offline asset-preparation dependencies remain locked in package.json/package-lock.json. Permitted production assets are included; the assets listed below are not. Installing dependencies does not obtain the withheld files or grant any AI-tool license.

## Excluded assets and local setup

[EXCLUDED_ASSETS.json](EXCLUDED_ASSETS.json) lists every omitted file with its expected project-relative path, byte size, SHA-256 and category. It contains metadata only, not the assets, downloadable copies or a license grant.

| Excluded category | Files | Why omitted / expected location |
| --- | ---: | --- |
| Tripo-workflow model and animation GLBs | 85 | Generation-time plans/licenses are unknown. All candidate GLBs under `public/assets/survival/`, including world LODs, LOFI, enemies, vehicles, weapons and activity models, are withheld. |
| Model texture fallback derivatives | 36 | Same unresolved provenance as the originating models; `public/assets/survival/texture-fallback/`. These are not the separately licensed CC0 winter textures. |
| Rendered vehicle/weapon thumbnails | 10 | Rendered from the withheld models; individual `public/assets/armory/` paths are in the manifest. The permitted inspection-chamber artwork remains included. |
| Lobby anthem | 1 | `public/assets/audio/lofiverse-survivors-anthem.mp3`; applicable Suno and ElevenLabs generation-time permissions are unknown. |
| Reload recording | 1 | `public/assets/audio/survival/feedback-reload.mp3`; ElevenLabs provenance exists but the applicable generation-time license is unknown. |

**What is included:** game source, account/backend source, ordered Supabase migrations, build configuration, tests, permitted branding/UI/background art and animations, the other 22 developer-confirmed survival recordings, CC0 snow footsteps, CC0 Poly Haven winter texture derivatives, font and decoder files, credits and third-party license notices.

### Supplying assets for a lawful local setup

1. Obtain copies you are authorized to use and, if publishing them, redistribute. For the original files, establish the generation dates and applicable Tripo/Suno/ElevenLabs plans/export licenses or obtain written provider permission. Attribution alone does not establish permission. Do not scrape or extract files from the live deployment.
2. Place the licensed files at the **exact paths** in `EXCLUDED_ASSETS.json`. Its hashes can verify original bytes; they do not authorize use. Compatible replacements require the same model structure, scale, named parts, rigs/animation clips, LODs and image references expected by the source. Replacement adaptation is not performed in this release.
3. Preserve all applicable asset/tool licenses, third-party rights and notices. The withheld paths are explicitly ignored by Git to prevent accidental republication. Changing that policy requires a new rights review.
4. Install dependencies and run the commands below. Configure Supabase separately if online account features are needed.

Until assets are supplied, expect missing model/texture/thumbnail requests and unavailable or incomplete Survival, combat, vehicle and activity presentation. Missing audio may fall back or remain silent. Landing/UI assets being visible does **not** mean the repository is a complete playable distribution. Source references and original gameplay behavior are intentionally preserved; no asset substitutes or gameplay changes are included.

## Developer commands (asset-incomplete source checkout)

### Prerequisites

- **Node.js 22 or newer** and npm (matching the locked Supabase dependency's engine requirements).
- A modern browser with hardware-accelerated WebGL.
- Internet access to install dependencies; Supabase connectivity only for online features.

```sh
npm install
npm run dev
```

The Vite development command prints the preview address. `HOST` and `PORT` may be provided by a hosting/editor environment. The build wrapper clears an inherited esbuild-binary override and uses this project's installed Vite.

### Production build

```sh
npm run build
```

Output goes to `dist/`. A build does not restore excluded runtime assets or make this checkout independently playable. Only deploy a complete build after supplying appropriately licensed assets and checking their distribution permissions. Vite uses `base: './'` so generated asset URLs work under a hosting subdirectory. Do not commit `dist/` or `node_modules/`.

### Environment configuration

Copy `.env.example` to `.env.local` and replace its placeholders only if using online features:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
```

Both browser values are intentionally public. **Never put a service-role key, database password, login code, JWT signing secret or rate-limit salt in any `VITE_` variable.** With the required assets supplied, device-local guest play does not require cloud configuration. Rebuild after changing browser environment values.

### Supabase setup

Use a new **staging** project first. No production deployment is performed by `npm install` or `npm run build`.

1. Apply the four SQL files in `supabase/migrations/` in filename order. For an existing project, check migration history and apply only missing migrations; do not rerun `CREATE` migrations blindly. Back up deployed databases privately.
2. Keep `frost_private` out of exposed API schemas. Preserve RLS, role grants and service-only reward functions. The competitive gate must remain **false**; migration 004 installs separate casual rankings from bounded player-reported cloud progress.
3. Enable anonymous sign-ins and the internal email/password provider. Players are not asked for email; synthetic `.invalid` addresses are implementation details, not recoverable mailboxes. Configure rate limits, short JWT lifetimes and refresh-token rotation. The current UI has no CAPTCHA integration.
4. Deploy `frost-auth` with the Supabase CLI using your own securely authenticated operator session:

   ```sh
   supabase functions deploy frost-auth --project-ref YOUR_PROJECT_REF --no-verify-jwt
   ```

   Gateway JWT verification is disabled for the code-login endpoint; protected stage/commit actions validate bearer sessions inside the function.
5. Set `ALLOWED_ORIGINS` to exact comma-separated HTTPS game origins and `AUTH_RATE_SALT` to a securely generated secret in **Supabase's server-side secret store**. Do not use wildcards or commit actual values. Managed Edge deployments supply `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`; the privileged key is server-only. Do not enable request-body/code logging.
6. Configure the two public browser values in `.env.local`, rebuild and test on staging. Run `supabase/tests/frost_security.sql` only in an isolated test project; it uses transactional fixtures and rolls them back. The opt-in `tests/frost-supabase.integration.test.js` creates disposable test accounts; read it before running and never point it at player accounts.

This repository contains backend implementation, not a security certification or evidence that its remote configuration is deployed correctly.

## Project structure

```text
index.html                   Application shell and layered screens
src/
  account/                   Frost ID, Supabase and cloud-save coordination
  effects/                   Audio, native media and visual effects
  navigation/                Screen transitions and lifecycle
  styles/                    Responsive interface styles
  survival/                  World, player, combat, vehicles and activities
  ui/                        Landing, lobby, settings and account UI
public/
  assets/                    Permitted production art/audio/textures; see exclusions
scripts/vite.js              Build/development entrypoint
supabase/
  migrations/                Ordered database schema changes
  functions/frost-auth/      Server-only account Edge Function
  tests/                     Isolated SQL security checks
tests/                       Focused Node tests
licenses/                    Third-party license texts
EXCLUDED_ASSETS.json          Exact withheld paths, sizes and hashes (no asset bytes)
```

## Validation

```sh
npm run test:release
```

**Validation scope:** the complete local candidate was built once before these asset exclusions, with existing chunk-size and mixed static/dynamic import warnings. Its focused validation exercised 55 checks: 54 passed initially and the stale recording-size assertion passed after a candidate-only test correction. Those results describe the pre-exclusion candidate, **not an independently playable public checkout**. Per release instructions, there was no rebuild, repeated full audit, test-suite rerun or playtest after excluding assets.

Tests and source references are preserved for evaluation. Asset-dependent tests, including production recording hashes and model checks, require the excluded files and may fail with missing-file errors in a plain clone. Do not treat `npm run test:release` or `npm test` as a passing clean-clone claim. Network tests also require isolated Supabase staging setup. No AI playtesting or browser automation was performed.

## Limitations and troubleshooting

- **Missing models/audio/thumbnails:** intentional exclusions, not a dependency-install problem. Supply licensed assets using the manifest above, or [play the full game](https://lofiverse.fun). Missing-file tests are expected without those assets.
- **Blank or unsupported graphics:** enable hardware acceleration, update your browser/GPU drivers and confirm WebGL is available. On constrained mobile devices use the recommendations above.
- **Slow scenes:** choose LOW detail, 30 FPS and 80% rendering. Performance varies; no fixed frame-rate promise is made.
- **Audio does not start:** tap or press a key first. Browsers restrict autoplay; audio also pauses when the tab is hidden.
- **Static landing/lobby cast:** unsupported transparent-video decoding or reduced-motion preferences may select the existing still-image fallback.
- **Cloud unavailable:** verify public Vite configuration, migration order, Edge secrets, exact origin allowlists and network connectivity. Once the required assets are supplied, offline guest progress remains local.
- **Cloud conflicts:** choose one whole save. Do not clear browser storage before securing your code and confirming synchronization.
- **Rankings:** casual and player-reported, not anti-cheat-certified. No trusted gameplay/reward server is shipped.
- **Backend tests:** local builds and contract tests cannot establish production RLS, Auth settings or Edge deployment correctness.
- **Assets:** model and texture downloads can be substantial. Do not remove texture fallback files merely because a browser supports KTX2.

## Credits, rights and contest use

See [CREDITS.md](CREDITS.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [COPYRIGHT.md](COPYRIGHT.md). Branding and the displayed media are existing project assets; no new imagery or fake gameplay screenshots were created for this presentation. The project uses AI-assisted assets, disclosed in the credits.

**Copyright © 2026 EJDevX. All rights reserved.** Source is intended for public viewing and evaluation, not released under an open-source license. Third-party permissions are unaffected. No specific contest rules were provided; any requirement for an open-source project license or specific AI-asset rights must be checked before submission. Assets with unresolved anthem/reload audio licenses and Tripo generation-time license provenance are intentionally excluded from this public source release. Their exclusion does not establish permission for their use elsewhere, and this release does not audit or alter the live deployment.

Developed by **[@EJDevX](https://x.com/EJDevX)**.
