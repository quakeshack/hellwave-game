import type BaseEntity from '@/game/id1/entity/BaseEntity.ts';
import { InfoNotNullEntity } from '../../id1/entity/Misc';
import { BossMonster } from '../../id1/entity/monster/Boss.ts';
import { serializable, serializableObject } from '../../id1/helper/MiscHelpers.ts';


/** Chthon as a skeletal model; id1 traces it as its posed triangles (`SOLID_MESH`), which the engine does for IQM too. */
@serializableObject
export class HellwaveBossMonsterEntity extends BossMonster {
  static override _modelDefault = 'progs/boss.iqm';
}

/**
 * QUAKED info_boss_marker (0 0.5 0) (-4 -4 -4) (4 4 4)
 * This entity is used to mark the spawn point of the boss monster.
 *
 * "classname_boss" - the classname of the boss monster to spawn at this marker, monster_boss by default.
 * "use_after_spawn" - whether to trigger the boss monster's use function after spawning it, 1 (yes) by default.
 */
@serializableObject
export class HellwaveBossMonsterSpawnMarker extends InfoNotNullEntity {
  static classname = 'info_boss_marker';

  @serializable classname_boss = 'monster_boss';
  @serializable use_after_spawn: 0 | 1 = 1;

  get useAfterSpawn(): boolean {
    return this.use_after_spawn === 1;
  }

  get bossClassname(): string {
    return this.classname_boss;
  }

  use(usedByEntity: BaseEntity): void {
    if (this.target === null) {
      return;
    }

    // trigger all connected entities
    for (const entity of this.iterateAllEntitiesByFieldAndValue('targetname', this.target)) {
      entity.use(usedByEntity);
    }
  }
}
