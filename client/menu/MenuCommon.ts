import type { Action, BitmapFont, ClientEngineAPI, MenuItem, MenuViewport } from '../../../../shared/GameInterfaces.ts';

import Vector from '../../../../shared/Vector.ts';

// Generic wrapped small-text line height (virtual menu-space units) -- shared by the map picker's
// card labels (NewGameMenu) and the new-game settings screen's selected-map label
// (NewGameSettingsMenu), both of which reuse MenuCommon.wrapLabel.
export const LABEL_LINE_HEIGHT = 8;

// Shared header-font glyph height -- ties together Menu.ts's LoadBitmapFont config and the
// heightOverride ProfileMenu/NewGameSettingsMenu give their own trailing action button, so all
// three stay in lockstep with the actual atlas.
export const HEADER_FONT_GLYPH_HEIGHT = 16;

// hellwave's own virtual menu-space, replacing the classic 320x200 inherited from id1 for every
// page hellwave owns (see plans/menu-virtual-resolution.md) -- wide enough for the sidebar +
// live session list composition without letterboxing on a modern widescreen display. 'contain'
// (not integer-scaled) since hellwave's art is smooth hi-res PNG/JPG, not palette-indexed pixel
// art, so there's no nearest-neighbor crispness to protect.
//
// Deliberately *not* 1280x720: at a real browser window size, 1280x720 lands so close to 1:1
// (VID pixels : virtual units) that text/logos rendered at their native virtual-unit size came
// out roughly native-texture-pixel-for-pixel -- legible, but small relative to how much of the
// screen the layout itself claims. Every page's own position/spacing constants below are halved
// to match, so on-screen *positions* are unchanged from the 1280x720 pass; only the *content*
// drawn at each position (conchars/header-font text, the hi-res logo) renders at ~2x pixel size,
// since those draw calls scale with the viewport's resolved scale, not with a page's own
// constants.
export const VIEWPORT_WIDTH = 640;
export const VIEWPORT_HEIGHT = 360;

// Shared corner margin for a page's single primary call-to-action button (New Game settings'
// "Start!", the profile page's "Continue"/"Accept") -- styled like the main menu's sidebar items
// (header font, hover-color focus feedback) and pinned to the bottom-right rather than stacked in
// with the rest of the page's fields, mirroring the page-agnostic Back button's bottom-left
// corner. Position itself is derived per page via `MenuCommon.getViewport(engineAPI).anchor(...)`
// instead of a hand-tuned absolute constant.
const BOTTOM_RIGHT_BUTTON_MARGIN = 8;

// Focused-item hover border -- shared by the map picker's cards (NewGameMenu) and the main menu's
// session rows (MainMenu). Sampled from gfx/header-font.png's hover/focused row (variant 0) so the
// two focus cues visually match.
const HOVER_BORDER_COLOR = new Vector(0.733, 0.733, 0.733); // new Vector(171 / 255, 231 / 255, 255 / 255);
const HOVER_BORDER_THICKNESS = 1;

// A character of the console font, in virtual menu-space units at scale 1.
const CHARACTER_SIZE = 8;

// The console font has every printable character twice: 128 further on in its second color.
const HIGHLIGHTED_CHARACTER_OFFSET = 128;

/** How {@link MenuCommon.drawText} draws a text. */
export interface TextStyle {
  /** 1 (the default) is the size of `Menu.Print`. */
  readonly scale?: number;
  /** Tints the characters, white (the default) leaves them as they are. */
  readonly color?: Vector;
  /** Uses the font's second color, the one `Menu.Print` uses. */
  readonly highlighted?: boolean;
}

/**
 * The shape `MenuPage.layout` expects (draw/hit-test against a page's `items`) -- declared
 * locally rather than imported from the engine's `MenuPage.ts`, since game code only depends on
 * `ClientEngineAPI`/`GameInterfaces.ts`, never engine internals directly.
 */
export interface RowLayout {
  draw(items: MenuItem[], focusedIndex: number): void;
  hitTest(items: MenuItem[], px: number, py: number): number | null;
}

/**
 * Small, stateless helpers shared by 2+ hellwave menu pages -- kept separate from any one page's
 * own file so it's obvious at a glance which bits are genuinely cross-cutting versus page-specific.
 */
export default class MenuCommon {
  // Set once by Menu.ts's Init() after `gfx/header-font.png` finishes loading; read by
  // buildTrailingActionLayout to measure a trailing button's label width for right-alignment, and by drawTitle.
  static #font: BitmapFont | null = null;

