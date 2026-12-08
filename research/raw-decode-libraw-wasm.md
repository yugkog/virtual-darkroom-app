# RAWデコード検証 — LibRaw-Wasm 導入可否評価（Phase 0 スパイク）

- 担当: Imaging Engineer ワーカー（RAWデコード検証）
- 日付: 2026-12-08
- 対象仕様: `docs/spec.md` セクション5.2（RAWデコード）、セクション6.1（技術スタック）
- 結論（要約）: **条件付きで導入可（第一候補として維持してよい見通し）**。npm パッケージとして導入でき、ブラウザ外スパイクでも WASM 本体を直接初期化すれば同梱 ARW と合成 DNG のデコード・メタデータ取得・未デモザイクモザイク取得まで実測できた。ただし、公開 API（Web Worker 経由）は Node.js では動かないこと、ガンマ指定まわりの API 不整合、CFA のチャンネル別 Black Level（cblack）が公開メタデータに含まれないこと、そして **Xperia 実 DNG での検証が一切できていない** ことが残る。本採用の最終判断は「ブラウザ（Chromium）＋ Xperia 実 DNG」での検証後に行うべきである。
- 精度分類: 本書のスパイク結果はこのワーカーの実行環境での実測（Measured 相当、ただし対象は Sony ARW と合成 DNG のみ）。API 仕様の記述はリポジトリのソースコード・型定義の読み取りに基づく。未実測の項目はすべて「未確認」と明記した。

---

## 1. LibRaw-Wasm の概要

出典: 2026-12-08 に `https://github.com/ybouane/LibRaw-Wasm` を clone して確認（HEAD: `909d3ff518958d4c28e64d0293be00fc3ab33685`、コミットメッセージ "docs: recommend switching to FlashRaw"）。スパイク成果物は `/tmp/libraw-wasm-repo`（clone）と `/tmp/libraw-spike`（npm 導入・テストスクリプト）に置いた。プロジェクト本体（`src/`）には何も組み込んでいない。

### 1.1 構成

| 項目 | 内容 | 出典 |
|---|---|---|
| 役割 | LibRaw を WebAssembly 化し、ブラウザ（または WASM 対応環境）で RAW（CR2 / NEF / ARW / DNG 等）をデコードするバインディング | `readme.md` |
| 実装言語 | C++ ラッパー（`libraw_wrapper.cpp`、Embind）+ JS グルー（`index.js` / `worker.js`） | リポジトリ構成 |
| 実行形態 | 公開 API は **Web Worker 内で WASM を実行** する。メインスレッドの `LibRaw` クラスは Worker へメッセージを送り、呼び出しはインスタンス単位で直列化される（stateful） | `index.js`, `worker.js` |
| 公開メソッド | `open(buffer, settings)` / `metadata(fullOutput)` / `imageData()` / `rawImageData()` / `thumbnailData()` / `dispose()` の6つのみ | `index.js`, `index.d.ts`, `libraw_wrapper.cpp` の `EMSCRIPTEN_BINDINGS` |
| ビルド方式 | Emscripten（ピン留め: **5.0.7**）で LCMS と LibRaw の静的ライブラリをビルドし、ラッパーをリンク。`compileLibraw.sh` + `build.js`（esbuild で `dist/` を生成） | `compileLibraw.sh`, `build.js`, `readme.md` |
| WASM リンク設定 | `MODULARIZE=1`, `EXPORT_ES6=1`, `ENVIRONMENT="web,worker"`, `USE_PTHREADS=1`, `ALLOW_MEMORY_GROWTH=1`, `INITIAL_MEMORY=256MB`, `-msimd128`, `-O3 -flto -pthread`、libjpeg / libpng / zlib ポート使用 | `compileLibraw.sh` Stage B |
| 同梱 WASM サイズ | `libraw.wasm` = 1,417,725 bytes（約1.4MB、未圧縮。npm 配布物も同サイズ） | 実測（`ls` / `npm install` 結果） |
| テストフィクスチャ | `example-sony.ARW`（Sony ILME-FX30、31MB、6240×4168）と `test/integration/lossy.dng`（合成 lossy DNG、4.5KB、256×168、生成スクリプト `make_lossy_dng.py` 同梱） | リポジトリ同梱ファイル |

### 1.2 依存（WASM に静的リンクされるもの）

| 依存 | バージョン | 出典 |
|---|---|---|
| LibRaw 本体 | **0.22.1**（`git clone --branch 0.22.1`） | `compileLibraw.sh`、`includes/libraw/libraw_version.h`（`LIBRAW_*_VERSION 0 / 22 / 1`） |
| Little-CMS（LCMS） | **lcms2.19.1** | `compileLibraw.sh` |
| libjpeg / libpng / zlib | Emscripten ポート（`-sUSE_LIBJPEG=1` 等）。lossy DNG（圧縮 34892）のデコードに libjpeg が必須で、現在のビルドでは有効化されている | `compileLibraw.sh` のコメントと Stage B フラグ |

