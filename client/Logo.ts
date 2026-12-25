import type { ClientEngineAPI, GLTexture } from '../../../shared/GameInterfaces.ts';

/**
 * The picture with the name of the game, for the main menu and the loading screen.
 */
export default class Logo {
  static #picture: GLTexture | null = null;

  /**
   * Starts to load the picture.
   */
  static Init(engineAPI: ClientEngineAPI): void {
    engineAPI.LoadPicFromFile('gfx/logo.png').then((texture: GLTexture): void => {
      texture.lockTextureMode('GL_LINEAR'); // it is drawn at any size, so it has to scale smoothly
      Logo.#picture = texture;
    }).catch((): void => {
      engineAPI.ConsoleWarning('Couldn\'t load hellwave logo picture.\n');
    });
  }

  static Shutdown(): void {
    Logo.#picture?.free();
    Logo.#picture = null;
  }

  /**
   * Draws the logo as wide as asked, its height follows.
   * @param engineAPI The client engine API.
   * @param x The left edge, in pixels of the screen.
   * @param y The upper edge, in pixels of the screen.
   * @param width The width, in pixels of the screen.
   * @returns False when the picture is not there (yet), for the caller to write the name instead.
   */
  static draw(engineAPI: ClientEngineAPI, x: number, y: number, width: number): boolean {
    if (Logo.#picture === null) {
      return false;
    }

    engineAPI.DrawPic(x, y, Logo.#picture, width / Logo.#picture.width);
    return true;
  }
}
