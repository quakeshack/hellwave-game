import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ServerEdict } from '../../../engine/server/Edict.ts';
import type BaseEntityClass from '../../id1/entity/BaseEntity.ts';
import type BaseMonster from '../../id1/entity/monster/BaseMonster.ts';
import type { ServerGameAPI as HellwaveGame } from '../GameAPI.ts';
import type { TurretEntity as Turret } from '../entity/Turret.ts';
import type { EntityConstructor } from '../../../../test/support/entityMocks.ts';

import { EventBus, type ServerGameEventMap } from '../../../engine/common/EventBus.ts';
import Vector from '../../../shared/Vector.ts';
import { asClientEngineAPI, createMockClientEngine } from '../../id1/test/client/fixtures.ts';
import { createHellwaveGame } from './client/fixtures.ts';
import { addTurretPreviewEngine } from './client/turret-preview-fixtures.ts';
import { createBoundedEdict, createGameTrace, createInertModGameApi, createMutableEngineApi } from '../../../../test/support/entityMocks.ts';

await import('../../id1/GameAPI.ts');

const { clientEvent, content, damage, flags, hull, items, moveType, solid, TURRET_COMMAND, TURRET_IMPULSE, turretOrder, turretPreview } = await import('../Defs.ts');
const { ServerGameAPI } = await import('../GameAPI.ts');
const { default: GameManager } = await import('../GameManager.ts');
const { phases } = await import('../Phases.ts');
const { GameAI } = await import('../../id1/helper/AI.ts');
const { default: BaseEntity } = await import('../../id1/entity/BaseEntity.ts');
const { default: HellwavePlayer } = await import('../entity/Player.ts');
const { findTurretPlace, parsePose, poseToArguments } = await import('../helper/TurretPlacement.ts');
const { TurretEntity, TurretGunEntity, TurretSpike, turretRules } = await import('../entity/Turret.ts');
const { default: TurretPreview } = await import('../client/TurretPreview.ts');

const BUY_MESSAGE: number = clientEvent.BUY_MESSAGE;
const HUD_MESSAGE: number = clientEvent.HUD_MESSAGE;

/** Seconds of a frame of the server in these tests. */
const FRAME_TIME = 0.02;

/** The sequences of the gun's model, in the order of the file. */
const gunSequences = ['idle', 'fire'];

/** A box of the map: a wall, or a lift when it belongs to an entity. */
interface Block {
  readonly mins: Vector;
  readonly maxs: Vector;
  readonly entity: BaseEntityClass | null;
}

/** The manager of the rounds with the step that ends one. */
class TestManager extends GameManager {
  endRound(): void {
    this.startNextRound();
  }
}

/** Something of the map that has a box and does nothing: the world, a lift, an info entity. */
class Prop extends BaseEntity {
  static override classname = 'test_prop';
}

/** A player whose turret key a test can press. */
class TestPlayer extends HellwavePlayer {
  /** What it was shown on the screen, in order. */
  readonly messages: string[] = [];

  override dispatchEvent(eventCode: number, ...args: unknown[]): void {
    assert.notEqual(eventCode, BUY_MESSAGE, 'the purchase queue of the client counts these');

    if (eventCode === HUD_MESSAGE) {
      this.messages.push(args[0] as string);
    }
  }

  /** Builds or sells, wherever the player is. */
  pressTurretKey(): void {
    this.sendImpulse(TURRET_IMPULSE);
  }

  /** The server reads what the client sent for the key and has its tick for the player. */
  sendOrder(...args: Array<string | number>): void {
    assert.equal(this.receiveTurretOrder(args.map(String)), true);
    this.tickTurretKey();
  }

  /** The server reads an impulse and has its tick for the player. */
  sendImpulse(impulse: number): void {
    this.impulse = impulse;
    this.tickTurretKey();
  }

  /** Hits what is ahead with the axe. */
  swingAxe(): void {
    this._weapons.fireAxe();
  }

  tickTurretKey(): void {
    this._handleTurretRequest();
    this._updateTurretPreview();
  }

  /** @returns What the client is told about the turret key. */
  get outlook(): [number, string] {
    return [this.turret_preview, this.turret_preview_text];
  }

  /** @returns What it was shown since the last time it was asked. */
  takeMessages(): string[] {
    return this.messages.splice(0);
  }
}

/**
 * A small map with real entities of the game in it, enough of an engine for them to stand, see, shoot and hit. The floor
 * is at 0, or where a test puts it; walls are boxes. Lines are walked in steps of a unit.
 */
class World {
  readonly entities: BaseEntityClass[] = [];
  readonly blocks: Block[] = [];
  readonly eventBus = new EventBus<ServerGameEventMap>('test');
  readonly game: HellwaveGame;

  /** @returns How high the floor is at a place, `-Infinity` for a hole. */
  floorAt: (x: number, y: number) => number = () => 0;
  liquidLevel = -Infinity;

  readonly #ground: BaseEntityClass;
  #lastEdictNumber = 0;

  constructor() {
    const engine = createMutableEngineApi({
      eventBus: this.eventBus,
      BroadcastClientEvent() {},
      BroadcastPrint() {},
      ConsolePrint() {},
      SetCvar() {},
      PlayTrack() {},
      IterateClients: () => this.find(HellwavePlayer.classname).map((entity) => entity.edict).values(),
      IterateByFilter: (filter: (edict: ServerEdict) => boolean) => this.entities.map((entity) => entity.edict!).filter(filter),
      ConsoleDebug() {},
      GetSequenceIndex: (modelName: string, name: string) => modelName === TurretGunEntity._model ? gunSequences.indexOf(name) : -1,
      StartParticles() {},
      SpawnEntity: (classname: string, initialData: Record<string, unknown> = {}) => this.#spawnRegistered(classname, initialData),
      IterateByFieldAndValue: (field: string, value: string) => this.entities
        .filter((entity) => (entity as unknown as Record<string, unknown>)[field] === value)
        .map((entity) => entity.edict),
      FindInRadius: (origin: Vector, radius: number) => this.entities
        .filter((entity) => entity.origin.distanceTo(origin) <= radius)
        .map((entity) => entity.edict),
      GetEdictById: (num: number) => this.entities.find((entity) => entity.edictId === num)?.edict ?? null,
      DetermineStaticWorldContents: (point: Vector) => point[2] < this.liquidLevel ? content.CONTENT_SLIME : content.CONTENT_EMPTY,
      TraceStaticWorldLine: (start: Vector, end: Vector) => this.traceMap(start, end),
      Traceline: (start: Vector, end: Vector, noMonsters: boolean, passEdict: ServerEdict | null, mins = Vector.origin, maxs = Vector.origin) => this.#trace(start, end, noMonsters, passEdict, mins, maxs),
    });

    this.game = createInertModGameApi<HellwaveGame>({
      time: 100,
      skill: 1,
      turretlimit: 2,
      intermission_running: 0,
      stats: { monsters_killed: 0, monsters_total: 0 },
      worldspawn: null,
      manager: { spawnpoints: [] as Vector[], phase: phases.normal },
    }, engine);

    Object.assign(this.game, { gameAI: new GameAI(this.game) });

    this.#ground = this.#createEntity(Prop, 0); // the number makes it the world
  }

