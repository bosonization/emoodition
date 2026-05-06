# eMoodition Supabase版

登録不要・文字だけ・24時間で消える簡易チャットアプリです。
この版は Supabase Realtime / Anonymous Auth / Next.js API Routes 対応です。

## 構成

- Next.js App Router
- Tailwind CSS
- Supabase Auth Anonymous Sign-Ins
- Supabase Postgres
- Supabase Realtime Postgres Changes
- Supabase Cron
- Vercel

## 機能

- 登録不要の匿名ログイン
- 既存チャットルーム5つ
- 自作ルーム作成
- 合言葉つき2人部屋
- メッセージ50文字制限
- URL / メール / ID交換っぽい内容 / 成人向けキーワードのブロック
- 24時間経過したメッセージの削除
- 入室者がいなくなった自作ルームの自動削除
- 画像投稿なし
- Instagram風グラデーションUI

## 1. Supabaseでプロジェクト作成

Supabaseで新規プロジェクトを作ります。

次に Dashboard > SQL Editor で以下を実行します。

```txt
supabase/schema.sql
```

## 2. Anonymous Sign-Insを有効化

Supabase Dashboardで以下を有効にします。

```txt
Authentication > Sign In / Providers > Anonymous Sign-Ins
```

## 3. APIキーを確認

Supabase Dashboard > Project Settings > API で以下を確認します。

```txt
Project URL
anon public key
service_role key
```

## 4. .env.local を作る

```bash
cp .env.local.example .env.local
```

`.env.local` を編集します。

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
EMOODITION_SECRET=replace-this-with-a-long-random-string
```

`SUPABASE_SERVICE_ROLE_KEY` と `EMOODITION_SECRET` は絶対にGitHubへ公開しないでください。

## 5. ローカル起動

```bash
npm install
npm run dev
```

```txt
http://localhost:3000
```

## 6. GitHubへpush

```bash
git add .
git commit -m "Supabase realtime version"
git push
```

まだremoteが壊れている場合は以下で直します。

```bash
git remote set-url origin https://github.com/bosonization/emoodition.git
git push -u origin main
```

## 7. Vercelに環境変数を設定

Vercel Project Settings > Environment Variables に以下を設定します。

```txt
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
EMOODITION_SECRET
```

その後、Redeployします。

## 注意

- `SUPABASE_SERVICE_ROLE_KEY` はサーバー専用です。
- クライアント側で使ってよいのは `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` だけです。
- NG判定は簡易版です。本番で厳密にやるならNGワード辞書、通報、レート制限、監査ログを追加してください。
- 無料利用の3〜4人チャット想定なら十分軽量ですが、公開範囲を広げるならBot対策とレート制限を入れてください。
