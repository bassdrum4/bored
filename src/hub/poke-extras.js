// The Poké games' wallet, their bridges and the Poké Center page: about a third
// of the hub's JavaScript, and none of it is needed to draw the arcade's first
// screen. main.js loads this chunk after that screen is painted, and before any
// game that asks for it opens (main.js: ensurePokeExtras).
//
// The hub owns the wallet, so every bridge here writes through `claims` and the
// hub's account sync, exactly as when this wiring lived in main.js.
import { gachaBridge, storedBuddy, storedLooks, setSkins, SKIN_DIR, mon } from './gacha.js';
import { tdBridge } from './td.js';
import { relicBridge } from './relic-song.js';
import { createRouletteBridge, rouletteWonOn, ROULETTE } from './roulette.js';
import { createMagmaBridge } from './magma.js';
import { tradesBridge } from './trades.js';
import { createPokeCenter } from './poke-center.js';

// `onWalletChange` runs after every write (the hub syncs and redraws the header).
// `onLoaded` runs once the page is ready to repaint.
export function mountPokeExtras({ claims, onChange, onLoaded, openGame, openCenter, flushState, readWallet, today, signIn }) {
  const gacha = gachaBridge({ onChange });
  window.__boredGacha = {
    ...gacha,
    claims,
    // Poké TD's links to the Poké Center's Collection and Quests tabs: the game
    // closes and the Center opens there.
    openCenter,
    // Tower defense: battles, rewards and missions (src/hub/td.js).
    td: tdBridge({ onChange }),
    relic: relicBridge({ onChange }),
    // The Collector's way to chips: today's net at Shotgun Roulette against its
    // cap, and a door to it.
    casino: {
      today: () => ({ net: rouletteWonOn(readWallet(), today()), cap: ROULETTE.dailyCap }),
      open: () => openGame('shotgun-roulette')
    },
    // Collector trades (src/hub/trades.js): the server decides each one; the wallet mirrors it.
    trades: tradesBridge({ flush: flushState, onChange })
  };
  // Pokédoku asks this for the look a player's line wears (normal, shiny or an SP skin).
  window.__boredLooks = storedLooks();
  // Shotgun Roulette and Magma Storm ask over postMessage; the wallet stays here.
  const roulette = createRouletteBridge({ onChange, claims });
  const magma = createMagmaBridge({ onChange, claims });
  const center = createPokeCenter({ openGame, signIn, claims, gacha: () => window.__boredGacha,
    onWalletChange: onChange });
  // SP skins are hand-made art listed in games/content/poke-gacha/sp/skins.json.
  // Until the list loads (or if it is empty) nothing rolls or sells SP.
  fetch('./' + SKIN_DIR + 'skins.json', { cache: 'no-store' })
    .then(response => response.ok ? response.json() : [])
    .then(list => { setSkins(list); onLoaded(); })
    .catch(() => onLoaded());
  return { center, roulette, magma, mon, storedBuddy, setSkins };
}
