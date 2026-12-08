# F-4017 Kodak TRI-X — 特性曲線の出典・条件・デジタイズ記録

対象: KODAK PROFESSIONAL TRI-X 400 Film / 400TX, 35 mm の特性曲線
（現像液 D-76、Large Tank、20°C、現像時間 6・8・10・12 分）

## 1. 書誌情報

| 項目 | 内容 |
|---|---|
| 資料名 | KODAK PROFESSIONAL TRI-X 320 and 400 Films — TECHNICAL DATA / BLACK-AND-WHITE FILM |
| Publication No. | F-4017 |
| 版 | February 2016（末尾表記 "Revised 2-16"） |
| 発行 | Kodak Alaris Inc., Rochester, NY（© 2016 Kodak Alaris Inc.） |
| 出典 URL | https://kodakprofessional.com/sites/default/files/wysiwyg/pro/resources/f4017_TriX.pdf |
| 取得日 | 2026-12-08 |
| 形式 | PDF 全 9 ページ（Letter サイズ） |
| 対象グラフの所在 | **印刷ページ番号 8**（ページ下部の番号「8」）、PDF ページでも 8/9。左上に配置 |

注: 作業指示書では「資料 p.7」とされていたが、600 dpi レンダリングで視覚確認した結果、
D-76 の特性曲線は印刷ページ 8 にある（印刷ページ 7 にあるのは T-MAX 現像液の特性曲線と
MTF・分光感度曲線）。phase0-plan.md の「F-4017 p.8 の特性曲線」と一致する。

## 2. 特性曲線の条件（印刷 p.8 左上グラフ、原文どおり）

グラフ見出し: "Characteristic Curves — KODAK PROFESSIONAL TRI-X 400 Film / 400TX, 35 mm"

- Process: KODAK PROFESSIONAL D-76 Developer, **Large Tank; Agitation at 1 minute intervals; 20°C (68°F)**
  - ※ Small Tank ではない。Large Tank の手現像の撹拌手順は印刷 p.2 に記載:
    最初の 15〜30 秒は連続撹拌、その後は 1 分ごとにバスケット／ラック／スピンドルを持ち上げて
    約 30 度傾け 5〜10 秒排水して再浸漬（傾ける方向は交互）。
- Densitometry: **Diffuse visual**
- 曲線（凡例の線種、グラフ内左の凡例ボックスで視覚確認）:
  - 12 minutes — 実線と破線の組み合わせ（長めの線分＋短い破線）
  - 10 minutes — 長い破線
  - 8 minutes — 短い破線
  - 6 minutes — 実線
  - 濃度は現像時間が長いほど高く、直線部では上から 12 > 10 > 8 > 6 分の順。

## 3. 軸の定義と目盛り（600 dpi レンダリングで視覚確認）

### 横軸: LOG EXPOSURE (lux-seconds)

- 目盛りラベルは左から **4.0, 3.0, 2.0, 1.0, 0.0, 1.0** と並ぶ。
- **左側 4 つの数字には上バー（オーバーライン）が付いており、負数を表す**
  （例: 4.0 の上のバー = −4.0）。テキスト層（pdftotext）ではこのバーと符号が落ちるため、
  テキストだけ読むと正負を誤読する。
- すなわち横軸は **log₁₀ 露光量（lux-seconds）= −4.0 〜 +1.0**、目盛り間隔 1.0。
- 曲線が描かれている範囲はおよそ −3.45 〜 +0.37。

### 縦軸: DENSITY

- 0.0 〜 4.0、目盛り間隔 1.0。拡散濃度（Diffuse visual で測定）。

## 4. 現像時間表（印刷 p.3、TRI-X 400 Film / 400TX、通常現像）

資料の推奨現像時間は「contrast index 0.56 を得るための出発点」とされている（印刷 p.2）。
特性曲線の 6・8・10・12 分はこの推奨値の前後を含む測定条件であり、推奨時間そのものではない。

### D-76（原液）

| タンク方式 | 65°F (18°C) | 68°F (20°C) | 70°F (21°C) | 72°F (22°C) | 75°F (24°C) |
|---|---|---|---|---|---|
| Small Tank（撹拌 30 秒間隔） | 8 | **6 3/4** | 6 1/4 | 5 1/2 | 4 3/4 |
| Large Tank（撹拌 1 分間隔） | 9 1/4 | **7 3/4** | 7 | 6 1/2 | 5 1/2 |

### D-76 (1:1)

