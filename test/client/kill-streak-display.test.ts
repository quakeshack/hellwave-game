import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { asClientEngineAPI, createMockClientEngine, type MockClientEngine, type MockSound } from '../../../id1/test/client/fixtures.ts';
import { createClientdata, createHellwaveGame, type HellwaveClientdata } from './fixtures.ts';

await import('../../../id1/GameAPI.ts');

const { clientEvent, clientEventName, intermissionMode } = await import('../../Defs.ts');
const { default: HellwaveHUD } = await import('../../client/HUD.ts');
const { default: KillStreakDisplay } = await import('../../client/KillStreakDisplay.ts');

void describe('KillStreakDisplay', () => {
  let engine: MockClientEngine;
  let display: InstanceType<typeof KillStreakDisplay>;

  beforeEach(() => {
    engine = createMockClientEngine({ Screen: { width: 1280, height: 720 }, Time: { game: 10 } });
    display = new KillStreakDisplay(asClientEngineAPI(engine));
  });

  /** @returns The lines on the screen, without their shadows. */
  function draw(): string[] {
    engine.drawStrings.length = 0;
    engine.drawRects.length = 0;
    display.draw();

    return engine.drawStrings.filter((_, i) => i % 2 === 1).map(({ text }) => text);
  }

  void test('calls every step once, and the last one again at 21 and 31 kills', () => {
    const calls: Array<[kills: number, call: number]> = [];

    for (let kills = 2; kills <= 31; kills++) {
      display.update(kills, 0, 13);
      const call = display.takeCall();

      if (call !== null) {
        calls.push([kills, call]);
      }
    }

    assert.deepEqual(calls, [
      [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10],
      [11, 11], [21, 11], [31, 11],
    ]);
    assert.equal(display.takeCall(), null, 'nothing new');
  });

  void test('a blast calls the step it ends at, also when it jumps over the one that is called', () => {
    display.update(2, 10, 13);
    display.takeCall();

    display.update(9, 360, 13);
    assert.equal(display.takeCall(), 9);

    display.update(13, 700, 13);
    assert.equal(display.takeCall(), 11);

    display.update(19, 1300, 13);
    assert.equal(display.takeCall(), null);

    display.update(23, 1700, 13);
    assert.equal(display.takeCall(), 11);
  });

  void test('several steps that arrive within a frame are one call, for the highest', () => {
    for (const kills of [9, 10, 11, 12]) {
      display.update(kills, 0, 13);
    }

    assert.equal(display.takeCall(), 11);
  });

  void test('a new streak is called from its start, also when it begins with more kills than the last one had', () => {
    display.update(12, 650, 13);
    display.takeCall();

    engine.Time.game = 20;
    display.update(13, 750, 23);
    assert.equal(display.takeCall(), 11);

    engine.Time.game = 30;
    display.update(2, 10, 33);
    assert.equal(display.takeCall(), 2);
  });

  void test('shows the name, the kills and what the streak has brought, all centered', () => {
    display.update(4, 60, 13);

    assert.deepEqual(draw(), ['QUADRA KILL', 'x4  +Q60']);

    for (const { x, text, scale } of engine.drawStrings.filter((_, i) => i % 2 === 1)) {
      assert.equal(x + text.length * 8 * scale / 2, 640);
    }
  });

  void test('the bar shrinks with the time that is left', () => {
    display.update(2, 10, 13);
    const widths = [10, 11.5, 12.25].map((time) => {
      engine.Time.game = time;
      draw();

      return engine.drawRects.at(-1)!.width;
    });

    assert.ok(widths[0] > 0);
    assert.deepEqual(widths, [widths[0], widths[0] / 2, widths[0] / 4]);
  });

  void test('when the time has run out, the bar is gone, and the text gets dark and disappears', () => {
    display.update(2, 10, 13);
    engine.Time.game = 12.9;
    draw();
    const [bright] = engine.drawStrings.at(-1)!.color;

    engine.Time.game = 13.4;
    assert.equal(draw().length, 2);
    assert.equal(engine.drawRects.length, 0);
    assert.ok(engine.drawStrings.at(-1)!.color[0] < bright / 2);

    engine.Time.game = 13.5;
    assert.deepEqual(draw(), []);
  });

  void test('stays clear of the crosshair, the line of the turret key and the status bar, also while the name pops', () => {
    for (const [width, height] of [[1280, 720], [1920, 1080]]) {
      Object.assign(engine.Screen, { width, height });

      for (const time of [10, 10.1, 11]) {
        engine.Time.game = 10;
        display.update(11, 550, 13);
        engine.Time.game = time;
        draw();

        // 48 pixels below the middle, 16 high, with a plate that reaches 6 further (`TurretPreview`, `drawPlatedText`)
        assert.ok(engine.drawStrings.every(({ y }) => y >= height / 2 + 48 + 16 + 6), `${height} at ${time}`);
        // the round and the money are written 80 pixels above the status bar, which is 24 high
        assert.ok(engine.drawRects.every((bar) => bar.y + bar.height <= height - 24 - 80), `${height} at ${time}`);
      }
    }
  });
});

void describe('the kill streak on the HUD', () => {
  /**
   * @param clientdata What is different about the player.
   * @param change What else is different.
   * @returns Whether a running streak is on the screen.
   */
  function isShown(clientdata: Partial<HellwaveClientdata> = {}, change: (engine: MockClientEngine) => void = () => {}): boolean {
    const engine = createMockClientEngine();

    HellwaveHUD.Init(asClientEngineAPI(engine));

    try {
      const hud = new HellwaveHUD(createHellwaveGame(engine, { clientdata: createClientdata(clientdata) }), asClientEngineAPI(engine));

      hud.init();
      engine.eventBus.publish(clientEventName(clientEvent.KILL_STREAK), 3, 30, 3);
      change(engine);
      hud.draw();

      return engine.drawStrings.some(({ text }) => text === 'TRIPLE KILL');
    } finally {
      HellwaveHUD.Shutdown(asClientEngineAPI(engine));
    }
  }

  void test('is there while the player fights', () => {
    assert.equal(isShown(), true);
  });

  void test('is not there for the dead, for spectators, in an intermission, or behind a menu', () => {
    assert.equal(isShown({ health: 0 }), false);
    assert.equal(isShown({ spectating: true }), false);
    assert.equal(isShown({}, (engine) => { engine.Session.intermission = intermissionMode.MAP_EXIT; }), false);
    assert.equal(isShown({}, (engine) => { engine.Menu.IsOpen = () => true; }), false);
  });

  void test('the announcer speaks once, in the next frame', () => {
    const engine = createMockClientEngine();
    const game = createHellwaveGame(engine);
    const hud = new HellwaveHUD(game, asClientEngineAPI(engine));
    const calls: MockSound[] = game.sfx.streak;
    const playCounts = (): number[] => calls.map(({ playCount }) => playCount);

    hud.startFrame(); // a client runs frames before the HUD is initialized
    hud.init();
    engine.eventBus.publish(clientEventName(clientEvent.KILL_STREAK), 3, 30, 3);
    hud.startFrame();
    hud.startFrame();

    assert.deepEqual(playCounts(), [0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
