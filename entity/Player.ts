import type { ServerGameAPI } from '../GameAPI.ts';
import type { ServerEngineAPI } from '../../../shared/GameInterfaces.ts';

import Vector from '../../../shared/Vector.ts';

import { serializableObject, serializable } from '../../id1/helper/MiscHelpers.ts';
import { type BaseItemEntity, HealthItemEntity, HeavyArmorEntity, WeaponGrenadeLauncher, WeaponNailgun, WeaponRocketLauncher, WeaponSuperNailgun, WeaponSuperShotgun, WeaponThunderbolt } from '../../id1/entity/Items.ts';
import { PlayerEntity } from '../../id1/entity/Player.ts';
import { Backpack, type BackpackPickup, type WeaponConfigKey } from '../../id1/entity/Weapons.ts';
import type BaseEntity from '../../id1/entity/BaseEntity.ts';

import { channel, clientEvent, dead, flags, formatMoney, fromBuyImpulse, items, moveType, solid, TURRET_IMPULSE, turretOrder, turretPreview } from '../Defs.ts';
import TurretConstruction from '../helper/TurretConstruction.ts';
import { parsePose, type PlayerPose } from '../helper/TurretPlacement.ts';
import { phases } from '../Phases.ts';
import KillStreaks from '../helper/KillStreaks.ts';

import { AXE_HOLSTER_TAG, AXE_TAG, GUN_TAG, HeldWeaponEntity } from './HeldWeapons.ts';
import { HellwaveBackpackEntity } from './Items.ts';

export type BuyMenuItemId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

interface BuyMenuBackpack {
  readonly items?: number;
  readonly ammo_shells?: number;
  readonly ammo_nails?: number;
  readonly ammo_rockets?: number;
  readonly ammo_cells?: number;
}

interface BuyMenuEntityClass {
  readonly classname: string;
}

type AmmoSlot = 'ammo_shells' | 'ammo_nails' | 'ammo_rockets' | 'ammo_cells';

/**
 * The part of the player's state that decides whether an item can be bought. The server passes the player itself, the
 * client's buy menu passes its `clientdata`, so both come to the same answer without a round trip.
 */
export interface BuyMenuAvailabilityContext extends Readonly<Record<AmmoSlot, number>> {
  /** The item flags, for the weapons owned. */
  readonly items: number;
  readonly health: number;
  readonly armorvalue: number;
}

/** One item of the buy menu: what it costs, how the menu shows it, and what the server hands out for it. */
export interface BuyMenuItem {
  readonly cost: number;
  readonly label: string;

  /** What a purchase brings in total, the picked up entity and the backpack together, to a player with room for it. */
  readonly grants: string;

  /** The model that stands for the item in the menu. Every client has it precached. */
  readonly model: string;

  /** The skin of that model, 0 when missing. */
  readonly skin?: number;

  /** The item flag that says the player owns it, missing for what is no weapon. */
  readonly weapon?: items;

  /** An entity the player picks up on the spot. */
  readonly entityClass?: BuyMenuEntityClass;
  readonly spawnflags?: number;

  /** What the player gets on top of the entity. */
  readonly backpack?: BuyMenuBackpack;

  /**
   * Whether a purchase would bring the player anything, whatever it costs. This has to be false whenever the entity and
   * the backpack have nothing to add: nobody pays for nothing.
   * @returns False when the player cannot carry more of the item.
   */
  available(this: void, context: BuyMenuAvailabilityContext): boolean;
}

/**
 * The rule for every weapon: it can be bought while the player does not own it or has room for its ammo.
 * @param weapon The item flag of the weapon.
 * @param ammoSlot The ammo that comes with it.
 * @returns The item's `weapon` and `available()`.
 */
function weaponRules(weapon: items, ammoSlot: AmmoSlot): Required<Pick<BuyMenuItem, 'weapon' | 'available'>> {
  return {
    weapon,
    available: (context: BuyMenuAvailabilityContext): boolean => (context.items & weapon) === 0
      || context[ammoSlot] < HellwavePlayer._backpackLimits[ammoSlot],
  };
}

