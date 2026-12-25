# Turrets

What a turret does for a player is in the `README.md`. This page has what holds it together, and what breaks without a sound when it is changed.

## The parts

- `entity/Turret.ts`: `TurretEntity` (`hellwave_turret`) is the solid base with the health, and does all of the thinking. `TurretGunEntity` (`hellwave_turret_gun`) is
  the part that turns; it only looks and sounds. `TurretSpike` (`hellwave_turret_spike`) is the nail. All numbers to tune are in `turretRules`.
- `helper/TurretConstruction.ts`: what the key does. It builds, sells, and has every reason to refuse with its text.
- `helper/TurretPlacement.ts`: where a turret goes for a player at a place who looks somewhere. It asks nothing but the map, through a function that draws lines, and knows neither
  engine nor entities, so that the preview on the client uses it too.
- `client/TurretPreview.ts`: the key (`+hw_turret`), the see-through turret and the line below the crosshair.
- `HellwavePlayer.receiveTurretOrder()` takes what the client sends for the key: the command `turret` (`TURRET_COMMAND`) with a `turretOrder`, which comes in through `ServerGameAPI.ClientCommand`. `preview` starts the preview and
  `stop` ends it at once. `build`, `sell` and `use` carry a pose and wait for `playerPostThink`, where they run first, because the dead and spectators get an answer as well. Impulse 21 is still there for a bind without a preview: it is a `use` from where the player is.
- `GameManager` counts a kill by a turret as a frag of its builder, without the money.

- `client/entity/TurretGun.ts`: the flash and the light at the muzzle for every shot. id1's `MuzzleFlashes` counts the shots, as it does for players.
- `client/entity/Turret.ts`: how much a damaged turret smokes, and its flames, made from its health.
- `client/entity/Smoke.ts`: the smoke itself. `prop_smoke`, the smoke for maps, uses it too.
- `client/TurretLabel.ts`: the bar and the name above a turret.

## The model

A Super Nailgun on a tripod. `progs/src/build-turret.py` of the game's data makes it from LibreQuake's `g_nail2`, and `build-models.sh` there exports it:

| Model | What it is | Origin |
| - | - | - |
| `progs/turret_base.iqm` | tripod and ammo box, does not turn | the one of `TurretEntity`, 24 above the floor |
| `progs/turret_gun.iqm` | gun and mount, `tag_flash` at the muzzle, the sequences `idle` and `fire` | where it turns, 16 above the one of the base (`GUN_HEIGHT`) |
| `progs/turret_ghost.iqm`, `progs/turret_ghost_blocked.iqm` | both in one, green and red | as the base |

- **The height of the gun is in two places**, `GUN_HEIGHT` here and `PIVOT_Z` in `build-turret.py`. When they differ, the gun of the ghost is not where the one of the turret will be.
- **The gun fits into the box of the turret when it is level**, its muzzle is half a unit outside. The box can be one unit from a wall, so a longer gun would stick into it.
- **The gun needs a `nextthink`** (`TurretGunEntity.point`), although its think does nothing. The server tells the clients how long it is until the next think of an entity, and they spread a turn over that time. Without one the gun jumps by up to 18 degrees, ten times a second.
- **`angles` of the gun:** a positive pitch points up, as for every model, while `angleVectors()` counts it as down. `_shoot()` turns the sign around.
- **`fire` is a whole turn of the barrels.** The client blends the last frame of a loop into the first, so a quarter turn, which looks the same, would jerk backward once in every round.
- **The ghosts are drawn with `EF_FULLBRIGHT`**, to be seen in dark places. The models have to be precached by the server (`TurretEntity._precache`), although only the client uses them.

## The preview

- **Where the ghost stands is worked out by the client**, every frame, with `findTurretPlace`, the function the server builds with. So it follows the view without a delay. Give the server a
  rule of its own for the place, and the turret no longer stands where the ghost was. The ghost has the base and the gun in one model, with the same origin as the turret.
- **The order says where the player stood and looked when the ghost was drawn** (`PlayerPose`), and the server builds for that pose. The player on the server is somewhere else at that moment, up to 32 units
  when running: that is how far the turret used to be from the ghost. Every rule about the place takes the pose, never `player.origin`.
- **A pose can be anything**, it comes from a client. `parsePose` takes nothing but five finite numbers, and `TurretConstruction` believes it only within 128 units of the player and with no wall in between.
- **The place comes from the map alone**, on both sides (`TraceStaticWorldLine` on the server, `Traceline` on the client). A client does not trace doors and lifts, so the server must not let them move the place either. It checks for them afterwards and refuses.
- **At a wall the turret comes closer** instead of being refused, down to 2 units between it and the player. The boxes do not turn with the view, so that is 34 units from middle to middle along an axis and 48 diagonally. With a unit to the wall, a player
  who faces it squarely needs 51 units. Only a wall pulls it: at a ledge or a step it is refused.
- **The lines to the floor start under the box, not at the wall.** A line down that starts on the very surface of a wall runs inside of it and finds no floor. On `hw_doom` that refused two of five good places in front of a wall as uneven ground.
- **A turret is not solid while somebody stands in it** (`TurretEntity._becomeSolid`). Its builder may have run on into the place while the order was on its way, and would be stuck. It becomes solid as soon as nobody is in it.
  It opens again for a player who appears inside (`_releasePlayer`): turrets stay from round to round and may stand where players start, and where the shop puts them when it closes. So nothing keeps them away from there.
