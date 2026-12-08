export * from './types';
export { KODAK_TRI_X_400 } from './films/kodak-tri-x-400';
export { KODAK_D_76 } from './developers/kodak-d-76';

import { KODAK_TRI_X_400 } from './films/kodak-tri-x-400';
import { KODAK_D_76 } from './developers/kodak-d-76';
import type { DeveloperProfile, FilmProfile } from './types';

/** 登録済みフィルム（初期は TRI-X 400 のみ） */
export const FILMS: FilmProfile[] = [KODAK_TRI_X_400];

/** 登録済み現像液（初期は D-76 のみ） */
export const DEVELOPERS: DeveloperProfile[] = [KODAK_D_76];
