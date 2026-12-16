// In-game HUD: battery, team list (+ tracker picks), health, tracker device, prompts, messages, end screens.
// opts.onTrack(playerId): a teammate was clicked in the sidebar
import { getDifficulty } from '../core/Constants.js';
const PLAYER_CSS = ['#e85d5d', '#5da8e8', '#7ce85d', '#e8c85d', '#c05de8'];
export function createHud(root, { onTrack } = {}) {
  root.innerHTML = `
    <div class="vignette"></div>
    <div class="hiding"></div>
    <div class="noise"></div>
    <div class="crosshair"></div>
    <div class="battery"><div class="pct">5 %</div><div class="bar"><div class="fill"></div></div><div class="holder"></div><div class="diff"></div></div>
    <div class="exitArrow">▲ EXIT</div>
    <div class="players"></div>
    <div class="prompt"></div>
    <div class="msg"></div>
    <div class="stamina"><div></div></div>
    <div class="health"><div class="hpfill"></div><span class="hplabel"></span></div>
    <div class="hitflash"></div>
    <div class="danger"><span>▲</span></div>
    <div class="tracker">
      <div class="tr-head">LOCATOR<span class="tr-led"></span></div>
      <div class="tr-screen">
        <div class="tr-dial"><div class="tr-ring"></div><div class="tr-needle">▲</div><div class="tr-dot"></div></div>
        <div class="tr-name"></div><div class="tr-dist"></div>
      </div>
      <div class="tr-foot">[1–4] pick · [T] off</div>
    </div>
    <div class="downed">YOU GOT CAUGHT<br><small style="font-size:16px">wait for a teammate to revive you (hold E next to you)</small></div>
    <div class="clickToPlay">click to play · mouse: drag to look (or it captures) · Esc to release</div>
    <div class="end"><div class="title"></div><small></small></div>`;
  const $ = (c) => root.querySelector(c);
  const el = {
    vignette: $('.vignette'), pct: $('.pct'), fill: $('.fill'), holder: $('.holder'), players: $('.players'),
    prompt: $('.prompt'), msg: $('.msg'), stamina: $('.stamina div'), downed: $('.downed'),
    hiding: $('.hiding'), noise: $('.noise'), click: $('.clickToPlay'), end: $('.end'), endTitle: $('.end .title'), endSmall: $('.end small'), exitArrow: $('.exitArrow'),
    hpFill: $('.hpfill'), hpLabel: $('.hplabel'), health: $('.health'), hitflash: $('.hitflash'), danger: $('.danger'),
    diff: $('.battery .diff'), tracker: $('.tracker'), trNeedle: $('.tr-needle'), trName: $('.tr-name'), trDist: $('.tr-dist'), trLed: $('.tr-led'), trDial: $('.tr-dial'),
  };
  el.players.addEventListener('mousedown', (e) => { // click a teammate to track them (when the mouse is free)
    const row = e.target.closest('[data-id]'); if (row && row.dataset.id) { onTrack?.(row.dataset.id); e.stopPropagation(); }
  });
  let lastPlayersHtml = '';

  return {
    // you just took a pillow hit
    hit() { el.hitflash.classList.remove('on'); void el.hitflash.offsetWidth; el.hitflash.classList.add('on'); },

    update({ snap, localId, prompt, stamina, locked, isHost, exitAngle, hiding = null, heat = 0,
      hp = 1, hpRegen = 0, regenDelay = 30, danger = null, trackId = null, track = null, teammates = [] }) {
      const pct = Math.floor(snap.charge * 100);
      el.pct.textContent = `${pct} %`;
      el.fill.style.width = `${pct}%`;
      el.fill.classList.toggle('charging', snap.phone.plugged != null);
      const h = snap.phone.holder ? snap.players[snap.phone.holder] : null;
      el.holder.textContent = h ? (snap.phone.holder === localId ? 'YOU have the phone' : `${h.name} has the phone`) : 'the phone is on the floor!';

      const html = Object.entries(snap.players).map(([id, p]) => {
        const n = teammates.indexOf(id), tracked = id === trackId;
        const key = id === localId ? '▶ ' : n >= 0 && n < 4 ? `<b>[${n + 1}]</b> ` : '';
        const hpBar = `<i class="mini"><i style="width:${Math.round((p.hp ?? 1) * 100)}%"></i></i>`;
        return `<div data-id="${id === localId ? '' : id}" class="${p.alive ? '' : 'down'} ${tracked ? 'tracked' : ''} ${id === localId ? 'me' : 'mate'}">`
          + `${key}<span style="color:${PLAYER_CSS[p.colorIndex % 5] || '#f3e9b5'}">●</span> ${escape(p.name)}${p.hasPhone ? ' 📱' : ''}`
          + `${!p.alive && p.revive > 0 ? ` (${Math.round(p.revive * 100)}%)` : ''}${tracked ? ' ◎' : ''} ${p.alive ? hpBar : ''}</div>`;
      }).join('') + (teammates.length ? '<div class="hint">[1–4] / click: track a teammate</div>' : '');
      if (html !== lastPlayersHtml) { el.players.innerHTML = html; lastPlayersHtml = html; }

      el.prompt.textContent = prompt || '';
      el.hiding.className = `hiding ${hiding || ''}`;
      el.noise.style.display = heat > 0.01 ? 'block' : 'none';
      el.noise.textContent = `CHARGER NOISE ${'▮'.repeat(Math.ceil(heat * 10))}${'▯'.repeat(10 - Math.ceil(heat * 10))}`;
      el.noise.style.color = heat > 0.55 ? '#ff6a4a' : '#f3e9b5';
      el.msg.textContent = snap.msg || '';
      el.stamina.style.width = `${Math.round(stamina * 100)}%`;
      // health: only pillows hurt; 30 s without a hit and it refills
      const me0 = snap.players[localId];
      el.health.style.display = me0 && me0.alive && snap.phase === 'playing' ? 'block' : 'none';
      el.hpFill.style.width = `${Math.round(hp * 100)}%`;
      el.hpFill.className = `hpfill ${hp < 0.35 ? 'low' : ''}`;
      el.hpLabel.textContent = hp >= 0.999 ? 'HEALTH' : regenDelay == null ? 'HEALTH · no healing'
        : hpRegen >= 1 ? 'HEALING…' : `HEALTH · heals in ${Math.ceil(regenDelay * (1 - hpRegen))} s`;
      const dk = snap.difficulty || 'standard';
      if (el.diff.dataset.k !== dk) { el.diff.dataset.k = dk; el.diff.className = `diff ${dk}`; el.diff.textContent = getDifficulty(dk).label.toUpperCase(); }
      // the blonde is winding up / charging near you: red arrow towards her
      el.danger.style.display = danger != null && snap.phase === 'playing' ? 'block' : 'none';
      if (danger != null) el.danger.style.transform = `rotate(${danger}rad)`;
      // tracker device
      el.tracker.style.display = track && snap.phase === 'playing' ? 'block' : 'none';
      if (track) {
        if (track.none) {
          el.trName.textContent = 'NO TEAMMATES'; el.trDist.textContent = 'play with friends to track them'; el.trNeedle.style.opacity = 0.15;
          el.trLed.className = 'tr-led';
        } else {
          el.trNeedle.style.opacity = 1;
          el.trNeedle.style.transform = `rotate(${track.angle}rad)`;
          el.trNeedle.style.color = PLAYER_CSS[track.colorIndex % 5];
          el.trName.textContent = track.name.toUpperCase();
          el.trDist.textContent = `${Math.round(track.dist)} m${!track.alive ? ' · DOWN – revive them!' : track.hidden ? ' · hiding' : ''}`;
          el.trLed.className = `tr-led ${track.alive ? 'on' : 'down'}`;
          el.trDial.classList.toggle('close', track.dist < 6);
        }
      }
      const a = snap.aggression;
      el.vignette.style.boxShadow = `inset 0 0 ${160 + a * 120}px ${40 + a * 60}px rgba(${Math.round(a * 90)},0,0,.88)`;
      const me = snap.players[localId];
      el.downed.style.display = me && !me.alive && snap.phase === 'playing' ? 'flex' : 'none';
      el.click.style.display = !locked && snap.phase === 'playing' ? 'block' : 'none';
      el.exitArrow.style.display = snap.exitOpen && snap.phase === 'playing' ? 'block' : 'none';
      el.exitArrow.style.transform = `translateX(-50%) rotate(${exitAngle}rad)`;

      if (snap.phase !== 'playing') {
        el.end.style.display = 'flex';
        el.endTitle.textContent = snap.phase === 'won' ? 'YOU ESCAPED' : 'THE BACKROOMS KEEP YOU';
        el.endSmall.textContent = `${getDifficulty(snap.difficulty).label} · ` + (isHost ? 'press ENTER to play again' : 'waiting for the host to restart…');
      } else el.end.style.display = 'none';
    },
  };
}

function escape(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
