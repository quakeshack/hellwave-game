import type { ClientEdict, ServerEngineAPI } from '../../../../shared/GameInterfaces.ts';

import { BaseClientEdictHandler } from '../../../../shared/ClientEdict.ts';
import Vector from '../../../../shared/Vector.ts';

import { TurretEntity, turretRules } from '../../entity/Turret.ts';
import { SmokeEmitter } from './Smoke.ts';

/** The part of its health below which a turret begins to smoke, and the one from which on it smokes as much as it can, and burns. */
const SMOKE_BEGINS_AT = 0.75;
const SMOKE_IS_FULL_AT = 0.2;

/** Puffs of smoke a second: when it begins, and at the most. */
const SMOKE_RATE_MIN = 1;
const SMOKE_RATE_MAX = 9;

/** How much is seen of a puff: when the smoke begins, and at the most. */
const SMOKE_ALPHA_MIN = 0.6;
const SMOKE_ALPHA_MAX = 0.9;

/** Where the smoke comes from above the origin: the top of the gun. */
const SMOKE_BASE = 19;

/** How fast the smoke rises, in units a second. */
const SMOKE_RISE = 24;

const FLAME_MODEL = 'gfx/turret/fire.gif';

/** Where the flames are on the base, from the origin of the turret: on the ammo box, and on the hub to both sides of the post. */
const FLAME_PLACES = [new Vector(-7.5, 0.0, 1.0), new Vector(1.0, 4.0, -2.0), new Vector(1.0, -4.0, -2.0)] as const;

/**
 * @param turret A turret as the client has it.
 * @returns How much of its health is left, 0 to 1.
 */
export function getTurretHealth(turret: ClientEdict): number {
  const { health } = turret.extended;

  return typeof health === 'number' ? Math.min(1.0, Math.max(0.0, health / turretRules.health)) : 1.0;
}

/**
 * @param health How much health is left, 0 to 1.
 * @returns How thick the smoke is, 0 when it begins and before, 1 at the most.
 */
function getSmokeThickness(health: number): number {
  return Math.min(1.0, Math.max(0.0, (SMOKE_BEGINS_AT - health) / (SMOKE_BEGINS_AT - SMOKE_IS_FULL_AT)));
}

/**
 * @param health How much health is left, 0 to 1.
 * @returns Puffs of smoke a second: none at first, then more and more without a step.
 */
export function getSmokeRate(health: number): number {
  if (health >= SMOKE_BEGINS_AT) {
    return 0.0;
  }

  return SMOKE_RATE_MIN + (SMOKE_RATE_MAX - SMOKE_RATE_MIN) * getSmokeThickness(health);
}

/** @returns True for a turret that is about to go, and for a destroyed one. One that was sold is not shown any more. */
function isBurning(turret: ClientEdict): boolean {
  return !turret.free
    && turret.classname === TurretEntity.classname
    && turret.model !== null
    && getTurretHealth(turret) < SMOKE_IS_FULL_AT;
}

/** A small flame on a turret. It exists on this client only, and goes out by itself when the turret is repaired or gone. */
export class TurretFlameClientEdictHandler extends BaseClientEdictHandler {
  static readonly classname = 'hellwave_turret_flame';

  static override _precache(engineAPI: ServerEngineAPI): void {
    engineAPI.PrecacheModel(FLAME_MODEL);
  }

  override think(): void {
    const turret = this.clientEdict.attachmentParent;

    if (turret === null || !isBurning(turret)) {
      this.remove();
    }
  }
}

/**
 * The base of a turret (`TurretEntity`): smoke that tells how badly it is damaged, and flames shortly before the end.
 */
export class TurretClientEdictHandler extends BaseClientEdictHandler {
  static readonly classname = 'hellwave_turret';

  readonly #smoke = new SmokeEmitter(this.engine);

  #isAlight = false;

  /** Runs also while nobody sees it, as the flames do, so both notice a repair. */
  override think(): void {
    const isAlight = isBurning(this.clientEdict);

    if (isAlight && !this.#isAlight) {
      this.#light();
    }

    this.#isAlight = isAlight;
  }

  override emit(): void {
    const health = getTurretHealth(this.clientEdict);

    this.#smoke.emit(this.clientEdict.origin.copy().add(new Vector(0.0, 0.0, SMOKE_BASE)), {
      rate: getSmokeRate(health),
      alpha: SMOKE_ALPHA_MIN + (SMOKE_ALPHA_MAX - SMOKE_ALPHA_MIN) * getSmokeThickness(health),
      speed: SMOKE_RISE,
    });
  }

  #light(): void {
    const model = this.engine.FindModel(FLAME_MODEL);

    if (model === null || this.#hasFlames()) {
      return;
    }

    for (const place of FLAME_PLACES) {
      const flame = this.engine.SpawnClientEntity(TurretFlameClientEdictHandler.classname, { persistent: false });

      flame.model = model;
      // a fresh entity has non-finite origin and angles; here they are the offset from the turret, which turns with it
      flame.origin.set(place);
      flame.angles.clear();
      flame.setAttachment(this.clientEdict);
      flame.spawn();
    }
  }

  /** @returns True when the flames of an earlier handler still burn: the turret was sent anew within a frame. */
  #hasFlames(): boolean {
    const flames = this.engine.IterateEntities((entity) => entity.classname === TurretFlameClientEdictHandler.classname
      && entity.attachmentParent === this.clientEdict && !entity.free);

    return flames.next().done !== true;
  }
}
