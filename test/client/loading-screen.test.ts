import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { LoadingProgress } from '../../../../shared/GameInterfaces.ts';
import { asClientEngineAPI, createMockClientEngine } from '../../../id1/test/client/fixtures.ts';

await import('../../../id1/GameAPI.ts');

const { ClientGameAPI } = await import('../../client/ClientAPI.ts');
const { KEY_CARDS } = await import('../../client/LoadingScreen.ts');
const { default: LoadingTips, LOADING_TIPS } = await import('../../client/LoadingTips.ts');

/** The keys of `client.cfg`, with the ones `default.cfg` has for the same command. */
const DEFAULT_KEYS: Readonly<Record<string, readonly string[]>> = {
  '+hw_turret': ['x'],
  'hw_buymenu': ['b'],
  'impulse 20': ['n'],
  'impulse 12': ['q'],
  'impulse 10': ['/', '0', 'e'],
  'invite': ['F7'],
  '+voip': ['g'],
  '+forward': ['UPARROW', 'w'],
  '+moveleft': [',', 'a'],
  '+back': ['DOWNARROW', 's'],
  '+moveright': ['.', 'd'],
  '+jump': ['ENTER', 'SPACE'],
  '+attack': ['CTRL', 'MOUSE1'],
};

/** The console font has its second color 128 characters further on. */
const HIGHLIGHT_OFFSET = 128;

/**
 * Draws the loading screen once.
 * @param options What differs from the defaults: the keys that are bound, the progress, the size of the screen.
 * @returns What was drawn, with texts in the second color in brackets.
 */
function drawLoadingScreen({ keys = {}, progress = { percentage: 40, message: 'Loading models' }, width = 1280, height = 720 }: {
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly progress?: LoadingProgress | null;
  readonly width?: number;
  readonly height?: number;
} = {}) {
  const bindings = { ...DEFAULT_KEYS, ...keys };
  const engine = Object.assign(createMockClientEngine({ Screen: { width, height } }), {
    Key: { GetKeysForBinding: (binding: string): string[] => [...bindings[binding] ?? []] },
  });

  const shown = ClientGameAPI.DrawLoading(asClientEngineAPI(engine), progress);
  const texts = engine.drawStrings.map(({ text }) => (
    text.charCodeAt(0) >= HIGHLIGHT_OFFSET
      ? `[${String.fromCharCode(...Array.from(text, (character) => character.charCodeAt(0) - HIGHLIGHT_OFFSET))}]`
      : text
  ));

  /**
   * @returns What is written on the key of a card: the text right before its title.
   */
  function keyOf(title: string): string {
    const index = texts.indexOf(title);
    assert.ok(index > 0, title);
    return texts[index - 1];
  }

  return { engine, shown, texts, keyOf };
}

