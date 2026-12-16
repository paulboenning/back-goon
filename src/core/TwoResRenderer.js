// Renders the world at low resolution (hard upscaled pixels) and enemies at full resolution on top.
//   pass 1: layer 0 (world, players, view model) -> small render target
//   pass 2: blit that target to the screen with nearest-neighbour filtering
//   pass 3: layer 0 again, depth only, full res  -> so walls still hide enemies
//   pass 4: ENEMY_LAYER with normal materials, full res, depth-tested
import * as THREE from 'three';
import { RENDER } from './Constants.js';

export function createTwoResRenderer(renderer, scene, camera) {
  const lowRT = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
  });
  const blitScene = new THREE.Scene();
  const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const blit = new THREE.Mesh(new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ map: lowRT.texture, depthTest: false, depthWrite: false, toneMapped: false }));
  blitScene.add(blit);
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });

  let lightScan = 0;
  let seeThrough = [];   // world objects that must not block enemies in the depth pass
  const mats = (o) => (Array.isArray(o.material) ? o.material : [o.material]);
  const isSeeThrough = (o) => o.isSprite || o.isLine || o.isPoints ||
    (o.material && mats(o).some((m) => m && (m.transparent || m.alphaTest > 0 || m.depthWrite === false || m.colorWrite === false)));
  function rescan() {
    seeThrough = [];
    scene.traverse((o) => {
      if (o.isLight) o.layers.enable(RENDER.ENEMY_LAYER);
      else if ((o.isMesh || o.isSprite || o.isLine || o.isPoints) && o.layers.isEnabled(0) && isSeeThrough(o)) seeThrough.push(o);
    });
  }

  function resize() {
    const w = Math.max(1, Math.floor(innerWidth * RENDER.PIXEL_SCALE));
    const h = Math.max(1, Math.floor(innerHeight * RENDER.PIXEL_SCALE));
    lowRT.setSize(w, h);
  }
  resize();
  addEventListener('resize', resize);

  return {
    render(dt = 0) {
      lightScan -= dt;
      if (lightScan <= 0) { lightScan = 0.5; rescan(); }

      const bg = scene.background;
      const autoClear = renderer.autoClear;

      // 1. low-res world
      camera.layers.set(0);
      renderer.setRenderTarget(lowRT);
      renderer.autoClear = true;
      renderer.render(scene, camera);

      // 2. blit to screen
      renderer.setRenderTarget(null);
      renderer.render(blitScene, blitCam);

      // 3 + 4. full-res depth of the world, then enemies on top
      renderer.autoClear = false;
      scene.background = null;          // a Color background would force a clear
      renderer.clearDepth();
      const hidden = [];
      for (const o of seeThrough) if (o.visible) { o.visible = false; hidden.push(o); }
      scene.overrideMaterial = depthOnly;
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      for (const o of hidden) o.visible = true;
      camera.layers.set(RENDER.ENEMY_LAYER);
      renderer.render(scene, camera);

      camera.layers.set(0);
      scene.background = bg;
      renderer.autoClear = autoClear;
    },
  };
}
