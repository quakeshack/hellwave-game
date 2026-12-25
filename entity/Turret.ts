import type { ServerEngineAPI } from '../../../shared/GameInterfaces.ts';
import type HellwavePlayer from './Player.ts';

import { EventDelivery } from '../../../shared/EventDelivery.ts';
import Vector from '../../../shared/Vector.ts';

import BaseEntity, { isValid } from '../../id1/entity/BaseEntity.ts';
import { TeleportEffectEntity } from '../../id1/entity/Misc.ts';
import BaseMonster from '../../id1/entity/monster/BaseMonster.ts';
import { PlayerEntity } from '../../id1/entity/Player.ts';
import { DamageHandler, Spike } from '../../id1/entity/Weapons.ts';
import { serializable, serializableObject } from '../../id1/helper/MiscHelpers.ts';

import { channel, clientEvent, colors, damage, effect, hull, items, moveType, solid } from '../Defs.ts';

/** What a turret costs, withstands and does. Meant to be tuned by playing, so all of it is here. */
export const turretRules = Object.freeze({
  /** What building one costs. */
  price: 5000,
  /** The part of the price a sale pays back, for a turret with full health. */
  saleShare: 0.5,
  /** Seconds after the building in which it cannot be sold, so that a double press does not take it away again. */
  saleDelay: 1,
  /** What its builder earns for each point of damage it deals. */
  incomeShare: 0.25,

  health: 500,

  /** How much health one hit with the axe gives back. */
  repairPoints: 25,
  /**
   * What a point of health costs. Not less than what a point adds to the price of a sale (`price * saleShare / health`), or
   * repairing and then selling would make money.
   */
  repairPrice: 5,

  /** Seconds before the first shot. Until then a sale pays everything back. */
  setupTime: 3,
  /** Seconds a wreck stays, see `TurretEntity._becomeWreck`. */
  wreckTime: 10,

  /** What one nail takes. */
  nailDamage: 9,
  /** Seconds between two nails. */
  nailInterval: 0.2,
  /** How far it sees, in units. */
  range: 1000,
  /** Degrees a second, both sideways and up and down. */
  turnSpeed: 180,
  /** How many degrees the gun can point up or down. */
  pitchLimit: 45,

  /** Seconds a monster stays with its enemy before a turret can draw it away, see `TurretEntity.provokes`. */
  attentionTime: 3,
  /** How near a monster that does not see its enemy has to be to attack the turret in its way, in units. */
  heldUpRange: 80,
});

/** Seconds between two thinks: how often it aims. */
const AIM_INTERVAL = 0.1;

/** Seconds between two looks for a target. */
const SEARCH_INTERVAL = 0.25;

/** Seconds between two looks for monsters that are held up. */
const HELD_UP_INTERVAL = 0.5;

/** Seconds between two payments to the builder: each is a reliable message. */
const PAYMENT_INTERVAL = 1.0;

/** Units per second, what a `Spike` flies at when it is given no speed. */
const NAIL_SPEED = 1000;

/** The height of the gun above the origin of the turret. Monsters look here as well (`view_ofs`), so both see each other. */
const GUN_HEIGHT = 16;

/** How far ahead of the middle a nail starts: inside of the turret's own box, where no wall can be. */
const MUZZLE_DISTANCE = 16;

/** How long the barrels go on turning when the next shot does not come, in seconds. Longer than a think, or they would stop between two shots. */
const SPIN_DOWN_TIME = 0.4;

/** Where the gun of a destroyed turret points: down, held by nothing any more. */
const WRECK_PITCH = -40;

/** How far off its target the gun may point to shoot, in degrees. */
const AIM_TOLERANCE = 2;

/** How much of the movement seen last goes into the estimate. Monsters move in uneven steps, not smoothly. */
const VELOCITY_SMOOTHING = 0.5;

/**
 * @param angle Any angle in degrees.
 * @returns The same direction in -180 to 180.
 */
