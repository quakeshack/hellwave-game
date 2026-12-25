import type HellwavePlayer from './Player.ts';
import type { ServerGameAPI } from '../GameAPI.ts';

import Vector from '../../../shared/Vector.ts';

import { serializableObject, serializable } from '../../id1/helper/MiscHelpers.ts';
import BaseEntity from '../../id1/entity/BaseEntity.ts';
import { DebugMarkerEntity, LightEntity, TeleportEffectEntity } from '../../id1/entity/Misc.ts';
import { PlayerEntity } from '../../id1/entity/Player.ts';
import { BaseTriggerEntity } from '../../id1/entity/Triggers.ts';

import { moveType, solid } from '../Defs.ts';
import { phases } from '../Phases.ts';

import { WallEntity } from './Props.ts';

/**
 * QUAKED func_buyzone (0.5 0 0.5) ?
 * Buyzone. Players can buy items while inside this zone.
 * Will be automatically kicked out when the round starts.
 * It's also mastering connected entities such as shutters and lights.
 * "target" the targetname of its shutters, its lights and the func_spawnzone_players it puts players in
 */
@serializableObject
export class BuyZoneEntity extends BaseTriggerEntity {
  static classname = 'func_buyzone';

  @serializable _playerInsideTime: number[] = [];
  @serializable isOpen = false;

  override touch(other: BaseEntity): void {
    if (!(other instanceof PlayerEntity)) {
      return;
    }

    const player = other as HellwavePlayer;
    const playerEdictId = player.edictId;
    console.assert(playerEdictId !== undefined, 'BuyZoneEntity.touch requires a player edict id');
    if (playerEdictId === undefined) {
      return;
    }

    player.buyzone_time = this.game.time;
    this._playerInsideTime[playerEdictId] = this.game.time;

    if ((this.game as ServerGameAPI).manager.phase !== phases.quiet) {
      this.#teleportPlayerOutOfBuyzone(player);
    }
  }

  *#iterateConnectedLights(): Generator<LightEntity> {
    if (this.target === null) {
      return;
    }

    for (const entity of this.iterateAllEntitiesByFieldAndValue('targetname', this.target)) {
      if (entity instanceof LightEntity) {
        yield entity;
      }
    }
  }

  *#iterateConnectedShutters(): Generator<BuyZoneShuttersEntity> {
    if (this.target === null) {
      return;
    }

    for (const entity of this.iterateAllEntitiesByFieldAndValue('targetname', this.target)) {
      if (entity instanceof BuyZoneShuttersEntity) {
        yield entity;
      }
    }
  }

  *#iteratePlayerSpawnzones(): Generator<PlayersSpawnZoneEntity> {
    if (this.target === null) {
      return;
    }

    for (const entity of this.iterateAllEntitiesByFieldAndValue('targetname', this.target)) {
      if (entity instanceof PlayersSpawnZoneEntity) {
        yield entity;
      }
    }
  }

  #teleportPlayerOutOfBuyzone(player: HellwavePlayer): void {
    const spawnzones = Array.from(this.#iteratePlayerSpawnzones())[0] ?? null;

    if (spawnzones === null) {
      this.engine.ConsoleWarning('no spawnzones found, cannot kick players out of buyzone\n');
      return;
    }

    const playerEdictId = player.edictId;
    console.assert(playerEdictId !== undefined, 'BuyZoneEntity requires a player edict id');
    if (playerEdictId === undefined) {
      return;
    }

    const spawnpoint = spawnzones.spawnpoints[playerEdictId - 1] ?? null;
    console.assert(spawnpoint !== null, 'BuyZoneEntity requires a spawnpoint for each connected player');
    if (spawnpoint === null) {
      return;
    }

    player.setOrigin(spawnpoint);
    this.engine.SpawnEntity(TeleportEffectEntity.classname, { origin: spawnpoint });
  }

  *#iteratePlayers(): Generator<HellwavePlayer> {
    for (let i = 1; i <= this.engine.maxPlayers; i++) {
      const entity = this.engine.GetEdictById(i)?.entity ?? null;

      if (entity instanceof PlayerEntity) {
        yield entity as HellwavePlayer;
      }
    }
  }

  #wasRecentlyInside(player: HellwavePlayer): boolean {
    const insideTime = this._playerInsideTime[player.edictId!];

    return insideTime !== undefined && (this.game.time - insideTime) <= 0.1;
  }

  #isStuckInShutter(player: HellwavePlayer): boolean {
    // spectators and corpses are not solid, they cannot get stuck
    if (player.solid !== solid.SOLID_SLIDEBOX) {
      return false;
    }

    for (const shutter of this.#iterateConnectedShutters()) {
      if (shutter.isBlocking(player)) {
        return true;
      }
    }

    return false;
  }

  /** Closes the shop and moves out everyone inside the zone or caught in a shutter. */
  closeShop(): void {
    this.isOpen = false;

    for (const light of this.#iterateConnectedLights()) {
      light.off();
    }

    for (const shutter of this.#iterateConnectedShutters()) {
      shutter.show();
    }

    // the trigger volume does not necessarily cover the shutters, so check both
    for (const player of this.#iteratePlayers()) {
      if (this.#wasRecentlyInside(player) || this.#isStuckInShutter(player)) {
        this.#teleportPlayerOutOfBuyzone(player);
      }
    }
  }

  /** Opens the shop and moves out everyone caught in an inverted shutter. */
  openShop(): void {
    for (const light of this.#iterateConnectedLights()) {
      light.on();
    }

    for (const shutter of this.#iterateConnectedShutters()) {
      shutter.hide();
    }

    this.isOpen = true;

    for (const player of this.#iteratePlayers()) {
      if (this.#isStuckInShutter(player)) {
        this.#teleportPlayerOutOfBuyzone(player);
      }
    }
  }

  override spawn(): void {
    console.assert(this.target !== null, 'target required, so we can find connected shutters and lights');
    console.assert(this.model !== null, 'Buyzone brush entities require a model');
    if (this.model === null) {
      return;
    }

    this.solid = solid.SOLID_TRIGGER;
    this.movetype = moveType.MOVETYPE_NONE;
    this.setModel(this.model);
    this.unsetModel(false);

    this._scheduleThink(this.game.time + 0.1, () => { this.openShop(); });
  }
}

