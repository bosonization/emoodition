# eMoodition Manual Refresh版

登録不要・文字だけ・24時間で消える簡易チャットアプリです。
この版は **Supabase Realtimeを使いません**。サーバ負荷を抑えるため、部屋選択時・送信時・更新ボタン押下時のみ最新内容を取得します。

## 構成

- Next.js App Router
- Tailwind CSS
- Supabase Auth Anonymous Sign-Ins
- Supabase Postgres
- Next.js API Routes
- Supabase Cron
- Vercel

## 仕様

- 登録不要の匿名ログイン
- 既存チャットルーム5つ
- 自作ルーム作成
- 質問＋合言葉つき部屋
- メッセージ50文字制限
- URL / メール / ID交換っぽい内容 / 成人向けキーワードのブロック
- 部屋選択時に最新メッセージ取得
- 手動更新ボタンは10秒に1回まで
- 任意で1分ごとの自動更新
- メッセージは24時間で削除
- 作成ルームは24時間で削除
- 作成ルームは最終アクセスから3時間で削除
- 空になっただけでは削除しない
- 作成者は手動削除可能
- 画像投稿なし

## 1. Supabase SQL

新規セットアップなら以下をSQL Editorで実行します。

```txt
supabase/schema.sql
```

旧Supabase Realtime版から更新する場合は以下を実行します。

```txt
supabase/migration-v03-manual-refresh.sql
```

## 2. Anonymous Sign-Insを有効化

```txt
Authentication
→ Sign In / Providers
→ Anonymous Sign-Ins
→ Enable
```

## 3. 環境変数

`.env.local` と Vercel Environment Variables に以下を設定します。

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
EMOODITION_SECRET=replace-this-with-a-long-random-string
```

`SUPABASE_SERVICE_ROLE_KEY` と `EMOODITION_SECRET` は絶対に公開しないでください。

## 4. ローカル起動

```bash
npm install
npm run dev
```

```txt
http://localhost:3000
```

## 5. GitHub / Vercel

```bash
git add .
git commit -m "Switch eMoodition to manual refresh mode"
git push
```

Vercelで環境変数を変更した場合はRedeployしてください。

## 注意

- Realtime購読はしていません。
- 部屋選択・送信・更新ボタンでのみDBアクセスします。
- 自動更新はUI上でON/OFFできます。初期値はON、間隔は1分です。
- 手動更新はクライアント側で10秒制限しています。公開運用するならAPI側にもIP/ユーザー単位のレート制限を追加するのがおすすめです。