  // Shared by every hellwave-owned page (main/newgame/newgame_settings/profile/buy) so they all
  // draw in the same virtual space -- built lazily since it needs an engineAPI reference.
  static #viewport: MenuViewport | null = null;

  static setFont(font: BitmapFont): void {
    MenuCommon.#font = font;
  }

  /**
   * hellwave's shared virtual menu-space (see `VIEWPORT_WIDTH`/`VIEWPORT_HEIGHT`), constructed
   * once on first use. Pass this as `viewport` when registering any hellwave-owned page.
   * @returns The shared viewport.
   */
  static getViewport(engineAPI: ClientEngineAPI): MenuViewport {
    if (MenuCommon.#viewport === null) {
      MenuCommon.#viewport = new engineAPI.Menu.MenuViewport({ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, fit: 'contain' });
    }

    return MenuCommon.#viewport;
  }

  /**
   * Convert a virtual menu-space point (in hellwave's own viewport) into the real,
   * resolution-aware screen pixel `engineAPI.DrawPic` expects. Needed whenever a picture has to
   * be drawn through the top-level `DrawPic` (explicit scale) instead of `Menu.DrawPic` (always
   * native-pixel size).
   * @returns The equivalent real screen position.
   */
  static toScreenPosition(engineAPI: ClientEngineAPI, x: number, y: number): { x: number; y: number } {
    return engineAPI.Menu.ToScreenPosition(x, y);
  }

  /**
   * Draw a hollow border (four thin filled rects, not a filled box) around a virtual-space
   * rectangle -- used to highlight the focused map card or session row in place of a text cursor
   * glyph.
   */
  static drawHoverBorder(engineAPI: ClientEngineAPI, x: number, y: number, width: number, height: number): void {
    const t = HOVER_BORDER_THICKNESS;
    const scale = engineAPI.Menu.viewportScale;
    const { x: screenX, y: screenY } = MenuCommon.toScreenPosition(engineAPI, x - t, y - t);
    const screenWidth = (width + t * 2) * scale;
    const screenHeight = (height + t * 2) * scale;
    const screenThickness = t * scale;

    engineAPI.DrawRect(screenX, screenY, screenWidth, screenThickness, HOVER_BORDER_COLOR); // top
    engineAPI.DrawRect(screenX, screenY + screenHeight - screenThickness, screenWidth, screenThickness, HOVER_BORDER_COLOR); // bottom
    engineAPI.DrawRect(screenX, screenY, screenThickness, screenHeight, HOVER_BORDER_COLOR); // left
    engineAPI.DrawRect(screenX + screenWidth - screenThickness, screenY, screenThickness, screenHeight, HOVER_BORDER_COLOR); // right
  }

  /**
   * Greedily wrap `label` onto up to two lines, each clamped to `maxChars` -- map labels
   * ("Doomed computer station") can be longer than a single card is wide.
   * @returns One or two lines, each at most `maxChars` long.
   */
  static wrapLabel(label: string, maxChars: number): string[] {
    if (label.length <= maxChars) {
      return [label];
    }

    const words = label.split(' ');
    let line = '';
    let index = 0;

    while (index < words.length && (line ? `${line} ${words[index]}` : words[index]).length <= maxChars) {
      line = line ? `${line} ${words[index]}` : words[index];
      index++;
    }

    const secondLine = words.slice(index).join(' ');

    return secondLine ? [line, secondLine] : [line];
  }

  /**
   * Center content of `contentWidth` within a container of `containerWidth` starting at
   * `containerX` -- used to center a wrapped label line under a fixed-width picture (the map
   * picker's cards, the new-game settings screen's preview), so both pages align the same way.
   * @returns The content's left-edge x, never left of the container's own left edge.
   */
  static centerX(containerX: number, containerWidth: number, contentWidth: number): number {
    return containerX + Math.max(0, (containerWidth - contentWidth) / 2);
  }

  /**
   * Measures a text the way the engine draws it on the current page: from one character to the next it goes on by whole
   * screen pixels, which is less than the 8 units of a character when the viewport's scale is not a whole number.
   * @returns The width of the text in the console font, in virtual menu-space units.
   */
  static measureText(engineAPI: ClientEngineAPI, text: string, scale = 1): number {
    return MenuCommon.measureTextAt(engineAPI.Menu.viewportScale, text, scale);
  }