function wrapAngle(angle: number): number {
  return ((angle + 180) % 360 + 360) % 360 - 180;
}

/**
 * Turns an angle toward another one, the short way around.
 * @param current Where it is, in degrees.
 * @param wanted Where it should be.
 * @param step The most it may turn.
 * @returns Where it is after the turn.
 */
function turnToward(current: number, wanted: number, step: number): number {
  const difference = wrapAngle(wanted - current);

  return wrapAngle(current + Math.max(-step, Math.min(step, difference)));
}

/**
 * @param direction Any direction.
 * @returns How far it points up, in degrees, negative for down.
 */
function pitchOf(direction: Vector): number {
  return Math.atan2(direction[2], Math.hypot(direction[0], direction[1])) * 180.0 / Math.PI;
}

/**
 * @param entity An entity with a box.
 * @returns The middle of the box in the world.
 */
function middleOf(entity: BaseEntity): Vector {
  return entity.mins.copy().add(entity.maxs).multiply(0.5).add(entity.origin);
}

/** The sparks of a repair: how many particles, their color, and how fast they fly up. The client multiplies the speed by 15. */
const REPAIR_SPARKS = 24;
/** Orange to light yellow. `colors.SPARK` is a dark red, which looks like blood on something that is hit with an axe. */
const REPAIR_SPARKS_COLOR = 232;
const REPAIR_SPARKS_SPEED = 3;

/** The axe of a player repairs a turret, and other turrets do it no harm. Everything else hurts, the shots of players too. */
class TurretDamageHandler extends DamageHandler<TurretEntity> {
  override damage(inflictorEntity: BaseEntity, attackerEntity: BaseEntity, inflictedDamage: number, hitPoint: Vector): void {
    if (attackerEntity instanceof TurretEntity) {
      return;
    }

    // hit by the player's own hand, not by a rocket from before the axe was drawn
    if (attackerEntity instanceof PlayerEntity && inflictorEntity === attackerEntity && attackerEntity.weapon === items.IT_AXE) {
      this._entity.repair(attackerEntity as HellwavePlayer, hitPoint);
      return;
    }

    super.damage(inflictorEntity, attackerEntity, inflictedDamage, hitPoint);
  }
}

/** The nail of a turret. It hurts neither players nor turrets, and tells its turret what it did to a monster. */
@serializableObject
export class TurretSpike extends Spike {
  static override classname = 'hellwave_turret_spike';
  static override _damage = turretRules.nailDamage;

  override damage(victimEntity: BaseEntity | null, points: number, attackerEntity: BaseEntity | null = null, hitPoint: Vector | null = null): boolean {
    if (victimEntity instanceof PlayerEntity || victimEntity instanceof TurretEntity) {
      return false;
    }

    if (victimEntity instanceof BaseMonster && this.owner instanceof TurretEntity) {
      this.owner.earn(Math.min(points, Math.max(0, victimEntity.health)));
    }

    return super.damage(victimEntity, points, attackerEntity, hitPoint);
  }
}

/** The part of a turret that turns. It is only to be seen and heard, the turret itself does everything else. */
@serializableObject
export class TurretGunEntity extends BaseEntity {
  static override classname = 'hellwave_turret_gun';

  /** Its origin is where it turns, and its barrel points along x. `muzzleFlashFamilies` says which flash it has. */
  static readonly _model = 'progs/turret_gun.iqm';

  @serializable protected _isSpinning = false;

  /** The names of the model's sequences. */
  static readonly #SEQUENCE_IDLE = 'idle';
  static readonly #SEQUENCE_FIRE = 'fire';

  static override _precache(engineAPI: ServerEngineAPI): void {
    engineAPI.PrecacheModel(this._model);
  }

  override spawn(): void {
    this.movetype = moveType.MOVETYPE_NONE;
    this.solid = solid.SOLID_NOT;
    this.setModel(TurretGunEntity._model);
  }

