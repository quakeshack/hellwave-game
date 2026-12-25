import { ClientEdict } from '../../../../engine/client/ClientEntities.ts';
import type { PlacementTrace } from '../../helper/TurretPlacement.ts';
import Vector from '../../../../shared/Vector.ts';
import type { MockClientEngine } from '../../../id1/test/client/fixtures.ts';

/** The see-through turret as a test sees it. */
export interface GhostStub {
  alpha: number;
  /** What it looks like. */
  model: { readonly name: string } | null;
  readonly origin: Vector;
  readonly angles: Vector;
  /** Whether it was given back to the engine. */
  isFree: boolean;
}

/** What {@link addTurretPreviewEngine} added to an engine. */
export interface TurretPreviewEngine {
  /** The player whose view it is. */
  readonly player: ClientEdict;
  /** Every ghost made, in order. */
  readonly ghosts: GhostStub[];
  /** Every command sent to the server, as the server's game gets it: the name, then the arguments. */
  readonly sent: string[][];
}

/**
 * Adds to a mock engine what the preview of a turret asks for: the local player, lines through the map, the ghost and the way to the server.
 * @param engine The mock engine.
 * @param traceMap Draws a line through the map.
 * @returns The player, the ghosts and what was sent.
 */
export function addTurretPreviewEngine(engine: MockClientEngine, traceMap: (start: Vector, end: Vector) => PlacementTrace): TurretPreviewEngine {
  const player = new ClientEdict(engine.View.entityNum);
  const other = new ClientEdict(engine.View.entityNum + 1);
  const ghosts: GhostStub[] = [];
  const sent: string[][] = [];

  player.origin.setTo(0, 0, 24);
  other.origin.setTo(500, 500, 24);

  Object.assign(engine, {
    SendCommand: (...command: Array<string | number>): void => { sent.push(command.map(String)); },
    Traceline: traceMap,
    FindModel: (name: string) => ({ name }),
    IterateEntities: function* (filter: (entity: ClientEdict) => boolean): Generator<ClientEdict, void, void> {
      yield* [other, player].filter(filter);
    },
    SpawnClientEntity: () => {
      const ghost: GhostStub & Record<'spawn' | 'markFree', () => void> & { effects: number; setOrigin(origin: Vector): void } = {
        effects: 0,
        alpha: 1,
        origin: new Vector(),
        angles: new Vector(),
        model: null,
        isFree: false,
        spawn: (): void => {},
        setOrigin: (origin: Vector): void => { ghost.origin.set(origin); },
        markFree: (): void => { ghost.isFree = true; },
      };
      ghosts.push(ghost);

      return ghost;
    },
  });

  return { player, ghosts, sent };
}
