/**
 * 単一セル kinetics の走査: A0=1、C=1 一定、B なしの条件で
 * (k, κ) を変え、M(360) と M(720) が実測の含意値に届くかを見る。
 * 実測含意値（bf=0.10, cp=3.0 と仮定）: 高露光部 M360≈0.54, M720≈0.88。
 */
import { createDevelopmentState, stepDevelopment } from '../../src/engine/chemistry';
import type { DevelopmentParameters } from '../../src/engine/chemistry';
import { DEFAULT_DEVELOPMENT_PARAMETERS } from '../../src/engine/chemistry';
import type { LatentImage } from '../../src/engine/latent-image';
import { DEFAULT_GRAIN_POPULATION } from '../../src/engine/latent-image';

function runM(k0: number, kappa: number): { m360: number; m720: number } {
  const latent: LatentImage = {
    developableFraction: { width: 1, height: 1, pixelSizeMm: 0.01, data: new Float32Array([1]) },
    population: DEFAULT_GRAIN_POPULATION,
    seed: 0,
  };
  const params: DevelopmentParameters = {
    ...DEFAULT_DEVELOPMENT_PARAMETERS,
    k0,
    autocatalysis: kappa,
    inhibitorStrength: 0,
    inhibitorGeneration: 0,
    developerConsumption: 0,
    developerDiffusionMm2PerSec: 0,
    inhibitorDiffusionMm2PerSec: 0,
    exchangeRatePerSec: 0,
  };
  let state = createDevelopmentState(latent, 293.15);
  let m360 = 0;
  for (let t = 0; t < 720; t += 5) {
    state = stepDevelopment(state, params, 5);
    if (t + 5 === 360) m360 = state.metallicSilver.data[0];
  }
  return { m360, m720: state.metallicSilver.data[0] };
}

console.log('target: M360≈0.536 M720≈0.877 ratio≈1.64');
for (const kappa of [0, 2, 5, 10, 20, 40]) {
  for (const k0 of [0.0005, 0.001, 0.002, 0.004]) {
    const { m360, m720 } = runM(k0, kappa);
    if (m720 > 0.5) {
      console.log(
        `kappa=${kappa} k0=${k0}: M360=${m360.toFixed(3)} M720=${m720.toFixed(3)} ratio=${(m720 / Math.max(m360, 1e-9)).toFixed(2)}`,
      );
    }
  }
}
