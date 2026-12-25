import { BaseClientEdictHandler } from '../../../../shared/ClientEdict.ts';

import { MuzzleFlashes } from '../../../id1/client/entity/MuzzleFlashes.ts';
import { MuzzleFlashClientEdictHandler } from './MuzzleFlash.ts';

/**
 * The gun of a turret (`TurretGunEntity`): a light and a flash sprite at the muzzle for every shot, as for a weapon in a player's hand.
 */
export class TurretGunClientEdictHandler extends BaseClientEdictHandler {
  static readonly classname = 'hellwave_turret_gun';

  readonly #muzzleFlashes = new MuzzleFlashes(this);

  override emit(): void {
    const newShots = this.#muzzleFlashes.takeNewShots();

    this.#muzzleFlashes.light(newShots);

    if (newShots > 0) {
      MuzzleFlashClientEdictHandler.spawnOn(this.engine, this.clientEdict); // one, also when two shots came in one frame
    }
  }
}
