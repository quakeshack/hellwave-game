import { clientEvent as id1ClientEvent } from '../id1/Defs.ts';

export {
  attn,
  channel,
  content,
  effect,
  flags,
  hull,
  intermissionMode,
  modelFlags,
  moveType,
  solid,
} from '../../shared/Defs.ts';

export {
  clientEventName,
  colors,
  damage,
  dead,
  deathType,
  items,
  range,
  spawnflags,
  worldType,
} from '../id1/Defs.ts';

/**
 * Client event opcodes emitted by Hellwave game code.
 */
export const clientEvent = Object.freeze({
  ...id1ClientEvent,

  /** change to the money, args: current balance (number) */
  MONEY_UPDATE: 200,

  /** update on round time, args: seconds of time remaining (number) */
  ROUND_TIME: 201,

  /** update on round phase */
  ROUND_PHASE: 202,

  /** navigation hint */
  NAV_HINT: 203,

  /** the answer to a purchase, exactly one for each, args: message (string), id of the bought item (number, null when refused) */
  BUY_MESSAGE: 204,

  /** the player's kill streak grew, args: kills (number), bonus of the whole streak so far (number), ending time (game time, number) */
  KILL_STREAK: 205,
});

/** Builds a turret, or sells the player's own one when the player aims at it. For binds without a preview. */
export const TURRET_IMPULSE = 21;

/** The command the client sends for the turret key. A `turretOrder` follows, and for some of them a pose (`poseToArguments`). */
export const TURRET_COMMAND = 'turret';

/** What the client wants with the turret key. */
export enum turretOrder {
  /** the key is held: the server says ten times a second what letting go would do (`turret_preview` in the clientdata) */
  preview = 'preview',
  /** the key was let go without doing anything */
  stop = 'stop',
  /** builds a turret, with a pose; ends the preview too, as the next two do */
  build = 'build',
  /** sells the player's own turret, with a pose */
  sell = 'sell',
  /** builds or sells, whichever it is, with a pose: the key was let go before the server had said which */
  use = 'use',
}

/** What the turret key would do now, as the server sees it. Goes to the client as `turret_preview`. */
export enum turretPreview {
  /** no preview is running */
  none = 0,
  /** it builds */
  free = 1,
  /** it cannot build, `turret_preview_text` says why */
  blocked = 2,
  /** it sells the turret the player aims at */
  sale = 3,
  /** the player aims at a turret of their own that cannot be sold yet */
  saleBlocked = 4,
}

/**
 * Format a balance using the Hellwave currency prefix.
 * @returns Money formatted for HUD rendering.
 */
export function formatMoney(amount: number): string {
  return `Q${amount.toFixed(0)}`;
}

/**
 * Impulse numbers 1-9 are id1's weapon-select range; buy-menu purchases live in their own range
 * above it so a purchase can never be misinterpreted as a weapon switch (or vice versa) and the
 * server doesn't need to know whether the client's buy-menu UI happens to be open to tell them
 * apart -- it only needs to know whether the impulse it received is a purchase at all.
 */
const BUY_IMPULSE_BASE = 110;

/**
 * Wire-level impulse number for buying catalog item `itemId`.
 * @returns The impulse number to send.
 */
export function toBuyImpulse(itemId: number): number {
  return BUY_IMPULSE_BASE + itemId;
}

/**
 * Reverse of `toBuyImpulse` -- resolves a raw impulse number back to a catalog item id (1-9), or
 * null if it's not in the buy-menu range.
 * @returns The catalog item id, or null.
 */
export function fromBuyImpulse(impulse: number): number | null {
  const itemId = impulse - BUY_IMPULSE_BASE;

  return itemId >= 1 && itemId <= 9 ? itemId : null;
}