  /**
   * Turns the gun. The clients show the turn spread over the time until the turret aims again.
   * @param pitch How far it points up, in degrees.
   * @param yaw Where it points to.
   */
  point(pitch: number, yaw: number): void {
    this.angles.setTo(pitch, yaw, 0.0);

    // It has nothing to do then, but the clients move an entity evenly only until its next think. Without one the gun jumps.
    this._scheduleThink(this.game.time + AIM_INTERVAL, function (this: TurretGunEntity): void {}, 'turret-gun-turned');
  }

  /**
   * Starts or stops the barrels.
   * @param isSpinning Whether they turn from now on.
   */
  spin(isSpinning: boolean): void {
    if (this._isSpinning === isSpinning) {
      return;
    }

    this._isSpinning = isSpinning;
    this.sequence = this.engine.GetSequenceIndex(TurretGunEntity._model, isSpinning ? TurretGunEntity.#SEQUENCE_FIRE : TurretGunEntity.#SEQUENCE_IDLE);
    this.animtime = this.game.time;
  }
}

/**
 * A nail turret that a player has built (`TurretConstruction`). This is its base: solid, with the health, and it does the
 * thinking. The gun on top is an entity of its own, because only the gun turns.
 *
 * It is not a `BaseMonster`, which would count for the round, pay money when it dies and go when the round ends. Monsters
 * fight it because it says so (`isCombatTarget`). The rules that are easy to break are in `docs/turrets.md`.
 */
@serializableObject
export class TurretEntity extends BaseEntity {
  static override classname = 'hellwave_turret';

  /** What the clients make the smoke and the label from (`TurretClientEdictHandler`, `TurretLabel`). */
  static override clientEntityFields = ['health', 'builder_slot'];

  /** The tripod. Its origin is the one of the entity. */
  static readonly _model = 'progs/turret_base.iqm';

  /** Base and gun in one, painted green and red, for the preview on the client (`TurretPreview`). A client only knows what the server precached. */
  static readonly ghostModels = Object.freeze({ free: 'progs/turret_ghost.iqm', blocked: 'progs/turret_ghost_blocked.iqm' });

  /** Who built it, and is paid for it. `null` when that player has left. Not the `owner`: players walk through what they own. */
  @serializable builder: HellwavePlayer | null = null;

  @serializable bloodcolor: number = colors.SPARK;

  @serializable protected _gun: TurretGunEntity | null = null;

  /** Where the gun points: degrees up, and the yaw. */
  @serializable protected _gunPitch = 0;
  @serializable protected _gunYaw = 0;

  @serializable protected _builtTime = 0;
  /** Whether the set-up is over. */
  @serializable protected _isReady = false;
  /** Whether the builder has been told that it is badly damaged. A repair to half of its health takes it back. */
  @serializable protected _hasWarned = false;

  /** What the builder has earned and not been paid yet, in fractions of money. */
  @serializable protected _unpaidIncome = 0;

  @serializable protected _nextSearchTime = 0;
  @serializable protected _nextShotTime = 0;
  @serializable protected _nextHeldUpTime = 0;
  @serializable protected _nextPaymentTime = 0;

  /** Where the target was when it was last looked at and when that was, `null` when it is a new target. */
  @serializable protected _targetPosition: Vector | null = null;
  @serializable protected _targetSeenTime = 0;
  /** How the target moves, as far as it was seen. The movement code of monsters sets no `velocity`. */
  @serializable protected _targetVelocity: Vector | null = null;

  static override _precache(engineAPI: ServerEngineAPI): void {
    engineAPI.PrecacheModel(this._model);
    engineAPI.PrecacheModel(this.ghostModels.free);
    engineAPI.PrecacheModel(this.ghostModels.blocked);
    engineAPI.PrecacheSound('weapons/lock4.wav');
    engineAPI.PrecacheSound('weapons/spike2.wav');
    engineAPI.PrecacheSound('weapons/tink1.wav');
  }