  /** Lets time pass: thinks run, nails fly and hit. */
  run(seconds: number, eachFrame: (() => void) | null = null): void {
    const frames = Math.round(seconds / FRAME_TIME);

    for (let frame = 0; frame < frames; frame++) {
      this.game.time += FRAME_TIME;
      eachFrame?.();

      for (const entity of [...this.entities]) {
        if (entity.movetype === moveType.MOVETYPE_FLYMISSILE) {
          this.#fly(entity);
        }

        // monsters stand where the test puts them, only what a turret does is played here
        if (!this.isMonster(entity) && entity.nextthink > 0 && entity.nextthink <= this.game.time) {
          entity.nextthink = -1;
          entity.think();
        }
      }
    }
  }

  /** @returns The line through the map alone, what a client can trace: no lift, no door. */
  traceMap(start: Vector, end: Vector): ReturnType<typeof createGameTrace> {
    return this.#trace(start, end, true, null, Vector.origin, Vector.origin, true);
  }

  isMonster(entity: BaseEntityClass): entity is BaseMonster {
    return entity.classname.startsWith('monster_');
  }

  addPlayer(origin = new Vector(0, 0, 24)): TestPlayer {
    const player = this.#createEntity(TestPlayer);
    const [mins, maxs] = hull[0];

    player.health = 100;
    player.money = 20000;
    player.solid = solid.SOLID_SLIDEBOX;
    player.movetype = moveType.MOVETYPE_WALK;
    player.takedamage = damage.DAMAGE_AIM;
    player.view_ofs.setTo(0, 0, 22);
    player.setSize(mins, maxs);
    player.setOrigin(origin);
    this.entities.push(player);

    return player;
  }

  /**
   * Puts a monster somewhere that does nothing by itself.
   * @returns The monster, alive.
   */
  addMonster(origin: Vector, classname = 'monster_ogre', health = 200): BaseMonster {
    const monster = this.#createEntity(ServerGameAPI._entityRegistry.get(classname) as unknown as EntityConstructor<BaseMonster>);

    monster.health = health;
    monster.solid = solid.SOLID_SLIDEBOX;
    monster.movetype = moveType.MOVETYPE_STEP;
    monster.takedamage = damage.DAMAGE_AIM;
    monster.flags = flags.FL_MONSTER;
    monster.view_ofs.setTo(0, 0, 25);
    monster.setSize(new Vector(-16, -16, -24), new Vector(16, 16, 40));
    monster.setOrigin(origin);
    this.entities.push(monster);

    return monster;
  }

  /**
   * Puts something without a function on the map, such as an info entity.
   * @returns The entity.
   */
  addProp(classname: string, origin: Vector, mins = new Vector(), maxs = new Vector()): BaseEntityClass {
    const prop = this.#createEntity(Prop);

    Object.defineProperty(prop, 'classname', { value: classname });
    prop.setSize(mins, maxs);
    prop.setOrigin(origin);
    this.entities.push(prop);

    return prop;
  }

  addWall(mins: Vector, maxs: Vector, entity: BaseEntityClass | null = null): void {
    this.blocks.push({ mins, maxs, entity });
  }

  find(classname: string): BaseEntityClass[] {
    return this.entities.filter((entity) => entity.classname === classname);
  }

  get turrets(): Turret[] {
    return this.find(TurretEntity.classname) as Turret[];
  }

  /**
   * Builds a turret 64 units ahead of a player and lets the set-up pass.
   * @returns The turret, ready to shoot.
   */
  buildReadyTurret(player: TestPlayer): Turret {
    player.pressTurretKey();
    assert.deepEqual(player.takeMessages(), []);

    const turret = this.turrets.at(-1)!;
    this.run(turretRules.setupTime + 0.2);

    return turret;
  }

  /**
   * Saves an entity and loads it again, as a savegame does.
   * @param entity What is saved. Afterwards it is no longer part of the world.
   * @returns The entity that took its place.
   */
  reload(entity: BaseEntityClass): BaseEntityClass {
    const data = JSON.parse(JSON.stringify(entity.serialize())) as ReturnType<BaseEntityClass['serialize']>;
    const loaded = this.#createEntity(entity.constructor as EntityConstructor, entity.edictId!);

    loaded.deserialize(data);
    this.entities.splice(this.entities.indexOf(entity), 1, loaded);

    return loaded;
  }

  #spawnRegistered(classname: string, initialData: Record<string, unknown>): ServerEdict {
    const EntityClass = ServerGameAPI._entityRegistry.get(classname);
    assert.ok(EntityClass, `${classname} is an entity of the game`);

    const entity = this.#createEntity(EntityClass as unknown as EntityConstructor);
    entity.assignInitialData(initialData);
    entity.spawn();
    this.entities.push(entity);

    return entity.edict!;
  }

  #createEntity<T extends BaseEntityClass>(EntityClass: EntityConstructor<T>, num = ++this.#lastEdictNumber): T {
    const edict: ServerEdict & { free: boolean } = Object.assign(createBoundedEdict(), { num, free: false, isFree: () => edict.free });
    const entity = new EntityClass(edict, this.game);

    edict.entity = entity;
    edict.freeEdict = () => {
      this.entities.splice(this.entities.indexOf(entity), 1);
      edict.free = true;
    };
    entity.initializeEntity();

    return entity;
  }

  #fly(nail: BaseEntityClass): void {
    const end = nail.velocity.copy().multiply(FRAME_TIME).add(nail.origin);
    const trace = this.#trace(nail.origin, end, false, nail.owner?.edict ?? null, Vector.origin, Vector.origin);

    nail.setOrigin(trace.point);

    if (trace.fraction < 1.0) {
      nail.touch(trace.entity as BaseEntityClass, new Vector());
    }
  }

  #trace(start: Vector, end: Vector, noMonsters: boolean, passEdict: ServerEdict | null, mins: Vector, maxs: Vector, isMapOnly = false): ReturnType<typeof createGameTrace> {
    const way = end.copy().subtract(start);
    const steps = Math.max(1, Math.ceil(way.len()));
    let last = start.copy();

    for (let step = 0; step <= steps; step++) {
      const point = way.copy().multiply(step / steps).add(start);
      const obstacle = this.#findObstacle(point, noMonsters, passEdict, mins, maxs, isMapOnly);

      if (obstacle !== null) {
        return createGameTrace({
          fraction: step === 0 ? 0 : (step - 1) / steps,
          point: last,
          entity: obstacle,
          solid: { start: step === 0, all: step === 0 && way.len() === 0 },
        });
      }

      last = point;
    }

    return createGameTrace({ point: end.copy() });
  }

  #findObstacle(point: Vector, noMonsters: boolean, passEdict: ServerEdict | null, mins: Vector, maxs: Vector, isMapOnly: boolean): BaseEntityClass | null {
    const absmin = point.copy().add(mins);
    const absmax = point.copy().add(maxs);

    for (const [x, y] of [[absmin[0], absmin[1]], [absmin[0], absmax[1]], [absmax[0], absmin[1]], [absmax[0], absmax[1]]]) {
      if (absmin[2] < this.floorAt(x, y)) {
        return this.#ground;
      }
    }

    const touches = (otherMins: Vector, otherMaxs: Vector): boolean => [0, 1, 2].every((axis) => absmin[axis] < otherMaxs[axis] && absmax[axis] > otherMins[axis]);

    for (const block of this.blocks) {
      if ((block.entity === null || !isMapOnly) && touches(block.mins, block.maxs)) {
        return block.entity ?? this.#ground;
      }
    }

    if (noMonsters) {
      return null;
    }

    return this.entities.find((entity) => entity.edict !== passEdict
      && (entity.solid === solid.SOLID_BBOX || entity.solid === solid.SOLID_SLIDEBOX)
      && touches(entity.absmin, entity.absmax)) ?? null;
  }
}

