import type { ClientEdict, ClientEngineAPI } from '../../../shared/GameInterfaces.ts';
import type { TurretCaption } from './TurretPreview.ts';

import Vector from '../../../shared/Vector.ts';

import { intermissionMode } from '../Defs.ts';
import { TurretEntity } from '../entity/Turret.ts';
import { CHARACTER_SIZE, drawPlatedText } from './drawPlatedText.ts';
import { getTurretHealth } from './entity/Turret.ts';

/** From how far a label is seen, and over how many of these units it fades in. */
const LABEL_RANGE = 256;
const FADE_RANGE = 64;

/** The size of a label, from up close to as far as it is seen. */
const NEAR_DISTANCE = 64;
const SCALE_NEAR = 2.0;
const SCALE_FAR = 1.0;

/**
 * How far above the origin of the turret the label is: just above the gun. When that is not on the screen, because the player
 * looks down at the turret, it is at the highest place of the turret that is, looked for in steps down to its feet.
 */
const LABEL_HEIGHT = 26;
const LABEL_HEIGHT_MIN = -24;
const LABEL_HEIGHT_STEP = 2;
/** What has to be in view, above the origin of the turret: the gun. */
const SIGHT_HEIGHT = 16;

/** Pixels at a scale of 1. */
const BAR_WIDTH = 80;
const BAR_HEIGHT = 6;
const BAR_BORDER = 1;
const GAP = 4;

/** How near to the upper edge of the screen a label gets, in pixels: a turret that is looked down at has its label above the view. */
const SCREEN_MARGIN = 16;

const COLOR_NAME = new Vector(0.9, 0.9, 0.9);
const COLOR_BAR_BACK = new Vector(0.0, 0.0, 0.0);
const BAR_BACK_ALPHA = 0.7;

/** A label that is to be drawn. */
interface Label {
  readonly text: string;
  readonly isOwn: boolean;
  readonly health: number;
  readonly distance: number;
  /** The middle of its lower edge on the screen. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** 0 for one that is just too far away, 1 for one that is all there. */
  readonly opacity: number;
}

/** @returns The size of the name: whole numbers only, in between the letters lose lines and a `Y` becomes a `V`. */
function getTextScale(scale: number): number {
  return Math.round(scale);
}

/**
 * The names of the owners and the health of the turrets nearby, above each. Unlike the names of players they are not seen
 * through walls: a label belongs to something you can walk up to.
 */
export default class TurretLabel {
  readonly #engine: ClientEngineAPI;

  constructor(engine: ClientEngineAPI) {
    this.#engine = engine;
  }

  /**
   * Draws the labels.
   * @param caption What the turret key would do with the player's own turret, `null` when it is not about that. It goes below the
   * label of the one in the middle of the view.
   * @returns True when the caption was drawn, false when there is none or no label to put it below.
   */
  draw(caption: TurretCaption | null): boolean {
    if (this.#engine.Menu.IsOpen() || this.#engine.Session.intermission !== intermissionMode.NONE) {
      return false;
    }

    const labels = this.#getLabels();
    const captioned = caption === null ? null : this.#findInAim(labels);

    for (const label of labels) {
      this.#drawLabel(label);
    }

    if (caption === null || captioned === null) {
      return false;
    }

    drawPlatedText(this.#engine, captioned.x, captioned.y + GAP * captioned.scale, caption.text, SCALE_NEAR, caption.color);

    return true;
  }

  /** @returns The labels to draw, the nearest first. One that a nearer one covers is left out, both would be unreadable. */
  #getLabels(): Label[] {
    const labels: Label[] = [];

    for (const turret of this.#engine.IterateVisibleEntities((entity: ClientEdict): boolean => entity.classname === TurretEntity.classname)) {
      const label = this.#getLabel(turret);

      if (label !== null) {
        labels.push(label);
      }
    }

    labels.sort((a, b) => a.distance - b.distance);

    const uncovered: Label[] = [];

    for (const label of labels) {
      if (!uncovered.some((nearer) => TurretLabel.#overlaps(label, nearer))) {
        uncovered.push(label);
      }
    }

    return uncovered;
  }

  static #overlaps(one: Label, other: Label): boolean {
    const [oneWidth, oneHeight] = TurretLabel.#getSize(one);
    const [otherWidth, otherHeight] = TurretLabel.#getSize(other);

    return Math.abs(one.x - other.x) < (oneWidth + otherWidth) / 2
      && one.y - oneHeight < other.y
      && other.y - otherHeight < one.y;
  }

