# LOFIVERSE — Credits and asset provenance

## Release status

**Public source release with intentional asset exclusions.** The unresolved Tripo-workflow models/animations, model texture/thumbnail derivatives, lobby anthem and reload recording described below are **not included**. All 133 excluded files are listed in [EXCLUDED_ASSETS.json](EXCLUDED_ASSETS.json), with setup requirements in [README.md](README.md#excluded-assets-and-local-setup). The source checkout is not independently playable; the full game link is https://lofiverse.fun. No public-domain, royalty-free or exclusive ownership claim is made for AI output merely because the developer generated it.

## Developer contributions and ownership confirmation

**EJDevX (@EJDevX)** confirmed creation of:

- All 23 survival audio recordings listed below.
- The supplied environment models, created with Blender and AI tools.
- Enemy models, rigs and animations, created through the developer's asset workflow.
- Supplied LOFI, vehicle, weapon and activity models, UI artwork and transparent WebM animations, using original work and AI-assisted tools.

The developer authorizes publication of original contributions in LOFIVERSE, subject to applicable AI-tool terms and third-party intellectual property rights, including rights relating to the Lofi character. This confirmation does not transfer third-party rights or establish the subscription tier under which AI assets were generated. Names, logos and marks remain subject to their owners' rights; no third-party endorsement is claimed.

### Original survival recordings

The full project's 23 recording paths are under `public/assets/audio/survival/`; this public release includes **22**, excluding `feedback-reload.mp3` because its ElevenLabs generation-time license is unresolved. Recorded-byte hashes, measurements and runtime normalization for the full original set remain in `src/effects/recording-assets.json` as source metadata, not proof that all listed files ship. Source authoring attachment paths are omitted. The developer confirms original creation; these recordings are not presented as CC0.

| Runtime recordings | Use |
| --- | --- |
| `voice-runner.mp3`, `voice-armored.mp3`, `voice-toxic.mp3`, `voice-wolf.mp3`, `voice-bear.mp3`, `voice-king.mp3` | Six enemy voices |
| `amb-b01.mp3`, `amb-roadside.mp3`, `amb-radio.mp3`, `amb-frozen.mp3`, `amb-town-military.mp3`, `amb-forest.mp3`, `amb-wilderness.mp3`, `amb-boss.mp3` | Regional, wilderness and boss ambience |
| `fire-viper.mp3`, `fire-rage.mp3`, `fire-cryo.mp3`, `fire-havoc.mp3`, `fire-reaper.mp3` | Five weapon firing recordings |
| `feedback-ammo-warning.mp3`, `feedback-empty.mp3`, `feedback-level.mp3` | Included ammo, empty-trigger and level-up feedback |
| `feedback-reload.mp3` | **Excluded** reload feedback; ElevenLabs license unresolved |

The production audio engine also contains original procedural Web Audio effects. Recording playback and cached-buffer processing do not create new rights in source recordings.

## Incorporated third-party artwork and audio

### Poly Haven winter textures — CC0 1.0

- **snow_02:** https://polyhaven.com/a/snow_02
- **snow_floor:** https://polyhaven.com/a/snow_floor
- **asphalt_snow:** https://polyhaven.com/a/asphalt_snow
- Asset license: https://polyhaven.com/license
- Legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode

Six downloaded diffuse/OpenGL-normal JPEG source images were blended, color-restrained and resized into `public/assets/survival/b01-winter/{snow,road}-{color,normal}.{ktx2,webp}`. The directory's `assets.json` records source URLs, SHA-256 hashes, dimensions and output sizes; its `LICENSE.md` is preserved. Poly Haven expressly permits modification, commercial use, bundling and redistribution of its assets under CC0. No rights in its website, branding or example renders are claimed.

**Implementation distinction:** `winter-surface.js` incorporates those texture derivatives. `winter-grass.js` creates tapered geometry and instanced straw in local code. `winter-atmosphere.js` creates a local shader sky, sparse particles and time-windowed weather. Snow/ice/road detail elsewhere also includes local geometry, shaders and procedural textures. The development records identify grass/tree/weather repositories as technique references only, with no cloned repository assets or copied third-party shader source. Inspection found local imports and no separate incorporated repository implementation or external runtime shader fetch. This is provenance evidence, not an exhaustive legal authorship guarantee.

### Snow footsteps — IgnasD, CC0 1.0

**Walking on snow sound**, by **IgnasD**: https://opengameart.org/content/walking-on-snow-sound

The source submission explicitly licenses SnowWalk.ogg and SnowWalk2.ogg under CC0 1.0. Runtime derivatives are `public/assets/audio/snow-step-1.ogg` and `snow-step-2.ogg`, converted to mono 22.05 kHz Vorbis, normalized and edge-faded. Redistribution/modification is allowed by CC0. No other OpenGameArt, Freesound or Pixabay recording is claimed included. Kenney Interface Sounds was considered but not downloaded or shipped.

### Barlow Condensed Bold Italic — SIL OFL 1.1

By **Jeremy Tribby**. Font: `public/assets/header/BarlowCondensed-BoldItalic.ttf`.

Source: https://github.com/google/fonts/tree/main/ofl/barlowcondensed

The original `public/assets/header/OFL.txt` is preserved. The font remains under the SIL Open Font License, not the game's all-rights-reserved notice.

## AI-assisted assets and applicable terms

### OpenAI/Codex image artwork

Local generation records identify `codex-cli / codex-image` for the isolated icy logo, reference-guided landing scene and environment layers. Retained runtime derivatives include `lofiverse-logo.webp` and `cast-depth.webp`; these are existing project art, not new release illustrations. The historical, now-unreferenced `snow-environment.webp` is omitted from this candidate. OpenAI's terms assign its rights, if any, in output to the user to the extent permitted by law, while requiring rights in inputs and respecting third-party rights. This is not a guarantee of copyrightability, uniqueness or rights in referenced characters/marks.

Terms: https://openai.com/policies/terms-of-use/ ; https://openai.com/policies/business-terms/

### Tripo AI / Blender models and animations

The developer identifies **Tripo AI and Blender** as the model/animation workflow. The original local GLB metadata contains `https://tripo3d.ai`, `tripo_mesh` and related identifiers; many optimized GLBs instead show glTF-Transform as the final exporter. Blender and export/compression tooling are tools, not a license grant over every input model.

Examples of **excluded** original files with explicit Tripo generator metadata: `ballboard.glb`, `equipment-bullet.glb` and `frost-{viper,rage,cryo,havoc,reaper}.glb`. The broader workflow also includes the developer-supplied environment/enemy/vehicle assets and animations.

Provider terms: https://www.tripo3d.ai/terms

Provider legal center: https://studio.tripo3d.ai/sitehost-legal/legal-center/

Retrieved provider search excerpts distinguish free outputs under a public-use waiver/license from paid content retained by its lawful owner. The direct legal pages returned HTTP 403 during this review, and the developer cannot currently identify the generation-time plan or license. Consequently **this release does not assert that every Tripo-derived asset is exclusively owned/all-rights-reserved, nor that any specific historical free output is CC0**. All 85 candidate model/animation GLBs, 36 associated texture fallback images and 10 rendered model thumbnails have been excluded; exporter normalization does not establish a different asset license. Exact paths and hashes are in the exclusion manifest. Generation dates and applicable account/export licenses must be matched before adding these files to any public release. Attribution to Tripo acknowledges the tool; it is not a substitute for establishing the applicable historical license. Separately permitted UI/background art, procedural source geometry, maps and CC0 winter textures remain included.

### EXCLUDED — LOFIVERSE Survivor's Anthem (Suno + ElevenLabs)

**Expected runtime path (file not included):** `public/assets/audio/lofiverse-survivors-anthem.mp3`.

**Use:** looping lobby soundtrack through `src/effects/lobby-music.js`. It is separate from the 23 survival recordings.

The developer confirms creation using **Suno and ElevenLabs**, but cannot recall the plans/licenses applicable at generation. Suno distinguishes paid Pro/Premier output from free/basic output limited to personal, non-commercial use. ElevenLabs' terms also distinguish free non-commercial access from paid commercial use; service-specific terms may impose additional conditions.

Sources:

- https://suno.com/terms
- https://help.suno.com/en/articles/2416769 ("Does Suno own the music I make?")
- https://elevenlabs.io/terms-of-use
- https://elevenlabs.io/service-specific-terms

**Unresolved:** evidence that the actual generated components and the resulting anthem may be bundled and publicly redistributed in this contest/game release. Public generic terms cannot establish the developer's historical plan or the track's generation provenance. Adding attribution, upgrading now, or claiming personal creation does not establish the missing rights.

**Additional excluded file:** `public/assets/audio/survival/feedback-reload.mp3` contains ElevenLabs/schema.org provenance metadata in the original. It is one of the 23 developer-confirmed creations, but creation confirmation alone does not establish the ElevenLabs generation-time license. The applicable-plan/permission check is required before restoring it to a public release. The file is excluded in full, not edited to hide its provenance.

**Required before publishing either excluded audio file:** generation dates plus applicable plan/export-license records for both providers, or written provider permission covering the actual track and intended distribution. Any voice-library/model-specific restrictions and third-party samples/inputs must also be covered if used. These files are omitted from this source release, not replaced or regenerated. Source URL references remain so a developer with lawful copies can restore them. The original project and live deployment were not changed by the release preparation.

## Software and decoder notices

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `licenses/` for copied license texts. Key components include Three.js (MIT), Supabase JS (MIT), Meshoptimizer (MIT), Basis Universal (Apache-2.0), Vite (MIT) and the locked asset-preparation/test dependencies. The Basis decoder README is preserved beside its shipped JS/WASM, and a full Apache license is included in the candidate.

The project's [COPYRIGHT.md](COPYRIGHT.md) governs only rights held by EJDevX; it does not replace, revoke or narrow third-party licenses or existing AI-output public licenses. No MIT/Apache/open-source license is introduced for LOFIVERSE's own source code.
