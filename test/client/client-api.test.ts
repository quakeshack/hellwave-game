import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ClientEdict as ClientEdictClass } from '../../../../engine/client/ClientEntities.ts';
import { Action, KeyBindItem } from '../../../../engine/client/menu/MenuItem.ts';
import { BaseModel } from '../../../../engine/common/model/BaseModel.ts';
import Vector from '../../../../shared/Vector.ts';
import type { ClientEdict, ViewInput, ViewResult } from '../../../../shared/GameInterfaces.ts';
import { asClientEngineAPI, captureRegisteredPages, createMockClientEngine } from '../../../id1/test/client/fixtures.ts';
import { createClientdata } from './fixtures.ts';

await import('../../../id1/GameAPI.ts');

const { clientEvent, clientEventName, items } = await import('../../Defs.ts');
const clientApiModule = await import('../../client/ClientAPI.ts');

const { ClientGameAPI } = clientApiModule;

/**
 * @param engine The mock engine.
 * @param entities The entities the game can find, with the local player's number `View.entityNum` (1).
 * @param viewmodel The entity the first-person weapon is drawn with.
 * @returns The engine, with the two members the first-person flash asks for added.
 */
function withViewmodelEntity<T extends object>(engine: T, entities: readonly ClientEdict[] = [], viewmodel: ClientEdict | null = null): T {
  return Object.assign(engine, {
    IterateEntities: function* (filter: ((entity: ClientEdict) => boolean) | null = null): Generator<ClientEdict, void, void> {
      for (const entity of entities) {
        if (!filter || filter(entity)) {
          yield entity;
        }
      }
    },
    GetViewmodelEntity: (): ClientEdict | null => viewmodel,
  });
}

