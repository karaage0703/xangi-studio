日本語 | [English](README.en.md)

# xangi-studio

[xangi](https://github.com/karaage0703/xangi)でPRや資料をレビューし、原稿を編集できる拡張機能です。

<p>
  <img src="docs/images/xangi-studio-cover.png" width="640" alt="xangi-studioのカバー画像。文書アイコンと、原稿の差分と付箋のイラスト">
</p>

## 主な機能

- PR・リポジトリ・資料の取り込み
- 差分・AIレビュー・概要の確認
- 原稿の編集・保存とHTMLプレビュー
- 成果物を添えたxangiへの作業依頼

## Quickstart

Node.js 22.12以降、xangi、認証済みのGitHub CLIが必要です。

```bash
npm ci
npm run build
gh auth status
xangi extension link ./xangi-extension.json
xangi extension start xangi-studio
xangi extension doctor xangi-studio
```

登録後はxangiのWeb UIで「xangi-studio」を開きます。

## ドキュメント

- [使い方ガイド](docs/usage.md) — 導入と操作
- [設計ドキュメント](docs/design.md) — 構成とデータ管理

## 開発

開発・検証の詳細は[検証ガイド](docs/testing.md)を参照してください。

```bash
npm run format:check
npm run build
npm test
```

## License

[MIT](LICENSE)
