import Vector from '../../../shared/Vector.ts';

/** How far ahead of the player the middle of a turret goes, in units, when there is room. */
const PLACE_DISTANCE = 64;

/** How much room is left at least between the player and a turret that a wall pushes toward the player. */
const PLAYER_GAP = 2;

/** How often the way to the wall is halved. 8 times leave an eighth of a unit, so the ghost does not tremble in front of a wall. */
const WALL_SEARCH_ROUNDS = 8;

/** How deep the lines look for the floor, from the height of the player's origin. */
const FLOOR_SEARCH_DEPTH = 48;

/** The most the floor may differ below a turret: what a player walks up without jumping. */
const MAX_FLOOR_DIFFERENCE = 18;

/** How high the origin of a turret is above its floor, the same as a player's. */
const ORIGIN_ABOVE_FLOOR = 24;

/** Half the width of a turret, and of a player. */
const HALF_WIDTH = 16;

/** How much room is left between a wall and the turret it pushes. */
const WALL_GAP = 1;

/** The corners of a box around the origin, in half widths, in the order they are walked around it. */
const CORNERS: ReadonlyArray<readonly [number, number]> = [[-1, -1], [-1, 1], [1, 1], [1, -1]];

/** What the placement needs to know of a line through the map. The engine's `GameTrace` is one, on both sides. */
export interface PlacementTrace {
  readonly fraction: number;
  readonly point: Vector;
  readonly solid: { readonly start: boolean };
}

/** Draws a line through the map and nothing else, so that server and client get the same answer. */
export type PlacementTracer = (start: Vector, end: Vector) => PlacementTrace;

/** What of the map keeps a turret from standing somewhere. */
export type PlacementObstacle = 'wall' | 'ground';

/** Where a turret stands, or what is in the way of it. */
export type TurretPlace =
  | { readonly origin: Vector; readonly obstacle: null }
  | { readonly origin: null; readonly obstacle: PlacementObstacle };

/** Where a player stands and looks. The place of a turret follows from it, so it is what the client tells the server. */
export interface PlayerPose {
  readonly origin: Vector;
  /** Pitch and yaw of the view. */
  readonly angles: Vector;
}

/**
 * Writes a pose as the arguments of a command.
 * @returns The arguments, for `parsePose`.
 */
export function poseToArguments({ origin, angles }: PlayerPose): number[] {
  return [...origin, angles[0], angles[1]];
}

/**
 * Reads a pose from the arguments of a command, which can be anything.
 * @param args What `poseToArguments` made, as text.
 * @returns The pose, `null` when it is none.
 */
export function parsePose(args: readonly string[]): PlayerPose | null {
  // rounded to what a vector holds before the check: a number can be finite and too large for it
  const numbers = args.map((arg) => Math.fround(Number(arg)));

  if (numbers.length !== 5 || !numbers.every((number) => Number.isFinite(number))) {
    return null;
  }

  return { origin: new Vector(numbers[0], numbers[1], numbers[2]), angles: new Vector(numbers[3], numbers[4], 0.0) };
}

/**
 * @param trace A line through the map.
 * @returns True when the map is in its way.
 */
function isBlocked(trace: PlacementTrace): boolean {
  return trace.solid.start || trace.fraction < 1.0;
}

/**
 * @param middle Where the middle of the turret would be, at the height of the player's origin.
 * @param playerOrigin The origin of the player.
 * @param traceLine Draws a line through the map.
 * @returns True when a wall is in the turret, or between it and the player.
 */
function hitsWall(middle: Vector, playerOrigin: Vector, traceLine: PlacementTracer): boolean {
  const reach = HALF_WIDTH + WALL_GAP;
  const corners = CORNERS.map(([x, y]) => new Vector(middle[0] + x * reach, middle[1] + y * reach, middle[2]));

  return isBlocked(traceLine(playerOrigin, middle))
    || corners.some((corner) => isBlocked(traceLine(playerOrigin, corner)))
    || corners.some((corner, index) => isBlocked(traceLine(corner, corners[(index + 1) % corners.length])));
}

/**
 * Looks how far ahead of the player the turret has room.
 * @returns The middle of the turret at the height of the player's origin, `null` when a wall leaves no room for it.
 */
function findRoom(playerOrigin: Vector, yaw: number, traceLine: PlacementTracer): Vector | null {
  const { forward } = new Vector(0.0, yaw, 0.0).angleVectors();
  const middleAt = (distance: number): Vector => forward.copy().multiply(distance).add(playerOrigin);

  if (!hitsWall(middleAt(PLACE_DISTANCE), playerOrigin, traceLine)) {
    return middleAt(PLACE_DISTANCE);
  }

  // Both boxes are aligned to the axes: they are apart as soon as they are on one of them.
  let near = (2 * HALF_WIDTH + PLAYER_GAP) / Math.max(Math.abs(forward[0]), Math.abs(forward[1]));
  let far = PLACE_DISTANCE;

  if (hitsWall(middleAt(near), playerOrigin, traceLine)) {
    return null;
  }

  for (let round = 0; round < WALL_SEARCH_ROUNDS; round++) {
    const distance = (near + far) / 2;

    if (hitsWall(middleAt(distance), playerOrigin, traceLine)) {
      far = distance;
    } else {
      near = distance;
    }
  }

  return middleAt(near);
}

/**
 * Finds out where a turret stands when a player builds it: 64 units ahead, or closer when a wall is there. It asks
 * nothing but the map, and knows neither the engine nor an entity, so that the server and the client can both use it and
 * come to the same place.
 * @param pose Where the player stands and looks. Looking up or down makes no difference.
 * @param traceLine Draws a line through the map.
 * @returns The origin of the turret, or that a wall leaves no room, or that the ground is too uneven or missing.
 */
export function findTurretPlace(pose: PlayerPose, traceLine: PlacementTracer): TurretPlace {
  const middle = findRoom(pose.origin, pose.angles[1], traceLine);

  if (middle === null) {
    return { origin: null, obstacle: 'wall' };
  }

  let highest = -Infinity;
  let lowest = Infinity;

  // Under the box and not at the wall: a line down that starts on the very surface of a wall runs inside of it and finds
  // no floor.
  for (const [x, y] of [[0, 0], ...CORNERS]) {
    const start = new Vector(middle[0] + x * HALF_WIDTH, middle[1] + y * HALF_WIDTH, middle[2]);
    const trace = traceLine(start, new Vector(start[0], start[1], start[2] - FLOOR_SEARCH_DEPTH));

    if (trace.fraction >= 1.0) {
      return { origin: null, obstacle: 'ground' };
    }

    highest = Math.max(highest, trace.point[2]);
    lowest = Math.min(lowest, trace.point[2]);
  }

  if (highest - lowest > MAX_FLOOR_DIFFERENCE) {
    return { origin: null, obstacle: 'ground' };
  }

  return { origin: new Vector(middle[0], middle[1], highest + ORIGIN_ABOVE_FLOOR), obstacle: null };
}
