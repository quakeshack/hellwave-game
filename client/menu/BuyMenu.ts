import type { Action, ClientEngineAPI, MenuItem, MenuPage } from '../../../../shared/GameInterfaces.ts';

import { K } from '../../../../shared/Keys.ts';
import Vector from '../../../../shared/Vector.ts';
import { formatMoney } from '../../Defs.ts';
import { buyMenuItems, type BuyMenuItemId } from '../../entity/Player.ts';

import BuyMenuCard, { BuyMenuCardState } from './BuyMenuCard.ts';
import BuyMenuLayout, { GRID_WIDTH, GRID_X } from './BuyMenuLayout.ts';
import MenuCommon from './MenuCommon.ts';
import PurchaseQueue from './PurchaseQueue.ts';
import type HellwaveHUD from '../HUD.ts';

// How long purchase feedback (e.g. "bought Heavy Armor!") stays visible before fading, ticked
// down in `tick()` every HUD frame regardless of whether the buy page itself is open.
const FEEDBACK_DURATION_SECONDS = 3.0;

// The lines above and below the grid of cards, in Hellwave's menu space.
const HEADER_Y = 14;
const HEADER_TEXT_SCALE = 2;
const DETAIL_Y = 328;

const TIME_COLOR = new Vector(0.75, 0.75, 0.75);
const FEEDBACK_COLOR = new Vector(0.6, 1.0, 0.55);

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
 * Formats the time left as minutes and seconds.
 * @param seconds Not negative.
 * @returns For example `0:47`.
 */
