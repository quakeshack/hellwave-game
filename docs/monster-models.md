# Monster models

Hellwave's monsters are skeletal models (IQM), made from the LibreQuake sources: soldier, enforcer, dog, zombie, knight,
hell knight, scrag, ogre, shambler, vore, fiend and Chthon (the boss, which id1 traces as its posed triangles, `SOLID_MESH`).
Their heads and gibs stay MDL, and so does the spawn (`monster_tarbaby`): its scream, tentacles and swell before it bursts are
shape keys that bend it non-rigidly, which IQM cannot store.

## How it works

- Each monster has a Hellwave subclass in `entity/Monsters.ts` (Chthon in `entity/BossMonsters.ts`) with the id1 classname, registered in `GameAPI.ts`, so a map's
  `monster_*` and a wave's spawn both get it. It only sets `_modelDefault` to `progs/<model>.iqm`; id1 precaches and sets whatever
  that names.
- The IQM has the MDL's frames in the MDL's order, so id1's frame states (`_modelQC`'s `$frame` lines) drive it unchanged. The
  monster's size is id1's `_size`, not the model's.
- A test (`test/hellwave-entities.test.ts`) goes through every classname the wave table (`gameRoundMonsterMatrix` in
  `GameManager.ts`) can spawn, and the boss, and fails for one whose class still uses an MDL, the spawn excepted.
- A shot that hits a skeletal entity traced as triangles reports the joint it hit (`GameTrace.joint`), for damage by body part.
  Only Chthon is traced that way; the others are boxes (Phase 10c of the engine's `plans/skeletal-models.md`).

## Adding or rebuilding a monster model

The models are built by `data/hellwave/progs/src/build-models.sh` (Blender 5.x and the exporters of the `qs-tools` repository,
`blender/README.md`). A monster is one `monster` line: the model name, its `$frame` file in `qcsrc/monsters/`, the looping
animations, the tolerance of the check, then options of `export_iqm.py`. Each export is checked against LibreQuake's MDL of the
same monster by `check_mdl.py`, frame by frame, and the script stops when it is off: a frame range one frame off gives the right
frame count and plays every animation a pose late, which is easy to miss in the game. The line's comment says why a monster
needs more than the defaults.

Then add the subclass with `_modelDefault` and register it.

What the sources needed (2026-11-20, LibreQuake `c3494850`):

| Monster | What | Why |
|---|---|---|
| zombie, hell knight, ogre, Chthon | `--first-frame 1` | Their actions start a frame before the first `$frame`. |
| zombie | check `--mdl-frames 198` | LibreQuake's `zombie.mdl` carries 52 frames past its animations. |
| enforcer | `--allow-linear-skinning`, tolerance 2.5 | The rig uses dual quaternion skinning; linear blending moves vertices by up to 2.4 units in its death. |
| shambler | tolerance 2.0 | The Rigify rig has Bendy Bones: 613 joints, and vertices on two of them lose weight to the four-influence limit. |
| fiend | tolerance 1.5 | 39 vertices have more than four influences. |
| vore | `--translate 0,0,5.5`, check `--ignore-mdl-extras`, tolerance 7 | The source sits 5.5 units lower than the MDL (whose feet are on the hull's bottom, -24), lacks a small part of it, and its attack is another take. |
| Chthon | tolerance 2.5 | The MDL is 3.5 units from its own source. |

The enforcer's and the ogre's lights (palette colors 240 and up, unlit on an MDL) are in `<skin>_glow.png` (`--glow`).