  protected override _initComponents(): void {
    super._initComponents();
    this._damageHandler = new TurretDamageHandler(this);
  }

  get netname(): string {
    return 'a turret';
  }

  /** @returns The player number of the builder, 0 for nobody. Asked for each time, so whoever takes the slot of a builder who has left does not own it. */
  get builder_slot(): number {
    return this.builder?.edictId ?? 0;
  }

  /** @returns True once it is destroyed or sold. The entity stays for a while after that. */
  get isWreck(): boolean {
    return this.health <= 0;
  }

  /** @returns True when the second after the building, in which nobody can sell it, is over. */
  get canBeSold(): boolean {
    return this.game.time - this._builtTime >= turretRules.saleDelay;
  }

  /** @returns What its builder gets for it now. */
  get saleValue(): number {
    if (!this._isReady) {
      return turretRules.price;
    }

    return Math.floor(turretRules.price * turretRules.saleShare * this.health / turretRules.health);
  }

  /** @returns Where the gun is, in the world. */
  protected get _gunPosition(): Vector {
    return this.origin.copy().add(this.view_ofs);
  }

  override isCombatTarget(): boolean {
    return true;
  }

  /**
   * A nail turns a monster on the turret, but not one that has just turned on somebody else, and not one that fights a
   * turret already. With a nail every 0.2 seconds, a monster hit by two turrets, or by a turret and a player, would
   * change its enemy with every hit, start its run animation over each time and never get to attack.
   * @returns True when the monster turns on the turret now.
   */
  override provokes(monster: BaseMonster): boolean {
    if (monster.enemy instanceof TurretEntity && !monster.enemy.isWreck && monster._ai.enemyIsVisible) {
      return false;
    }

    return this.game.time - monster._ai.enemySince >= turretRules.attentionTime;
  }

  override spawn(): void {
    const [mins, maxs] = hull[0];

    this.solid = solid.SOLID_NOT;
    this.movetype = moveType.MOVETYPE_NONE;
    this.takedamage = damage.DAMAGE_YES; // not DAMAGE_AIM, which pulls the shots of players toward it
    this.health = turretRules.health;
    this.view_ofs.setTo(0.0, 0.0, GUN_HEIGHT);
    this.setModel(TurretEntity._model, false); // before the size, which it sets as well
    this.setSize(mins, maxs, false);
    this._becomeSolid();

    this._builtTime = this.game.time;
    this._gunYaw = this.angles[1];

    this._gun = this.engine.SpawnEntity<TurretGunEntity>(TurretGunEntity.classname)?.entity ?? null;
    this._gun?.setOrigin(this._gunPosition);
    this._gun?.point(this._gunPitch, this._gunYaw);

    this.startSound(channel.CHAN_BODY, 'weapons/lock4.wav');
    this._thinkAgain();
  }

  override remove(): void {
    this._payBuilder(); // for nails that hit after the end
    this._gun?.remove();
    super.remove();
  }

  /** What it does ten times a second. */
  thinkActive(): void {
    const { time } = this.game;

    this._thinkAgain();

    if (this.solid === solid.SOLID_NOT) {
      this._becomeSolid();
    } else {
      this._releasePlayer();
    }

    if (time >= this._nextPaymentTime) {
      this._nextPaymentTime = time + PAYMENT_INTERVAL;
      this._payBuilder();
    }

    if (time >= this._nextHeldUpTime) {
      this._nextHeldUpTime = time + HELD_UP_INTERVAL;
      this._provokeHeldUpMonsters();
    }

    if (!this._isReady) {
      if (time - this._builtTime < turretRules.setupTime) {
        return;
      }

      this._isReady = true;
      this.startSound(channel.CHAN_BODY, 'weapons/lock4.wav');
    }

    this._updateTarget();
    this._gun?.spin(time < this._nextShotTime + SPIN_DOWN_TIME);

    if (this.enemy === null) {
      return;
    }

    const aimPoint = this._leadTarget(this.enemy);

    if (this._turnGun(aimPoint) && time >= this._nextShotTime && this._hasClearShot(aimPoint)) {
      // the thinks are a hair early or late: without the half interval every other shot would come one think too late
      this._nextShotTime = time + turretRules.nailInterval - AIM_INTERVAL / 2;
      this._shoot();
    }
  }

