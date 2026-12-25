import ZombieMonster from '../../id1/entity/monster/Zombie.ts';
import type Vector from '../../../shared/Vector.ts';

import DogMonsterEntity from '../../id1/entity/monster/Dog.ts';
import { serializableObject, serializable } from '../../id1/helper/MiscHelpers.ts';

import { hull } from '../Defs.ts';
import type BaseEntity from '../../id1/entity/BaseEntity.ts';
import { ArmyEnforcerMonster, ArmySoldierMonster } from '../../id1/entity/monster/Soldier.ts';
import DemonMonster from '../../id1/entity/monster/Demon.ts';
import { HellKnightMonster, KnightMonster } from '../../id1/entity/monster/Knights.ts';
import OgreMonsterEntity from '../../id1/entity/monster/Ogre.ts';
import ShalrathMonsterEntity from '../../id1/entity/monster/Shalrath.ts';
import ShamblerMonsterEntity from '../../id1/entity/monster/Shambler.ts';
import WizardMonsterEntity from '../../id1/entity/monster/Wizard.ts';
import type BaseMonster from '../../id1/entity/monster/BaseMonster.ts';
import { WeaponShotgun } from './Weapons.ts';

/**
 * How long after a spawn a monster is certain to have had its first think, in which the AI sets the monster up and puts it at
 * rest (stand state, `pausetime` forever). The first think comes within 0.6 seconds.
 */
const FIRST_THINK_DONE_DELAY = 1.0;

/**
 * Sends a monster that was spawned with an enemy after that enemy, for good. `hunt()` right after the spawn is not enough: the
 * first think of a monster undoes it, and since it already has the player as its enemy it never looks for him again. So the order
 * is given once more when the first think is certainly over. It is a scheduled think of the monster, so it survives a savegame
 * (and, being serialized as source, it names nothing but `this`).
 * @param monster A freshly spawned monster that has its enemy set.
 */
export function orderHuntAfterSpawn(monster: BaseMonster): void {
  monster._scheduleThink(monster.game.time + FIRST_THINK_DONE_DELAY, function (this: BaseMonster): void {
    const target = this.enemy;

    if (this.health > 0 && target !== null && target.classname === 'player') {
      this.hunt(target);
    }
  }, 'hellwave-hunt');
}

// The monsters are skeletal (IQM) models made from the LibreQuake sources by `progs/src/build-models.sh` of Hellwave's data, with the
// MDL's frames in the MDL's order, so id1's frame-driven animation code drives them unchanged. Heads and gibs stay MDL. The spawn
// (tarbaby) stays MDL as well: its animation is shape keys, which IQM cannot store.

/**
 * QUAKED monster_dog (1 0 0) (-32 -32 -24) (32 32 64) Ambush
 * Rottweiler, bites and leaps.
 */
@serializableObject
export class HellwaveDogMonsterEntity extends DogMonsterEntity {
  static override _modelDefault = 'progs/dog.iqm';

  // make dogs smaller so that they fit through narrow corridors better
  static _size: [Vector, Vector] = [
    hull[1][0].copy(),
    hull[1][1].copy(),
  ];
}

@serializableObject
export class HellwaveZombieMonsterEntity extends ZombieMonster {
  static override _modelDefault = 'progs/zombie.iqm';

  @serializable actualHealth = ZombieMonster._health * 3; // forcing zombies to die, not to tumble all the time

  override thinkPain(attackerEntity: BaseEntity, damageAmount: number): void {
    this.actualHealth -= damageAmount;

    if (this.actualHealth <= 0) {
      this._gib(true);
      return;
    }

    super.thinkPain(attackerEntity, damageAmount);
  }
}

@serializableObject
export class HellwaveSoldierMonsterEntity extends ArmySoldierMonster {
  static override _modelDefault = 'progs/soldier.iqm';

  override _dropBackpack(): void {
    const shotgun = this.engine.SpawnEntity<WeaponShotgun>(WeaponShotgun.classname, {
      origin: this.origin.copy(),
      regeneration_time: 0,
      remove_after: 120,
    })?.entity;

    console.assert(shotgun instanceof WeaponShotgun);

    shotgun!.toss();
  }
}

@serializableObject
export class HellwaveEnforcerMonsterEntity extends ArmyEnforcerMonster {
  static override _modelDefault = 'progs/enforcer.iqm';
}

@serializableObject
export class HellwaveKnightMonsterEntity extends KnightMonster {
  static override _modelDefault = 'progs/knight.iqm';
}

@serializableObject
export class HellwaveHellKnightMonsterEntity extends HellKnightMonster {
  static override _modelDefault = 'progs/hknight.iqm';
}

@serializableObject
export class HellwaveWizardMonsterEntity extends WizardMonsterEntity {
  static override _modelDefault = 'progs/wizard.iqm';
}

@serializableObject
export class HellwaveOgreMonsterEntity extends OgreMonsterEntity {
  static override _modelDefault = 'progs/ogre.iqm';
}

@serializableObject
export class HellwaveShamblerMonsterEntity extends ShamblerMonsterEntity {
  static override _modelDefault = 'progs/shambler.iqm';
}

@serializableObject
export class HellwaveShalrathMonsterEntity extends ShalrathMonsterEntity {
  static override _modelDefault = 'progs/shalrath.iqm';
}

@serializableObject
export class HellwaveDemonMonsterEntity extends DemonMonster {
  static override _modelDefault = 'progs/demon.iqm';
}
