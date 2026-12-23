import type { ClientEngineAPI } from '../../../../shared/GameInterfaces.ts';

import { toBuyImpulse } from '../../Defs.ts';
import type { BuyMenuItemId } from '../../entity/Player.ts';

/**
 * How long to wait for the server's answer before the next purchase goes out, in seconds of the server's time. The
 * server answers in the tick it reads the impulse, so only a lost command takes this long.
 */
const ANSWER_TIMEOUT_SECONDS = 1.0;

/**
 * Sends purchases one at a time, in the order the player asked for them.
 *
 * A purchase is an impulse, and there is room for one: the client keeps one per frame, the server one per player. Of two
 * purchases within one server tick only the last would count. So the next one goes out when the server has answered the
 * one before with its `BUY_MESSAGE`, which it does exactly once for every purchase, accepted or refused.
 */
export default class PurchaseQueue {
  readonly #engine: ClientEngineAPI;

  /** What the player asked for and the server has not been told yet, oldest first. */
  readonly #waiting: BuyMenuItemId[] = [];

  /** When to stop waiting for the answer to the purchase on its way, null when there is none. */
  #answerDeadline: number | null = null;

  constructor(engine: ClientEngineAPI) {
    this.#engine = engine;
  }

  /** Buys an item: right away, or once the purchases before it are through. */
  add(itemId: BuyMenuItemId): void {
    this.#waiting.push(itemId);

    if (this.#answerDeadline === null) {
      this.#sendNext();
    }
  }

  /** The server has answered a purchase. */
  handleAnswer(): void {
    this.#sendNext();
  }

  /**
   * Goes on without an answer that takes too long. To be called every frame, whether the menu is open or not.
   * @param gametime The server's time, `ClientEngineAPI.Time.game`.
   */
  tick(gametime: number): void {
    if (this.#answerDeadline !== null && gametime >= this.#answerDeadline) {
      this.#sendNext();
    }
  }

  /** Forgets what has not been sent yet. A purchase on its way is up to the server. */
  clear(): void {
    this.#waiting.length = 0;
  }

  #sendNext(): void {
    const itemId = this.#waiting.shift();

    if (itemId === undefined) {
      this.#answerDeadline = null;
      return;
    }

    this.#answerDeadline = this.#engine.Time.game + ANSWER_TIMEOUT_SECONDS;
    this.#engine.AppendConsoleText(`impulse ${toBuyImpulse(itemId)}\n`);
  }
}
