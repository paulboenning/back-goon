import './core/AudioMute.js'; // first: wraps AudioContext so M / ?mute=1 silence everything
import { startGame } from './core/Game.js';

startGame().then((game) => { window.__game = game; }).catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;bottom:0;left:0;color:#f66;padding:12px">${err.stack || err}</pre>`);
});
