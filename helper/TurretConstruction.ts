import type { ServerGameAPI } from '../GameAPI.ts';
import type HellwavePlayer from '../entity/Player.ts';

import Vector from '../../../shared/Vector.ts';

import BaseEntity from '../../id1/entity/BaseEntity.ts';

import { content, formatMoney, hull, turretOrder, turretPreview } from '../Defs.ts';
import { TurretEntity, turretRules } from '../entity/Turret.ts';
import { BuyZoneEntity, BuyZoneShuttersEntity } from '../entity/Zones.ts';
import { findTurretPlace, type PlacementTrace, type PlayerPose } from './TurretPlacement.ts';

/** How far a player reaches to sell a turret, in units. */
const SALE_REACH = 96;

/** How near a turret may be to where monsters spawn: `GameManager.spawnEnemies` skips a point with something solid within 96 units. */
const MONSTER_SPAWN_CLEARANCE = 128;

/** How far a player may have come since the client sent an order, in units: a third of a second at full speed. */
const POSE_TOLERANCE = 128;

/** From how high above the place the turret is let down to see what it lands on, in units. Not less than what a floor may differ. */
const GROUND_CHECK_HEIGHT = 18;

/** Half the size of the box that has to fit between the eyes of the player and the turret. */
const REACH_HALF_SIZE = 8;

const LIQUIDS: ReadonlySet<content> = new Set([content.CONTENT_WATER, content.CONTENT_SLIME, content.CONTENT_LAVA]);

/** The answer to a player who wants to build: where the turret goes, or why it cannot. */
export type TurretSite =
  | { readonly origin: Vector; readonly refusal: null }
  | { readonly origin: null; readonly refusal: string };

/** What the turret key would do now, and the line the player reads about it. */
export interface TurretKeyOutlook {
  readonly preview: turretPreview;
  readonly text: string;
}

/** Why a turret that was just built cannot be sold. */
const SALE_TOO_EARLY = 'You have just built this turret';

/**
 * @param reason What the player reads.
 * @returns The answer for a place that is not possible.
 */
function refuse(reason: string): TurretSite {
  return { origin: null, refusal: reason };
}

/** Builds and sells turrets for a player, and holds the rules of both. */
export default class TurretConstruction {
  /** @returns Where the player stands and looks now. */
  static poseOf(player: HellwavePlayer): PlayerPose {
    return { origin: player.origin, angles: player.v_angle };
  }

  /**
   * Builds or sells. The player is told why when it is not possible.
   * @param player The builder.
   * @param order `use` sells the player's own turret when the player aims at it, and builds one otherwise.
   * @param pose Where the player stood and looked. The client says so, because its player is ahead of the one here: only
   * this way the turret comes to where the player saw it.
   */
  static carryOut(player: HellwavePlayer, order: turretOrder, pose: PlayerPose): void {
    if (!TurretConstruction.#isCredible(player, pose)) {
      player.showMessage('You are too far away');
      return;
    }

    switch (order) {
      case turretOrder.build:
        TurretConstruction.#build(player, pose);
        break;

      case turretOrder.sell:
        TurretConstruction.#sell(player, TurretConstruction.#findOwnTurretInAim(player, pose));
        break;

      case turretOrder.use: {
        const ownTurret = TurretConstruction.#findOwnTurretInAim(player, pose);

        if (ownTurret !== null) {
          TurretConstruction.#sell(player, ownTurret);
        } else {
          TurretConstruction.#build(player, pose);
        }
        break;
      }

      default:
        console.assert(false, 'nothing to build or to sell', order);
        break;
    }
  }

