# Spektrafilm 調査ノート

- 対象: Andrea Volpato, spektrafilm — https://github.com/andreavolpato/spektrafilm
- 調査日: 2026-12-08
- 調査方法: リポジトリを `/tmp` に `git clone --depth 1` し、README・主要ソース・データ・LICENSE を直接読んだ（ブラウザ経由の要約ではない）。
- 調査時点のスナップショット: commit `3bb2c2d2801ff68b92019cf1dbcbb133d60832bc`（2026-06-07, "fix: vlog midgray exposure"）。`pyproject.toml` のバージョンは `0.3.4`、`CITATION.cff` の version は `0.3.2` と一致していない。README 冒頭に「2026/05/28 big git history cleanup (140MB -> 45MB) --> please reclone!」とあり、開発速度が速く構成が変わりやすい前提で読むこと。
- 本プロジェクトでの位置づけ: 仕様書 `docs/spec.md` セクション8「優先度S」。カラー拡張（セクション5.13）時に重点参照。

## 1. プロジェクト概要

README の自己定義（冒頭）:

> "An exploration of how to make good use of spectroscopic data from manufacturer datasheets in an end-to-end, physically based model with spectral calculations, with the goal of turning that data into convincing film, print, and scan renderings"

要点:

- メーカーのデータシートから得た分光データを、フィルム露光→ネガ→印画紙プリント→スキャンまで一貫した物理ベースの分光計算で使う「リファレンス実装」（Python）。他の実装（vkdt の Vulkan 実装、OFX プラグイン、Rust 実装、ART の LUT ブリッジ）が README でスピンオフとして挙げられているが、本リポジトリがモデルの本家と位置づけられている。
- 目的は汎用的な「フィルム風ルック」の模倣ではなく、測定に基づき実在材料の振る舞いを予測するモデルであることが README で明言されている。
- 構成は `src/` 配下の3パッケージ（`src/spektrafilm/README.md` およびルート README "Package layout"）:
  1. `spektrafilm` — ランタイム（物理パイプライン本体）。リニア入力→リニア出力で、GUI・LUT には依存しない。
  2. `spektrafilm_gui` — Qt（PySide6）+ napari のデスクトップ GUI。エントリポイント `spektrafilm`。
  3. `spektrafilm_lut_creator` — LUT ベイク + QA + OCIO 設定出力。`.cube` / `.3dl` / Hald-CLUT PNG を 1〜4 LUT トポロジーで生成。エントリポイント `spektrafilm-lut`。
- 依存方向は一方向: GUI と LUT creator が `spektrafilm` に依存し、`spektrafilm` は上位パッケージを import しない。
- 技術条件: `pyproject.toml` より Python `~=3.13`、主要依存は NumPy `~=2.4`、SciPy `~=1.17`、`colour-science ~=0.4.6`、Numba、OpenImageIO、rawpy など。性能について README は「6 MP 画像で概ね10秒（作者のラップトップ）」「フル解像度書き出しは現状とても遅い」と述べている。
- ランタイムの契約（`src/spektrafilm/README.md` "The contract"）: 入出力とも「名前付き原色のリニア RGB」。ガンマ・ログ曲線・表示ホワイトポイントを計算に焼き込まない。タップ（中間点）経由で `log_e_film`、`cmy_film`、`log_e_print`、`cmy_print` など内部状態にも入出力できる。

## 2. 計算パイプライン

実装の骨格は `src/spektrafilm/runtime/pipeline.py`（`SimulationPipeline`）で、トポロジーはタップ間の Node 列として宣言される。通常経路（プリントまで）:

```
rgb_in
  → preprocess（自動露光・クロップ/リスケール）
  → filming.expose   : RGB_PRE → LOG_E_FILM
  → filming.develop  : LOG_E_FILM → CMY_FILM
  → printing.expose  : CMY_FILM → LOG_E_PRINT
  → printing.develop : LOG_E_PRINT → CMY_PRINT
  → scanning.scan    : CMY_PRINT → RGB_OUT
```

`io.scan_film` が有効な場合は printing を飛ばし、`CMY_FILM → scanning.scan_film → RGB_OUT` となる。