export const buyMenuItems: Readonly<Record<BuyMenuItemId, BuyMenuItem>> = {
  1: {
    cost: 100,
    label: 'Heavy Armor',
    grants: '200 armor',
    model: 'progs/armor.mdl',
    skin: 2,
    entityClass: HeavyArmorEntity,
    available: (context: BuyMenuAvailabilityContext): boolean => context.armorvalue < 200,
  },

  2: {
    cost: 200,
    label: 'Shotgun',
    grants: '20 shells',
    model: 'progs/g_shot1.mdl',
    backpack: { items: items.IT_SHOTGUN | items.IT_SHELLS, ammo_shells: 20 },
    ...weaponRules(items.IT_SHOTGUN, 'ammo_shells'),
  },

  3: {
    cost: 1000,
    label: 'Super Shotgun',
    grants: '55 shells',
    model: 'progs/g_shot.mdl',
    entityClass: WeaponSuperShotgun,
    backpack: { items: items.IT_SHOTGUN | items.IT_SHELLS, ammo_shells: 50 },
    ...weaponRules(items.IT_SUPER_SHOTGUN, 'ammo_shells'),
  },

  4: {
    cost: 1000,
    label: 'Nailgun',
    grants: '130 nails',
    model: 'progs/g_nail.mdl',
    entityClass: WeaponNailgun,
    backpack: { items: items.IT_NAILS, ammo_nails: 100 },
    ...weaponRules(items.IT_NAILGUN, 'ammo_nails'),
  },

  5: {
    cost: 3000,
    label: 'Super Nailgun',
    grants: '230 nails',
    model: 'progs/g_nail2.mdl',
    entityClass: WeaponSuperNailgun,
    backpack: { items: items.IT_NAILS, ammo_nails: 200 },
    ...weaponRules(items.IT_SUPER_NAILGUN, 'ammo_nails'),
  },

  6: {
    cost: 5000,
    label: 'Grenade Launcher',
    grants: '5 rockets',
    model: 'progs/g_rock.mdl',
    entityClass: WeaponGrenadeLauncher,
    ...weaponRules(items.IT_GRENADE_LAUNCHER, 'ammo_rockets'),
  },

  7: {
    cost: 5000,
    label: 'Rocket Launcher',
    grants: '5 rockets',
    model: 'progs/g_rock2.mdl',
    entityClass: WeaponRocketLauncher,
    ...weaponRules(items.IT_ROCKET_LAUNCHER, 'ammo_rockets'),
  },

  8: {
    cost: 8000,
    label: 'Thunderbolt',
    grants: '315 cells',
    model: 'progs/g_light.mdl',
    entityClass: WeaponThunderbolt,
    backpack: { items: items.IT_CELLS, ammo_cells: 300 },
    ...weaponRules(items.IT_LIGHTNING, 'ammo_cells'),
  },

  9: {
    cost: 1000,
    label: 'Megahealth',
    grants: '100 health',
    model: 'maps/b_bh100.bsp',
    entityClass: HealthItemEntity,
    spawnflags: HealthItemEntity.H_MEGA,
    available: (context: BuyMenuAvailabilityContext): boolean => context.health < 250,
  },
};

/** Seconds between two lines of `showHint`. */
const HINT_INTERVAL = 1.0;

/** Seconds between two answers to a client that shows where a turret would go. */
const TURRET_PREVIEW_INTERVAL = 0.1;

@serializableObject
export class HellwaveBackpack extends Backpack {
  @serializable money = 0;
}

@serializableObject
export default class HellwavePlayer extends PlayerEntity {
  @serializable money = 0;

  /**
   * -1: not allowed, 0: outside, 1: inside zone. Menu open/closed is purely client-side UI
   * state -- the server only cares whether the player is physically in a buyzone when a
   * purchase impulse actually lands.
   */
  @serializable buyzone: -1 | 0 | 1 = 0;

  @serializable buyzone_time = 0;
  @serializable spectating = false;

  /** The kills of the current streak. It is over once `streak_ending_time` has passed, the count stays until the next kill. */
  @serializable streak_kills = 0;

  /** What the current streak has brought so far on top of the flat reward of its kills. */
  @serializable streak_bonus = 0;

  /** The last moment (game time) at which another kill still continues the streak. */
  @serializable streak_ending_time = 0;

  /** `streak_kills` when the streak was last announced, `null` while there is nothing new to announce. Not saved: it lasts one frame. */
  protected _announcedStreakKills: number | null = null;

  /** The gun other players see in this player's hand, or on the back while the axe is out. */
  @serializable protected _heldGun: HeldWeaponEntity | null = null;

  /** The axe: in the hand while it is the weapon in use, in its holster on the back while a gun is. */
  @serializable protected _heldAxe: HeldWeaponEntity | null = null;

