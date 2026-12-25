import type { ClientEngineAPI } from '../../../shared/GameInterfaces.ts';

import Vector from '../../../shared/Vector.ts';

/** Pixels of one character at a scale of 1, in both directions. */
export const CHARACTER_SIZE = 8;

/** How far the plate reaches beyond the text in pixels, and how dark it is. */
const PLATE_MARGIN = 6;
const PLATE_ALPHA = 0.6;
const COLOR_PLATE = new Vector(0.0, 0.0, 0.0);

/**
 * Draws a line of text on a dark plate, to be read whatever is behind it.
 * @param engine The client engine API.
 * @param centerX The middle of the line.
 * @param y The upper edge of the text.
 * @param text The line.
 * @param scale The size of the text.
 * @param color The color of the text.
 */
export function drawPlatedText(engine: ClientEngineAPI, centerX: number, y: number, text: string, scale: number, color: Vector): void {
  const height = CHARACTER_SIZE * scale;
  const width = text.length * height;
  const x = centerX - width / 2;

  engine.DrawRect(x - PLATE_MARGIN, y - PLATE_MARGIN, width + 2 * PLATE_MARGIN, height + 2 * PLATE_MARGIN, COLOR_PLATE, PLATE_ALPHA);
  engine.DrawString(x, y, text, scale, color);
}
