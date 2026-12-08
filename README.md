# VIRTUAL DARKROOM

物理ベースの写真現像シミュレーター（ブラウザアプリケーション）

開発仕様書: [docs/spec.md](docs/spec.md) / Phase 0 計画: [docs/phase0-plan.md](docs/phase0-plan.md)

## 起動方法

前提: Node.js 20 以上と npm がインストールされていること。

```bash
git clone https://github.com/yugkog/virtual-darkroom-app.git
cd virtual-darkroom-app
npm install
npm run dev
```

起動後に表示される URL（通常は http://localhost:5173/ ）をブラウザで開くとアプリが表示されます。同じネットワーク内のスマートフォンから開く場合は、ターミナルに表示される Network の URL を使います。

その他のコマンド:

```bash
npm run build    # 本番用ビルド（dist/ に出力）
npm run preview  # ビルド結果をローカルで確認
npm test         # 単体テスト（Vitest）
```

## 概要

Xperiaで撮影したRAW画像（DNG）を入力として、銀塩写真の露光、潜像形成、化学現像、定着、焼き付け、印画紙現像までをブラウザ上でシミュレーションするアプリケーションです。

一般的なフィルムエミュレーションや写真編集アプリとは異なり、完成画像の色彩や質感を直接操作することは目的としません。写真を構成する物質、光、化学反応、時間を操作し、その結果として写真が生成される制作環境を目指します。

重視する4点:

- **Physical Accuracy** — 物理・化学的な因果関係の正確さ
- **Authentic Experience** — 実際の暗室作業に基づく体験
- **Curiosity** — 写真が生まれる仕組みを観察し、実験できること
- **Creative Freedom** — 現像技法や感光材料の探索による表現の拡張

## 開発原則

1. **結果ではなく原因を操作する** — コントラスト・彩度・シャープネス・グレイン強度などの結果パラメータやフィルム風LUTは直接提供しない。代わりにフィルムの種類・感度・寸法、露光量、現像液の種類・希釈率・液量、現像温度・時間、撹拌方法・間隔、引き伸ばし条件、印画紙の種類といった物理的パラメータを操作し、画像の変化はシミュレーションの結果として生じさせる。
2. **物質の状態を保持する** — RAW、未現像フィルム、現像済みネガ、印画紙、完成プリントを独立したオブジェクトとして扱う。現像済みフィルムを未現像に戻すのではなく、保存された過去の状態から新しい試行を分岐させる。
3. **物理的正確さと演出を区別する** — すべてのモデルとパラメータに精度分類（Measured / Calibrated / Approximation / Experimental）を持たせる。未実装の物理現象を、単なる画像エフェクトで物理シミュレーションと偽らない。
4. **体験のために作業を強制しない** — 手動操作、標準手順による自動処理、時間の加速を選択可能にし、いずれも同一の物理計算エンジンを使う。

## 暗室の作業空間

アプリケーション全体を一つの暗室として構成します。

| 空間 | 役割 |
|---|---|
| Film Library | フィルム・感光材料の保管と性質の確認 |
| Exposure Bench | RAWから仮想フィルムへの露光 |
| Loading Room | フィルムの現像タンクへの装填 |
| Wet Bench | 薬液調合・フィルム現像 |
| Drying Rack | 水洗・乾燥 |
| Light Table | ネガの観察・比較 |
| Enlarger | 印画紙への焼き付け |
| Print Bath | 印画紙の現像 |
| Archive | ネガ・プリント・現像記録の保管 |
| Laboratory | 物理現象の観察・実験 |

## ロードマップ（要約）

