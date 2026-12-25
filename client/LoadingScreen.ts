import type { ClientEngineAPI, LoadingProgress } from '../../../shared/GameInterfaces.ts';

import Vector from '../../../shared/Vector.ts';

import { keyCommands } from './KeyBindings.ts';
import LoadingTips from './LoadingTips.ts';
import Logo from './Logo.ts';
import MenuCommon, { type TextStyle, VIEWPORT_WIDTH } from './menu/MenuCommon.ts';

/** A key to show for what it does. */
interface KeyHint {
  /** What the key has to be bound to. */
  readonly command: string;
  /** The key of `client.cfg` or `default.cfg`. It is shown as long as it does this, also when other keys do the same. */
  readonly defaultKey: string;
}

/** One key of the game, as its card explains it. */
interface KeyCard extends KeyHint {
  readonly title: string;
  /** At most two lines of 15 characters. */
  readonly hint: readonly string[];
}

export const KEY_CARDS: readonly KeyCard[] = [
  { command: keyCommands.turret, defaultKey: 'x', title: 'Turret', hint: ['Hold to aim,', 'let go to build'] },
  { command: keyCommands.buyMenu, defaultKey: 'b', title: 'Buy menu', hint: ['In the shop,', 'between waves'] },
  { command: keyCommands.dropMoney, defaultKey: 'n', title: 'Drop money', hint: ['Share Q100 with', 'a teammate'] },
  { command: keyCommands.previousWeapon, defaultKey: 'q', title: 'Previous weapon', hint: [] },
  { command: keyCommands.nextWeapon, defaultKey: 'e', title: 'Next weapon', hint: [] },
  { command: keyCommands.inviteFriends, defaultKey: 'F7', title: 'Invite friends', hint: ['Copies a link', 'to your game'] },
  { command: keyCommands.talk, defaultKey: 'g', title: 'Talk', hint: ['Hold it while', 'you speak'] },
];

/** The line above the cards: how to get around and shoot, for those who are new to it. */
const BASIC_KEYS: ReadonlyArray<{ readonly title: string; readonly keys: readonly KeyHint[] }> = [
  {
    title: 'Move',
    keys: [
      { command: '+forward', defaultKey: 'w' },
      { command: '+moveleft', defaultKey: 'a' },
      { command: '+back', defaultKey: 's' },
      { command: '+moveright', defaultKey: 'd' },
    ],
  },
  { title: 'Jump', keys: [{ command: '+jump', defaultKey: 'SPACE' }] },
  { title: 'Attack', keys: [{ command: '+attack', defaultKey: 'MOUSE1' }] },
];

/** How a key is drawn. */
interface KeyStyle {
  readonly height: number;
  /** The front side of the key, which is seen below its top. */
  readonly frontHeight: number;
  /** The scale of its name, less when the name is too long for the key. */
  readonly nameScale: number;
}

// All positions are in Hellwave's menu space, see `MenuCommon.getViewport()`.
const LOGO_WIDTH = 280;
const LOGO_Y = 20;

const BASIC_KEYS_Y = 72;
const SMALL_KEY: KeyStyle = { height: 16, frontHeight: 2, nameScale: 1 };
const SMALL_KEY_MIN_WIDTH = 16;
const SMALL_KEY_PADDING = 4;
const SMALL_KEY_GAP = 3;
/** Between the keys of the line and what they do, and from there to the next keys. */
const BASIC_TITLE_GAP = 8;
const BASIC_GROUP_GAP = 32;

const COLUMNS = 3;
const CARD_WIDTH = 188;
const CARD_HEIGHT = 44;
const CARD_GAP = 8;
const GRID_WIDTH = COLUMNS * CARD_WIDTH + (COLUMNS - 1) * CARD_GAP;
const GRID_X = (VIEWPORT_WIDTH - GRID_WIDTH) / 2;
const GRID_Y = 98;

const KEY_WIDTH = 44;
const LARGE_KEY: KeyStyle = { height: 34, frontHeight: 4, nameScale: 2 };
const KEY_MARGIN = 8;
const KEY_BORDER = 1;
/** What the name of a key leaves free on both sides together. */
const KEY_NAME_MARGIN = 6;

const TEXT_X = KEY_MARGIN + KEY_WIDTH + 8;
const CHARACTER_SIZE = 8;
const LINE_HEIGHT = 11;
/** Between the title and the hint of a card. */
const HINT_GAP = 4;

const TIP_Y = 254;

const BAR_Y = 312;
const BAR_HEIGHT = 10;
const BAR_BORDER = 1;
const BAR_TEXT_Y = BAR_Y - 14;