/** Presses the key and checks that it was refused with this text, without a turret and without a price. */
function assertRefused(world: World, player: TestPlayer, message: RegExp): void {
  const { money } = player;
  const count = world.turrets.length;

  player.pressTurretKey();

  const messages = player.takeMessages();
  assert.equal(messages.length, 1);
  assert.match(messages[0]!, message);
  assert.equal(world.turrets.length, count);
  assert.equal(player.money, money);
}

void describe('building a turret', () => {
  void test('puts it on the floor ahead of the player, looking the same way, and takes the price', () => {
    const world = new World();
    const player = world.addPlayer();
    player.v_angle.setTo(30, 90, 0); // looking down makes no difference

    player.pressTurretKey();

    assert.deepEqual(player.takeMessages(), []);
    assert.equal(player.money, 20000 - turretRules.price);
    assert.equal(world.turrets.length, 1);

    const [turret] = world.turrets;
    assert.deepEqual([...turret!.origin].map(Math.round), [0, 64, 24]);
    assert.equal(turret!.angles[1], 90);
  });

  void test('stands on the highest point of a step', () => {
    const world = new World();
    const player = world.addPlayer();
    world.floorAt = (x) => x > 64 ? 16 : 0;

    player.pressTurretKey();

    assert.equal(world.turrets[0]?.origin[2], 16 + 24);
  });

  void test('is refused with what is missing, down to the last Q', () => {
    const world = new World();
    const player = world.addPlayer();
    player.money = turretRules.price - 1;

    assertRefused(world, player, /Q1 more/);

    player.money = turretRules.price;
    player.pressTurretKey();
    assert.equal(world.turrets.length, 1);
    assert.equal(player.money, 0);
  });

  void test('is refused at the limit; a wreck and the turret of somebody else do not count', () => {
    const world = new World();
    const player = world.addPlayer();
    const other = world.addPlayer(new Vector(0, 500, 24));
    other.pressTurretKey();

    world.buildReadyTurret(player);
    player.v_angle.setTo(0, 90, 0);
    const second = world.buildReadyTurret(player);
    player.v_angle.setTo(0, 180, 0);
    assertRefused(world, player, /2 turrets already/);

    second.sell();
    player.pressTurretKey();
    assert.equal(world.turrets.filter((turret) => !turret.isWreck && turret.builder === player).length, 2);
  });

  void test('is refused when the server has turned turrets off, but a turret that stands can still be sold', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    Object.assign(world.game, { turretlimit: 0 });

    player.pressTurretKey();
    assert.equal(turret.isWreck, true);
    player.takeMessages();

    assertRefused(world, player, /turned off/);
  });

  void test('is refused to the dead and to spectators', () => {
    for (const state of [{ health: 0 }, { spectating: true }]) {
      const world = new World();
      const player = world.addPlayer();
      Object.assign(player, state);

      assertRefused(world, player, /alive/);
    }
  });

  void test('is refused where the map has no room for it', () => {
    const cases: Array<[string, RegExp, (world: World) => void]> = [
      ['a wall', /wall/, (world) => { world.addWall(new Vector(50, -100, 0), new Vector(90, 100, 200)); }],
      ['a thin wall in between', /wall/, (world) => { world.addWall(new Vector(20, -100, 0), new Vector(21, 100, 200)); }],
      ['a low ceiling', /wall/, (world) => { world.addWall(new Vector(40, -100, 40), new Vector(200, 100, 200)); }],
      ['a ledge', /uneven/, (world) => { world.floorAt = (x) => x > 70 ? -200 : 0; }],
      ['a step too high', /uneven/, (world) => { world.floorAt = (x) => x > 64 ? -19 : 0; }],
      ['a lift', /firm ground/, (world) => { world.addWall(new Vector(40, -50, 0), new Vector(100, 50, 8), world.addProp('func_plat', new Vector())); }],
      ['slime', /liquid/, (world) => { world.liquidLevel = 10; }],
      ['a fence in between', /in the way/, (world) => { world.addWall(new Vector(30, -100, 36), new Vector(32, 100, 80)); }],
    ];

    for (const [name, message, change] of cases) {
      const world = new World();
      const player = world.addPlayer();
      change(world);

      assert.doesNotThrow(() => { assertRefused(world, player, message); }, name);
    }
  });

  void test('is refused where a monster or a player stands', () => {
    const world = new World();
    const player = world.addPlayer();
    world.addMonster(new Vector(80, 0, 24));

    assertRefused(world, player, /in the way/);
  });

  void test('is refused where monsters arrive, and in the shop', () => {
    const cases: Array<[string, RegExp, (world: World) => void]> = [
      ['spawn point of the monsters', /monsters arrive/, (world) => { world.game.manager.spawnpoints.push(new Vector(150, 0, 24)); }],
      ['the shop', /shop/, (world) => { world.addProp('func_buyzone', new Vector(), new Vector(70, -50, 0), new Vector(200, 50, 100)); }],
      ['the shutters of the shop', /shop/, (world) => { world.addProp('func_buyzone_shutters', new Vector(), new Vector(70, -50, 0), new Vector(200, 50, 100)); }],
    ];

    for (const [name, message, change] of cases) {
      const world = new World();
      const player = world.addPlayer();
      change(world);

      assert.doesNotThrow(() => { assertRefused(world, player, message); }, name);
    }
  });

  void test('does nothing during the intermission', () => {
    const world = new World();
    const player = world.addPlayer();
    world.game.intermission_running = 1;

    player.pressTurretKey();

    assert.equal(world.turrets.length, 0);
    assert.equal(player.money, 20000);
  });
});

void describe('findTurretPlace', () => {
  void test('tells a wall from a hole when a line inside of the wall comes back as if it had hit nothing', () => {
    for (const [isWallThere, obstacle] of [[true, 'wall'], [false, 'ground']] as const) {
      const place = findTurretPlace({ origin: new Vector(0, 0, 24), angles: new Vector() }, (start, end) => {
        const isDownward = start[2] !== end[2];

        // what the engine answered on hw_doom for lines down that were in a wall all the way
        return isDownward || !isWallThere ? createGameTrace() : createGameTrace({ fraction: 0.5 });
      });

      assert.equal(place.obstacle, obstacle);
    }
  });

  void test('finds the floor in front of a wall, where a line down along the surface of the wall hits nothing', () => {
    const { origin } = findTurretPlace({ origin: new Vector(0, 0, 24), angles: new Vector() }, (start, end) => {
      const isDownward = start[2] !== end[2];
      const isHit = isDownward ? start[0] < 69.5 : end[0] > 70;

      return isHit ? createGameTrace({ fraction: 0.5, point: new Vector(end[0], end[1], 0) }) : createGameTrace();
    });

    assert.ok(origin !== null);
    assert.ok(Math.abs(origin[0] - 53) < 0.2, `${origin[0]}`);
  });
});