### 2.1 Filming（フィルム露光と現像）— `runtime/stages/filming.py`

1. **RGB → フィルム RAW（分光アップサンプリング）**: フィルムの分光感度 `10 ** log_sensitivity` に対し、入力リニア RGB から「フィルムが見たであろう」3チャンネルの露光量（raw）を復元する。方式は `settings.rgb_to_raw_method` で選択し、デフォルトは `hanatos2025`、代替は `mallett2019`（`runtime/params_schema.py`、`utils/spectral_upsampling.py`）。Hanatos 方式は xy 色度に対する放射スペクトルの係数 LUT（後述）を使う。UV/IR カットフィルター指定時は基準光源で正規化したバンドパス補正も入る。
2. **露光補正と光学効果**: `exposure_compensation_ev` を乗算し、ハイライトブースト、ディフュージョンフィルター（µm 単位）、レンズぼけ（µm 単位）、ハレーション（`apply_halation_um`）を物理寸法ベースで適用する。いずれもピクセルではなく µm と `pixel_size_um` でパラメータ化されている点が重要。
3. **対数露光へ**: `log10(max(raw,0)+1e-10)` を `LOG_E_FILM` とする。
4. **現像（develop）** — `model/develop.py` の `develop()`:
   - 特性曲線（density curves）を log 露光で補間し CMY 濃度を得る（`develop_simple` / `interpolate_exposure_to_density`）。
   - DIR カプラー補正（`model/couplers.py`、次節）。
   - グレイン付与（`model/grain.py` の `apply_grain`、後述）。

### 2.2 Printing（印画紙への焼き付け）— `runtime/stages/printing.py`

1. ネガの CMY 濃度を色素の分光濃度へ変換: `compute_density_spectral`（`model/develop.py`）が `density_spectral(λ) = Σ_ch density_cmy[ch] × channel_density[ch](λ) + base_density(λ)` を計算する（opt_einsum の contract）。
2. 引き伸ばし機光源（デフォルト系はタングステンハロゲン + Schott KG3 熱吸収フィルター相当の `TH-KG3`、`model/illuminants.py`）に二色性（dichroic）フィルターを適用した分光分布をネガに透過させ（`density_to_light`）、印画紙の分光感度と積分して印画紙の raw 露光を得る。中間グレー（0.184）のネガ濃度を基準に露光係数を幾何平均で正規化する仕組みがあり、Y/M フィルターシフトは「基準光源で撮った18%グレーが最終プリントでニュートラルになる位置」からのステップ数として定義される（README GUI 節）。
3. プリフラッシュ（`preflash_exposure > 0` のとき、ベース濃度越しの追加露光）を加算できる。
4. 印画紙の現像はフィルムと別経路: `develop_print_morph` が印画紙プロファイルの `density_curves_model`（パラメトリックな CDF 型モデル）へ「曲線モーフ」パラメータを適用してから補間する。README によれば印画紙側ではカプラーは使わない（「developed again with simple density curves and no couplers in this case」。印画紙はチャンネルクロストーク低減済みに設計されているため、という理由付け）。

### 2.3 Scanning（スキャン／観察）— `runtime/stages/scanning.py`

1. CMY 濃度 → 分光濃度 → 観察光源（プロファイルの `viewing_illuminant`、例: D50）で透過/反射光を計算し、CIE 1931 2° 標準観察者 CMF（`config.py` の `STANDARD_OBSERVER_CMFS`）と積分して XYZ を得る。
2. グレア付加（`model/glare.py`）、黒/白レベル補正（ColorReferenceService）を経て、出力色空間の RGB へ変換し、色域圧縮（`utils/gamut_compression.py`）と任意の CCTF エンコードを行う。フィルムスキャンの場合は印画紙ではなくフィルムプロファイル側の分光濃度・観察光源を使う。

分光計算は重いため、enlarger / scanner 変換には LUT 化サービス（`runtime/services/spectral_lut_compute.py`）があり、`use_enlarger_lut` / `use_scanner_lut` で切り替える。