const CARD_COLOR = new Vector(0.13, 0.11, 0.1);
const KEY_BORDER_COLOR = new Vector(0.5, 0.45, 0.4);
const KEY_FRONT_COLOR = new Vector(0.17, 0.14, 0.12);
const KEY_TOP_COLOR = new Vector(0.27, 0.23, 0.19);
/** The glow of the logo. */
const BAR_COLOR = new Vector(0.92, 0.42, 0.1);

const WHITE = new Vector(1.0, 1.0, 1.0);
const LIGHT_GRAY = new Vector(0.65, 0.65, 0.65);
const GRAY = new Vector(0.5, 0.5, 0.5);

/**
 * What the player sees while a game loads: the keys as they are bound right now, a tip, and how far it is.
 *
 * It looks like a page of the menu but is none, and the drawing functions of the menu work in the space of the page that is
 * open. So it works out the place of everything on the screen itself. One is made for every frame, for the size the screen has.
 */
export default class LoadingScreen {
  readonly #engine: ClientEngineAPI;
  readonly #scale: number;
  readonly #originX: number;
  readonly #originY: number;

  constructor(engine: ClientEngineAPI) {
    const { width, height } = engine.Screen;
    const { scale, originX, originY } = MenuCommon.getViewport(engine).resolve(width, height);

    this.#engine = engine;
    this.#scale = scale;
    this.#originX = originX;
    this.#originY = originY;
  }

  /**
   * Draws the whole screen, on black.
   * @param progress How far the loading is, `null` when it has not started.
   */
  draw(progress: LoadingProgress | null): void {
    this.#drawLogo();

    for (const [index, card] of KEY_CARDS.entries()) {
      const row = Math.floor(index / COLUMNS);
      const cardsInRow = Math.min(COLUMNS, KEY_CARDS.length - row * COLUMNS);
      const rowWidth = cardsInRow * (CARD_WIDTH + CARD_GAP) - CARD_GAP;

      // the last row is in the middle when it is not full
      this.#drawCard(card, MenuCommon.centerX(0, VIEWPORT_WIDTH, rowWidth) + (index % COLUMNS) * (CARD_WIDTH + CARD_GAP), GRID_Y + row * (CARD_HEIGHT + CARD_GAP));
    }

    this.#drawBasicKeys();

    // the clocks of the engine API do not go on while a map loads
    for (const [index, line] of LoadingTips.current(performance.now() / 1000).entries()) {
      this.#drawCenteredText(0, VIEWPORT_WIDTH, TIP_Y + index * LINE_HEIGHT, line, { color: LIGHT_GRAY });
    }

    this.#drawProgress(progress?.percentage ?? 0, progress?.message ?? 'Loading');
  }

  #drawLogo(): void {
    const x = (VIEWPORT_WIDTH - LOGO_WIDTH) / 2;

    if (!Logo.draw(this.#engine, this.#toScreenX(x), this.#toScreenY(LOGO_Y), LOGO_WIDTH * this.#scale)) {
      this.#drawCenteredText(0, VIEWPORT_WIDTH, LOGO_Y, 'HELLWAVE', { scale: 3 });
    }
  }

