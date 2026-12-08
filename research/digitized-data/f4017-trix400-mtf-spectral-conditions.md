# F-4017 Kodak TRI-X — MTF・分光感度曲線の出典・条件・デジタイズ記録

対象: KODAK PROFESSIONAL TRI-X 400 Film の MTF 曲線と分光感度曲線
（いずれも F-4017 印刷ページ 7、左側のグラフ）

書誌情報・資料の所在は `f4017-trix400-conditions.md` §1・§6 を参照。
本記録は同資料 §6 で「グラフのみ（数値表なし）」とされていた2件の数値化である。

## 1. MTF（Modulation Transfer Function）

成果物: `f4017-trix400-mtf.csv`
（列: `spatial_frequency_cycles_per_mm, response_percent`、**18 点**）

### 条件（グラフ内の表記どおり）

- Process: KODAK PROFESSIONAL Developer **D-76, Large Tank**
- Densitometry: **Diffuse Visual**
- 縦軸: RESPONSE (%)、対数（1〜200）
- 横軸: SPATIAL FREQUENCY (cycles/mm)、対数（1〜600）

### 抽出方法

再現用スクリプト: `extract_p7.py`（同一ディレクトリ）

1. PDF ページ 7 を 600 dpi でレンダリング（5100 × 6600 px）。
2. 軸キャリブレーション: グラフ枠とグリッド線の位置から最小二乗フィット。
   - 横軸: px = 609.46 · log₁₀(f) + 702.71（残差最大 3.7 px）
   - 縦軸: px = −555.18 · log₁₀(R) + 1905.03（残差最大 4.5 px）
3. グリッド線（全幅・全高にわたる暗行/暗列）と、フレーム内の
   Process/Densitometry テキストを幾何的にマスクした。
4. 曲線は1本のため、種列（f = 10）から細クラスタ（厚さ ≤ 16 px）だけを
   連続性トラッキングで左右へ辿り、標本周波数ごとに読み取った。

### 採用範囲と検証

- 採用範囲: **2.5 〜 65 cycles/mm**（曲線の描画範囲は約 2.5 〜 68。
  65 を超える部分はトラッキングが届かず、描画終端（約 68 cycles/mm、
  RESPONSE 約 26%）は採用していない）。
- 交点照合: グリッド線との交点から読んだ値（RESPONSE 70% ↔ 約 41 cycles/mm、
  50% ↔ 約 51、30% ↔ 約 65）と抽出値の整合を確認（周波数で ±2 程度）。
- 推定誤差: RESPONSE で **±3 ポイント**（平坦部）〜 **±5 ポイント**（急峻部）。
  軸キャリブレーション残差と線の太さに由来する。

## 2. 分光感度曲線（Spectral Sensitivity Curves）

成果物: `f4017-trix400-spectral-sensitivity.csv`
（列: `wavelength_nm, log_sensitivity_d1.0_gross_fog, log_sensitivity_d0.3_gross_fog`、
**34 点 × 2 曲線**）

### 条件（グラフ内の表記どおり）

- Effective Exposure: **0.5 sec.**
- Densitometry: **Diffuse Visual**
- 縦軸: LOG SENSITIVITY*（0.0〜4.0）
  - 脚注: Sensitivity = 指定濃度を得るのに必要な露光量 (erg/cm²) の逆数。
    すなわち値は log₁₀(1 / E [erg/cm²])。
- 横軸: WAVELENGTH (nm)、線形（250〜750）
- 曲線: 実線 = **D = 1.0 > Gross Fog**、破線 = **D = 0.3 > Gross Fog**

### 抽出方法

再現用スクリプト: `extract_spec2.py`（同一ディレクトリ）

1. 軸キャリブレーション: グリッド線位置から最小二乗フィット。
   - 横軸: px = 3.3471 · λ[nm] − 112.70（残差最大 0.4 px）
   - 縦軸: px = −315.20 · S + 3690.60（残差最大 0.4 px）
2. グリッド線、600 nm の太い縦線、フレーム内の条件テキストと凡例ボックスを
   幾何的にマスクした。
3. 2曲線は約 1.1 log 離れており分離できる。種（510 nm の2クラスタ）から
   10 nm 刻みで外挿予測に最も近い細クラスタを選んで左右へ辿った。

### 採用範囲と検証

- 採用範囲: **300 〜 630 nm**（両曲線とも）。
- **640 nm 以降は採用していない。** 両曲線とも約 665 nm で軸（0.0）へ
  急落する領域で、線がほぼ垂直になり自動抽出の推定誤差が大きい
  （手法間で 0.15 log 以上の不一致）。特性曲線の趾部と同じ方針で、
  必要な場合は手動デジタイズを別途行う。
- 目視読み取り（300 nm: 実線 約 2.5 / 破線 約 1.2、500 nm: 実線 約 2.24、
  570 nm: 実線 約 2.45）との差は 0.02 以内。
- 推定誤差（採用範囲内）: **±0.03 log** 程度。

## 3. 注意

- いずれも印刷グラフからの読み取り値であり、Kodak の生測定データではない。
- MTF の条件は D-76 / Large Tank であり、特性曲線（D-76, Large Tank, 20°C）と
  現像条件の系統は同じ。分光感度は現像条件ではなく露光・濃度測定の条件で
  定義される量である。
- RMS Granularity = 17 は HC-110 (Dilution B) 条件の値であり、D-76 条件では
  ない（`f4017-trix400-conditions.md` §6 参照）。材料データへ反映する際は
  条件を必ず併記すること。