| タンク方式 | 65°F (18°C) | 68°F (20°C) | 70°F (21°C) | 72°F (22°C) | 75°F (24°C) |
|---|---|---|---|---|---|
| Small Tank（撹拌 30 秒間隔） | 10 3/4 | 9 3/4 | 9 | 8 1/2 | 7 3/4 |
| Large Tank（撹拌 1 分間隔） | 12 1/4 | 11 | 10 1/2 | 9 3/4 | 8 3/4 |

（単位: 分。出典: 印刷 p.3 の表 "TRI-X 400 Film / 400TX — Development Time (Minutes)"。
脚注: 5 分未満の現像はムラが出ることがある旨の注意あり。
参考: Rotary-Tube Processing の D-76 時間（印刷 p.4）は Small Tank と同値。）

## 5. デジタイズ（数値化）の方法と結果

成果物: `f4017-trix400-d76-largetank-20c.csv`
（列: `development_time_min, log_exposure_lux_seconds, density`、**244 行 = 4 曲線 × 61 点**）
再現用スクリプト: `f4017_extract.py`（同一ディレクトリ）

### 手順

1. `pdftoppm` で PDF ページ 8 を **600 dpi** PNG にレンダリング（5100 × 6600 px）。
2. 軸キャリブレーション: グラフ枠と目盛りティックのピクセル位置を自動検出。
   - 横軸ティック中心: −4.0→x=678.5, −3.0→985.5, −2.0→1292.5, −1.0→1600.0, 0.0→1907.5, +1.0→2215.0 px
   - 縦軸ティック中心: 0.0→y=2066.0, 1.0→1681.5, 2.0→1297.5, 3.0→913.0, 4.0→528.5 px
   - 線形フィットの残差は横軸 ≤0.0012 logE、縦軸 ≤0.0005 density（軸自体は高精度に引かれている）。
3. グラフ内部の暗画素（グレースケール < 160）を抽出。Process テキスト部と凡例ボックスは
   矩形マスクで除外（曲線はその領域に到達しないことを目視で確認済み）。
4. logE = 0.05 刻みの標本位置ごとに、±10 px の列ウィンドウ内の暗画素クラスタを集め、
   縦方向に 4 群へ分離できた位置だけを「直接抽出点」とした
   （群の上下順 = 12, 10, 8, 6 分。直線部で順序が入れ替わらないことを確認）。
5. 破線のギャップで 1 曲線だけ欠けた標本位置（11 か所）は、各曲線の隣接点からの予測位置を
   中心に ±16 px の列で該当クラスタだけを拾い、局所直線フィットで再構成した
   （予測値との差 < 0.05 density の場合のみ採用）。
6. 各点は局所直線フィット（外れ値除去つき）で標本位置ちょうどの濃度に評価し直した。

### 抽出範囲と制限

- 採用範囲: **logE −2.70 〜 +0.30**（0.05 刻み、全曲線共通の 61 点）。
- **logE < −2.70 の趾部（toe）は採用しなかった。** 4 曲線が 0.25〜0.35 付近の濃度で
  互いに 10 px 未満まで接近・交差し、破線パターンの自動分離が信頼できないため。
  趾部が必要な場合は §7 の手動デジタイズを別途行うこと。
- logE > +0.30 は曲線の描画終端（約 +0.37）直前で破線ギャップが重なり、採用基準を満たさなかった。

### 推定誤差

| 要因 | 大きさ |
|---|---|
| 軸キャリブレーション残差 | logE ≤ ±0.002、density ≤ ±0.001 |
| 局所直線フィットの残差 RMS（全点） | 平均 0.0015 density、95 パーセンタイル 0.0031 density |
| 線の太さ（600 dpi で約 6〜8 px）に伴う中心決定 | ±0.01 density 程度 |
| 破線サンプリング位置の偏り | logE 換算 ±0.02 程度（濃度勾配最大部で density ±0.02 相当） |
| **総合推定誤差（採用範囲内）** | **density ±0.03、logE ±0.02**（保守的な見積もり） |

- 検証: 抽出全点で単調増加性を確認（異常な逆行なし）。目視読み取り値
  （logE = −2.0 / −1.0 / 0.0 における各曲線の濃度）との差は最大 0.08 で、
  これは目視読み取り自体の精度（±0.05〜0.1）の範囲内。
- 注意: これは印刷グラフからの読み取り値であり、Kodak の生測定データではない。
  原グラフ自体の作図精度が誤差の下限になる。

## 6. 資料内のその他の校正データ一覧

