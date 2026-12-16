// Global mute for every WebAudio context any module creates. Must be imported before anything
// that makes sound (main.js imports it first).
//   M key toggles · ?mute=1 in the URL forces mute (use it when testing) · choice is remembered.
const Orig = window.AudioContext || window.webkitAudioContext;
const contexts = new Set();
const forced = new URLSearchParams(location.search).has('mute');
let muted = forced || localStorage.getItem('br_muted') === '1';

if (Orig) {
  const realResume = Orig.prototype.resume;
  class TrackedAudioContext extends Orig {
    constructor(...args) {
      super(...args);
      contexts.add(this);
      if (muted) this.suspend();
    }
    resume() { return muted ? Promise.resolve() : realResume.call(this); }
  }
  window.AudioContext = TrackedAudioContext;
  if (window.webkitAudioContext) window.webkitAudioContext = TrackedAudioContext;
}

function apply() {
  for (const c of contexts) {
    if (c.state === 'closed') { contexts.delete(c); continue; }
    if (muted) c.suspend(); else Orig.prototype.resume.call(c);
  }
  window.dispatchEvent(new CustomEvent('audio:mute', { detail: { muted } }));
}

export function isMuted() { return muted; }
export function setMuted(m) {
  muted = !!m;
  if (!forced) localStorage.setItem('br_muted', muted ? '1' : '0');
  apply();
}

addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) setMuted(!muted);
});
