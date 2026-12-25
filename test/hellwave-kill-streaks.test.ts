import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { EventBus, type ServerGameEventMap } from '../../../engine/common/EventBus.ts';
import { createInertModGameApi, createMutableEngineApi } from '../../../../test/support/entityMocks.ts';
import type { HellwaveServerEvents } from '../Events.ts';
import type { ServerGameAPI as HellwaveGame } from '../GameAPI.ts';

await import('../../id1/GameAPI.ts');

const { default: BaseMonster } = await import('../../id1/entity/monster/BaseMonster.ts');
const { clientEvent } = await import('../Defs.ts');
const { default: GameManager } = await import('../GameManager.ts');
const { default: HellwavePlayer } = await import('../entity/Player.ts');
const { TurretEntity } = await import('../entity/Turret.ts');

type Player = InstanceType<typeof HellwavePlayer>;

/** A player with nothing earned yet, and what the server told its client. */
interface Fighter {
  readonly player: Player;
  readonly events: unknown[][];
}

/**
 * Create a running game with the real manager and real players in it. The players have enough of everything, so that no kill
 * drops anything.
 * @param names The names of the players.
 * @param streaktime The seconds between two kills of a streak.
 * @returns The players and what can happen to them.
 */
function createFight(names: readonly string[] = ['Ranger'], streaktime = 3) {
  const eventBus = new EventBus<ServerGameEventMap & HellwaveServerEvents>('test');
  const fighters: Fighter[] = [];
  const engine = createMutableEngineApi({
    eventBus,
    ConsolePrint() {},
    BroadcastPrint() {},
    IterateClients: () => fighters.map(({ player }: Fighter) => ({ entity: player })),
  });
  // `time` and `streaktime` are getters of the real game API; here a test sets them.
  const game = createInertModGameApi<HellwaveGame>({
    time: 10,
    streaktime,
    intermission_running: 0,
    stats: { updateSquadStats() {} },
  }, engine) as HellwaveGame & { time: number; streaktime: number };
  const manager = new GameManager(game);

  manager.subscribeToEvents();

  for (const netname of names) {
    const events: unknown[][] = [];
    const player = Object.assign(Object.create(HellwavePlayer.prototype) as Player, {
      engine,
      game,
      netname,
      money: 0,
      frags: 0,
      health: 100,
      armorvalue: 100,
      items: 0,
      spectating: false,
      dispatchEvent(eventType: number, ...args: unknown[]): void {
        events.push([eventType, ...args]);
      },
    });

    player.endStreak();
    fighters.push({ player, events });
  }

  return {
    fighters,
    game,

    /** Kills monsters at the current time, all of them within one server frame. */
    kill: (attacker: Player | InstanceType<typeof TurretEntity>, count = 1): void => {
      for (let i = 0; i < count; i++) {
        const monster = Object.assign(Object.create(BaseMonster.prototype) as InstanceType<typeof BaseMonster>, { _scheduleThink() {} });

        eventBus.publish('game.monster.killed', monster, attacker);
      }
    },

    killTeammate: (player: Player, teammate: Player): void => {
      eventBus.publish('game.player.died', teammate, player);
    },

    nextFrame: (): void => {
      manager.startFrame();
    },
  };
}

/**
 * @param fighter The player.
 * @param eventType The client event asked for.
 * @returns The arguments of every event of that type the player's client got, in order.
 */
function received({ events }: Fighter, eventType: number): unknown[][] {
  return events.filter(([type]: unknown[]) => type === eventType).map(([, ...args]: unknown[]) => args);
}

/**
 * @param fighter The player.
 * @returns The lines the player got in the message area.
 */
function linesOf(fighter: Fighter): unknown[] {
  return received(fighter, clientEvent.HUD_MESSAGE).map(([message]: unknown[]) => message);
}

