import type { Cvar, ServerEdict, ServerEngineAPI } from '../../shared/GameInterfaces.ts';

import { cvarFlags, voiceReach } from '../../shared/Defs.ts';
import { TURRET_COMMAND } from './Defs.ts';
import { entityClasses as id1EntityClasses, ServerGameAPI as id1ServerGameAPI } from '../id1/GameAPI.ts';
import { featureFlags } from '../id1/featureFlags.ts';
import type { EntityClass } from '../id1/entity/BaseEntity.ts';
import ClientEdictHandlerRegistry from '../id1/helper/ClientEdictHandlerRegistry.ts';
import EntityRegistry from '../id1/helper/Registry.ts';
import { serializableObject, serializable } from '../id1/helper/MiscHelpers.ts';
import { HellwaveBackpackEntity, HellwaveHealthItemEntity } from './entity/Items.ts';
import {
  HellwaveDemonMonsterEntity,
  HellwaveDogMonsterEntity,
  HellwaveEnforcerMonsterEntity,
  HellwaveHellKnightMonsterEntity,
  HellwaveKnightMonsterEntity,
  HellwaveOgreMonsterEntity,
  HellwaveShalrathMonsterEntity,
  HellwaveShamblerMonsterEntity,
  HellwaveSoldierMonsterEntity,
  HellwaveWizardMonsterEntity,
  HellwaveZombieMonsterEntity,
} from './entity/Monsters.ts';
import { HeldWeaponEntity } from './entity/HeldWeapons.ts';
import HellwavePlayer from './entity/Player.ts';
import { SmokeEntity, WallEntity } from './entity/Props.ts';
import { TurretEntity, TurretGunEntity, TurretSpike } from './entity/Turret.ts';
import { HellwaveSuperspike, WeaponShotgun } from './entity/Weapons.ts';
import { BuyZoneEntity, BuyZoneShuttersEntity, MonstersSpawnZoneEntity, PlayersSpawnZoneEntity } from './entity/Zones.ts';
import { clientEdictHandlerClasses } from './client/entity/ClientEdictHandlers.ts';
import GameManager from './GameManager.ts';
import { phases } from './Phases.ts';
import HellwaveStats from './helper/HellwaveStats.ts';
import { HellwaveYellowLargeFlameLightEntity, HellwaveYellowSmallFlameLightEntity } from './entity/Misc.ts';
import { HellwaveBossMonsterEntity, HellwaveBossMonsterSpawnMarker } from './entity/BossMonsters.ts';
import { doomMonsterClasses, HellwaveDoomDemonMonster } from './entity/DoomMonsters.ts';

interface HellwaveCvarMap extends Record<keyof typeof id1ServerGameAPI._cvars, Cvar | null> {
  rounds: Cvar | null;
  roundCurrent: Cvar | null;
  maxplayers: Cvar | null;
  quiettime: Cvar | null;
  normaltime: Cvar | null;
  streaktime: Cvar | null;
  maxmonstersalive: Cvar | null;
  turrets: Cvar | null;
  debug_spawnpoints: Cvar | null;
  doommonsters: Cvar | null;
}

// Enable some features that stray from the original vanilla behavior.
featureFlags.push(
  'draw-bullet-hole-decals', // draw bullet holes
  'correct-ballistic-grenades', // zombies and ogres toss properly
  'monsters-dangerous-liquids', // monsters take damage from lava and slime
  'unpadded-link-boxes', // bare link boxes: no 1-unit padding, items picked up only by touching them
);

const entityClasses = [
  ...id1EntityClasses,
  HellwavePlayer,
  HeldWeaponEntity,
  HellwaveBackpackEntity,
  HellwaveHealthItemEntity,
  HellwaveDogMonsterEntity,
  WallEntity,
  SmokeEntity,
  BuyZoneEntity,
  BuyZoneShuttersEntity,
  MonstersSpawnZoneEntity,
  PlayersSpawnZoneEntity,
  HellwaveSuperspike,
  TurretEntity,
  TurretGunEntity,
  TurretSpike,
  HellwaveZombieMonsterEntity,
  HellwaveSoldierMonsterEntity,
  HellwaveEnforcerMonsterEntity,
  HellwaveKnightMonsterEntity,
  HellwaveHellKnightMonsterEntity,
  HellwaveWizardMonsterEntity,
  HellwaveOgreMonsterEntity,
  HellwaveShamblerMonsterEntity,
  HellwaveShalrathMonsterEntity,
  HellwaveDemonMonsterEntity,
  HellwaveBossMonsterEntity,
  HellwaveBossMonsterSpawnMarker,
  WeaponShotgun,
  HellwaveYellowLargeFlameLightEntity,
  HellwaveYellowSmallFlameLightEntity,
  HellwaveDoomDemonMonster,
] satisfies readonly EntityClass[];

