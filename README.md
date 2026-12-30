# 描け、魔法

魔法学校の決闘場で、指で描いた魔法陣を羊皮紙ごと戦場へ送り出す。相手の詠唱を見て、速攻で止めるか、回避して大魔法を描くかを選ぶ、スマホ縦画面向けの一人称3Dブラウザゲーム。

**現在は Phase 0。** 上半分に Three.js の仮表示、下半分に羊皮紙の Canvas 2D 領域を用意しています。最初の目標は、成長要素なしでCPUと1試合遊び、すぐに再戦できること。

## 文書の使い方

| 文書 | 参照する場面 |
|---|---|
| [GAME_DESIGN.md](GAME_DESIGN.md) | 対戦ルール、画面、操作、時間制御を確認する |
| [MAGIC_SYSTEM.md](MAGIC_SYSTEM.md) | 手描き入力から魔法の効果と履歴を決める |
| [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) | 今回の作業範囲と合格条件を選ぶ |
| [AGENTS.md](AGENTS.md) | Codexで変更・検証する |

「確定」は合意済みの体験、「案」「仮値」は試遊で調整できる実装候補。例示した魔法名や倍率は固定仕様に含めない。

## 開発環境

Node.js 24 系を使用します。動作確認には Node.js 24.22.3 と npm 11.19.1 を使用しました。nvm を使っている場合は、リポジトリ直下で `nvm install` と `nvm use` を実行すると `.nvmrc` のバージョンが選ばれます。

リポジトリ直下で実行します。

```sh
npm ci
npm run dev
```

Vite が表示した `/DrawMagic/` の URL を開きます。上半分に決闘場のグリッド、下半分に羊皮紙が表示されます。

## 検証

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

`npm test` は Node.js 標準のテストランナーで Canvas の解像度計算を確認します。プレビューでは Vite が表示した `/DrawMagic/` の URL を開き、ビルド済みの画面を確認します。ブラウザの端末エミュレーションでスマホ縦画面に切り替えても、上下の領域が収まることを確認できます。

アプリのコードは `src/`、自動テストは `tests/`、ビルド出力は `dist/` にあります。

## 公開計画

GitHub Pagesを使用する。リポジトリ名を DrawMagic とした場合の想定先は https://nishi0017.github.io/DrawMagic/ 。Vite のベースパスは `/DrawMagic/` に設定済みです。公開前に実際のサブパスでJS・画像・3D素材の読み込みと再読み込みを確認する。
