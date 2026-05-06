# eMoodition

登録不要・文字だけ・24時間で消える簡易チャットアプリのモックです。

## このモックでできること

- 登録不要のチャットUI
- 既存チャットルーム5つ
- 自作ルーム作成
- 合言葉つき2人部屋風のルーム
- メッセージ50文字制限
- URL / メール / ID交換っぽい内容 / 成人向けキーワードのブロック
- 24時間経過したメッセージの自動非表示
- 作成ルームの簡易削除
- Instagram風のグラデーションUI
- 画像投稿なし

## 注意

これはバックエンドなしのモックです。データはブラウザの localStorage / sessionStorage に保存されます。
別端末・別ブラウザ間では同期されません。

本番化する場合は、Supabase / Firebase / Upstash Redis / Pusher などでリアルタイム通信とDBを追加してください。

## ローカル起動

```bash
npm install
npm run dev
```

ブラウザで以下を開きます。

```txt
http://localhost:3000
```

## GitHubに上げる

```bash
git init
git add .
git commit -m "Initial commit for eMoodition"
git branch -M main
git remote add origin https://github.com/YOUR_NAME/emoodition.git
git push -u origin main
```

## Vercelで公開

1. Vercelにログイン
2. Add New → Project
3. GitHubの `emoodition` リポジトリをImport
4. Framework PresetがNext.jsになっていることを確認
5. Build Commandは `next build`
6. Install Commandは `npm install`
7. Deployを押す

環境変数は不要です。
