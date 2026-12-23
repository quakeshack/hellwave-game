import type { ClientEngineAPI, MenuItem, MenuPage } from '../../../../shared/GameInterfaces.ts';

import { K } from '../../../../shared/Keys.ts';
import { formatMoney } from '../../Defs.ts';
import { buyMenuItems, type BuyMenuItemId } from '../../entity/Player.ts';

import MenuCommon from './MenuCommon.ts';
import PurchaseQueue from './PurchaseQueue.ts';
import type HellwaveHUD from '../HUD.ts';

// How long purchase feedback (e.g. "bought Heavy Armor!") stays visible before fading, ticked
// down in `tick()` every HUD frame regardless of whether the buy page itself is open.
const FEEDBACK_DURATION_SECONDS = 3.0;

// Buy-menu row layout, shared between the `VerticalLayout` config and the focus-marker
// `customDraw` below so the two stay in sync.
const BUY_MENU_START_Y = 70;
const BUY_MENU_SPACING = 8;
const BUY_MENU_CURSOR_X = 40;
const BUY_MENU_LABEL_X = 70;

/**
 * Whether a key that reached the menu is the one a binding names. A letter arrives in upper case while Shift is held.
 * @param key The key.
 * @param boundKey What `Key.GetKeyForBinding` returned: the character itself, or the name of the key in `K`.
 * @returns True when it is that key.
 */
function isBoundKey(key: K, boundKey: string | null): boolean {
  return boundKey !== null && (K[key] ?? String.fromCharCode(key)).toLowerCase() === boundKey.toLowerCase();
}

/**
 * The hellwave buy menu ('hellwave_buy'), a real `MenuPage` on the stack rather than a manually
 * drawn HUD overlay (see plans/hellwave-buy-menu-mouse.md for why it's built this way). One
 * instance is owned by each live `HellwaveHUD` (a fresh HUD is constructed on every map load) --
 * holds a plain reference back to its owner to read `inventory`/clientdata/`stats`-derived state,
 * the same "hold a reference to the owner, read its public state directly" shape `EntityWrapper<T>`
 * already uses server-side, just without the `WeakRef`: a HUD instance has a simple one-map-load
 * lifetime, with no serialization/recycling concern to guard against.
 */
export default class HellwaveBuyMenu {
  // Whichever instance is currently live -- the `hw_buymenu` command is registered once,
  // statically (see `Init`), not per-instance, so its handler needs a way to reach whichever
  // HUD/BuyMenu pair is currently active.
  static #active: HellwaveBuyMenu | null = null;

  readonly #hud: HellwaveHUD;
  readonly #engine: ClientEngineAPI;
  readonly #purchases: PurchaseQueue;

  #actions: Map<BuyMenuItemId, MenuItem> = new Map();
  #moneyLabel: MenuItem | null = null;
  #feedbackLabel: MenuItem | null = null;
  #feedbackExpiry = -Infinity;

  constructor(hud: HellwaveHUD, engine: ClientEngineAPI) {
    this.#hud = hud;
    this.#engine = engine;
    this.#purchases = new PurchaseQueue(engine);
  }

