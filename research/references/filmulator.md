# Filmulator 現像シミュレーションモデル分析

- 対象: Filmulator（filmulator-gui） https://github.com/CarVac/filmulator-gui
- 分析日: 2026-12-08
- 分析対象コミット: `57fbaec57555432d86d3aa632990cd8fa09114ad`（2026-04-04 "Merge branch 'dev' for 0.12"）
- バージョン: 0.12.0（`CMakeLists.txt:8` の `project(Filmulator VERSION 0.12.0)`）
- 精読ファイル: `filmulator-gui/core/filmulate.cpp`、`develop.cpp`、`diffuse.cpp`、`layerMix.cpp`、`agitate.cpp`、`exposure.cpp`、`filmSim.hpp`、パラメータ定義 `filmulator-gui/ui/parameterManager.*`、デフォルト値 `filmulator-gui/database/dbSetup.cpp`

行番号はすべて上記コミット時点のもの。

---

## 1. プロジェクト概要と構成

Filmulator はデジタルカメラの RAW ファイルを入力し、「同じ光で露光されたフィルムを現像した」という物理的アナロジーで画像を生成する RAW 現像ソフトである（`README.md` 冒頭）。C++（core）+ Qt/QML（UI）構成で、画像処理パイプラインは `filmulator-gui/core/imagePipeline.cpp`、現像シミュレーション本体は `core/filmulate.cpp` の `ImagePipeline::filmulate()` にある。

現像シミュレーション関連の構成:

| ファイル | 役割 |
|---|---|
| `core/filmulate.cpp`（242行） | 全体制御。初期化、時間ループ（develop→diffuse→layer_mix→agitate の反復）、最終濃度計算 |
| `core/exposure.cpp` | 入力画像→「活性化した結晶数/ピクセル」への変換（露光に相当） |
| `core/develop.cpp` | 化学反応ステップ。結晶半径の成長、現像液・銀塩の消費 |
| `core/diffuse.cpp` | 現像液濃度の2次元拡散（ガウシアンぼかしの近似） |
| `core/layerMix.cpp` | 活性層（フィルム近傍）とリザーバー（バルク液）の間の連続的混合 |
| `core/agitate.cpp` | 撹拌。活性層とリザーバーの濃度を完全均一化 |
| `core/filmSim.hpp` | 上記関数の宣言と `filmulateParams` 構造体（旧定義） |

ほかに `filmulator-gui/Halide/` に Halide による別実装（`filmulate.cpp`、`develop.cpp` 等）が存在するが、本分析では `core/` 版を対象とした。

処理の流れ（`filmulate.cpp`）:

1. `exposure()` で入力画像（RGB、各色が独立した「層」として扱われる）を活性結晶数に変換する。
2. 状態を初期化する: 結晶半径 `crystal_radius`（色別、初期値 `initial_crystal_radius`）、現像液濃度 `developer_concentration`（**全色で共有する1枚の2次元場**）、銀塩密度 `silver_salt_density`（色別）。
3. リザーバー濃度 `reservoir_developer_concentration`（スカラー）を初期濃度で初期化する。
4. `development_steps` 回のループで develop → diffuse → layer_mix →（周期的に）agitate を繰り返す（Operator Splitting の一種）。
5. 出力「濃度」 = `crystal_radius^2 × active_crystals_per_pixel`（`filmulate.cpp:233`）。

## 2. 現像モデルの要点

### 2.1 状態変数

| 変数 | 次元 | 意味 |
|---|---|---|
| `crystal_radius` r | ピクセル×3色 | 現像銀結晶の半径（種から成長） |
| `active_crystals_per_pixel` N | ピクセル×3色 | 露光で活性化した結晶数（現像中は不変） |
| `silver_salt_density` S | ピクセル×3色 | 未反応の銀塩（ハロゲン化銀）の面密度。色層ごとに独立 |
| `developer_concentration` C | ピクセル（単一場） | フィルム近傍の活性層内の現像液濃度。全色層で共有 |
| `reservoir_developer_concentration` C_res | スカラー | バルク液（リザーバー）の濃度 |

抑制物質（現像生成物・臭化物等）に相当する状態変数は**存在しない**。温度も変数として持たない（現像液の種類・希釈・温度の概念はない）。

### 2.2 露光（活性結晶数の決定）— `exposure.cpp`

入力値（0〜65535 スケール）に対し、toe（シャドウ側の足）と rolloff（ハイライト側の肩）を有理関数型のソフトニーで変形し、`crystals_per_pixel` を掛けて活性結晶数とする。決定的（確率的ではない）変換であり、潜像形成の確率モデルではない。ハイライト域では色チャンネル間のクロストーク（`highlight_crosstalk`）も加わる。