  /**
   * Gets in the way of others, unless somebody stands in it, who would be stuck. That is mostly its builder, who has
   * walked on while the order to build was on its way.
   */
  protected _becomeSolid(): void {
    const { solid: occupied } = this.engine.Traceline(this.origin, this.origin, false, this.edict, this.mins, this.maxs);

    if (occupied.start || occupied.all) {
      return;
    }

    this.solid = solid.SOLID_BBOX;
    this.setOrigin(this.origin); // tells the engine
  }

  /**
   * Lets a player out who has appeared inside of it: turrets may stand where players start and where the shop puts them
   * when it closes. `_becomeSolid` closes it behind them.
   */
  protected _releasePlayer(): void {
    // a little smaller, so that it does not open for a player who leans on it
    const margin = new Vector(1.0, 1.0, 1.0);
    const { solid: occupied, entity } = this.engine.Traceline(
      this.origin,
      this.origin,
      false,
      this.edict,
      this.mins.copy().add(margin),
      this.maxs.copy().subtract(margin),
    );

    if (occupied.start && BaseEntity.fromEngine(entity) instanceof PlayerEntity) {
      this.solid = solid.SOLID_NOT;
      this.setOrigin(this.origin); // tells the engine
    }
  }

  protected _thinkAgain(): void {
    // stored in savegames as source text, so it can name nothing but `this`
    this._scheduleThink(this.game.time + AIM_INTERVAL, function (this: TurretEntity): void {
      this.thinkActive();
    }, 'turret-active');
  }

  // Finding a target and aiming at it

  protected _updateTarget(): void {
    if (this.enemy !== null && !TurretEntity._isAttackable(this.enemy)) {
      this._setTarget(null);
    }

    if (this.game.time < this._nextSearchTime) {
      return;
    }

    this._nextSearchTime = this.game.time + SEARCH_INTERVAL;

    if (this.enemy === null || !this._canHit(this.enemy)) {
      this._setTarget(this._findNearestTarget());
    }
  }

  protected _setTarget(target: BaseEntity | null): void {
    this.enemy = target;
    this._targetPosition = null;
    this._targetVelocity = null;
  }

  /** @returns True for a living monster. A zombie on the floor is not solid, and nothing hits it. */
  protected static _isAttackable(entity: BaseEntity): boolean {
    return entity instanceof BaseMonster
      && entity.health > 0
      && entity.solid !== solid.SOLID_NOT
      && entity.takedamage !== damage.DAMAGE_NO;
  }

  protected _findNearestTarget(): BaseEntity | null {
    const gunPosition = this._gunPosition;
    const candidates = this.engine.FindInRadius(gunPosition, turretRules.range)
      .map((edict) => BaseEntity.fromEngine(edict.entity))
      .filter((entity) => entity !== null && TurretEntity._isAttackable(entity)) as BaseEntity[];

    candidates.sort((left, right) => middleOf(left).distanceTo(gunPosition) - middleOf(right).distanceTo(gunPosition));

    return candidates.find((candidate) => this._canHit(candidate)) ?? null;
  }

  /** @returns True when the target is in range, not too far above or below, and nothing of the map is in between. */
  protected _canHit(target: BaseEntity): boolean {
    const gunPosition = this._gunPosition;
    const targetPosition = middleOf(target);
    const direction = targetPosition.copy().subtract(gunPosition);

    if (direction.len() > turretRules.range || Math.abs(pitchOf(direction)) > turretRules.pitchLimit) {
      return false;
    }

    return this.traceline(gunPosition, targetPosition, true).fraction === 1.0;
  }

