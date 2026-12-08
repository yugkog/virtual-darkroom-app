import { RoomPlaceholder } from '../RoomPlaceholder';

export function DryingRack() {
  return (
    <RoomPlaceholder
      title="Drying Rack"
      role="水洗・乾燥"
      description="水洗で残留薬品を減少させ、含水量を下げて乾燥状態へ移行させる。"
      phase="Phase 3"
      step={5}
    />
  );
}
