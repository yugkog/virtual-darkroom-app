import { RoomPlaceholder } from '../RoomPlaceholder';

export function WetBench() {
  return (
    <RoomPlaceholder
      title="Wet Bench"
      role="薬液調合・フィルム現像"
      description="現像液を選び、希釈し、液温を調整してタンクに注ぐ。撹拌操作は物理モデルに反映され、停止浴・定着・水洗へ工程を進める。"
      phase="Phase 2 / 3"
    />
  );
}
