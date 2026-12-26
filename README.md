# Hellwave Game Code

This is a mod I wrote to validate how easy it is to write a mod on top of the reimplementation of the Quake 1 game code in JavaScript.

## Concept

This mod is a PVE co-op game similiar to titles like Killing Floor. You have to defend yourself against a horde of enemies and each killed enemy will yield in-game money you can use to buy weapon upgrades between waves of enemies.

## Keys

The keys Hellwave adds to Quake's are in `client.cfg` of the game data. The loading screen explains them with the key each one is bound to at that moment, next to the ones to move, jump, attack and talk and a random tip ([client/LoadingTips.ts](client/LoadingTips.ts)), and "Customize controls" in the options changes them. A new one goes into all three: `client.cfg`, and the rows and cards in [client/KeyBindings.ts](client/KeyBindings.ts) and [client/LoadingScreen.ts](client/LoadingScreen.ts).

## Voice chat

Hold `g` (`+voip`) and talk. Who hears you depends on whether you are still in the fight, wherever you are on the map:

| | Heard by those who play | Heard by the dead and the spectators |
| - | - | - |
| You play | yes | yes |
| You are dead or a spectator | no | yes |

So those who are out hear everything, but cannot tell the others where the last monster hides. "Only spectators can hear you" on the screen says so while they talk. When the game is won or lost, everybody hears everybody until the next map.

- **Dead** counts from the moment you die, in the middle of a word if need be.
- **The host cannot change it:** `sv_voip_proximity` does nothing here. `sv_voip 0` switches voice chat off.
- **Who is talking** is listed at the right edge of the screen, and a red microphone at the left edge says that you are.
- **Settings** are in the options under "Voice chat". There is more in the engine's `docs/voice-chat.md`.

The rule is `getVoiceReach()` in [GameAPI.ts](GameAPI.ts). [client/HUD.ts](client/HUD.ts) repeats it for the line on the screen.

## Buy menu

Between two waves, while the clock runs, you can shop in a buy zone. The key bound to `hw_buymenu` opens the menu there and closes it again (so does Escape); the game goes on meanwhile.

The menu is a grid of nine cards. Buy with the keys `1` to `9`, a click, or the arrow keys and Enter. Keys can be typed as fast as you like: purchases are sent one after the other, also when the menu is closed again right away. Leaving the buy zone drops what has not been sent yet. The card of an item flashes green when it is bought.

- **Price in blue:** you can buy it.
- **Price in red, dimmed:** you don't have enough money. The line below the grid says how much is missing when the card is selected.
- **FULL:** you can't carry more of it.
- **OWNED:** you have the weapon already, buying it again refills its ammo.

What is sold, what it costs and what you get is in `buyMenuItems` in [entity/Player.ts](entity/Player.ts), where a card also gets its model from. The pages of the menu are in [client/menu](client/menu).

## Kill streaks

A kill pays Q100. Kills with at most three seconds between one and the next form a streak, and each of them pays Q10 more than the one before, up to Q200 from the eleventh on. An announcer calls every step, and below the crosshair you see the streak, what it has brought on top, and the time left for the next kill.

| Kills | Name | A kill pays |
| - | - | - |
| 1 | | Q100 |
| 2 | Double Kill | Q110 |
| 3 | Triple Kill | Q120 |
| 4 | Quadra Kill | Q130 |
| 5 | Pentamerous | Q140 |
| 6 | Semestral | Q150 |
| 7 | Septenary | Q160 |
| 8 | Octarchy | Q170 |
| 9 | Novenary | Q180 |
| 10 | Decennial | Q190 |
| 11 and more | Massacre | Q200 |

- **What counts:** the last hit, by hand. A turret's kill neither starts nor continues a streak, and neither does a monster that dies in lava.
- **What ends it:** three seconds without a kill, or killing a teammate. The money is yours with each kill, also when you die.
- **The others** read about it at 8 kills and at 11.
- The time is "Streak Seconds" on the New Game page, or `hw_streak_time` in the server's console: 0 to 10 seconds, 0 turns streaks off.

The rules are in [helper/KillStreaks.ts](helper/KillStreaks.ts).

## Turrets

