import type { KeyBindingRow } from '../../id1/client/Menu.ts';

/**
 * The commands behind the keys Hellwave brings, as they are written in a binding. The keys themselves are in `client.cfg` of
 * the game data.
 */
export const keyCommands = Object.freeze({
  turret: '+hw_turret',
  buyMenu: 'hw_buymenu',
  dropMoney: 'impulse 20',
  previousWeapon: 'impulse 12',
  nextWeapon: 'impulse 10',
  inviteFriends: 'invite',
  talk: '+voip',
});

/** What puts the default keys back: Quake's, then Hellwave's on top. `better-quake.rc` starts the game with the same two. */
export const DEFAULT_CONFIGS: readonly string[] = ['default.cfg', 'client.cfg'];

/**
 * The rows of the keys page. To make room for Hellwave's own, `centerview`, `+klook` and `+strafe` of Quake's page are left
 * out; they can still be bound in the console.
 */
export const KEY_BINDING_ROWS: readonly KeyBindingRow[] = [
  ['+attack', 'attack'],
  [keyCommands.nextWeapon, 'next weapon'],
  [keyCommands.previousWeapon, 'prev. weapon'],
  [keyCommands.turret, 'turret (hold)'],
  [keyCommands.buyMenu, 'buy menu'],
  [keyCommands.dropMoney, 'drop money'],
  [keyCommands.inviteFriends, 'invite friends'],
  [keyCommands.talk, 'talk (hold)'],
  ['+jump', 'jump / swim up'],
  ['+forward', 'walk forward'],
  ['+back', 'backpedal'],
  ['+moveleft', 'step left'],
  ['+moveright', 'step right'],
  ['+left', 'turn left'],
  ['+right', 'turn right'],
  ['+speed', 'run'],
  ['+lookup', 'look up'],
  ['+lookdown', 'look down'],
  ['+mlook', 'mouse look'],
  ['+moveup', 'swim up'],
  ['+movedown', 'swim down'],
];
