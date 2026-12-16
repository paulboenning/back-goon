# Putting Back Goon online

## Short version (for us)

**Live link:** https://paulboenning.github.io/back-goon/ (public GitHub repo `paulboenning/back-goon`,
served by GitHub Pages). Tested 2026-12-16: Host, Join with the invite link, and Start all work on the live site.

**Updating the online game** (after the game changes, and only when it works locally):
ask Claude to "push the game update", or run this in the game folder yourself:
```bash
git add -A && git commit -m "update" && git push
```
About a minute later the new version is live. **Everyone has to refresh the page** after an
update, because old and new versions can't play together.

**Game night checklist**
- **Who hosts:** the person with the best internet, ideally plugged in with a cable, on a laptop
  or desktop (not a phone hotspot).
- The host opens the link, types a name, clicks **Host game**, then **Copy link** and pastes it in
  the group chat. Friends click it, or type the 4-letter code under **Join**. Max 5 players.
- The host presses **Start game** once everyone is in the list. Nobody can join after that.
- **Host: keep the game tab in front** the whole time. If the host switches tabs or minimises the
  window, the game freezes for everyone. If the host closes the tab, the game is over for everyone.
- Use Chrome, Edge or Firefox on a computer. Headphones are recommended.
- **Friend can't connect?**
  - "No game found": wrong code, or the host refreshed (that makes a new code). Copy the link again.
  - "Could not connect to the host": their network blocks direct connections (common on phone
    hotspots and some providers). Try different Wi-Fi, or let someone else host. If it keeps
    happening, set up a free TURN relay (section 4, point 3 below).
  - "Could not reach the matchmaking server": the free matchmaking service is down or blocked
    (school or work networks). Wait a few minutes, or try from a home network.

## Networking choice: PeerJS (WebRTC), no server of our own

