// Phase 04.5B: third-person chase camera for a vehicle.
//
// Follows behind the vehicle heading with smoothing, pulls back slightly with
// speed so more road is visible, and sweeps the boom against the world's solid
// shapes so it never sits inside a building or a tree.
//
// Mouse/touch look is layered on top: the driver's own yaw offset is added to the
// vehicle heading, and it eases back to centre once they stop looking around.

const DEG = Math.PI / 180;
const CAMERA_PRESET_KEY = 'lofiverse.vehicleCameraPreset';
const CAMERA_PRESETS = Object.freeze([
  Object.freeze({ id: 'close', label: 'Close', scale: 0.65 }),
  Object.freeze({ id: 'normal', label: 'Normal', scale: 1 }),
  Object.freeze({ id: 'wide', label: 'Wide', scale: 1.35 }),
]);
const DEFAULT_PRESET = 1;

function loadPresetIndex() {
  try {
    const saved = globalThis.localStorage?.getItem(CAMERA_PRESET_KEY);
    const index = CAMERA_PRESETS.findIndex((p) => p.id === saved);
    return index >= 0 ? index : DEFAULT_PRESET;
  } catch {
    return DEFAULT_PRESET;
  }
}

function savePresetIndex(index) {
  try { globalThis.localStorage?.setItem(CAMERA_PRESET_KEY, CAMERA_PRESETS[index].id); } catch { /* storage unavailable */ }
}

