// The groups and their order are part of the game runtime contract.
export const groups = [
  {
    "open": "<script id=\"terrainsrc\" type=\"text/plain\">",
    "files": [
      "terrain.js.txt"
    ]
  },
  {
    "open": "<script>",
    "files": [
      "shaders.js.txt"
    ]
  },
  {
    "open": "<script>",
    "files": [
      "assets/forge-models-prefix.js.txt",
      "assets/forge-models.json",
      "assets/forge-models-suffix.js.txt"
    ]
  },
  {
    "open": "<script>",
    "files": [
      "game/01-engine-renderer-camera.js.txt",
      "game/02-world-factions-vegetation-harbours.js.txt",
      "game/03-world-meshes-towns.js.txt",
      "game/04-career-contracts.js.txt",
      "game/05-menus-hud-saves.js.txt",
      "game/06-pilot-profile-account.js.txt",
      "game/07-roads-effects.js.txt",
      "game/08-units.js.txt",
      "game/09-player-vehicle-controls.js.txt",
      "game/10-vehicle-builder.js.txt",
      "game/11-collisions-garage.js.txt",
      "game/12-ship-models-hulls.js.txt",
      "game/13-carriers-ship-models.js.txt",
      "game/14-constant-war.js.txt",
      "game/15-tank-models.js.txt",
      "game/16-forge-meshes.js.txt",
      "game/17-hostile-ships-moving-parts.js.txt",
      "game/18-aircraft-models.js.txt",
      "game/19-weapons.js.txt",
      "game/20-physics-decals.js.txt",
      "game/21-world-memory-wildlife-woods.js.txt",
      "game/22-combat-ai-territories.js.txt",
      "game/23-world-war.js.txt",
      "game/24-sea-lanes-gunnery.js.txt",
      "game/25-front-lines-support.js.txt",
      "game/26-shared-war.js.txt",
      "game/27-live-room-war-room.js.txt",
      "game/28-ai-deployment.js.txt",
      "game/29-salvage-service-tree.js.txt",
      "game/30-service-tree-ui-upgrades.js.txt",
      "game/31-touch-performance.js.txt",
      "game/32-frame-loop.js.txt"
    ]
  }
];
export const startMarker = "<!-- IRON_TIDE_SOURCES_START -->";
export const endMarker = "<!-- IRON_TIDE_SOURCES_END -->";

export async function loadIronTideScripts(read) {
  return Promise.all(groups.map(async group => ({open: group.open, code: (await Promise.all(group.files.map(read))).join("")})));
}

export async function assembleIronTide(shell, read) {
  const start = shell.indexOf(startMarker), end = shell.indexOf(endMarker);
  if (start < 0 || end < start) throw new Error("Iron Tide source markers missing");
  const scripts = await loadIronTideScripts(read);
  return shell.slice(0, start) + scripts.map(s => s.open + s.code + "</script>").join("\n") + shell.slice(end + endMarker.length);
}
