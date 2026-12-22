import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { ClientEdict } from '../../../../../engine/client/ClientEntities.ts';
import { BaseModel } from '../../../../../engine/common/model/BaseModel.ts';
import Vector from '../../../../../shared/Vector.ts';
import { createInertEngineApi } from '../../../../../../test/support/entityMocks.ts';
import { asClientEngineAPI } from '../../../../id1/test/client/fixtures.ts';

await import('../../../../id1/GameAPI.ts');

const { FirstPersonMuzzleFlash } = await import('../../../client/entity/FirstPersonMuzzleFlash.ts');
const { weaponConfig } = await import('../../../../id1/entity/Weapons.ts');
const { muzzleFlashFamilies } = await import('../../../client/entity/MuzzleFlash.ts');
const { items } = await import('../../../Defs.ts');
await import('../../../entity/HeldWeapons.ts');

const LOCAL_PLAYER = 7;

/**
 * @param modelName What the view model shows, `null` for no view model entity at all.
 * @returns A client engine with a local player and a view model, and what the flashes were attached to.
 */
function createSetup(modelName: string | null = 'progs/v_shot.iqm') {
  const clock = { local: 100, frame: 0.016 };
  const player = new ClientEdict(LOCAL_PLAYER);
  const other = new ClientEdict(3);
  const viewmodel = new ClientEdict(-1);
  const attachments: Array<{ parent: unknown; tag: string | null }> = [];

  viewmodel.model = modelName === null ? null : new BaseModel(modelName);

  const engine = asClientEngineAPI(createInertEngineApi({
    Time: clock,
    View: { entityNum: LOCAL_PLAYER },
    GetModel: (name: string) => new BaseModel(name),
    GetSequenceDuration: () => 0.2,
    GetViewmodelEntity: () => (modelName === null ? null : viewmodel),
    IterateEntities: function* (filter: ((entity: ClientEdict) => boolean) | null = null) {
      for (const entity of [other, player]) {
        if (!filter || filter(entity)) {
          yield entity;
        }
      }
    },
    SpawnClientEntity: () => ({
      origin: new Vector(),
      angles: new Vector(),
      model: null,
      setAttachment: (parent: unknown, tag: string | null) => { attachments.push({ parent, tag }); },
      spawn: () => {},
    }),
  }));

  return { engine, clock, player, other, viewmodel, attachments };
}

/**
 * What the engine does when it reads an update that sets the muzzle flash bit.
 * @param entity The entity that fired.
 * @param clock The client clock.
 */
function shoot(entity: ClientEdict, clock: { local: number }): void {
  entity.muzzleFlashCount++;
  entity.muzzleFlashTime = clock.local;
}

