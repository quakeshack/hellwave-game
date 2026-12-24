import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { K } from '../../../../../shared/Keys.ts';
import type { ClientEngineAPI, PostProcessStack, PostProcessStackOptions } from '../../../../../shared/GameInterfaces.ts';
import { MenuItem } from '../../../../../engine/client/menu/MenuItem.ts';
import type { MenuPage } from '../../../../../engine/client/menu/MenuPage.ts';
import { asClientEngineAPI, createMockClientEngine, createMockMenuAPI, type MockClientEngine } from '../../../../id1/test/client/fixtures.ts';
import { createClientdata, createHellwaveGame, type HellwaveClientdata, type HellwaveGameStub } from '../fixtures.ts';
import { itemAt, pressItem } from './fixtures.ts';

await import('../../../../id1/GameAPI.ts');

const { clientEvent, clientEventName, formatMoney, toBuyImpulse } = await import('../../../Defs.ts');
const { items } = await import('../../../../id1/Defs.ts');
const { buyMenuItems } = await import('../../../entity/Player.ts');
const { phases } = await import('../../../Phases.ts');
const hudModule = await import('../../../client/HUD.ts');

const HellwaveHUD = hudModule.default;

type PreviewModel = Parameters<ClientEngineAPI['DrawModel']>[4];

/** A model preview the menu asked for. */
interface DrawnModel {
  readonly name: string;
  readonly yaw: number;
  readonly brightness: number;
}

/**
 * Create a HUD wired to a real (mock) menu stack, capturing the buy-menu page it registers
 * so tests can drive its rows/customHandleInput/onEscape directly instead of only observing
 * through `engine.Menu.IsOpen()`.
 * @param clientdataOverrides Overrides merged into the initial clientdata.
 * @param engineOverrides Additional overrides merged into the mock engine (besides `Menu`, which this rig owns).
 * @returns Test rig.
 */
function createBuyMenuHud(clientdataOverrides: Partial<HellwaveClientdata> = {}, engineOverrides: Parameters<typeof createMockClientEngine>[0] = {}) {
  const realMenuAPI = createMockMenuAPI();
  let buyMenuPage: MenuPage | null = null;
  const menuAPI = {
    ...realMenuAPI,
    RegisterPage(name: string, page: MenuPage): void {
      if (name === 'hellwave_buy') {
        buyMenuPage = page;
      }
      realMenuAPI.RegisterPage(name, page);
    },
  };

  const bindings: Record<string, string> = { hw_buymenu: 'b' };
  const drawnModels: DrawnModel[] = [];
  const missingModels = new Set<string>();
  const engine = Object.assign(createMockClientEngine({ ...engineOverrides, Menu: menuAPI }), {
    Key: { GetKeyForBinding: (binding: string): string | null => bindings[binding] ?? null },
    // the menu only hands the model on, so its name is all a stand-in needs
    FindModel: (name: string): PreviewModel | null => (missingModels.has(name) ? null : { name } as unknown as PreviewModel),
    DrawModel(_x: number, _y: number, _width: number, _height: number, model: PreviewModel, options: Parameters<ClientEngineAPI['DrawModel']>[5] = {}): void {
      drawnModels.push({ name: model.name, yaw: options.angles![1], brightness: options.brightness! });
    },
  });
  const game = createHellwaveGame(engine, {
    clientdata: createClientdata(clientdataOverrides),
  });
  const hud = new HellwaveHUD(game, asClientEngineAPI(engine));

  // `hw_buymenu` is registered once by the static lifecycle hook (see HUD.ts `Init`), not by
  // instance init -- needed here since the command handler reads the currently-active instance.
  HellwaveHUD.Init(asClientEngineAPI(engine));
  hud.init();

  const getBuyMenuPage = (): MenuPage => {
    assert.ok(buyMenuPage, 'the buy menu page is registered');
    return buyMenuPage;
  };

  return {
    engine,
    game,
    hud,
    bindings,
    missingModels,
    getBuyMenuPage,
    /**
     * Draws the page once.
     * @returns The texts, whichever of the font's two colors they have, and the models by name.
     */
    drawPage(this: void): { texts: string[]; models: Map<string, DrawnModel> } {
      engine.drawStrings.length = 0;
      drawnModels.length = 0;
      getBuyMenuPage().draw();

      return {
        texts: engine.drawStrings.map(({ text }) => Array.from(text, (character) => String.fromCharCode(character.charCodeAt(0) % 128)).join('')),
        models: new Map(drawnModels.map((model) => [model.name, model])),
      };
    },
  };
}

