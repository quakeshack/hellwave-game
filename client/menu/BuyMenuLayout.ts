import type { ClientEngineAPI, MenuItem } from '../../../../shared/GameInterfaces.ts';
import type { K } from '../../../../shared/Keys.ts';

import Vector from '../../../../shared/Vector.ts';
import { formatMoney } from '../../Defs.ts';
import type { BuyMenuItemId } from '../../entity/Player.ts';

import type BuyMenuCard from './BuyMenuCard.ts';
import { BuyMenuCardState } from './BuyMenuCard.ts';
import MenuCommon, { type RowLayout } from './MenuCommon.ts';

type GridLayout = InstanceType<ClientEngineAPI['Menu']['GridLayout']>;

// All positions are in Hellwave's menu space, see `MenuCommon.getViewport()`.
const COLUMNS = 3;
const CARD_WIDTH = 148;
const CARD_HEIGHT = 88;
const CARD_GAP = 8;

/** The left edge of the grid. */
export const GRID_X = 90;

/** The top edge of the grid. */
export const GRID_Y = 38;

/** The width of the grid. */
export const GRID_WIDTH = COLUMNS * CARD_WIDTH + (COLUMNS - 1) * CARD_GAP;

const MODEL_WIDTH = 105.6;
const MODEL_HEIGHT = 44;
const MODEL_OFFSET_Y = 14;
const NAME_OFFSET_Y = 60;
const PRICE_OFFSET_Y = 70;
const PRICE_SCALE = 2;
const CORNER_MARGIN = 5;

const CARD_COLOR = new Vector(0.13, 0.11, 0.1);
const SELECTED_CARD_COLOR = new Vector(0.24, 0.2, 0.17);
const CARD_ALPHA = 0.92;

const WHITE = new Vector(1.0, 1.0, 1.0);
const GRAY = new Vector(0.5, 0.5, 0.5);
const RED = new Vector(0.85, 0.25, 0.2);
const GREEN = new Vector(0.55, 0.8, 0.5);

const DIMMED_BRIGHTNESS = 0.45;

// The flash of a card whose item was bought: it starts at once and fades out. Any stronger, OWNED and FULL get lost in it.
const FLASH_COLOR = new Vector(0.35, 0.85, 0.35);
const FLASH_ALPHA = 0.5;
const FLASH_SECONDS = 0.6;

/** How fast the model of the selected card turns, in degrees per second. */
const TURN_SPEED = 45;

/** How a model stands on its card, as pitch and yaw: the side a player recognizes it by. */
const DEFAULT_MODEL_ANGLES: readonly [number, number] = [20, 123];
const MODEL_ANGLES: Readonly<Partial<Record<BuyMenuItemId, readonly [number, number]>>> = {
  1: [14, 160], // the armor from the front
  6: [18, 118],
  8: [24, 125],
  9: [24, 135], // the box of the Megahealth over a corner
};

/**
 * The buy menu's grid of cards: picture, name and price of every item, and what the player can do with it.
 */
export default class BuyMenuLayout implements RowLayout {
  readonly #engine: ClientEngineAPI;
  readonly #cards: readonly BuyMenuCard[];

  /** Knows which cell is where and how the arrow keys move, but nothing about the gaps between the cards. */
  readonly #grid: GridLayout;

  /** When the item of a card was bought last, in `Time.local`. */
  readonly #flashedAt = new Map<BuyMenuItemId, number>();

  #turningIndex: number | null = null;
  #turningSince = 0;

