import BaseEntity from '../../id1/entity/BaseEntity.ts';
import { BaseWallEntity } from '../../id1/entity/Misc.ts';
import { serializableObject, serializable } from '../../id1/helper/MiscHelpers.ts';

import { effect, moveType, solid } from '../Defs.ts';

/**
 * QUAKED func_wall (0 .5 .8) ?
 * This is just a solid wall if not inhibitted.
 * Brings additional show/hide functionality.
 */
@serializableObject
export class WallEntity extends BaseWallEntity {
  static classname = 'func_wall';

  @serializable _shownModel: string | null = null;

  override spawn(): void {
    this._shownModel = this.model;

    this.show();
  }

  show(): void {
    this.solid = solid.SOLID_BSP;
    this.movetype = moveType.MOVETYPE_PUSH;

    this.setModel(this._shownModel);
  }

  hide(): void {
    this.solid = solid.SOLID_NOT;
    this.movetype = moveType.MOVETYPE_NONE;

    this.unsetModel();
  }
}

/**
 * QUAKED prop_smoke (0.5 0.5 0.5) (-8 -8 -8) (8 8 8) START_OFF
 * Smoke that rises from this point, the same as the smoke of a damaged turret. It has no sound and hurts nobody.
 * If targeted, it will toggle between on or off.
 *
 * "rate" puffs a second, 5 by default, 20 at the most. Below 1 there are single puffs.
 * "alpha" how much is seen of a puff, 0 to 1, 0.8 by default.
 * "speed" how fast it rises, in units a second, 24 by default. A puff lasts less than two seconds, so this is also how high it gets.
 */
@serializableObject
export class SmokeEntity extends BaseEntity {
  static classname = 'prop_smoke';

  /** What the clients make the smoke from (`SmokeClientEdictHandler`), `alpha` is sent for every entity. */
  static override clientEntityFields = ['smoke_rate', 'speed'];

  /** The picture of a puff, which the clients draw. */
  static readonly _model = 'gfx/turret/smoke.png';

  static readonly START_OFF = 1;

  /** Every puff is an entity on each client that sees it. */
  static readonly #MAX_RATE = 20;

  @serializable rate = 5;
  @serializable speed = 24;
  override alpha = 0.8;

  /** @returns Puffs a second at the moment, 0 while it is switched off. */
  get smoke_rate(): number {
    if ((this.spawnflags & SmokeEntity.START_OFF) !== 0) {
      return 0;
    }

    return Math.max(0, Math.min(SmokeEntity.#MAX_RATE, this.rate));
  }

  protected override _precache(): void {
    this.engine.PrecacheModel(SmokeEntity._model);
  }

  override spawn(): void {
    this.solid = solid.SOLID_NOT;
    this.movetype = moveType.MOVETYPE_NONE;
    // Never drawn itself, but the engine looks up where an entity is only when it has a model, and sends none that is nowhere.
    this.effects |= effect.EF_NODRAW;
    this.setModel(SmokeEntity._model);
  }

  override use(_usedByEntity: BaseEntity): void {
    this.spawnflags ^= SmokeEntity.START_OFF;
  }
}