void describe('hw_buymenu command registration', () => {
  void test('is not registered by per-instance init -- only by the static Init lifecycle hook', () => {
    const engine = createMockClientEngine();
    const game = createHellwaveGame(engine);

    // Simulates two map loads sharing one client engine, since a fresh `HellwaveHUD` is
    // constructed on every map load (see `ClientGameAPI`). Before this fix, `hw_buymenu` was
    // registered from instance init, so the second `hud.init()` here would hit
    // `Cmd.AddCommand`'s "already exists" assert.
    new HellwaveHUD(game, asClientEngineAPI(engine)).init();
    new HellwaveHUD(game, asClientEngineAPI(engine)).init();

    assert.equal(engine.commands.has('hw_buymenu'), false);
  });

  void test('static Init registers it once; Shutdown unregisters it', () => {
    const engine = createMockClientEngine();

    HellwaveHUD.Init(asClientEngineAPI(engine));
    assert.equal(engine.commands.has('hw_buymenu'), true);

    HellwaveHUD.Shutdown(asClientEngineAPI(engine));
    assert.equal(engine.commands.has('hw_buymenu'), false);
  });

  void test('the hw_buymenu handler is a no-op once its HUD instance has been shut down', () => {
    const engine = createMockClientEngine();
    const game = createHellwaveGame(engine, {
      clientdata: createClientdata({ buyzone: 1 }),
    });

    HellwaveHUD.Init(asClientEngineAPI(engine));
    const hud = new HellwaveHUD(game, asClientEngineAPI(engine));
    hud.init();
    hud.shutdown();

    void engine.commands.get('hw_buymenu')?.();

    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false);

    HellwaveHUD.Shutdown(asClientEngineAPI(engine));
  });
});

/**
 * Simulate pressing `b` -- triggers the `hw_buymenu` client command the HUD registers,
 * exactly like the real keybind does, with no server round-trip involved.
 * @param engine Mock client engine returned by `createBuyMenuHud`.
 */
function pressBuyMenuKey(engine: MockClientEngine): void {
  void engine.commands.get('hw_buymenu')?.();
}

/**
 * Simulate a synced clientdata field changing: mutates `game.clientdata[field]` before
 * publishing the change event, matching what `ClientMessages.parseClientData` actually does
 * in production (update-then-publish) -- code reading `game.clientdata` directly, like the
 * `hw_buymenu` command, depends on the field already being current by the time it runs.
 * @param game Game returned by `createBuyMenuHud`.
 * @param engine Mock client engine returned by `createBuyMenuHud`.
 * @param field Clientdata field name.
 * @param value New value.
 */
function publishClientdataChange(game: HellwaveGameStub, engine: MockClientEngine, field: 'buyzone' | 'money' | 'health' | 'ammo_shells', value: number): void {
  // The two fields have different literal types (buyzone is -1, 0 or 1); the event carries plain numbers.
  const clientdata = game.clientdata as unknown as Record<string, number>;
  const previousValue = clientdata[field];
  clientdata[field] = value;
  engine.eventBus.publish('client.clientdata.field-changed', field, value, previousValue);
}