  /**
   * Looks where the target is, and works out where it will be when a nail gets there.
   * @returns Where to aim.
   */
  protected _leadTarget(target: BaseEntity): Vector {
    const position = middleOf(target);
    const elapsed = this.game.time - this._targetSeenTime;

    if (this._targetPosition !== null && elapsed > 0) {
      const seen = position.copy().subtract(this._targetPosition).multiply(1.0 / elapsed);

      this._targetVelocity = this._targetVelocity === null
        ? seen
        : this._targetVelocity.copy().multiply(1.0 - VELOCITY_SMOOTHING).add(seen.multiply(VELOCITY_SMOOTHING));
    }

    this._targetPosition = position;
    this._targetSeenTime = this.game.time;

    const aimPoint = position.copy();

    if (this._targetVelocity === null) {
      return aimPoint;
    }

    // the nail flies to where the target will be, not to where it is: twice is close enough
    for (let round = 0; round < 2; round++) {
      const flightTime = aimPoint.distanceTo(this._gunPosition) / NAIL_SPEED;
      aimPoint.set(this._targetVelocity).multiply(flightTime).add(position);
    }

    return aimPoint;
  }

  /**
   * Turns the gun toward a point, as far as it gets until the next think.
   * @returns True when it points there now.
   */
  protected _turnGun(aimPoint: Vector): boolean {
    const direction = aimPoint.copy().subtract(this._gunPosition);
    const wantedPitch = pitchOf(direction);
    const wantedYaw = direction.toYaw();
    const reachablePitch = Math.max(-turretRules.pitchLimit, Math.min(turretRules.pitchLimit, wantedPitch));
    const step = turretRules.turnSpeed * AIM_INTERVAL;

    this._gunPitch = turnToward(this._gunPitch, reachablePitch, step);
    this._gunYaw = turnToward(this._gunYaw, wantedYaw, step);
    this._gun?.point(this._gunPitch, this._gunYaw);

    return Math.abs(wantedPitch - this._gunPitch) <= AIM_TOLERANCE
      && Math.abs(wrapAngle(wantedYaw - this._gunYaw)) <= AIM_TOLERANCE;
  }

  /** @returns False when a player or another turret is in the line. */
  protected _hasClearShot(aimPoint: Vector): boolean {
    const hit = BaseEntity.fromEngine(this.traceline(this._gunPosition, aimPoint, false).entity);

    return !(hit instanceof PlayerEntity) && !(hit instanceof TurretEntity);
  }

  protected _shoot(): void {
    // `angleVectors()` counts looking down as positive
    const { forward } = new Vector(-this._gunPitch, this._gunYaw, 0.0).angleVectors();

    this.movedir.set(forward); // where the nail flies

    const nail = this.engine.SpawnEntity<TurretSpike>(TurretSpike.classname, { owner: this })?.entity ?? null;
    console.assert(nail instanceof TurretSpike, 'the nail must spawn');

    if (nail === null) {
      return;
    }

    nail.setOrigin(forward.multiply(MUZZLE_DISTANCE).add(this._gunPosition));

    if (this._gun !== null) {
      this._gun.effects |= effect.EF_MUZZLEFLASH;
      this._gun.startSound(channel.CHAN_WEAPON, 'weapons/spike2.wav');
    }
  }

  /**
   * Turns the monsters it holds up on itself. The navigation mesh does not know of turrets, so without this one in a
   * corridor would be a wall that nothing attacks.
   */
  protected _provokeHeldUpMonsters(): void {
    for (const edict of this.engine.FindInRadius(this.origin, turretRules.heldUpRange)) {
      const monster = BaseEntity.fromEngine(edict.entity);

      if (!(monster instanceof BaseMonster) || !TurretEntity._isAttackable(monster)) {
        continue;
      }

      const seesItsEnemy = monster.enemy !== null && monster._ai.enemyIsVisible;

      // one behind a wall is not held up by this turret
      if (!seesItsEnemy && monster.tracelineToEntity(this, true).fraction === 1.0) {
        monster.provoke(this);
      }
    }
  }