npm パッケージ自体のランタイム依存は **なし**（`package.json` に `dependencies` なし。`devDependencies` は esbuild / playwright のみ）。

### 1.3 ライセンス（重要・要確認）

| 対象 | ライセンス | 出典 |
|---|---|---|
| LibRaw-Wasm（ラッパー側） | **ISC**（`package.json` の `"license": "ISC"`） | `package.json`（リポジトリ・npm 共通） |
| LibRaw 本体 | **LGPL v2.1 または CDDL v1.0 のデュアルライセンス**（利用者が選択） | `includes/libraw/libraw_version.h` 冒頭のライセンス文（"under the terms of the one of two licenses as you choose: 1. GNU LESSER GENERAL PUBLIC LICENSE version 2.1 … 2. COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.0"） |
| LCMS | MIT 系（Permission is hereby granted… の文面） | `includes/lcms2.h` 冒頭 |

注意点:

- パッケージの ISC 表記はラッパー側のもので、**静的リンクされた LibRaw 本体のライセンス義務を消すものではない**。WASM バイナリとして配布する形態で LGPL v2.1 を選択した場合の再リンク可能性等の要件をどう満たすか、CDDL を選択した場合の条件は何かは、**法的な確認が未実施（未確認）**。仕様書セクション8の注意書き（「GPL系のコードやデータを採用する前に、アプリケーションの配布形態とライセンス方針を決定する」）に従い、配布形態の決定とセットで判断すること。本書では法的結論を出さない。
- リポジトリ内に LibRaw-Wasm 自体の `LICENSE` ファイルは見当たらなかった（確認範囲: リポジトリルート）。

### 1.4 メンテナンス状況に関する注意（README 冒頭）

README の冒頭で作者自身が後継ライブラリ **FlashRaw**（Rust 製 WASM RAW デコーダ、同作者）への移行を強く推奨している（"I strongly recommend FlashRaw over LibRaw-Wasm, for new projects and existing ones"）。理由として速度・メモリ安全性・フォーマット対応等が挙げられているが、これらは作者の主張であり本書では検証していない（未確認）。LibRaw-Wasm 自体は「LibRaw が必要な人向けに引き続き利用可能」とされている。npm 上の `libraw-wasm` 最新版は 1.6.0（後述）で、リポジトリの開発も直近まで続いている形跡がある（HEAD は FlashRaw 推奨の docs コミット）。

---

## 2. npm 導入手順とスパイク結果

### 2.1 環境

| 項目 | 値 |
|---|---|
| Node.js | v24.22.1 |
| npm | 10.9.4 |
| OS | Linux（このワーカーの VM） |
| ブラウザ | 本スパイクでは使用していない（ブラウザ外検証が課題範囲） |

### 2.2 npm パッケージの確認

- パッケージ名: **`libraw-wasm`**、最新版 **1.6.0**（`npm view libraw-wasm version` で確認、2026-12-08）。バージョン履歴は 1.0.0〜1.6.0。
- 配布内容: `dist/*` のみ（`files: ["dist/*"]`）。展開サイズ 2,073,506 bytes / 10ファイル（`npm view dist.unpackedSize dist.fileCount`）。
- 導入手順は README 通り `npm install libraw-wasm` のみ。

### 2.3 スパイク手順と結果（`/tmp/libraw-spike`）

`npm init -y && npm install libraw-wasm@1.6.0` は成功（1パッケージ追加、エラーなし）。

| # | テスト | 結果 |
|---|---|---|
| 1 | `import LibRaw from 'libraw-wasm'`（`test1-import.mjs`） | **成功**。default export（クラス）が取得できた |
| 2 | `new LibRaw()`（`test2-instantiate.mjs`） | **失敗**: `ReferenceError: Worker is not defined`。公開 API はブラウザの Web Worker グローバルを前提とし、Node.js（v24 でも `typeof Worker === 'undefined'` を実測）ではインスタンス化できない |
| 3 | `dist/libraw.wasm` の `WebAssembly.compile`（`test3-wasm-compile.mjs`） | **成功**。1,417,725 bytes、import 82件。WASM バイナリ自体は Node でもコンパイル可能 |
| 4 | Emscripten モジュールを引数なしで直接初期化（`test4-direct-module.mjs`） | **失敗**: `Aborted(both async and sync fetching of the wasm failed)`。`ENVIRONMENT="web,worker"` ビルドのため、Node では fetch 経由の WASM 取得ができない |
| 5 | Emscripten モジュールに `{ wasmBinary }` を渡して直接初期化（`test5` / `test6` / `test7` / `test8`） | **成功**。後述のデコード実測はすべてこの経路。ただしこれは **公開 API ではない内部モジュール（`dist/libraw.js`）への直接アクセス** であり、サポートされた使い方とは言えない（README・型定義の公開面は Worker 経由のクラスのみ） |
| 6 | リポジトリ同梱の単体テスト `npm test`（worker-reply-routing） | **全件 pass**（モック Worker による応答ルーティングのテスト。実デコードは含まない） |
| 7 | リポジトリ同梱の統合テスト `npm run test:integration` | **未実行**。テスト冒頭のコメント通り「pthreads + SharedArrayBuffer を使うため Node では動かず、Playwright の Chromium が必要」。本スパイクの範囲（ブラウザ外）では実行できない |