void describe('buy menu as a real menu page', () => {
  void test('opens instantly (no server round-trip) once the server confirms the player is in a buyzone', () => {
    const { engine, game } = createBuyMenuHud({ buyzone: 0, money: 0 });

    pressBuyMenuKey(engine);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false); // buyzone still 0, refused

    publishClientdataChange(game, engine, 'buyzone', 1);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false); // in the zone, but menu not requested yet

    pressBuyMenuKey(engine);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), true);
    assert.deepEqual(engine.appendedConsoleText, []); // purely local -- nothing sent to the server
  });

  void test('applies the buy-menu blur/desaturate post-process while open, clears it on close', () => {
    const postProcessSetStacks: Array<PostProcessStack | null> = [];
    const { engine } = createBuyMenuHud({ buyzone: 1, money: 0 }, {
      PostProcess: {
        // the tints of the HUD have channels of their own, this is about the buy menu's
        SetStack(stack: PostProcessStack, options?: PostProcessStackOptions): void {
          if (options?.channel === undefined) {
            postProcessSetStacks.push(stack);
          }
        },
        ClearStack() { postProcessSetStacks.push(null); },
        HasStack() { return postProcessSetStacks.at(-1) !== null; },
      },
    });

    pressBuyMenuKey(engine);
    assert.equal(postProcessSetStacks.length, 1);
    assert.notEqual(postProcessSetStacks[0], null);

    engine.Menu.Pop();
    assert.equal(postProcessSetStacks.length, 2);
    assert.equal(postProcessSetStacks[1], null);
  });

  void test('closes involuntarily when the server says we left the zone, without waiting for Escape/b', () => {
    const { engine } = createBuyMenuHud({ buyzone: 1, money: 0 });

    pressBuyMenuKey(engine);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), true);

    // Round timer ran out / player forced out of the zone -- not an explicit Escape/b press.
    engine.eventBus.publish('client.clientdata.field-changed', 'buyzone', -1, 1);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false);
  });

  void test('activating a card sends its dedicated buy-impulse, never a plain weapon-select impulse', () => {
    const { engine, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1, money: 1000 });

    engine.eventBus.publish('client.clientdata.field-changed', 'money', 1000, 0);
    pressBuyMenuKey(engine);

    pressItem(getBuyMenuPage(), 0);

    assert.deepEqual(engine.appendedConsoleText, [`impulse ${toBuyImpulse(1)}\n`]);
  });

  void test('shows what became of a purchase in place of the detail line, for a few seconds', () => {
    const { engine, hud, drawPage } = createBuyMenuHud({ buyzone: 1, money: 0 });
    const detail = 'Heavy Armor: +200 armor - Q100 short';

    pressBuyMenuKey(engine);
    assert.ok(drawPage().texts.includes(detail));

    engine.eventBus.publish(clientEventName(clientEvent.BUY_MESSAGE), 'bought Heavy Armor!', 1);
    engine.Time.game += 2;
    hud.draw();
    assert.ok(drawPage().texts.includes('bought Heavy Armor!'));
    assert.ok(!drawPage().texts.includes(detail));

    engine.Time.game += 2;
    hud.draw();
    assert.ok(drawPage().texts.includes(detail));
    assert.ok(!drawPage().texts.includes('bought Heavy Armor!'));
  });

  void test('the HUD keeps its lines out of the menu, and brings them back', () => {
    const { engine, hud } = createBuyMenuHud({ buyzone: 1, money: 0 });
    const showsPrompt = (): boolean => {
      engine.drawStrings.length = 0;
      hud.draw();
      return engine.drawStrings.some(({ text }) => text === 'Buyzone!');
    };

    assert.equal(showsPrompt(), true);
    pressBuyMenuKey(engine);
    assert.equal(showsPrompt(), false);
    pressBuyMenuKey(engine);
    assert.equal(showsPrompt(), true);
  });

  void test('customHandleInput routes 1-9 to their dedicated buy-impulse and falls back to default navigation otherwise', () => {
    const { engine, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1, money: 2000 });

    engine.eventBus.publish('client.clientdata.field-changed', 'money', 2000, 0);
    pressBuyMenuKey(engine);

    const page = getBuyMenuPage();

    assert.equal(page.handleInput('9'.charCodeAt(0) as K), true);
    assert.deepEqual(engine.appendedConsoleText, [`impulse ${toBuyImpulse(9)}\n`]);

    // Not a digit -- falls through to the default MenuPage handling instead of being
    // swallowed (which returns false here since nothing binds F1).
    assert.equal(page.handleInput(K.F1), false);
    assert.deepEqual(engine.appendedConsoleText, [`impulse ${toBuyImpulse(9)}\n`]);
  });

  void test('customHandleInput consumes the key but sends nothing for a disabled (unaffordable/unbuyable) card', () => {
    const { engine, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1, money: 0 });

    pressBuyMenuKey(engine);

    const page = getBuyMenuPage();

    // Item 9 (Megahealth) costs 1000 -- not affordable with a 0 balance, so its card is disabled.
    assert.equal(page.handleInput('9'.charCodeAt(0) as K), true);
    assert.deepEqual(engine.appendedConsoleText, []);
  });

  void test('Escape closes immediately and purely locally -- nothing is sent to the server', () => {
    const { engine, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1, money: 0 });

    pressBuyMenuKey(engine);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), true);

    getBuyMenuPage().handleInput(K.ESCAPE);

    assert.deepEqual(engine.appendedConsoleText, []);
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false);
  });
});