export function createChaseCamera({ THREE, camera, type, collidersNear, surfaceY }) {
  const C = type.camera;
  let presetIndex = loadPresetIndex();
  const initialPreset = CAMERA_PRESETS[presetIndex];

  const cam = {
    yaw: 0,            // current absolute yaw of the boom
    userYaw: 0,        // driver look offset (radians), decays to 0
    userPitch: 0,
    distance: C.distance * initialPreset.scale,
    aspectScale: 1,
    presetScale: initialPreset.scale,
    presetScaleTarget: initialPreset.scale,
    current: new THREE.Vector3(),
    target: new THREE.Vector3(),
    initialised: false,
    // Phase 04.5: Titan arcade aim mode. Off by default so every other
    // vehicle keeps the approved Phase 04.5B look-around camera untouched.
    aimMode: false,
    aimPitch: 0,
    aimMin: -0.5,
    aimMax: 0.75,
    recoilPitch: 0,
    recoilYaw: 0,
  };

  function currentPreset() {
    const p = CAMERA_PRESETS[presetIndex];
    return { id: p.id, label: p.label, scale: p.scale, index: presetIndex, count: CAMERA_PRESETS.length };
  }

  function setPreset(id) {
    const index = CAMERA_PRESETS.findIndex((p) => p.id === id);
    if (index < 0) return currentPreset();
    presetIndex = index;
    const preset = CAMERA_PRESETS[presetIndex];
    cam.presetScaleTarget = preset.scale;
    savePresetIndex(presetIndex);
    return currentPreset();
  }

  // Cycles Close -> Normal -> Wide -> Close and persists the chosen preference.
  function cyclePreset() {
    presetIndex = (presetIndex + 1) % CAMERA_PRESETS.length;
    const preset = CAMERA_PRESETS[presetIndex];
    cam.presetScaleTarget = preset.scale;
    savePresetIndex(presetIndex);
    return currentPreset();
  }

  // Crosshair aiming: the boom stays behind the vehicle while mouse/touch Y
  // steers the view direction, instead of orbiting around the hull. The boom
  // snaps to the same distance/height as the approved chase framing.
  function setAimMode(on) {
    cam.aimMode = Boolean(on);
    if (cam.aimMode) {
      cam.userYaw = 0;
      cam.userPitch = 0;
      cam.recoilPitch = 0;
      cam.recoilYaw = 0;
      cam.aimPitch = type.shooting?.aim?.pitch ?? 0.02;
      cam.aimMin = type.shooting?.aim?.minPitch ?? -0.55;
      cam.aimMax = type.shooting?.aim?.maxPitch ?? 0.8;
    }
  }

  function addRecoil(pitchKick, yawKick = 0) {
    if (!cam.aimMode) return;
    cam.recoilPitch += pitchKick;
    cam.recoilYaw += yawKick;
  }

  // Reused vectors: no per-frame allocation.
  const _want = new THREE.Vector3();
  const _look = new THREE.Vector3();

  function rotateCamera(dxPixels, dyPixels, sensitivity = 0.0026) {
    cam.userYaw -= dxPixels * sensitivity;
    if (cam.aimMode) {
      cam.userPitch = Math.max(cam.aimMin, Math.min(cam.aimMax, cam.userPitch + dyPixels * sensitivity));
    } else {
      cam.userPitch = Math.max(-0.5, Math.min(0.75, cam.userPitch + dyPixels * sensitivity));
    }
  }

  // Snap the boom behind the vehicle without easing (used on entry).
  function snapTo(vehicle) {
    cam.yaw = vehicle.heading;
    cam.userYaw = 0;
    cam.userPitch = 0;
    cam.recoilPitch = 0;
    cam.recoilYaw = 0;
    const presetScale = CAMERA_PRESETS[presetIndex].scale;
    cam.presetScale = presetScale;
    cam.presetScaleTarget = presetScale;
    cam.distance = C.distance * (cam.aspectScale || 1) * presetScale;
    cam.initialised = false;
    // Reset the field of view so entering the vehicle always starts from the
    // same framing, never from the previous speed's widening.
    if (camera.isPerspectiveCamera && Math.abs(camera.fov - C.fovBase) > 0.01) {
      camera.fov = C.fovBase;
      camera.updateProjectionMatrix();
    }
  }

  // How far the boom can extend before it would pass through something solid.
  // Samples follow the real camera path, including the fixed height lift, so
  // clear ground below the camera cannot pull the boom inward.
  function resolveDistance(vehicle, wantDist, dirX, dirY, dirZ, lift, minDist = C.minDistance) {
    if (!collidersNear) return wantDist;
    const ox = vehicle.position.x, oy = vehicle.position.y + C.lookHeight, oz = vehicle.position.z;
    const samples = 6;
    const near = collidersNear(ox, oz, wantDist + 4);
    if (!near || !near.length) return wantDist;
    for (let i = 1; i <= samples; i++) {
      const t = wantDist * (i / samples);
      const px = ox + dirX * t;
      const py = oy + Math.max(0, dirY) * t + lift;
      const pz = oz + dirZ * t;
      for (const sh of near) {
        if (sh.standable) continue;
        if (sh.source === vehicle.state) continue;
        if (sh.y !== undefined) {
          const top = sh.y + (sh.h || 0);
          if (py > top + 0.3 || py < sh.y - 0.3) continue;
        }
        const dx = px - sh.x, dz = pz - sh.z;
        let inside = false;
        if (sh.r !== undefined) {
          inside = dx * dx + dz * dz < (sh.r + 0.35) * (sh.r + 0.35);
        } else if (sh.halfW !== undefined) {
          const cs = Math.cos(-(sh.yaw || 0)), sn = Math.sin(-(sh.yaw || 0));
          const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
          inside = Math.abs(lx) < sh.halfW + 0.35 && Math.abs(lz) < sh.halfD + 0.35;
        }
        if (inside) return Math.max(minDist, t - 0.45);
      }
    }
    return wantDist;
  }

  // Screen aspect and size feed the framing so a phone in landscape sees the
  // whole vehicle, while a wide desktop keeps it comfortably filling the view.
  function setViewport(width, height) {
    const aspect = height > 0 ? width / height : 1.7;
    // Narrow screens get a small extra distance; wide ones close in slightly.
    cam.aspectScale = aspect >= 1.6 ? 1 : Math.min(1.22, 1.6 / Math.max(aspect, 0.6));
  }

  function update(dt, vehicle) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const step = Math.min(dt, 1 / 20);
    // Exact exponential damping keeps smoothing identical at any frame rate.
    const damp = (rate) => 1 - Math.exp(-rate * step);

    // Ease the boom behind the vehicle heading.
    let dYaw = ((vehicle.heading - cam.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    cam.yaw += dYaw * damp(C.yawFollowRate);

    // Driver look decays back to centre when they stop dragging. In Titan's aim
    // mode the view holds where it is pointed and recoil settles instead.
    if (cam.aimMode) {
      const settle = damp(14);
      cam.recoilPitch -= cam.recoilPitch * settle;
      cam.recoilYaw -= cam.recoilYaw * settle;
    } else {
      const lookDecay = damp(1.4);
      cam.userYaw -= cam.userYaw * lookDecay;
      cam.userPitch -= cam.userPitch * lookDecay;
    }

    // Ease between Close / Normal / Wide so the boom glides rather than jumps.
    const targetScale = CAMERA_PRESETS[presetIndex].scale;
    if (Math.abs(cam.presetScale - targetScale) < 0.0005) {
      cam.presetScale = targetScale;
    } else {
      cam.presetScale += (targetScale - cam.presetScale) * damp(7.5);
    }
    cam.presetScaleTarget = targetScale;

    const speedFrac = Math.min(1, Math.abs(vehicle.state.speed) / type.handling.maxSpeedForward);
    // A small, smoothed distance change only: the vehicle must keep the same
    // apparent size from standstill to top speed. Distance and boom height scale
    // together so every preset and aspect keeps the same downward framing.
    const frameScale = (cam.aspectScale || 1) * cam.presetScale;
    const wantDist = C.distance * frameScale * (1 + speedFrac * C.speedDistanceGain);

    // Field of view widens slightly with speed instead of pulling the camera far
    // back; this reads as speed while keeping the Defender the same size.
    if (camera.isPerspectiveCamera) {
      const wantFov = C.fovBase + speedFrac * C.fovSpeedGain;
      if (Math.abs(camera.fov - wantFov) > 0.05) {
        camera.fov += (wantFov - camera.fov) * damp(3.5);
        camera.updateProjectionMatrix();
      }
    }
    const boomPitch = cam.aimMode
      ? Math.max(-0.36, Math.min(0.4, cam.userPitch * 0.26))
      : cam.userPitch;
    const pitch = C.pitch + boomPitch;
    const yaw = cam.yaw + cam.userYaw;

    // The vehicle's forward axis is (sin(yaw), cos(yaw)) - the model's +Z, which
    // is where the bonnet and dashboard sit. The chase camera must therefore sit
    // at the NEGATIVE of that, behind the tail, looking forward up the road.
    // (Previously the camera was placed at +forward, i.e. in front of the bonnet,
    // so the player was shown the front of the Defender.)
    const backX = -Math.sin(yaw) * Math.cos(pitch);
    const backY = Math.sin(pitch);
    const backZ = -Math.cos(yaw) * Math.cos(pitch);

    // Sweep the boom along the same direction the camera is placed, so the
    // collision check tests the space the camera actually occupies.
    const boomLift = (C.height - C.lookHeight) * 0.55 * frameScale;
    const minDist = C.minDistance * frameScale;
    const allowed = resolveDistance(vehicle, wantDist, backX, backY, backZ, boomLift, minDist);
    cam.distance += (allowed - cam.distance) * damp(12);

    const baseX = vehicle.position.x;
    const baseY = vehicle.position.y + C.lookHeight;
    const baseZ = vehicle.position.z;
    _want.set(
      baseX + backX * cam.distance,
      baseY + Math.max(0, backY) * cam.distance + boomLift,
      baseZ + backZ * cam.distance,
    );

    // Ground clamp so the camera never dips below the terrain.
    if (surfaceY) {
      const floor = surfaceY(_want.x, _want.z) + 0.85;
      if (_want.y < floor) _want.y = floor;
    }

    if (!cam.initialised) {
      cam.current.copy(_want);
      cam.initialised = true;
    }
    // Follow rate rises with speed. A fixed rate leaves the boom trailing the
    // vehicle at high speed, which stretches the effective distance (measured
    // 11.6 m at 110 km/h against a configured 7.5 m) and shrinks the vehicle.
    const k = damp(C.followRate + speedFrac * C.speedFollowGain);
    cam.current.lerp(_want, k);

    _look.set(baseX, baseY + 0.1, baseZ);
    cam.target.lerp(_look, damp(C.followRate + 3 + speedFrac * C.speedFollowGain));

    camera.position.copy(cam.current);
    if (cam.aimMode) {
      // Aim straight along the view the mouse/touch player is controlling. The
      // camera sits behind and above the Titan, so the crosshair rests above
      // the hull and can sweep from the sky down to the snow in front.
      const aimYaw = yaw + cam.recoilYaw;
      const aimPitch = cam.aimPitch + cam.userPitch + cam.recoilPitch;
      const cp = Math.cos(aimPitch);
      _look.set(
        cam.current.x + Math.sin(aimYaw) * cp * 40,
        cam.current.y - Math.sin(aimPitch) * 40,
        cam.current.z + Math.cos(aimYaw) * cp * 40,
      );
      camera.lookAt(_look);
    } else if (Number.isFinite(C.frameScreenY)) {
      // Frame the whole vehicle in the lower band of the screen by tilting the
      // view above the vehicle anchor. This stays exact across distance, height,
      // FOV and aspect changes, and is unaffected by camera follow lag.
      const vx = _look.x - cam.current.x;
      const vy = _look.y - cam.current.y;
      const vz = _look.z - cam.current.z;
      const horizontal = Math.hypot(vx, vz);
      if (horizontal > 0.0001) {
        const ndcY = 1 - 2 * C.frameScreenY;
        const tanHalf = Math.tan((camera.isPerspectiveCamera ? camera.fov : C.fovBase) * DEG * 0.5);
        const upAngle = Math.atan(-ndcY * tanHalf);
        // Keep a small downward optical tilt for road visibility even if follow
        // lag or collision momentarily raises the camera line to the vehicle.
        const viewAngle = Math.min(Math.atan2(vy, horizontal) + upAngle, -1 * DEG);
        const cosView = Math.cos(viewAngle);
        const sinView = Math.sin(viewAngle);
        const viewReach = 40;
        _look.set(
          cam.current.x + (vx / horizontal) * cosView * viewReach,
          cam.current.y + sinView * viewReach,
          cam.current.z + (vz / horizontal) * cosView * viewReach,
        );
      }
      camera.lookAt(_look);
    } else {
      camera.lookAt(cam.target);
    }
  }

  return {
    cam, update, rotateCamera, snapTo, setViewport, setAimMode, addRecoil,
    getPreset: currentPreset, setPreset, cyclePreset,
  };
}
