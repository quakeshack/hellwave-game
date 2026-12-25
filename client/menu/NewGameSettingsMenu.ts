import type { Action, ClientEngineAPI, Cvar } from '../../../../shared/GameInterfaces.ts';

import MenuCommon, { HEADER_FONT_GLYPH_HEIGHT, LABEL_LINE_HEIGHT } from './MenuCommon.ts';
import NewGameMenu from './NewGameMenu.ts';

// Max Players' own upper bound is the selected map's capacity (NewGameMenu.getSelectedMapMaxPlayers,
// set from MapDetails.maxplayers), applied to the NumberInput's `max` field in onEnter -- unlike
// Rounds/Quiet Time/Private Game, this field's valid range depends on which map was picked.
const MAX_PLAYERS_MIN = 2;
// The least the menu offers. `hw_rounds` and `hw_quiet_time` accept less (one round, no quiet phase) for testing from
// the console or a config; the menu keeps to what makes a game.
const ROUNDS_MENU_MIN = 2;
const QUIET_TIME_MENU_MIN = 30;
const SETTINGS_PREVIEW_Y = 70;
const SETTINGS_PREVIEW_WIDTH = 140;
// Content-block sizing for centering the whole "map preview | Rounds/Private Game fields" group
// within the page. FIELDS_COLUMN_WIDTH is the label column's own value offset (`VerticalLayout`'s
// default `x + 116` a field without an explicit valueX draws its value at, see MenuItem.ts) plus
// room for the widest value text ("yes"/"no"/a 3-digit quiet-time count). The block's own left edge
// (and so previewX/fieldsLabelX) is computed in build() from the *current* viewport width, so it
// stays centered regardless of viewport size.
const PREVIEW_GAP = 40;
const FIELDS_COLUMN_WIDTH = 116 + 32;

/**
 * The per-map settings screen picking a card leads to ('hellwave_newgame_settings'): rounds
 * count, max players, quiet time, streak time, and public/private, then Start.
 */
export default class NewGameSettingsMenu {
  /**
   * Build the hostname `Start!` commits to the server -- derived from the player's profile name
   * (`_cl_name`) rather than left for `SV.SpawnServer`'s own empty-string fallback, so a session
   * is identifiable by its host before anyone even joins. Falls back to the same `'UNNAMED'`
   * default `SV.SpawnServer`/`NET.hostname` already use if the profile name is empty or
   * whitespace-only -- reachable via the Profile page's name textbox, which has no non-empty
   * validator.
   * @returns The hostname to commit.
   */
  static #buildHostname(profileName: string): string {
    const trimmedName = profileName.trim();

