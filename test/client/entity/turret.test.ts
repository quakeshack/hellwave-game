import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ClientEdict } from '../../../../../engine/client/ClientEntities.ts';
import { BaseModel } from '../../../../../engine/common/model/BaseModel.ts';
import type Vector from '../../../../../shared/Vector.ts';
import { asClientEngineAPI, createMockClientEngine } from '../../../../id1/test/client/fixtures.ts';

await import('../../../../id1/GameAPI.ts');

const { TurretEntity, turretRules } = await import('../../../entity/Turret.ts');
const { getSmokeRate, TurretClientEdictHandler, TurretFlameClientEdictHandler } = await import('../../../client/entity/Turret.ts');
const { SmokePuffClientEdictHandler } = await import('../../../client/entity/Smoke.ts');
const { clientEdictHandlerClasses } = await import('../../../client/entity/ClientEdictHandlers.ts');

/** An entity on a client without a map: the real one looks up which part of it it is in. */
class PlacedEdict extends ClientEdict {
  override setOrigin(origin: Vector): void {
    this.origin.set(origin);
  }
}

/**
 * A turret on a client, and what its handler does to the engine.
 * @param health The health the server has sent, `undefined` before it has.
 * @returns The turret, its handler, the engine, the flames and the puffs of smoke.
 */
function createTurret(health?: number) {
  const engine = createMockClientEngine();
  const turret = new ClientEdict(-1);
  const flames: ClientEdict[] = [];
  const puffs: ClientEdict[] = [];

  turret.classname = TurretEntity.classname;
  turret.model = new BaseModel(TurretEntity._model);
  turret.origin.setTo(100, 200, 24);
  turret.angles.clear();
  turret.free = false;

  if (health !== undefined) {
    turret.extended.health = health;
  }

  Object.assign(engine, {
    FindModel: (name: string) => new BaseModel(name),
    SpawnClientEntity: (classname: string) => {
      const entity = new PlacedEdict(-1);

      entity.classname = classname;
      entity.free = false;
      (classname === TurretFlameClientEdictHandler.classname ? flames : puffs).push(entity);

      return entity;
    },
    * IterateEntities(filter: (entity: ClientEdict) => boolean): Generator<ClientEdict, void, void> {
      yield* [turret, ...flames].filter(filter);
    },
  });

  const handler = new TurretClientEdictHandler(turret, asClientEngineAPI(engine));

  return { engine, turret, flames, puffs, handler };
}

/**
 * @param health The health of a turret.
 * @param framesPerSecond How fast the client draws.
 * @returns How many puffs of smoke it gives off in four seconds.
 */
function countPuffs(health: number | undefined, framesPerSecond = 60): number {
  const { engine, puffs, handler } = createTurret(health);
  engine.Time.frame = 1 / framesPerSecond;

  for (let frame = 0; frame < 4 * framesPerSecond; frame++) {
    handler.emit();
  }

  return puffs.length;
}

