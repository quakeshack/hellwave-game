import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type Cvar from '../../../engine/common/Cvar.ts';
import { createMutableCvarStub } from '../../../../test/support/cvarStub.ts';
import { createAiStub, createEntityStub, createInertEdict, createInertEngineApi, createInertModGameApi } from '../../../../test/support/entityMocks.ts';
import { statesOf } from '../../../../test/support/entityStates.ts';
import Vector from '../../../shared/Vector.ts';

await import('../../id1/GameAPI.ts');

const { ServerGameAPI } = await import('../GameAPI.ts');
const { DoomDemonSequence, HellwaveDoomDemonMonster } = await import('../entity/DoomMonsters.ts');

HellwaveDoomDemonMonster._initStates();

/**
 * @returns The state names from `${prefix}1` on, as far as the chain of next states stays in the prefix (a loop is cut
 * where it closes).
 */
function chainOf(prefix: string): string[] {
  const states = statesOf(HellwaveDoomDemonMonster);
  const chain: string[] = [];
  let state: string | null = `${prefix}1`;

  while (state !== null && state.startsWith(prefix) && !chain.includes(state)) {
    chain.push(state);
    state = states[state].nextState;
  }

  return chain;
}

void describe('HellwaveDoomDemonMonster', () => {
  void test('is registered by Hellwave', () => {
    assert.equal(ServerGameAPI._entityRegistry.get(HellwaveDoomDemonMonster.classname), HellwaveDoomDemonMonster);
  });

  void describe('states', () => {
    const states = statesOf(HellwaveDoomDemonMonster);

    void test('standing, walking and running loop on one sequence, so the sprite plays on by itself', () => {
      assert.deepEqual([states.sarg_stand1.keyframe, states.sarg_stand1.nextState], [DoomDemonSequence.idle, 'sarg_stand1']);
      assert.deepEqual([states.sarg_walk1.keyframe, states.sarg_walk1.nextState], [DoomDemonSequence.walk, 'sarg_walk1']);
      assert.deepEqual([states.sarg_run1.keyframe, states.sarg_run1.nextState], [DoomDemonSequence.walk, 'sarg_run1']);
    });

    void test('the attack takes 0.7 seconds, as Doom\'s 24 tics, and goes back to running', () => {
      const attack = chainOf('sarg_atk');

      assert.equal(attack.length, 7);
      assert.ok(attack.every((state) => states[state].keyframe === DoomDemonSequence.attack));
      assert.equal(states.sarg_atk7.nextState, 'sarg_run1');
    });

    void test('the pain is one step and goes back to running', () => {
      assert.deepEqual([states.sarg_pain1.keyframe, states.sarg_pain1.nextState], [DoomDemonSequence.pain, 'sarg_run1']);
    });

    void test('the death plays for 0.8 seconds, as Doom\'s 28 tics, and ends on the corpse', () => {
      const death = chainOf('sarg_die');

      assert.equal(death.length, 9);
      assert.deepEqual(death.map((state) => states[state].keyframe), [...new Array<number>(8).fill(DoomDemonSequence.death), DoomDemonSequence.dead]);
      assert.equal(states.sarg_die9.nextState, null);
    });
  });

  void describe('bite', () => {
    /**
     * Runs the attack state that bites (`sarg_atk6`, Doom's ATK3) against an enemy at `distance` units.
     * @returns The damage dealt, one entry per hit.
     */
    function biteAt(distance: number): number[] {
      const hits: number[] = [];
      const demon = new HellwaveDoomDemonMonster(createInertEdict(), createInertModGameApi<InstanceType<typeof ServerGameAPI>>({ doommonsters: true }));

      demon._ai = createAiStub({ face() {} });
      demon.origin = new Vector(0, 0, 0);
      demon.enemy = createEntityStub({ origin: new Vector(distance, 0, 0), canReceiveDamage: () => true });
      demon.damage = (_victim, points) => {
        hits.push(points);
        return true;
      };

      statesOf(HellwaveDoomDemonMonster).sarg_atk6.handler!.call(demon, demon);

      return hits;
    }

    void test('deals 4 to 40 in steps of 4, as Doom\'s A_SargAttack', (t) => {
      for (const [random, expected] of [[0, 4], [0.55, 24], [0.999, 40]]) {
        t.mock.method(Math, 'random', () => random);
        assert.deepEqual(biteAt(60), [expected]);
        t.mock.restoreAll();
      }
    });

    void test('reaches as far as the melee range that starts the attack, so a bite that pushed the enemy back still lands', () => {
      assert.equal(biteAt(119).length, 1);
      assert.deepEqual(biteAt(120), []);
    });
  });

  void describe('without hw_doom_monsters', () => {
    void test('removes itself instead of spawning, and says why', () => {
      const warnings: string[] = [];
      let removed = false;
      const engine = createInertEngineApi({
        ConsoleWarning(message: string) {
          warnings.push(message);
        },
      });
      const demon = new HellwaveDoomDemonMonster(createInertEdict(), createInertModGameApi<InstanceType<typeof ServerGameAPI>>({ doommonsters: false }, engine));

      demon.remove = () => {
        removed = true;
      };

      assert.equal(demon._preSpawn(), false);
      assert.equal(removed, true);
      assert.match(warnings[0], /monster_doom_demon needs hw_doom_monsters 1/);
    });
  });
});

void describe('Hellwave precache of the Doom monsters', () => {
  /**
   * Runs the precache of a map start with `hw_doom_monsters` at the given value.
   * @returns The models that were precached.
   */
  function precachedModels(doomMonsters: number): string[] {
    const originalCvars = ServerGameAPI._cvars;
    const models: string[] = [];

    try {
      ServerGameAPI._cvars = { ...originalCvars, doommonsters: createMutableCvarStub(doomMonsters) as Cvar };

      const engine = createInertEngineApi({
        GetCvar: () => createMutableCvarStub(0),
        eventBus: { subscribe: () => () => {} },
        PrecacheModel(name: string) {
          models.push(name);
        },
      });

      new ServerGameAPI(engine)._precacheResources();
    } finally {
      ServerGameAPI._cvars = originalCvars;
    }

    return models;
  }

  void test('leaves them out by default, so a map does not ask for files that are not shipped', () => {
    assert.equal(precachedModels(0).includes(HellwaveDoomDemonMonster._modelDefault), false);
  });

  void test('loads them with hw_doom_monsters 1', () => {
    assert.equal(precachedModels(1).includes(HellwaveDoomDemonMonster._modelDefault), true);
  });
});