A turret shoots nails at the nearest monster it can see. Hold `x` (`+hw_turret`) to see where it would stand, and let go to build it there, at any time, also in the middle of a wave. It costs Q5000 and needs three seconds before it shoots.

While you hold the key, a see-through turret stands on the floor ahead of you, with the price below the crosshair. It is green where it can be built. Where it cannot it is red, or not there at all, and the line says why; letting go does nothing then. In front of a wall it comes closer to you, as long as it fits between the two of you. To change your mind, look up steeply and let go. A quick tap builds at once.

- **How many:** two per player. The server changes that with `hw_turrets` (0 to 8, 0 turns turrets off).
- **What it earns:** a quarter of the damage it deals, so Q10 for 40 points, paid to its builder about once a second. A kill counts as a frag for the builder, but without the Q100 for a kill by hand.
- **What it takes:** 500 points of damage, from monsters and from players: whoever shoots it damages it, whether it is theirs or not. Its own nails hurt neither players nor turrets. It is solid. It does not shoot while a player is in the line of fire. Monsters turn on it when it hits them, or when it blocks their way.
- **Selling:** look at your own turret from close by and hold `x`: the line says what you get, letting go sells it. It pays half of the price, less when it is damaged: Q2500 for a sound one, Q1250 at half health. During the three seconds of the set-up you get everything back. In the first second it cannot be sold, so that a double press does not take it away.
- **Repairs:** hit it with the axe. Every hit gives back 25 points for Q125, the last one only what is missing. Everybody can repair every turret and pays for it, also while it is under attack. A destroyed one cannot be repaired.
- **How it is doing:** below three quarters of its health it smokes, more and more, and below a fifth it burns. Within 256 units a label above it shows a bar with the health and whose turret it is, for everybody.

It cannot be built without firm and roughly level ground (a step of 18 units is fine; a lift or a door is not), where a wall leaves no room for it, in a liquid, where something stands, near the places where monsters arrive, or in the shop. The game says which of these it is.

The numbers are in `turretRules` in [entity/Turret.ts](entity/Turret.ts), and the rules that are easy to break in [docs/turrets.md](docs/turrets.md).

## For mappers

Entities that Hellwave adds are described in a `QUAKED` comment above their class in [entity](entity). Your map editor reads
them from `entities.def` in the game data, which is made from these comments (`scripts/sync-entities-def.mts` of the engine).

**`prop_smoke`** lets smoke rise from a point, the same as from a damaged turret. A trigger that targets it switches it off and on. It has no sound.

| Key | Default | |
| - | - | - |
| `rate` | 5 | puffs a second, 20 at the most |
| `alpha` | 0.8 | how dense a puff is, 0 to 1 |
| `speed` | 24 | how fast it rises, in units a second. A puff lasts about 1.8 seconds, so it gets about 40 units high, and 100 with a speed of 60 |
| `spawnflags` | 0 | 1: starts switched off |

The smoke is lit by the map, so in a very dark place it can hardly be seen. A puff is about 40 units wide in the end.

## Monsters from Doom

`monster_doom_demon` is Doom's demon ("pinky"), drawn with Doom's own sprites in their 8 rotations and timed after
Doom's state table (`entity/DoomMonsters.ts`). Doom's art and sounds are id Software's and are not shipped here, so:

- **It is off by default.** `hw_doom_monsters 1` before the map starts makes the map load it; with 0 the map does not
  ask for its files, and a demon that is spawned anyway removes itself with a console warning. It is in no wave yet:
  it spawns through `SpawnEntity('monster_doom_demon', ...)`.
- **Its files are converted from a Doom WAD** into the game directory: `progs/doom/sarg.aseprite` with its settings
  file `progs/doom/sarg.aseprite.json`, and `sound/doom/sgtsit.wav`, `sgtatk.wav`, `dmpain.wav`, `sgtdth.wav`,
  `dmact.wav`. The sprite's sequences are, in this order, `idle`, `walk`, `attack`, `pain` (8 rotations each), `death`
  and `dead` (`DoomDemonSequence`), and its origin sits 24 units above the feet, where a Quake monster has it. The
  converter that writes them is planned in the engine's `plans/doom-style-sprite-rotations.md` (Phase 3).
