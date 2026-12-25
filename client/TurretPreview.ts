import type { ClientEdict, ClientEngineAPI } from '../../../shared/GameInterfaces.ts';
import type { ClientGameAPI } from './ClientAPI.ts';

import Vector from '../../../shared/Vector.ts';

import { effect, intermissionMode, TURRET_COMMAND, turretOrder, turretPreview } from '../Defs.ts';
import { TurretEntity } from '../entity/Turret.ts';
import { drawPlatedText } from './drawPlatedText.ts';
import { findTurretPlace, type PlacementTrace, type PlayerPose, poseToArguments } from '../helper/TurretPlacement.ts';

/** An entity this client owns. Those of the server are read-only (`ClientEdict`). */
type OwnClientEdict = ReturnType<ClientEngineAPI['SpawnClientEntity']>;

/** A line about what letting the key go would do. */
export interface TurretCaption {
  readonly text: string;
  readonly color: Vector;
}

/** Looking up by more than this many degrees puts the turret away: letting go then does nothing. */
const PUT_AWAY_PITCH = 45;

/** How much of the ghost is seen, by what the server says about its place. */
const GHOST_ALPHA_FREE = 0.6;
const GHOST_ALPHA_UNANSWERED = 0.35;
const GHOST_ALPHA_BLOCKED = 0.5;

const COLOR_GOOD = new Vector(0.5, 1.0, 0.5);
const COLOR_BAD = new Vector(1.0, 0.4, 0.4);

const TEXT_SCALE = 2;
/** How far the text is below the middle of the screen, clear of the crosshair. */
const TEXT_OFFSET = 48;

/**
 * The turret as it would stand, shown while the turret key is held (`+hw_turret`). Letting go builds it, or sells the
 * player's own turret when the player aims at one.
 *
 * Where it stands is worked out here, with the function the server builds with, so it follows the view without a delay.
 * Whether it may stand there is said by the server (`turret_preview`), which knows the spawn points, the shop and what
 * the others have built, and which checks again when the key is let go. The order to build says where the player stood and
 * looked when the ghost was drawn, because the player on the server is not there yet or has gone on by then.
 */
export default class TurretPreview {
  /** The preview of the running game: the commands are registered once per page, a game lasts for one map. */
  static #active: TurretPreview | null = null;

  readonly #game: ClientGameAPI;
  readonly #engine: ClientEngineAPI;

  #isRunning = false;

  /** The see-through turret, on this client only. */
  #ghost: OwnClientEdict | null = null;

  /** Where the player stood and looked when the ghost was last placed, `null` before that. */
  #pose: PlayerPose | null = null;

  /** Where the turret would stand, `null` where the map has no room for it. */
  #place: Vector | null = null;

  constructor(game: ClientGameAPI, engine: ClientEngineAPI) {
    this.#game = game;
    this.#engine = engine;
  }

  /** Makes this the preview the key works on. */
  activate(): void {
    TurretPreview.#active = this;
  }

  /** The map ends. */
  dispose(): void {
    this.#isRunning = false;
    this.#removeGhost();

    if (TurretPreview.#active === this) {
      TurretPreview.#active = null;
    }
  }

  /** The key goes down. */
  start(): void {
    if (this.#isRunning || !this.#isPossible()) {
      return;
    }

    this.#isRunning = true;
    this.#engine.SendCommand(TURRET_COMMAND, turretOrder.preview);
  }

  /**
   * The key is let go. The engine can say so twice for one key (`x` and `X`), and also while a menu is open.
   */
  finish(): void {
    if (!this.#isRunning) {
      return;
    }

    this.#stop(this.#isPossible() && !this.#isPutAway() ? this.#getWantedOrder() : turretOrder.stop);
  }

  /**
   * Puts the ghost where the turret would stand. To be called every frame once the player's place for it is known, so
   * from `updateRefDef`: earlier in the frame it would trail the view.
   */
  update(): void {
    if (this.#isRunning && !this.#isPossible()) {
      this.#stop(turretOrder.stop);
    }

    if (!this.#isRunning) {
      return;
    }

    this.#pose = this.#getPose();
    this.#place = this.#findPlace(this.#pose);
    this.#updateGhost();
  }

  /** @returns The line about a sale while the player aims at a turret of their own, `null` otherwise. */
  get saleCaption(): TurretCaption | null {
    const outlook = this.#getOutlook();

    return outlook === turretPreview.sale || outlook === turretPreview.saleBlocked ? this.#getCaption() : null;
  }