void describe('the cards of the buy menu', () => {
  /** What a player can carry at most. */
  const SHELLS_FULL = 500;

  /**
   * Opens the menu and selects a card.
   * @param itemId The item, 1 to 9.
   * @param clientdata What the player has, next to being in a buy zone.
   * @returns The rig, with the money synced.
   */
  function selectCard(itemId: number, clientdata: Partial<HellwaveClientdata>) {
    const rig = createBuyMenuHud({ buyzone: 1, ...clientdata });

    publishClientdataChange(rig.game, rig.engine, 'money', clientdata.money ?? 0);
    pressBuyMenuKey(rig.engine);
    rig.getBuyMenuPage().cursor = itemId - 1;

    return rig;
  }

  void test('the line below says what an item brings, or what is in the way of buying it', () => {
    const shotgun = items.IT_SHOTGUN;
    const cases: Array<[string, number, Partial<HellwaveClientdata>, string, boolean]> = [
      ['a new weapon', 2, { money: 200 }, 'Shotgun with 20 shells', true],
      ['an owned weapon', 2, { money: 200, items: shotgun, ammo_shells: SHELLS_FULL - 1 }, 'Refill: +20 shells', true],
      ['too expensive', 2, { money: 150 }, 'Shotgun with 20 shells - Q50 short', false],
      ['an owned weapon, too expensive', 2, { money: 150, items: shotgun }, 'Refill: +20 shells - Q50 short', false],
      ['a new weapon with its ammo full', 2, { money: 200, ammo_shells: SHELLS_FULL }, 'Shotgun with 20 shells', true],
      ['full', 2, { money: 200, items: shotgun, ammo_shells: SHELLS_FULL }, 'Shotgun: you can\'t carry more', false],
      ['full comes before too expensive', 2, { money: 0, items: shotgun, ammo_shells: SHELLS_FULL }, 'Shotgun: you can\'t carry more', false],
      ['no weapon', 9, { money: 1000 }, 'Megahealth: +100 health', true],
    ];

    for (const [name, itemId, clientdata, detail, buyable] of cases) {
      const { drawPage, getBuyMenuPage } = selectCard(itemId, clientdata);

      assert.equal(drawPage().texts.at(-1), detail, name);
      assert.equal(itemAt(getBuyMenuPage(), itemId - 1, MenuItem).enabled, buyable, name);
    }
  });

  void test('a full card says so instead of its price, an owned weapon is marked whatever its ammo', () => {
    const { drawPage, game, engine } = selectCard(1, { money: 100000, items: items.IT_SHOTGUN, ammo_shells: SHELLS_FULL });
    const count = (text: string): number => drawPage().texts.filter((drawn) => drawn === text).length;

    assert.equal(count('FULL'), 1);
    assert.equal(count(formatMoney(buyMenuItems[2].cost)), 0);
    assert.equal(count('OWNED'), 1);

    // a shot while the menu is open makes room again
    publishClientdataChange(game, engine, 'ammo_shells', SHELLS_FULL - 1);

    assert.equal(count('FULL'), 0);
    assert.equal(count(formatMoney(buyMenuItems[2].cost)), 1);
    assert.equal(count('OWNED'), 1);
  });

  void test('money that comes in while the menu is open counts right away', () => {
    const { drawPage, game, engine, getBuyMenuPage } = selectCard(2, { money: 150 });

    publishClientdataChange(game, engine, 'money', 250);

    assert.ok(drawPage().texts.includes(formatMoney(250)));
    assert.equal(drawPage().texts.at(-1), 'Shotgun with 20 shells');
    assert.equal(itemAt(getBuyMenuPage(), 1, MenuItem).enabled, true);
  });

  void test('the models of what cannot be bought are darker, and one that is not loaded is left out', () => {
    const { drawPage, missingModels } = selectCard(1, { money: 150 });
    missingModels.add(buyMenuItems[9].model);

    const { texts, models } = drawPage();

    assert.equal(models.size, 8);
    assert.ok(texts.includes('Megahealth'));
    assert.ok(models.get(buyMenuItems[2].model)!.brightness < models.get(buyMenuItems[1].model)!.brightness);
  });

  void test('only the model of the selected card turns, and it starts from where it stood', () => {
    const { engine, drawPage, getBuyMenuPage } = selectCard(1, { money: 0 });
    const yawOf = (itemId: 1 | 2): number => drawPage().models.get(buyMenuItems[itemId].model)!.yaw;
    const resting = [yawOf(1), yawOf(2)];

    engine.Time.local += 1;
    assert.notEqual(yawOf(1), resting[0]);
    assert.equal(yawOf(2), resting[1]);

    getBuyMenuPage().cursor = 1;
    assert.equal(yawOf(2), resting[1]);
    assert.equal(yawOf(1), resting[0]);

    engine.Time.local += 1;
    assert.notEqual(yawOf(2), resting[1]);
  });

  void test('the background of a bought card flashes and fades out, every time it is bought', () => {
    const { engine, drawPage } = selectCard(1, { money: 0 });
    const answer = (boughtItemId: number | null): void => {
      engine.eventBus.publish(clientEventName(clientEvent.BUY_MESSAGE), 'the answer', boughtItemId);
    };
    /**
     * Draws the page.
     * @returns The flashes: the large rectangles drawn over another one at the same place.
     */
    const flashes = (): Array<{ x: number; alpha: number }> => {
      engine.drawRects.length = 0;
      drawPage();
      const seen = new Set<string>();

      return engine.drawRects.filter(({ x, y, width, height }) => {
        const isCard = width > 10 && height > 10;
        const isOnTop = seen.has(`${x},${y}`);
        seen.add(`${x},${y}`);
        return isCard && isOnTop;
      }).map(({ x, alpha }) => ({ x, alpha }));
    };

    engine.Time.local = 10;
    assert.deepEqual(flashes(), []);
    answer(null); // refused
    assert.deepEqual(flashes(), []);

    answer(2);
    const [fresh, ...others] = flashes();
    assert.deepEqual(others, []);
    assert.equal(fresh.x, engine.Menu.ToScreenPosition(246, 38).x); // the second card

    engine.Time.local += 0.2;
    const [faded] = flashes();
    assert.ok(faded.alpha > 0 && faded.alpha < fresh.alpha);

    answer(2);
    answer(3);
    assert.deepEqual(flashes().map(({ alpha }) => alpha), [fresh.alpha, fresh.alpha]);

    engine.Time.local += 5;
    assert.deepEqual(flashes(), []);
  });

  void test('the mouse selects the card below it, a gap between cards selects nothing', () => {
    const { getBuyMenuPage } = selectCard(1, { money: 0 });
    const page = getBuyMenuPage();
    // The first card is 148x88 at 90,38; the next ones start 156 to the right and 96 below.
    const hits: Array<[string, number, number, number | null]> = [
      ['top left corner of the first', 90, 38, 0],
      ['bottom right corner of the first', 237, 125, 0],
      ['gap to the right of the first', 240, 60, null],
      ['gap below the first', 100, 130, null],
      ['second', 246, 38, 1],
      ['fourth', 90, 134, 3],
      ['bottom right corner of the last', 549, 317, 8],
      ['right of the last', 550, 317, null],
      ['the line below', 320, 330, null],
    ];

    for (const [name, x, y, index] of hits) {
      assert.equal(page.layout!.hitTest(page.items, x, y), index, name);
    }
  });

  void test('the arrow keys move through the grid, also onto what cannot be bought', () => {
    const { getBuyMenuPage } = selectCard(1, { money: 0 });
    const page = getBuyMenuPage();
    const press = (key: K): number => {
      page.handleInput(key);
      return page.cursor;
    };

    assert.deepEqual([K.RIGHTARROW, K.DOWNARROW, K.LEFTARROW, K.UPARROW].map(press), [1, 4, 3, 0]);
  });

  void test('the time left is the one of the quiet phase, and there is none in any other', () => {
    const { engine, drawPage } = selectCard(1, { money: 0 });
    const syncStat = (slot: string, value: number | string): void => {
      engine.eventBus.publish(clientEventName(clientEvent.STATS_UPDATED), slot, value);
    };
    const timeLeft = (): string[] => drawPage().texts.filter((text) => /^\d+:\d\d$/.test(text));

    engine.Time.game = 100;
    syncStat('phase', phases.quiet);
    syncStat('phase_ending_time', 165.9);
    assert.deepEqual(timeLeft(), ['1:05']);

    engine.Time.game = 170; // the server's word that the phase is over may be late
    assert.deepEqual(timeLeft(), ['0:00']);

    syncStat('phase', phases.normal);
    assert.deepEqual(timeLeft(), []);
  });
});

