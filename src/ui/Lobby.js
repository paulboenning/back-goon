// Lobby screen (NET session): name, host / join / solo, live player list, host-only Start.
// Also owns the "host left" and "X disconnected" notices shown during the game.
import { MAX_PLAYERS, PLAYER_COLORS, DIFFICULTY, DIFFICULTY_ORDER, DEFAULT_DIFFICULTY, getDifficulty } from '../core/Constants.js';
import { normalizeRoomCode, cleanName } from '../net/Net.js';

const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('./lobby.css', import.meta.url).href;
document.head.appendChild(css);

const hex = (c) => '#' + c.toString(16).padStart(6, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const HELP = `WASD move · mouse look · Shift sprint · Space jump<br>
  E interact (pick up / plug in / revive) · Q throw phone · R shout · F flashlight`;

export function runLobby(net, container) {
  return new Promise((resolve) => {
    // only ?room=XXXX counts (other params like ?mute=1 must not be read as a code)
    const urlCode = normalizeRoomCode(new URLSearchParams(location.search).get('room'));
    let busy = false;
    let lastPlayers = [];
    let inGame = false;

    container.style.display = 'flex';
    const $ = (sel) => container.querySelector(sel);
    const savedName = () => localStorage.getItem('br_name') || '';
    // difficulty: picked on the menu (solo / host) and in the room (host only); remembered between visits
    let difficulty = DIFFICULTY[localStorage.getItem('br_difficulty')] ? localStorage.getItem('br_difficulty') : DEFAULT_DIFFICULTY;
    const diffPicker = () => `
          <label class="lobby-label">difficulty</label>
          <div class="diff-row">${DIFFICULTY_ORDER.map((k) =>
            `<button type="button" data-d="${k}" class="${k === difficulty ? 'on' : ''}">${DIFFICULTY[k].label}</button>`).join('')}</div>
          <p class="diff-blurb ${difficulty}">${esc(DIFFICULTY[difficulty].blurb)}</p>`;
    function wireDiffPicker() {
      container.querySelectorAll('.diff-row button').forEach((b) => {
        b.onclick = () => {
          difficulty = b.dataset.d;
          localStorage.setItem('br_difficulty', difficulty);
          container.querySelectorAll('.diff-row button').forEach((x) => x.classList.toggle('on', x === b));
          const bl = $('.diff-blurb'); bl.textContent = DIFFICULTY[difficulty].blurb; bl.className = `diff-blurb ${difficulty}`;
          if (net.mode === 'host') net.setDifficulty(difficulty);
        };
      });
    }

    // ---------- views ----------
    function showMenu(error = '', info = '') {
      container.innerHTML = `
        <div class="panel lobby-panel">
          <h1>BACK GOON</h1>
          <p>One phone. 5 %. Charge it at the outlets, then find the exit.<br>
          The fuller the battery, the angrier <i>they</i> get.</p>
          <label class="lobby-label" for="lobbyName">your name</label>
          <input id="lobbyName" maxlength="14" placeholder="your name" autocomplete="off" value="${esc(savedName())}">
          ${diffPicker()}
          <div class="lobby-row">
            <button id="lobbyHost">Host game</button>
            <button id="lobbySolo" class="secondary">Play solo</button>
          </div>
          <div class="lobby-divider"><span>or join a friend</span></div>
          <div class="lobby-row">
            <input id="lobbyCode" class="code-input" maxlength="40" placeholder="CODE" autocomplete="off" value="${urlCode || ''}">
            <button id="lobbyJoin">Join</button>
          </div>
          <p class="lobby-status ${error ? 'error' : ''}">${esc(error || info)}</p>
          <p class="lobby-help">${HELP}</p>
        </div>`;
      wireDiffPicker();
      $('#lobbyHost').onclick = doHost;
      $('#lobbySolo').onclick = doSolo;
      $('#lobbyJoin').onclick = doJoin;
      $('#lobbyCode').onkeydown = (e) => { if (e.key === 'Enter') doJoin(); };
      $('#lobbyName').onkeydown = (e) => { if (e.key === 'Enter') (normalizeRoomCode($('#lobbyCode').value) ? doJoin : doHost)(); };
      (urlCode && !savedName() ? $('#lobbyName') : urlCode ? $('#lobbyJoin') : $('#lobbyName')).focus();
    }

    function setStatus(text, isError = false) {
      const el = $('.lobby-status');
      if (el) { el.textContent = text; el.classList.toggle('error', isError); }
    }

    function setBusy(b, text = '') {
      busy = b;
      container.querySelectorAll('button').forEach((x) => { x.disabled = b; });
      if (text) setStatus(text);
    }

    function readName() {
      const name = cleanName($('#lobbyName')?.value || savedName());
      localStorage.setItem('br_name', name);
      return name;
    }

    function showRoom() {
      const link = `${location.origin}${location.pathname}?room=${net.roomCode}`;
      container.innerHTML = `
        <div class="panel lobby-panel">
          <h1>BACK GOON</h1>
          <div class="room-code-label">room code</div>
          <div class="room-code">${net.roomCode}</div>
          <div class="lobby-row invite">
            <input id="lobbyLink" readonly value="${esc(link)}">
            <button id="lobbyCopy" class="secondary">Copy link</button>
          </div>
          <ul class="player-list"></ul>
          ${net.mode === 'host' ? diffPicker() : '<p class="diff-show"></p>'}
          <p class="lobby-status"></p>
          ${net.mode === 'host' ? '<button id="lobbyStart">Start game</button>' : ''}
          <button id="lobbyLeave" class="secondary">Leave</button>
          <p class="lobby-help">${HELP}</p>
        </div>`;
      $('#lobbyLink').onfocus = (e) => e.target.select();
      $('#lobbyCopy').onclick = async () => {
        try { await navigator.clipboard.writeText(link); }
        catch { $('#lobbyLink').select(); document.execCommand('copy'); }
        $('#lobbyCopy').textContent = 'Copied!';
        setTimeout(() => { const b = $('#lobbyCopy'); if (b) b.textContent = 'Copy link'; }, 1500);
      };
      $('#lobbyLeave').onclick = async () => { await net.leave(); clearRoomFromUrl(); showMenu(); };
      if (net.mode === 'host') { $('#lobbyStart').onclick = doStart; wireDiffPicker(); }
      renderPlayers(net.players);
    }

    function renderPlayers(players) {
      lastPlayers = players.slice();
      const ul = $('.player-list');
      if (!ul) return;
      let html = '';
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const p = players[i];
        if (p) {
          const tags = [p.id === net.hostId ? 'host' : '', p.id === net.localId ? 'you' : ''].filter(Boolean).join(', ');
          html += `<li><span class="swatch" style="background:${hex(PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length])}"></span>
            ${esc(p.name)}${tags ? ` <small>(${tags})</small>` : ''}</li>`;
        } else {
          html += `<li class="empty"><span class="swatch"></span>waiting…</li>`;
        }
      }
      ul.innerHTML = html;
      const ds = $('.diff-show');
      if (ds) {
        const d = getDifficulty(net.difficulty);
        ds.innerHTML = `difficulty: <b class="${d.key}">${esc(d.label)}</b> <small>(the host picks)</small>`;
      }
      const n = players.length;
      if (net.mode === 'host') {
        setStatus(n === 1 ? 'Send the code or link to your friends. You can also start alone.'
          : `${n}/${MAX_PLAYERS} players. Start when everyone is in.`);
        const b = $('#lobbyStart'); if (b) b.textContent = `Start game (${n}/${MAX_PLAYERS})`;
      } else {
        setStatus(`${n}/${MAX_PLAYERS} players. Waiting for the host to start…`);
      }
    }

    // ---------- actions ----------
    async function doHost() {
      if (busy) return;
      const name = readName();
      setBusy(true, 'Opening a room…');
      try { await net.host(name); net.setDifficulty(difficulty); showRoom(); }
      catch (e) { console.error(e); showMenu(e.message || String(e)); }
      finally { busy = false; }
    }

    async function doJoin() {
      if (busy) return;
      const code = normalizeRoomCode($('#lobbyCode')?.value);
      if (!code) { setStatus('Type the 4-letter room code your friend sent you.', true); $('#lobbyCode')?.focus(); return; }
      const name = readName();
      setBusy(true, `Joining room ${code}…`);
      try { await net.join(code, name); showRoom(); }
      catch (e) { console.error(e); showMenu(e.message || String(e)); }
      finally { busy = false; }
    }

    function doSolo() {
      if (busy) return;
      const name = readName();
      net.leave();
      net.setName(name);
      net.setDifficulty(difficulty);
      finish(net.start());
    }

    function doStart() {
      if (busy || net.mode !== 'host') return;
      finish(net.start());
    }

    function finish(result) {
      inGame = true;
      container.style.display = 'none';
      container.innerHTML = '';
      resolve(result);
    }

    // ---------- network events ----------
    net.listen('lobby', (players) => { if (!inGame) renderPlayers(players); });
    net.listen('start', (result) => { if (!inGame && net.mode === 'client') finish(result); });
    net.listen('peerLeft', (id) => {
      if (!inGame || id === net.hostId) return;
      const p = lastPlayers.find((x) => x.id === id);
      toast(`${p ? p.name : 'A player'} disconnected.`);
    });
    net.listen('hostLeft', ({ why }) => {
      if (!inGame) {
        clearRoomFromUrl();
        showMenu(why === 'left' ? 'The host closed the room.' : 'Lost the connection to the host.');
        return;
      }
      hostLeftOverlay(why);
    });

    showMenu();
    // Invite link with a saved name: join straight away.
    if (urlCode && savedName()) doJoin();
  });
}

function clearRoomFromUrl() {
  if (location.search.includes('room=')) history.replaceState(null, '', location.pathname);
}

function hostLeftOverlay(why) {
  document.exitPointerLock?.();
  const el = document.createElement('div');
  el.className = 'net-overlay';
  el.innerHTML = `<div class="panel lobby-panel">
      <h1>${why === 'left' ? 'THE HOST LEFT' : 'CONNECTION LOST'}</h1>
      <p>${why === 'left' ? 'The host closed the game, so it cannot continue.'
        : 'Nothing has arrived from the host for a while. Their internet may have dropped, or they closed the tab.'}
      <br>Someone needs to host a new room.</p>
      <button>Back to menu</button>
    </div>`;
  el.querySelector('button').onclick = () => { location.href = location.pathname; };
  document.body.appendChild(el);
}

let toastEl = null, toastTimer = 0;
function toast(text) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'net-toast'; document.body.appendChild(toastEl); }
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 4000);
}
