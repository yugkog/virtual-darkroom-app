# Phase 0 計画 — Research & Technical Spike

仕様書: [spec.md](spec.md) セクション10（Phase 0）およびセクション11（開発指示）に基づく。

## 進捗（2026-12-08 時点）

- 項目1（文献・既存実装の分析）: 完了。`research/references/` に geigel-musgrave-1997.md / filmulator.md / spektrafilm.md / newson-2017-grain.md。
- 項目2（実機DNG取得）: 本人の作業として未実施（テスト撮影とフィクスチャ配置方針の決定が残る）。
- 項目3（RAWデコード検証）: ブラウザ外スパイクまで完了。`research/raw-decode-libraw-wasm.md`。LibRaw-Wasm は条件付きで導入可の見通し。ブラウザ＋実DNG検証が残る。
- 項目4（WebGPU・性能）: 計画まで完了。`docs/webgpu-performance-memo.md`。実測は本人の Xperia が必要。
- 項目5（Kodak特性曲線デジタイズ）: 完了。`research/digitized-data/` に conditions.md と CSV（6・8・10・12分 × 61点、推定誤差 density ±0.03 / logE ±0.02）。趾部（logE < −2.70）は未抽出で手動デジタイズ計画を記録。なお特性曲線は資料の印刷ページ8（Large Tank 条件）。
- 項目6（物理量・材料データ構造の決定）: 未着手。
- 項目7（UIプロトタイプ）: アプリシェル済み。物質の移動を表す低忠実度プロトタイプは未着手（追加マイルストーンの「触れるプロトタイプ」で一部前倒し予定）。
- 項目8（検証計画）: 完了。`tests/validation-plan.md`。

## 目的

本格実装に入る前に、技術的な成立性と校正の土台を固める。Phase 0 の成果物は「技術調査書、材料データ、RAWデコーダー、検証計画」であり、暗室体験そのものは作らない。

## 作業項目

### 1. 文献・既存実装の分析（Photography Researcher / Imaging Engineer）

- [ ] Geigel & Musgrave (1997) を精読し、基本パイプライン（感光特性・分光感度・解像度・粒状性・ネガ→印画紙変換）を本プロジェクトの構造へ対応付ける
- [ ] Filmulator（core/filmulate.cpp と化学現像・拡散関数）を分析し、現像銀粒子の成長・現像液の消費・拡散・バルク液との混合・撹拌のモデル化手法を記録する
- [ ] Spektrafilm の分光データの扱いを調査する（カラー拡張時の参照）
- [ ] Newson et al. (2017) の粒子モデル（モンテカルロ、解像度非依存グレイン）を調査する
- [ ] 各リポジトリのライセンスを確認し、採用可否と配布形態への影響を記録する（GPL系の扱いはライセンス方針決定まで保留）

### 2. 実機DNGの取得（Imaging Engineer）

- [ ] Xperiaで撮影した実際のDNGを複数取得する（グレーカード、ステップウェッジ、均一露光、エッジターゲットを含む）
- [ ] 撮影条件（ISO、シャッター速度、絞り、照明条件）を記録する
- [ ] テストフィクスチャとして `tests/fixtures/` に配置する方針を決める（ファイルサイズとGit管理の扱いを含む）

### 3. ブラウザ上でのRAWデコード検証（Imaging Engineer）

- [ ] LibRaw-Wasm をブラウザで動かし、XperiaのDNGがデコードできることを確認する
- [ ] Black Level / White Level / CFAパターンの取得を確認する
- [ ] 出力が実際にリニアであることをテストデータ（既知の露光系列）で確認する
- [ ] 自動輝度調整・ガンマ・トーンマッピングが無効化できることを確認する
- [ ] 代替手段（自前DNGパーサ等）が必要か判断する

### 4. WebGPUの対応状況と端末性能の測定（GPU Engineer）

- [ ] Xperia上のChromeで WebGPU の利用可否と制限（バッファサイズ、ワークグループ等）を確認する
- [ ] 512〜1024px の反応拡散計算の試算を行い、CPUフォールバックの要否と性能見込みを出す
- [ ] GPU性能がボトルネックになる見込みが高い場合、Phase 0〜2 の段階でGPU実装を先行検証する計画に切り替える