  /** The last weapon that was not the axe: the gun the model keeps on the back. */
  @serializable protected _lastGun: WeaponConfigKey | 0 = 0;

  /** What the turret key would do, for the client that shows it while the key is held. Not saved: no key is held after loading. */
  turret_preview: turretPreview = turretPreview.none;

  /** The line that goes with `turret_preview`: the price, what a sale pays, or why nothing can be built. */
  turret_preview_text = '';

  /** When `turret_preview` is worked out again, `null` while the key is not held. */
  protected _nextTurretPreviewTime: number | null = null;

  /** When `showHint` shows a line again. */
  protected _nextHintTime = 0;

  /** What the client asked for with the turret key and is not done yet, `null` for nothing. */
  protected _turretRequest: { readonly order: turretOrder; readonly pose: PlayerPose } | null = null;

  static override _modelPlayer = 'progs/player.iqm';

  static override clientEntityFields = [
    ...PlayerEntity.clientEntityFields,
    'money',
    'health',
    'spectating',
  ];

  static override clientdataFields = [
    ...PlayerEntity.clientdataFields,
    'buyzone',
    'spectating',
    'turret_preview',
    'turret_preview_text',
  ];

  static override _backpackLimits = {
    ...PlayerEntity._backpackLimits,
    ammo_shells: 500,
    ammo_nails: 500,
    ammo_rockets: 200,
    ammo_cells: 600,
  };

  static override _precache(engineAPI: ServerEngineAPI): void {
    super._precache(engineAPI);

    for (const model of HeldWeaponEntity.models) {
      engineAPI.PrecacheModel(model);
    }
  }

  override setWeapon(weapon: WeaponConfigKey | 0 = this.weapon): void {
    super.setWeapon(weapon);

    if (this.weapon !== 0 && this.weapon !== items.IT_AXE) {
      this._lastGun = this.weapon;
    }

    this._syncHeldWeapons();
  }

  /**
   * Makes the weapons the player carries match the weapon in use: the last gun always, in the hand or, while the axe is out, on the back
   * (the animation takes care of that), and the axe always, in the hand or, while a gun is out, in its holster on the back. Nothing is carried by a player who is dead, spectating or invisible (the eyes model has no tags). Cheap and idempotent, so
   * it can run whenever something about the player changed, and every frame.
   */
  protected _syncHeldWeapons(): void {
    if (this.edict === null) {
      return;
    }

    const carrying = !this.spectating && this.deadflag === dead.DEAD_NO && (this.items & items.IT_INVISIBILITY) === 0;
    const gunModel = carrying ? HeldWeaponEntity.modelOf(this._lastGun) : null;
    const axeModel = carrying ? HeldWeaponEntity.modelOf(items.IT_AXE) : null;

    this._heldGun = HeldWeaponEntity.update(this as BaseEntity, this._heldGun, gunModel, GUN_TAG);
    this._heldAxe = HeldWeaponEntity.update(this as BaseEntity, this._heldAxe, axeModel, this.weapon === items.IT_AXE ? AXE_TAG : AXE_HOLSTER_TAG);
  }

  override thinkDie(attackerEntity: BaseEntity): void {
    super.thinkDie(attackerEntity);

    this._syncHeldWeapons(); // a corpse, and a pile of gibs, hold nothing
  }

  protected override _respawn(): void {
    switch ((this.game as ServerGameAPI).manager.phase) {
      case phases.quiet:
        super._respawn();
        break;

      case phases.normal:
      case phases.action:
        this._spectate();
        break;

      case phases.gameover:
        // trigger next map?
        break;
    }
  }

  protected override _applySpawnParameters(): void {
    // always make sure players start from zero
    this._freshSpawnParameters();
  }

  protected override _freshSpawnParameters(): void {
    this.items = items.IT_AXE;
    this.health = 100;
    this.armorvalue = 0;
    this.ammo_shells = 0;
    this.ammo_nails = 0;
    this.ammo_rockets = 0;
    this.ammo_cells = 0;
    this.weapon = items.IT_AXE;
    this.armortype = 0;
    this.money = 1000;
  }

  /** @returns Whether the player is in the fight. One who has died is out of it, also before they become a spectator. */
  get isPlaying(): boolean {
    return this.health > 0 && !this.spectating;
  }