  /**
   * Measures a text like {@link MenuCommon.measureText}, for what is drawn outside of a page.
   * @returns The width of the text in the console font, in the units `viewportScale` makes pixels of.
   */
  static measureTextAt(viewportScale: number, text: string, scale = 1): number {
    return text.length * Math.floor(CHARACTER_SIZE * scale * viewportScale) / viewportScale;
  }

  /**
   * @returns The text in the characters of the font's second color.
   */
  static highlight(text: string): string {
    return String.fromCharCode(...Array.from(text, (character: string): number => character.charCodeAt(0) + HIGHLIGHTED_CHARACTER_OFFSET));
  }

  /**
   * Draws a text in the console font, which `Menu.Print` can only do in one size and without a tint.
   */
  static drawText(engineAPI: ClientEngineAPI, x: number, y: number, text: string, { scale = 1, color, highlighted = false }: TextStyle = {}): void {
    const position = MenuCommon.toScreenPosition(engineAPI, x, y);

    engineAPI.DrawString(position.x, position.y, highlighted ? MenuCommon.highlight(text) : text, scale * engineAPI.Menu.viewportScale, color);
  }

  /**
   * Draws a text in the middle of a container, see {@link MenuCommon.drawText}.
   */
  static drawCenteredText(engineAPI: ClientEngineAPI, containerX: number, containerWidth: number, y: number, text: string, style: TextStyle = {}): void {
    MenuCommon.drawText(engineAPI, MenuCommon.centerX(containerX, containerWidth, MenuCommon.measureText(engineAPI, text, style.scale)), y, text, style);
  }

  /**
   * Draws a title in the header font, or in the console font while that has not loaded.
   * @param title An action that is on no page: the engine hands the header font to games only through one. Its label
   * needs to be in capital letters, the font has no others.
   */
  static drawTitle(engineAPI: ClientEngineAPI, x: number, y: number, title: Action): void {
    if (MenuCommon.#font === null) {
      MenuCommon.drawText(engineAPI, x, y, title.label, { scale: HEADER_FONT_GLYPH_HEIGHT / CHARACTER_SIZE });
      return;
    }

    title.font = MenuCommon.#font;
    title.draw(x, y, false);
  }

  /**
   * Build a `RowLayout` for pages shaped like "a stock `VerticalLayout` of `fieldCount` fields,
   * followed by one primary call-to-action button pinned to the shared bottom-right corner" --
   * used by both the New Game settings page (Rounds/Private Game + Start) and the profile page
   * (Name/Vest/Pants + Continue/Accept). The button is measured with the loaded header font
   * (once set via `setFont`) so it can be right-aligned against its own label width, matching the
   * sidebar's header-font styling. The corner position itself comes from `viewport.anchor()`
   * (see `MenuViewport`) instead of a hand-tuned absolute constant.
   * @returns A layout usable directly as `MenuPage`'s `layout`.
   */
  static buildTrailingActionLayout(fieldsLayout: RowLayout, fieldCount: number, viewport: MenuViewport): RowLayout {
    const buttonAnchor = (buttonWidth: number): { x: number; y: number } => (
      viewport.anchor('bottom-right', buttonWidth, HEADER_FONT_GLYPH_HEIGHT, BOTTOM_RIGHT_BUTTON_MARGIN, BOTTOM_RIGHT_BUTTON_MARGIN)
    );

    return {
      draw(rowItems: MenuItem[], focusedIndex: number): void {
        fieldsLayout.draw(rowItems.slice(0, fieldCount), focusedIndex);

        const button = rowItems[fieldCount];
        const buttonWidth = MenuCommon.#font?.measure(button.label) ?? button.label.length * 8;
        const { x, y } = buttonAnchor(buttonWidth);
        button.draw(x, y, focusedIndex === fieldCount);
      },
      hitTest(rowItems: MenuItem[], px: number, py: number): number | null {
        const fieldsHit = fieldsLayout.hitTest(rowItems.slice(0, fieldCount), px, py);
        if (fieldsHit !== null) {
          return fieldsHit;
        }

        const button = rowItems[fieldCount];
        const buttonWidth = MenuCommon.#font?.measure(button.label) ?? button.label.length * 8;
        const { x, y } = buttonAnchor(buttonWidth);

        if (
          button.focusable && px >= x && px < x + buttonWidth
          && py >= y && py < y + button.getHeight()
        ) {
          return fieldCount;
        }

        return null;
      },
    };
  }
}
