# fxtwitter-mcp

[FxTwitter / FxEmbed API](https://docs.fxembed.com/api/introduction/) を使って、公開Xポストと添付メディアの情報を取得する読み取り専用のリモートMCPサーバーです。Cloudflare Workers + Honoで動きます。

公開ツールは `get_post` と `get_post_media` の2つです。MCPエンドポイントはステートレスなStreamable HTTPで、認証はありません。

> [!IMPORTANT]
> このプロジェクトはFxTwitter / FxEmbedの非公式クライアントです。公開デプロイすると、URLを知っている第三者も上流APIを呼び出せます。上流呼び出しはRate Limiting bindingで、独自ドメインへのアクセスは前段のWAFとレート制限で絞っていますが、不審な利用が続く場合はCloudflare Accessや独自認証を追加してください。

## 構成

- Cloudflare Workers
- Hono
- Cloudflare Agents SDK `createMcpHandler`
- MCP TypeScript SDK v2
- TypeScript
- Vitest + Cloudflare Workers runtime

## エンドポイント

| パス | メソッド | 用途 |
| --- | --- | --- |
| `/` | GET | サービス情報（独自ドメインではWAFで遮断） |
| `/health` | GET | ヘルスチェック |
| `/mcp` | GET / POST / DELETE | MCP Streamable HTTP |

## MCPツール

どちらも読み取り専用・非破壊・冪等なツールで、引数は公開Xポストの `url` だけです。

| ツール | 返す内容 |
| --- | --- |
| `get_post` | 本文、投稿者（ID・名前・スクリーンネーム）、投稿日時、言語、返信先、反応数、メディア件数、引用ポスト（`quote`） |
| `get_post_media` | 画像・動画・GIFのURL、サムネイルURL、サイズ、代替テキスト、動画の長さ |

- 引用ポストの場合、`get_post` の `quote` に引用元の本文・投稿者・投稿日時・言語・メディア件数・投稿URLを返します。引用でないときは `null` です。
  - 引用元にも本ポストと同じ確認（`type === "status"`、`provider === "twitter"`、半角数字のID、投稿者の `protected === false`、本文（空文字は可）・URL・日時・投稿者のIDとスクリーンネームの必須項目）をかけます。満たさない場合や削除・非公開などのtombstoneの場合は、内容を含めず `{ "available": false, "reason": "..." }` だけを返します（`reason` は `deleted` / `suspended` / `private` / `blocked` / `unavailable`）。
  - 引用元のURLは、ツールが受け付ける標準形式で同じIDを指す場合だけ、クエリとフラグメントを除いて返します。引用元のメディアは、このURLが `null` でなければ `get_post_media` に渡すと取得できます。
  - 引用元がさらに別のポストを引用していても、その先は返しません。FxTwitterの応答では引用元の引用先が省かれることがあり、あるかどうかを確かめられないためです。引用元がさらに引用しているかは、引用元のURLを `get_post` に渡すと分かります。
  - 引用元が削除・非公開などで上流の応答に引用元そのものが含まれない場合は、引用なし（`null`）と区別できないことがあります。
- リンク先やメディア本体は取得しません。動画はURLまでです。
- 取得に成功しても、そのポストが現在も公開されている保証はありません。非公開・削除・閲覧制限が後から分かった場合は、その情報を使わないでください。
- 投稿検索・ユーザー検索は公式APIの復旧後に再検討します。

### 受け付けるURL

`https://x.com/{user}/status/{id}` 形式の標準投稿URLだけを受け付けます。

- ホストは `x.com` と `twitter.com` だけです（`www.` や `mobile.` は受け付けません）。
- URLの正規化前に生の文字列で形式を確認し、ユーザー情報（`user@`）、明示ポート（`:443` を含む）、`/photo/1` などの余分なパス、`..` や連続スラッシュ、パーセントエンコードされたパスを拒否します。
- IDは半角数字だけを取り出し、クエリとフラグメントは上流へ送りません。

## ローカル実行

Node.js 20以降が必要です。PowerShellでプロジェクトのルートから実行します。

```powershell
npm install
npm run dev
```

起動後のMCP URLは `http://localhost:8787/mcp` です。

MCP Inspectorで接続確認する場合:

```powershell
npx @modelcontextprotocol/inspector@latest
```

InspectorでTransportにStreamable HTTP、URLに `http://localhost:8787/mcp` を指定します。

## 検証

```powershell
npm test
npm run typecheck
npm run types:check
npm run deploy:dry-run
```

すべてを順番に実行する場合:

```powershell
npm run check
```

テストではURLの検証、引用ポスト（引用元の確認、tombstone、URLの扱い）、タイムアウト、JSON不正、5 MiB上限、本文コード失敗、ID不一致、tombstone、レート超過、レート制限の設定漏れと失敗、ログ内容、MCPツール一覧、Origin検証をCloudflare Workersランタイム上で確認します。外部API通信はモックされます。

## デプロイ

独自ドメイン `https://the9ball-fxtwitter-mcp.the9ball.net/mcp` だけで公開します（`wrangler.jsonc` の `routes`）。独自ドメインとDNSレコードはwranglerが作ります。

- 前段のWAFとレート制限は [the9ball/cloudflare-infra](https://github.com/the9ball/cloudflare-infra) の `terraform/waf.tf` で管理します。独自ドメインでは `/mcp` と `/health` 以外のパスを遮断します。
- `workers.dev` とプレビューURLはこのゾーンを通らずWAFが効かないため、`workers_dev` と `preview_urls` を `false` にしています。
- 先にcloudflare-infra側のWAFをApplyしてから、このWorkerをデプロイします。逆の順だと、デプロイからApplyまでの間はWAFなしで公開されます。

Cloudflareの認証は `wrangler login` で行うか、APIトークンを環境変数 `CLOUDFLARE_API_TOKEN` に入れてから実行します。トークンはコードやIssue、PRに書かないでください。

```powershell
npm run deploy
```

## 制限と安全対策

- 上流は `https://api.fxtwitter.com/2/status/{id}` に固定しています。クエリは付けません。
- Cookie・認証情報は送らず、リダイレクトは追いません。
- HTTP 200、JSONの `code === 200`、`status.type === "status"`、`status.id` の文字列完全一致、`provider === "twitter"`、投稿者の `protected === false` をすべて確認します。本文（空文字は可）・URL・日時・投稿者のIDとスクリーンネームが欠けている場合も含め、欠落・不一致・tombstoneは失敗として返します。
- FxTwitterが要求する識別用User-Agentを送信します。
- 上流リクエストは10秒でタイムアウトし、レスポンスは5 MiBまで読み込みます。
- 上流を呼ぶ直前にWorkersのRate Limiting binding（`FXTWITTER_RATE_LIMITER`）で、拠点ごとに共通キー `fxtwitter-upstream` で毎分30件に制限します。bindingがないときや確認に失敗したときは、上流を呼ばずにエラーを返します。Rate Limiting bindingはCloudflareの拠点ごとに数える近似値なので、全体での厳密な上限ではありません。値は `wrangler.jsonc` で変更できます。
- ログには投稿URL・ID・本文・メディアURL・生のリクエストを残さず、ツール名・結果区分・所要時間だけを出力します。リクエストURLなどを記録するWorkers LogsのInvocation Logsは `wrangler.jsonc` で無効にしています。例外時のログも固定の内容だけです。
- FxTwitter APIのレート制限や利用条件に従ってください。

## ライセンス

[MIT License](./LICENSE) © 2026 Tomoya Ogawa
