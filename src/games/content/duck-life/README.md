# Duck Life launcher

One launcher for the Flash Duck Life series, played here through self-hosted
[Ruffle](https://ruffle.rs) 0.8.0 (`ruffle/`, MIT OR Apache-2.0, license files
beside it). The launcher lists Duck Life 1–5, remembers the last game you opened
(`bored.duck-life.progress`) and marks a game "Saved progress" on this device.

Each game writes a default SharedObject as it starts up, before anything has
been played, so the launcher only claims saved progress for a game whose save
changed while it was being played. That keeps the label honest: a game that has
only been opened shows "Played once" rather than offering progress it does not
have.

## Sources

Duck Life 3: Evolution came from Kongregate's Games for Your Site catalog, which
allows redistribution without modifying the game:
`https://external.kongregate-games.com/gamez/0011/2133/live/embeddable_112133.swf`.

Duck Life, Duck Life 2, Duck Life 4 and Duck Life 5: Treasure Hunt are the
original Wix Games SWFs preserved by the Internet Archive in the `all-duck-life`
item, unmodified.

On November 29, 2026, Simon (ducklife.games) confirmed by email that the original
Flash games may be hosted without a paid license, and asked for credit and a link
to https://www.ducklife.games/. The launcher footer carries both. That permission
is not an open-source license and does not cover native HTML ports. The original
sponsor and creator credits inside each SWF are retained; no decompiled source is
distributed.

## Local saves

Ruffle stores each game's Flash SharedObjects in the browser's localStorage,
keyed by the SWF's URL. Keep these addresses and the site origin stable to retain
save keys across updates: `duck-life/duck-life-1.swf`, `-2`, `-4`, `-5`, and
`duck-life-3/game.swf` for the third game. Duck Life 3's SWF deliberately stays in
the older `duck-life-3/` folder so saves made before the launcher existed keep
working.

The page checks whether localStorage is writable and warns players if it is
blocked. No server, account, or Bored cloud save is involved: saves are
browser/profile- and storage-partition-specific, and the original SWF decides
when to write one.