void describe('the preview of a turret on the server', () => {
  const PRICE = `Q${turretRules.price}`;

  void test('says what the key would do as long as it is held, and does none of it', () => {
    const world = new World();
    const player = world.addPlayer();
    player.sendOrder(turretOrder.preview);
    assert.deepEqual(player.outlook, [turretPreview.free, PRICE]);

    world.addWall(new Vector(40, -100, 0), new Vector(200, 100, 200));
    world.game.time += 0.11;
    player.tickTurretKey();
    assert.deepEqual(player.outlook, [turretPreview.blocked, 'Too close to a wall']);

    player.v_angle.setTo(0, 180, 0);
    player.money = 100;
    world.game.time += 0.11;
    player.tickTurretKey();
    assert.deepEqual(player.outlook, [turretPreview.blocked, `You need Q${turretRules.price - 100} more for a turret`]);

    assert.equal(world.turrets.length, 0);
    assert.equal(player.money, 100);
    assert.deepEqual(player.takeMessages(), [], 'the line is on the screen already');
  });

  void test('says what a sale pays at the moment, and that it is too early for one', () => {
    const world = new World();
    const player = world.addPlayer();
    player.pressTurretKey();
    player.sendOrder(turretOrder.preview);
    assert.equal(player.turret_preview, turretPreview.saleBlocked);

    world.run(turretRules.setupTime + 0.2);
    world.turrets[0]!.health = turretRules.health / 2;
    player.tickTurretKey();
    assert.deepEqual(player.outlook, [turretPreview.sale, 'Sell for Q1250']);
    assert.equal(world.turrets[0]!.isWreck, false);
  });

  void test('is over when the key is let go, whether that builds or not', () => {
    for (const [count, ...order] of [[1, turretOrder.build, 0, 0, 24, 0, 0], [0, turretOrder.stop]] as const) {
      const world = new World();
      const player = world.addPlayer();
      player.sendOrder(turretOrder.preview);
      player.sendOrder(...order);

      world.game.time += 1;
      player.tickTurretKey();
      assert.deepEqual(player.outlook, [turretPreview.none, '']);
      assert.equal(world.turrets.length, count);
    }
  });

  void test('leaves the impulses of others alone', () => {
    const player = new World().addPlayer();

    player.sendImpulse(20);

    assert.equal(player.impulse, 20);
  });
});

void describe('the ghost of a turret and the turret', () => {
  /** The map of a test, and what the player on it does. */
  interface Situation {
    readonly change?: (world: World) => void;
    readonly origin?: Vector;
    readonly yaw?: number;
    /** How far the player has gone on the server when the order gets there. */
    readonly ahead?: Vector;
  }

  /**
   * Holds the key on a client that has the same map and lets it go. The order takes the way through the game's
   * `ClientCommand`.
   * @returns The ghost, and the turret and its gun, `null` for none.
   */
  function previewAndBuild({ change, origin = new Vector(0, 0, 24), yaw = 0, ahead = new Vector() }: Situation) {
    const world = new World();
    change?.(world);
    const player = world.addPlayer(origin);

    const engine = createMockClientEngine();
    const client = addTurretPreviewEngine(engine, (start, end) => world.traceMap(start, end));
    client.player.origin.set(origin);
    engine.View.angles.setTo(10, yaw, 0);

    const game = createHellwaveGame(engine);
    const preview = new TurretPreview(game, asClientEngineAPI(engine));
    preview.activate();
    preview.start();
    game.clientdata.turret_preview = turretPreview.free;
    preview.update();
    preview.finish();

    player.setOrigin(ahead.copy().add(origin));
    player.v_angle.setTo(0, yaw + 20, 0);

    for (const [name, ...args] of client.sent) {
      assert.equal(ServerGameAPI.prototype.ClientCommand.call(world.game, player.edict!, name!, args), true);
    }

    player.tickTurretKey();

    return { world, player, ghost: client.ghosts[0] ?? null, turret: world.turrets[0] ?? null, gun: world.find(TurretGunEntity.classname)[0] ?? null };
  }

  /**
   * The model of the ghost is the base with the gun on it, 40 units above the floor (`PIVOT_Z` in build-turret.py).
   */
  function assertSame({ ghost, turret, gun }: ReturnType<typeof previewAndBuild>): void {
    assert.ok(ghost !== null && turret !== null && gun !== null);
    assert.deepEqual([...ghost.origin], [...turret.origin]);
    assert.deepEqual([...ghost.angles], [...turret.angles]);
    assert.deepEqual([...gun.origin], [...turret.origin.copy().add(new Vector(0, 0, 16))]);
    assert.deepEqual([...gun.angles], [...ghost.angles]);
  }

  /**
   * Puts a wall across the way.
   * @returns What does it to a world, the face of the wall at this x.
   */
  function wallAt(x: number): (world: World) => void {
    return (world) => { world.addWall(new Vector(x, -300, 0), new Vector(x + 8, 300, 200)); };
  }

  const situations: Record<string, Situation> = {
    'on flat ground': {},
    'on a slope': { change: (world) => { world.floorAt = (x, y) => (x + y) * 0.1; } },
    'on a step': { change: (world) => { world.floorAt = (x) => x > 50 ? 16 : 0; } },
    'at a wall': { change: wallAt(70) },
  };

  for (const [name, situation] of Object.entries(situations)) {
    void test(`are at the same place and look the same way ${name}, also when the player has run and turned since`, () => {
      assertSame(previewAndBuild({ ...situation, origin: new Vector(3, 5, 24), yaw: 27, ahead: new Vector(14, 8, 0) }));
    });
  }

  void test('are both missing at a ledge', () => {
    const { ghost, gun } = previewAndBuild({ change: (world) => { world.floorAt = (x) => x > 60 ? -500 : 0; } });

    assert.deepEqual({ ghost, gun }, { ghost: null, gun: null });
  });

  void test('are not at two places when a door is in the way, which a client does not see: nothing is built', () => {
    const { ghost, gun, player } = previewAndBuild({ change: (world) => { world.addWall(new Vector(70, -100, 0), new Vector(90, 100, 200), world.addProp('func_door', new Vector())); } });

    assert.equal(ghost?.origin[0], 64);
    assert.equal(gun, null);
    assert.match(player.takeMessages().join(), /in the way/);
  });

  void test('stay in front of a wall the player walks up to, clear of the player, until there is no room in between', () => {
    for (const yaw of [0, 30, 45, -45]) {
      let distance = 120;

      for (; distance > 53; distance -= 3) {
        const result = previewAndBuild({ change: wallAt(distance), yaw });

        // away from the axis a turret needs up to 48 units: the boxes do not turn with the player
        if (result.gun === null) {
          break;
        }

        assertSame(result);

        const { origin } = result.world.turrets[0]!;
        assert.ok(origin[0] + 16 <= distance, `${yaw}: not in the wall`);
        assert.ok(Math.max(Math.abs(origin[0]), Math.abs(origin[1])) >= 33.9, `${yaw}: not in the player`);

        if (yaw === 0) {
          assert.ok(Math.abs(origin[0] - Math.min(64, distance - 17)) < 1.2, 'no further away from the wall than it has to be');
        }
      }

      assert.ok(distance <= 54, `${yaw}: gave up ${distance} units from the wall`);
    }
  });

  void test('a player who has run into the place is not stuck in the turret, which closes behind them', () => {
    const { world, player, gun } = previewAndBuild({ ahead: new Vector(40, 0, 0) });
    const [turret] = world.turrets;
    assert.notEqual(gun, null);
    assert.equal(turret!.solid, solid.SOLID_NOT);

    world.run(0.5);
    assert.equal(turret!.solid, solid.SOLID_NOT);

    player.setOrigin(new Vector(20, 0, 24));
    world.run(0.2);
    assert.equal(turret!.solid, solid.SOLID_BBOX);
  });
});