void describe('Hellwave client API', () => {
  void test('suppresses the viewmodel while spectating and renders navigation hints as rocket trails', () => {
    const engine = withViewmodelEntity(createMockClientEngine());
    const clientGame = new ClientGameAPI(asClientEngineAPI(engine));

    clientGame.init();
    clientGame.clientdata = createClientdata({
      spectating: true,
      weapon: items.IT_SHOTGUN,
      weaponframe: 2,
    });

    engine.eventBus.publish(
      clientEventName(clientEvent.NAV_HINT),
      new Vector(0, 0, 0),
      new Vector(32, 0, 0),
      new Vector(64, 32, 0),
      new Vector(96, 32, 0),
    );
    clientGame.startFrame();

    assert.equal(clientGame.viewmodel.visible, false);
    assert.equal(clientGame.viewmodel.model, null);
    assert.equal(engine.rocketTrails.length, 7);
    assert.ok(engine.rocketTrails.every((trail) => trail.type === 7));
    // id1's own client loads its sounds too; these are the ones Hellwave adds.
    assert.deepEqual(engine.sounds.map((sound) => sound.name).filter((name) => name.startsWith('phase/')), [
      'phase/quiet.mp3',
      'phase/normal-1.mp3',
      'phase/normal-2.mp3',
    ]);
  });

  void test('puts a flash sprite on the view model when the local player fires, and not for a view model that has no muzzle', () => {
    const player = new ClientEdictClass(1);
    const viewmodel = new ClientEdictClass(-1);
    const flashes: Array<{ classname: string; attachedTo: unknown; tag: string | null }> = [];
    const engine = withViewmodelEntity(createMockClientEngine(), [player], viewmodel);

    Object.assign(engine, {
      GetModel: (name: string) => new BaseModel(name),
      GetSequenceDuration: () => 0.2,
      SpawnClientEntity: (classname: string) => {
        const flash = { classname, attachedTo: null as unknown, tag: null as string | null };
        flashes.push(flash);

        return { origin: new Vector(), angles: new Vector(), model: null, spawn: () => {}, setAttachment: (parent: unknown, tag: string | null) => { flash.attachedTo = parent; flash.tag = tag; } };
      },
    });
    const clientGame = new ClientGameAPI(asClientEngineAPI(engine));

    viewmodel.model = new BaseModel('progs/v_shot.iqm');
    clientGame.startFrame(); // the first frame only sees the shot count

    engine.Time.local += 0.1;
    player.muzzleFlashCount++;
    player.muzzleFlashTime = engine.Time.local;
    clientGame.startFrame();

    assert.deepEqual(flashes, [{ classname: 'hellwave_muzzleflash', attachedTo: viewmodel, tag: 'tag_flash' }]);

    viewmodel.model = new BaseModel('progs/v_axe.mdl');
    engine.Time.local += 0.1;
    player.muzzleFlashCount++;
    player.muzzleFlashTime = engine.Time.local;
    clientGame.startFrame();

    assert.equal(flashes.length, 1);
  });

  void test('applies its bloom defaults', () => {
    const engine = createMockClientEngine();

    ClientGameAPI.Init(asClientEngineAPI(engine));

    assert.deepEqual(engine.cvarSets, [
      ['r_bloom', true],
      ['r_bloom_downsample', 8],
      ['r_bloom_dlight_strength', 0.33],
      ['r_bloom_sky_strength', 0.33],
      ['r_bloom_specular_strength', 0.33],
      ['r_bloom_strength', 1],
    ]);
  });

  void test('puts its own keys back with "Reset to defaults", which Quake\'s default.cfg alone would remove', () => {
    const engine = createMockClientEngine();
    const pages = captureRegisteredPages(engine);

    ClientGameAPI.Init(asClientEngineAPI(engine));

    const reset = pages.get('options')!.items.find((item) => item.label === 'Reset to defaults');
    assert.ok(reset instanceof Action);
    void reset.action();

    assert.equal(engine.appendedConsoleText.join(''), 'exec default.cfg\nexec client.cfg\n');
  });

  void test('offers its own commands on the keys page, all of them above the Back button', () => {
    const engine = createMockClientEngine();
    const pages = captureRegisteredPages(engine);

    ClientGameAPI.Init(asClientEngineAPI(engine));

    const rows = pages.get('keys')!.items.filter((item) => item instanceof KeyBindItem);
    const commands = rows.map((row) => row.command);

    for (const command of ['+hw_turret', 'hw_buymenu', 'impulse 20', 'impulse 12', 'impulse 10', 'invite', '+attack', '+forward']) {
      assert.ok(commands.includes(command), command);
    }

    assert.equal(new Set(commands).size, commands.length);
    // rows of 8 units from 48 on, the Back button is at 224; the key of a row starts 14 characters after its label
    assert.ok(48 + rows.length * 8 <= 216);
    assert.deepEqual(rows.filter((row) => row.label.length > 14).map((row) => row.label), []);
  });

  void test('gives a fresh player a randomized name instead of the shared "player" default', () => {
    const engine = createMockClientEngine({}, { cvars: { _cl_name: 'player' } });
    const originalRandom = Math.random;
    Math.random = () => 0;

    try {
      ClientGameAPI.Init(asClientEngineAPI(engine));
    } finally {
      Math.random = originalRandom;
    }

    assert.notEqual(engine.GetCvar('_cl_name').string, 'player');
    assert.match(engine.GetCvar('_cl_name').string, /^[A-Z][a-z]+[A-Z][a-z]+\d+$/);
  });

  void test('leaves an existing custom name untouched', () => {
    const engine = createMockClientEngine({}, { cvars: { _cl_name: 'ReturningPlayer' } });

    ClientGameAPI.Init(asClientEngineAPI(engine));

    assert.equal(engine.GetCvar('_cl_name').string, 'ReturningPlayer');
  });

  void test('registers the hellwave main menu page alongside the shared id1 utility pages, not the classic front end', () => {
    const engine = createMockClientEngine();
    const pages = captureRegisteredPages(engine);

    ClientGameAPI.Init(asClientEngineAPI(engine));

    // Regression test: Id1ClientGameAPI.Init used to unconditionally build id1's whole classic
    // single-player front end (main/singleplayer/load/save/multiplayer/launch_server/help) and
    // load its pics, even though hellwave replaces 'main' and never navigates to the rest. See
    // plans/hellwave-menu-asset-cleanup.md.
    assert.deepEqual(
      [...pages.keys()].sort(),
      ['alert', 'hellwave_newgame', 'hellwave_newgame_settings', 'hellwave_profile', 'keys', 'main', 'options', 'quit', 'voice'],
    );

    engine.Menu.Push('main');
    assert.equal(engine.Menu.IsOpen('main'), true);

    // 'main' starts a session-list poll interval on activate (onEnter) -- pop it so that
    // interval is cleared (onExit) instead of leaking past this test.
    engine.Menu.Pop();
  });

  void test('sets \'main\' as the root page itself, since Id1Menu no longer does it for classicFrontend: false', () => {
    const engine = createMockClientEngine();
    let rootPageName: string | null = null;
    engine.Menu.SetRootPage = (name: string) => { rootPageName = name; };

    // Regression test: HellwaveMenu relied on Id1Menu.Init's unconditional Menu.SetRootPage('main')
    // call as a side effect (root resolves lazily by name, so re-registering 'main' afterwards
    // still worked). Once Id1Menu.Init started skipping that call for classicFrontend: false,
    // nothing set the root page at all, and the real engine's MenuStack.pushRoot() asserted on
    // startup. See plans/hellwave-menu-asset-cleanup.md.
    ClientGameAPI.Init(asClientEngineAPI(engine));

    assert.equal(rootPageName, 'main');
  });

  void test('reaches HellwaveHUD.Init through the game-module Init chain, not just the inherited Q1HUD.Init', async () => {
    const engine = createMockClientEngine();

    // Regression test: `ClientGameAPI.Init` (id1) used to call `Q1HUD.Init` directly, so a
    // subclass's own static Init (registering `hw_buymenu`) never ran in production even though
    // it worked fine when tests invoked `HellwaveHUD.Init` directly.
    ClientGameAPI.Init(asClientEngineAPI(engine));
    await Promise.resolve(); // flush the loads Init kicks off

    assert.equal(engine.commands.has('hw_buymenu'), true);

    ClientGameAPI.Shutdown(asClientEngineAPI(engine));
    assert.equal(engine.commands.has('hw_buymenu'), false);
  });
});