補足: npm 配布物の `dist/libraw.wasm` と clone したリポジトリの `dist/libraw.wasm` は sha256 が一致しなかった（npm: `8947f7e6…`、repo: `e8d03783…`、サイズは同一）。ビルドの再現性・差分の理由は未確認。バージョン固定時は npm 配布物を正とすべきである。

### 2.4 デコード実測（テスト5〜8、`{ wasmBinary }` 経由の直接初期化）

対象ファイルは出典を明記する:

- **ARW**: リポジトリ同梱 `example-sony.ARW`（Sony ILME-FX30 で撮影された実 RAW、リポジトリの統合テストもこれを使用）
- **DNG**: リポジトリ同梱 `test/integration/lossy.dng`（`make_lossy_dng.py` で生成された合成 lossy DNG。R が左→右、G が上→下に線形ランプする既知パターン、WhiteLevel タグ 255、BlackLevel 0、ColorMatrix 等を含む）。**実カメラの DNG ではない**ことに注意。

実測結果:

| 対象 | 操作 | 結果 |
|---|---|---|
| lossy.dng | `open` + `metadata(true)` | 成功。256×168、`camera_make: "SyntheticLossyDNG"`、`color_data.black: 0`、`maximum: 65535`、`dng_levels.dng_whitelevel: [65535,65535,65535,65535]`、`dng_black: 0`、cam_xyz あり。※ファイル内の WhiteLevel タグは 255 だが、返却値は 65535 だった（LibRaw 側でビット深度に合わせてスケールされた可能性が高いが、変換規則は未確認） |
| lossy.dng | `imageData()`（`outputColor:0, outputBps:16, noAutoBright:true, WB なし`） | 成功。256×168、3色、16bit、`Uint16Array`、長さ 129,024 |
| lossy.dng | `rawImageData()` | `undefined`（LinearRaw の既デモザイク済みデータにはモザイクが無いためとみられる。仕様上の扱いは未確認） |
| example-sony.ARW | `open` + `metadata(true)` | 成功。6240×4168（raw 6272×4168）、Sony / ILME-FX30、ISO 800、シャッター 0.008s、絞り 5.0、焦点距離 29mm、`color_data.black: 512`、`maximum: 16380`、`filters: 3031741620 (0xb4b4b4b4)`、`cdesc: "RGBG"`、`colors: 3` |
| example-sony.ARW | `rawImageData()` | 成功。6272×4168、`Uint16Array`、長さ 26,141,696、先頭値 `[702, 940, 622, 1036, …]`、先頭20万画素の min 462 / max 16628（black 512・maximum 16380 と概ね整合する範囲。max が maximum を僅かに超える点は未検証） |
| example-sony.ARW | `imageData()`（halfSize, `outputColor:0, outputBps:16, noAutoBright:true`） | 成功。3120×2084、3色、16bit、長さ 19,506,240 |
| example-sony.ARW | 呼び出し順序: `rawImageData()` の後に同一インスタンスで `imageData()`（`test8`） | 返却はされたが **halfSize が反映されず 6240×4168 で返った**。ラッパーは `isUnpacked` フラグを両メソッドで共有しており、`rawImageData()` 先行時は `dcraw_process()` がスキップされる実装である（`libraw_wrapper.cpp` のコード読みで確認、挙動も実測）。**モザイク取得と処理済み画像取得はインスタンス（または open）を分けるべき** |

---

## 3. 仕様書5.2の要件への対応見通し

判定は「確認済み（API＋実測）」「API上は可能（未実測）」「未確認／要追加調査」に分けた。