@serializableObject
class HellwaveServerGameAPI extends id1ServerGameAPI {
  static _entityRegistry = new EntityRegistry(entityClasses);

  /** id1's client handlers, with the player's that also makes the muzzle flash sprite. */
  static override _clientEdictHandlerRegistry = new ClientEdictHandlerRegistry(clientEdictHandlerClasses);

  static _cvars: HellwaveCvarMap = {
    ...id1ServerGameAPI._cvars,
    rounds: null,
    roundCurrent: null,
    maxplayers: null,
    quiettime: null,
    normaltime: null,
    streaktime: null,
    maxmonstersalive: null,
    turrets: null,
    debug_spawnpoints: null,
    doommonsters: null,
  };

  /** Hellwave round and spawn manager serialized with the game state. */
  @serializable manager!: GameManager;

  /**
   * Invoked by spawning a server or a changelevel. It will initialize the global game state.
   */
  constructor(engineAPI: ServerEngineAPI) {
    super(engineAPI);
    this.manager = new GameManager(this);
  }

  override _newGameStats(): HellwaveStats {
    return new HellwaveStats(this, this.engine);
  }

  get rounds(): number {
    const rounds = HellwaveServerGameAPI._cvars.rounds;
    return rounds?.value ?? 0;
  }

  get quiettime(): number {
    const quiettime = HellwaveServerGameAPI._cvars.quiettime;
    return quiettime?.value ?? 0;
  }

  get normaltime(): number {
    const normaltime = HellwaveServerGameAPI._cvars.normaltime;
    return normaltime?.value ?? 0;
  }

  /** @returns The most seconds between two kills of a streak, 0 when streaks are off. */
  get streaktime(): number {
    const streaktime = HellwaveServerGameAPI._cvars.streaktime;
    return streaktime?.value ?? 0;
  }

  get maxmonstersalive(): number {
    const maxmonstersalive = HellwaveServerGameAPI._cvars.maxmonstersalive;
    return maxmonstersalive?.value ?? 0;
  }

  /** @returns How many turrets a player may have at a time. */
  get turretlimit(): number {
    const turrets = HellwaveServerGameAPI._cvars.turrets;
    return turrets?.value ?? 0;
  }

  get debug_spawnpoints(): number {
    const debugSpawnPoints = HellwaveServerGameAPI._cvars.debug_spawnpoints;
    return debugSpawnPoints?.value ?? 0;
  }

  /**
   * @returns Whether the monsters converted from Doom are loaded, read when the map starts.
   */
  get doommonsters(): boolean {
    const doommonsters = HellwaveServerGameAPI._cvars.doommonsters;
    return (doommonsters?.value ?? 0) !== 0;
  }

  override _precacheResources(): void {
    super._precacheResources();

    // We almost spawn all entities dynamically, so force a precache for all relevant classes.
    for (const entityClass of HellwaveServerGameAPI._entityRegistry.iterateAll()) {
      if (entityClass.classname.startsWith('item_key')) {
        continue;
      }

      // their files are converted from a Doom WAD and not shipped, so a map without them must not ask for them
      if (!this.doommonsters && (doomMonsterClasses as readonly EntityClass[]).includes(entityClass)) {
        continue;
      }

      if (entityClass.classname.startsWith('monster_')
        || entityClass.classname.startsWith('item_')
        || entityClass.classname.startsWith('weapon_')
      ) {
        new entityClass(null, this).precacheEntity();
      }
    }

    // Some precaches depend on entity configuration, so precache them explicitly here.
    this.engine.PrecacheModel('maps/b_bh100.bsp');
  }

  override startFrame(): void {
    super.startFrame();
    this.manager.startFrame();
  }

  override ClientConnect(clientEdict: ServerEdict): void {
    const playerEntity = clientEdict.entity as HellwavePlayer;
    console.assert(playerEntity instanceof HellwavePlayer);

    playerEntity.connected();

    this.manager.clientConnected(playerEntity);
  }

  override ClientDisconnect(clientEdict: ServerEdict): void {
    const playerEntity = clientEdict.entity as HellwavePlayer;
    console.assert(playerEntity instanceof HellwavePlayer);

    playerEntity.disconnected();

    this.manager.clientDisconnected(playerEntity);
  }

