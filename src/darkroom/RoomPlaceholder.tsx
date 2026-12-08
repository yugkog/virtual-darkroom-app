interface RoomPlaceholderProps {
  title: string;
  role: string;
  /** この空間で扱う工程・対象の説明 */
  description: string;
  /** 実装予定フェーズ */
  phase: string;
}

/**
 * 各作業空間のプレースホルダ。
 * 実装が進むまでは、空間の役割と実装予定だけを示す。
 */
export function RoomPlaceholder({ title, role, description, phase }: RoomPlaceholderProps) {
  return (
    <section className="room">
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
