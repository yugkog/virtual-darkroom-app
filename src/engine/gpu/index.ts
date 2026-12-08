/**
 * WebGPU / WGSL 実装の置き場（仕様書 6.1 / 6.3）。
 * 起動時に WebGPU の利用可否を検査し、不可の場合は CPU へフォールバックする。
 */
export function isWebGpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}
