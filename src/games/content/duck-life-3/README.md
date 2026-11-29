Duck Life 3: Evolution by Wix Games. Original embeddable SWF downloaded from Kongregate's Games for Your Site catalog, which allows redistribution without modifying the game. Original sponsor and creator credits are retained. Ruffle 0.8.0 is vendored from npm @ruffle-rs/ruffle; its license files are in ruffle/. The HTML wrapper is Bored-specific. The SWF is unchanged and no decompiled source is distributed. Source: https://external.kongregate-games.com/gamez/0011/2133/live/embeddable_112133.swf

## Hosting permission and attribution

On November 29, 2026, Simon confirmed by email that the original Flash games may be hosted without a paid license, requested credit and a link to https://www.ducklife.games/, and stated that native HTML versions require a license. The original correspondence is retained separately by the site maintainer. This permission is not a general open-source license or a grant for native HTML ports; commercial use was not specifically addressed. The game wrapper displays creator credit and the requested official link.

## Local saves

Ruffle stores the original game's Flash SharedObjects in the browser's localStorage. Keep the deployed SWF path (`games/content/duck-life-3/game.swf`) and site origin stable to retain save keys across updates, reopening and reloads. The wrapper checks whether localStorage is writable and warns players if it is blocked. No server, account, or Bored cloud save is needed. Saves are browser/profile- and storage-partition-specific and can be lost when site data is cleared. The original SWF controls when it saves.