| # | 仕様書5.2の要件 | 対応見通し | 根拠 |
|---|---|---|---|
| 1 | DNGメタデータの読み込み | **確認済み（ARW・合成DNGで実測。Xperia DNG は未確認）** | `metadata(true)` で `color_data.dng_color`（illuminant 別 colormatrix / forwardmatrix / calibration）、`dng_levels`、cam_xyz / cmatrix / rgb_cam、埋め込み ICC プロファイル等が返ることを型定義と実測で確認 |
| 2 | Black Level 補正 | **一部確認済み／一部未確認** | スカラーの `color_data.black` は取得できた（ARW: 512）。DNG 向けには `dng_levels.dng_black` もある。**ただしチャンネル別の `cblack[4]` は公開メタデータに含まれていない**（型定義に無く、実測でも `color_data` に `cblack` キーが無いことを確認）。LibRaw 内部の補正自体は `dcraw_process` 側で行われる前提だが、本プロジェクトが自前で Black Level 補正を行いたい場合は「スカラー値＋ `userBlack` / `userCblack` 設定で上書き指定する」か「DNG タグを自前で読む」必要がある。Xperia DNG がチャンネル別 BlackLevelRepeatDims を持つかは未確認 |
| 3 | White Level と飽和状態の取得 | **確認済み（取得可）／解釈は未確認** | `color_data.maximum`（ARW: 16380）、`data_maximum`、`dng_levels.dng_whitelevel[4]` が取得できる。ただし合成 DNG でタグ値 255 に対し 65535 が返るなど、値のスケーリング規則は未確認。飽和判定に使う前に実 DNG でタグ値と突き合わせること |
| 4 | CFA パターンの識別 | **確認済み（取得可）／解釈は要実装** | `metadata(true)` の `filters`（LibRaw の Bayer/X-Trans ビットマスク、ARW 実測: `0xb4b4b4b4`）と `cdesc`（`"RGBG"`）が返る。RGGB/BGGR 等への変換は LibRaw の filters エンコーディング仕様に従って自前で実装する必要がある（本スパイクでは変換コードは書いていない）。X-Trans 機ではない Xperia では Bayer 前提でよい見通しだが、実 DNG での確認は残る |
| 5 | デモザイク | **確認済み** | `imageData()` が `dcraw_process()` 経由でデモザイク済み RGB を返す（ARW・DNG で実測）。補間品質は `userQual`（0..12）、DCB は `dcbIterations` 等で選択可能（API 上） |
| 6 | センサー色空間の変換 | **API上は可能（未実測の組み合わせあり）** | `outputColor: 0` で raw（センサー）色空間、`cam_xyz` / `rgb_cam` / DNG の colormatrix・forwardmatrix が取得できるため、自前行列変換も可能。LCMS がリンクされており ICC プロファイル経由の変換も API 上は可能 |
| 7 | レンズシェーディング補正 | **未確認** | ラッパーの設定・メタデータにシェーディング補正専用の項目は見当たらなかった（確認範囲: `index.d.ts`、`libraw_wrapper.cpp` の設定適用部）。LibRaw 本体／DNG の OpcodeList（GainMap 等）への対応状況は未調査。Xperia DNG が GainMap を含む場合にどう扱うかは残課題 |
| 8 | シーンリニア画像への変換（リニア出力） | **見通しあり（合成データで実測）／実 RAW では未確認** | 後述 3.1 の勾配テストで、設定セット B（`outputColor:0, outputBps:16, noAutoBright:true, WB なし`）が合成ランプに対してほぼ比例する出力を返した。ただしこれは lossy JPEG 経由の合成 DNG での結果であり、ベイヤー RAW のデモザイク経路でのリニア性は未実測 |
| 9 | 自動輝度調整の無効化 | **確認済み（設定が存在し、実測でも効果の差が出た）** | `noAutoBright: true`（LibRaw の `-W` 相当）。デフォルト設定では合成ランプが飽和・非線形になったが、`noAutoBright` 等を指定したセット B では比例性が保たれた（3.1） |
| 10 | ガンマ補正の無効化 | **未確認（API 不整合あり。要追加検証）** | 後述 3.2。`gamm` の型定義とラッパー実装が食い違い、現時点では「ガンマを確実に 1.0 にする指定方法」を確認できていない。セット B では `gamm` 未指定でも合成ランプがほぼ線形だったが、その理由（raw 色空間ではガンマが掛からない等）は未確認 |
| 11 | トーンマッピングの無効化 | **API上は概ね可能（未確認）** | LibRaw の dcraw 系処理には映画風トーンカーブ等の独立したトーンマッピング段は見当たらず、影響するのは輝度（`bright`）、ハイライト処理（`highlight`）、露出補正（`expCorrec`/`expShift`、デフォルト無効）等である。これらを固定値にする指定は API 上可能だが、「完全に何も掛かっていない」ことの実測確認は未実施 |
| 12 | 過度なノイズ除去の無効化 | **API上は可能（未確認）** | `threshold: 0`（wavelet denoise）、`medPasses: 0`、`fbddNoiserd: 0` がデフォルト無効側の設定として存在する。デフォルト値での実測はしていない |
| 13 | ISO・シャッター・絞り等の撮影情報の保持 | **確認済み** | `metadata()` の基本出力に `iso_speed` / `shutter` / `aperture` / `focal_len` / `timestamp` が含まれる（ARW で実測: ISO 800、0.008s、F5.0、29mm） |
| 14 | 未デモザイクのモザイク取得（自前処理への分岐） | **確認済み** | `rawImageData()` が 16bit モザイク（`Uint16Array`）＋ `raw_width/raw_height` ＋ `top_margin/left_margin` を返す（ARW で実測）。本プロジェクトが Black Level 補正・デモザイクを自前エンジンで行う場合の入力として使える |