void describe('the smoke of a turret', () => {
  void test('there is none for a sound one, nor before the server has said how it is', () => {
    assert.equal(countPuffs(undefined), 0);
    assert.equal(countPuffs(turretRules.health), 0);
    assert.equal(countPuffs(turretRules.health * 0.76), 0);
  });

  void test('gets thicker with every bit of damage, without a step', () => {
    assert.ok(countPuffs(turretRules.health * 0.7) > 0);

    for (let percent = 74; percent > 20; percent--) {
      const growth = getSmokeRate((percent - 1) / 100) - getSmokeRate(percent / 100);

      assert.ok(growth > 0 && growth < 0.5, `at ${percent}%`);
    }
  });

  void test('is as thick at 30 frames a second as at 144', () => {
    for (const health of [0.7, 0.4, 0.1]) {
      const slow = countPuffs(turretRules.health * health, 30);
      const fast = countPuffs(turretRules.health * health, 144);

      assert.ok(Math.abs(slow - fast) <= 1, `${slow} and ${fast} at ${health}`);
    }
  });

  void test('does not come as a cloud after a hitch', () => {
    const { engine, puffs, handler } = createTurret(1);
    engine.Time.frame = 5;

    handler.emit();

    assert.ok(puffs.length < 5);
  });

  void test('is stronger the worse it is', () => {
    const [light, thick] = [0.7, 0.1].map((health) => {
      const { engine, puffs, handler } = createTurret(turretRules.health * health);
      engine.Time.frame = 0.2;

      for (let frame = 0; frame < 10; frame++) {
        handler.emit();
      }

      return puffs[0].alpha;
    });

    assert.ok(light > 0 && light < thick && thick <= 1);
  });

  void test('a puff rises from above the gun and is gone at the end of its picture', () => {
    const { engine, turret, puffs, handler } = createTurret(1);
    Object.assign(engine, { GetSequenceDuration: () => 1.5 });
    engine.Time.frame = 0.2;
    handler.emit();

    const [puff] = puffs;
    const smoke = new SmokePuffClientEdictHandler(puff, asClientEngineAPI(engine));
    assert.ok([...puff.origin, ...puff.angles].every(Number.isFinite));
    assert.ok(puff.origin[2] > turret.origin[2] + 16);
    const start = puff.origin.copy();

    smoke.spawn();
    engine.Time.local += 1;
    smoke.think();
    smoke.think(); // two frames of the same time are not twice as far

    assert.ok(Math.abs(puff.origin[2] - start[2] - puff.velocity[2]) < 0.01);
    assert.ok(puff.velocity[2] > 0);
    assert.equal(puff.free, false);

    engine.Time.local += 0.5;
    smoke.think();
    assert.equal(puff.free, true);
  });
});

void describe('the flames of a turret', () => {
  void test('burn from below a fifth of the health, and are not lit twice', () => {
    const { turret, flames, handler } = createTurret(turretRules.health * 0.21);

    handler.think();
    assert.equal(flames.length, 0);

    turret.extended.health = turretRules.health * 0.19;
    handler.think();
    const count = flames.length;
    assert.ok(count > 0);
    handler.think();
    assert.equal(flames.length, count);

    for (const flame of flames) {
      assert.equal(flame.attachmentParent, turret);
      assert.ok([...flame.origin, ...flame.angles].every(Number.isFinite));
    }
  });

  void test('a new handler for the same turret finds them burning', () => {
    const { engine, turret, flames, handler } = createTurret(1);
    handler.think();
    const count = flames.length;

    new TurretClientEdictHandler(turret, asClientEngineAPI(engine)).think();

    assert.equal(flames.length, count);
  });

  void test('go out when it is repaired, sold or gone, and burn on for a wreck', () => {
    const changes: Array<[string, boolean, (turret: ClientEdict) => void]> = [
      ['destroyed', true, (turret) => { turret.extended.health = 0; }],
      ['repaired', false, (turret) => { turret.extended.health = turretRules.health * 0.5; }],
      ['sold', false, (turret) => { turret.model = null; }],
      ['gone', false, (turret) => { turret.free = true; }],
      ['its number taken by something else', false, (turret) => { turret.classname = 'monster_ogre'; }],
    ];

    for (const [name, burns, change] of changes) {
      const { engine, turret, flames, handler } = createTurret(1);
      handler.think();
      change(turret);

      for (const flame of flames) {
        new TurretFlameClientEdictHandler(flame, asClientEngineAPI(engine)).think();
        assert.equal(flame.free, !burns, name);
      }
    }
  });

  void test('burn again after a repair and new damage', () => {
    const { turret, flames, handler } = createTurret(1);
    handler.think();
    const count = flames.length;

    turret.extended.health = turretRules.health;
    handler.think();
    flames.length = 0;
    turret.extended.health = 1;
    handler.think();

    assert.equal(flames.length, count);
  });

  void test('the game knows all handlers, the one of the turret by the name the server uses', () => {
    assert.equal(TurretClientEdictHandler.classname, TurretEntity.classname);
    assert.ok(clientEdictHandlerClasses.includes(TurretClientEdictHandler));
    assert.ok(clientEdictHandlerClasses.includes(TurretFlameClientEdictHandler));
  });

  void test('the smoke does not move the turret', () => {
    const { engine, turret, handler } = createTurret(1);
    const origin = turret.origin.copy();
    engine.Time.frame = 0.1;

    handler.emit();

    assert.deepEqual(turret.origin, origin);
  });
});