/**
 * QUAKED func_buyzone_shutters (0.5 0 0.5) ?
 * Buyzone shutters. Will close when the round starts.
 *
 * "style"
 * 0) shutters are closed when the buyzone is closed (default)
 * 1) inverted, shutters are closed when the buyzone is open
 */
@serializableObject
export class BuyZoneShuttersEntity extends WallEntity {
  static classname = 'func_buyzone_shutters';

  static STYLE_DEFAULT = 0;
  static STYLE_INVERTED = 1;

  @serializable style = 0;

  /**
   * Tests the player's box against the shutter's brushes.
   * @returns True when the shutter is solid and the player is stuck inside it.
   */
  isBlocking(player: PlayerEntity): boolean {
    const trace = this.engine.Traceline(player.origin, player.origin, true, player.edict!, player.mins, player.maxs);

    return trace.solid.start && trace.entity === this;
  }

  override show(): void {
    if (this.style === BuyZoneShuttersEntity.STYLE_DEFAULT) {
      super.show();
      return;
    }

    super.hide();
  }

  override hide(): void {
    if (this.style === BuyZoneShuttersEntity.STYLE_DEFAULT) {
      super.hide();
      return;
    }

    super.show();
  }
}

class BaseSpawnZoneEntity extends BaseEntity {
  /**
   * Samples spawnpoints within the bounding box of this entity.
   * @param out optional output array
   * @returns list of points
   */
  protected _sampleSpawnpoints(out = [] as Vector[]): Vector[] {
    const game = this.game as ServerGameAPI;

    for (let x = this.mins[0] + 40.0; x <= this.maxs[0]; x += 80.0) {
      for (let y = this.mins[1] + 40.0; y <= this.maxs[1]; y += 80.0) {
        const origin = new Vector(x, y, this.mins[2] + 24.0);

        if (game.debug_spawnpoints) {
          this.engine.SpawnEntity(DebugMarkerEntity.classname, { origin });
        }

        out.push(origin);
      }
    }

    return out;
  }
}

/**
 * QUAKED func_spawnzone_monsters (0.5 0 0.5) ? INACTIVE
 * Spawn area. Monsters will be spawned inside this area.
 *
 * INACTIVE: do not contribute to the spawn point list until activated (use)
 */
@serializableObject
export class MonstersSpawnZoneEntity extends BaseSpawnZoneEntity {
  static classname = 'func_spawnzone_monsters';

  static SPAWNFLAG_INACTIVE = 1;

  @serializable actualModel: string | null = null;

  override spawn(): void {
    console.assert(this.model !== null, 'Monster spawn zones require a model');
    if (this.model === null) {
      return;
    }

    this.actualModel = this.model;

    if ((this.spawnflags & MonstersSpawnZoneEntity.SPAWNFLAG_INACTIVE) === 0) {
      this.use(this);
    } else {
      this.setModel(null);
    }
  }

  use(_usedByEntity: BaseEntity): void {
    this.setModel(this.actualModel);

    this._sampleSpawnpoints((this.game as ServerGameAPI).manager.spawnpoints);

    this.remove();
  }
}

/**
 * QUAKED func_spawnzone_players (0.5 0 0.5) ?
 * Spawn area. Players will be teleported inside this area when they get kicked out of the buyzone.
 */
@serializableObject
export class PlayersSpawnZoneEntity extends BaseSpawnZoneEntity {
  static classname = 'func_spawnzone_players';

  @serializable spawnpoints: Vector[] = [];

  override spawn(): void {
    console.assert(this.model !== null, 'Player spawn zones require a model');
    if (this.model === null) {
      return;
    }

    this.setModel(this.model);

    this._sampleSpawnpoints(this.spawnpoints);

    console.assert(this.spawnpoints.length >= this.engine.maxPlayers, 'have at least maxplayers spawnpoints');
    this.unsetModel(false);
  }
}