  /** @returns The width and the height of a label on the screen. */
  static #getSize({ text, scale }: Label): [number, number] {
    return [
      Math.max(BAR_WIDTH * scale, text.length * CHARACTER_SIZE * getTextScale(scale)),
      (GAP + BAR_HEIGHT) * scale + CHARACTER_SIZE * getTextScale(scale),
    ];
  }

  /** @returns The label of a turret, `null` when it has none now: a wreck, too far away, or not in view. */
  #getLabel(turret: ClientEdict): Label | null {
    const health = getTurretHealth(turret);
    const eyes = this.#engine.View.origin;
    const distance = turret.origin.distanceTo(eyes);

    if (health <= 0.0 || distance >= LABEL_RANGE) {
      return null;
    }

    if (this.#engine.Traceline(eyes, turret.origin.copy().add(new Vector(0.0, 0.0, SIGHT_HEIGHT))).fraction < 1.0) {
      return null;
    }

    const place = this.#findPlace(turret);

    if (place === null) {
      return null;
    }

    const farness = Math.min(1.0, Math.max(0.0, (distance - NEAR_DISTANCE) / (LABEL_RANGE - NEAR_DISTANCE)));
    const scale = SCALE_NEAR + (SCALE_FAR - SCALE_NEAR) * farness;
    const slot = Number(turret.extended.builder_slot ?? 0);

    return {
      text: this.#getText(slot),
      isOwn: slot === this.#engine.View.entityNum,
      health,
      distance,
      x: place[0],
      y: Math.max(place[1], SCREEN_MARGIN + (CHARACTER_SIZE + GAP + BAR_HEIGHT) * scale),
      scale,
      opacity: Math.min(1.0, (LABEL_RANGE - distance) / FADE_RANGE),
    };
  }

  /** @returns Where the label goes on the screen, `null` when nothing of the turret is on it. */
  #findPlace(turret: ClientEdict): Vector | null {
    for (let height = LABEL_HEIGHT; height >= LABEL_HEIGHT_MIN; height -= LABEL_HEIGHT_STEP) {
      const place = this.#engine.WorldToScreen(turret.origin.copy().add(new Vector(0.0, 0.0, height)));

      if (place !== null) {
        return place;
      }
    }

    return null;
  }

  /**
   * @param slot The edict number of the builder, 0 for nobody.
   * @returns Whose turret it is.
   */
  #getText(slot: number): string {
    if (slot === this.#engine.View.entityNum) {
      return 'Your turret';
    }

    if (slot < 1 || slot > this.#engine.Session.maxClients) {
      return 'Turret';
    }

    const { isActive, name } = this.#engine.Session.GetScore(slot - 1);

    return isActive && name !== '' ? `${name}'s turret` : 'Turret';
  }

  /** @returns The label of the player's own turret nearest to the middle of the screen, `null` for none. */
  #findInAim(labels: readonly Label[]): Label | null {
    const middle = this.#engine.Screen.width / 2;
    let nearest: Label | null = null;

    for (const label of labels) {
      if (label.isOwn && (nearest === null || Math.abs(label.x - middle) < Math.abs(nearest.x - middle))) {
        nearest = label;
      }
    }

    return nearest;
  }

  #drawLabel({ text, health, x, y, scale, opacity }: Label): void {
    const width = BAR_WIDTH * scale;
    const height = BAR_HEIGHT * scale;
    const left = x - width / 2;
    const top = y - height;
    // green when it is sound, yellow at half, red at the end
    const color = new Vector(Math.min(1.0, 2.0 * (1.0 - health)), Math.min(1.0, 2.0 * health), 0.1);

    this.#engine.DrawRect(left - BAR_BORDER, top - BAR_BORDER, width + 2 * BAR_BORDER, height + 2 * BAR_BORDER, COLOR_BAR_BACK, BAR_BACK_ALPHA * opacity);
    this.#engine.DrawRect(left, top, width * health, height, color, opacity);

    // text cannot be see-through, so the name comes when the bar has faded in
    if (opacity >= 1.0) {
      const textScale = getTextScale(scale);

      this.#engine.DrawString(x - text.length * CHARACTER_SIZE * textScale / 2, top - GAP * scale - CHARACTER_SIZE * textScale, text, textScale, COLOR_NAME);
    }
  }
}
