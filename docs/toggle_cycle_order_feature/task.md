# タスクリスト：チームごとのサイクル自動注文機能の非表示制御

- `[x]` 1. バックエンド（GAS）の修正
  - `[x]` `Code.js` 内 of `ensureSheetsExist` 関数に `'サイクル機能非表示'` 列の定義を追加
  - `[x]` `Code.js` 内 of `getUserTeamSettings` 関数にて `'サイクル機能非表示'` の状態を判定し、`hideCycle` フラグを返す処理を追加
- `[x]` 2. フロントエンド（HTML/JS）の修正
  - `[x]` `index.html` 内 of `renderCycleUI` 関数で、`hideCycle` フラグが有効な場合にUIを非表示にする処理を追加
  - `[x]` `index.html` 内 of `showBoundUserView` 関数で、`hideCycle` フラグが有効な場合にUIを非表示にする処理を追加
- `[x]` 3. 動作確認とドキュメント作成
  - `[x]` 動作の検証（サイクル機能非表示を設定したチームとそうでないチームでの表示状態の確認）
  - `[x]` `walkthrough.md` の作成
