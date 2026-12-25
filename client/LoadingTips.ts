import { formatMoney } from '../Defs.ts';
import { turretRules } from '../entity/Turret.ts';

/** Seconds a tip stays before the next one takes its place. */
const TIP_SECONDS = 30;

/** The tips of the loading screen, each with at most two lines of 72 characters. */
export const LOADING_TIPS: ReadonlyArray<readonly string[]> = [
  ['Hold the turret key over your own turret to sell it.', 'Hit a damaged turret with the axe to repair it.'],
  ['Changed your mind while placing a turret?', 'Look up steeply and let go of the key, and nothing is built.'],
  [`A turret pays you ${turretRules.incomeShare * 100}% of the damage it deals.`, 'Put it where the monsters come through.'],
  ['A damaged turret smokes, and one that burns is about to break.', 'Everybody can repair it, not only the one who built it.'],
  ['Mind your aim: your own shots damage turrets as well.'],
  ['Sold while it is still setting up, a turret pays all of its price back.', `After that it is ${turretRules.saleShare * 100}%, and less when it is damaged.`],
  ['The keys 1 to 9 buy without a click in the buy menu.', 'Type as fast as you like, one purchase follows the other.'],
  ['Buying a weapon you already own refills its ammo.'],
  [`Every monster you kill pays ${formatMoney(100)}.`, `Killing a teammate costs you ${formatMoney(500)}.`],
  ['A teammate is short of money? Drop some for them.', 'Pick it up within two minutes, then it is gone.'],
  ['The shop is not always in the same place.', 'Follow the trail between two waves to find it.'],
];

/**
 * Picks the tip of the loading screen: a random one for every loading, and another one every 30 seconds.
 *
 * It goes by a clock of its caller, because the ones of the engine API stand still or start over while a map loads.
 */
export default class LoadingTips {
  static #index: number | null = null;
  static #shownSince = 0;

  /** The tip before a loading was over, so that the next loading does not start with the same one. */
  static #lastIndex: number | null = null;

  /**
   * @param now The time in seconds, from any clock that goes on while a map loads.
   * @returns The lines of the tip to show.
   */
  static current(now: number): readonly string[] {
    if (LoadingTips.#index === null || now - LoadingTips.#shownSince >= TIP_SECONDS) {
      LoadingTips.#index = LoadingTips.#pickOther(LoadingTips.#index ?? LoadingTips.#lastIndex);
      LoadingTips.#shownSince = now;
    }

    return LOADING_TIPS[LoadingTips.#index];
  }

  /**
   * The loading is over, the next one starts with another tip.
   */
  static finish(): void {
    if (LoadingTips.#index !== null) {
      LoadingTips.#lastIndex = LoadingTips.#index;
      LoadingTips.#index = null;
    }
  }

  /**
   * @returns A random tip that is not the one at `index`, all others being equally likely.
   */
  static #pickOther(index: number | null): number {
    if (index === null) {
      return Math.floor(Math.random() * LOADING_TIPS.length);
    }

    return (index + 1 + Math.floor(Math.random() * (LOADING_TIPS.length - 1))) % LOADING_TIPS.length;
  }
}