### 3.1 リニア性の簡易テスト（合成 lossy DNG、既知ランプ）

`test7-gamma.mjs`。256×168 の合成 DNG（R が横方向に線形ランプ）に対し、中央行の R 値を x=10% / 30% / 50% / 70% / 90% で採取した。

| 設定 | R 値（16bit 換算前の生値） | 形 |
|---|---|---|
| A: デフォルト `{}`（8bit） | 0, 0, 138, 255, 255 | 飽和し比例しない（自動輝度＋ガンマ＋8bit の複合影響とみられる） |
| B: `outputColor:0, outputBps:16, noAutoBright:true, useCameraWb:false, useAutoWb:false` | 3699, 17250, 32202, 46703, 62421 | x 位置に対してほぼ比例（0.056, 0.263, 0.491, 0.713, 0.952 ※65535 で正規化した概算）。**この設定セットでは合成ランプがリニアに保たれた** |
| C: B + `gamm: [1, 1]`（型定義通りの2要素） | B と完全一致 | 2要素の `gamm` は**無視された**（3.2 参照） |
| D: B + `gamm: [1, 1, 0, 0, 0, 0]`（6要素） | 822, 5570, 16481, 33423, 59406 | B とも A とも違う非線形な形に変化した |
| E: B + `gamm: [2.222, 4.5, 0, 0, 0, 0]`（6要素） | 3, 273, 3050, 14678, 52688 | 強いガンマ状の形に変化した |

解釈（断定しない）: 設定 D/E の結果から、`gamm` の6要素指定は出力に影響すること自体は分かるが、D（power=1 相当を意図）が線形にならなかったため、要素の意味・並びは型定義の説明（"power, toe_slope"）だけでは判別できず、LibRaw 本体の `gamm` 配列仕様を原文で確認する必要がある。現時点の実務的な結論は「**`gamm` には触れず、セット B をリニア候補として、実 RAW の露光系列で検証する**」である。

### 3.2 `gamm` の API 不整合（バグ候補）

- `index.d.ts`: `gamm?: [number, number] | null`（コメント: "Tone curve values: `power`, `toe_slope`"）、README の Settings 例も `gamm: null, // -g power toe_slope` と2値前提。
- `libraw_wrapper.cpp` の `applySettings`: `gamm` は **配列長が 6 のときだけ** `params.gamm[i]`（i=0..5）へコピーされる。
- 実測（3.1 の C）でも2要素は無視された。**型定義通りに書くと黙って効かない**ため、採用時はこの不整合を前提に扱う（自前で6要素の意味を確認するか、`gamm` を使わない）。なお同様の長さ不整合が無いか他の配列設定（`aber` は型定義3要素・ラッパーは4要素要求、等）も、使う前に個別確認が必要である。

---

## 4. ブラウザ組み込み時の課題

以下はコード読みとリポジトリ同梱テストからの見通しで、**ブラウザ実測は本スパイクでは行っていない（全て未確認）**。