  /**
   * Works out what `use` would do now, with the same rules. Changes nothing.
   * @returns What it would do, and the line for the player.
   */
  static foresee(player: HellwavePlayer): TurretKeyOutlook {
    const pose = TurretConstruction.poseOf(player);
    const ownTurret = TurretConstruction.#findOwnTurretInAim(player, pose);

    if (ownTurret !== null) {
      return ownTurret.canBeSold
        ? { preview: turretPreview.sale, text: `Sell for ${formatMoney(ownTurret.saleValue)}` }
        : { preview: turretPreview.saleBlocked, text: SALE_TOO_EARLY };
    }

    const { refusal } = TurretConstruction.#findSite(player, pose);

    return refusal === null
      ? { preview: turretPreview.free, text: formatMoney(turretRules.price) }
      : { preview: turretPreview.blocked, text: refusal };
  }

  /** The builder leaves the game: nobody owns the turrets any more. */
  static abandonTurretsOf(player: HellwavePlayer): void {
    for (const turret of TurretConstruction.#iterateTurretsOf(player)) {
      turret.abandon();
    }
  }

  /** @returns False when the player cannot have been there a moment ago. */
  static #isCredible(player: HellwavePlayer, pose: PlayerPose): boolean {
    if (player.origin.distanceTo(pose.origin) > POSE_TOLERANCE) {
      return false;
    }

    const way = player.engine.TraceStaticWorldLine(player.origin, pose.origin);

