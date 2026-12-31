// Reserved Three.js import boundary for later, explicitly requested phases.
// Importing this module creates no scene, renderer, world, canvas or RAF loop.
export async function loadThreeFoundation() {
  return import('three');
}