注意点として、`exposure.cpp:33` で `crystals_per_pixel *= 0.00015387105f;` という係数が掛けられており、コメントには "Magic number mostly for historical reasons" と明記されている。

### 2.3 結晶成長と消費（反応ステップ）— `develop.cpp`

1ステップ（時間幅 `timestep`）の更新は陽的オイラー法:

- 成長速度（`develop.cpp:71`、色 ch ごと）:
  - `dr_ch = C · S_ch · crystalGrowthConst · timestep`（コード内では `cgc = crystalGrowthConst*timestep`、`develop.cpp:39`）
  - すなわち **dr/dt = k_g · C · S**。半径の成長速度が現像液濃度と残存銀塩量の積に比例する。
- 体積増分（`develop.cpp:82-87` 付近）: `dV_ch ∝ dr_ch · r_ch^2 · N_ch`（球の表面積 4πr²·dr から定数を落とした形。コメントで定数を「shuffle した」と明言）。
- 現像液の消費（`develop.cpp:94`）: `C -= dcc · (dV_R + dV_G + dV_B)`、ここで `dcc = 2·developerConsumptionConst / (activeLayerThickness·3)`（`develop.cpp:40`）。3色層が1つの現像液場を共有して奪い合うため、**大面積の高濃度域ほど現像液が枯渇し成長が鈍る**（全体コントラスト圧縮の起源）。消費後に `C` は 0 でクランプされる（`develop.cpp:99`）。
- 銀塩の消費（`develop.cpp:104`）: `S_ch -= sscc · dV_ch`、`sscc = 2·silverSaltConsumptionConst`（`develop.cpp:41`）。銀塩は色層ごとに独立に枯渇する。**銀塩側には負値クランプがない**（後述の注意点参照）。

反応は露光部（N が大きい場所）ほど速く進み、現像液と銀塩の双方の枯渇で自己抑制される。生成物による抑制項はないため、抑制は「枯渇」のみで表現される。

### 2.4 拡散 — `diffuse.cpp`

現像液濃度 C のみが拡散する（銀塩・生成物は拡散しない）。実装は拡散方程式の格子離散化ではなく、**ガウシアンぼかしの畳み込み**である:

- 1ステップのぼかし標準偏差（`diffuse.cpp:50`）: `σ = sigma_const · pixels_per_millimeter · sqrt(timestep)`（ピクセル単位）。
  - mm 単位に直すと σ_mm = sigma_const·sqrt(timestep)。拡散方程式 ∂C/∂t = D∇²C の基本解の分散増分 2D·Δt と対応づければ、有効拡散係数 **D_eff = sigma_const² / 2**（mm²/時間単位）という解釈が可能（これは本分析による対応づけであり、コード内に D の明示はない）。
- ガウシアンは分離可能な2回の1次元畳み込みで実行し、各1次元は **box blur 7回反復**（`ORDER 7`、`diffuse.cpp:24`）で近似する。box 幅は `convlength = floor(sqrt(σ²·12/ORDER + 1))`（`diffuse.cpp:58`、box blur 反復による分散の加算公式に基づく）。
- 境界条件は鏡像パディング（reflect）で、質量保存的な平均操作である。
- 代替実装として IIR ガウシアン（`diffuse_short_convolution`、Young–van Vliet 型）も同ファイルにあるが、`filmulate.cpp` ではコメントアウトされ未使用。

拡散により現像液が高濃度域（枯渇域）へ周囲から補給され、同時に枯渇の「窪み」が空間的に広がる。これが隣接効果（エッジ効果・局所コントラスト増強）の起源である。

### 2.5 バルク液との混合 — `layerMix.cpp`

毎ステップ、活性層とリザーバーの間で連続的な濃度交換を行う:

- 層内残留率（`layerMix.cpp:40`）: `layer_mix = layerMixConst ^ (timestep / layerTimeDivisor)`。
- 更新（`layerMix.cpp:45,61` 付近）: `C_new = C · layer_mix + (1 − layer_mix) · C_res`。
- リザーバー側は、層へ流入した現像液の総量に活性層厚・面積・リザーバー厚で換算した分だけ濃度を下げ、**系全体の現像液量（濃度×体積）を保存する**（`layerMix.cpp:71,80`）。ただし著者自身がコメントで "Now, we must adjust sum to ensure that the parameters are orthogonal. It's sketchy, okay?" と断っている近似である。

