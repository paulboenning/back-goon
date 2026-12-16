// In-game HUD: battery, team list, prompts, messages, end screens.
export function createHud(root) {
  root.innerHTML = `
    <div class="vignette"></div>
    <div class="hiding"></div>
    <div class="noise"></div>
    <div class="crosshair"></div>
    <div class="battery"><div class="pct">5 %</div><div class="bar"><div class="fill"></div></div><div class="holder"></div></div>
    <div class="exitArrow">▲ EXIT</div>
    <div class="players"></div>
    <div class="prompt"></div>
    <div class="msg"></div>
    <div class="stamina"><div></div></div>
    <div class="downed">YOU GOT CAUGHT<br><small style="font-size:16px">wait for a teammate to revive you (hold E next to you)</small></div>
    <div class="clickToPlay">click to play · mouse: drag to look (or it captures) · Esc to release</div>
    <div class="end"><div class="title"></div><small></small></div>`;
  const $ = (c) => root.querySelector(c);
  const el = {
    vignette: $('.vignette'), pct: $('.pct'), fill: $('.fill'), holder: $('.holder'), players: $('.players'),
    prompt: $('.prompt'), msg: $('.msg'), stamina: $('.stamina div'), downed: $('.downed'),
    hiding: $('.hiding'), noise: $('.noise'), click: $('.clickToPlay'), end: $('.end'), endTitle: $('.end .title'), endSmall: $('.end small'), exitArrow: $('.exitArrow'),
  };
  let lastPlayersHtml = '';

  return {
    update({ snap, localId, prompt, stamina, locked, isHost, exitAngle, hiding = null, heat = 0 }) {
      const pct = Math.floor(snap.charge * 100);
      el.pct.textContent = `${pct} %`;
      el.fill.style.width = `${pct}%`;
      el.fill.classList.toggle('charging', snap.phone.plugged != null);
      const h = snap.phone.holder ? snap.players[snap.phone.holder] : null;
      el.holder.textContent = h ? (snap.phone.holder === localId ? 'YOU have the phone' : `${h.name} has the phone`) : 'the phone is on the floor!';

      const html = Object.entries(snap.players).map(([id, p]) =>
        `<div class="${p.alive ? '' : 'down'}">${id === localId ? '▶ ' : ''}${escape(p.name)}${p.hasPhone ? ' 📱' : ''}${!p.alive && p.revive > 0 ? ` (${Math.round(p.revive * 100)}%)` : ''}</div>`).join('');
      if (html !== lastPlayersHtml) { el.players.innerHTML = html; lastPlayersHtml = html; }

      el.prompt.textContent = prompt || '';
      el.hiding.className = `hiding ${hiding || ''}`;
      el.noise.style.display = heat > 0.01 ? 'block' : 'none';
      el.noise.textContent = `CHARGER NOISE ${'▮'.repeat(Math.ceil(heat * 10))}${'▯'.repeat(10 - Math.ceil(heat * 10))}`;
      el.noise.style.color = heat > 0.55 ? '#ff6a4a' : '#f3e9b5';
      el.msg.textContent = snap.msg || '';
      el.stamina.style.width = `${Math.round(stamina * 100)}%`;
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
        el.endSmall.textContent = isHost ? 'press ENTER to play again' : 'waiting for the host to restart…';
      } else el.end.style.display = 'none';
    },
  };
}

function escape(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
