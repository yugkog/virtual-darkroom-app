/** 残差診断: バリアントG相当のパラメータで実測とシミュレーションを並べる */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DEFAULT_DEVELOPMENT_PARAMETERS } from '../../src/engine/chemistry';
import { simulateCharacteristicCurves } from '../../src/engine/chemistry/calibration';

const here = dirname(fileURLToPath(import.meta.url));
const csvPath = join(here, '..', 'digitized-data', 'f4017-trix400-d76-largetank-20c.csv');
const measuredAt = new Map<string, number>();
const logEs: number[] = [];
{
  const lines = readFileSync(csvPath, 'utf8').trim().split('\n').slice(1);
  const set = new Set<number>();
  for (const line of lines) {
    const [t, logE, d] = line.split(',').map(Number);
    measuredAt.set(`${t}|${logE.toFixed(2)}`, d);
    set.add(logE);
  }
  logEs.push(...[...set].sort((a, b) => a - b));
}

const params = {
  ...DEFAULT_DEVELOPMENT_PARAMETERS,
  k0: 0.00377,
  inhibitorStrength: 4.5,
  inhibitorGeneration: 0.45,
  developerConsumption: 0.02,
};
const dens = { basePlusFog: 0.34, coveringPower: 2.1 };
const curves = simulateCharacteristicCurves(params, dens, 150.4, 3, logEs, [360, 720], 293.15, {
  sensitivitySigma: 1.4,
  fogFraction: 0.065,
});

console.log('logE | meas6 sim6 diff6 | meas12 sim12 diff12');
for (let i = 0; i < logEs.length; i += 2) {
  const logE = logEs[i];
  const m6 = measuredAt.get(`6|${logE.toFixed(2)}`)!;
  const m12 = measuredAt.get(`12|${logE.toFixed(2)}`)!;
  const s6 = curves.get(360)![i];
  const s12 = curves.get(720)![i];
  console.log(
    `${logE.toFixed(2)} | ${m6.toFixed(3)} ${s6.toFixed(3)} ${(s6 - m6 >= 0 ? '+' : '') + (s6 - m6).toFixed(3)} | ` +
      `${m12.toFixed(3)} ${s12.toFixed(3)} ${(s12 - m12 >= 0 ? '+' : '') + (s12 - m12).toFixed(3)}`,
  );
}

// 実測カーブの形の要約: 時間比と勾配
console.log('\nmeasured time ratio D12/D6 and local slope (12min, per 0.5 logE):');
for (let i = 0; i < logEs.length; i += 10) {
  const logE = logEs[i];
  const m6 = measuredAt.get(`6|${logE.toFixed(2)}`)!;
  const m12 = measuredAt.get(`12|${logE.toFixed(2)}`)!;
  console.log(`logE=${logE.toFixed(2)} D6=${m6.toFixed(3)} D12=${m12.toFixed(3)} ratio=${(m12 / m6).toFixed(3)}`);
}