void describe('Hellwave loading screen', () => {
  void test('shows the default keys, also where Quake has other keys for the same command', () => {
    const { keyOf, shown } = drawLoadingScreen();

    assert.equal(shown, true); // or the engine draws its own bar on top
    assert.deepEqual(KEY_CARDS.map((card) => [card.title, keyOf(card.title)]), [
      ['Turret', '[X]'],
      ['Buy menu', '[B]'],
      ['Drop money', '[N]'],
      ['Previous weapon', '[Q]'],
      ['Next weapon', '[E]'],
      ['Invite friends', '[F7]'],
      ['Talk', '[G]'],
    ]);
  });

  void test('has a line with the keys to move, jump and attack', () => {
    const { texts } = drawLoadingScreen();

    assert.deepEqual(texts.slice(texts.indexOf('[W]'), texts.indexOf('Attack') + 1), ['[W]', '[A]', '[S]', '[D]', 'Move', '[SPACE]', 'Jump', '[MOUSE1]', 'Attack']);
  });

  void test('keeps that line on the screen and its keys apart, whatever they are called', () => {
    const { engine, texts } = drawLoadingScreen({
      keys: { '+forward': ['MWHEELDOWN'], '+moveleft': ['RIGHTARROW'], '+back': ['BACKSPACE'], '+moveright': [], '+jump': ['MWHEELUP'], '+attack': ['CTRL'] },
    });
    const line = engine.drawStrings.slice(texts.indexOf('[MWHEELDOWN]'), texts.indexOf('Attack') + 1);

    assert.equal(line.length, 9);
    assert.ok(line[0].x >= 0);

    for (const [index, text] of line.entries()) {
      const right = text.x + text.text.length * Math.floor(8 * text.scale);
      assert.ok(right <= (line[index + 1]?.x ?? 1280), texts[texts.indexOf('[MWHEELDOWN]') + index]);
    }
  });

  void test('shows the key the player has bound instead, and a question mark for none', () => {
    const { keyOf } = drawLoadingScreen({ keys: { '+hw_turret': ['MOUSE3'], 'hw_buymenu': [] } });

    assert.equal(keyOf('Turret'), '[MOUSE3]');
    assert.equal(keyOf('Buy menu'), '?');
  });

  void test('keeps every text on its card or on the screen, also the longest name of a key', () => {
    for (const [width, height] of [[1280, 720], [1920, 1080], [1366, 768], [800, 600], [600, 900]]) {
      const { engine } = drawLoadingScreen({ keys: { '+hw_turret': ['RIGHTARROW'] }, width, height });
      const right = (text: { x: number; text: string; scale: number }): number => text.x + text.text.length * Math.floor(8 * text.scale);
      const cards = engine.drawRects.filter((rect) => rect.width > engine.drawRects[1].width * 2 && rect.height > engine.drawRects[1].height);

      assert.equal(cards.length, KEY_CARDS.length);

      for (const text of engine.drawStrings) {
        assert.ok(text.x >= 0 && right(text) <= width, `${text.text} at ${width}x${height}`);

        const card = cards.find((rect) => text.x >= rect.x && text.x < rect.x + rect.width && text.y >= rect.y && text.y < rect.y + rect.height);
        assert.ok(card === undefined || right(text) <= card.x + card.width, `${text.text} on its card at ${width}x${height}`);
      }

      const name = engine.drawStrings.find((text) => text.text.length === 'RIGHTARROW'.length && text.text.charCodeAt(0) >= HIGHLIGHT_OFFSET)!;
      const key = engine.drawRects[1];
      assert.ok(name.x >= key.x && right(name) <= key.x + key.width, `RIGHTARROW on its key at ${width}x${height}`);
    }
  });

  void test('shows a tip, and another one with the next loading', () => {
    const tipOf = (texts: readonly string[]): number => LOADING_TIPS.findIndex((tip) => tip.every((line) => texts.includes(line)));
    // a frame in the game looks for the local player, there is nobody
    const engine = Object.assign(createMockClientEngine(), { IterateEntities: () => [] });
    const clientGame = new ClientGameAPI(asClientEngineAPI(engine));

    for (let loading = 0; loading < 20; loading++) {
      const first = tipOf(drawLoadingScreen().texts);

      assert.ok(first >= 0);
      assert.equal(tipOf(drawLoadingScreen().texts), first, 'the tip stays from frame to frame');

      clientGame.startFrame();
      assert.notEqual(tipOf(drawLoadingScreen().texts), first);
    }
  });

  void test('fills the bar as far as the loading is', () => {
    const barWidths = [0, 50, 100].map((percentage) => {
      const { engine, texts } = drawLoadingScreen({ progress: { percentage, message: 'Loading sounds' } });

      assert.ok(texts.includes('Loading sounds'));
      assert.ok(texts.includes(`[${percentage}%]`));

      const [background, fill] = engine.drawRects.slice(-2);
      return fill.width / background.width;
    });

    assert.deepEqual(barWidths.map((share) => share.toFixed(2)), ['0.00', '0.50', '1.00']);
  });

  void test('has an empty bar for a level change that has not started to load', () => {
    const { engine, texts } = drawLoadingScreen({ progress: null });

    assert.ok(texts.includes('Loading'));
    assert.equal(engine.drawRects.at(-1)?.width, 0);
  });
});

void describe('LoadingTips', () => {
  void test('changes the tip every 30 seconds, never to the same one, and gets to all of them', () => {
    const seen = new Set<readonly string[]>();
    let tip = LoadingTips.current(100000);

    for (let step = 1; step <= 500; step++) {
      const start = 100000 + (step - 1) * 30;

      assert.equal(LoadingTips.current(start + 29.9), tip);

      const next = LoadingTips.current(start + 30);
      assert.notEqual(next, tip);
      tip = next;
      seen.add(tip);
    }

    assert.equal(seen.size, LOADING_TIPS.length);
  });

  void test('has only tips that fit: one or two lines of 72 characters', () => {
    for (const tip of LOADING_TIPS) {
      assert.ok(tip.length === 1 || tip.length === 2);
      assert.deepEqual(tip.filter((line) => line.length > 72), []);
    }
  });
});
