import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import Vector from '../../../shared/Vector.ts';
import { createInertEdict, createInertGameApi, createMutableEngineApi } from '../../../../test/support/entityMocks.ts';
import { serializableFieldsOf } from '../../../../test/support/serialization.ts';

await import('../../id1/GameAPI.ts');

const { channel, clientEvent, formatMoney, fromBuyImpulse, items, toBuyImpulse } = await import('../Defs.ts');
const { ServerGameAPI } = await import('../GameAPI.ts');
const { phases } = await import('../Phases.ts');
const hellwavePlayerModule = await import('../entity/Player.ts');

const { buyMenuItems } = hellwavePlayerModule;
const HellwavePlayer = hellwavePlayerModule.default;

/** A player that lets a test run the protected steps of a purchase and of the impulse handling. */
class TestPlayer extends HellwavePlayer {
  buyMenuPurchase(itemId: keyof typeof buyMenuItems): void {
    this._buyMenuPurchase(itemId);
  }

  weaponFrame(): void {
    this._weaponFrame();
  }
}

type ItemId = keyof typeof buyMenuItems;

const itemIds = Object.keys(buyMenuItems).map(Number) as ItemId[];

/** What a purchase can change, and what the limits of a player are in Hellwave. */
const FULL = {
  health: 250,
  armorvalue: 200,
  armortype: 0.8,
  ammo_shells: 500,
  ammo_nails: 500,
  ammo_rockets: 200,
  ammo_cells: 600,
};

const ALL_WEAPONS = items.IT_SHOTGUN | items.IT_SUPER_SHOTGUN | items.IT_NAILGUN | items.IT_SUPER_NAILGUN
  | items.IT_GRENADE_LAUNCHER | items.IT_ROCKET_LAUNCHER | items.IT_LIGHTNING;

/**
 * Create a rich player at the shop. What it buys is spawned as the real entity of the game, by the game's own registry.
 * @param state What the player has already.
 * @returns The player, what the purchases told its client, and the bought entities that are still lying around.
 */
function createShopper(state: Partial<TestPlayer> = {}) {
  const messages: string[] = [];
  const lying = new Set<string>();

  const engine = createMutableEngineApi({
    SpawnEntity(classname: string, initialData: object) {
      const entityClass = ServerGameAPI._entityRegistry.get(classname);
      assert.ok(entityClass, `${classname} is an entity of the game`);

      const edict = createInertEdict();
      edict.freeEdict = () => { lying.delete(classname); };

      const entity = Object.assign(new entityClass(edict, gameAPI), initialData).initializeEntity();
      entity.spawn();
      lying.add(classname);

      return Object.assign(edict, { entity });
    },
  });
  const gameAPI = createInertGameApi({ deathmatch: 0, coop: 1, manager: { phase: phases.quiet, phase_ending_time: 90 } }, engine);
  const player = Object.create(TestPlayer.prototype) as TestPlayer;

  Object.assign(player, {
    money: 100000,
    buyzone: 1,
    origin: new Vector(),
    angles: new Vector(),
    view_ofs: new Vector(0, 0, 22),
    health: 100,
    max_health: 100,
    armorvalue: 0,
    armortype: 0,
    ammo_shells: 0,
    ammo_nails: 0,
    ammo_rockets: 0,
    ammo_cells: 0,
    items: items.IT_AXE,
    weapon: items.IT_AXE,
    impulse: 0,
    attack_finished: 0,
    engine,
    game: gameAPI,
    startSound() {},
    setWeapon() {},
    dispatchEvent(eventType: number, ...args: unknown[]) {
      if (eventType === clientEvent.BUY_MESSAGE) {
        messages.push(args[0] as string);
      }
    },
    ...state,
  });

  return { player, messages, lying };
}

/**
 * @param player The player.
 * @returns What the detail text of an item can speak of, by its unit.
 */
function belongings(player: TestPlayer): Record<string, number> {
  return {
    health: player.health,
    armor: player.armorvalue,
    shells: player.ammo_shells,
    nails: player.ammo_nails,
    rockets: player.ammo_rockets,
    cells: player.ammo_cells,
  };
}

/**
 * Create a minimal player-shaped stub that can exercise HellwavePlayer methods.
 * @returns Player-like stub.
 */