UI 上は `layerMixConst` が "Drama" スライダー（`qml/filmulator-gui/EditTools.qml:883` 付近）に対応し、混合が弱い（=リザーバーから補給されにくい）ほど枯渇効果が強く出る、というのが実質的な主調整パラメータになっている。

### 2.6 撹拌 — `agitate.cpp`

- 発火タイミング（`filmulate.cpp:104-114,200`）: `agitate_period = floor(development_steps / agitate_count)` ステップごと。ただし位相を半周期ずらすため、現像の最初と最後には起きず中盤に起きる。
- 処理内容（`agitate.cpp:29-36`）: 活性層全体とリザーバーの現像液総量を体積重みで合算し、**全ピクセルの濃度をリザーバー濃度と等しい一様値に置き換える**（完全混合の瞬時近似）。物質量は保存される。
- `agitate_count = 0` の場合は周期が `3*development_steps` となり実質発火しない（`filmulate.cpp:112`）。UI ではこれが "Overdrive Mode"（枯渇効果を最大化するスイッチ）に対応する（`EditTools.qml` の `overdriveSwitch`）。

### 2.7 スケーリングと時間離散化 — `filmulate.cpp`

- `pixels_per_millimeter = sqrt(npix / film_area)`（`filmulate.cpp:100`）。拡散の長さスケールはピクセル数ではなくフィルム面積（mm²）で決まるため、解像度を変えても拡散の物理スケールが保たれる設計になっている。
- リザーバー厚はフィルム面積に比例してスケールする: `reservoir_thickness *= film_area / 864`（`filmulate.cpp:95-96`、864 = 36×24mm）。「フィルム面積が変わっても明るさが変わらないように」という意図がコメントにある。
- `timestep = total_development_time / development_steps`（`filmulate.cpp:104`）。ループは `i <= development_steps` で、ステップ数+1 回実行される。
- 時間の単位は無名のシミュレーション単位であり、実時間（分）との対応は与えられていない。

### 2.8 出力濃度

最終出力は `density = r² · N`（`filmulate.cpp:233`）。コメントによれば「結晶や色素雲の重なりは存在しないと仮定」。これは光学濃度 D = −log₁₀(τ) ではなく、被覆率に比例する量であり、その後のパイプライン（`imagePipeline.cpp:1704` 付近）で whitepoint/blackpoint やトーンカーブによって表示画像へ変換される。

### 2.9 パラメータ一覧（デフォルト値は Default プロファイル）

出典: `filmulator-gui/database/dbSetup.cpp` の bindValue 行。単位はコード内でも定義されておらず、すべて無次元のシミュレーション量である。

| パラメータ | デフォルト | 出典 | 意味 |
|---|---|---|---|
| initialDeveloperConcentration | 1.0 | dbSetup.cpp:253 | 現像液濃度の初期値（層・リザーバー共通） |
| reservoirThickness | 1000.0 | dbSetup.cpp:255 | リザーバー（バルク液）の厚さ≒体積パラメータ |
| activeLayerThickness | 0.1 | dbSetup.cpp:257 | 活性層の厚さ。コメントに「上記と同じ単位かは不明（I think. Maybe. -CV）」とある |
| crystalsPerPixel | 500.0 | dbSetup.cpp:259 | 活性化しうる結晶数/ピクセルの尺度（exposure でマジック係数が掛かる） |
| initialCrystalRadius | 0.00001 | dbSetup.cpp:261 | 活性化直後の結晶半径（種） |
| initialSilverSaltDensity | 1.0 | dbSetup.cpp:263 | 銀塩の初期面密度 |
| developerConsumptionConst | 2,000,000 | dbSetup.cpp:265 | 現像液消費の速度定数 |
| crystalGrowthConst | 0.00001 | dbSetup.cpp:267 | 結晶成長の比例定数 |
| silverSaltConsumptionConst | 2,000,000 | dbSetup.cpp:269 | 銀塩消費の速度定数 |
| totalDevelopmentTime | 100.0 | dbSetup.cpp:271 | 現像総時間（シミュレーション単位） |
| agitateCount | 1 | dbSetup.cpp:273 | 現像中の撹拌回数 |
| developmentSteps | 12 | dbSetup.cpp:275 | 時間ステップ数（デフォルトでは総時間100を12分割） |
| filmArea | 864.0 | dbSetup.cpp:277 | フィルム面積 mm²（36×24mm） |
| sigmaConst | 0.2 | dbSetup.cpp:279 | 拡散の広がりを決める定数（D_eff = sigmaConst²/2 と解釈可能） |
| layerMixConst | 0.2 | dbSetup.cpp:281 | 層‐リザーバー混合の強さ（UI名 "Drama"） |
| layerTimeDivisor | 20.0 | dbSetup.cpp:283 | 層内拡散と層‐リザーバー混合の時間比の調整 |
| rolloffBoundary | 51275 | dbSetup.cpp:285 | 露光のハイライト・ロールオフ開始点（0〜65535スケール） |
| toeBoundary | 0.0 | dbSetup.cpp:319 | 露光の toe 開始点 |
| highlightCrosstalk | 0.0 | dbSetup.cpp:338 | ハイライトの色チャンネル間クロストーク |

