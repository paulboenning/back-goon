// Keyboard + mouse. Exposes analog moveX/moveZ and one-shot "pressed" keys.
// Mouse look: pointer lock when the browser allows it; otherwise (e.g. embedded browser panes)
// hold the mouse button and drag. Arrow keys left/right also turn.
const TURN_SPEED = 2.4; // rad/s for arrow-key turning

export function createInput(canvas) {
  const keys = new Set();
  const pressed = new Set();
  let dragging = false;
  let lastT = performance.now();

  const input = {
    moveX: 0, moveZ: 0, yaw: 0, pitch: 0,
    sprint: false, jump: false, interact: false,
    locked: false,   // pointer lock engaged
    active: false,   // game has the controls (locked, or clicked in drag mode)
    sensitivity: 0.0022,
    wasPressed(code) { return pressed.has(code); },
    endFrame() { pressed.clear(); },
    update() {
      const now = performance.now(); const dt = Math.min((now - lastT) / 1000, 0.1); lastT = now;
      let mx = 0, mz = 0;
      if (keys.has('KeyA')) mx -= 1;
      if (keys.has('KeyD')) mx += 1;
      if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
      if (input.active) {
        if (keys.has('ArrowLeft')) input.yaw += TURN_SPEED * dt;
        if (keys.has('ArrowRight')) input.yaw -= TURN_SPEED * dt;
      }
      const len = Math.hypot(mx, mz) || 1;
      input.moveX = mx / len; input.moveZ = mz / len;
      input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
      input.jump = keys.has('Space');
      input.interact = keys.has('KeyE');
    },
  };

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (!keys.has(e.code)) pressed.add(e.code);
    keys.add(e.code);
    if (e.code === 'Escape' && !input.locked) input.active = false;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); dragging = false; if (!input.locked) input.active = false; });

  canvas.addEventListener('mousedown', (e) => {
    input.active = true;
    if (!input.locked) {
      dragging = true;
      try { const p = canvas.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* drag mode */ }
    }
    e.preventDefault();
  });
  addEventListener('mouseup', () => { dragging = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    input.locked = document.pointerLockElement === canvas;
    if (input.locked) input.active = true;
    else { input.active = false; dragging = false; }
  });
  document.addEventListener('mousemove', (e) => {
    if (!input.locked && !dragging) return;
    input.yaw -= e.movementX * input.sensitivity;
    input.pitch -= e.movementY * input.sensitivity;
    input.pitch = Math.max(-1.45, Math.min(1.45, input.pitch));
  });

  return input;
}
