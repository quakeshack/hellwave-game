import Vector from '../../../shared/Vector.ts';

import type { ServerGameAPI } from '../GameAPI.ts';
import type BaseEntity from '../../id1/entity/BaseEntity.ts';
import { WalkMonster } from '../../id1/entity/monster/BaseMonster.ts';
import { QuakeEntityAI } from '../../id1/helper/AI.ts';
import { serializableObject } from '../../id1/helper/MiscHelpers.ts';

import { attn, channel, solid } from '../Defs.ts';

/**
 * The sequences of `progs/doom/sarg.aseprite`, in the order of its settings file: what the demon's `frame` selects.
 * The walking and fighting ones have Doom's 8 rotations, the engine picks the one the viewer sees.
 */
export enum DoomDemonSequence {
  idle = 0,
  walk = 1,
  attack = 2,
  pain = 3,
  death = 4,
  dead = 5,
}

/**
 * Doom's demon ("pinky"), a melee monster drawn with Doom's own sprites. Its numbers and its timing come from Doom's
 * `info.c` (`MT_SERGEANT`, the `S_SARG_*` states) and `p_enemy.c` (`A_SargAttack`). Doom thinks in tics of 1/35
 * second and this state machine in steps of 0.1 second, so every Doom state starts at the nearest step; the sprite
 * plays Doom's tic timing by itself, and a state only changes the sequence.
 *
 * The files are not shipped: they are converted from a Doom WAD into `progs/doom/` and `sound/doom/`, and the map
 * loads them only when `hw_doom_monsters` is 1.
 */
@serializableObject
export class HellwaveDoomDemonMonster extends WalkMonster {
  static classname = 'monster_doom_demon';
  static _health = 150;
  /** Doom's demon has a radius of 30 and is 56 high; Quake's large hull is the one that fits. */
  static _size: [Vector, Vector] = [new Vector(-32, -32, -24), new Vector(32, 32, 40)];
  static _modelDefault = 'progs/doom/sarg.aseprite';

  /** Quake's melee range (`range.RANGE_MELEE` starts below 120 units), which starts the attack. */
  static readonly #BITE_REACH = 120;

  get netname(): string {
    return 'a Demon';
  }

  protected override _newEntityAI(): ReturnType<WalkMonster['_newEntityAI']> {
    return new QuakeEntityAI(this);
  }

  override _precache(): void {
    super._precache();

    this.engine.PrecacheSound('doom/sgtsit.wav');
    this.engine.PrecacheSound('doom/sgtatk.wav');
    this.engine.PrecacheSound('doom/dmpain.wav');
    this.engine.PrecacheSound('doom/sgtdth.wav');
    this.engine.PrecacheSound('doom/dmact.wav');
  }

  static override _initStates(): void {
    this._resetStates();

    this._defineSequence('sarg_stand', [DoomDemonSequence.idle], function (this: HellwaveDoomDemonMonster): void {
      this._ai.stand();
    });

    // Doom has no patrol walk, the demon walks with its running pictures at half the speed
    this._defineSequence('sarg_walk', [DoomDemonSequence.walk], function (this: HellwaveDoomDemonMonster): void {
      this.idleSound();
      this._ai.walk(8);
    });

    // Doom's speed is 10 units per A_Chase, which comes every 2 tics: 175 units per second
    this._defineSequence('sarg_run', [DoomDemonSequence.walk], function (this: HellwaveDoomDemonMonster): void {
      this.idleSound();
      this._ai.run(18);
    });

    // S_SARG_ATK1 to ATK3, 8 tics each: the bite (A_SargAttack) comes with ATK3, 16 tics (0.46 s) in
    const attackFrames = new Array<DoomDemonSequence>(7).fill(DoomDemonSequence.attack);
    this._defineSequence('sarg_atk', attackFrames, function (this: HellwaveDoomDemonMonster, frameIndex: number): void {
      if (frameIndex === 0) {
        this.attackSound();
      }

      this._ai.face();

      if (frameIndex === 5) {
        this._bite();
      }
    }, false);
    // the sequence ends without a next state, its last one goes back to running
    this._defineState('sarg_atk7', DoomDemonSequence.attack, 'sarg_run1', function (this: HellwaveDoomDemonMonster): void {
      this._ai.face();
    });

    // S_SARG_PAIN and PAIN2, 2 tics each
    this._defineState('sarg_pain1', DoomDemonSequence.pain, 'sarg_run1');

    // S_SARG_DIE1 to DIE6: the scream (A_Scream) after 8 tics, the body stops blocking (A_Fall) after 20, the corpse after 28
    const deathFrames = [...new Array<DoomDemonSequence>(8).fill(DoomDemonSequence.death), DoomDemonSequence.dead];
    this._defineSequence('sarg_die', deathFrames, function (this: HellwaveDoomDemonMonster, frameIndex: number): void {
      if (frameIndex === 2) {
        this.deathSound();
      }

      if (frameIndex === 6) {
        this.solid = solid.SOLID_NOT;
      }
    }, false);
  }

