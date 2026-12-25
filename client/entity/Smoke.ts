import type { ClientEngineAPI, ServerEngineAPI } from '../../../../shared/GameInterfaces.ts';

import { BaseClientEdictHandler } from '../../../../shared/ClientEdict.ts';
import Vector from '../../../../shared/Vector.ts';

import { SmokeEntity } from '../../entity/Props.ts';

/** The longest frame that is made up for, in seconds, so that a hitch does not end in a cloud. */
const LONGEST_FRAME = 0.25;

/** How fast a puff drifts to a side at the most, in units a second. */
const SMOKE_DRIFT = 5;

/** What a source of smoke gives off at the moment. */
export interface SmokeOutput {
  /** Puffs a second. */
  readonly rate: number;
  /** How much is seen of a puff, 0 to 1. */
  readonly alpha: number;
  /** How fast a puff rises, in units a second. */
  readonly speed: number;
}

/** A puff of smoke that rises, gets bigger and thins out (that is in its picture), and is gone. It exists on this client only. */
export class SmokePuffClientEdictHandler extends BaseClientEdictHandler {
  static readonly classname = 'hellwave_smoke_puff';

  static override _precache(engineAPI: ServerEngineAPI): void {
    engineAPI.PrecacheModel(SmokeEntity._model);
  }

  readonly #start = new Vector();
  #startTime = 0.0;
  #duration = 0.0;

  /** The place and `velocity` of the entity are set by now. */
  override spawn(): void {
    this.#start.set(this.clientEdict.origin);
    this.#startTime = this.engine.Time.local;
    this.#duration = this.engine.GetSequenceDuration(SmokeEntity._model);
  }

  override think(): void {
    const age = this.engine.Time.local - this.#startTime;

    if (age >= this.#duration) {
      this.remove();
      return;
    }

    this.clientEdict.setOrigin(this.clientEdict.velocity.copy().multiply(age).add(this.#start));
  }
}

/** Gives off puffs of smoke at one place. The smoke goes by the time, not by the frames. */
export class SmokeEmitter {
  readonly #engine: ClientEngineAPI;

  /** The part of the next puff that has come together. */
  #pendingPuffs = 0;

  constructor(engine: ClientEngineAPI) {
    this.#engine = engine;
  }

  /**
   * Gives off what is due in this frame. To be called once in every frame.
   * @param origin Where the smoke comes from.
   * @param output How much of it there is.
   */
  emit(origin: Vector, output: SmokeOutput): void {
    if (output.rate <= 0.0) {
      this.#pendingPuffs = 0;
      return;
    }

    this.#pendingPuffs += output.rate * Math.min(this.#engine.Time.frame, LONGEST_FRAME);

    while (this.#pendingPuffs >= 1.0) {
      this.#pendingPuffs--;
      this.#puff(origin, output);
    }
  }

  #puff(origin: Vector, output: SmokeOutput): void {
    const model = this.#engine.FindModel(SmokeEntity._model);

    if (model === null) {
      return; // it has not loaded yet
    }

    const puff = this.#engine.SpawnClientEntity(SmokePuffClientEdictHandler.classname, { persistent: false });

    puff.model = model;
    puff.alpha = output.alpha;
    puff.angles.setTo(0.0, 0.0, Math.random() * 360.0); // turns the picture, so that the puffs do not look the same
    puff.velocity.setTo((Math.random() * 2.0 - 1.0) * SMOKE_DRIFT, (Math.random() * 2.0 - 1.0) * SMOKE_DRIFT, output.speed);
    puff.setOrigin(origin);
    puff.spawn();
  }
}

/** The smoke a mapper has placed (`prop_smoke`, `SmokeEntity`). */
export class SmokeClientEdictHandler extends BaseClientEdictHandler {
  static readonly classname = SmokeEntity.classname;

  readonly #smoke = new SmokeEmitter(this.engine);

  /** Not in `emit()`: that is only for entities that are drawn, and the source of the smoke is not. */
  override think(): void {
    const { smoke_rate: rate, speed } = this.clientEdict.extended;

    if (typeof rate !== 'number' || typeof speed !== 'number') {
      return; // the server has not said yet
    }

    this.#smoke.emit(this.clientEdict.origin, { rate, alpha: this.clientEdict.alpha, speed });
  }
}