void describe('purchases in a row', () => {
  const RICH = 100000;

  /**
   * Opens the menu for a player who can afford everything.
   * @returns The rig, with what a test does over and over.
   */
  function createShopping() {
    const rig = createBuyMenuHud({ buyzone: 1 });
    const { engine, game, hud, getBuyMenuPage } = rig;

    publishClientdataChange(game, engine, 'money', RICH);
    pressBuyMenuKey(engine);

    return {
      ...rig,
      type(this: void, keys: string): void {
        for (const key of keys) {
          getBuyMenuPage().handleInput(key.charCodeAt(0) as K);
        }
      },
      answer(this: void, message = 'bought it!'): void {
        engine.eventBus.publish(clientEventName(clientEvent.BUY_MESSAGE), message, null);
      },
      /** Lets the server's time go on and draws a frame. */
      wait(this: void, seconds: number): void {
        engine.Time.game += seconds;
        hud.draw();
      },
      assertSent(this: void, ...itemIds: number[]): void {
        assert.deepEqual(engine.appendedConsoleText, itemIds.map((itemId) => `impulse ${toBuyImpulse(itemId)}\n`));
      },
    };
  }

  void test('keys typed within one frame are sent in order, each after the answer to the one before', () => {
    const { type, answer, assertSent } = createShopping();

    type('12259');
    assertSent(1);

    answer();
    assertSent(1, 2);
    answer('you need Q200 to buy that!'); // a refusal is an answer too
    assertSent(1, 2, 2);
    answer();
    assertSent(1, 2, 2, 5);
    answer();
    assertSent(1, 2, 2, 5, 9);
    answer();
    assertSent(1, 2, 2, 5, 9);

    type('3'); // nothing on its way any more, so this one does not wait
    assertSent(1, 2, 2, 5, 9, 3);
  });

  void test('clicks and Enter queue up like the keys', () => {
    const { type, answer, assertSent, getBuyMenuPage } = createShopping();

    type('1');
    pressItem(getBuyMenuPage(), 1);
    assertSent(1);

    answer();
    assertSent(1, 2);
  });

  void test('closing the menu with the key that opened it keeps what is still waiting', () => {
    const { engine, type, answer, assertSent } = createShopping();

    type('12b');
    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false);

    answer();
    assertSent(1, 2);
  });

  void test('a missing answer holds the others up for a second, not for good', () => {
    const { type, answer, wait, assertSent } = createShopping();

    type('12b');
    wait(0.9);
    assertSent(1);
    wait(0.2);
    assertSent(1, 2);
    wait(0.9); // the second one has a second of its own
    assertSent(1, 2);
    answer();
    wait(5);
    assertSent(1, 2);
  });

  void test('leaving the buy zone forgets what is waiting, also with the menu closed already', () => {
    for (const keys of ['125', '125b']) {
      const { engine, game, type, answer, wait, assertSent } = createShopping();

      type(keys);
      publishClientdataChange(game, engine, 'buyzone', 0);
      answer();
      wait(5);

      assertSent(1);
    }
  });

  void test('the end of the map forgets what is waiting', () => {
    const { hud, type, answer, assertSent } = createShopping();

    type('125');
    hud.shutdown();
    answer();

    assertSent(1);
  });

  void test('a key counts by what the player has now, not by what it was when the menu opened', () => {
    const { engine, game, type, answer, assertSent } = createShopping();

    publishClientdataChange(game, engine, 'health', 250);
    type('9');
    assertSent();

    publishClientdataChange(game, engine, 'health', 249);
    type('9');
    assertSent(9);
    answer();
  });
});

