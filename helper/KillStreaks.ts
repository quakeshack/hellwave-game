/**
 * The rules of kill streaks: what the kills of one pay, what its steps are called, and which of them are news for the whole squad.
 * A streak is a number of kills with at most `hw_streak_time` seconds between one and the next. The state of a running streak is
 * in `HellwavePlayer`. Server and client both use this file, so it imports nothing of the engine or of entities.
 */
export default class KillStreaks {
  /** What killing a monster pays, streak or not. */
  static readonly KILL_REWARD = 100;

  /** How much more each further kill of a streak pays than the one before. */
  static readonly BONUS_STEP = 10;

  /** The most a single kill pays on top of `KILL_REWARD`. */
  static readonly BONUS_LIMIT = 100;

  /** The first number of kills with a name, and the last one with a name of its own. The announcer has a clip for each from one to the other. */
  static readonly FIRST_STEP = 2;
  static readonly LAST_STEP = 11;

  /** After `LAST_STEP` its clip is played again every so many kills. */
  static readonly #CALL_INTERVAL = 10;

  /** The names from `FIRST_STEP` to `LAST_STEP`. The last one stays for everything above. */
  static readonly #NAMES: readonly string[] = [
    'Double Kill',
    'Triple Kill',
    'Quadra Kill',
    'Pentamerous',
    'Semestral',
    'Septenary',
    'Octarchy',
    'Novenary',
    'Decennial',
    'Massacre',
  ];

  /** The kills at which the teammates hear of a streak. */
  static readonly #BIG_STREAKS: readonly number[] = [8, 11];

  /**
   * @param kills Which kill of its streak it is, 1 for the first.
   * @returns What this one kill pays on top of `KILL_REWARD`.
   */
  static bonusOfKill(kills: number): number {
    return Math.min((kills - 1) * KillStreaks.BONUS_STEP, KillStreaks.BONUS_LIMIT);
  }

  /**
   * @param kills The kills of the streak so far.
   * @returns What the streak is called, `null` for a single kill, which is none.
   */
  static nameOf(kills: number): string | null {
    if (kills < KillStreaks.FIRST_STEP) {
      return null;
    }

    return KillStreaks.#NAMES[Math.min(kills, KillStreaks.LAST_STEP) - KillStreaks.FIRST_STEP];
  }

  /**
   * What the announcer calls when a streak has grown: the step it is at now, and above `LAST_STEP` that one again at 21, 31 and so on.
   * @param killsBefore The kills of the streak at the last call, 0 for a new one.
   * @param kills The kills of the streak now.
   * @returns The step from `FIRST_STEP` to `LAST_STEP`, `null` when there is nothing to call.
   */
  static getCall(killsBefore: number, kills: number): number | null {
    if (kills < KillStreaks.FIRST_STEP || kills <= killsBefore) {
      return null;
    }

    if (kills < KillStreaks.LAST_STEP) {
      return kills;
    }

    return KillStreaks.#countLastSteps(kills) > KillStreaks.#countLastSteps(killsBefore) ? KillStreaks.LAST_STEP : null;
  }

  /** @returns How often a streak has reached 11, 21, 31 and so on. */
  static #countLastSteps(kills: number): number {
    return Math.max(0, Math.floor((kills - KillStreaks.LAST_STEP) / KillStreaks.#CALL_INTERVAL) + 1);
  }

  /**
   * Several kills can land at once, so this asks for the steps passed and not for an exact number of kills.
   * @param killsBefore The kills of the streak when it was last announced.
   * @param kills The kills of the streak now.
   * @returns True when the streak became big enough in between for the teammates to hear of it.
   */
  static becameBig(killsBefore: number, kills: number): boolean {
    return KillStreaks.#BIG_STREAKS.some((step: number) => killsBefore < step && kills >= step);
  }
}
