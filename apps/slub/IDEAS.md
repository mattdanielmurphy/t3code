# Slub Code ideas

## 2026-11-29 · Self-update, with the backend split from the frontend (like Muzak)

**Idea (Matt):** Slub Code should update itself whenever it safely can, and the backend should be separate from the frontend so we can ship more often, the way Muzak's player keeps running while its app updates.

**Take:** Strong, and cheaper than it sounds, because upstream already built half of it. T3 Code can run its server as a launchd service with a launcher that stages, trial-boots and rolls back server updates (docs/internals/07_server-updates.md), and the desktop app can connect to a server it doesn't own. So the plan is:

- Run Slub's server as that background service; the Electron app becomes a thin window onto it.
- Frontend-only changes (most Slub overrides, like the sidebar cards) ship by swapping the web bundle the server serves, no restart, agents keep working.
- Backend changes go through the launcher's staged update, held while any thread is mid-turn (like Muzak's "music playing" check).
- A launchd tick reuses hud-kit `selfupdate/selfupdate.sh`: build origin/slub, then swap when idle.

Risks: the server serving a swappable web folder is an upstream change (needs an override); the launcher protocol must stay compatible across upstream upgrades. Size: a few sessions.

**Update (2026-11-29, after reading the code):** the launchd-service split is dropped for now. The desktop app refuses to start while a service owns its data folder, so using upstream's launcher would mean pairing the Mac with itself as a remote environment, a large change in upstream's most complex area. Two lanes instead:

- **Web lane, done:** `bun run ship-web` swaps the web bundle in `~/.slub/web/current`; windows reload, agents keep running. A compatibility key keeps web bundles on the app they were built for. See README "Ship web changes without a restart".
- **Next:** a launchd tick that runs the web lane from origin/slub by itself.
- **Then, app lane:** hud-kit `selfupdate.sh` builds and swaps the whole app, only while no thread is mid-turn (`su_busy`), and rolls back if the new app doesn't come up.
