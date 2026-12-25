import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import Vector from '../../../../shared/Vector.ts';
import { asClientEngineAPI, createMockClientEngine, type MockClientEngine } from '../../../id1/test/client/fixtures.ts';
import { createHellwaveGame, type HellwaveGameStub } from './fixtures.ts';
import { addTurretPreviewEngine, type GhostStub, type TurretPreviewEngine } from './turret-preview-fixtures.ts';

await import('../../../id1/GameAPI.ts');

const { intermissionMode, turretPreview } = await import('../../Defs.ts');
const { default: TurretPreview } = await import('../../client/TurretPreview.ts');
const { TurretEntity } = await import('../../entity/Turret.ts');

const START = 'turret preview';
const END = 'turret stop';
/** The player of a test stands at (0, 0, 24) and looks along x. */
const POSE = '0 0 24 0 0';

void describe('TurretPreview', () => {
  let engine: MockClientEngine;
  let world: TurretPreviewEngine;
  let game: HellwaveGameStub;
  let preview: InstanceType<typeof TurretPreview>;
  /** How high the floor is, `-Infinity` for a hole. */
  let floor: number;

  beforeEach(() => {
    floor = 0;
    engine = createMockClientEngine();
    world = addTurretPreviewEngine(engine, (start, end) => {
      const hits = floor >= end[2];

      return { fraction: hits ? (start[2] - floor) / (start[2] - end[2]) : 1, point: new Vector(end[0], end[1], hits ? floor : end[2]), solid: { start: false } };
    });
    game = createHellwaveGame(engine);
    preview = new TurretPreview(game, asClientEngineAPI(engine));
    preview.activate();
    TurretPreview.Init(asClientEngineAPI(engine));
  });

  /** The engine runs a command of a key. */
  function run(command: '+hw_turret' | '-hw_turret'): void {
    void engine.commands.get(command)!('120');
  }

  /** The server answers and a frame is drawn. */
  function frame(answer: number = game.clientdata.turret_preview, text = ''): void {
    game.clientdata.turret_preview = answer;
    game.clientdata.turret_preview_text = text;
    engine.Time.local += 0.016;
    engine.drawStrings.length = 0;
    engine.drawRects.length = 0;
    preview.update();
    preview.draw();
  }

  /** @returns What was sent to the server since the last time it was asked. */
  function takeSent(): string[] {
    return world.sent.splice(0).map((command) => command.join(' '));
  }

  /** @returns The ghost on the screen, `null` for none. */
  function visibleGhost(): GhostStub | null {
    return world.ghosts.find((ghost) => !ghost.isFree && ghost.alpha > 0) ?? null;
  }

  void test('shows the turret while the key is held, and builds once when it is let go, however often the engine says so', () => {
    run('+hw_turret');
    frame(turretPreview.free, 'Q5000');

    assert.deepEqual(takeSent(), [START]);
    assert.notEqual(visibleGhost(), null);
    assert.deepEqual(engine.drawStrings.map(({ text }) => text), ['Q5000']);

    run('-hw_turret');
    run('-hw_turret');
    frame(turretPreview.none);

    assert.deepEqual(takeSent(), [`turret build ${POSE}`]);
    assert.equal(visibleGhost(), null);
    assert.deepEqual(engine.drawStrings, []);
  });

  void test('a tap leaves it to the server what to do, which has not answered yet', () => {
    run('+hw_turret');
    run('-hw_turret');

    assert.deepEqual(takeSent(), [START, `turret use ${POSE}`]);
  });

  void test('letting go asks for the ghost on the screen, wherever the player has got to since', () => {
    run('+hw_turret');
    world.player.origin.setTo(10.1, 20.7, 24.03125);
    engine.View.angles.setTo(12.3, 45.6, 0);
    frame(turretPreview.free);
    const shown = [...world.player.origin, engine.View.angles[0], engine.View.angles[1]];
    takeSent();

    world.player.origin.setTo(30, 20, 24);
    engine.View.angles.setTo(0, 90, 0);
    run('-hw_turret');

    assert.deepEqual(world.sent[0]!.slice(2).map(Number), shown, 'down to the last bit');
  });

  void test('the ghost goes where the player goes and looks', () => {
    run('+hw_turret');
    frame(turretPreview.free);
    const before = visibleGhost()!.origin.copy();

    world.player.origin.setTo(100, 0, 24);
    frame();
    assert.deepEqual([...visibleGhost()!.origin.copy().subtract(before)], [100, 0, 0]);

    engine.View.angles[1] = 90;
    frame();
    assert.deepEqual([...visibleGhost()!.origin].slice(0, 2).map(Math.round), [100, 64]);
    assert.equal(world.ghosts.length, 1);
  });

  void test('a blocked place shows the red ghost and the reason, and letting go builds nothing', () => {
    run('+hw_turret');
    frame(turretPreview.free);
    assert.equal(visibleGhost()!.model?.name, TurretEntity.ghostModels.free);
    frame(turretPreview.blocked, 'Not in the shop');

    assert.equal(visibleGhost()!.model?.name, TurretEntity.ghostModels.blocked);
    assert.equal(world.ghosts.length, 1);
    assert.deepEqual(engine.drawStrings.map(({ text }) => text), ['Not in the shop']);

    takeSent();
    run('-hw_turret');
    assert.deepEqual(takeSent(), [END]);
  });

  void test('the line has a dark plate behind it, which reaches around all of it', () => {
    run('+hw_turret');
    frame(turretPreview.blocked, 'You need Q1200 more for a turret');

    const [{ x, y, text, scale }] = engine.drawStrings;
    const [plate] = engine.drawRects;
    assert.ok(plate.x < x && plate.x + plate.width > x + text.length * 8 * scale);
    assert.ok(plate.y < y && plate.y + plate.height > y + 8 * scale);
    assert.ok(plate.alpha > 0 && plate.alpha < 1);
  });

  void test('a place that is good again is green again', () => {
    run('+hw_turret');
    frame(turretPreview.blocked, 'Not in the shop');
    frame(turretPreview.free, 'Q5000');

    assert.equal(visibleGhost()!.model?.name, TurretEntity.ghostModels.free);
  });

  void test('until the server has answered the ghost is green, but fainter', () => {
    run('+hw_turret');
    frame(turretPreview.none);
    const { alpha, model } = visibleGhost()!;
    assert.equal(model?.name, TurretEntity.ghostModels.free);

    frame(turretPreview.free, 'Q5000');
    assert.ok(alpha < visibleGhost()!.alpha);
  });

  void test('without its model there is no ghost yet, and it comes when the model has loaded', () => {
    const { FindModel } = engine as unknown as { FindModel: (name: string) => unknown };
    Object.assign(engine, { FindModel: () => null });
    run('+hw_turret');
    frame(turretPreview.free, 'Q5000');
    assert.equal(visibleGhost(), null);

    Object.assign(engine, { FindModel });
    frame();
    assert.notEqual(visibleGhost(), null);
  });

  void test('aimed at a turret of your own there is no ghost, and letting go sells', () => {
    run('+hw_turret');
    frame(turretPreview.free);
    frame(turretPreview.sale, 'Sell for Q1850');

    assert.equal(visibleGhost(), null);
    assert.deepEqual(engine.drawStrings.map(({ text }) => text), ['Sell for Q1850']);

    takeSent();
    run('-hw_turret');
    assert.deepEqual(takeSent(), [`turret sell ${POSE}`]);
  });

  void test('over a hole there is no ghost, also while the server still calls the last place free', () => {
    run('+hw_turret');
    frame(turretPreview.free, 'Q5000');
    floor = -Infinity;
    frame();

    assert.equal(visibleGhost(), null);
    assert.deepEqual(engine.drawStrings, []);
  });

  void test('looking up puts it away, looking down again brings it back', () => {
    run('+hw_turret');
    frame(turretPreview.free, 'Q5000');
    engine.View.angles[0] = -60;
    frame(turretPreview.free, 'Q5000');
    assert.equal(visibleGhost(), null);
    assert.deepEqual(engine.drawStrings, []);

    engine.View.angles[0] = 0;
    frame();
    assert.notEqual(visibleGhost(), null);

    engine.View.angles[0] = -60;
    takeSent();
    run('-hw_turret');
    assert.deepEqual(takeSent(), [END]);
  });

  const interruptions: Record<string, () => void> = {
    'a menu opens': () => { engine.Menu.IsOpen = () => true; },
    'the player dies': () => { game.clientdata.health = 0; },
    'the player watches': () => { game.clientdata.spectating = true; },
    'the map is over': () => { engine.Session.intermission = intermissionMode.MAP_EXIT; },
  };

  for (const [name, interrupt] of Object.entries(interruptions)) {
    void test(`ends without building when ${name}, whether a frame comes before the key is let go or not`, () => {
      run('+hw_turret');
      frame(turretPreview.free);
      takeSent();
      interrupt();
      run('-hw_turret');
      assert.deepEqual(takeSent(), [END]);

      run('+hw_turret');
      assert.deepEqual(takeSent(), [], 'it does not start either');
      assert.equal(visibleGhost(), null);
    });

    void test(`is gone in the next frame when ${name}, and letting go does nothing more`, () => {
      run('+hw_turret');
      frame(turretPreview.free);
      takeSent();
      interrupt();
      frame();
      assert.equal(visibleGhost(), null);
      assert.deepEqual(takeSent(), [END]);

      run('-hw_turret');
      assert.deepEqual(takeSent(), []);
    });
  }

  void test('the end of the map takes the ghost away, and the key does nothing until the next one', () => {
    run('+hw_turret');
    frame(turretPreview.free);
    takeSent();
    preview.dispose();

    assert.equal(visibleGhost(), null);
    run('-hw_turret');
    run('+hw_turret');
    assert.deepEqual(takeSent(), []);
  });
});