void describe('a turret where players arrive', () => {
  void test('can be built, and lets out who appears inside of it, but nobody in', () => {
    const world = new World();
    const player = world.addPlayer();
    world.addProp('info_player_coop', new Vector(64, 0, 24));
    const turret = world.buildReadyTurret(player);

    player.setOrigin(new Vector(32.03, 0, 24)); // leans on it
    world.run(0.3);
    assert.equal(turret.solid, solid.SOLID_BBOX);

    player.setOrigin(new Vector(64, 0, 25));
    world.run(0.12);
    assert.equal(turret.solid, solid.SOLID_NOT);

    player.setOrigin(new Vector(110, 0, 24));
    world.run(0.12);
    assert.equal(turret.solid, solid.SOLID_BBOX);
  });
});

void describe('an order from a client', () => {
  void test('is not believed when it is from far away or from behind a wall', () => {
    const cases: Array<[string, Vector]> = [['far away', new Vector(-140, 0, 24)], ['behind a wall', new Vector(0, 60, 24)]];

    for (const [name, origin] of cases) {
      const world = new World();
      world.addWall(new Vector(-300, 25, 0), new Vector(300, 27, 200));
      const player = world.addPlayer();

      player.sendOrder(turretOrder.build, ...poseToArguments({ origin, angles: new Vector() }));

      assert.equal(world.turrets.length, 0, name);
      assert.deepEqual(player.takeMessages(), ['You are too far away'], name);
      assert.equal(player.money, 20000);
    }
  });

  void test('with anything but a pose in it is not taken', () => {
    const player = new World().addPlayer();

    for (const pose of [[], ['0', '0', '24', '0'], ['0', '0', '24', '0', '0', '0'], ['0', 'x', '24', '0', '0'], ['Infinity', '0', '24', '0', '0'], ['1e300', '0', '24', '0', '0'], ['0', '0', '24', 'NaN', '0']]) {
      assert.equal(parsePose(pose), null, pose.join(' '));
      assert.equal(player.receiveTurretOrder([turretOrder.build, ...pose]), false);
    }

    assert.equal(player.receiveTurretOrder([]), false);
    assert.equal(player.receiveTurretOrder(['explode', '0', '0', '24', '0', '0']), false);
  });

  void test('of another command is none of the game', () => {
    const world = new World();
    const player = world.addPlayer();

    assert.equal(ServerGameAPI.prototype.ClientCommand.call(world.game, player.edict!, 'turrets', [turretOrder.preview]), false);
    assert.equal(ServerGameAPI.prototype.ClientCommand.call(world.game, player.edict!, TURRET_COMMAND, [turretOrder.preview]), true);
  });

  void test('to sell builds nothing when the turret is no longer there, and one to build sells nothing', () => {
    const world = new World();
    const player = world.addPlayer();
    const pose = poseToArguments({ origin: player.origin, angles: new Vector() });

    player.sendOrder(turretOrder.sell, ...pose);
    assert.equal(world.turrets.length, 0);
    assert.match(player.takeMessages().join(), /no turret/);

    const turret = world.buildReadyTurret(player);
    player.sendOrder(turretOrder.build, ...pose);
    assert.equal(turret.isWreck, false);
    assert.equal(world.turrets.length, 1);

    player.takeMessages();
    player.sendOrder(turretOrder.sell, ...pose);
    assert.equal(turret.isWreck, true);
  });

  void test('is done once, and is gone when it comes during the intermission', () => {
    const world = new World();
    const player = world.addPlayer();
    const pose = poseToArguments({ origin: player.origin, angles: new Vector() });
    world.game.intermission_running = 1;
    player.sendOrder(turretOrder.build, ...pose);
    world.game.intermission_running = 0;
    player.tickTurretKey();
    assert.equal(world.turrets.length, 0);

    player.sendOrder(turretOrder.build, ...pose);
    player.tickTurretKey();
    assert.equal(world.turrets.length, 1);
    assert.deepEqual(player.takeMessages(), []);
  });
});

void describe('selling a turret', () => {
  void test('pays half of the price for a sound one and less for a damaged one', () => {
    for (const [health, value] of [[turretRules.health, 2500], [turretRules.health / 2, 1250]] as const) {
      const world = new World();
      const player = world.addPlayer();
      const turret = world.buildReadyTurret(player);
      const { money } = player;
      turret.health = health;

      player.pressTurretKey();

      assert.equal(player.money, money + value);
      assert.equal(turret.isWreck, true);
      assert.equal(world.find(TurretGunEntity.classname).length, 0);
    }
  });

  void test('pays everything back during the set-up, but not in the first second, so a double press keeps the turret', () => {
    const world = new World();
    const player = world.addPlayer();
    player.pressTurretKey();

    player.pressTurretKey();
    assert.match(player.takeMessages().join(), /just built/);
    assert.equal(player.money, 20000 - turretRules.price);

    world.run(turretRules.saleDelay + 0.1);
    player.pressTurretKey();

    assert.equal(player.money, 20000);
  });

  void test('is only for the builder, who has to be near and look at it', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const other = world.addPlayer(new Vector(128, 0, 24));
    other.v_angle.setTo(0, 180, 0);

    assertRefused(world, other, /in the way/); // it is taken for an attempt to build

    player.setOrigin(new Vector(-60, 0, 24)); // too far
    player.pressTurretKey();
    player.setOrigin(new Vector(0, 0, 24));
    player.v_angle.setTo(0, 90, 0); // looks elsewhere
    player.pressTurretKey();

    assert.equal(turret.isWreck, false);
  });
});

