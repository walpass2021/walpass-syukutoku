# タスクリスト：重複注文防止およびサイクル重ねて適用機能の実装

- [x] `Code.js` の修正
  - [x] 日付フォーマット正規化関数 `normalizeDateStringForGAS` の実装
  - [x] `submitOrders` 関数での重複注文行削除処理の実装（同じ注文日で、今回のタイムスタンプと異なる過去の注文のみを削除）
  - [x] 1800行以上の大量データに対応する一括取得（`getValues`）高速化
- [x] `index.html` の修正（重複注文防止）
  - [x] `submitOrder` 内での重複検知ロジックの追加（`window._currentUserHistory` との照合）
  - [x] 重複検知時の `showModalAsync(..., 'three_button')` による3択モーダル表示と送信データの `isOverwrite` フラグの設定
- [x] `index.html` の修正（サイクル重ねて適用）
  - [x] `showModalAsync` に `cycle_confirm` タイプの3択UIを追加（クリアして適用 / 重ねて追加 / キャンセル）
  - [x] `applyCycle` 関数を拡張し、選択肢に応じた上書き・加算（重ねて追加）処理を実装
- [x] 動作確認・検証
  - [x] 新規注文の送信テスト（重複なし）
  - [x] 重複注文の送信テスト（上書き）
  - [x] 重複注文の送信テスト（追加）
  - [x] 重複注文の送信テスト（キャンセル）
  - [x] サイクルのクリアして適用テスト
  - [x] サイクルの重ねて追加テスト
- [x] 修正内容の確認ドキュメント (`walkthrough.md`) の作成・更新