function createPlayerStub() {
  const sounds: Array<{ soundChannel: number; soundName: string }> = [];
  const dispatchedEvents: unknown[][] = [];
  // A real player needs an edict and a whole game; the purchase reads the members below.
  const player = Object.create(TestPlayer.prototype) as TestPlayer;

  Object.assign(player, {
    money: 500,
    buyzone: 1, // physically inside a buyzone, per the purely server-side check
    ammo_shells: 0,
    ammo_nails: 0,
    ammo_rockets: 0,
    ammo_cells: 0,
    items: 0,
    weapon: 0,
    impulse: 0,
    game: {
      deathmatch: false,
    },
    startSound(soundChannel: number, soundName: string) {
      sounds.push({ soundChannel, soundName });
    },
    dispatchEvent(eventType: number, ...args: unknown[]) {
      dispatchedEvents.push([eventType, ...args]);
    },
    centerPrint(message: string) {
      assert.fail(`Unexpected centerPrint: ${message}`);
    },
    consolePrint(message: string) {
      assert.fail(`Unexpected consolePrint: ${message}`);
    },
    setWeapon() {
      assert.fail('Unexpected weapon switch during shell purchase');
    },
  });

  return { player, sounds, dispatchedEvents };
}

void describe('HellwavePlayer', () => {
  void test('serializableFields is a frozen array from @entity', () => {
    const fields = serializableFieldsOf(HellwavePlayer);

    assert.ok(Array.isArray(fields));
    assert.ok(Object.isFrozen(fields));
    assert.deepEqual(fields, ['money', 'buyzone', 'buyzone_time', 'spectating', 'streak_kills', 'streak_bonus', 'streak_ending_time', '_heldGun', '_heldAxe', '_lastGun']);
    assert.equal(buyMenuItems[2].cost, 200);
  });

  void test('buys shell bundles through the buy menu and dispatches a money update plus purchase feedback', () => {
    const { player, sounds, dispatchedEvents } = createPlayerStub();

    player.buyMenuPurchase(2);

    assert.equal(player.money, 300);
    assert.equal(player.ammo_shells, 20);
    assert.equal(player.items & (items.IT_SHOTGUN | items.IT_SHELLS), items.IT_SHOTGUN | items.IT_SHELLS);
    assert.deepEqual(sounds, [{ soundChannel: channel.CHAN_WEAPON, soundName: 'weapons/lock4.wav' }]);
    assert.deepEqual(dispatchedEvents, [
      [clientEvent.MONEY_UPDATE, 300],
      [clientEvent.BUY_MESSAGE, `bought ${buyMenuItems[2].label}!`, 2],
    ]);
  });

  void test('dispatches buy-message feedback instead of centerPrint when funds are insufficient', () => {
    const { player, dispatchedEvents } = createPlayerStub();
    player.money = 0;

    player.buyMenuPurchase(2);

    assert.equal(player.money, 0);
    assert.deepEqual(dispatchedEvents, [
      [clientEvent.BUY_MESSAGE, `you need ${formatMoney(buyMenuItems[2].cost)} to buy that!`, null],
    ]);
  });

  void test('dispatches buy-message feedback instead of centerPrint when the player cannot carry more', () => {
    const { player, dispatchedEvents } = createPlayerStub();
    player.armorvalue = 200; // item 1 (Heavy Armor) is only available below 200

    player.buyMenuPurchase(1);

    assert.equal(player.money, 500);
    assert.deepEqual(dispatchedEvents, [
      [clientEvent.BUY_MESSAGE, `you can't carry more ${buyMenuItems[1].label}`, null],
    ]);
  });

  void test('refuses a purchase when the player is not physically in a buyzone, regardless of what the client UI shows', () => {
    const { player, dispatchedEvents } = createPlayerStub();
    player.buyzone = 0;

    player.buyMenuPurchase(2);

    assert.equal(player.money, 500);
    assert.deepEqual(dispatchedEvents, [
      [clientEvent.BUY_MESSAGE, 'you are not in a buyzone!', null],
    ]);
  });

  void test('a buy-range impulse becomes a purchase at once, also while a shot is not finished', () => {
    const { player, dispatchedEvents } = createPlayerStub();
    player.impulse = toBuyImpulse(2);
    player.game.time = 10;
    player.attack_finished = 10.8; // a rocket was fired in this very tick

    player.weaponFrame();

    assert.equal(player.impulse, 0);
    assert.equal(player.money, 300);
    assert.deepEqual(dispatchedEvents, [
      [clientEvent.MONEY_UPDATE, 300],
      [clientEvent.BUY_MESSAGE, `bought ${buyMenuItems[2].label}!`, 2],
    ]);
  });

  void test('other impulses still wait for the shot to finish', () => {
    const { player } = createPlayerStub();
    player.impulse = 3;
    player.game.time = 10;
    player.attack_finished = 10.8;

    player.weaponFrame();

    assert.equal(player.impulse, 3);
  });
});

