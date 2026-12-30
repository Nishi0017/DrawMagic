# 描け、魔法

魔法学校の決闘場で、指で描いた魔法陣を羊皮紙ごと戦場へ送り出す。相手の詠唱を見て、速攻で止めるか、回避して大魔法を描くかを選ぶ、スマホ縦画面向けの一人称3Dブラウザゲーム。

**現在は設計段階。** このセットは開発用の文書5点。ゲーム本体はPhase 0から作成する。最初の目標は、成長要素なしでCPUと1試合遊び、すぐに再戦できること。

## 文書の使い方

5ファイルを同じ階層でリポジトリ直下に置く。既存ファイルがある場合は差分を確認して統合する。

| 文書 | 参照する場面 |
|---|---|
| [GAME_DESIGN.md](GAME_DESIGN.md) | 対戦ルール、画面、操作、時間制御を確認する |
| [MAGIC_SYSTEM.md](MAGIC_SYSTEM.md) | 手描き入力から魔法の効果と履歴を決める |
| [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) | 今回の作業範囲と合格条件を選ぶ |
| [AGENTS.md](AGENTS.md) | Codexで変更・検証する |

「確定」は合意済みの体験、「案」「仮値」は試遊で調整できる実装候補。例示した魔法名や倍率は固定仕様に含めない。

## 開発環境案

Codex CloudでTypeScript、Vite、Three.js、Canvas 2Dを使用。端末内保存はIndexedDBを想定する。PCではマウスドラッグでタッチ操作を再現する。

Phase 0でnpmスクリプトとロックファイルを用意した後の起動手順案。採用したNode.jsのバージョンと実行結果をPhase 0で追記する。

```sh
npm ci
npm run dev
```

開発サーバーが表示したURLを開く。検証は次の順で行う。

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

## 公開計画

GitHub Pagesを使用する。リポジトリ名を DrawMagic とした場合の想定先は https://nishi0017.github.io/DrawMagic/ 。リポジトリ名と公開状況は未確認。公開前に実際のサブパスでJS・画像・3D素材の読み込みと再読み込みを確認する。