  override _preSpawn(): boolean {
    if (!(this.game as ServerGameAPI).doommonsters) {
      this.engine.ConsoleWarning(`${HellwaveDoomDemonMonster.classname} needs hw_doom_monsters 1 when the map starts, it is removed\n`);
      this.remove();
      return false;
    }

    return super._preSpawn();
  }

  /**
   * Doom's bite: 4 to 40 damage when the enemy is still within the reach that started the attack (`A_SargAttack`
   * checks `P_CheckMeleeRange` again). That reach is Quake's melee range here, 120 units, since the demon does not
   * move while it bites and a bite pushes the enemy back.
   */
  private _bite(): void {
    if (!this.enemy?.canReceiveDamage(this)) {
      return;
    }

    if (this.enemy.origin.distanceTo(this.origin) >= HellwaveDoomDemonMonster.#BITE_REACH) {
      return;
    }

    this.damage(this.enemy, (Math.floor(Math.random() * 10) + 1) * 4);
  }

  override thinkStand(): void {
    this._runState('sarg_stand1');
  }

  override thinkWalk(): void {
    this._runState('sarg_walk1');
  }

  override thinkRun(): void {
    this._runState('sarg_run1');
  }

  override thinkMelee(): void {
    this._runState('sarg_atk1');
  }

  /**
   * Doom's pain chance is 180 of 256 for every hit, without a pause between two.
   */
  override thinkPain(attackerEntity: BaseEntity, damage: number): void {
    super.thinkPain(attackerEntity, damage);

    if (Math.random() >= 180 / 256) {
      return;
    }

    this.painSound();
    this._runState('sarg_pain1');
  }

  /**
   * Doom's demon has no gibbed death, however hard it is hit.
   */
  override thinkDie(attackerEntity: BaseEntity): void {
    this._sub!.useTargets(attackerEntity);
    this._runState('sarg_die1');
  }

  override deathSound(): void {
    this.startSound(channel.CHAN_VOICE, 'doom/sgtdth.wav');
  }

  override painSound(): void {
    this.startSound(channel.CHAN_VOICE, 'doom/dmpain.wav');
  }

  override sightSound(): void {
    this.startSound(channel.CHAN_VOICE, 'doom/sgtsit.wav');
  }

  /**
   * Doom growls with a chance of 3 in 256 every A_Chase, about once in five seconds; this is called every 0.1 second.
   */
  override idleSound(): void {
    if (Math.random() >= 0.02) {
      return;
    }

    this.startSound(channel.CHAN_VOICE, 'doom/dmact.wav', 1.0, attn.ATTN_IDLE);
  }

  override attackSound(): void {
    this.startSound(channel.CHAN_WEAPON, 'doom/sgtatk.wav');
  }

  protected override hasMeleeAttack(): boolean {
    return true;
  }
}

/** The monsters that need files converted from Doom; the map loads them only with `hw_doom_monsters` 1. */
export const doomMonsterClasses = [HellwaveDoomDemonMonster];
