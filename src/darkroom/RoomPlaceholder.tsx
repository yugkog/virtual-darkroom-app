interface RoomPlaceholderProps {
  title: string;
  role: string;
  /** この空間で扱う工程・対象の説明 */
  description: string;
  /** 実装予定フェーズ */
  phase: string;
  /** 工程順のステーション番号（App の ROOMS の並びと一致させる） */
  step: number;
}

/**
 * 各作業空間のプレースホルダ。
 * 実装が進むまでは、空間の役割と実装予定だけを示す。
 * 背景の大きな番号は工程順そのものを示す情報として置く（装飾ではない）。
 */
export function RoomPlaceholder({
  title,
  role,
  description,
  phase,
  step,
}: RoomPlaceholderProps) {
  return (
    <section className="room room-placeholder">
      <span className="room-step-ghost numeric" aria-hidden="true">
        {String(step).padStart(2, '0')}
      </span>
      <header className="room-header">
        <h2>{title}</h2>
        <p className="room-role">{role}</p>
      </header>
      <p className="room-description">{description}</p>
      <p className="room-status">
        状態: 未実装（プレースホルダ） / 実装予定: {phase}
      </p>
    </section>
  );
}
