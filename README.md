# Hellwave Game Code

This is a mod I wrote to validate how easy it is to write a mod on top of the reimplementation of the Quake 1 game code in JavaScript.

## Concept

This mod is a PVE co-op game similiar to titles like Killing Floor. You have to defend yourself against a horde of enemies and each killed enemy will yield in-game money you can use to buy weapon upgrades between waves of enemies.

## Buy menu

Between two waves, while the clock runs, you can shop in a buy zone. The key bound to `hw_buymenu` opens the menu there and closes it again (so does Escape); the game goes on meanwhile.

The menu is a grid of nine cards. Buy with the keys `1` to `9`, a click, or the arrow keys and Enter. Keys can be typed as fast as you like: purchases are sent one after the other, also when the menu is closed again right away. Leaving the buy zone drops what has not been sent yet. The card of an item flashes green when it is bought.

- **Price in blue:** you can buy it.
- **Price in red, dimmed:** you don't have enough money. The line below the grid says how much is missing when the card is selected.
- **FULL:** you can't carry more of it.
- **OWNED:** you have the weapon already, buying it again refills its ammo.

What is sold, what it costs and what you get is in `buyMenuItems` in [entity/Player.ts](entity/Player.ts), where a card also gets its model from. The pages of the menu are in [client/menu](client/menu).
