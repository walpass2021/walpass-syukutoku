# タスクリスト: LINE請求送信・Stripe一括決済のマルチ予約対応

- [x] LINE請求送信予約（`scheduleBilling` / `autoSendMonthlyBilling`）のマルチ予約化
  - [x] トリガーID単位での日時・チーム情報のリスト形式保存処理を実装。
  - [x] トリガー起動時に `e.triggerUid` から対象チームを判別して送信＆個別クリーンアップするロジックを実装。
- [x] Stripe一括決済予約（`scheduleStripePayments` / `runScheduledStripePayments`）のマルチ予約化
  - [x] トリガーID単位での日時・チーム情報のリスト形式保存処理を実装。
  - [x] トリガー起動時に `e.triggerUid` から対象チームを判別して一括決済＆個別クリーンアップするロジックを実装。
- [x] キャンセル関数（`cancelSchedule` / `cancelScheduledStripePayments`）のマルチ削除対応
  - [x] 全予約のトリガーおよびプロパティリストの一括クリア処理を実装。
- [x] 予約状況確認（`checkScheduledStatus`）のマルチ表示対応
  - [x] リスト保存された複数の予約情報を整理し、1つのダイアログに一覧表示するロジックを実装。
- [x] 動作確認・検証
  - [x] 別々のチーム・時間の予約を連続で登録し、正しく2件保存されるかテスト。
  - [x] それぞれの時間に対象チームのみが自動実行されるかテスト。