void describe('what the buy menu sells', () => {
  void test('every item brings exactly what its card says, and leaves nothing lying around', () => {
    for (const itemId of itemIds) {
      const item = buyMenuItems[itemId];
      const { player, messages, lying } = createShopper();
      const before = belongings(player);
      const [amount, unit] = item.grants.split(' ');

      player.buyMenuPurchase(itemId);

      assert.deepEqual(belongings(player), { ...before, [unit]: before[unit] + Number(amount) }, item.label);
      assert.equal(player.money, 100000 - item.cost, item.label);
      assert.deepEqual(messages, [`bought ${item.label}!`]);
      // the megahealth stays as an invisible entity that takes the extra health away again
      assert.deepEqual([...lying], itemId === 9 ? ['item_health'] : [], item.label);
    }
  });

  void test('a full player pays for nothing', () => {
    for (const itemId of itemIds) {
      const { player, messages } = createShopper({ ...FULL, items: items.IT_AXE | ALL_WEAPONS });
      const before = belongings(player);

      player.buyMenuPurchase(itemId);

      assert.equal(player.money, 100000, buyMenuItems[itemId].label);
      assert.deepEqual(belongings(player), before);
      assert.deepEqual(messages, [`you can't carry more ${buyMenuItems[itemId].label}`]);
    }
  });

  void test('a weapon the player does not own can be bought with full ammo', () => {
    const weapons: Array<[ItemId, number]> = [
      [2, items.IT_SHOTGUN], [3, items.IT_SUPER_SHOTGUN], [4, items.IT_NAILGUN], [5, items.IT_SUPER_NAILGUN],
      [6, items.IT_GRENADE_LAUNCHER], [7, items.IT_ROCKET_LAUNCHER], [8, items.IT_LIGHTNING],
    ];

    for (const [itemId, weapon] of weapons) {
      const { player, messages, lying } = createShopper({ ...FULL, items: items.IT_AXE | (ALL_WEAPONS & ~weapon) });

      player.buyMenuPurchase(itemId);

      assert.notEqual(player.items & weapon, 0, buyMenuItems[itemId].label);
      assert.deepEqual(messages, [`bought ${buyMenuItems[itemId].label}!`]);
      assert.equal(lying.size, 0);
    }
  });

  void test('an owned weapon can be bought for the last bit of ammo, and is used up by it', () => {
    // The backpack alone would fill the nails, and nobody would pick up the nailgun any more.
    const { player, messages, lying } = createShopper({ items: items.IT_AXE | items.IT_NAILGUN, ammo_nails: 480 });

    player.buyMenuPurchase(4);

    assert.equal(player.ammo_nails, 500);
    assert.deepEqual(messages, [`bought ${buyMenuItems[4].label}!`]);
    assert.equal(lying.size, 0);
  });

  void test('every purchase is answered with exactly one message, also a refused one', () => {
    for (const state of [{}, { buyzone: 0 as const }, { money: 0 }, { ...FULL, items: ALL_WEAPONS }]) {
      for (const itemId of itemIds) {
        const { player, messages } = createShopper(state);

        player.buyMenuPurchase(itemId);

        assert.equal(messages.length, 1, `${buyMenuItems[itemId].label}: ${messages.join(', ')}`);
      }
    }
  });
});

void describe('toBuyImpulse / fromBuyImpulse', () => {
  void test('round-trips every catalog item id through the buy-impulse range', () => {
    for (let itemId = 1; itemId <= 9; itemId++) {
      assert.equal(fromBuyImpulse(toBuyImpulse(itemId)), itemId);
    }
  });

  void test('keeps the buy-impulse range disjoint from the 1-9 weapon-select range', () => {
    for (let itemId = 1; itemId <= 9; itemId++) {
      assert.ok(toBuyImpulse(itemId) > 9);
    }
  });

  void test('rejects impulses outside the buy-menu range', () => {
    assert.equal(fromBuyImpulse(21), null); // the old open/close toggle impulse, now unused
    assert.equal(fromBuyImpulse(5), null); // a plain weapon-select impulse
    assert.equal(fromBuyImpulse(101), null); // the money cheat impulse
  });
});