  protected _spectate(): void {
    const origin = this.origin.copy();
    const angles = this.angles.copy();
    this.clear();
    this.setOrigin(origin);
    this.angles.set(angles);

    this.flags |= flags.FL_FLY | flags.FL_NOTARGET;
    this.movetype = moveType.MOVETYPE_NOCLIP;
    this.solid = solid.SOLID_NOT;
    this.unsetModel(false);

    this.weapon = 0;
    this.spectating = true;
    this._syncHeldWeapons();
  }

  protected _unspectate(): void {
    this.flags &= ~(flags.FL_FLY | flags.FL_NOTARGET);

    this.clear();

    this.spectating = false;
    this._syncHeldWeapons();
  }

  protected override _dropBackpack(): void {
    const moneyToDrop = Math.min(1000, this.money); // money capped to 1000 per backpack

    const spawnedBackpack = this.engine.SpawnEntity(HellwaveBackpackEntity.classname, {
      origin: this.origin.copy().subtract(new Vector(0.0, 0.0, 24.0)),
      items: this.items & (items.IT_LIGHTNING | items.IT_SUPER_NAILGUN | items.IT_NAILGUN | items.IT_ROCKET_LAUNCHER | items.IT_GRENADE_LAUNCHER | items.IT_SUPER_SHOTGUN | items.IT_SHOTGUN),
      ammo_cells: this.ammo_cells,
      ammo_nails: this.ammo_nails,
      ammo_rockets: this.ammo_rockets,
      ammo_shells: this.ammo_shells,
      money: moneyToDrop,
      regeneration_time: 0, // do not regenerate
      remove_after: 120, // remove after 120s
    });

    if (spawnedBackpack === null) {
      throw new TypeError('Expected HellwaveBackpackEntity spawn result');
    }

    const backpack = spawnedBackpack.entity! as HellwaveBackpackEntity;

    this.ammo_cells = 0;
    this.ammo_nails = 0;
    this.ammo_rockets = 0;
    this.ammo_shells = 0;
    this.items &= ~this.weapon | items.IT_AXE;

    this.updateMoney(-moneyToDrop);

    // toss it around
    backpack.toss();
  }

  protected _dropMoney(): void {
    if (this.money < 100) {
      return; // not enough money to drop
    }

    const { forward } = this.angles.angleVectors();

    const origin = this.origin.copy().subtract(new Vector(0.0, 0.0, 24.0)).add(forward.multiply(64.0));

    const trace = this.traceline(this.origin, origin, false);

    if (trace.fraction < 1.0) {
      origin.set(trace.point);
      origin.add(trace.plane.normal.copy().multiply(4.0));
    }

    const spawnedBackpack = this.engine.SpawnEntity(HellwaveBackpackEntity.classname, {
      origin,
      angles: this.angles.copy(),
      money: 100,
      regeneration_time: 0, // do not regenerate
      remove_after: 120, // remove after 120s
      pain_finished: this.game.time + 0.5, // make it untouchable for a split second
    });

    if (spawnedBackpack === null) {
      throw new TypeError('Expected HellwaveBackpackEntity spawn result');
    }

    const backpack = spawnedBackpack.entity! as HellwaveBackpackEntity;

    this.updateMoney(-backpack.money);
  }

  override applyBackpack(backpack: BackpackPickup): boolean {
    let backpackUsed = super.applyBackpack(backpack);

    if (backpack instanceof HellwaveBackpackEntity && backpack.money > 0) {
      this.updateMoney(backpack.money);
      backpackUsed = true;
    }

    return backpackUsed;
  }

  override connected(): void {
    super.connected();

    this.money = 1000;
    this.endStreak();
  }

  override disconnected(): void {
    TurretConstruction.abandonTurretsOf(this);

    this._heldGun?.remove();
    this._heldAxe?.remove();
    this._heldGun = null;
    this._heldAxe = null;

    if (!this.spectating) {
      super.disconnected();
      return;
    }

    this.engine.BroadcastPrint(`${this.netname} left the game.\n`);
  }

  override putPlayerInServer(): void {
    const manager = (this.game as ServerGameAPI).manager;

    // update client on stats
    this.game.stats.sendToPlayer(this);
    this.updateMoney();

    const shouldSpectate = manager.phase !== phases.quiet && manager.phase !== phases.waiting;

    if (shouldSpectate) {
      this._spectate();
    } else {
      this._unspectate();
    }

    // select spawn spot
    const spot = shouldSpectate ? this._intermissionFindSpot() : this._selectSpawnPoint();
    this.origin = spot.origin.copy().add(new Vector(0.0, 0.0, 1.0));
    this.angles = spot.angles.copy();
    this.angles[2] = 0; // do not apply roll
    this.setOrigin(this.origin);
  }

