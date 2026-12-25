import type { ClientEngineAPI } from '../../../shared/GameInterfaces.ts';

import Vector from '../../../shared/Vector.ts';

import { formatMoney } from '../Defs.ts';
import KillStreaks from '../helper/KillStreaks.ts';
import { CHARACTER_SIZE } from './drawPlatedText.ts';

/** Where the display begins, as a part of the screen's height: below the crosshair and the line of the turret preview. */
const TOP = 0.6;

/** The size of the name. Whole numbers only, in between the letters lose lines. */
const NAME_SCALE = 4;

/** How much bigger the name is right after a new step, and how long it takes to get back to its size, in seconds. */
const POP_SCALE = 2;
const POP_TIME = 0.2;

const DETAILS_SCALE = 2;

/** Pixels. */
const GAP = 8;
const BAR_WIDTH = 160;
const BAR_HEIGHT = 6;
const BAR_BORDER = 1;
const SHADOW_OFFSET = 2;

/** Seconds the text stays after the time ran out, getting darker: text cannot be see-through. */
const FADE_TIME = 0.5;
const FADE_BRIGHTNESS = 0.25;

const COLOR_BLACK = new Vector(0.0, 0.0, 0.0);
const BAR_BACK_ALPHA = 0.7;

/** What the server said last about the streak of the player. */
interface Streak {
  readonly kills: number;
  readonly bonus: number;
  /** Game time. */
  readonly endingTime: number;
  readonly shownSince: number;
}

/** @returns White for the first step of a streak, over yellow and orange to red for the last. */
function getColor(kills: number): Vector {
  const heat = Math.min(1.0, (kills - KillStreaks.FIRST_STEP) / (KillStreaks.LAST_STEP - KillStreaks.FIRST_STEP));

  return new Vector(1.0, 1.0 - heat, Math.max(0.0, 1.0 - 2.0 * heat));
}

/**
 * The kill streak of the player: its name, what it has brought and the time left, below the crosshair, and what the announcer has to call.
 */
export default class KillStreakDisplay {
  readonly #engine: ClientEngineAPI;

  #streak: Streak | null = null;

  /** The step the announcer has not called yet, `null` for none. */
  #nextCall: number | null = null;

  constructor(engine: ClientEngineAPI) {
    this.#engine = engine;
  }

  /**
   * The streak grew.
   * @param kills The kills of the streak.
   * @param bonus What the streak has brought so far on top of the flat reward.
   * @param endingTime The game time at which it is over.
   */
  update(kills: number, bonus: number, endingTime: number): void {
    const now = this.#engine.Time.game;
    const isContinued = this.#streak !== null && kills > this.#streak.kills && now <= this.#streak.endingTime;
    const killsBefore = isContinued ? this.#streak!.kills : 0;

    this.#streak = { kills, bonus, endingTime, shownSince: now };
    this.#nextCall = KillStreaks.getCall(killsBefore, kills) ?? this.#nextCall;
  }

  /**
   * Asked once per frame, so that whatever arrived since the last one is a single call, for the highest step of it.
   * @returns The step the announcer calls now, see `KillStreaks.getCall()`, `null` for none. It is not returned again.
   */
  takeCall(): number | null {
    const call = this.#nextCall;
    this.#nextCall = null;

    return call;
  }

  draw(): void {
    const now = this.#engine.Time.game;

    if (this.#streak === null || now >= this.#streak.endingTime + FADE_TIME) {
      return;
    }

    const { kills, bonus, endingTime, shownSince } = this.#streak;
    const { width, height } = this.#engine.Screen;
    const centerX = width / 2;
    const faded = Math.max(0.0, now - endingTime) / FADE_TIME;
    const brightness = 1.0 - faded * (1.0 - FADE_BRIGHTNESS);
    const color = getColor(kills).multiply(brightness);
    const detailsColor = new Vector(brightness, brightness, brightness); // small and red would be hard to read

    // the name grows around its middle, in room that is always kept free for it
    const nameHeight = CHARACTER_SIZE * (NAME_SCALE + POP_SCALE);
    const popped = Math.max(0.0, 1.0 - (now - shownSince) / POP_TIME);
    const nameScale = NAME_SCALE + Math.ceil(POP_SCALE * popped);
    let y = Math.floor(height * TOP);

    this.#drawText(centerX, y + (nameHeight - CHARACTER_SIZE * nameScale) / 2, KillStreaks.nameOf(kills)!.toUpperCase(), nameScale, color);
    y += nameHeight;

    this.#drawText(centerX, y, `x${kills}  +${formatMoney(bonus)}`, DETAILS_SCALE, detailsColor);
    y += CHARACTER_SIZE * DETAILS_SCALE + GAP;

    if (now < endingTime) {
      this.#drawBar(centerX, y, (endingTime - now) / (endingTime - shownSince), color);
    }
  }

  #drawText(centerX: number, y: number, text: string, scale: number, color: Vector): void {
    const x = Math.floor(centerX - text.length * CHARACTER_SIZE * scale / 2);

    this.#engine.DrawString(x + SHADOW_OFFSET, y + SHADOW_OFFSET, text, scale, COLOR_BLACK);
    this.#engine.DrawString(x, y, text, scale, color);
  }

  /** @param timeLeft The part of the time that is left, from 1 to 0. */
  #drawBar(centerX: number, y: number, timeLeft: number, color: Vector): void {
    const x = centerX - BAR_WIDTH / 2;

    this.#engine.DrawRect(x - BAR_BORDER, y - BAR_BORDER, BAR_WIDTH + 2 * BAR_BORDER, BAR_HEIGHT + 2 * BAR_BORDER, COLOR_BLACK, BAR_BACK_ALPHA);
    this.#engine.DrawRect(x, y, BAR_WIDTH * timeLeft, BAR_HEIGHT, color);
  }
}
