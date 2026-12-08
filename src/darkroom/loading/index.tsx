import { RoomPlaceholder } from '../RoomPlaceholder';

export function LoadingRoom() {
  return (
    <RoomPlaceholder
      title="Loading Room"
      role="フィルムの現像タンクへの装填"
      description="フィルムをリールに巻き、遮光された現像タンクに装填する。UIの視認性とシミュレーション内部の光環境は分離される。"
      phase="Phase 3"
      step={3}
    />
  );
}
