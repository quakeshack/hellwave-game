import type { ClientEdictHandlerClass } from '../../../id1/helper/ClientEdictHandlerRegistry.ts';
import { clientEdictHandlerClasses as id1ClientEdictHandlerClasses } from '../../../id1/client/entity/ClientEdictHandlers.ts';

import { MuzzleFlashClientEdictHandler } from './MuzzleFlash.ts';
import { HellwavePlayerClientEdictHandler } from './Player.ts';
import { SmokeClientEdictHandler, SmokePuffClientEdictHandler } from './Smoke.ts';
import { TurretClientEdictHandler, TurretFlameClientEdictHandler } from './Turret.ts';
import { TurretGunClientEdictHandler } from './TurretGun.ts';

/**
 * The client edict handlers of this game: id1's, with its player handler replaced by one that also makes the flash sprite, the flash itself, the smoke of a
 * map and its puffs, and the parts of a turret: the base, its flames, and the gun that flashes too.
 */
export const clientEdictHandlerClasses: readonly ClientEdictHandlerClass[] = [
  ...id1ClientEdictHandlerClasses.filter((handlerClass) => handlerClass.classname !== HellwavePlayerClientEdictHandler.classname),
  HellwavePlayerClientEdictHandler,
  MuzzleFlashClientEdictHandler,
  SmokeClientEdictHandler,
  SmokePuffClientEdictHandler,
  TurretClientEdictHandler,
  TurretFlameClientEdictHandler,
  TurretGunClientEdictHandler,
];