  ClientBegin(clientEdict: ServerEdict): void {
    const playerEntity = clientEdict.entity as HellwavePlayer;
    console.assert(playerEntity instanceof HellwavePlayer);

    this.manager.clientBeing(playerEntity);
  }

  ClientCommand(clientEdict: ServerEdict, name: string, args: readonly string[]): boolean {
    const playerEntity = clientEdict.entity as HellwavePlayer;
    console.assert(playerEntity instanceof HellwavePlayer);

    return name === TURRET_COMMAND && playerEntity.receiveTurretOrder(args);
  }

  /**
   * Those who play hear each other wherever they are, whatever the host has set. Those who are out hear everybody, but only
   * each other can hear them, so that they cannot tell the living what they see. After the end there is nothing left to give away.
   * @returns How the speaker's voice reaches the listener.
   */
  getVoiceReach(speaker: ServerEdict, listener: ServerEdict, _hostReach: voiceReach): voiceReach {
    const isOver = this.manager.phase === phases.gameover || this.manager.phase === phases.victory;

    if (isOver || (speaker.entity as HellwavePlayer).isPlaying || !(listener.entity as HellwavePlayer).isPlaying) {
      return voiceReach.global;
    }

    return voiceReach.none;
  }

  static override Init(serverEngineAPI: ServerEngineAPI): void {
    id1ServerGameAPI.Init(serverEngineAPI);

    // id1's Init readies id1's registry; the states and model data of the classes Hellwave adds are readied by this one
    this._entityRegistry.initializeAll(serverEngineAPI);

    Object.assign(this._cvars, id1ServerGameAPI._cvars);

    this._cvars.rounds = serverEngineAPI.RegisterCvar('hw_rounds', '10', cvarFlags.SERVER | cvarFlags.LATCH, 'Number of rounds to play in a map.', { min: 1, max: 12, integer: true });
    this._cvars.roundCurrent = serverEngineAPI.RegisterCvar('hw_round_current', '0', cvarFlags.SERVER | cvarFlags.READONLY, 'Current round number, mirrored for the session list. Set by GameManager, not user-settable.');
    this._cvars.maxplayers = serverEngineAPI.RegisterCvar('hw_maxplayers', '4', cvarFlags.ARCHIVE, 'Player slot count for the next hosted game, applied via the "maxplayers" command before the map starts. Must not exceed the selected map\'s own player capacity.');
    this._cvars.quiettime = serverEngineAPI.RegisterCvar('hw_quiet_time', '90', cvarFlags.ARCHIVE, 'Duration of quiet phase in seconds. During quiet phase players can buy items. Set to 0 to skip the quiet phase.', { min: 0, max: 120 });
    this._cvars.normaltime = serverEngineAPI.RegisterCvar('hw_normal_time', '90', 0, 'How many seconds of normal phase before action phase. Set to 0 to disable normal phase.');
    this._cvars.streaktime = serverEngineAPI.RegisterCvar('hw_streak_time', '3', cvarFlags.SERVER, 'Kills with at most this many seconds between them form a streak, in which every further kill pays more. 0 turns streaks off.', { min: 0, max: 10 });
    this._cvars.maxmonstersalive = serverEngineAPI.RegisterCvar('hw_monsters_alive', '20', 0, 'Maximum number of monsters alive at a time per player. 0 = no limit.');
    this._cvars.turrets = serverEngineAPI.RegisterCvar('hw_turrets', '2', cvarFlags.SERVER, 'How many turrets each player can have at a time. 0 turns turrets off. Turrets that stand already stay when it is lowered.', { min: 0, max: 8, integer: true });
    this._cvars.debug_spawnpoints = serverEngineAPI.RegisterCvar('hw_debug_spawnpoints', '0', cvarFlags.CHEAT, 'If set to 1, spawn points will be visualized with debug markers.');
    this._cvars.doommonsters = serverEngineAPI.RegisterCvar('hw_doom_monsters', '0', 0, 'If set to 1, the map loads the monsters from Doom (monster_doom_demon). They need the files converted from a Doom WAD in progs/doom/ and sound/doom/, which are not shipped. Must be set before the map starts.');
  }

  /**
   * Initialize the Hellwave server game state for the active map.
   */
  override init(mapname: string, serverflags: number): void {
    super.init(mapname, serverflags);

    // Configure round limit and other map-start settings before events fire.
    this.manager.configure();

    // Make sure the round manager is subscribed after a map start or changelevel.
    this.manager.subscribeToEvents();
  }
}

export { HellwaveServerGameAPI as ServerGameAPI };