- **Whether it may stand there is said by the server.** While the key is held it asks `TurretConstruction.foresee()` ten times a second and puts the answer into the clientdata: `turret_preview` (what
  letting go would do) and `turret_preview_text` (the line for the player, the same text a refusal has). The color of the line can be a moment late, the place is not.
- **Letting go does what the screen shows**: `build` over a ghost, `sell` when the line offers a sale, `stop` over a place that shows red, also when the server has not looked yet at a better place the player has just turned to. A tap is over before there is an answer
  and leaves it to the server (`use`). The server checks everything again: a place that was good a moment ago can still be refused, with the reason and at no cost.
- **`TurretPreview.update()` runs from `updateRefDef`.** Earlier in the frame the place of the player is the one of the last frame, and the ghost would trail the view.
- **The engine runs `-hw_turret` more than once,** for `x` and for `X`, and also while a menu is open. Only a running preview reacts, and an open menu ends it.

## Repairs, smoke and the label

- **Repairs come in as damage.** The axe hurts what it hits, and `TurretDamageHandler` turns that into `TurretEntity.repair()`. It asks for the axe in the hand *and* for the player as the inflictor: a rocket that arrives
  when the axe is already out has another inflictor, and does its damage. Every other hit by a player hurts the turret, whoever built it.
- **`repairPrice` must not be below `price * saleShare / health`** (both are Q5 for a point now). Below that, repairing a turret and then selling it makes money. A test holds them together.
- **The clients get two fields**, `health` and `builder_slot` (`clientEntityFields`). `builder_slot` is asked from `builder` each time, so it is 0 as soon as the builder has left. A stored number would make whoever takes
  the slot next the owner. The client reads the name from the scoreboard.
- **The smoke goes by the time**, not by the frames: `SmokeEmitter` collects parts of a puff until there is a whole one. The thickness has no steps, so that every repair shows.
- **The smoke is made of sprites**, not of particles as the trail of a grenade: a particle is a dot, and a plume of them could not be seen from ten steps away. A puff is an entity of the client alone, for less than two seconds. It grows
  and thins out in its picture (`gfx/turret/smoke.png`). The picture is light gray and shaded by the map: a darker one was lost in front of the walls. At the thickest there are about 16 for a turret.
- **The flames watch the turret, not the other way around.** Each asks in its `think()` whether its parent is still a turret that burns, and removes itself. So nothing is left when the turret is sold, repaired, removed, or its number goes to something else.
- **The label needs a clear line** from the eye through the map to the gun. A label that a nearer one covers is left out. `WorldToScreen` has no answer for a point outside the screen, so for a player who looks down the label
  is looked for further down on the turret.
- **While the key is held over your own turret, the label shows the line about the sale** (`TurretPreview.saleCaption`). Without a label the preview draws it below the crosshair, like every other line.

Both pictures are made by `gfx/turret/make_effects.py` in the game's data.

## Rules that are easy to break

- **A wreck stays for ten seconds.** A monster goes back to the player it was after when it sees that its enemy has no health left. When the enemy is just gone, the monster may stand still
  for good, and the round does not end. So never call `remove()` on a turret that somebody may be fighting, use `sell()` or damage. A wreck is not solid and does not count for the limit.
- **The builder is not the `owner`.** Players walk through what they own, and their own traces go through it as well. Nails do have the turret as `owner`, that is how the income finds it.
- **A monster is held back from changing its enemy** (`TurretEntity.provokes`). Every new enemy starts the run animation of a monster over. With a nail every 0.2 seconds, two turrets, or a turret and
  a player, would take turns as its enemy and it would never attack: a shambler did no damage at all. So a nail does not draw a monster away from a turret it can see, nor from an enemy it has had for less than three seconds.
- **A monster that is held up attacks the turret** (`_provokeHeldUpMonsters`). The navigation mesh does not know of turrets, so one in a corridor would be a wall that nothing attacks. Only a monster within 80 units that
  does not see its enemy is held up, and only with a clear line to the turret, so not one on the other side of a wall.
- **It is not a `BaseMonster`.** It would count for the round, pay Q100 and go when the round ends. Monsters fight it because of `isCombatTarget()`, see its JSDoc in id1's `BaseEntity`.
- **Never answer with `BUY_MESSAGE`.** The purchase queue of the client counts those. `HellwavePlayer.showMessage()` is for everything else.
- **One think does it all.** Every think after the first that is overdue in the same frame is dropped unless it is required, so aiming, looking for targets and paying share the one that comes ten times a second.
  It is stored as source text in savegames and can name nothing but `this`.
- **The movement of monsters is measured, not read.** Their movement code sets no `velocity`, so `_leadTarget` compares where the target was with where it is.
- **Income is paid in whole Q once a second.** Each payment is a reliable message. Fractions wait for the next one, and the rest is paid when the turret ends. What is left below Q1 then is lost.

## Good to know

- A teleporter kills what stands at its destination, turrets too: whoever arrives next destroys one that was built there.
- The gun reaches 45 degrees up and down, and a monster beyond that is no target.
- `func_spawnzone_monsters` that are not active yet when a turret is built do not keep it away.
- A turret whose builder has left stays, fights on, pays nobody and cannot be sold.
