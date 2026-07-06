# タスクリスト: リッチメニュー変更時の自動検知・更新バグの修正

- [x] `checkAllRichMenuStatus`（状況確認）の改修
  - [x] 期待されるメニューID（`expectedMenuId`）を考慮したスキップ判定に変更する。
- [x] `applyRichMenusToAllUsers`（全員に反映）の改修
  - [x] 期待されるメニューID（`expectedMenuId`）を考慮したスキップ判定に変更する。
  - [x] 反映成功時のステータスセル書き込みに、適用したリッチメニューIDを含める（例: `✅反映済み (menuId)`）。
- [x] `checkRichMenuStatusForRawData` の改修
  - [x] LINEサーバーとの一致確認成功時、ステータス文字列にメニューIDを含める（例: `✅反映済み (menuId)`）。
- [x] 動作確認・検証
  - [x] Usersシート上のリッチメニュー状況のセルの値が期待通りに更新・スキップされることを確認する。