void describe('the target of a turret', () => {
  /** @returns A world with a turret at (64, 0, 24) that is ready and looks along x. */
  function createDefense(): { world: World; player: TestPlayer; turret: Turret } {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);

    return { world, player, turret };
  }

  void test('does not shoot before the set-up is over', () => {
    const world = new World();
    const player = world.addPlayer();
    const monster = world.addMonster(new Vector(400, 0, 24));
    player.pressTurretKey();

    world.run(turretRules.setupTime - 0.2);
    assert.equal(monster.health, 200);

    world.run(1.5);
    assert.ok(monster.health < 200);
  });

  void test('is the nearest monster it can see, not one that is dead, on the floor, behind a wall or out of range', () => {
    const { world, turret } = createDefense();
    world.addWall(new Vector(100, -200, 0), new Vector(110, -40, 300));

    world.addMonster(new Vector(150, 100, 24)).health = 0;
    const lyingZombie = world.addMonster(new Vector(180, 100, 24), 'monster_zombie');
    lyingZombie.solid = solid.SOLID_NOT;
    const hidden = world.addMonster(new Vector(200, -150, 24));
    const near = world.addMonster(new Vector(300, 50, 24));
    const far = world.addMonster(new Vector(600, 50, 24));

    world.run(0.5);
    assert.equal(turret.enemy, near);

    near.health = 0;
    world.run(0.5);
    assert.equal(turret.enemy, far);

    far.setOrigin(new Vector(64 + turretRules.range + 50, 50, 24));
    world.run(0.5);
    assert.equal(turret.enemy, null);
    assert.equal(hidden.health, 200);
  });

  void test('is not shot at while a player is in the line', () => {
    const { world, player } = createDefense();
    player.setOrigin(new Vector(200, 0, 24));
    const monster = world.addMonster(new Vector(400, 0, 24));

    world.run(2, () => { assert.equal(world.find(TurretSpike.classname).length, 0); });
    assert.equal(monster.health, 200);

    player.setOrigin(new Vector(200, 100, 24));
    world.run(2);
    assert.ok(monster.health < 200);
  });

  void test('is hit while it walks sideways: the gun aims ahead of it', () => {
    const { world, player } = createDefense();
    const monster = world.addMonster(new Vector(664, -400, 24), 'monster_ogre', 100000);
    player.setOrigin(new Vector(-200, 0, 24));

    // at 200 units a second a nail that is aimed at the monster itself comes 0.6 seconds and 120 units too late
    world.run(4, () => { monster.setOrigin(new Vector(664, monster.origin[1] + 200 * FRAME_TIME, 24)); });

    const shots = 4 / turretRules.nailInterval;
    const hits = (100000 - monster.health) / turretRules.nailDamage;
    assert.ok(hits > shots * 0.6, `${hits} of about ${shots} nails hit`);
  });

  void test('hits one that stands higher', () => {
    const { world } = createDefense();
    const monster = world.addMonster(new Vector(364, 0, 224));

    world.run(2);

    assert.ok(monster.health < 200);
  });
});

void describe('the look of a turret', () => {
  /** @returns A world with a turret that is ready, its gun, and a monster ahead that takes a while to die. */
  function createFiringTurret(monsterOrigin = new Vector(400, 0, 24)) {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const gun = world.find(TurretGunEntity.classname)[0]!;
    const monster = world.addMonster(monsterOrigin, 'monster_ogre', 100000);

    return { world, player, turret, gun, monster };
  }

  /** @returns The name of the sequence the gun plays. */
  function sequenceOf(gun: BaseEntityClass): string | undefined {
    return gun.sequence < 0 ? 'idle' : gunSequences[gun.sequence];
  }

  void test('the barrels turn while it shoots, without starting over at each shot, and stop when nobody is left', () => {
    const { world, gun, monster } = createFiringTurret();
    assert.equal(sequenceOf(gun), 'idle');

    world.run(1);
    assert.equal(sequenceOf(gun), 'fire');
    const startTime = gun.animtime;

    world.run(3, () => { assert.equal(sequenceOf(gun), 'fire'); });
    assert.equal(gun.animtime, startTime);

    monster.health = 0;
    world.run(1);
    assert.equal(sequenceOf(gun), 'idle');
  });

  void test('the gun looks where its nails go: to the side, and up with a positive pitch', () => {
    const { world, gun } = createFiringTurret(new Vector(264, 200, 240));

    world.run(2);

    // the gun is at (64, 0, 40), the middle of the monster 8 above its origin
    assert.ok(Math.abs(gun.angles[1] - 45) < 1, `yaw ${gun.angles[1]}`);
    assert.ok(Math.abs(gun.angles[0] - Math.atan2(208, Math.hypot(200, 200)) * 180 / Math.PI) < 1, `pitch ${gun.angles[0]}`);
    assert.equal(gun.angles[2], 0);
  });

  void test('the gun turns evenly on the clients: each step says when the next one comes', () => {
    const { world, gun } = createFiringTurret(new Vector(-300, 200, 24)); // behind it, so that the turn takes several steps
    let yaw = gun.angles[1];
    let steps = 0;

    world.run(1, () => {
      if (gun.angles[1] === yaw) {
        return;
      }

      // a client spreads the step over the time until `nextthink`, and jumps when there is none
      yaw = gun.angles[1];
      steps++;
      const remaining = gun.nextthink - world.game.time;
      assert.ok(remaining > 0 && remaining <= 0.1 + 1e-6, `${remaining} seconds until the next think`);
    });

    assert.ok(steps >= 5, `${steps} steps`);
  });

  void test('a gun that was saved while it turned thinks on after loading', () => {
    const { world, gun } = createFiringTurret(new Vector(-300, 200, 24));
    world.run(0.3);
    assert.ok(gun.nextthink > world.game.time);

    const loaded = world.reload(gun);
    world.run(0.3);

    assert.ok(loaded.nextthink <= world.game.time, 'its think ran');
  });

  void test('a destroyed one stays to be seen with its gun hanging still, a sold one is gone at once', () => {
    const { world, turret, gun, monster } = createFiringTurret();
    world.run(1);
    monster.damage(turret, turretRules.health);

    assert.equal(turret.isWreck, true);
    assert.equal(turret.model, TurretEntity._model);
    assert.equal(sequenceOf(gun), 'idle');
    assert.ok(gun.angles[0] < -20, 'its nose is down');

    const sale = createFiringTurret();
    assert.equal(sale.turret.model, TurretEntity._model);
    sale.turret.sell();
    assert.equal(sale.turret.modelindex, 0);
    assert.equal(sale.world.find(TurretGunEntity.classname).length, 0);
  });

  void test('its models are precached, also those only the preview of the client shows', () => {
    const precached: string[] = [];
    const engine = createMutableEngineApi({ PrecacheModel: (name: string) => { precached.push(name); }, PrecacheSound() {} });

    TurretEntity._precache(engine);
    TurretGunEntity._precache(engine);

    for (const model of [TurretEntity._model, TurretGunEntity._model, TurretEntity.ghostModels.free, TurretEntity.ghostModels.blocked]) {
      assert.ok(precached.includes(model), model);
    }
  });
});

void describe('what hurts whom', () => {
  void test('players and monsters hurt a turret, other turrets do not', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    player.v_angle.setTo(0, 90, 0);
    const other = world.buildReadyTurret(player);
    const monster = world.addMonster(new Vector(64, -40, 24));

    other.damage(turret, 50);
    assert.equal(turret.health, turretRules.health);

    monster.damage(turret, 50);
    assert.equal(turret.health, turretRules.health - 50);

    player.weapon = items.IT_SHOTGUN;
    player.damage(turret, 50);
    assert.equal(turret.health, turretRules.health - 100);
  });

  void test('a player who is not its builder can destroy it, and its builder is told', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const teammate = world.addPlayer(new Vector(128, 0, 24));
    const { money } = player;
    teammate.weapon = items.IT_ROCKET_LAUNCHER;

    teammate.damage(turret, turretRules.health);

    assert.equal(turret.isWreck, true);
    assert.match(player.takeMessages().join(), /destroyed/);
    assert.equal(player.money, money, 'nobody is paid for it');
    assert.equal(teammate.money, 20000);
  });

  void test('a nail does a player no harm', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const victim = world.addPlayer(new Vector(200, 0, 24));

    const { entity: nail } = world.game.engine.SpawnEntity(TurretSpike.classname, { owner: turret })! as { entity: BaseEntityClass };
    nail.touch(victim, new Vector());

    assert.equal(victim.health, 100);
  });

  void test('warns its builder once when it is badly damaged, and says when it is destroyed', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const monster = world.addMonster(new Vector(64, 500, 24));

    monster.damage(turret, turretRules.health / 2 - 10);
    assert.deepEqual(player.takeMessages(), []);

    monster.damage(turret, 20);
    monster.damage(turret, 20);
    assert.equal(player.takeMessages().length, 1);

    monster.damage(turret, turretRules.health);
    assert.match(player.takeMessages().join(), /destroyed/);
  });
});