/** The result of a view calculation, which the mock engine marks when the engine's own calculation ran. */
type DefaultableViewResult = ViewResult & { defaulted?: boolean };

/** The view input with writable members, so that a test can change the frame time. */
type MutableViewInput = { -readonly [Name in keyof ViewInput]: ViewInput[Name] };

void describe('Hellwave first-person view (prototype of calcView)', () => {
  /**
   * What the engine gives a game to calculate the view from, and where it puts the result.
   * @returns Both, with the vectors filled in.
   */
  function createViewFrame(): { input: MutableViewInput; result: DefaultableViewResult } {
    return {
      input: {
        origin: new Vector(100, 200, 300),
        angles: new Vector(0, 90, 0),
        velocity: new Vector(250, 0, 0),
        viewangles: new Vector(10, 45, 3),
        punchangle: new Vector(1, 2, 0),
        viewheight: 22,
        onground: true,
        time: 12,
        frametime: 0.1,
        viewsize: 120,
      },
      result: {
        vieworg: new Vector(),
        viewangles: new Vector(),
        weaponOrigin: new Vector(),
        weaponAngles: new Vector(),
      },
    };
  }

  /**
   * Builds the game with `hw_view` set.
   * @param variant The value of `hw_view`.
   * @returns Both.
   */
  function create(variant: string) {
    const engine = createMockClientEngine();

    ClientGameAPI.Init(asClientEngineAPI(engine));
    engine.SetCvar('hw_view', variant);

    const clientGame = new ClientGameAPI(asClientEngineAPI(engine));
    clientGame.init();

    return { engine, clientGame };
  }

  void test('takes the engine\'s view while hw_view is 0', () => {
    const { clientGame } = create('0');
    const { input, result } = createViewFrame();

    clientGame.calcView(input, result);

    assert.equal(result.defaulted, true);
  });

  void test('puts the eye at the origin and view height, with no bob, roll or sway, when hw_view is 1', () => {
    const { clientGame } = create('1');
    const { input, result } = createViewFrame();

    clientGame.calcView(input, result);

    assert.equal(result.defaulted, undefined);
    assert.deepEqual(Array.from(result.vieworg), [100, 200, 322]);
    // the view angles as the player holds them, and the punch of the server on top; no roll from the 250 units of
    // speed along the player's right axis
    assert.deepEqual(Array.from(result.viewangles), [11, 47, 3]);
    assert.deepEqual(Array.from(result.weaponOrigin), [100, 200, 322]);
    assert.deepEqual(Array.from(result.weaponAngles), [-10, 45, 3]);
  });

  void test('lifts the view for a hit, by what got through, and lets it down again', () => {
    const { engine, clientGame } = create('1');
    const { input, result } = createViewFrame();

    engine.eventBus.publish('client.damage', { damageReceived: 40, armorLost: 0, attackOrigin: new Vector() });
    clientGame.calcView(input, result);
    // 40 * 0.15 = 6 degrees, less the 1.2 that fell off during this frame
    assert.ok(Math.abs(result.viewangles[0] - (11 - 4.8)) < 1e-4);

    for (let frame = 0; frame < 10; frame++) {
      clientGame.calcView(input, result);
    }

    assert.equal(result.viewangles[0], 11);
  });

  void test('never lifts it by more than 10 degrees', () => {
    const { engine, clientGame } = create('1');
    const { input, result } = createViewFrame();
    input.frametime = 0;

    for (let hit = 0; hit < 20; hit++) {
      engine.eventBus.publish('client.damage', { damageReceived: 100, armorLost: 0, attackOrigin: new Vector() });
    }
    clientGame.calcView(input, result);

    assert.equal(result.viewangles[0], 11 - 10);
  });
});
