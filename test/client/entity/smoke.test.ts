import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ClientEdict } from '../../../../../engine/client/ClientEntities.ts';
import { BaseModel } from '../../../../../engine/common/model/BaseModel.ts';
import type Vector from '../../../../../shared/Vector.ts';
import { createBoundedEdict, createInertEngineApi, createInertGameApi } from '../../../../../../test/support/entityMocks.ts';
import { asClientEngineAPI, createMockClientEngine } from '../../../../id1/test/client/fixtures.ts';

await import('../../../../id1/GameAPI.ts');

const { effect } = await import('../../../Defs.ts');
const { ServerGameAPI } = await import('../../../GameAPI.ts');
const { SmokeEntity } = await import('../../../entity/Props.ts');
const { SmokeClientEdictHandler, SmokePuffClientEdictHandler } = await import('../../../client/entity/Smoke.ts');
const { clientEdictHandlerClasses } = await import('../../../client/entity/ClientEdictHandlers.ts');

/** An entity on a client without a map: the real one looks up which part of it it is in. */
class PlacedEdict extends ClientEdict {
  override setOrigin(origin: Vector): void {
    this.origin.set(origin);
  }
}

/**
 * Smoke as a map has it.
 * @param keys The keys in the map, texts as in the file.
 * @returns The entity on the server, spawned.
 */
function createSmoke(keys: Record<string, string> = {}): InstanceType<typeof SmokeEntity> {
  const edict = createBoundedEdict();
  const smoke = new SmokeEntity(edict, createInertGameApi({}, createInertEngineApi()));

  edict.entity = smoke;
  smoke.assignInitialData({ classname: 'prop_smoke', origin: '100 200 24', ...keys });
  smoke.spawn();

  return smoke;
}

/**
 * Lets a client that sees the smoke draw it for two seconds.
 * @param smoke The entity on the server. The client gets the fields it names, nothing else.
 * @returns The puffs.
 */
function watch(smoke: InstanceType<typeof SmokeEntity>): ClientEdict[] {
  const engine = createMockClientEngine();
  const edict = new ClientEdict(-1);
  const puffs: ClientEdict[] = [];

  engine.Time.frame = 0.02;
  Object.assign(engine, {
    FindModel: (name: string) => new BaseModel(name),
    SpawnClientEntity: (classname: string) => {
      assert.equal(classname, SmokePuffClientEdictHandler.classname);
      const puff = new PlacedEdict(-1);
      puffs.push(puff);

      return puff;
    },
  });

  const handler = new SmokeClientEdictHandler(edict, asClientEngineAPI(engine));
  handler.think(); // the entity is there before its fields are

  edict.origin.set(smoke.origin);
  edict.alpha = smoke.alpha;

  for (const field of SmokeEntity.clientEntityFields) {
    edict.extended[field] = smoke[field as 'smoke_rate' | 'speed'];
  }

  for (let frame = 0; frame < 100; frame++) {
    handler.think();
  }

  return puffs;
}

void describe('prop_smoke', () => {
  void test('smokes where the mapper has put it, as much, as dense and as fast as the keys say', () => {
    const puffs = watch(createSmoke({ rate: '10', alpha: '0.5', speed: '60' }));

    assert.ok(Math.abs(puffs.length - 20) <= 1, `${puffs.length} puffs in two seconds`);

    for (const puff of puffs) {
      assert.deepEqual([...puff.origin], [100, 200, 24]);
      assert.equal(puff.alpha, 0.5);
      assert.equal(puff.velocity[2], 60);
    }
  });

  void test('smokes without any key', () => {
    const puffs = watch(createSmoke());

    assert.ok(puffs.length > 0);
    assert.ok(puffs[0].alpha > 0 && puffs[0].velocity[2] > 0);
  });

  void test('does not flood the clients with a rate that is far too high, and a negative one is none', () => {
    assert.ok(watch(createSmoke({ rate: '5000' })).length <= 40);
    assert.equal(watch(createSmoke({ rate: '-5' })).length, 0);
  });

  void test('a trigger switches it off and on again, and one that starts off on', () => {
    const smoke = createSmoke();
    smoke.use(smoke);
    assert.equal(watch(smoke).length, 0);
    smoke.use(smoke);
    assert.ok(watch(smoke).length > 0);

    const startsOff = createSmoke({ spawnflags: '1' });
    assert.equal(watch(startsOff).length, 0);
    startsOff.use(startsOff);
    assert.ok(watch(startsOff).length > 0);
  });

  void test('is as before after loading a savegame, also when it was switched off', () => {
    const saved = createSmoke({ rate: '10', alpha: '0.5', speed: '60' });
    saved.use(saved);

    const loaded = createSmoke();
    loaded.deserialize(JSON.parse(JSON.stringify(saved.serialize())) as ReturnType<typeof saved.serialize>);

    assert.equal(watch(loaded).length, 0);
    loaded.use(loaded);
    assert.deepEqual([loaded.smoke_rate, loaded.alpha, loaded.speed], [10, 0.5, 60]);
  });

  void test('has a model on the server, or no client would ever hear of it, and does not show it', () => {
    // without a model `ServerArea.linkEdict` finds no leaves, and an entity without leaves is in nobody's view
    const smoke = createSmoke();

    assert.notEqual(smoke.modelindex, 0);
    assert.notEqual(smoke.effects & effect.EF_NODRAW, 0);
  });

  void test('is known to the game on both sides', () => {
    assert.equal(ServerGameAPI._entityRegistry.get('prop_smoke'), SmokeEntity);
    assert.ok(clientEdictHandlerClasses.includes(SmokeClientEdictHandler));
    assert.ok(clientEdictHandlerClasses.includes(SmokePuffClientEdictHandler));
  });
});