  protected override _handleImpulseCommands(): void {
    switch (this.impulse) {
      case 20:
        this._dropMoney();
        this.impulse = 0;
        break;

      case 101: // money cheat
        if (this._canUseCheats()) {
          this.updateMoney(10000);
        }
        this.impulse = 0;
        break;
    }

    super._handleImpulseCommands();
  }

  /**
   * Shows a line of text on the player's screen for a few seconds. Never use `BUY_MESSAGE` for something that is not the answer to
   * a purchase: the purchase queue of the client counts those.
   */
  showMessage(message: string): void {
    this.dispatchEvent(clientEvent.HUD_MESSAGE, message, new Vector(1.0, 1.0, 1.0), 3.0);
  }

  /**
   * Shows a line about something the player does over and over, such as hitting a turret with the axe: at most one in a second.
   */
  showHint(message: string): void {
    if (this.game.time < this._nextHintTime) {
      return;
    }

    this._nextHintTime = this.game.time + HINT_INTERVAL;
    this.showMessage(message);
  }

  /**
   * The client says what the turret key wants (`TURRET_COMMAND`).
   * @param args A `turretOrder`, and the pose for those that need one.
   * @returns False when it makes no sense.
   */
  receiveTurretOrder([order, ...pose]: readonly string[]): boolean {
    switch (order as turretOrder) {
      case turretOrder.preview:
        this._nextTurretPreviewTime = this.game.time;
        return true;

      case turretOrder.stop:
        this._endTurretPreview();
        return true;

      case turretOrder.build:
      case turretOrder.sell:
      case turretOrder.use:
        return this._requestTurret(order as turretOrder, parsePose(pose));

      default:
        return false;
    }
  }

  /**
   * Keeps an order until the player has moved: it is read before the movement it was sent with.
   * @returns False when there is no pose to it.
   */
  protected _requestTurret(order: turretOrder, pose: PlayerPose | null): boolean {
    if (pose === null) {
      return false;
    }

    this._endTurretPreview();
    this._turretRequest = { order, pose };

    return true;
  }

  protected _handleTurretRequest(): void {
    if (this.impulse === TURRET_IMPULSE) {
      this.impulse = 0;
      this._requestTurret(turretOrder.use, TurretConstruction.poseOf(this));
    }

    const request = this._turretRequest;
    this._turretRequest = null;

    if (request !== null && this.game.intermission_running === 0) {
      TurretConstruction.carryOut(this, request.order, request.pose);
    }
  }

  /** Tells the client what the turret key would do, ten times a second while it is held. */
  protected _updateTurretPreview(): void {
    if (this._nextTurretPreviewTime === null || this.game.time < this._nextTurretPreviewTime) {
      return;
    }

    if (this.game.intermission_running !== 0) {
      this._endTurretPreview();
      return;
    }

    const { preview, text } = TurretConstruction.foresee(this);

    this._nextTurretPreviewTime = this.game.time + TURRET_PREVIEW_INTERVAL;
    this.turret_preview = preview;
    this.turret_preview_text = text;
  }

  protected _endTurretPreview(): void {
    this._nextTurretPreviewTime = null;
    this.turret_preview = turretPreview.none;
    this.turret_preview_text = '';
  }

  protected override _weaponFrame(): void {
    if (this.spectating) {
      return; // no weapon handling while spectating
    }

    // Ahead of everything a shot holds up: other impulses wait for `attack_finished`, which a nailgun keeps pushing
    // ahead for as long as it fires, and the next purchase would overwrite the one waiting.
    this._handlePurchaseImpulse();

    super._weaponFrame();
  }

  protected _handlePurchaseImpulse(): void {
    const buyItemId = fromBuyImpulse(this.impulse);

    if (buyItemId === null) {
      return;
    }

    this.impulse = 0;
    this._buyMenuPurchase(buyItemId as BuyMenuItemId);
  }

