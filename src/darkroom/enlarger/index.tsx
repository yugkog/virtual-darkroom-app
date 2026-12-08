import { RoomPlaceholder } from '../RoomPlaceholder';

export function EnlargerRoom() {
  return (
    <RoomPlaceholder
      title="Enlarger"
      role="印画紙への焼き付け"
      description="ネガを引き伸ばし機に装填し、投影サイズ・絞り・フィルター・露光時間を設定して印画紙へ投影する。覆い焼き・焼き込みは遮光と追加露光で表現する。"
      phase="Phase 4"
      step={7}
    />
  );
}