void describe('repairing a turret', () => {
  /** @returns A turret with this much health left, and a player who holds the axe. */
  function createDamagedTurret(health: number) {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);

    player.weapon = items.IT_AXE;
    turret.health = health;

    return { world, player, turret };
  }

  /** The axe hits, as `PlayerWeapons.fireAxe` does it. */
  function hitWithAxe(player: TestPlayer, turret: Turret): void {
    player.damage(turret, 20, null, new Vector(48, 0, 30));
  }

  void test('the axe itself reaches the turret and repairs it', () => {
    const { player, turret } = createDamagedTurret(300);
    const { money } = player;

    player.v_angle.setTo(20, 0, 0);
    player.setOrigin(new Vector(10, 0, 24));
    player.swingAxe();

    assert.equal(turret.health, 325);
    assert.equal(player.money, money - 125);
  });

  void test('the last hit costs only what was missing, and a sound turret costs nothing', () => {
    const { player, turret } = createDamagedTurret(turretRules.health - 10.5);
    const { money } = player;

    hitWithAxe(player, turret);
    assert.equal(turret.health, turretRules.health);
    assert.equal(player.money, money - 53, 'part of a Q is rounded up');

    hitWithAxe(player, turret);
    assert.equal(turret.health, turretRules.health);
    assert.equal(player.money, money - 53);
  });

  void test('without enough money it repairs as much as the player can pay, without any nothing', () => {
    const { player, turret } = createDamagedTurret(100);
    player.money = 50;

    hitWithAxe(player, turret);
    assert.equal(turret.health, 110);
    assert.equal(player.money, 0);

    hitWithAxe(player, turret);
    assert.equal(turret.health, 110);
    assert.equal(player.money, 0);
  });

  void test('says why nothing happens, but not with every hit', () => {
    const { world, player, turret } = createDamagedTurret(turretRules.health);

    for (let hit = 0; hit < 4; hit++) {
      hitWithAxe(player, turret);
      world.run(0.4);
    }

    assert.equal(player.takeMessages().length, 2, 'four hits in 1.6 seconds');
  });

  void test('a teammate pays for what they repair, not the builder', () => {
    const { world, player, turret } = createDamagedTurret(100);
    const teammate = world.addPlayer(new Vector(128, 0, 24));
    const { money } = player;
    teammate.weapon = items.IT_AXE;

    hitWithAxe(teammate, turret);

    assert.equal(turret.health, 125);
    assert.equal(teammate.money, 20000 - 125);
    assert.equal(player.money, money);
  });

  void test('shots hurt instead of repairing, also a rocket that arrives when the axe is out', () => {
    const { world, player, turret } = createDamagedTurret(300);
    const { money } = player;
    const rocket = world.addProp('test_rocket', new Vector(40, 0, 24));

    rocket.damage(turret, 100, player, new Vector(48, 0, 30));
    assert.equal(turret.health, 200);

    player.weapon = items.IT_SHOTGUN;
    player.damage(turret, 20, null, new Vector(48, 0, 30));
    assert.equal(turret.health, 180);
    assert.equal(player.money, money);
  });

  void test('a wreck stays a wreck', () => {
    const { world, player, turret } = createDamagedTurret(100);
    world.addMonster(new Vector(64, 500, 24)).damage(turret, 200);
    assert.equal(turret.isWreck, true);
    const { money } = player;
    const { health } = turret;

    turret.repair(player, new Vector(48, 0, 30));

    assert.equal(turret.health, health);
    assert.equal(player.money, money);
  });

  void test('never pays: a repaired turret does not sell for more than it was worth and the repair cost', () => {
    for (let health = 1; health < turretRules.health; health += 7.25) {
      const { player, turret } = createDamagedTurret(health);
      const { money } = player;
      const worth = turret.saleValue;

      while (turret.health < turretRules.health) {
        hitWithAxe(player, turret);
      }

      turret.sell();
      assert.ok(player.money <= money + worth, `from ${health}`);
    }
  });

  void test('warns the builder again when it is badly damaged after a repair', () => {
    const { world, player, turret } = createDamagedTurret(turretRules.health);
    const monster = world.addMonster(new Vector(64, 500, 24));

    monster.damage(turret, turretRules.health / 2 + 10);
    assert.equal(player.takeMessages().length, 1);

    hitWithAxe(player, turret);
    monster.damage(turret, 20);
    assert.equal(player.takeMessages().length, 1);
  });
});

void describe('what the clients are told about a turret', () => {
  void test('whose it is, and nobody when the builder has left, also for the player who takes their place', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const fields = ServerGameAPI._entityRegistry.getClientEntityFields()[TurretEntity.classname];

    assert.deepEqual(fields, ['health', 'builder_slot']);
    assert.equal(turret.builder_slot, player.edictId);

    turret.abandon();
    assert.equal(turret.builder_slot, 0);
  });
});

