import { useEffect, useRef } from 'react';
import type { ScalarField } from '../engine/types';

/** フィールド値 → RGB（0–255）の写像 */
export type FieldMapper = (value: number, index: number) => [number, number, number];

/** ScalarField を Canvas に描く共通コンポーネント */
export function FieldCanvas({
  field,
  map,
  className,
}: {
  field: ScalarField;
  map: FieldMapper;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height, data } = field;
    const image = ctx.createImageData(width, height);
    const px = image.data;
    for (let i = 0; i < data.length; i++) {
      const [r, g, b] = map(data[i], i);
      const o = i * 4;
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [field, map]);

  return (
    <canvas
      ref={ref}
      width={field.width}
      height={field.height}
      className={className ?? 'field-canvas'}
    />
  );
}

/** 値を [0,1] にクランプする */
export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
