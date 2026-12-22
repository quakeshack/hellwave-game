import type { ClientEdict, ClientEngineAPI } from '../../../../shared/GameInterfaces.ts';

import { MuzzleFlashClientEdictHandler } from './MuzzleFlash.ts';

/** How long after the frame that read it a shot is still worth a flash, in seconds: a flash lasts a fifth of a second. */
const SHOT_FRESH_TIME = 0.2;

/** The least time between two flash sprites, in seconds, so that a burst of shots read in one frame does not pile them up. */
const MIN_TIME_BETWEEN_FLASHES = 0.04;

/**
 * The flash sprite of the player's own weapon in first person: when the engine counts a shot of the local player, a flash goes on the
 * `tag_flash` of the view model, which is drawn with the weapon in its narrower field of view, so it sits on the barrel on the screen.
 * The player's own model is not drawn in first person, so the handler of `player` entities (`HellwavePlayerClientEdictHandler`) never
 * runs for it, and the view model has no entity of the game's. A view model without a `tag_flash` (an `.mdl`) gets nothing.
 */
export class FirstPersonMuzzleFlash {
  readonly #engine: ClientEngineAPI;

  /** The shots (`ClientEdict.muzzleFlashCount`) of the local player that the last `update()` knew of, `null` before the first. */
  #shotsSeen: number | null = null;

  #lastFlashTime = -Infinity;

  constructor(engine: ClientEngineAPI) {
    this.#engine = engine;
  }

  /**
   * Looks for shots since the last call. Run it once a frame.
   */
  update(): void {
    const player = this.#findLocalPlayer();

    if (player === null) {
      this.#shotsSeen = null;
      return;
    }

    const clock = this.#engine.Time;
    const fresh = this.#shotsSeen === null ? 0 : player.muzzleFlashCount - this.#shotsSeen;

    this.#shotsSeen = player.muzzleFlashCount;

    // the shot was stamped with the clock as it stood when the frame began to read messages, so by now it is one frame old whatever happened
    if (fresh <= 0 || clock.local - player.muzzleFlashTime >= SHOT_FRESH_TIME + clock.frame || clock.local - this.#lastFlashTime < MIN_TIME_BETWEEN_FLASHES) {
      return;
    }

    const viewmodel = this.#engine.GetViewmodelEntity();

    if (viewmodel !== null && MuzzleFlashClientEdictHandler.spawnOn(this.#engine, viewmodel)) {
      this.#lastFlashTime = clock.local;
    }
  }

  #findLocalPlayer(): ClientEdict | null {
    const [player = null] = this.#engine.IterateEntities((candidate) => candidate.num === this.#engine.View.entityNum);

    return player;
  }
}