    return trimmedName === '' ? 'UNNAMED' : `${trimmedName}'s game`;
  }

  /**
   * What the next game gets from a variable: the value waiting for the next map if there is one (`hw_rounds`
   * latches), else the value in effect.
   * @returns The value to show.
   */
  static #nextGameValue(variable: Cvar): number {
    return variable.pending !== null ? Number(variable.pending) : variable.value;
  }

  /**
   * Registers 'hellwave_newgame_settings'. `hw_rounds`/`hw_maxplayers`/`hw_quiet_time`/`hw_streak_time`/`sv_public`
   * are read on `onEnter` and only committed (via `SetCvar`) if actually changed, same
   * load-then-commit shape as the profile page -- deliberately *not* a cvar-bound
   * `Slider`/`Toggle`, since those read/write the real engine `Cvar` registry directly rather than
   * through `engineAPI`, which would be both untestable here (this file's tests use
   * `engineAPI.GetCvar`/`SetCvar` mocks, not the real registry). `NumberInput` (rather than
   * `ColorPicker`, used for the same "closure-backed numeric field" shape before it existed) clamps
   * at the range `hw_rounds` and `hw_quiet_time` declare, copied on `onEnter` and never below
   * `ROUNDS_MENU_MIN`/`QUIET_TIME_MENU_MIN` (the whole range of `hw_streak_time`, whose 0 turns the streaks off; and, for Max Players,
   * at `MAX_PLAYERS_MIN`/the selected map's own capacity) instead of wrapping, and draws the value
   * itself instead of it being baked into the label string. `hw_maxplayers` itself is only consumed downstream by
   * `StartGameHandler.startMultiplayerGame` (`ClientAPI.ts`), which reads it to build the
   * `maxplayers` console command sent right before `map` -- it has no other server-side meaning.
   * Starting always goes through `Menu.StartMultiplayerGame` -- hellwave has no real singleplayer
   * mode, so "New Game" hosts a (possibly solo) multiplayer/coop session either way. Start is
   * styled like the main menu's sidebar items (header font, hover-color focus feedback) and
   * pinned to the bottom-right corner rather than stacked in the Rounds/Max Players/Quiet
   * Time/Streak Time/Private Game fields column, so it needs its own custom layout instead of a single stock
   * `VerticalLayout` for all six items.
   * @returns `[startAction]`, so `Menu.ts` can attach the header font to it once it finishes
   * loading.
   */
  static build(engineAPI: ClientEngineAPI): Action[] {
    const { Menu } = engineAPI;
    const { Action, MenuPage: MenuPageClass, NumberInput, Toggle, VerticalLayout } = Menu;
    const viewport = MenuCommon.getViewport(engineAPI);

    const previewX = (viewport.width - (SETTINGS_PREVIEW_WIDTH + PREVIEW_GAP + FIELDS_COLUMN_WIDTH)) / 2;
    const fieldsLabelX = previewX + SETTINGS_PREVIEW_WIDTH + PREVIEW_GAP;

    let roundsCount = 0;
    let oldRoundsCount = 0;
    let isPrivateGame = false;
    let oldIsPrivateGame = false;
    let maxPlayersCount = MAX_PLAYERS_MIN;
    let oldMaxPlayersCount = MAX_PLAYERS_MIN;
    let quietTimeCount = 0;
    let oldQuietTimeCount = 0;
    let streakTimeCount = 0;
    let oldStreakTimeCount = 0;

    // Rounds, Quiet Time and Streak Time take `min`/`max` from their variables every onEnter, the first two with a `min`
    // no lower than the menu's own.
    const roundsInput = new NumberInput({
      label: 'Rounds',
      getValue: () => roundsCount,
      setValue: (value) => { roundsCount = value; },
    });

    // `max` is overwritten every onEnter with the selected map's own capacity
    // (NewGameMenu.getSelectedMapMaxPlayers) -- the placeholder here only matters until then.
    const maxPlayersInput = new NumberInput({
      label: 'Max Players',
      min: MAX_PLAYERS_MIN,
      max: MAX_PLAYERS_MIN,
      getValue: () => maxPlayersCount,
      setValue: (value) => { maxPlayersCount = value; },
    });

    const quietTimeInput = new NumberInput({
      label: 'Quiet Seconds',
      getValue: () => quietTimeCount,
      setValue: (value) => { quietTimeCount = value; },
    });

    const streakTimeInput = new NumberInput({
      label: 'Streak Seconds',
      getValue: () => streakTimeCount,
      setValue: (value) => { streakTimeCount = value; },
    });

    const privateToggle = new Toggle({
      label: 'Private Game',
      getValue: () => (isPrivateGame ? 1 : 0),
      setValue: (value) => { isPrivateGame = value === 1; },
      onLabel: 'yes',
      offLabel: 'no',
    });

    const startAction = new Action({ label: 'Start!', heightOverride: HEADER_FONT_GLYPH_HEIGHT });

    // Rounds/Max Players/Quiet Time/Streak Time/Private Game keep the stock two-column field layout (reused
    // directly, sliced to just those five items); Start is measured (once the header font has
    // loaded) and right-aligned separately below instead of being a sixth stacked field -- see
    // MenuCommon.buildTrailingActionLayout.
    const fieldsLayout = new VerticalLayout({ startY: 170, spacing: 12, labelX: fieldsLabelX, cursorX: fieldsLabelX - 12 });
    const settingsLayout = MenuCommon.buildTrailingActionLayout(fieldsLayout, 5, viewport);

    const settingsPage = new MenuPageClass({
      title: 'New Game',
      layout: settingsLayout,
      items: [roundsInput, maxPlayersInput, quietTimeInput, streakTimeInput, privateToggle, startAction],
      onEscape: () => { Menu.Pop(); },
      onEnter: () => {
        // The game registers all three at boot in every realm (the page gets the worker's through its cvar mirror), each
        // with its range.
        const rounds = engineAPI.GetCvar('hw_rounds')!;
        const quietTime = engineAPI.GetCvar('hw_quiet_time')!;
        const streakTime = engineAPI.GetCvar('hw_streak_time')!;

        roundsInput.min = Math.max(rounds.min!, ROUNDS_MENU_MIN);
        roundsInput.max = rounds.max!;
        quietTimeInput.min = Math.max(quietTime.min!, QUIET_TIME_MENU_MIN);
        quietTimeInput.max = quietTime.max!;
        streakTimeInput.min = streakTime.min!;
        streakTimeInput.max = streakTime.max!;
        roundsCount = oldRoundsCount = NewGameSettingsMenu.#nextGameValue(rounds);
        quietTimeCount = oldQuietTimeCount = NewGameSettingsMenu.#nextGameValue(quietTime);
        streakTimeCount = oldStreakTimeCount = NewGameSettingsMenu.#nextGameValue(streakTime);
        isPrivateGame = oldIsPrivateGame = (engineAPI.GetCvar('sv_public')?.value ?? 1) === 0;

        const mapMaxPlayers = Math.max(MAX_PLAYERS_MIN, NewGameMenu.getSelectedMapMaxPlayers());
        maxPlayersInput.max = mapMaxPlayers;
        const storedMaxPlayers = engineAPI.GetCvar('hw_maxplayers')?.value ?? mapMaxPlayers;
        maxPlayersCount = oldMaxPlayersCount = Math.min(Math.max(storedMaxPlayers, MAX_PLAYERS_MIN), mapMaxPlayers);
      },
      customDraw: (page) => {
        const picture = NewGameMenu.getMapPicture(NewGameMenu.getSelectedMapName());

        if (picture) {
          const scale = (SETTINGS_PREVIEW_WIDTH * engineAPI.Menu.viewportScale) / picture.width;
          const { x, y } = MenuCommon.toScreenPosition(engineAPI, previewX, SETTINGS_PREVIEW_Y);
          engineAPI.DrawPic(x, y, picture, scale);
        }

        for (const [lineIndex, line] of MenuCommon.wrapLabel(NewGameMenu.getSelectedMapLabel(), Math.floor(SETTINGS_PREVIEW_WIDTH / 8)).entries()) {
          const labelX = MenuCommon.centerX(previewX, SETTINGS_PREVIEW_WIDTH, line.length * 8);
          Menu.Print(labelX, SETTINGS_PREVIEW_Y + SETTINGS_PREVIEW_WIDTH + 6 + lineIndex * LABEL_LINE_HEIGHT, line);
        }

        page.layout?.draw(page.items, page.cursor);
      },
      viewport,
    });

    startAction.action = () => {
      if (roundsCount !== oldRoundsCount) {
        engineAPI.SetCvar('hw_rounds', String(roundsCount));
      }

      if (isPrivateGame !== oldIsPrivateGame) {
        engineAPI.SetCvar('sv_public', isPrivateGame ? '0' : '1');
      }

      if (maxPlayersCount !== oldMaxPlayersCount) {
        engineAPI.SetCvar('hw_maxplayers', String(maxPlayersCount));
      }

      if (quietTimeCount !== oldQuietTimeCount) {
        engineAPI.SetCvar('hw_quiet_time', String(quietTimeCount));
      }

      if (streakTimeCount !== oldStreakTimeCount) {
        engineAPI.SetCvar('hw_streak_time', String(streakTimeCount));
      }

      const profileName = engineAPI.GetCvar('_cl_name')?.string ?? '';
      engineAPI.SetCvar('hostname', NewGameSettingsMenu.#buildHostname(profileName));

      if (engineAPI.Session.hosting) {
        engineAPI.AppendConsoleText('disconnect\n');
      }
      Menu.ForceClose();
      Menu.StartMultiplayerGame(NewGameMenu.getSelectedMapName());
    };

    Menu.RegisterPage('hellwave_newgame_settings', settingsPage);

    return [startAction];
  }
}