- **Phase 0 — Research & Technical Spike**: 主要論文・既存実装の分析、Xperia実機DNGの取得、ブラウザ上でのRAWデコード検証、WebGPU対応状況と端末性能の測定、Kodak特性曲線のデジタイズ、物理量と材料データ構造の決定、暗室UIの低忠実度プロトタイプ。成果物は技術調査書、材料データ、RAWデコーダー、検証計画。
- **Phase 1 — Reference Model**: CPUで動作する小規模な現像モデル、モノクロ潜像形成、現像液の消費と拡散、光学濃度の計算、特性曲線による経験的参照モデルとの比較、TRI-X 400の複数現像時間データによる校正。成果物はRAWから物理ベースのモノクロネガを生成する数値エンジン。
- **Phase 2 — Interactive Development**: 現像の時間発展、撹拌と薬液交換、液量・温度・希釈率のモデル、停止浴・定着の状態遷移、Laboratory Modeの内部状態可視化、比較実験。成果物は時間・現像液・撹拌で結果が変化する仮想現像環境。
- **Phase 3 — Darkroom Experience**: Film Library / Exposure Bench / Loading Room / Wet Bench / Light Table / Archive を物体中心のUIで実装し、物質の継続性と現像履歴の保存を検証。成果物はRAWを読み込み、仮想フィルムを現像し、ネガを観察できるブラウザアプリ。
- **Phase 4 — Optical Printing**: 引き伸ばし機と投影光学系、印画紙（最初の対象は ILFORD MULTIGRADE RC DELUXE）の露光モデル、テストストリップ、覆い焼き・焼き込み、印画紙現像の時間発展、反射濃度と観察光源。成果物はネガから銀塩プリントを制作する一連の暗室体験。
- **Phase 5 — GPU Optimization & Mobile**: 反応拡散モデルのWebGPU移植とCPU参照モデルとの一致検証、プレビューと高解像度計算の分離、粒子の確率的レンダリング、Xperiaでの性能評価、PWA対応、高品質書き出し。成果物はXperia上で実用的に動作するモノクロ暗室アプリ。
- **Phase 6 — Color Photography**: 分光露光、多層カラー乳剤、色素形成、層間相互作用、C-41 / ECN-2、漂白・定着、カラー印画紙、分光スキャン。成果物はカラー銀塩写真に対応した暗室シミュレーター。
- **Phase 7 — Material Laboratory**: ユーザーが分光感度・粒子分布・乳剤構造・現像液特性などを設計できる材料設計環境。実在材料と仮想材料を明確に区別する。

最初のMVPは **Kodak TRI-X 400 + D-76** の組み合わせを中心としたモノクロ現像で、印画紙による焼き付けまでを最初の主要な体験完成目標とします。

## 技術スタック

| 領域 | 技術 |
|---|---|
| フロントエンド | React / TypeScript |
| ビルド | Vite |
| RAWデコード | LibRaw / WebAssembly（Phase 0 で検証） |
| CPU参照実装 | TypeScript、必要に応じてWASM |
| GPU計算 | WebGPU / WGSL |
| 非同期処理 | Web Workers |
| UI描画 | React / SVG / Canvas |
| 画像描画 | WebGPU Canvas |
| ローカル保存 | IndexedDB / OPFS |
| オフライン利用 | PWA / Service Worker |
| テスト | Vitest / Playwright |
| 研究・校正 | Python / NumPy / SciPy |

原則として端末内で処理を完結させ、RAW画像をサーバーへ送信しません。主要対象は Xperia 上の Chrome、デスクトップブラウザにも対応します。WebGPUが使えない場合はCPUによる低解像度処理へフォールバックします。

## 開発

```bash
npm install
npm run dev        # 開発サーバー
npm run build      # 型チェック + プロダクションビルド
npm run typecheck  # 型チェックのみ
npm test           # テスト
```

## ディレクトリ構成

仕様書 6.2 に準拠します。UI、物理計算エンジン、材料データを明確に分離し、UIが直接画像を加工する構成にはしません。

- `src/darkroom/` — 作業空間ごとのUI
- `src/engine/` — 物理シミュレーションエンジン（raw / spectral / optics / latent-image / chemistry / grain / densitometry / printing ほか）
- `src/materials/` — フィルム・現像液・印画紙などの材料データ（出典と精度分類付き）
- `research/` — 文献、デジタイズデータ、校正・検証の記録
- `tests/` — unit / numerical / integration / visual / fixtures
- `docs/` — 仕様書と計画文書

## 現在の状態

Phase 0 のスキャフォールドです。物理モデル本体は未実装で、エンジンは型定義とモジュール骨子のみです。材料データは TRI-X 400 と D-76 のスタブ（公称値と出典のみ、特性曲線などは未デジタイズ）の状態です。

## ライセンス

**未決定。**

アプリケーション本体のライセンス、および既存OSS（Filmulator、Spektrafilm、LibRaw-Wasm 等）からコードやデータを採用する際のライセンス方針は未決定です。GPL系のコードやデータを採用する前に、アプリケーションの配布形態とライセンス方針を決定します（仕様書セクション8の注意参照）。