void describe('FirstPersonMuzzleFlash', () => {
  let setup: ReturnType<typeof createSetup>;
  let flash: InstanceType<typeof FirstPersonMuzzleFlash>;

  beforeEach(() => {
    setup = createSetup();
    flash = new FirstPersonMuzzleFlash(setup.engine);
    flash.update(); // the first frame only sees the count
  });

  void test('a shot of the local player puts a flash on the tag_flash of the view model', () => {
    setup.clock.local += 0.016;
    shoot(setup.player, setup.clock);
    flash.update();

    assert.deepEqual(setup.attachments, [{ parent: setup.viewmodel, tag: 'tag_flash' }]);
  });

  void test('a shot of another player makes none', () => {
    setup.clock.local += 0.016;
    shoot(setup.other, setup.clock);
    flash.update();

    assert.deepEqual(setup.attachments, []);
  });

  void test('a shot is flashed once however many frames pass, and every later shot is flashed', () => {
    shoot(setup.player, setup.clock);

    for (let frame = 0; frame < 5; frame++) {
      setup.clock.local += 0.016;
      flash.update();
    }

    assert.equal(setup.attachments.length, 1);

    setup.clock.local += 0.1;
    shoot(setup.player, setup.clock);
    flash.update();

    assert.equal(setup.attachments.length, 2);
  });

  void test('a shot older than a flash lasts is not shown, a frame\'s own length does not count against it', () => {
    setup.clock.local += 0.5;
    shoot(setup.player, setup.clock);
    setup.clock.local += 0.3;
    flash.update();
    assert.equal(setup.attachments.length, 0, 'long ago');

    shoot(setup.player, setup.clock);
    setup.clock.local += 0.3; // a hitch: the frame that read the shot was this long
    setup.clock.frame = 0.3;
    flash.update();
    assert.equal(setup.attachments.length, 1);
  });

  void test('a burst read in one frame is one flash', () => {
    setup.clock.local += 0.016;
    shoot(setup.player, setup.clock);
    shoot(setup.player, setup.clock);
    shoot(setup.player, setup.clock);
    flash.update();

    assert.equal(setup.attachments.length, 1);
  });

  void test('a view model without a flash (the axe, an .mdl) or without a model gets none and does not break', () => {
    for (const name of ['progs/v_axe.mdl', 'progs/v_shot.mdl', null]) {
      const own = createSetup(name);
      const subject = new FirstPersonMuzzleFlash(own.engine);

      subject.update();
      own.clock.local += 0.016;
      shoot(own.player, own.clock);
      subject.update();

      assert.deepEqual(own.attachments, [], String(name));
    }
  });

  void test('a count that jumped by many since the last frame is one flash, not many', () => {
    setup.player.muzzleFlashCount = 40; // a map change: the count of the new edict is not a burst of 40 shots
    setup.clock.local += 0.016;
    setup.player.muzzleFlashTime = setup.clock.local;
    flash.update();

    assert.equal(setup.attachments.length, 1, 'one flash for the change, not forty');
  });
});

void describe('the weapon table of Hellwave', () => {
  const viewModels = {
    [items.IT_AXE]: 'progs/v_axe.iqm',
    [items.IT_SHOTGUN]: 'progs/v_shot.iqm',
    [items.IT_SUPER_SHOTGUN]: 'progs/v_shot2.iqm',
    [items.IT_NAILGUN]: 'progs/v_nail.iqm',
    [items.IT_SUPER_NAILGUN]: 'progs/v_nail2.iqm',
    [items.IT_GRENADE_LAUNCHER]: 'progs/v_rock.iqm',
    [items.IT_ROCKET_LAUNCHER]: 'progs/v_rock2.iqm',
    [items.IT_LIGHTNING]: 'progs/v_light.iqm',
  } as const;

  void test('every weapon has a skeletal view model, precached with the others', () => {
    for (const [weapon, model] of Object.entries(viewModels)) {
      assert.equal(weaponConfig.get(Number(weapon) as keyof typeof viewModels)?.viewModel, model);
    }
  });

  void test('every gun has a flash sprite on its view model, the axe has none', () => {
    for (const model of Object.values(viewModels)) {
      if (model === 'progs/v_axe.iqm') {
        assert.equal(muzzleFlashFamilies[model], undefined);
      } else {
        assert.ok(muzzleFlashFamilies[model], `${model} has no flash`);
      }
    }
  });

  void test('a view model has the same flash as the weapon in the hand of other players', () => {
    const held = { 'progs/v_shot.iqm': 'progs/p_shot1.iqm', 'progs/v_shot2.iqm': 'progs/p_shot.iqm', 'progs/v_nail.iqm': 'progs/p_nail.iqm', 'progs/v_nail2.iqm': 'progs/p_nail2.iqm', 'progs/v_rock.iqm': 'progs/p_rock.iqm', 'progs/v_rock2.iqm': 'progs/p_rock2.iqm', 'progs/v_light.iqm': 'progs/p_light.iqm' } as const;

    for (const [view, hand] of Object.entries(held)) {
      assert.equal(muzzleFlashFamilies[view], muzzleFlashFamilies[hand], view);
    }
  });
});
