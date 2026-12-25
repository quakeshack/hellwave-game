import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { K } from '../../../../../shared/Keys.ts';
import { Action, NumberInput, Toggle } from '../../../../../engine/client/menu/MenuItem.ts';
import { createMainMenuRig, pressItem, layoutOf, itemAt } from './fixtures.ts';

await import('../../../../id1/GameAPI.ts');

const { default: HellwaveMenu } = await import('../../../client/menu/Menu.ts');

void describe('Hellwave new game settings', () => {
  void test('onEnter loads the current rounds, max players, quiet time, streak time, and private-game state from cvars', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.SetCvar('hw_rounds', '6');
    engine.SetCvar('hw_maxplayers', '3');
    engine.SetCvar('hw_quiet_time', '45');
    engine.SetCvar('hw_streak_time', '5');
    engine.SetCvar('sv_public', '0'); // 0 = private

    pressItem(getNewGamePage(), 0); // hw_doom -- opens the settings screen
    const page = getNewGameSettingsPage();

    assert.equal(itemAt(page, 0, NumberInput).getValue(), 6);
    assert.equal(itemAt(page, 1, NumberInput).getValue(), 3);
    assert.equal(itemAt(page, 1, NumberInput).max, 4); // hw_doom's own MapDetails.maxplayers cap
    assert.equal(itemAt(page, 2, NumberInput).getValue(), 45);
    assert.equal(itemAt(page, 3, NumberInput).getValue(), 5);
    assert.equal(itemAt(page, 4, Toggle).getValue(), 1); // private toggle is "on"
  });

  void test('shows the rounds waiting for the next map, which is what the game started from here gets', () => {
    // hw_rounds latches: typed during a map, the value in effect stays until the next one.
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.GetCvar('hw_rounds').pending = '4';

    pressItem(getNewGamePage(), 0);
    pressItem(getNewGameSettingsPage(), -1); // Start, no changes made

    assert.equal(itemAt(getNewGameSettingsPage(), 0, NumberInput).getValue(), 4);
    assert.deepEqual(engine.cvarSets.filter(([name]) => name === 'hw_rounds'), []);
  });

  void test('clamps a stored max-players value that exceeds the selected map\'s capacity', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.SetCvar('hw_maxplayers', '99'); // stale value from a map with a higher cap

    pressItem(getNewGamePage(), 0); // hw_doom, capped at 4
    const page = getNewGameSettingsPage();

    assert.equal(itemAt(page, 1, NumberInput).getValue(), 4);
  });

  void test('Rounds, Quiet Time and Streak Time keep to the range their variables declare', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    // Not the game's ranges, so the fields can only have them from the variables.
    engine.RegisterCvar('hw_rounds', '5', 0, null, { min: 3, max: 7, integer: true });
    engine.RegisterCvar('hw_quiet_time', '50', 0, null, { min: 45, max: 75 });
    engine.RegisterCvar('hw_streak_time', '4', 0, null, { min: 1, max: 8 });

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();

    assert.deepEqual([itemAt(page, 0, NumberInput).min, itemAt(page, 0, NumberInput).max], [3, 7]);
    assert.deepEqual([itemAt(page, 2, NumberInput).min, itemAt(page, 2, NumberInput).max], [45, 75]);
    assert.deepEqual([itemAt(page, 3, NumberInput).min, itemAt(page, 3, NumberInput).max], [1, 8]);
  });

  void test('Streak Time goes down to 0, which plays without kill streaks', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();
    const streakTime = itemAt(page, 3, NumberInput);

    for (let press = 0; press < 5; press++) {
      streakTime.handleInput(K.LEFTARROW);
    }

    pressItem(page, -1); // Start

    assert.deepEqual(engine.cvarSets.filter(([name]) => name === 'hw_streak_time'), [['hw_streak_time', '0']]);
  });

  void test('Rounds and Quiet Time offer no less than a real game, though the variables accept less', () => {
    // hw_rounds 1 and hw_quiet_time 0 are for testing from the console or a config.
    const { getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();

    assert.deepEqual([itemAt(page, 0, NumberInput).min, itemAt(page, 0, NumberInput).max], [2, 12]);
    assert.deepEqual([itemAt(page, 2, NumberInput).min, itemAt(page, 2, NumberInput).max], [30, 120]);
  });

  void test('Start always hosts a multiplayer game on the selected map, never a bare singleplayer map', () => {
    const { engine, calls, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 1); // hw_e1m2
    pressItem(getNewGameSettingsPage(), -1); // Start, no changes made

    assert.deepEqual(calls.startMultiplayerGame, ['hw_e1m2']);
    assert.equal(calls.forceClose, 1);
    assert.deepEqual(engine.appendedConsoleText, []); // disconnect only sent when a server is active
  });

  void test('Start disconnects first when a server is already active', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.Session.hosting = true;

    pressItem(getNewGamePage(), 0);
    pressItem(getNewGameSettingsPage(), -1);

    assert.deepEqual(engine.appendedConsoleText, ['disconnect\n']);
  });

  void test('Start commits rounds/max-players/quiet-time/streak-time/private-game only when actually changed from what was loaded', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.SetCvar('hw_rounds', '10');
    engine.SetCvar('hw_maxplayers', '4');
    engine.SetCvar('hw_quiet_time', '90');
    engine.SetCvar('sv_public', '1');
    engine.SetCvar('_cl_name', 'Christian');
    engine.cvarSets.length = 0; // discard the setup writes above

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();
    itemAt(page, 0, NumberInput).setValue(5); // Rounds: 5
    itemAt(page, 1, NumberInput).setValue(2); // Max Players: 2
    itemAt(page, 2, NumberInput).setValue(60); // Quiet Time: 60
    itemAt(page, 3, NumberInput).setValue(6); // Streak Time: 6
    itemAt(page, 4, Toggle).setValue(1); // private
    pressItem(page, -1); // Start

    assert.deepEqual(engine.cvarSets, [
      ['hw_rounds', '5'],
      ['sv_public', '0'],
      ['hw_maxplayers', '2'],
      ['hw_quiet_time', '60'],
      ['hw_streak_time', '6'],
      ['hostname', "Christian's game"],
    ]);
  });

  void test('Start does not touch cvars that were left unchanged', () => {
    const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
    engine.SetCvar('hw_rounds', '10');
    engine.SetCvar('hw_maxplayers', '4');
    engine.SetCvar('hw_quiet_time', '90');
    engine.SetCvar('sv_public', '1');
    engine.cvarSets.length = 0; // discard the setup writes above

    pressItem(getNewGamePage(), 0);
    pressItem(getNewGameSettingsPage(), -1); // Start, no changes made

    // hostname is committed unconditionally on every Start (see the dedicated tests below) --
    // this test only cares that hw_rounds/hw_maxplayers/hw_quiet_time/hw_streak_time/sv_public are
    // left alone when unchanged.
    assert.deepEqual(engine.cvarSets.filter(([name]) => name !== 'hostname'), []);
  });

  void describe('Start sets hostname from the profile name', () => {
    void test('derives "<name>\'s game" from the current _cl_name', () => {
      const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
      engine.SetCvar('_cl_name', 'Christian');
      engine.cvarSets.length = 0; // discard the setup write above

      pressItem(getNewGamePage(), 0);
      pressItem(getNewGameSettingsPage(), -1); // Start, no other changes

      assert.deepEqual(engine.cvarSets, [['hostname', "Christian's game"]]);
    });

    void test('falls back to UNNAMED when the profile name is empty or whitespace-only', () => {
      const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
      engine.SetCvar('_cl_name', '   ');
      engine.cvarSets.length = 0;

      pressItem(getNewGamePage(), 0);
      pressItem(getNewGameSettingsPage(), -1); // Start

      assert.deepEqual(engine.cvarSets, [['hostname', 'UNNAMED']]);
    });

    void test('is committed every Start, unlike hw_rounds/sv_public which only commit on change', () => {
      const { engine, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);
      engine.SetCvar('_cl_name', 'Christian');
      engine.SetCvar('hostname', "Christian's game"); // already matches what Start would compute
      engine.cvarSets.length = 0;

      pressItem(getNewGamePage(), 0);
      pressItem(getNewGameSettingsPage(), -1); // Start, hostname value unchanged

      assert.deepEqual(engine.cvarSets, [['hostname', "Christian's game"]]);
    });
  });

  void test('Escape pops back to the map picker', () => {
    const { calls, getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 0);
    getNewGameSettingsPage().handleInput(K.ESCAPE);

    assert.equal(calls.pop, 1);
  });

  void test('attaches the header bitmap font to the Start button once it finishes loading', async () => {
    const { getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();

    assert.equal(itemAt(page, -1, Action).font, null);

    await Promise.resolve(); // flush LoadBitmapFont's promise

    assert.equal(itemAt(page, -1, Action).font?.charset, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  });

  void test('layout.hitTest resolves the Rounds/Max Players/Quiet Time/Streak Time/Private Game fields and the right-aligned Start button', async () => {
    const { getNewGamePage, getNewGameSettingsPage } = createMainMenuRig(HellwaveMenu);

    pressItem(getNewGamePage(), 0);
    const page = getNewGameSettingsPage();

    await Promise.resolve(); // flush LoadBitmapFont's promise, so Start is measured with the real font

    // Field rows no longer care about px (the whole row width is clickable) -- only py matters.
    // Each row is item.getHeight() (8, default) + spacing (12) = 20 virtual units tall.
    assert.equal(layoutOf(page).hitTest(page.items, 999, 174), 0); // Rounds field row (startY=170)
    assert.equal(layoutOf(page).hitTest(page.items, 999, 194), 1); // Max Players field row (170+20)
    assert.equal(layoutOf(page).hitTest(page.items, 999, 214), 2); // Quiet Time field row (170+40)
    assert.equal(layoutOf(page).hitTest(page.items, 999, 234), 3); // Streak Time field row (170+60)
    assert.equal(layoutOf(page).hitTest(page.items, 999, 254), 4); // Private Game field row (170+80)
    // "Start!" is 6 chars * 14px (mock cellWidth) = 84px wide, right/bottom edges at (632, 352).
    assert.equal(layoutOf(page).hitTest(page.items, 590, 344), 5); // Start, bottom-right corner
    assert.equal(layoutOf(page).hitTest(page.items, 500, 344), null); // left of Start's column
    assert.equal(layoutOf(page).hitTest(page.items, 590, 100), null); // above Start's row
  });
});