function formatTimeLeft(seconds: number): string {
  const wholeSeconds = Math.floor(seconds);

  return `${Math.floor(wholeSeconds / 60)}:${(wholeSeconds % 60).toString().padStart(2, '0')}`;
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

  /** One card per item, in the order of the keys 1 to 9. */
  readonly #cards: readonly BuyMenuCard[] = Object.entries(buyMenuItems)
    .map(([key, item]) => new BuyMenuCard(Number(key) as BuyMenuItemId, item));

  /** What the page selects and activates, one per card and in the same order. */
  readonly #actions: readonly MenuItem[];

  readonly #title: Action;
  readonly #layout: BuyMenuLayout;

  /** The server's answer to the last purchase, null once it has been shown long enough. */
  #feedback: string | null = null;
  #feedbackExpiry = -Infinity;

  constructor(hud: HellwaveHUD, engine: ClientEngineAPI) {
    this.#hud = hud;
    this.#engine = engine;
    this.#purchases = new PurchaseQueue(engine);
    this.#title = new engine.Menu.Action({ label: 'BUY' });
    this.#layout = new BuyMenuLayout(engine, this.#cards);
    this.#actions = this.#cards.map((card: BuyMenuCard): MenuItem => new engine.Menu.Action({
      label: card.item.label,
      action: (): void => { this.#purchases.add(card.itemId); },
    }));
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
    const { MenuPage: MenuPageClass } = this.#engine.Menu;

    const page = new MenuPageClass({
      layout: this.#layout,
      items: [...this.#actions],
      // Hellwave is always coop-shaped, even solo -- other players, monsters, and the round
      // timer must keep running while one player is shopping, unlike the classic single-player
      // pause-on-menu behavior every other page keeps by default.
      pausesGame: false,
      onEnter: (): void => {
        this.#refreshCards();
        this.#layout.restartTurn();
        this.#hud.setBuyMenuBlur(true);
      },
      onExit: (): void => { this.#hud.setBuyMenuBlur(false); },
      onEscape: (): void => { this.#engine.Menu.Pop(); },
      customDraw: (page: MenuPage): void => {
        this.#drawHeader();
        this.#layout.draw(page.items, page.cursor);
        this.#drawDetail(this.#cards[page.cursor]);
      },
      customHandleInput: (key: K, _page: MenuPage, defaultHandleInput: (key: K) => boolean): boolean => {
        if (key >= (49 as K) && key <= (57 as K)) { // '1'-'9'
          const card = this.#cards[key - 49];

          // The same rule as for a click: a card that is full or too expensive does nothing.
          // Whether the money still lasts after the purchases ahead of it is up to the server.
          if (card.state === BuyMenuCardState.buyable) {
            this.#purchases.add(card.itemId);
          }

          return true;
        }

        if (isBoundKey(key, this.#engine.Key.GetKeyForBinding('hw_buymenu'))) {
          this.#engine.Menu.Pop();
          return true;
        }

        return defaultHandleInput(key);
      },
      viewport: MenuCommon.getViewport(this.#engine),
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
   * Refresh the buy menu's cards -- only meaningful (and only does work) while
   * the menu is actually open, called whenever something changes that decides what can be bought: the clientdata, and
   * the immediate `MONEY_UPDATE` event a purchase fires, whichever lands first.
   */
  refreshIfOpen(): void {
    if (!this.isOpen()) {
      return;
    }

    this.#refreshCards();
  }

  /**
   * The server has answered a purchase: sends the next one and shows the message (e.g. "bought Heavy Armor!") for a few
   * seconds -- ticked down in `tick()`, which runs every HUD frame regardless of whether the buy page itself is visible.
   * @param boughtItemId The item whose card flashes, null when the purchase was refused.
   */
  handleAnswer(message: string, boughtItemId: BuyMenuItemId | null): void {
    this.#purchases.handleAnswer();

    if (boughtItemId !== null) {
      this.#layout.flash(boughtItemId);
    }

    this.#feedback = message;
    this.#feedbackExpiry = this.#engine.Time.game + FEEDBACK_DURATION_SECONDS;
  }

  /**
   * Tick down purchase feedback visibility and keep the purchases going. Called every HUD frame, not just while the buy
   * page is open.
   */
  tick(gametime: number): void {
    this.#purchases.tick(gametime);

    if (this.#feedback !== null && gametime >= this.#feedbackExpiry) {
      this.#feedback = null;
    }
  }

  #getMoney(): number {
    return this.#hud.inventory.money[0] ?? 0;
  }

  /**
   * Works out what can be bought now. What cannot is dimmed but still selectable, so the line below the grid can say
   * what is missing.
   */
  #refreshCards(): void {
    const context = this.#hud.getBuyAvailabilityContext();
    const money = this.#getMoney();

    for (const [index, card] of this.#cards.entries()) {
      card.refresh(context, money);
      this.#actions[index].enabled = card.state === BuyMenuCardState.buyable;
    }
  }

  /** Title, time left and balance. The HUD leaves its own out while the menu is open. */
  #drawHeader(): void {
    const balance = formatMoney(this.#getMoney());
    const timeLeft = this.#hud.getQuietTimeLeft();

    MenuCommon.drawTitle(this.#engine, GRID_X, HEADER_Y, this.#title);

    if (timeLeft !== null) {
      MenuCommon.drawCenteredText(this.#engine, GRID_X, GRID_WIDTH, HEADER_Y, formatTimeLeft(timeLeft), { scale: HEADER_TEXT_SCALE, color: TIME_COLOR });
    }

    MenuCommon.drawText(
      this.#engine, GRID_X + GRID_WIDTH - MenuCommon.measureText(this.#engine, balance, HEADER_TEXT_SCALE), HEADER_Y, balance,
      { scale: HEADER_TEXT_SCALE, highlighted: true },
    );
  }

  /** What the selected item brings, or for a few seconds what became of the last purchase. */
  #drawDetail(card: BuyMenuCard): void {
    if (this.#feedback !== null) {
      MenuCommon.drawCenteredText(this.#engine, GRID_X, GRID_WIDTH, DETAIL_Y, this.#feedback, { color: FEEDBACK_COLOR });
      return;
    }

    MenuCommon.drawCenteredText(this.#engine, GRID_X, GRID_WIDTH, DETAIL_Y, card.detail);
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
