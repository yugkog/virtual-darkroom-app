import { RoomPlaceholder } from '../RoomPlaceholder';

export function PrintBath() {
  return (
    <RoomPlaceholder
      title="Print Bath"
      role="印画紙の現像"
      description="露光済み印画紙を現像液に浸し、時間発展する物理モデルで像の出現と濃度の成長を表示する。完成画像のフェードイン演出は行わない。"
      phase="Phase 4"
      step={8}
    />
  );
}