## 3. カプラーの扱い（本プロジェクトとの差異が大きい部分）

README は「データシートの曲線だけでは decent なフィルムルックは再現できない。鍵はカプラー」と明言し、2種を実装している:

1. **マスキングカプラー**: 未露光現像済みフィルムのオレンジ色の原因。局所的に色素形成とともに消費され、層間クロストークを抑えて彩度を上げる。実装上は「分離色素吸収スペクトルへの負の吸収寄与」として表現される（README "masking couplers" 節、Portra 400 の図）。
2. **DIR カプラー**（Development Inhibitor Releasing）: 色素形成時に局所放出され、同層・隣接層の濃度形成を抑制する。彩度・コントラストを上げ、空間拡散させると局所コントラストと見かけのシャープネスが上がる。実装は `model/couplers.py`:
   - 同層・層間の抑制を行列化（`compute_dir_couplers_matrix`）。行=放出側（donor）、列=受ける側（receiver）。
   - デフォルト値（`runtime/params_schema.py` の `DirCouplersParams`）: `diffusion_size_um = 20.0`、`diffusion_tail_um = 200.0`（指数テール、重み `0.06`）、`gamma_samelayer_rgb = (0.341, 0.324, 0.273)` など。これらはコード内デフォルトであり、メーカー実測値とは主張されていない点に注意。
   - グレーランプで最終曲線が入力データと一致するよう、DIR 適用「前」の特性曲線を逆算してから補正する（`compute_density_curves_before_dir_couplers`）。

## 4. グレインとハレーション（参考）

- グレインは `model/grain.py` で、自称 "very simple model"。ピクセル面積（µm²）と粒子面積（`GrainParams.particle_area_um2` デフォルト `0.2`、チャンネル別スケールあり）からピクセル当たり粒子数を求め、現像確率 = 濃度/最大濃度として Poisson–二項（`poisson_binomial`）または Gamma–Beta で粒子数を引く層状粒子モデル。サブレイヤー分割、色素雲ぼけ（`blur_dye_clouds_um` デフォルト `1.0` µm）、対数正規のクランピングによる微細構造も持つ。Newson et al. (2017) の Boolean モデルとは別方式（→ `newson-2017-grain.md`）。
- ハレーション/散乱は `model/diffusion.py` 系で、ガウス核 + 指数テールのエネルギー保存型混合として µm スケールで適用される（`HalationParams` の `scatter_core_um`、`scatter_tail_um` 等）。

## 5. メーカー分光データの置き場所と形式

### 5.1 プロファイル JSON — `src/spektrafilm/data/profiles/`

調査時点で **28ファイル**:

- フィルム（filming）: Fujifilm C200 / Pro 400H / Provia 100F / Velvia 100 / X-TRA 400、Kodak Ektachrome 100 / Ektar 100 / Gold 200 / Kodachrome 64 / Portra 160・400・800（+800 の push1・push2）/ Ultramax 400 / Verita 200D / Vision3 50D・200T・250D・500T
- 印画紙・プリントフィルム（printing）: Fujifilm Crystal Archive Type II、Kodak 2383 / 2393 / Ektacolor Edge / Endura Premier / Portra Endura / Supra Endura / Ultra Endura

各 JSON の構造（`kodak_portra_400.json` で確認）:

| キー | 内容 |
|---|---|
| `metadata` | `version`、`copyright`、`license`（CC BY-SA 4.0 の帰属文）、`citation`、`datasource`（出典説明、後述） |
| `info` | `stock`、`name`、`type`（negative/positive）、`support`（film/paper）、`stage`（filming/printing）、`densitometer`（Status M / Status A 等）、`reference_illuminant`（例: D55）、`viewing_illuminant`（例: D50）、`log_sensitivity_density_over_min` など |
| `data.wavelengths` | 380–780 nm、5 nm 間隔、81点（`config.py` の `SPECTRAL_SHAPE = colour.SpectralShape(380, 780, 5)` と一致） |
| `data.log_sensitivity` | 81 × 3（層別 log 分光感度） |
| `data.channel_density` | 81 × 3（CMY 各色素の分光濃度。未公開項目は `null` になりうる） |
| `data.base_density` / `midscale_neutral_density` | 81点の分光濃度（未設定は `null`） |
| `data.log_exposure` | −3〜4、256点（`config.py` の `LOG_EXPOSURE = np.linspace(-3,4,256)`） |
| `data.density_curves` | 256 × 3（log 露光→濃度特性曲線） |
| `data.density_curves_layers` | 256 × サブレイヤー × 3 |
| `data.density_curves_model` | パラメトリック表現（`model_type: "cdfs"`、`centers` / `amplitudes` / `sigmas`） |
| `data.hanatos2025_adaptation_*` | Hanatos 2025 アップサンプリングの感度適応パラメータ |