  /**
   * @param cards What to draw, in the order of the page's items.
   */
  constructor(engine: ClientEngineAPI, cards: readonly BuyMenuCard[]) {
    this.#engine = engine;
    this.#cards = cards;
    this.#grid = new engine.Menu.GridLayout({
      columns: COLUMNS,
      startX: GRID_X,
      startY: GRID_Y,
      columnSpacing: CARD_WIDTH + CARD_GAP,
      rowSpacing: CARD_HEIGHT + CARD_GAP,
    });
  }

  /**
   * Draws all cards layer by layer: every model interrupts the 2D drawing, so they come in one go.
   */
  draw(_items: MenuItem[], focusedIndex: number): void {
    for (const [index, card] of this.#cards.entries()) {
      this.#drawBackground(card, index, index === focusedIndex);
    }

    for (const [index, card] of this.#cards.entries()) {
      this.#drawModel(card, index, index === focusedIndex);
    }

    for (const [index, card] of this.#cards.entries()) {
      this.#drawTexts(card, index);
    }
  }

  hitTest(items: MenuItem[], px: number, py: number): number | null {
    const index = this.#grid.hitTest(items, px, py);

    if (index === null) {
      return null;
    }

    const { x, y } = this.#cardPosition(index);

    return px < x + CARD_WIDTH && py < y + CARD_HEIGHT ? index : null;
  }

  navigate(items: MenuItem[], focusedIndex: number, key: K): number | null {
    return this.#grid.navigate(items, focusedIndex, key);
  }

  /**
   * Lets the model of the selected card start turning from its resting angle again.
   */
  restartTurn(): void {
    this.#turningIndex = null;
  }

  /**
   * Lights the background of a card up, to fade out again. Another purchase of the same item starts it over.
   */
  flash(itemId: BuyMenuItemId): void {
    this.#flashedAt.set(itemId, this.#engine.Time.local);
  }

  /**
   * @returns How much of the flash is left, from 1 right after the purchase to 0. It fades fast first, then slowly.
   */
  #getFlashStrength(itemId: BuyMenuItemId): number {
    const flashedAt = this.#flashedAt.get(itemId) ?? -Infinity;
    const remaining = Math.max(0, 1 - (this.#engine.Time.local - flashedAt) / FLASH_SECONDS);

    return remaining * remaining;
  }

  #cardPosition(index: number): { x: number; y: number } {
    return {
      x: GRID_X + (index % COLUMNS) * (CARD_WIDTH + CARD_GAP),
      y: GRID_Y + Math.floor(index / COLUMNS) * (CARD_HEIGHT + CARD_GAP),
    };
  }

  #drawBackground(card: BuyMenuCard, index: number, selected: boolean): void {
    const { x, y } = this.#cardPosition(index);
    const position = MenuCommon.toScreenPosition(this.#engine, x, y);
    const scale = this.#engine.Menu.viewportScale;
    const width = CARD_WIDTH * scale;
    const height = CARD_HEIGHT * scale;
    const flashStrength = this.#getFlashStrength(card.itemId);

    this.#engine.DrawRect(position.x, position.y, width, height, selected ? SELECTED_CARD_COLOR : CARD_COLOR, CARD_ALPHA);

    if (flashStrength > 0) {
      this.#engine.DrawRect(position.x, position.y, width, height, FLASH_COLOR, FLASH_ALPHA * flashStrength);
    }

    if (selected) {
      MenuCommon.drawHoverBorder(this.#engine, x, y, CARD_WIDTH, CARD_HEIGHT);
    }
  }

  #drawModel(card: BuyMenuCard, index: number, selected: boolean): void {
    const turn = selected ? this.#advanceTurn(index) : 0;
    const model = this.#engine.FindModel(card.item.model);

    // a model that has not arrived leaves its place empty, name and price say enough
    if (model === null) {
      return;
    }

    const { x, y } = this.#cardPosition(index);
    const position = MenuCommon.toScreenPosition(this.#engine, MenuCommon.centerX(x, CARD_WIDTH, MODEL_WIDTH), y + MODEL_OFFSET_Y);
    const scale = this.#engine.Menu.viewportScale;
    const [pitch, yaw] = MODEL_ANGLES[card.itemId] ?? DEFAULT_MODEL_ANGLES;

    this.#engine.DrawModel(position.x, position.y, MODEL_WIDTH * scale, MODEL_HEIGHT * scale, model, {
      skin: card.item.skin ?? 0,
      angles: [pitch, yaw + turn, 0],
      brightness: card.state === BuyMenuCardState.buyable ? 1.0 : DIMMED_BRIGHTNESS,
    });
  }

  /**
   * Turns the model of the selected card. It starts from where it stood, so selecting a card does not make it jump.
   * @returns How far it has turned, in degrees.
   */
  #advanceTurn(index: number): number {
    const now = this.#engine.Time.local;

    if (index !== this.#turningIndex) {
      this.#turningIndex = index;
      this.#turningSince = now;
    }

    return ((now - this.#turningSince) * TURN_SPEED) % 360;
  }

  #drawTexts(card: BuyMenuCard, index: number): void {
    const { x, y } = this.#cardPosition(index);
    const buyable = card.state === BuyMenuCardState.buyable;
    const color = buyable ? WHITE : GRAY;

    MenuCommon.drawText(this.#engine, x + CORNER_MARGIN, y + CORNER_MARGIN, `${card.itemId}`, { color, highlighted: true });

    if (card.owned) {
      const owned = 'OWNED';

      MenuCommon.drawText(this.#engine, x + CARD_WIDTH - CORNER_MARGIN - MenuCommon.measureText(this.#engine, owned), y + CORNER_MARGIN, owned, { color: GREEN });
    }

    MenuCommon.drawCenteredText(this.#engine, x, CARD_WIDTH, y + NAME_OFFSET_Y, card.item.label, { color });

    const price = card.state === BuyMenuCardState.full ? 'FULL' : formatMoney(card.item.cost);

    MenuCommon.drawCenteredText(this.#engine, x, CARD_WIDTH, y + PRICE_OFFSET_Y, price, {
      scale: PRICE_SCALE,
      color: card.state === BuyMenuCardState.tooExpensive ? RED : color,
      highlighted: buyable,
    });
  }
}
