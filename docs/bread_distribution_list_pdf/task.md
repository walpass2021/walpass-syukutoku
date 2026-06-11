# タスクリスト: パン配布リストPDF自動生成機能

- [x] **【フェーズ1】スプレッドシート設定 of 拡張**
  - [x] `ensureSheetsExist` の「メニュー設定」ヘッダー定義に `配布リスト形式` を追加
  - [x] 既存のスプレッドシート「メニュー設定」シートの末尾列に「配布リスト形式」を手動または自動で追加

- [x] **【フェーズ2】配布リスト作成UI (ダイアログ) の作成**
  - [x] 新規ファイル [distributionDialog.html](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/distributionDialog.html) を作成
  - [x] UIデザインの実装（日付・期間・チームの選択、作成実行ボタン）
  - [x] 完了時にPDFのダウンロードURLをダイアログ内に表示するロジックの実装

- [x] **【フェーズ3】バックエンド集計・PDF生成ロジックの実装**
  - [x] [Code.js](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/Code.js) にダイアログ表示用関数 `showDistributionDialog` を追加
  - [x] [Code.js](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/Code.js) にPDF生成用のコア関数 `generateDistributionListPdf` を追加
  - [x] `generateDistributionListPdf` 内で `Orders` および `Users` からデータを集計するロジックの実装
    - [x] フォーマットA (配布日合算、ユーザー主体)
    - [x] フォーマットB (注文日別、ユーザー主体)
    - [x] フォーマットC (注文日別、商品主体)
  - [x] 一時シートの作成、ソートデータ書き込み、セル結合（マージ）、行固定（ヘッダー繰り返し）および装飾ロジックの実装
  - [x] 一時シートをPDF変換しGoogleドライブ（チームフォルダまたは共通フォルダ）へ保存するロジックの実装
  - [x] 一時シートの削除および生成されたPDFの共有URL返却処理の実装

- [x] **【フェーズ4】カスタムメニューの更新**
  - [x] [Code.js](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/Code.js) の `onOpen` 関数に `【7】パン配布リストPDFを作成` を追加

- [x] **【フェーズ5】動作検証とリリース**
  - [x] フォーマットA, B, C それぞれについてテストデータを流し込み、PDFが期待通りに生成されるか確認
  - [x] セルのマージ範囲、罫線、ヘッダー背景色の見栄えを確認
  - [x] 完了後のGitコミットおよびデプロイ手順のリマインド