1. **Cross-Origin Isolation が必須級**: WASM は `USE_PTHREADS=1` でビルドされ、統合テストのコメントによれば pthreads + SharedArrayBuffer を使うため、ページに **COOP: same-origin / COEP: require-corp ヘッダ**が必要（統合テストはローカルサーバでこのヘッダを付けて Chromium を起動している）。本プロジェクトの配信形態（Vite dev / preview、PWA、ホスティング先）でこのヘッダを付けられるか、Service Worker や外部リソース読み込みと競合しないかを先に確認する必要がある。付けられない環境でのフォールバック（シングルスレッド再ビルド等）は用意されていない。
2. **Worker 化は既製**: 公開 API 自体が Worker 前提で、メインスレッドはブロックされない。`new Worker(new URL('./worker.js', import.meta.url), {type: 'module'})` 形式で、build.js には Vite で動くようにするための書き換え処理も入っている。Vite との相性は作者側も意識しているが、本プロジェクトの Vite 6 構成での実測は未実施。
3. **WASM の配信**: `dist/` に `index.js` / `worker.js` / `libraw.js` / `libraw.wasm`（約1.4MB）が入り、`libraw.js` が相対 URL で wasm を fetch する構成。バンドル時に wasm の URL 解決が崩れないか（Vite の asset 扱い）は組み込み時に要確認。gzip 等の圧縮配信可否は配信側設定次第。
4. **入力バッファが転送（detach）される**: 統合テストのコメントによれば `open()` は入力 `Uint8Array` のバッファを Worker へ transfer し、元のバッファは切り離される。同じ ArrayBuffer を再利用したい場合は呼び出し側でコピーを渡す必要がある。
5. **メモリ**: 初期 256MB（`INITIAL_MEMORY`）＋ `ALLOW_MEMORY_GROWTH`。実測でも ARW 1枚のモザイクが `Uint16Array` で約52MB（26,141,696要素）、処理済み16bit 全解像度では約156MB相当（78,024,960要素）のデータが JS 側へ返る。Xperia の高画素 DNG ではこれを上回る可能性があり、端末メモリ・同時保持数（潜像・ネガ等の中間状態を保持する本プロジェクトの設計）との兼ね合いが課題。タイル処理や halfSize プレビューの使い分けが前提になる見通し。
6. **状態ful・直列化**: 1インスタンス=1ファイルの状態を持ち、呼び出しは直列化される。並行デコードには複数インスタンスが必要。また 2.4 の通り `rawImageData()` と `imageData()` の呼び出し順で結果が変わるため、用途ごとにインスタンスを分ける運用が安全である。
7. **エラー処理**: `imageData()` はデコードできない圧縮形式等で reject する設計（README 明記）。未対応形式の Xperia DNG（例: 圧縮方式の違い）を投げた場合のエラー内容は実 DNG で確認する必要がある。
8. **Xperia 実 DNG の検証が丸ごと残る**: 本スパイクの DNG は合成 lossy DNG のみ。Xperia の DNG は（機種・撮影モードにより）無圧縮／可逆圧縮のベイヤー DNG であるはずだが、タグ構成・BlackLevel の持ち方・OpcodeList の有無・ファイルサイズは未確認であり、上記すべての「確認済み」は Xperia DNG にはまだ及ばない。

---

## 5. 代替手段の候補と判断

| 候補 | 概要 | 長所 | 短所・リスク | 判断 |
|---|---|---|---|---|
| **A. LibRaw-Wasm（本命）** | 本書の対象 | 実績のある LibRaw 0.22.1 が土台。モザイク取得（`rawImageData`）と処理済み取得（`imageData`）の両経路があり、本プロジェクトの「自前エンジンに渡す前段」としても「参照デコード」としても使える。npm 導入が容易 | LGPL/CDDL の配布条件の確認が必要。COOP/COEP 必須級。`gamm` 等の API 不整合。作者は後継 FlashRaw を推奨 | **第一候補として維持**。ただし最終判断はブラウザ＋Xperia 実 DNG 検証の後 |
| **B. FlashRaw**（同作者の後継） | Rust 製 WASM RAW デコーダ。npm パッケージ `flashraw` 0.7.0、ライセンス **MIT OR Apache-2.0**（`npm view flashraw` で確認）。README の API は `FlashRaw.open(bytes)` → `metadata` / `decode({output:'rgba8'})` 形式 | ライセンスが寛容で配布判断が単純。作者が積極的に推奨。Node / ブラウザ両対応を謳う | バージョン 0.7.0 と若く、本プロジェクト要件（Black/White Level、CFA、リニア出力、ガンマ無効化）への対応は**未調査**。npm 展開サイズが約32MB と大きい（複数ターゲット同梱のためとみられるが内訳未確認）。LibRaw と結果が一致する保証はない | **対抗候補として次点調査に値する**。特にライセンス方針で LibRaw が難しくなった場合の受け皿。本スパイクでは未検証 |
| **C. 自前 DNG パーサ**（TIFF/DNG タグ解析＋圧縮展開＋モザイク取り出しまで） | DNG は TIFF ベースで仕様が公開されており、BlackLevel / WhiteLevel / CFAPattern / ColorMatrix 等のタグを直接読める | 5.2 のメタデータ要件（特にチャンネル別 Black Level や OpcodeList）を**完全に自前で制御**できる。LibRaw のライセンス問題を回避できる。`rawImageData()` 相当（モザイク＋タグ）だけなら実装範囲は限定的 | 圧縮形式（無圧縮 / Lossless JPEG / lossy 等）ごとの展開実装が必要で、Xperia の DNG がどの圧縮か未確認な現時点では工数を見積もれない。デモザイク参照実装としては使えない | **LibRaw-Wasm との併用が現実解の見通し**: デコードは A、メタデータの厳密取得（cblack 等 A で取れない項目）は C で補うハイブリッドを検討する価値がある。全面的な置き換えは現時点では判断しない |
| **D. dcraw 系の他 WASM 移植 / サーバ側デコード** | — | — | 仕様書6.1 の「端末内で処理を完結させ、RAW をサーバーへ送信しない」原則とサーバ方式は衝突する。他移植は未調査 | 現時点では不採用（調査もしていない） |

