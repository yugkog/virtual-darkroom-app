import { RoomPlaceholder } from '../RoomPlaceholder';

export function Laboratory() {
  return (
    <RoomPlaceholder
      title="Laboratory"
      role="物理現象の観察・実験"
      description="現像タンク内部の状態変数（局所濃度・反応速度・拡散）を可視化し、マルチスケール観察と比較実験を行う研究モード。"
      phase="Phase 2"
      step={10}
    />
  );
}