void describe('the money of a streak', () => {
  void test('every kill pays Q10 more than the one before, up to twice the flat reward', () => {
    const { fighters: [{ player }], kill } = createFight();
    const paid: number[] = [];

    for (let i = 0; i < 13; i++) {
      const before = player.money;
      kill(player);
      paid.push(player.money - before);
    }

    assert.deepEqual(paid, [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 200, 200]);
  });

  void test('a kill at the very end of the window continues the streak, one after it starts over', () => {
    const { fighters: [{ player }], game, kill } = createFight();

    kill(player);
    game.time = 13;
    kill(player);
    assert.equal(player.money, 210);

    game.time = 16.05; // the second kill renewed the window until 16
    kill(player);
    assert.equal(player.money, 310);
    assert.equal(player.streak_kills, 1);
    assert.equal(player.streak_bonus, 0);
  });

  void test('every kill renews the window', () => {
    const { fighters: [{ player }], game, kill } = createFight();

    for (const time of [10, 12.5, 15, 17.5]) {
      game.time = time;
      kill(player);
    }

    assert.equal(player.streak_kills, 4);
    assert.equal(player.money, 460); // 400 and 10 + 20 + 30
  });

  void test('without a window there are no streaks, not even within one frame', () => {
    const { fighters: [fighter], kill, nextFrame } = createFight(['Ranger'], 0);

    kill(fighter.player, 5);
    nextFrame();

    assert.equal(fighter.player.money, 500);
    assert.deepEqual(received(fighter, clientEvent.KILL_STREAK), []);
  });

  void test('a dead or spectating player gets the flat reward for the kills of a late grenade', () => {
    for (const state of [{ health: 0 }, { spectating: true }]) {
      const { fighters: [fighter], kill, nextFrame } = createFight();

      Object.assign(fighter.player, state);
      kill(fighter.player, 3);
      nextFrame();

      assert.equal(fighter.player.money, 300);
      assert.deepEqual(received(fighter, clientEvent.KILL_STREAK), []);
    }
  });

  void test('a kill of the turret of a player is not part of the streak', () => {
    const { fighters: [{ player }], kill } = createFight();
    const turret = Object.assign(Object.create(TurretEntity.prototype) as InstanceType<typeof TurretEntity>, { builder: player });

    kill(player, 2);
    kill(turret, 3);

    assert.equal(player.money, 210);
    assert.equal(player.streak_kills, 2);
  });

  void test('killing a teammate ends the streak', () => {
    const { fighters: [{ player }, { player: teammate }], kill, killTeammate } = createFight(['Ranger', 'Visor']);

    kill(player, 3);
    killTeammate(player, teammate);
    kill(player);

    assert.equal(player.money, 330 - 500 + 100);
    assert.equal(player.streak_kills, 1);
  });
});

void describe('announcing a streak', () => {
  void test('a single kill is none', () => {
    const { fighters: [fighter], kill, nextFrame } = createFight();

    kill(fighter.player);
    nextFrame();

    assert.deepEqual(received(fighter, clientEvent.KILL_STREAK), []);
  });

  void test('all kills of a blast are one event, but each pays at its own step', () => {
    const { fighters: [fighter], game, kill, nextFrame } = createFight();

    kill(fighter.player, 2);
    nextFrame();
    game.time = 11;
    kill(fighter.player, 5);
    nextFrame();
    nextFrame(); // nothing new

    assert.deepEqual(received(fighter, clientEvent.KILL_STREAK), [
      [2, 10, 13],
      [7, 210, 14], // 10 + 20 + ... + 60
    ]);
    assert.equal(fighter.player.money, 910);
  });

  void test('two players who kill in the same frame have a streak each', () => {
    const { fighters: [ranger, visor], kill, nextFrame } = createFight(['Ranger', 'Visor']);

    kill(ranger.player, 2);
    kill(visor.player, 3);
    nextFrame();

    assert.deepEqual(received(ranger, clientEvent.KILL_STREAK), [[2, 10, 13]]);
    assert.deepEqual(received(visor, clientEvent.KILL_STREAK), [[3, 30, 13]]);
  });

  void test('the teammates hear of a streak at 8 and at 11 kills, the player does not', () => {
    const { fighters: [ranger, visor, bitterman], kill, nextFrame } = createFight(['Ranger', 'Visor', 'Bitterman']);

    for (let i = 0; i < 25; i++) {
      kill(ranger.player);
      nextFrame();
    }

    assert.deepEqual(linesOf(visor), ['Ranger: Octarchy!', 'Ranger: Massacre!']);
    assert.deepEqual(linesOf(bitterman), linesOf(visor));
    assert.deepEqual(linesOf(ranger), []);
  });

  void test('a blast that passes both sends the teammates only the higher one', () => {
    const { fighters: [ranger, visor], kill, nextFrame } = createFight(['Ranger', 'Visor']);

    kill(ranger.player, 5);
    nextFrame();
    kill(ranger.player, 7);
    nextFrame();

    assert.deepEqual(linesOf(visor), ['Ranger: Massacre!']);
  });

  void test('a new streak is announced from its own start', () => {
    const { fighters: [ranger, visor], game, kill, nextFrame } = createFight(['Ranger', 'Visor']);

    kill(ranger.player, 9);
    nextFrame();
    game.time = 20;
    kill(ranger.player, 8);
    nextFrame();

    assert.deepEqual(received(ranger, clientEvent.KILL_STREAK), [
      [9, 360, 13],
      [8, 280, 23],
    ]);
    assert.deepEqual(linesOf(visor), ['Ranger: Novenary!', 'Ranger: Octarchy!']);
  });
});