  /**
   * Sells an item to the player, or says why not. Every call answers with exactly one `BUY_MESSAGE`: the client's
   * `PurchaseQueue` sends the next purchase when it arrives.
   */
  protected _buyMenuPurchase(item: BuyMenuItemId): void {
    if (this.buyzone !== 1) {
      this.dispatchEvent(clientEvent.BUY_MESSAGE, 'you are not in a buyzone!', null);
      return;
    }

    const menuItem = buyMenuItems[item];

    if (!menuItem) {
      this.dispatchEvent(clientEvent.BUY_MESSAGE, `invalid buy menu item ${item}!`, null);
      return;
    }

    if (!menuItem.available(this)) {
      this.dispatchEvent(clientEvent.BUY_MESSAGE, `you can't carry more ${menuItem.label}`, null);
      return;
    }

    if (this.money < menuItem.cost) {
      this.dispatchEvent(clientEvent.BUY_MESSAGE, `you need ${formatMoney(menuItem.cost)} to buy that!`, null);
      return;
    }

    // take the money
    this.updateMoney(-menuItem.cost);
    this.dispatchEvent(clientEvent.BUY_MESSAGE, `bought ${menuItem.label}!`, item);

    // Picked up right here and before the backpack: left lying, a player next to this one could take it, and with the
    // ammo already full from the backpack nobody would.
    if (menuItem.entityClass) {
      const edict = this.engine.SpawnEntity<BaseItemEntity>(menuItem.entityClass.classname, {
        origin: this.origin.copy().add(this.view_ofs),
        angles: this.angles.copy(),
        spawnflags: menuItem.spawnflags ?? 0,
      });

      console.assert(edict !== null, 'the bought item must spawn');
      edict?.entity.touch(this as BaseEntity);
    }

    // apply backpack
    if (menuItem.backpack) {
      if (this.applyBackpack(Object.assign(new HellwaveBackpack(), menuItem.backpack))) {
        this.startSound(channel.CHAN_WEAPON, 'weapons/lock4.wav');
      }
    }
  }

  /**
   * Pays the player for a monster: `KillStreaks.KILL_REWARD`, and the bonus when the kill continues a streak. Whoever is dead or
   * spectating by the time their grenade goes off gets the flat reward only. Announces nothing, see `announceStreak()`.
   */
  rewardMonsterKill(): void {
    const { time, streaktime } = this.game as ServerGameAPI;

    if (streaktime <= 0 || this.spectating || this.health <= 0) {
      this.updateMoney(KillStreaks.KILL_REWARD);
      return;
    }

    if (time > this.streak_ending_time) {
      this.endStreak();
    }

    this._announcedStreakKills ??= this.streak_kills;
    this.streak_kills += 1;
    this.streak_ending_time = time + streaktime;

    const bonus = KillStreaks.bonusOfKill(this.streak_kills);

    this.streak_bonus += bonus;
    this.updateMoney(KillStreaks.KILL_REWARD + bonus);
  }

  /** The next kill starts a new streak. The bonus paid so far stays with the player. */
  endStreak(): void {
    this.streak_kills = 0;
    this.streak_bonus = 0;
    this.streak_ending_time = 0;
    this._announcedStreakKills = null;
  }

  /**
   * Tells the client about all kills its streak has gained since the last call, in one `KILL_STREAK`. Called once per server frame,
   * so that a blast counts as one step.
   * @returns The name of the streak when the teammates should hear of it too, `null` otherwise.
   */
  announceStreak(): string | null {
    const killsBefore = this._announcedStreakKills;
    this._announcedStreakKills = null;

    const name = KillStreaks.nameOf(this.streak_kills);

    if (killsBefore === null || name === null) {
      return null;
    }

    this.dispatchEvent(clientEvent.KILL_STREAK, this.streak_kills, this.streak_bonus, this.streak_ending_time);

    return KillStreaks.becameBig(killsBefore, this.streak_kills) ? name : null;
  }

  updateMoney(difference = 0): void {
    this.money += difference;
    this.dispatchEvent(clientEvent.MONEY_UPDATE, this.money);
  }

  override playerPostThink(): void {
    // Ahead of the weapons for the same reason as a purchase, and ahead of everything because the dead get an answer too.
    this._handleTurretRequest();
    this._updateTurretPreview();

    super.playerPostThink();

    this._syncHeldWeapons();

    if ((this.game as ServerGameAPI).manager.phase !== phases.quiet) {
      this.buyzone = -1;
      return;
    }

    // reset buyzone state once left the zone
    // TODO: double check for what game phase we are in
    if ((this.game.time - this.buyzone_time) > 0.1) {
      this.buyzone = 0;
    } else if (this.buyzone === 0) {
      this.buyzone = 1; // inside the zone
    }
  }
}