  /** Writes what letting go would do below the crosshair, on a plate: the line has the color of the ghost it lies on. */
  draw(): void {
    const caption = this.#getCaption();

    if (caption !== null) {
      const { width, height } = this.#engine.Screen;

      drawPlatedText(this.#engine, width / 2, height / 2 + TEXT_OFFSET, caption.text, TEXT_SCALE, caption.color);
    }
  }

  /** @returns What letting go would do, `null` when there is nothing to say. */
  #getCaption(): TurretCaption | null {
    if (!this.#isRunning || this.#isPutAway()) {
      return null;
    }

    const outlook = this.#getOutlook();

    if (outlook === turretPreview.none) {
      return null;
    }

    const isGood = outlook === turretPreview.free || outlook === turretPreview.sale;

    return { text: this.#game.clientdata.turret_preview_text, color: isGood ? COLOR_GOOD : COLOR_BAD };
  }

  /** @returns False when nobody can build now: a menu is open, the player is dead or watches, or the map is over. */
  #isPossible(): boolean {
    const { health, spectating } = this.#game.clientdata;

    return health > 0
      && !spectating
      && !this.#engine.Menu.IsOpen()
      && this.#engine.Session.intermission === intermissionMode.NONE;
  }

  #isPutAway(): boolean {
    return this.#engine.View.angles[0] < -PUT_AWAY_PITCH; // up is negative
  }

  /**
   * @returns What the server says, `none` as long as it has not answered, and also when it calls a place free that the
   * player has turned away from since.
   */
  #getOutlook(): turretPreview {
    const { turret_preview: answer } = this.#game.clientdata;

    return answer === turretPreview.free && this.#place === null ? turretPreview.none : answer;
  }

  /** @returns The order that does what the screen shows. */
  #getWantedOrder(): turretOrder {
    switch (this.#getOutlook()) {
      case turretPreview.free:
        return turretOrder.build;

      case turretPreview.sale:
      case turretPreview.saleBlocked:
        return turretOrder.sell;

      case turretPreview.blocked:
        return turretOrder.stop;

      case turretPreview.none:
      default:
        return turretOrder.use;
    }
  }

  #stop(order: turretOrder): void {
    const pose = this.#pose ?? this.#getPose(); // a tap is over before a ghost was drawn

    this.#isRunning = false;
    this.#pose = null;
    this.#place = null;
    this.#removeGhost();

    if (order === turretOrder.stop || pose === null) {
      this.#engine.SendCommand(TURRET_COMMAND, turretOrder.stop);
      return;
    }

    this.#engine.SendCommand(TURRET_COMMAND, order, ...poseToArguments(pose));
  }

  /** @returns Where the player is drawn and looks, `null` when the player is not on the map yet. */
  #getPose(): PlayerPose | null {
    const [player = null] = this.#engine.IterateEntities((entity: ClientEdict): boolean => entity.num === this.#engine.View.entityNum);

    if (player === null || player.origin.isInfinite()) {
      return null;
    }

    return { origin: player.origin.copy(), angles: this.#engine.View.angles.copy() };
  }

  #findPlace(pose: PlayerPose | null): Vector | null {
    if (pose === null) {
      return null;
    }

    return findTurretPlace(
      pose,
      (start: Vector, end: Vector): PlacementTrace => this.#engine.Traceline(start, end),
    ).origin;
  }

  #updateGhost(): void {
    const alpha = this.#getGhostAlpha();

    if (this.#pose === null || this.#place === null || alpha === 0.0) {
      if (this.#ghost !== null) {
        this.#ghost.alpha = 0.0;
      }

      return;
    }

    const { free, blocked } = TurretEntity.ghostModels;
    const model = this.#engine.FindModel(this.#getOutlook() === turretPreview.blocked ? blocked : free);

    if (model === null) {
      return; // it has not loaded yet
    }

    this.#ghost ??= this.#createGhost();
    this.#ghost.model = model;
    this.#ghost.alpha = alpha;
    this.#ghost.angles.setTo(0.0, this.#pose.angles[1], 0.0);
    this.#ghost.setOrigin(this.#place);
  }

  #getGhostAlpha(): number {
    if (this.#isPutAway()) {
      return 0.0;
    }

    switch (this.#getOutlook()) {
      case turretPreview.free:
        return GHOST_ALPHA_FREE;

      case turretPreview.blocked:
        return GHOST_ALPHA_BLOCKED;

      case turretPreview.sale:
      case turretPreview.saleBlocked:
        return 0.0;

      case turretPreview.none:
      default:
        return GHOST_ALPHA_UNANSWERED;
    }
  }

  #createGhost(): OwnClientEdict {
    const ghost = this.#engine.SpawnClientEntity('hellwave_turret_ghost', { persistent: false });

    ghost.effects = effect.EF_FULLBRIGHT; // to be seen in the dark as well
    ghost.spawn();

    return ghost;
  }

  #removeGhost(): void {
    this.#ghost?.markFree();
    this.#ghost = null;
  }

  static Init(engineAPI: ClientEngineAPI): void {
    engineAPI.RegisterCommand('+hw_turret', (): void => {
      TurretPreview.#active?.start();
    });
    engineAPI.RegisterCommand('-hw_turret', (): void => {
      TurretPreview.#active?.finish();
    });
  }

  static Shutdown(engineAPI: ClientEngineAPI): void {
    engineAPI.UnregisterCommand('+hw_turret');
    engineAPI.UnregisterCommand('-hw_turret');
  }
}