void describe('a monster and a turret', () => {
  /** @returns A turret, and a monster that is after the player and has been for a while. */
  function createFight(): { world: World; player: TestPlayer; turret: Turret; monster: BaseMonster } {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const monster = world.addMonster(new Vector(400, 0, 24), 'monster_ogre', 100000);

    monster.hunt(player);
    world.game.time += turretRules.attentionTime;

    return { world, player, turret, monster };
  }

  void test('a nail turns the monster on the turret', () => {
    const { world, turret, monster } = createFight();

    world.run(1);

    assert.equal(monster.enemy, turret);
  });

  void test('two that hit it in turns do not make it change its enemy all the time, or it would never attack', () => {
    const { world, player, turret, monster } = createFight();
    player.v_angle.setTo(0, 90, 0);
    const second = world.buildReadyTurret(player);
    let changes = 0;
    let lastEnemy = monster.enemy;

    for (let hit = 0; hit < 50; hit++) {
      world.game.time += 0.1;
      monster.provoke([turret, second, player][hit % 3]!);
      changes += monster.enemy === lastEnemy ? 0 : 1;
      lastEnemy = monster.enemy;
    }

    assert.ok(changes <= 4, `${changes} changes in 5 seconds`);
  });

  /**
   * @param monsterX Where the monster stands. The turret is at 64.
   * @param seesEnemy Whether the monster sees the player it is after.
   * @returns What is needed to see whether a turret that does not shoot yet gets in the way of a monster.
   */
  function createHeldUpMonster(monsterX: number, seesEnemy: boolean): { world: World; player: TestPlayer; monster: BaseMonster } {
    const world = new World();
    const player = world.addPlayer();
    player.pressTurretKey();

    const monster = world.addMonster(new Vector(monsterX, 0, 24));
    monster.hunt(player);
    world.game.time += turretRules.attentionTime;
    Object.defineProperty(monster._ai, 'enemyIsVisible', { value: seesEnemy });
    Object.assign(world.turrets[0]!, { _builtTime: world.game.time }); // still in its set-up, so no nail provokes the monster

    return { world, player, monster };
  }

  void test('turns on a turret in its way, though nothing hurt it, but only when it cannot see its enemy', () => {
    const held = createHeldUpMonster(100, false);
    held.world.run(0.8);
    assert.equal(held.monster.enemy, held.world.turrets[0]);

    const passing = createHeldUpMonster(100, true);
    passing.world.run(0.8);
    assert.equal(passing.monster.enemy, passing.player);
  });

  void test('is not held up by a turret behind a wall, or farther away', () => {
    const behindWall = createHeldUpMonster(110, false);
    behindWall.world.addWall(new Vector(84, -200, 0), new Vector(88, 200, 300));
    behindWall.world.run(0.8);
    assert.equal(behindWall.monster.enemy, behindWall.player);

    const away = createHeldUpMonster(300, false);
    away.world.run(0.8);
    assert.equal(away.monster.enemy, away.player);
  });

  void test('a destroyed turret stays as a wreck that nothing bumps into for ten seconds, then all of it is gone', () => {
    const { world, turret, monster } = createFight();
    monster.health = 0;

    world.addMonster(new Vector(400, 200, 24)).damage(turret, turretRules.health);
    world.run(turretRules.wreckTime - 0.5);

    assert.deepEqual(world.turrets, [turret], 'a monster has to see that its enemy is dead, or it stands still for good');
    assert.equal(turret.solid, solid.SOLID_NOT);
    assert.ok(turret.health <= 0);

    world.run(1);
    assert.equal(world.turrets.length, 0);
    assert.equal(world.find(TurretGunEntity.classname).length, 0);
  });

  void test('hunts its player again when the turret is destroyed or sold', () => {
    for (const end of ['destroyed', 'sold']) {
      const { world, player, turret, monster } = createFight();
      world.run(1);
      assert.equal(monster.enemy, turret);

      if (end === 'sold') {
        turret.sell();
      } else {
        monster.damage(turret, turretRules.health);
      }

      monster.checkAttack = () => null;
      monster.moveToGoal = () => true;
      monster._ai.run(10);

      assert.equal(monster.enemy, player, end);
    }
  });
});

void describe('the income from a turret', () => {
  /**
   * Fires a nail into a monster at once.
   * @param world Where that happens.
   * @param turret Whose nail it is.
   * @param monster What it hits.
   * @param points What the nail takes.
   */
  function hit(world: World, turret: Turret, monster: BaseMonster, points: number): void {
    const { entity: nail } = world.game.engine.SpawnEntity(TurretSpike.classname, { owner: turret })! as { entity: BaseEntityClass };
    nail.damage(monster, points, turret);
    nail.remove();
  }

  /** @returns A turret that looks for nothing by itself, and its builder with no money left. */
  function createBusiness(): { world: World; player: TestPlayer; turret: Turret; monster: BaseMonster } {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    // out of sight, so that only the nails of the test hit it
    const monster = world.addMonster(new Vector(3000, 0, 24));

    player.money = 0;

    return { world, player, turret, monster };
  }

  /** Has the real manager of the rounds watch what is killed. Nothing drops from it here. */
  function countKills(world: World): void {
    const manager = new GameManager(world.game);
    manager.available_goodies = 0;
    manager.subscribeToEvents();
  }

  void test('is a quarter of the damage, paid within a second or so', () => {
    const { world, player, turret, monster } = createBusiness();

    hit(world, turret, monster, 40);
    world.run(1.2);

    assert.equal(player.money, 10);
  });

  void test('adds up over nails that are worth fractions', () => {
    const { world, player, turret, monster } = createBusiness();

    for (let nail = 0; nail < 8; nail++) {
      hit(world, turret, monster, 9);
      world.run(1.2);
    }

    assert.equal(player.money, 18);
  });

  void test('is nothing for damage beyond the health that was left', () => {
    const { world, player, turret, monster } = createBusiness();
    monster.health = 8;

    hit(world, turret, monster, 400);
    world.run(1.2);

    assert.equal(player.money, 2);
  });

  void test('is paid at the end when the turret is destroyed or sold before the second is over', () => {
    const { world, player, turret, monster } = createBusiness();
    hit(world, turret, monster, 40);

    monster.damage(turret, turretRules.health);

    assert.equal(player.money, 10);
  });

  void test('a kill by the turret is a frag for its builder without the Q100 of a kill by hand', () => {
    const { world, player, turret, monster } = createBusiness();
    countKills(world);
    monster.health = 40;

    hit(world, turret, monster, 40);
    world.run(1.2);

    assert.equal(player.frags, 1);
    assert.equal(player.money, 10);
  });

  void test('a monster that the turret hurt and a player finished pays both', () => {
    const { world, player, turret, monster } = createBusiness();
    countKills(world);
    monster.health = 80;

    hit(world, turret, monster, 40);
    player.damage(monster, 40);
    world.run(1.2);

    assert.equal(player.money, 110);
  });

  void test('ends when the builder leaves; the turret fights on', () => {
    const { world, player, turret, monster } = createBusiness();
    hit(world, turret, monster, 40);
    player.spectating = true; // leaves without the obituary, which is not what this is about

    player.disconnected();
    player.edict!.freeEdict();
    monster.setOrigin(new Vector(400, 0, 24));
    world.run(2);

    assert.equal(player.money, 0);
    assert.ok(monster.health < 160);
    assert.doesNotThrow(() => { monster.damage(turret, turretRules.health); });
  });
});

void describe('a turret and the rounds', () => {
  void test('it is no monster of the round: the end of one takes the monsters away and leaves the turret standing', () => {
    const world = new World();
    const player = world.addPlayer();
    const turret = world.buildReadyTurret(player);
    const monster = world.addMonster(new Vector(3000, 0, 24));
    const manager = new TestManager(world.game);

    manager.endRound();
    world.run(1);
    assert.ok(monster.solid === solid.SOLID_NOT, 'the monsters of the round are taken away');
    assert.deepEqual(world.turrets, [turret]);

    const next = world.addMonster(new Vector(400, 0, 24));
    world.run(1);
    assert.ok(next.health < 200, 'it is ready for the next round');
    assert.equal(world.game.stats.monsters_total, 0);
  });
});

void describe('a turret and the savegame', () => {
  void test('is as before after loading: it shoots, pays, and goes away when it is sold', () => {
    const world = new World();
    const player = world.addPlayer();
    const saved = world.buildReadyTurret(player);
    saved.health = 300;

    const turret = world.reload(saved) as Turret;
    const monster = world.addMonster(new Vector(400, 0, 24));
    const { money } = player;
    world.run(3);

    assert.ok(monster.health < 200);
    assert.ok(player.money > money);
    assert.equal(turret.health, 300);

    turret.sell();
    const wreck = world.reload(turret) as Turret;
    assert.equal(wreck.isWreck, true);

    world.run(turretRules.wreckTime + 0.5);
    assert.equal(world.turrets.length, 0);
    assert.equal(world.find(TurretGunEntity.classname).length, 0);
  });
});