The whole game is a static website. When someone clicks **Host game**, their browser
becomes the game server. It registers a 4-letter room code on the free public
[PeerJS](https://github.com/peers/peerjs) broker, and friends' browsers connect straight to it
over WebRTC data channels. Nobody runs or pays for a server.

Options compared (GitHub, December 2026):

| option | what you host | home-NAT reliability | notes |
|---|---|---|---|
| **PeerJS 1.5.5** (peers/peerjs, 13.5k★, MIT) | nothing (static site) | STUN plus **free TURN relay built in** (`turn.peerjs.com`) as a fallback | "Connect to peer id X" is exactly our star topology: room code = host's peer id. Releases have slowed (last one June 2025) but the library is stable and the public broker is still up. |
| Trystero 0.27 (dmotz/trystero, 2.9k★, very active) | nothing | STUN only by default; **you must bring your own TURN** | Signalling over public Nostr/MQTT/torrent relays: zero config, but joining is slower and less predictable. Built for full-mesh rooms, which we don't need. |
| Tiny Node `ws` relay (websockets/ws) | a server, always on | 100 % (plain HTTPS/WSS) | Most reliable, but someone has to deploy and maintain it. Free tiers either sleep (cold starts) or need a Cloudflare Durable Objects setup. Too much for "friends, not server admins". |
| Colyseus / geckos.io / PartyKit | a server | 100 % / UDP / 100 % | Full frameworks with server rooms. Overkill for 5 players and a host-authoritative game that already exists. |

**Why PeerJS:** zero install and zero hosting beyond a static page, and a free TURN fallback
for the roughly 1 in 10 home connections where direct WebRTC fails. Over a direct connection
latency is the raw ping between the host and each friend. If the free services ever let us
down, you can swap in your own TURN server or PeerServer by editing `src/net/config.js`,
without changing any code (see "Can't connect" below).

---

## 1. Put the game online (free, ~5 minutes, done once by one person)

WebRTC and "copy link" need **https**. All three options below give you https for free.

### Option A: GitHub Pages (recommended)
1. Create a new **public** repository on github.com (for example `backrooms`).
2. Upload this folder to it (`index.html`, `style.css`, `src/`; `CONTRACT.md` and `DEPLOY.md` can come along).
   - With git: `git init && git add . && git commit -m game && git branch -M main && git remote add origin https://github.com/YOU/backrooms.git && git push -u origin main`
   - Or without git: on the repo page use **Add file → Upload files** and drag the files in.
3. Open the repo's **Settings → Pages**. Under *Build and deployment*, set Source to **Deploy from a branch**, Branch to **main**, folder **/ (root)**, then **Save**.
4. After about a minute the game is live at `https://YOU.github.io/backrooms/`.

To update later, push again (or upload the changed files). Pages redeploys on its own.

### Option B: Netlify Drop (no account needed to try, no git)
Go to <https://app.netlify.com/drop> and drag this whole folder onto the page. You get an
`https://something.netlify.app` link straight away. Sign up (free) to keep it for good, and
drag the folder again to update.

### Option C: Cloudflare Pages
Dashboard → Workers & Pages → Create → Pages → **Upload assets**, then drag in the folder.

There is no build step, no `npm install` and no server to run in any of these.

## 2. Play

1. The **host** (the person with the best internet, ideally on a cable rather than Wi-Fi)
   opens the site, types a name and clicks **Host game**. They get a code like `KXPT`.
2. The host clicks **Copy link** and pastes it in the group chat (`…/?room=KXPT`).
3. Friends open the link. The first time they type a name; after that the link joins
   straight away. Anyone can also type the code into **Join** instead.
4. When everyone is in the list (max 5), the host presses **Start game**.

Things everyone should know:
- **The host is the game.** If the host closes the tab or loses internet, the game ends for
  everyone ("THE HOST LEFT"). Someone hosts a new room.
- **Host: keep the game tab in front.** Browsers pause the animation loop of a hidden or
  minimised tab, which freezes the game for everyone until the host comes back.
- If a friend drops out, the game carries on. They show as disconnected within a few
  seconds, and if they had the phone, it drops. They can't rejoin a game that is already
  running; the host has to start a new room.
- Once the host presses Start, the room is locked to the players in the list.
- Anyone who has the code can join while the lobby is open, so share it only with your group.
- After an update, everyone should refresh. If versions don't match, joining shows a clear
  "refresh the page" message instead of a broken game.
- **Play solo** needs no internet beyond loading the page.

## 3. Test locally

```bash
python3 -m http.server 8084
```
Open <http://localhost:8084/>, click **Host game**, then open a second tab at
`http://127.0.0.1:8084/?room=CODE`. Using a different hostname gives that tab its own saved
name. Both tabs still use the public PeerJS broker to find each other, so you need internet.

Testing tips:
- Background tabs pause their game loop. Keep the **host** tab in front, otherwise the client
  never gets snapshots.
- `window.__game.net` has `mode`, `localId`, `hostId`, `players` and `stats` (message counts).
  `window.__game.snap` is the latest snapshot. On a client, `window.__game.body.pos.x += 2`
  moves you, and the host's snapshot shows it a moment later.
- To test across two computers, use the deployed https site. Plain `http://192.168.x.x`
  mostly works too, but the clipboard button falls back to "select the text" there.

## 4. Can't connect?

The error messages say what went wrong. Try these in order:
1. **"No game found with code …"**: the code is wrong, or the host's lobby tab was closed or
   refreshed (a refresh makes a new code).
2. **"Could not reach the matchmaking server"**: `0.peerjs.com` is down or blocked (some
   school or work networks block it). Wait and retry, or run your own broker (step 4 below).
3. **"Could not connect to the host"** (after about 20 s): the two networks can't reach each
   other directly, and the free PeerJS TURN relay didn't help either. This is common on
   mobile hotspots and some ISPs that use CGNAT. Fix: add your own TURN server.
   - Create a free account at a TURN provider (for example Metered's "Open Relay" free tier),
     copy the TURN URLs, username and credential it gives you, and put them in
     `src/net/config.js` → `iceServers`. Keep a STUN entry too. Everyone has to load the
     updated site.
4. **Run your own broker** (only if 0.peerjs.com is unreliable): deploy
   [peers/peerjs-server](https://github.com/peers/peerjs-server), for example `npx peer --port 9000`
   on any always-on box or on a free Node host. Then set
   `peerOptions: { host: 'your-host', port: 443, path: '/', secure: true }` in `src/net/config.js`.

## How the networking works (for developers)

- `src/net/Net.js`: transport. Host-authoritative star: one reliable, ordered WebRTC data
  channel per client to the host, with JSON strings (serialised once per broadcast).
  `snap` and `state` messages are skipped when a channel's buffer backs up past 256 KB, so a
  slow friend doesn't add lag for everyone. Every second both sides send a `$ping`; after
  12 s of silence the other side counts as gone, and closing a tab sends `$bye` right away.
- `src/net/config.js`: broker, TURN, timeouts and the protocol version (bump `protocol` when
  the message format changes).
- `src/ui/Lobby.js` + `src/ui/lobby.css`: lobby screen, plus the "host left" overlay and
  the "X disconnected" toast shown during play.
- PeerJS is loaded from jsDelivr only when someone hosts or joins (version pinned to 1.5.5).