  /** Draws the line of small keys, in the middle however wide their names make them. */
  #drawBasicKeys(): void {
    const groups = BASIC_KEYS.map(({ title, keys }) => {
      const names = keys.map((hint) => this.#findKey(hint));
      const widths = names.map((name) => Math.max(SMALL_KEY_MIN_WIDTH, this.#measureText(name ?? '?') + 2 * SMALL_KEY_PADDING));
      const keysWidth = widths.reduce((sum, width) => sum + width + SMALL_KEY_GAP, -SMALL_KEY_GAP);

      return { title, names, widths, width: keysWidth + BASIC_TITLE_GAP + this.#measureText(title) };
    });
    const lineWidth = groups.reduce((sum, { width }) => sum + width + BASIC_GROUP_GAP, -BASIC_GROUP_GAP);
    let groupX = MenuCommon.centerX(0, VIEWPORT_WIDTH, lineWidth);

    for (const { title, names, widths, width } of groups) {
      let x = groupX;

      for (const [index, name] of names.entries()) {
        this.#drawKey(name, x, BASIC_KEYS_Y, widths[index], SMALL_KEY);
        x += widths[index] + SMALL_KEY_GAP;
      }

      this.#drawText(x - SMALL_KEY_GAP + BASIC_TITLE_GAP, BASIC_KEYS_Y + (SMALL_KEY.height - CHARACTER_SIZE) / 2, title, { color: LIGHT_GRAY });
      groupX += width + BASIC_GROUP_GAP;
    }
  }

  #drawCard(card: KeyCard, x: number, y: number): void {
    const textHeight = CHARACTER_SIZE + (card.hint.length > 0 ? HINT_GAP + card.hint.length * LINE_HEIGHT : 0);
    const textY = y + (CARD_HEIGHT - textHeight) / 2;

    this.#fill(x, y, CARD_WIDTH, CARD_HEIGHT, CARD_COLOR);
    this.#drawKey(this.#findKey(card), x + KEY_MARGIN, y + (CARD_HEIGHT - LARGE_KEY.height) / 2, KEY_WIDTH, LARGE_KEY);
    this.#drawText(x + TEXT_X, textY, card.title);

    for (const [index, line] of card.hint.entries()) {
      this.#drawText(x + TEXT_X, textY + LINE_HEIGHT + HINT_GAP + index * LINE_HEIGHT, line, { color: LIGHT_GRAY });
    }
  }

  /**
   * @returns The key to show, `null` when the player has none for it.
   */
  #findKey({ command, defaultKey }: KeyHint): string | null {
    const keys = this.#engine.Key.GetKeysForBinding(command);

    return keys.includes(defaultKey) ? defaultKey : keys[0] ?? null;
  }

  #drawKey(key: string | null, x: number, y: number, width: number, { height, frontHeight, nameScale }: KeyStyle): void {
    const name = key?.toUpperCase() ?? '?';
    const scale = Math.min(nameScale, (width - KEY_NAME_MARGIN) / (name.length * CHARACTER_SIZE));
    const topHeight = height - frontHeight;

    this.#fill(x, y, width, height, KEY_BORDER_COLOR);
    this.#fill(x + KEY_BORDER, y + KEY_BORDER, width - 2 * KEY_BORDER, height - 2 * KEY_BORDER, KEY_FRONT_COLOR);
    this.#fill(x + KEY_BORDER, y + KEY_BORDER, width - 2 * KEY_BORDER, topHeight - KEY_BORDER, KEY_TOP_COLOR);
    this.#drawCenteredText(x, width, y + (topHeight - CHARACTER_SIZE * scale) / 2, name, {
      scale,
      color: key === null ? GRAY : WHITE,
      highlighted: key !== null,
    });
  }

  #drawProgress(percentage: number, message: string): void {
    const percentageText = `${percentage.toFixed(0)}%`;
    const innerWidth = GRID_WIDTH - 2 * BAR_BORDER;

    this.#drawText(GRID_X, BAR_TEXT_Y, message, { color: LIGHT_GRAY });
    this.#drawText(GRID_X + GRID_WIDTH - this.#measureText(percentageText), BAR_TEXT_Y, percentageText, { highlighted: true });

    this.#fill(GRID_X, BAR_Y, GRID_WIDTH, BAR_HEIGHT, KEY_BORDER_COLOR);
    this.#fill(GRID_X + BAR_BORDER, BAR_Y + BAR_BORDER, innerWidth, BAR_HEIGHT - 2 * BAR_BORDER, CARD_COLOR);
    this.#fill(GRID_X + BAR_BORDER, BAR_Y + BAR_BORDER, innerWidth * Math.min(1, percentage / 100), BAR_HEIGHT - 2 * BAR_BORDER, BAR_COLOR);
  }

  #toScreenX(x: number): number {
    return Math.round(this.#originX + x * this.#scale);
  }

  #toScreenY(y: number): number {
    return Math.round(this.#originY + y * this.#scale);
  }

  /** Fills a rectangle from one whole pixel to another, so that neighbors touch and borders are equally thick. */
  #fill(x: number, y: number, width: number, height: number, color: Vector): void {
    const left = this.#toScreenX(x);
    const top = this.#toScreenY(y);

    this.#engine.DrawRect(left, top, this.#toScreenX(x + width) - left, this.#toScreenY(y + height) - top, color);
  }

  #measureText(text: string, scale = 1): number {
    return MenuCommon.measureTextAt(this.#scale, text, scale);
  }

  #drawText(x: number, y: number, text: string, { scale = 1, color, highlighted = false }: TextStyle = {}): void {
    this.#engine.DrawString(this.#toScreenX(x), this.#toScreenY(y), highlighted ? MenuCommon.highlight(text) : text, scale * this.#scale, color);
  }

  #drawCenteredText(containerX: number, containerWidth: number, y: number, text: string, style: TextStyle = {}): void {
    this.#drawText(MenuCommon.centerX(containerX, containerWidth, this.#measureText(text, style.scale)), y, text, style);
  }
}
