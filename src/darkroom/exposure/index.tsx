import { RoomPlaceholder } from '../RoomPlaceholder';

export function ExposureBench() {
  return (
    <RoomPlaceholder
      title="Exposure Bench"
      role="RAWから仮想フィルムへの露光"
      description="Xperiaで撮影したDNGを読み込み、露光量・物理寸法・光学フィルターを設定して仮想フィルムを露光する。露光後は潜像が形成され、通常モードでは完成写真を表示しない。"
      phase="Phase 3"
    />
  );
}