### 5. Kodak特性曲線のデジタイズ（Scientific Engineer）

- [ ] F-4017 p.8 の特性曲線（D-76、20℃、6・8・10・12分）をデジタイズする
- [ ] グラフの軸、測定方法、タンク方式、撹拌条件を正確に記録する（対数露光量の負数表記の誤読に注意）
- [ ] 分光感度曲線、RMS Granularity、MTF の掲載値も併せて取得する
- [ ] デジタイズデータを `research/digitized-data/` に、出典情報を材料データ（`src/materials/`）へ反映する
- [ ] 校正用と検証用（未知条件の予測評価用）にデータを分割する方針を決める

### 6. 物理量と材料データの構造の決定（Scientific Engineer）

- [ ] 状態変数（A / C / M / B / C_bulk / T / t）の単位と物理座標系（mm基準）を確定する
- [ ] 材料データスキーマ（フィルム・現像液・印画紙）の項目と精度分類の運用を確定する
- [ ] 保存データ形式（材料プロファイルとバージョン、現像手順と操作時刻、モデルバージョン、乱数シード、校正情報）を設計する
- [ ] Wall Time / Simulation Time / Compute Time の区別を設計に反映する

### 7. 暗室UIの低忠実度プロトタイプ（Experience Designer）

- [x] 10の作業空間を持つアプリシェル（本スキャフォールド）
- [ ] 物質（フィルム・ネガ・印画紙）が工程間を移動する画面遷移の低忠実度プロトタイプを作る
- [ ] 通常モードと研究モード（Laboratory）の情報開示の段階設計を行う

### 8. 検証計画の策定（Validation Agent）

- [ ] 仕様書セクション9の検証テスト（Step Wedge / Development Time Sweep / Temperature Sweep / Uniform Exposure / Edge Target / Slanted Edge / Granularity / Mass Balance / Resolution / Time Step / CPU-GPU Parity / Reproducibility）の実施方法と合否基準を文書化する
- [ ] 「メーカー資料に適合した近似モデルである」旨の明示方法（UI・ドキュメント）を決める

## 開発サイクル（仕様書セクション11）

各工程で以下のサイクルを実行する。

```
Research → Design → Implement → Measure → Review → Improve
```

- **Research** — 文献・メーカー資料・既存実装を原文で確認する。理論、式、条件は二次情報で済ませない。
- **Design** — モデルの仮定、単位、精度分類、検証方法を先に文書化する。
- **Implement** — UI、物理計算エンジン、材料データを分離したまま実装する。UIが直接画像を加工しない。
- **Measure** — 検証テストとメーカー資料で数値を測る。見た目の印象で評価しない。
- **Review** — 物理的な正確さとユーザー体験を独立してレビューする。見た目の完成度を理由に未検証モデルを完成扱いしない。数値モデルの成立を理由に体験設計を軽視しない。
- **Improve** — 測定とレビューの結果をモデルと体験の両方へ反映し、精度分類と検証範囲の記録を更新する。

各段階で以下を記録する（仕様書セクション11）:

- 実装済みの現象
- 近似している現象
- 未実装の現象
- 実測データによって検証された範囲

## 担当割り当て（仕様書セクション11）

| エージェント | 担当 |
|---|---|
| Photography Researcher | 写真化学・暗室工程・文献調査 |
| Scientific Engineer | 数値計算・物理モデル・校正 |
| Imaging Engineer | RAW・分光・色彩科学・光学 |
| GPU Engineer | WebGPU・性能・メモリ最適化 |
| Experience Designer | 暗室体験・操作体系・UI |
| Validation Agent | 精度・再現性・文献との整合性の検証 |

## Phase 0 の完了条件

- 技術調査書が `research/` に揃っている
- XperiaのDNGがブラウザ上でリニアにデコードできることが確認できている
- TRI-X 400 の特性曲線データがデジタイズされ、材料データに反映されている
- 物理量・材料データ・保存形式の設計が確定している
- 検証計画（テスト項目と合否基準）が文書化されている
- WebGPU / CPU の実装方針が性能測定に基づいて決まっている
