// One-shot static thumbnail generator for the Garage / Weapons cards.
// Renders each shipped GLB offscreen with Three.js and a transparent
// background, using the same GLTF pipeline the armory preview uses, and posts
// the 256x256 PNG data URLs back to the CLI (scripts/render-thumbnails.mjs).
import * as THREE from 'three';
import {createCompatibleGLTFLoader} from '../survival/gltf-loader.js';

export const THUMB_MODELS = Object.freeze([
  {id: 'frost', kind: 'vehicle', url: './assets/survival/frost-vehicle-mid.glb'},
  {id: 'raider', kind: 'vehicle', url: './assets/survival/raider-vehicle-mid.glb'},
  {id: 'defender', kind: 'vehicle', url: './assets/survival/defender-vehicle.glb'},
  {id: 'crusher', kind: 'vehicle', url: './assets/survival/crusher-vehicle-mid.glb'},
  {id: 'titan', kind: 'vehicle', url: './assets/survival/titan-vehicle-mid.glb'},
  {id: 'frost-viper', kind: 'weapon', url: './assets/survival/frost-viper.glb'},
  {id: 'frost-rage', kind: 'weapon', url: './assets/survival/frost-rage.glb'},
  {id: 'frost-cryo', kind: 'weapon', url: './assets/survival/frost-cryo.glb'},
  {id: 'frost-havoc', kind: 'weapon', url: './assets/survival/frost-havoc.glb'},
  {id: 'frost-reaper', kind: 'weapon', url: './assets/survival/frost-reaper.glb'},
]);

// Weapons are long (Z) and thin (X/Y); turning them up in the frame fills the
// square card far better than the vehicle three-quarter view.
const WEAPON_YAW = -1.15;
const WEAPON_BANK = 0.55;

const SIZE = 256;

export async function renderThumbnails({onProgress = () => {}} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  document.body.append(canvas);
  const renderer = new THREE.WebGLRenderer({
    canvas, alpha: true, antialias: true, preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Bright, even studio lighting: a soft sky/ground hemisphere plus three
  // keyed directionals so every face of both vehicles and weapons reads.
  scene.add(new THREE.HemisphereLight(0xe8f6ff, 0x7d94a6, 2.6));
  const lights = [
    [0xffffff, 3.4, [5, 7, 6]],
    [0x9fe0ff, 2.0, [-5, 3, -4]],
    [0xffe0b0, 1.6, [2, 2, -6]],
  ];
  for (const [color, power, position] of lights) {
    const light = new THREE.DirectionalLight(color, power);
    light.position.set(...position);
    scene.add(light);
  }

  const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 200);
  const pivot = new THREE.Group();
  scene.add(pivot);
  const loader = await createCompatibleGLTFLoader({meshopt: true});

  const results = [];
  for (const model of THUMB_MODELS) {
    try {
      const gltf = await loader.loadAsync(new URL(model.url, document.baseURI).href);
      const object = gltf.scene;
      object.updateMatrixWorld(true);
      pivot.add(object);
      // Pose first, then measure: the bounding box must describe the posed
      // model so scale and sphere radius frame the real silhouette.
      if (model.kind === 'weapon') {
        // Long axis is Z: roll it upright and yaw a quarter turn so the card
        // shows length, barrel and grip instead of a flat strip.
        pivot.rotation.set(0, WEAPON_YAW, 0);
        object.rotation.z = WEAPON_BANK;
      } else {
        // One consistent three-quarter view for every vehicle card.
        pivot.rotation.set(0, -0.62, 0);
      }
      object.updateMatrixWorld(true);
      const posedBox = new THREE.Box3().setFromObject(pivot);
      const size = posedBox.getSize(new THREE.Vector3());
      const center = posedBox.getCenter(new THREE.Vector3());
      const length = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(length) || length < 1e-6) throw Error('Invalid model bounds');
      // Normalise to a 2 m bounding sphere, centred on the origin, then shift
      // the pivot so the posed centre lands at the camera target.
      const scale = 2 / length;
      pivot.scale.multiplyScalar(scale);
      pivot.position.copy(center).multiplyScalar(-scale);
      object.traverse(node => {
        if (node.isMesh) {
          node.castShadow = false;
          node.receiveShadow = false;
          node.frustumCulled = false;
        }
      });
      const radius = size.length() * scale / 2;
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      const distance = radius / Math.sin(halfFov) * 1.08;
      // Slightly above the equator: reads tops and fronts without flattening.
      // Flat weapons get a higher pitch so the thin top faces still show.
      const pitch = model.kind === 'weapon' ? 0.95 : 0.42;
      camera.position.set(0.55, pitch, 0.86).normalize().multiplyScalar(distance);
      camera.near = distance * 0.05;
      camera.far = distance * 8;
      camera.updateProjectionMatrix();
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
      const dataURL = canvas.toDataURL('image/png');
      results.push({id: model.id, kind: model.kind, url: model.url, dataURL});
      onProgress({id: model.id, ok: true});
    } catch (error) {
      results.push({id: model.id, kind: model.kind, url: model.url, error: String(error?.message || error)});
      onProgress({id: model.id, ok: false, error: String(error?.message || error)});
    }
    pivot.clear();
    pivot.position.set(0, 0, 0);
    pivot.scale.set(1, 1, 1);
    pivot.rotation.set(0, 0, 0);
  }
  renderer.dispose();
  canvas.remove();
  return results;
}
