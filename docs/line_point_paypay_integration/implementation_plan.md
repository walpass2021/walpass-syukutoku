# 新規LINE環境・ポイント管理・PayPay特典自動配信 実装計画（機能スリム化版）

## 1. システム構成・採用機能

今回の特定高校サッカー部向け環境では、不要な決済・請求系ロジック（Stripe連携・請求書PDF生成・未払い消込）を完全に削ぎ落とし、以下の機能に特化した軽量・高信頼なシステムを構築します。

| カテゴリ | 機能 | ステータス |
| :--- | :--- | :--- |
| **A. 注文・基本機能** | ① パン注文（LIFF） | ✅ **採用** |
| | ② 注文履歴確認 | ✅ **採用** |
| | ③ 配送カレンダー | ✅ **採用** |
| **B. 新規機能** | ④ ポイント管理（個人1個=1pt / 25pt・50pt判定 / チーム累計） | 🌟 **新規追加** |
| | ⑤ PayPay受取リンク自動Push配信（Flex Message） | 🌟 **新規追加** |
| **C. 決済・請求系** | ⑥ Stripe決済連携 | ❌ **削除・除外** |
| | ⑦ 請求書PDF自動生成・送信 | ❌ **削除・除外** |
| | ⑧ 未払い・入金消込管理 | ❌ **削除・除外** |
| **D. LINE・管理系** | ⑨ リッチメニュー設定 | ✅ **採用（単一/シンプル運用）** |
| | ⑩ LINE一斉・予約配信 | ✅ **採用** |

---

## 2. スプレッドシート構成（推奨）

既存のスプレッドシートをコピーして利用します。

### ① `Users` シート（部員マスタ）
既存列 ＋ 末尾にポイント管理用列を追加：
- `UserID`, `Name`, `Kana`, `LINE_ID`, `Category`, `チーム記号`, `単価`
- **`累計ポイント`**（自動加算）
- **`25pt達成日`**（自動記録）
- **`25pt特典付与済`**（TRUE/日時：二重配布防止）
- **`50pt達成日`**（自動記録）
- **`50pt特典付与済`**（TRUE/日時：二重配布防止）

### ② `Orders` シート（注文履歴）
既存仕様のまま（`Timestamp`, `Category`, `UserID`, `UserName`, `OrderDate`, `ProductID`, `ProductName`, `Quantity`, `単価`）。

### ③ `PayPay特典ストック` シート（★新規作成）
PayPayリンクを管理者が事前投入しておくシート：
- `特典ID`（任意）
- `マイルストーン`（`25pt` / `50pt`）
- `金額`（`200` / `500`）
- `PayPay受取URL`（`https://pay.paypay.ne.jp/...`）
- `ステータス`（`未使用` / `配布済` / `エラー`）
- `配布先UserID` / `配布先氏名` / `配布先LINE_ID` / `配布日時`

### ④ `Products` / `メニュー設定` / `LINE連携ログ` シート
既存の運用に合わせて維持。

---

## 3. 実装詳細

### A. スクリプトプロパティの整理
- `CHANNEL_ACCESS_TOKEN`: LINE Messaging API チャネルアクセストークン（長期）
- `LIFF_ID`: 新規作成したLIFFアプリのID

### B. ポイント管理 & マイルストーン自動判定 (`Code.js`)
1. **`submitOrders` 注文処理フック**:
   - 注文保存後、今回注文個数の合計（`orderCount`）を算出。
   - `Users` シートの対象部員の `累計ポイント` に加算。
2. **`processPointMilestones` 特典判定 & 引き当て**:
   - 累計ポイントが **25pt以上** かつ **25pt特典付与済が未設定** ──► 200円分PayPay引き当て & Push送信
   - 累計ポイントが **50pt以上** かつ **50pt特典付与済が未設定** ──► 500円分PayPay引き当て & Push送信
   - `PayPay特典ストック` シートの該当マイルストーン・`未使用` 行を1件「配布済」に更新。
   - `Users` シートの付与フラグを `TRUE` に更新（二重配布を完全防止）。

### C. PayPay達成認定 Flex Message の自動Push配信 (`Code.js`)
- サッカー部の士気を高めるスポーティなFlex Messageカード。
- 「🎉 25pt達成！おめでとうございます！」「PayPayマネーライト 200円分」
- 「🎁 PayPayを受け取る」ボタン（タップでURLが開く）。

### D. 不要コードの削除・クリーンアップ
- `Code.js` 内の Stripe 決済（Webhook、Checkout Session生成、顧客紐付け）の削除。
- `Code.js` 内の PDF帳票生成（Google Docs / PDFコンバート、フォルダ保存）の削除。
- `index.html` 内の Stripe 支払い設定画面（`mode=payment_setup`）の整理。

---

## 4. 変更対象ファイル
- [MODIFY] [Code.js](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ%20-%20syukutokuー/Code.js)
- [MODIFY] [index.html](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ%20-%20syukutokuー/index.html)
- [MODIFY] [docs/line_point_paypay_integration/task.md](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ%20-%20syukutokuー/docs/line_point_paypay_integration/task.md)
- [NEW] [docs/line_point_paypay_integration/walkthrough.md](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ%20-%20syukutokuー/docs/line_point_paypay_integration/walkthrough.md)

---

## 5. 検証計画
- ポイント加算・25pt/50pt達成判定・特典引き当て・二重配布防止のテストコード実行。
- 削ぎ落とし後の注文機能（`submitOrders`）、履歴表示（`getOrderHistory`）、カレンダー（`calendar.html`）、LINE一斉配信が正常に稼働することの確認。
