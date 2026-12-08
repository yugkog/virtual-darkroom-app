import { RoomPlaceholder } from '../RoomPlaceholder';

export function FilmLibrary() {
  return (
    <RoomPlaceholder
      title="Film Library"
      role="フィルム・感光材料の保管"
      description="フィルムを選び、その性質（分光感度・H&D Curve・RMS Granularity・MTF・推奨現像条件）を知る空間。初期材料は Kodak TRI-X 400。"
      phase="Phase 3"
      step={1}
    />
  );
}
