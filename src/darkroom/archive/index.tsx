import { RoomPlaceholder } from '../RoomPlaceholder';

export function ArchiveRoom() {
  return (
    <RoomPlaceholder
      title="Archive"
      role="ネガ・プリント・現像記録の保管"
      description="制作物と制作履歴を蓄積する実験ノート。現像液・温度・時間・露光量・撹拌履歴を記録し、条件を変えた再実験に使える。"
      phase="Phase 3"
      step={9}
    />
  );
}
