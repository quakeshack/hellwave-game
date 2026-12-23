import { formatMoney } from '../../Defs.ts';
import type { BuyMenuAvailabilityContext, BuyMenuItem, BuyMenuItemId } from '../../entity/Player.ts';

/** What stands in the way of buying an item. */
export enum BuyMenuCardState {
  /** Nothing. */
  buyable,
  /** The player has room for it, but not the money. */
  tooExpensive,
  /** The player cannot carry more of it, whatever it costs. */
  full,
}

/**
 * One item of the buy menu as its card shows it: whether it can be bought right now, and what the player gets.
 */
export default class BuyMenuCard {
  readonly itemId: BuyMenuItemId;
  readonly item: BuyMenuItem;

  #state = BuyMenuCardState.full;
  #owned = false;
  #missingMoney = 0;

  constructor(itemId: BuyMenuItemId, item: BuyMenuItem) {
    this.itemId = itemId;
    this.item = item;
  }

  /**
   * @returns What the card shows. An item that is full and too expensive is full: more money would not help.
   */
  get state(): BuyMenuCardState {
    return this.#state;
  }

  /**
   * @returns Whether the player has the weapon, which says nothing about its ammo. False for what is no weapon.
   */
  get owned(): boolean {
    return this.#owned;
  }

  /**
   * @returns The line that tells what the item brings, or why it cannot be bought.
   */
  get detail(): string {
    if (this.#state === BuyMenuCardState.full) {
      return `${this.item.label}: you can't carry more`;
    }

    const offer = this.#describeOffer();

    return this.#state === BuyMenuCardState.tooExpensive ? `${offer} - ${formatMoney(this.#missingMoney)} short` : offer;
  }

  /**
   * Works the card out again.
   * @param context What the player has.
   * @param money The player's balance.
   */
  refresh(context: BuyMenuAvailabilityContext, money: number): void {
    const { weapon, cost } = this.item;

    this.#owned = weapon !== undefined && (context.items & weapon) !== 0;
    this.#missingMoney = Math.max(0, cost - money);

    if (!this.item.available(context)) {
      this.#state = BuyMenuCardState.full;
    } else if (this.#missingMoney > 0) {
      this.#state = BuyMenuCardState.tooExpensive;
    } else {
      this.#state = BuyMenuCardState.buyable;
    }
  }

  #describeOffer(): string {
    const { label, grants, weapon } = this.item;

    if (weapon === undefined) {
      return `${label}: +${grants}`;
    }

    return this.#owned ? `Refill: +${grants}` : `${label} with ${grants}`;
  }
}