void describe('the key that closes the buy menu', () => {
  void test('is the one hw_buymenu is bound to, with or without Shift, a mouse button too', () => {
    const cases: Array<[string, K]> = [
      ['b', 'b'.charCodeAt(0) as K],
      ['b', 'B'.charCodeAt(0) as K],
      ['g', 'g'.charCodeAt(0) as K],
      ['MOUSE3', K.MOUSE3],
      ['SPACE', K.SPACE],
    ];

    for (const [boundKey, pressedKey] of cases) {
      const { engine, bindings, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1 });
      bindings.hw_buymenu = boundKey;
      pressBuyMenuKey(engine);

      assert.equal(getBuyMenuPage().handleInput(pressedKey), true, boundKey);
      assert.equal(engine.Menu.IsOpen('hellwave_buy'), false, boundKey);
    }
  });

  void test('leaves other keys alone, and all of them when nothing is bound', () => {
    const { engine, bindings, getBuyMenuPage } = createBuyMenuHud({ buyzone: 1 });
    pressBuyMenuKey(engine);

    getBuyMenuPage().handleInput('g'.charCodeAt(0) as K);
    delete bindings.hw_buymenu;
    getBuyMenuPage().handleInput('b'.charCodeAt(0) as K);

    assert.equal(engine.Menu.IsOpen('hellwave_buy'), true);
  });

  void test('works for a key the menu never sees, which runs the command again', () => {
    const { engine } = createBuyMenuHud({ buyzone: 1 });

    pressBuyMenuKey(engine);
    pressBuyMenuKey(engine);

    assert.equal(engine.Menu.IsOpen('hellwave_buy'), false);
  });
});
