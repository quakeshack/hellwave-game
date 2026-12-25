import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { ClientEdict } from '../../../../engine/client/ClientEntities.ts';
import { BaseModel } from '../../../../engine/common/model/BaseModel.ts';
import Vector from '../../../../shared/Vector.ts';
import { asClientEngineAPI, createMockClientEngine, type MockClientEngine } from '../../../id1/test/client/fixtures.ts';

await import('../../../id1/GameAPI.ts');

const { intermissionMode } = await import('../../Defs.ts');
const { TurretEntity, turretRules } = await import('../../entity/Turret.ts');
const { default: TurretLabel } = await import('../../client/TurretLabel.ts');

/** The player whose view it is, and a teammate. */
const OWN_SLOT = 1;
const TEAMMATE_SLOT = 2;

const CAPTION = { text: 'Sell for Q2500', color: new Vector(0, 1, 0) };

void describe('TurretLabel', () => {
  let engine: MockClientEngine;
  let turrets: ClientEdict[];
  let label: InstanceType<typeof TurretLabel>;
  /** Whether a wall is in the way of every line. */
  let isWalled: boolean;

  beforeEach(() => {
    turrets = [];
    isWalled = false;
    engine = createMockClientEngine({
      Screen: { width: 1280, height: 720 },
      View: { entityNum: OWN_SLOT, origin: new Vector(0, 0, 46) },
      Session: {
        maxClients: 4,
        GetScore: (slot: number) => ({ isActive: slot + 1 === TEAMMATE_SLOT, name: slot + 1 === TEAMMATE_SLOT ? 'Ranger' : '', frags: 0, ping: 0, colors: 0 }),
      },
      // y goes to the side, what is far away is higher up
      WorldToScreen: (point: Vector) => new Vector(640 - 4 * point[1], 360 - point[2], 0),
    }, { visibleEntities: turrets });
    Object.assign(engine, { Traceline: () => ({ fraction: isWalled ? 0.5 : 1 }) });
    label = new TurretLabel(asClientEngineAPI(engine));
  });

  /**
   *
   */
  /** @returns A turret ahead of the player, built by who has the slot. */
  function addTurret(slot: number, { distance = 100, side = 0, health = turretRules.health }: { distance?: number; side?: number; health?: number } = {}): ClientEdict {
    const turret = new ClientEdict(10 + turrets.length);

    turret.classname = TurretEntity.classname;
    turret.model = new BaseModel(TurretEntity._model);
    turret.origin.setTo(distance, side, 24);
    turret.extended.health = health;
    turret.extended.builder_slot = slot;
    turrets.push(turret);

    return turret;
  }

  /** @returns The lines that are drawn. */
  function draw(caption: typeof CAPTION | null = null): string[] {
    engine.drawStrings.length = 0;
    engine.drawRects.length = 0;
    label.draw(caption);

    return engine.drawStrings.map(({ text }) => text);
  }

  void test('says whose turret it is', () => {
    addTurret(OWN_SLOT, { side: -150 });
    addTurret(TEAMMATE_SLOT, { side: -75 });
    addTurret(0);
    addTurret(3, { side: 75 }); // a slot nobody plays in

    assert.deepEqual(draw().toSorted(), ['Ranger\'s turret', 'Turret', 'Turret', 'Your turret']);
  });

  void test('has a bar as long as the health, green to red', () => {
    const turret = addTurret(OWN_SLOT);
    draw();
    const full = engine.drawRects.at(-1)!;

    turret.extended.health = turretRules.health / 4;
    draw();
    const quarter = engine.drawRects.at(-1)!;

    assert.ok(Math.abs(quarter.width - full.width / 4) < 0.01);
    assert.equal(quarter.x, full.x, 'it shrinks from the right');
    assert.ok(full.color[1] > full.color[0]);
    assert.ok(quarter.color[0] > quarter.color[1]);
  });

  void test('is not there for a wreck, far away, behind a wall, or behind the player', () => {
    addTurret(OWN_SLOT, { health: 0 });
    addTurret(OWN_SLOT, { distance: 260 });
    assert.deepEqual(draw(), []);
    assert.equal(engine.drawRects.length, 0);

    addTurret(OWN_SLOT);
    assert.equal(draw().length, 1);

    isWalled = true;
    assert.deepEqual(draw(), []);

    isWalled = false;
    engine.WorldToScreen = () => null;
    assert.deepEqual(draw(), []);
  });

  void test('fades in on the way to the turret, and gets bigger', () => {
    const alphas: number[] = [];
    const widths: number[] = [];

    for (const distance of [250, 220, 180, 100]) {
      turrets.length = 0;
      addTurret(OWN_SLOT, { distance });
      draw();
      alphas.push(engine.drawRects.at(-1)!.alpha);
      widths.push(engine.drawRects.at(-1)!.width);
    }

    assert.ok(alphas[0] < 0.2);
    assert.deepEqual(alphas, [...alphas].sort((a, b) => a - b));
    assert.equal(alphas.at(-1), 1);
    assert.ok(widths.every((width, i) => i === 0 || width > widths[i - 1]));
  });

  void test('is not there with a menu open or at the end of a map', () => {
    addTurret(OWN_SLOT);
    engine.Session.intermission = intermissionMode.MAP_EXIT;
    assert.deepEqual(draw(), []);

    engine.Session.intermission = intermissionMode.NONE;
    engine.Menu.IsOpen = () => true;
    assert.deepEqual(draw(), []);
  });

  void test('stays on the screen when the player looks down at the turret, until nothing of it is seen', () => {
    addTurret(OWN_SLOT);
    let edge = 30; // the engine says where a point is only when it is on the screen
    engine.WorldToScreen = (point: Vector) => point[2] > edge ? null : new Vector(640, edge - point[2], 0);

    assert.deepEqual(draw(), ['Your turret']);
    assert.ok(engine.drawStrings[0].y >= 0);

    edge = -10;
    assert.deepEqual(draw(), []);
  });

  void test('leaves out the one behind another, whichever comes first', () => {
    addTurret(TEAMMATE_SLOT, { distance: 180, side: 5 });
    addTurret(OWN_SLOT, { distance: 100 });
    addTurret(TEAMMATE_SLOT, { distance: 100, side: 100 });

    assert.deepEqual(draw(), ['Your turret', 'Ranger\'s turret']);
  });

  void test('writes the name in whole sizes only', () => {
    for (let distance = 60; distance < 190; distance += 10) {
      turrets.length = 0;
      addTurret(OWN_SLOT, { distance });
      draw();

      assert.ok(Number.isInteger(engine.drawStrings[0].scale), `${distance}`);
    }
  });

  void test('has the line about a sale below the own turret that is aimed at, clear of the bar', () => {
    addTurret(OWN_SLOT, { side: 150 });
    addTurret(TEAMMATE_SLOT, { side: 75 });
    addTurret(OWN_SLOT, { side: -20 });

    assert.ok(draw(CAPTION).includes(CAPTION.text));

    const line = engine.drawStrings.at(-1)!;
    const plate = engine.drawRects.at(-1)!;
    const bars = engine.drawRects.slice(0, -1);

    assert.ok(Math.abs(line.x + line.text.length * 8 * line.scale / 2 - 720) < 1, 'below the third');
    assert.ok(bars.every((bar) => plate.y >= bar.y + bar.height), 'the plate leaves the bars free');
  });

  void test('gives the line about a sale back when there is no label for it', () => {
    assert.equal(label.draw(CAPTION), false);

    addTurret(TEAMMATE_SLOT);
    assert.equal(label.draw(CAPTION), false);

    addTurret(OWN_SLOT, { side: 100 });
    assert.equal(label.draw(CAPTION), true);
    assert.equal(label.draw(null), false, 'the preview draws what else there is to say');
  });
});