---

## 6. 残課題リスト

### 6.1 本人の実 DNG が必要な項目（本人の作業: Xperia 実 DNG の入手が前提）

1. **Xperia 実 DNG のデコード可否**: `open` / `metadata` / `imageData` / `rawImageData` が実 DNG で通るか。圧縮形式とファイルサイズの確認を含む。
2. **Black Level の実値確認**: 実 DNG の BlackLevel タグ（スカラーかチャンネル別か、RepeatDims の有無）と `color_data.black` / `dng_levels.dng_black` の一致確認。チャンネル別だった場合の取得方法（自前パーサ併用か）の決定。
3. **White Level の実値確認**: タグ値と `maximum` / `dng_whitelevel` の対応（スケーリング規則の確定）。
4. **CFA パターンの実値確認**: `filters` / `cdesc` から導いたパターンと DNG の CFAPattern タグの一致確認。
5. **リニア性の実測**: 既知の露光系列（グレーカード／ステップウェッジを露光量を変えて撮影した実 DNG 系列）で、設定セット B の出力が露光量に比例するか（仕様書5.2「LibRawの出力が実際にリニアであることをテストデータによって確認する」への対応）。
6. **OpcodeList / GainMap の有無**: 実 DNG にレンズシェーディング等のオプコードが含まれるか、含まれる場合に LibRaw-Wasm が適用するのか無視するのか。
7. **端末性能・メモリ実測**: Xperia 実機 Chrome で実 DNG（フル解像度）のデコード時間・ピークメモリを測る。

### 6.2 実 DNG が無くても進められる項目

8. **ブラウザ統合スパイク**: Vite + 本パッケージで Worker / wasm 配信 / COOP・COEP ヘッダが成立するか（対象ファイルは同梱 ARW でよい）。リポジトリ同梱の統合テスト（Playwright）を本プロジェクト環境で再実行することも含む。
9. **`gamm` 仕様の原文確認**: LibRaw 本体のドキュメント／ソースで `gamm[6]` の各要素の意味を確認し、「ガンマ 1.0 を保証する設定」を確定する。併せて `aber` 等の配列長不整合の洗い出し。
10. **ライセンス方針の決定**: LibRaw 本体について LGPL v2.1 と CDDL v1.0 のどちらで使うか、WASM 配布形態での義務の確認（仕様書セクション8の宿題）。結果次第では FlashRaw（候補 B）の評価を昇格させる。
11. **FlashRaw の要件対応調査**: 候補 B について、Black/White Level・CFA・リニア出力の API 有無を型定義レベルで確認する。
12. **呼び出し順序・運用規約の確定**: モザイク用と処理済み用でインスタンスを分ける、`open()` にはコピーを渡す、等の利用規約を `src/engine/raw/` の設計に反映する。
13. **npm 配布物とリポジトリ配布物の wasm 差分**: sha256 不一致の理由確認（再現性のあるビルドか）。必須ではないが、バージョン固定方針に影響する。

---

## 8. 追記（2026-12-09）: 実 DNG 入手と自前デコーダの採用・検証

本人の優先指示により DNG 対応を前倒しで実装した。本書の候補C（自前 DNG パーサ）を主経路に採用し、`src/engine/raw/dng.ts` として実装した。LibRaw-Wasm を主経路にしなかった理由は次の2点で、いずれも本書の指摘に沿う。

1. **Cross-Origin Isolation**: LibRaw-Wasm の WASM は `USE_PTHREADS=1` ビルドで、初期化に SharedArrayBuffer が必要になる。公開先の GitHub Pages では COOP/COEP ヘッダを設定できないため、その環境では起動できない見通し。自前デコーダは通常の TypeScript で、隔離なしで動作する。
2. **配布経路**: WASM バイナリ（約1.4MB）は本プロジェクトの GitHub 連携 push（テキスト前提）では扱えず、dist にバンドルしても gh-pages へ配置できない。自前デコーダはバイナリを含まない。あわせて、LGPL/CDDL のバイナリ配布条件の判断も DNG 経路については不要になった。

### 8.1 実サンプルの実測（残課題 6.1 の一部消化）

対象: `samples/20261205_155158.DNG`（本人の Xperia、Sony XQ-DE44、2026-12-05 撮影。リポジトリには含めない）。