| データ | 所在 | 形式・値 | 条件 |
|---|---|---|---|
| RMS Granularity | 印刷 p.6 "IMAGE STRUCTURE" 表 | **数値あり: TRI-X 400 = 17 (fine)、TRI-X 320 = 16 (fine)**（Diffuse rms Granularity） | 現像は **HC-110 (Dilution B), 68°F (20°C)**（D-76 ではない）。net diffuse density 1.0 で読み取り、48 µm アパーチャ、12 倍 |
| 分光感度曲線（Spectral Sensitivity Curves） | 印刷 p.7 左下 | **グラフのみ**（数値表なし）。縦軸 LOG SENSITIVITY 0.0〜4.0、横軸 WAVELENGTH 250〜750 nm。曲線 2 本: D=0.3>Gross Fog（破線）、D=1.0>Gross Fog（実線） | Effective Exposure: 0.5 sec.、Densitometry: Diffuse Visual。脚注: Sensitivity = 指定濃度を得るのに必要な露光量 (erg/cm²) の逆数 |
| MTF（Modulation Transfer Function） | 印刷 p.7 左上 | **グラフのみ**（数値表なし）。縦軸 RESPONSE (%) 1〜200（対数）、横軸 SPATIAL FREQUENCY 1〜600 cycles/mm（対数） | Process: D-76 Developer, Large Tank、Densitometry: Diffuse Visual |
| 解像力（Resolving Power）・シャープネス | 印刷 p.1 | **数値の掲載なし**。"High resolving power" "High sharpness" の定性記述のみ | — |
| Contrast Index Curves（400TX, 35 mm & 120） | 印刷 p.8 右上 | **グラフのみ**。縦軸 CONTRAST INDEX 0.0〜1.2、横軸 DEVELOPMENT TIME 0〜30 分。現像液 7 種（T-MAX / D-76 / D-76 (1:1) / XTOL 1:1 / HC-110 (B) / T-MAX RS / XTOL） | Process: **Small Tank at 20°C (68°F)**（特性曲線とはタンク方式が異なる）、Densitometry: Diffuse visual |
| 特性曲線（T-MAX 現像、400TX 35 mm / 120） | 印刷 p.7 右 | グラフのみ。6・7・9・11 分 | T-MAX Developer, Small Tank、撹拌 30 秒間隔、20°C、Diffuse visual |
| 特性曲線（D-76、400TX 120-size） | 印刷 p.8 左下 | グラフのみ。6・8・10・12 分 | 本記録の 35 mm と同一条件（D-76, Large Tank、撹拌 1 分間隔、20°C、Diffuse visual） |
| 特性曲線（HC-110、320TXP Sheets） | 印刷 p.8 右下 | グラフのみ。4・6・9・14 分 | HC-110 Dilution B, Large Tank 20°C、撹拌 1 分間隔、Diffuse visual |
| 特性曲線（D-76、320TXP Sheets）ほか | 印刷 p.9 | グラフのみ。6・8・10・12 分、および 320TXP の Contrast Index Curves（Large Tank / Tray / Rotary Tube） | D-76, Large Tank 20°C、撹拌 1 分間隔、Diffuse visual |
| 相反則不軌（Reciprocity）の補正表 | 印刷 p.2 | **数値表あり**（露光時間 1/100,000 秒〜100 秒に対する絞り補正・補正後露光時間・現像調整 %） | — |
| 増感（Push Processing）現像時間表 | 印刷 p.5〜6 | 数値表あり（EI 1600 / 3200、Small Tank / Large Tank / Rotary Tube 別） | — |
| フィルム感度 | 印刷 p.1 ほか | TRI-X 400 = ISO 400 相当、TRI-X 320 = ISO 320 相当（製品名および増感表の EI 基準から）。感度数値だけを単独で記した表は**未確認**（本文テキスト層では明示の ISO 表記を見つけられなかった） | — |

## 7. 次善策・今後の手動デジタイズ計画（趾部など未抽出範囲が必要な場合）

1. WebPlotDigitizer 等で 600 dpi レンダリング画像（PDF p.8）を開き、軸点を
   (−4.0, 0.0), (+1.0, 0.0), (−4.0, 4.0) の 3 点以上で定義する。
2. 横軸の負数（オーバーライン表記）を −4.0〜−1.0 と正しく入力すること（本資料最大の誤読ポイント）。
3. 曲線ごとに線種（実線=6 分、短破線=8 分、長破線=10 分、長短混合=12 分）で色分けはできない
   （全て黒線）ため、自動色分離ではなく手動ポイント指定で趾部（logE −3.45〜−2.70）を拾う。
4. 手動値と本 CSV の重なり範囲（logE −2.70〜−2.50）で差が ±0.03 以内か照合してから結合する。