    return !way.solid.start && way.fraction === 1.0;
  }

  /**
   * @returns The living turret of the player that the player aims at and can reach, `null` for none.
   */
  static #findOwnTurretInAim(player: HellwavePlayer, pose: PlayerPose): TurretEntity | null {
    if (!TurretConstruction.#isAlive(player)) {
      return null;
    }

    const { forward } = pose.angles.angleVectors();
    const eyes = pose.origin.copy().add(player.view_ofs);
    const trace = player.traceline(eyes, forward.multiply(SALE_REACH).add(eyes), false);
    const turret = trace.entity;

    return turret instanceof TurretEntity && !turret.isWreck && player.equals(turret.builder) ? turret : null;
  }

  /**
   * Checks everything that has to be right to build. Changes nothing.
   * @returns Where the turret goes, or why it cannot be built.
   */
  static #findSite(player: HellwavePlayer, pose: PlayerPose): TurretSite {
    const refusal = TurretConstruction.#findRefusalOfPlayer(player);

    if (refusal !== null) {
      return refuse(refusal);
    }

    // the map alone, as the client sees it: with a door or a lift in the way the two would not find the same place
    const { origin, obstacle } = findTurretPlace(
      pose,
      (start: Vector, end: Vector): PlacementTrace => player.engine.TraceStaticWorldLine(start, end),
    );

    if (origin === null) {
      return refuse(obstacle === 'wall' ? 'Too close to a wall' : 'The ground is too uneven here');
    }

    const refusalOfPlace = TurretConstruction.#findRefusalOfPlace(player, pose, origin);

    return refusalOfPlace === null ? { origin, refusal: null } : refuse(refusalOfPlace);
  }

  static #build(player: HellwavePlayer, pose: PlayerPose): void {
    const { origin, refusal } = TurretConstruction.#findSite(player, pose);

    if (origin === null) {
      player.showMessage(refusal);
      return;
    }

    const turret = player.engine.SpawnEntity<TurretEntity>(TurretEntity.classname, {
      origin,
      angles: new Vector(0.0, pose.angles[1], 0.0),
      builder: player,
    })?.entity ?? null;

    console.assert(turret instanceof TurretEntity, 'the turret must spawn');

    if (turret !== null) {
      player.updateMoney(-turretRules.price);
    }
  }

  static #sell(player: HellwavePlayer, turret: TurretEntity | null): void {
    if (turret === null) {
      player.showMessage('There is no turret of yours to sell here');
      return;
    }

    if (!turret.canBeSold) {
      player.showMessage(SALE_TOO_EARLY);
      return;
    }

    player.showMessage(`Turret sold for ${formatMoney(turret.saleValue)}`);
    turret.sell();
  }

  static #isAlive(player: HellwavePlayer): boolean {
    return player.health > 0 && !player.spectating;
  }

  static* #iterateTurretsOf(player: HellwavePlayer): Generator<TurretEntity> {
    for (const entity of player.iterateAllEntitiesByFieldAndValue('classname', TurretEntity.classname)) {
      if (entity instanceof TurretEntity && player.equals(entity.builder)) {
        yield entity;
      }
    }
  }

  /** @returns Why this player cannot build now, wherever it is, `null` when nothing is in the way. */
  static #findRefusalOfPlayer(player: HellwavePlayer): string | null {
    const limit = (player.game as ServerGameAPI).turretlimit;

    if (limit <= 0) {
      return 'Turrets are turned off on this server';
    }

    if (!TurretConstruction.#isAlive(player)) {
      return 'You have to be alive to build a turret';
    }

    const built = Array.from(TurretConstruction.#iterateTurretsOf(player)).filter((turret) => !turret.isWreck).length;

    if (built >= limit) {
      return `You have ${built} ${built === 1 ? 'turret' : 'turrets'} already`;
    }

    if (player.money < turretRules.price) {
      return `You need ${formatMoney(turretRules.price - player.money)} more for a turret`;
    }

    return null;
  }

  /** @returns Why a turret cannot stand at this place, `null` when it can. */
  static #findRefusalOfPlace(player: HellwavePlayer, pose: PlayerPose, origin: Vector): string | null {
    const [mins, maxs] = hull[0];

    if (TurretConstruction.#isOnMovableGround(player, origin)) {
      return 'A turret needs firm ground';
    }

    const box = player.engine.Traceline(origin, origin, false, player.edict, mins, maxs);

    if (box.solid.start || box.solid.all) {
      return BaseEntity.fromEngine(box.entity)?.isWorld() === false ? 'Something is in the way' : 'Too close to a wall';
    }

    const eyes = pose.origin.copy().add(player.view_ofs);
    const reachMaxs = new Vector(REACH_HALF_SIZE, REACH_HALF_SIZE, REACH_HALF_SIZE);
    const reachMins = reachMaxs.copy().multiply(-1.0);

    const reach = player.engine.Traceline(eyes, origin, false, player.edict, reachMins, reachMaxs);

    if (reach.solid.start || reach.fraction < 1.0) {
      return 'Something is in the way';
    }

    const feet = new Vector(origin[0], origin[1], origin[2] + mins[2] + 1.0);

    if (LIQUIDS.has(player.engine.DetermineStaticWorldContents(feet))) {
      return 'A turret cannot stand in a liquid';
    }

    if ((player.game as ServerGameAPI).manager.spawnpoints.some((spot) => spot.distanceTo(origin) < MONSTER_SPAWN_CLEARANCE)) {
      return 'Too close to where monsters arrive';
    }

    return TurretConstruction.#isInShop(player, origin) ? 'Not in the shop' : null;
  }

  /** @returns True when a turret at this place would stand on a lift, a door or another part of the map that can move. */
  static #isOnMovableGround(player: HellwavePlayer, origin: Vector): boolean {
    const [mins, maxs] = hull[0];
    const above = new Vector(origin[0], origin[1], origin[2] + GROUND_CHECK_HEIGHT);
    const below = new Vector(origin[0], origin[1], origin[2] - 1.0);
    const trace = player.engine.Traceline(above, below, true, player.edict, mins, maxs);

    return !trace.solid.start && BaseEntity.fromEngine(trace.entity)?.isWorld() === false;
  }

  static #isInShop(player: HellwavePlayer, origin: Vector): boolean {
    const [mins, maxs] = hull[0];
    const absmin = origin.copy().add(mins);
    const absmax = origin.copy().add(maxs);

    // Bounds and not traces: a trace does not hit a trigger, nor a shutter that is open now and will close.
    for (const classname of [BuyZoneEntity.classname, BuyZoneShuttersEntity.classname]) {
      for (const part of player.iterateAllEntitiesByFieldAndValue('classname', classname)) {
        if ([0, 1, 2].every((axis) => absmin[axis] < part.absmax[axis] && absmax[axis] > part.absmin[axis])) {
          return true;
        }
      }
    }

    return false;
  }
}