README が例示する出典データシート: Kodak Portra 400 は data-sheet **e4050 (2016)**、Kodak Portra Endura は data-sheet **e4021 (2009)**。README は同時に「CMY の拡散濃度（diffuse densities）は通常公開されないため generic である」と注記している。つまりプロファイルは「メーカー公開値そのまま」ではなく、未公開量の補完を含む加工データである。

### 5.2 その他のデータ

- 分光アップサンプリング LUT: `src/spektrafilm/data/luts/spectral_upsampling/` に `hanatos_irradiance_xy_coeffs_250304.lut`（バイナリ）と `irradiance_xy_tc.npy`。
- フィルター分光透過率 CSV: `src/spektrafilm/data/filters/` 配下。dichroic は Durst Digital Light / Edmund Optics / Thorlabs の C・M・Y、熱吸収は Schott KG1・KG3・KG5、レンズ透過率は Canon 24mm f/2.8 IS の実測系 CSV + info.txt。CSV は波長（nm）,値 の2列（例: Thorlabs filter_y.csv は 350 nm から開始）。
- 中立プリントフィルター表: `data/filters/neutral_print_filters.json`（光源 × フィルム × 印画紙の組み合わせに対する Y/M 等の数値表）。
- ICC プロファイル: `data/icc/` に Elle Stone 製（CC BY-SA 3.0）と saucecontrol 製（MIT）を上流名のまま収録し、`data/icc/README.md` に出典とライセンスを明記している。データごとにライセンスが異なる実例として有用。

## 6. 使用データの出典

プロファイル JSON の `metadata.datasource`（Portra 400 で確認、全プロファイル共通文面）:

- フィルム/印画紙: 「Kodak and Fujifilm data-sheets, scientific publications, and technical material」から得た生測定データを加工。原データの権利は各権利者に帰属すると明記。
- 反射率データ: Otsu (https://github.com/enneract/otsu2018)、Munsell (Zenodo 3269912)、人肌 (NIST)、forest colors (Zenodo 3269920)、Japan colors (Zenodo 5217752)。「All data publicly available」とされる。
- 参考文献として README 脚注に Giorgianni & Madden『Digital Color Management』2nd ed. (2008)、Hunt『The Reproduction of Colour』6th ed. (2004)（カプラーは第15章）、Mallett & Yuksel (2019, Spectral Primary Decomposition) が挙がる。

注意: プロファイル単位で「どの曲線がどのデータシートの何ページか」までの細粒度の出典は、JSON 内には上記共通文面以上には記録されていない（少なくとも Portra 400 では）。本プロジェクトの仕様（材料ごとに「データの出典と精度分類」を持たせる、セクション3.1）より粒度が粗い。

## 7. 仕様書セクション5.13（カラーフィルムへの拡張）への示唆

1. **パイプラインの段階分離はそのまま設計の雛形になる。** 「分光感度で露光→特性曲線で CMY 濃度→色素分光濃度で透過光を再構成→次の材料の分光感度で積分」という受け渡しは、フィルム→印画紙→スキャンの3段で共通化されている。本プロジェクトの5.11（引き伸ばし機: `E_paper = Projection[L(λ)·τ_negative(λ)·F(λ)]`）と同型であり、τ_negative を「CMY 濃度の線形結合 + ベース濃度」で作る具体的な方法（`compute_density_spectral`）が実装例として得られる。
2. **RGB→分光は「フィルム感度に依存するアップサンプリング」として解く。** Spektrafilm は汎用の反射率復元ではなく、対象フィルムの分光感度と基準光源を条件とする Hanatos 2025 / Mallett 2019 の2方式を持ち、LUT 化して高速化する。本プロジェクト5.3の「RGB から分光分布への変換は一意ではないため推定として扱う」という注意と整合する実装例であり、方式を材料プロファイル側の適応パラメータ（`hanatos2025_adaptation_*`）とセットで持つ点が参考になる。
3. **分光グリッドの実務値**: 380–780 nm / 5 nm / 81点。本プロジェクト5.3の初期候補（380–780 nm、10 nm 間隔）より細かい。特性曲線の log 露光軸は −3〜4 を256点で持つ。
4. **カプラーは「特性曲線の後段の補正」として分離し、グレーランプ不変を保証する設計**（DIR 適用前曲線の逆算）は、5.13の「DIR カプラーによる現像抑制」「層間相互作用」を、現像反応拡散モデル（5.6）と二重に数えないための棲み分けの参考になる。ただし Spektrafilm の DIR は反応拡散ではなく、濃度に対する露光補正 + 空間拡散（ガウス+指数テール）という近似であり、本プロジェクトの精度分類では Approximation に相当する。数値デフォルト（拡散 20 µm / テール 200 µm 等）はコード内デフォルトであって実測値ではない。
5. **マスキングカプラー（オレンジマスク）は色素吸収スペクトルの側で表現する。** 5.13の「オレンジマスク」は、独立した画像処理ではなく `channel_density` への負の寄与としてモデル化できるという具体案が得られる。
6. **印画紙はフィルムと同じデータ形式・別パラメータで扱い、カプラーなし・曲線モーフありという非対称性を持たせている。** 5.12の「フィルム用ネガ現像と印画紙用現像を混同しない」と一致する。RA-4 相当の処理時間・温度などの化学過程は Spektrafilm には無く、あくまで分光・濃度レベルのモデルである点は差異として認識すべき（本プロジェクトの Wet Bench / Print Bath の時間発展モデルは Spektrafilm からは得られない）。
7. **プロセス分離の粒度**: Spektrafilm は C-41 / ECN-2 のような現像プロセス別の化学は持たず、材料プロファイル（例: Portra 800 の push1/push2 が別プロファイル）で増感を表現している。5.13の「C-41 と ECN-2 を独立した処理プロセスとして管理」とは設計思想が異なるため、流用ではなく対照として読むべき箇所。
8. **検証方法**: 回帰ベースラインを `.npz` スナップショットとしてコミットし、グレーランプに対する挙動を回帰基準にする運用（ルート README "Testing"、`tests/test_regression_baselines.py`）は、本プロジェクトの Step Wedge テスト（セクション9）と接続できる。

## 8. ライセンス（流用時の義務）

3層に分かれる。混同しないこと。

### 8.1 コード: GPLv3

- ルート `LICENSE` は GNU GPL Version 3（2007-06-29）の全文。`pyproject.toml` は `license = { text = "GPLv3" }`、`CITATION.cff` は `GPL-3.0-or-later` と記載。
- 義務（GPLv3 本文に基づく）: 改変・組み込みした派生物を配布（convey）する場合は全体を GPLv3 でライセンスし、対応ソースコードを提供し、著作権表示とライセンス文を保持し、改変箇所と日付を明示すること。ネットワーク越しの利用だけでソース提供義務は発生しないが、配布形態を決める際は仕様書セクション8末尾の注意（「GPL系のコードやデータを採用する前に、アプリケーションの配布形態とライセンス方針を決定する」）に従うこと。
- **著者の追加的主張に注意**: README と `CITATION.cff` は「derivative work には spektrafilm のコードを取り込んだソフトウェアだけでなく、その手法に直接触発された（directly inspired by its methods）ソフトウェア、プラグイン、ツールも含む」とし、派生物は同一ライセンスでオープンソース化すべきだと述べている。これは GPL の著作権法上の範囲より広い著者側の解釈・要請であり、そのまま法的義務として確定しているわけではないが、著者は「GPLv3 が合わない場合は代替を相談してほしい」と明記している。手法を参考にする場合でも、少なくとも帰属表示（次項）と、必要に応じた事前相談を検討すべき根拠になる。

### 8.2 プロファイル JSON と LUT: CC BY-SA 4.0（+ 著者の要請）

- `SPEKTRAFILM_LICENSE.txt`（Preamble v1.1, 2026-05-28）が `src/spektrafilm/data/profiles/` のプロファイルと、その直接の派生物（コピー、LUT、その他同一内容を符号化する形式）に適用される。本文の法的な土台は **CC BY-SA 4.0**。
- 義務: あらゆるコピー・再配布・改変に、(1) 作者名 Andrea Volpato、(2) 正規の出典 URL https://github.com/andreavolpato/spektrafilm 、(3) CC BY-SA 4.0 のライセンス表示、(4) 改変した場合はその旨と改変者を保持すること。改変したプロファイル/LUT も CC BY-SA 4.0 を維持（ShareAlike）。この情報を除去・隠蔽するとライセンスは即時終了する（CC BY-SA 4.0 Section 6(a) を同ファイルが引用）。完成した写真・映像作品自体にはコピーレフトは及ばないと同ファイルは明言している。
- 推奨帰属文（同ファイル提示）: "spektrafilm by Andrea Volpato / https://github.com/andreavolpato/spektrafilm / Licensed CC BY-SA 4.0"（改変時は "Derived from spektrafilm by Andrea Volpato ... Modified by [name]"）。
- 法的義務を超える「要請」（同ファイルが "not legal requirements" と明示）: ライセンスファイル自体は改変せず変更は別途 `CHANGELOG.txt` に記録すること、"spektrafilm" の名称を製品ブランディングに無断使用しないこと、LUT 自体を有料 LUT パックとして再梱包販売しないこと、商用 AI モデルの学習に LUT やその出力を使わないこと（非商用研究は可）。
- **表記の揺れに注意**: ルート README 冒頭では LUT について "commercial use, free share, no resale" のカスタムライセンスと要約されているが、`SPEKTRAFILM_LICENSE.txt` 本文は CC BY-SA 4.0 を法的土台とし、再販売の禁止は「要請」の側に置かれている。判断は要約ではなく本文ファイルに基づいて行うこと。

### 8.3 同梱される第三者データ

- ICC プロファイル: Elle Stone 製は CC BY-SA 3.0、saucecontrol 製は MIT（`data/icc/README.md`）。フィルター CSV や反射率データ等も個別の出典を持つ。データ単位でライセンスを確認せずに一括で「GPL/CC BY-SA」として扱わないこと。
- メーカーのデータシート由来の原データについて、プロファイルの `metadata.datasource` は「Original data are property of the respective holders」と明記している。Spektrafilm 側の加工データとしての CC BY-SA と、原データに対するメーカーの権利は別問題として扱う。

### 8.4 引用

- 学術利用時は `CITATION.cff` に従いリポジトリ/Zenodo DOI を引用すること、製品クレジット等で "film modeling powered by spektrafilm" 等の謝辞を入れることが README/CITATION で求められている（GPL/CC の義務とは別枠の著者要請を含む）。

## 出典

- リポジトリ: https://github.com/andreavolpato/spektrafilm （clone して直接確認、commit `3bb2c2d`）
- 主要ファイル: `README.md`、`src/spektrafilm/README.md`、`pyproject.toml`、`CITATION.cff`、`LICENSE`、`SPEKTRAFILM_LICENSE.txt`、`src/spektrafilm/config.py`、`src/spektrafilm/runtime/pipeline.py`、`src/spektrafilm/runtime/stages/{filming,printing,scanning}.py`、`src/spektrafilm/model/{develop,couplers,grain,illuminants}.py`、`src/spektrafilm/runtime/params_schema.py`、`src/spektrafilm/data/profiles/kodak_portra_400.json` ほか28プロファイル、`src/spektrafilm/data/icc/README.md`