  /**
   * Register the buy menu as a real page on the menu stack -- instead of a manually drawn
   * overlay -- so it gets mouse click/hover, cursor handling, and Escape/Back navigation for
   * free from the same pipeline the main menu already uses. Opened by the `hw_buymenu` client
   * command (see `Init`) whenever the server confirms we're in a buyzone; closed either by the
   * player (Escape/Back or the key that opened it, purely local) or reactively if the server later says we've left the
   * zone. The server has no notion of "menu open" at all -- purchases carry their own dedicated
   * impulse range (`toBuyImpulse`/`fromBuyImpulse` in Defs.ts) and are validated independently
   * each time one lands, so this page can freely open/close without any server round-trip.
   */
  register(): void {
    const { Action, Label, MenuPage: MenuPageClass, VerticalLayout } = this.#engine.Menu;
    const viewport = MenuCommon.getViewport(this.#engine);

    this.#moneyLabel = new Label({ label: '' });
    this.#feedbackLabel = new Label({ label: '', visible: false });

    const items: MenuItem[] = [
      new Label({ label: 'Available for purchase:' }),
      this.#moneyLabel,
    ];

    for (const key of Object.keys(buyMenuItems)) {
      const itemId = Number(key) as BuyMenuItemId;
      const action = new Action({
        label: '',
        action: (): void => { this.#purchases.add(itemId); },
      });
      this.#actions.set(itemId, action);
      items.push(action);
    }

    // Below the list, not above it -- so a purchase confirmation/rejection message never
    // shifts the row positions the player is currently looking at.
    items.push(this.#feedbackLabel);

    const page = new MenuPageClass({
      // The built-in blinking cursor glyph is drawn via `customDraw` below instead -- see there
      // for why.
      layout: new VerticalLayout({
        startY: BUY_MENU_START_Y, spacing: BUY_MENU_SPACING, labelX: BUY_MENU_LABEL_X, cursorX: BUY_MENU_CURSOR_X, showCursor: false,
      }),
      items,
      // Hellwave is always coop-shaped, even solo -- other players, monsters, and the round
      // timer must keep running while one player is shopping, unlike the classic single-player
      // pause-on-menu behavior every other page keeps by default.
      pausesGame: false,
      onEnter: (): void => {
        this.#refreshActions();
        this.#refreshMoneyLabel();
        this.#hud.setBuyMenuBlur(true);
      },
      onExit: (): void => { this.#hud.setBuyMenuBlur(false); },
      onEscape: (): void => { this.#engine.Menu.Pop(); },
      // `VerticalLayout`'s own cursor (code 12/13) draws whatever a font's low-range "graphics"
      // cells happen to contain -- not guaranteed to look like a selection indicator at all. Draw
      // a plain printable `>` next to the focused row instead, computed fresh every frame directly
      // from `page.cursor`/`page.items` so it's always in sync without a separate refresh hook.
      customDraw: (page: MenuPage): void => {
        page.layout?.draw(page.items, page.cursor);

        const { Menu } = this.#engine;
        let y = BUY_MENU_START_Y;

        for (const [index, item] of page.items.entries()) {
          if (!item.visible) {
            continue;
          }

          if (index === page.cursor && item.focusable) {
            Menu.PrintWhite(BUY_MENU_CURSOR_X, y, '>');
          }

          y += item.getHeight() + BUY_MENU_SPACING;
        }
      },
      customHandleInput: (key: K, _page: MenuPage, defaultHandleInput: (key: K) => boolean): boolean => {
        if (key >= (49 as K) && key <= (57 as K)) { // '1'-'9'
          const itemId = (key - 48) as BuyMenuItemId; // key - '0'

          // Rows are always shown now, even when unaffordable/unbuyable (dimmed via `enabled`)
          // -- the numeric shortcut has to respect that the same way a click already does.
          // Whether the money still lasts after the purchases ahead of it is up to the server.
          if (this.#actions.get(itemId)!.enabled) {
            this.#purchases.add(itemId);
          }

          return true;
        }

        if (isBoundKey(key, this.#engine.Key.GetKeyForBinding('hw_buymenu'))) {
          this.#engine.Menu.Pop();
          return true;
        }

        return defaultHandleInput(key);
      },
      viewport,
    });

    this.#engine.Menu.RegisterPage('hellwave_buy', page);
    HellwaveBuyMenu.#active = this;
  }

  /**
   * Clear this instance's claim on the "currently active" slot the `hw_buymenu` command reads --
   * called from `HellwaveHUD.shutdown()`. Purchases that have not been sent yet belong to the map that ends.
   */
  dispose(): void {
    this.#purchases.clear();

    if (HellwaveBuyMenu.#active === this) {
      HellwaveBuyMenu.#active = null;
    }
  }

  isOpen(): boolean {
    return this.#engine.Menu.IsOpen('hellwave_buy');
  }

  /**
   * The player has left the buy zone, or the shop has closed: closes the menu, and what is still waiting to be bought is
   * forgotten. Closing the menu alone keeps it, so that the key right after the last purchase loses nothing.
   */
  leaveBuyzone(): void {
    this.#purchases.clear();

    if (this.isOpen()) {
      this.#engine.Menu.Pop();
    }
  }

  /**
   * Refresh the buy menu's rows and balance label -- only meaningful (and only does work) while
   * the menu is actually open, called whenever something changes that decides what can be bought: the clientdata, and
   * the immediate `MONEY_UPDATE` event a purchase fires, whichever lands first.
   */
  refreshIfOpen(): void {
    if (!this.isOpen()) {
      return;
    }

    this.#refreshActions();
    this.#refreshMoneyLabel();
  }

  /**
   * The server has answered a purchase: sends the next one and shows the message (e.g. "bought Heavy Armor!") for a few
   * seconds -- ticked down in `tick()`, which runs every HUD frame regardless of whether the buy page itself is visible.
   */
  handleAnswer(message: string): void {
    this.#purchases.handleAnswer();

    const feedbackLabel = this.#feedbackLabel;

    if (feedbackLabel === null) {
      return;
    }

    feedbackLabel.label = message;
    feedbackLabel.visible = true;
    this.#feedbackExpiry = this.#engine.Time.game + FEEDBACK_DURATION_SECONDS;
  }

  /**
   * Tick down purchase feedback visibility and keep the purchases going. Called every HUD frame, not just while the buy
   * page is open.
   */
  tick(gametime: number): void {
    this.#purchases.tick(gametime);

    const feedbackLabel = this.#feedbackLabel;

    if (feedbackLabel !== null && feedbackLabel.visible && gametime >= this.#feedbackExpiry) {
      feedbackLabel.visible = false;
    }
  }

  /**
   * Refresh every row's label and enabled state. Rows are always shown -- items the player can't
   * currently afford or buy (e.g. armor/ammo already at cap) stay visible but dimmed (`Action`'s
   * own `enabled`-gated draw/activation), so the full catalog is always visible as a reference.
   */
  #refreshActions(): void {
    const currentMoney = this.#hud.inventory.money[0] ?? 0;
    const availabilityContext = this.#hud.getBuyAvailabilityContext();

    for (const [itemId, action] of this.#actions) {
      const item = buyMenuItems[itemId];

      action.enabled = item.available(availabilityContext) && item.cost <= currentMoney;
      action.label = `[${itemId}] ${formatMoney(item.cost).padStart(5)} - ${item.label} (${item.grants})`;
    }
  }

  #refreshMoneyLabel(): void {
    this.#moneyLabel!.label = `Balance: ${formatMoney(this.#hud.inventory.money[0] ?? 0)}`;
  }

  static Init(engineAPI: ClientEngineAPI): void {
    engineAPI.RegisterCommand('hw_buymenu', (): void => {
      const active = HellwaveBuyMenu.#active;

      if (active === null) {
        return;
      }

      // Keys that are no text, F1 for example, run their command in a menu too instead of reaching the page.
      if (active.isOpen()) {
        engineAPI.Menu.Pop();
        return;
      }

      if (active.#hud.isInBuyzone()) {
        engineAPI.Menu.Open('hellwave_buy');
      }
    });
  }

  static Shutdown(engineAPI: ClientEngineAPI): void {
    engineAPI.UnregisterCommand('hw_buymenu');
  }
}
