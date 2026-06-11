# タスクリスト (LINE請求送信パッケージ化と請求月表示バグ修正)

- [x] 実装計画 (`implementation_plan.md`) の作成
- [x] `task.md` の作成と管理
- [x] `Code.js` の `generateInvoicePdfs` 関数の修正
  - [x] 実行時のチーム記号プロンプト入力の追加
  - [x] 大文字小文字を区別しないチーム判定の追加
  - [x] 送信済判定で `TRUE` (Boolean) と `✅` (String) の両方に対応
  - [x] `periodStr` の表記揺れ補正（`5` -> `5月分`、`5月` -> `5月分` などの正規化）
- [x] `Code.js` の `executeBillingSend` 関数の修正
  - [x] 手動実行時のチーム記号プロンプト入力の追加
  - [x] `メッセージテンプレート` シートからのチームごとの案内文の読み込み
  - [x] 案内文内の `{TeamName}`、`{Period}`、`{PeriodStr}` の動的置換
  - [x] `flexMessage` のヘッダータイトルおよび通知 `altText` に `periodStr` を適用して「〇月分」と表示させる修正
  - [x] LINE送信時に「案内メッセージ」と「請求書カード」を1回（1通）のプッシュメッセージにまとめて送信するパッケージ化
  - [x] 送信完了時のステータス更新値を `"✅"` に変更
  - [x] 送信済判定で `TRUE` (Boolean) と `✅` (String) の両方に対応
- [/] テストデータ（チーム記号 `TST`）を用いた手動テストと動作検証
- [x] Walkthrough (`walkthrough.md`) の作成