| 項目 | 実測値 |
|---|---|
| 寸法 / 形式 | 4000×3000、BitsPerSample 16（実データは 10bit 域）、Compression=1（無圧縮）、ストリップ格納（1行/ストリップ、全3000本） |
| CFA | RGGB（CFAPattern [0,1,1,2] + CFAPlaneColor [0,1,2]） |
| Black Level | BlackLevelRepeatDim [2,2]、値は全位置 0（チャンネル別だが全て 0） |
| White Level | 1023（スカラー）。タグ値と生データの最大値が一致 |
| 色タグ | ColorMatrix1（D65）/ ColorMatrix2（StdA）、ForwardMatrix1/2、AsShotNeutral [0.5676, 1, 0.5926] あり |
| OpcodeList | OpcodeList2 / OpcodeList3 あり（GainMap 等を含むとみられる）。自前デコーダは**適用しない**（存在のみ記録） |
| 撮影情報 | ISO 200、1/30 s、F1.9、焦点距離 6.08 mm、露出補正 -1.33 EV |
| モザイク統計（生値） | R: min 0 / max 1023 / mean 29.01、G1: mean 37.44、G2: mean 37.33、B: min 0 / max 1023 / mean 36.07 |
| 飽和率 | 生値 ≥1023 の画素は全体の 0.489% |
| デコード出力（256×192 縮小、WB＋ForwardMatrix1→XYZ(D50)→Bradford→linear sRGB 後） | チャンネル平均 R 0.0514 / G 0.0224 / B 0.0782。最小値は行列変換由来の小さな負値（G で -0.497）、最大値は WB ゲインで 1 を超える（B で 2.71）。輝度化時は負値を 0 にクランプ |
| デコード時間 | 縮小デコード（統計込み）Node 上で約 2.0〜4.1 秒（Vitest 実行時計測） |

モザイク統計は Python による独立集計と TypeScript 実装の両方で一致を確認した（`tests/integration/dng-sample.test.ts`、サンプルが無い環境ではスキップ）。合成 DNG による単体テスト（`tests/unit/dng.test.ts`）で、位置別 Black Level の適用・双一次デモザイク・圧縮 DNG の明示エラーを検証している。

### 8.2 残課題の更新

- 6.1-1（実 DNG のデコード可否）: **消化**（無圧縮ベイヤー DNG として成立）。
- 6.1-2 / 3 / 4（Black / White / CFA の実値）: **消化**（上表。Black は全位置 0、White はタグ=実最大値で一致、CFA は RGGB）。
- 6.1-5（リニア性の露光系列実測）: 未実施。実 DNG の露光系列が別途必要。
- 6.1-6（OpcodeList）: 存在は確認。適用するか否かは未決定（現行は無視し、UI にその旨を表示）。
- 6.1-7（端末性能）: 未実施。ブラウザ実機（Xperia Chrome）での動作確認も未実施で、公開 URL での確認が残る。
- 圧縮 DNG（Lossless JPEG 等）は未対応で、読み込むと明示エラーになる。Xperia の他モードや他機種の DNG を扱う段階で再検討する。
- DefaultCropSize（3984×2984、原点 (8,8)）は現行デコーダでは適用せず ActiveArea 全体を使う。切り抜きの扱いは未決定。

---

## 7. 出典一覧

- LibRaw-Wasm リポジトリ: https://github.com/ybouane/LibRaw-Wasm （clone 時 HEAD `909d3ff518958d4c28e64d0293be00fc3ab33685`）— `readme.md`、`package.json`、`index.js`、`worker.js`、`index.d.ts`、`libraw_wrapper.cpp`、`compileLibraw.sh`、`build.js`、`test/integration/decode.test.mjs`、`test/integration/make_lossy_dng.py`、`example-sony.ARW`、`test/integration/lossy.dng`
- LibRaw 本体 0.22.1 のバージョン／ライセンス文: リポジトリ同梱 `includes/libraw/libraw_version.h`
- LCMS のライセンス文: リポジトリ同梱 `includes/lcms2.h`
- npm レジストリ: `npm view libraw-wasm`（version 1.6.0、license ISC、unpackedSize 2,073,506）、`npm view flashraw`（version 0.7.0、license MIT OR Apache-2.0、unpackedSize 32,132,681）— いずれも 2026-12-08 に取得
- スパイク実測: `/tmp/libraw-spike/test1-import.mjs` 〜 `test8-order.mjs` と結果テキスト（`test6-result.txt`、`test7-result.txt`）。環境 Node.js v24.22.1 / npm 10.9.4
- プロジェクト仕様: `docs/spec.md` セクション5.2 / 6.1 / 8、`docs/phase0-plan.md` 項目3
