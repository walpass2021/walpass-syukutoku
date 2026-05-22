# Stripeテストモード安全対策コード実装タスクリスト

- [x] `Code.js` の改修
  - [x] `getStripeApiKey()` 等でのテストモードのログ出力（`sk_test_` の検知時）
  - [x] `getInitialData()` の返却値に `isStripeTestMode` を追加
  - [x] `executeStripeBatchPayments()` でテスト決済時に `✅テスト決済完了` と書き込むように変更
- [x] `index.html` の改修
  - [x] `renderStripePromoBanner()` でテストモード時にバナー表示を「⚠️ テストモード接続中」に変更
- [x] バグ修正（チームStripe導入判定が正常に動作しない不具合の解消）
  - [x] `Code.js` の `getInitialData` 内でチーム記号の取得列インデックスをヘッダー検索から動的取得するよう修正
  - [x] `index.html` の `onDataLoaded` 内で `data.availableTeams` を `window._cachedAvailableTeams` に正しくキャッシュするよう修正
- [x] 動作確認・検証
  - [x] コードの整合性および構文チェック
  - [x] Gitへの変更内容の案内