## 3. 本プロジェクト仕様書 5.6・5.7 との対応・差異

### 3.1 対応関係

| 仕様書（docs/spec.md 5.6/5.7）の要素 | Filmulator の対応物 |
|---|---|
| A: 現像可能な未反応銀塩量 | `silver_salt_density` S（ただし意味は「成長の燃料となる銀塩プール」で、結晶ごとの未反応量ではない） |
| C: フィルム近傍の現像主薬濃度 | `developer_concentration`（活性層の2次元場） |
| M: 生成された金属銀量 | 直接は持たず、結晶半径 r と活性結晶数 N から `r²·N` として出力段で構成 |
| C_bulk: バルク現像液濃度 | `reservoir_developer_concentration`（スカラー一様場） |
| ∂C/∂t の拡散項 D_C∇²C | `diffuse()` のガウシアン畳み込み（σ²∝Δt の拡散近似） |
| 反応による消費 −αR | `develop()` の現像液消費（dV 比例） |
| 交換項 q(C_bulk − C) | `layer_mix()`（割合ベースの交換＋リザーバーの質量収支） |
| 撹拌時の物質移動増加（5.7） | `agitate()`（瞬時・完全均一化という極限形） |
| バルク液の消費計算（5.7） | layer_mix と agitate の双方でリザーバー濃度を質量収支で更新 |
| Operator Splitting（仕様書 6.3） | develop→diffuse→layer_mix→agitate の逐次適用そのもの |

### 3.2 差異

1. **反応速度式の形が違う。** 仕様書は R = k(T)·C·A/(1+βB)（銀塩量 A に比例し、生成物 B で抑制）。Filmulator は dr/dt = k_g·C·S で、成長する量は結晶の「半径」であり、実際に銀が増える量は r²·dr·N（表面積×活性結晶数）に比例する。幾何学的成長（大きい結晶ほど速く太る）を含む点が本質的に異なる。
2. **抑制物質 B がない。** 臭化物等の現像生成物による抑制・その拡散（∂B/∂t）は実装されていない。抑制は現像液と銀塩の枯渇のみ。
3. **温度依存性がない。** Arrhenius 項はなく、温度・現像液の種類・希釈の概念自体がない。パラメータは単一の「汎用現像液」の調整値。
4. **潜像形成が確率モデルでない。** 活性結晶数は入力輝度の決定的関数（toe/rolloff 付き）。仕様書 5.5 のポアソン閾値モデルとは別物で、粒状性はこのモデルからは生じない（結晶はピクセル内の連続量として扱われる）。
5. **カラーの扱い。** RGB 3層が銀塩を個別に持ち現像液を共有する構造はあるが、分光感度・色素・カプラーはなく、あくまで「3チャンネルの単色層の重なり」である。仕様書 5.13 のカラーモデルとは別物。
6. **出力が光学濃度でない。** r²·N は被覆率比例量で、D = −log₁₀(τ) への変換や H&D 校正はパイプライン側のトーンカーブ任せ。仕様書 5.9 の濃度モデルとは接続方法を設計し直す必要がある。
7. **単位系がない。** 時間・濃度・厚さすべて無次元で、実測（現像時間 分、温度 ℃、フィルム固有データ）への校正経路が用意されていない。仕様書 2.3 の精度分類では全パラメータが Approximation〜Experimental 相当になる。
8. **停止・定着・水洗はない。** 現像のみで、工程の状態遷移は扱わない。

## 4. 採用すべき点

