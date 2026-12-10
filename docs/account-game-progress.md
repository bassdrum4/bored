# Game progress across browsers

Signed-in accounts carry Bored's own saves, resume points, unlocks and records through the existing account storage. Keep a local copy so the games still work when the account service is unavailable. Guests stay local, and an account can only read or write its own rows. A game must save before any progress can be synced; this does not turn every live arcade round into a resumable game.

When adding a game, check its saved keys against `src/hub/player-storage.js` and exercise the actual hub launcher in a clean browser context. Put new keys under an explicit game prefix or register exact legacy keys. Register only game progress, never login credentials, session identifiers or browser-only state. Legacy names are mapped to Bored-prefixed account rows without renaming their local data.

The emulator carries battery saves, not imported cartridge files. Import the same cartridge on the second browser to use its matching save. Third-party embeds and compiled runtimes that keep data in their own browser stores cannot use this layer without a game-specific integration.

A browser with no record of syncing a key can create it on the account, but cannot replace an existing account copy. Conflicting offline saves with no common baseline stay separate unless the game has a safe reconciliation rule. Bo’s Kingdom applies settings changed during a late restore without resetting stars or upgrades.