  // Money

  /**
   * Puts the share of the builder aside for damage that was dealt. It is paid once a second.
   * @param points The damage.
   */
  earn(points: number): void {
    if (this.builder !== null) {
      this._unpaidIncome += points * turretRules.incomeShare;
    }
  }

  /** Pays what has come together. The fraction left over waits for the next payment. */
  protected _payBuilder(): void {
    const amount = Math.floor(this._unpaidIncome);

    if (amount <= 0 || !isValid(this.builder)) {
      return;
    }

    this._unpaidIncome -= amount;
    this.builder.updateMoney(amount);
  }

  /** The builder leaves the game: the turret goes on, belongs to nobody and pays nobody. */
  abandon(): void {
    this.builder = null;
    this._unpaidIncome = 0;
  }

  // Repairs

  /**
   * A player hits it with the axe: repairs a bit of it for money, as much as is missing and as the player can pay. Everybody can.
   * @param player Who repairs and pays.
   * @param hitPoint Where the axe hit.
   */
  repair(player: HellwavePlayer, hitPoint: Vector): void {
    if (this.isWreck) {
      return;
    }

    const missing = turretRules.health - this.health;

    if (missing <= 0) {
      player.showHint('This turret needs no repair');
      return;
    }

    const points = Math.min(turretRules.repairPoints, missing, player.money / turretRules.repairPrice);

    if (points <= 0) {
      player.showHint('You have no money to repair it');
      return;
    }

    player.updateMoney(-Math.min(player.money, Math.ceil(points * turretRules.repairPrice)));
    this.health += points;

    if (this.health >= turretRules.health / 2) {
      this._hasWarned = false;
    }

    this.startSound(channel.CHAN_BODY, 'weapons/tink1.wav');
    this.engine.StartParticles(hitPoint, new Vector(0.0, 0.0, REPAIR_SPARKS_SPEED), REPAIR_SPARKS_COLOR, REPAIR_SPARKS);
  }

  // The end

  /** The builder takes it away. */
  sell(): void {
    this.builder?.updateMoney(this.saleValue);
    this._gun?.remove();
    this._gun = null;
    this.unsetModel();
    this.engine.SpawnEntity(TeleportEffectEntity.classname, { origin: this.origin.copy() });
    this._becomeWreck();
  }

  thinkPain(_attackerEntity: BaseEntity, _damagePoints: number): void {
    if (this._hasWarned || this.health >= turretRules.health / 2) {
      return;
    }

    this._hasWarned = true;
    this.builder?.showMessage('Your turret is badly damaged!');
  }

  thinkDie(_attackerEntity: BaseEntity): void {
    this.builder?.showMessage('Your turret was destroyed!');
    this.engine.BroadcastClientEvent(EventDelivery.effect, clientEvent.EMIT_EXPLOSION, this.origin); // hurts nobody

    this._gun?.point(WRECK_PITCH, this._gunYaw);
    this._gun?.spin(false);

    this._becomeWreck();
  }

  /**
   * Ends it, but keeps the entity for a while. A monster goes back to the player it was after when it sees that its enemy
   * is dead. If the entity were gone at once, it could stand still for good, and the round would not end.
   */
  protected _becomeWreck(): void {
    this.health = 0;
    this.solid = solid.SOLID_NOT;
    this.takedamage = damage.DAMAGE_NO;
    this._setTarget(null);
    this._payBuilder();

    this.resetThinking();
    this._scheduleThink(this.game.time + turretRules.wreckTime, function (this: TurretEntity): void {
      this.remove();
    }, 'turret-removal', true);
  }
}