1. **二層構造（活性層＋リザーバー）の質量収支モデル。** 仕様書 5.7 の「反応・拡散層＋バルク液＋有効混合モデル」という方針を、実装可能な最小形で具体化している。特に layer_mix / agitate の双方でリザーバー濃度を総量保存で更新する点は、本プロジェクトの Mass Balance テスト（仕様書 9章）の原型にできる。
2. **拡散をガウシアン畳み込みで解く方法。** box blur 反復による分離型ガウシアンは、陽的差分法の CFL 条件（Δt ≤ Δx²/2D）を回避でき無条件に安定で、WebGPU のコンピュートシェーダにも移植しやすい。σ を物理スケール（mm）基準で決め解像度非依存にする設計（`pixels_per_millimeter`）は仕様書 6.3 の「解像度によって物理スケールが変わらない」要件と一致する。
3. **Operator Splitting のステップ構成。** 反応→拡散→交換→撹拌を分離する構造は仕様書 6.3 の方針そのもので、CPU 参照実装の骨格として妥当。
4. **撹拌の「瞬時完全混合」近似。** 初期段階では流体計算なしで撹拌を物質移動の極限操作として表す割り切りは、仕様書 5.7 の「初期段階では流体力学シミュレーションを必要としない」と一致する。撹拌を現像の中盤に配し最初と最後に置かない運用も、実際の撹拌プロトコル（初期撹拌・間欠撹拌）へ拡張する際の参考になる。
5. **現像液の共有による色層間相互作用。** モノクロ版でも「共有資源の枯渇」という考え方は、将来の層間効果（仕様書 5.13）の素地になる。

## 5. 注意点

1. **パラメータに物理的根拠・単位がない。** デフォルト値は見た目の調整で決められたものとみるべきで、実在の現像液（D-76 等）の定数として流用できない。開発者自身のコメントにも不確かさが残されている（activeLayerThickness の単位について dbSetup.cpp:256-257、layer_mix の収支調整について layerMix.cpp の "It's sketchy" コメント、exposure のマジック係数 exposure.cpp:33）。本プロジェクトでは精度分類 Approximation/Experimental として扱い、TRI-X + D-76 の特性曲線で再校正することが前提になる。
2. **数値安定性は「クランプ頼み」の部分がある。** 反応ステップは陽的オイラーで、消費定数が大きい（2×10⁶）ため、現像液濃度は負値を 0 にクランプすることで破綻を防いでいる（develop.cpp:99）。一方、銀塩密度にはクランプがなく、条件によっては負値になり得、その場合 dr が負（結晶が縮む）方向に働く。ステップ数への依存性（デフォルト12ステップという粗さ）も含め、本プロジェクトでは Time Step Test で収束を確認すべき。
3. **拡散は現像液のみ。** 銀塩は不動、生成物は存在しないため、実際の隣接効果のうち生成物拡散に由来する部分（エッジ効果の一部）は再現できない。仕様書 5.6 の B の拡散を入れる場合は別途設計が必要。
4. **「濃度」出力の物理的意味が弱い。** r²·N は重なりを無視した被覆率であり、高濃度域で飽和の仕方が実際の光学濃度と異なる。仕様書 5.9 の校正関数へ接続するには変換層が要る。
5. **現像時間と実時間の対応がない。** totalDevelopmentTime=100（無単位）を実フィルムの現像時間（分）に読み替える根拠はコード内にない。時間軸の校正は本プロジェクト側で行う必要がある。

## 6. ライセンス確認

- リポジトリ直下の `LICENSE` は **GNU General Public License v3**（"either version 3 of the License, or (at your option) any later version"、すなわち GPL-3.0-or-later）。ファイル冒頭の著作権表示は "Copyright ©2014 Omer Mano and Carlo Vaccari"（各ソースファイルのヘッダは 2013 表記）。`LICENSE.txt` も同内容（文字コード差異のみ）。
- 本プロジェクトへの影響:
  - **コードの流用（コピー・改変・リンク）は GPL のコピーレフト対象**になる。改変物を配布する場合、全体を GPLv3 以後の条件で公開し、対応ソースコードの提供、著作権表示とライセンス文の保持が必要になる。
  - 本プロジェクトはブラウザアプリ（JavaScript/WebGPU コードをユーザーの端末へ配信する形態）であり、配信は GPL 上の「conveyance」に当たるため、Filmulator のコードを移植・翻訳（C++→TypeScript/WGSL 等）して組み込んだ場合、その成果物にも GPL の義務が及ぶと考えるべきである。
  - **数式・アルゴリズムの「考え方」自体は著作権の対象外**であり、本ノートのようにモデル構造（状態変数、二層モデル、拡散の畳み込み近似等）を独自に再実装するクリーンルーム方式であれば、GPL の伝播を受けずに済むのが一般的な理解である。ただしコード表現の複写（定数の組み合わせやコメントを含む逐語移植）は避け、パラメータ値も実測・校正で独自に決めるべきである。
  - 判断材料の結論: **モデルと構造は参考にして独自実装する。コードの直接流用は、本プロジェクト全体を GPL で公開する方針を先に決めない限り行わない**（仕様書 8章末尾の注意書きとも一致する）。
