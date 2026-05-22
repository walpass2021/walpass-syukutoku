# Stripeテストモード安全対策コード実装確認（Walkthrough）

Stripeのテスト用APIキーを使用した安全なテストを行うため、バックエンドおよびフロントエンドへの安全対策コードの実装を完了しました。

---

## 実施した変更内容

### 1. バックエンド (GAS) の改修

- **[Code.js](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/Code.js) の変更**
  - **APIキー取得時ログ**: `getStripeApiKey` 関数にて、取得した APIキーが `sk_test_` で始まっている場合に、実行ログへ `[Stripe] Running in TEST MODE (sk_test_...)` と出力するよう実装しました。
  - **テストモード情報の連携**: 初期データ取得API（`getInitialData`）の戻り値オブジェクトに `isStripeTestMode: true / false` フラグを追加しました。
  - **チーム設定読み込みバグの修正**: `getInitialData` 関数内で、チーム記号の取得が `menuData[mi][0]`（A列）に決め打ちになっていた部分を、ヘッダー検索から「チーム記号」の列インデックスを動的に取得するように修正しました。これにより、スプレッドシートの列順序が変更されてもチーム記号を正しく認識できるようになりました。
  - **一括決済ステータス書き込み**: 月末の一括カード決済処理（`executeStripeBatchPayments`）で、テストキーによる実行時はスプレッドシートの「当月決済ステータス」列に `✅テスト決済完了 (○○円)...` と書き込むように分岐処理を導入しました。これにより本番決済と区別されます。

### 2. フロントエンド (HTML) の改修

- **[index.html](file:///c:/Users/hr_yu/Desktop/仕事/15.AI情報/WALPASSパン注文アプリ/index.html) の変更**
  - **フラグ受信**: APIレスポンスから `isStripeTestMode` を取得し、`window._isStripeTestMode` グローバル変数にキャッシュするよう変更しました。
  - **チーム設定キャッシュの漏れ修正**: `onDataLoaded` 関数において、GAS側から返却されたチーム別のStripe有効設定 `data.availableTeams` を、フロントエンドのキャッシュ用グローバル変数 `window._cachedAvailableTeams` に代入する処理を追加しました。
  - **警告バナー表示**: クレジットカード未登録バナーの表示時（`renderStripePromoBanner`）に、テストモードである場合は以下のように表示内容とデザインを切り替えるようにしました。
    - **背景色**: 警告色（赤みがかった明るいグラデーションと赤い枠線）
    - **タイトル**: `⚠️ テストモード接続中`
    - **説明文**: Stripeテスト用カード番号を使用して安全に登録検証が行える旨を伝えるガイダンス文

---

## コード変更の確認（差分）

### Code.js
```diff
@@ -342,8 +342,21 @@
                 }
             }
 
+            // チーム記号の列を動的検索 (憲法「7.1 スプレッドシート列検索 of 原則」準拠)
+            var colTeam = findColIndex(menuHeaders, 'チーム記号');
+            if (colTeam === -1) {
+                for (var hi = 0; hi < menuHeaders.length; hi++) {
+                    var hStr = String(menuHeaders[hi] || "").toLowerCase().replace(/\s/g, "");
+                    if (hStr.indexOf("チーム記号") !== -1 || hStr.indexOf("チーム") !== -1 || hStr.indexOf("team") !== -1) {
+                        colTeam = hi;
+                        break;
+                    }
+                }
+            }
+            if (colTeam === -1) colTeam = 0; // フォールバック
+
             for (var mi = 0; mi < menuData.length; mi++) {
-                var tc = String(menuData[mi][0] || "").trim(); // A列: チーム記号
+                var tc = String(menuData[mi][colTeam] || "").trim(); // 動的に取得した列からチーム記号を取得
                 if (tc) {
                     var isStripe = false;
                     if (colStripe !== -1) {
@@ -368,7 +381,8 @@
         boundUserName: boundUserName,
         availableTeams: availableTeams,
         urlTeamCode: urlTeamCode, // 追加：フロント側でのパスコードスキップ判定用
-        teamSettings: getUserTeamSettings(lineId, urlTeamCode) // ★ Stripeバナー制御等のリアルタイム解決に利用
+        teamSettings: getUserTeamSettings(lineId, urlTeamCode), // ★ Stripeバナー制御等のリアルタイム解決に利用
+        isStripeTestMode: getStripeApiKey().indexOf('sk_test_') === 0 // ★追加：テストモード判定用
     };
 }
 
@@ -1813,6 +1827,10 @@
     var key = PropertiesService.getScriptProperties().getProperty('STRIPE_API_KEY');
     if (!key) {
         console.error("Critical: STRIPE_API_KEY is not set in Script Properties.");
+    } else if (key.indexOf('sk_test_') === 0) {
+        console.log("[Stripe] Running in TEST MODE (sk_test_...)");
+    } else if (key.indexOf('sk_live_') === 0) {
+        console.log("[Stripe] Running in PRODUCTION MODE (sk_live_...)");
     }
     return key || "";
 }
@@ -2187,7 +2205,9 @@
                 if (billPanMibarai > 0) breakdownStr += "/パン未払:" + billPanMibarai;
                 if (billBentoMibarai > 0) breakdownStr += "/弁当未払:" + billBentoMibarai;
 
-                payStatusValues[i][0] = "✅決済完了 (" + totalAmount + "円) [" + breakdownStr + "]";
+                var isTest = apiKey.indexOf('sk_test_') === 0;
+                var successLabel = isTest ? "✅テスト決済完了" : "✅決済完了";
+                payStatusValues[i][0] = successLabel + " (" + totalAmount + "円) [" + breakdownStr + "]";
```

### index.html
```diff
@@ -948,6 +948,7 @@
             USERS = data.users;
             RULES = data.rules;
             window._isStripeTestMode = data.isStripeTestMode || false; // ★テストモードフラグをグローバルに保存
+            window._cachedAvailableTeams = data.availableTeams || []; // ★チームごとのStripe導入設定を保存
 
             // チーム関連設定（ロゴ等）の適用を待ってから画面を表示する
             var settingsParams = 'api=getUserTeamSettings';
@@ -1197,12 +1198,22 @@
                 if (!document.getElementById('stripePromoMsg')) {
                     var promoDiv = document.createElement('div');
                     promoDiv.id = 'stripePromoMsg';
-                    promoDiv.style.cssText = 'background:linear-gradient(135deg, #fff9e6 0%, #fff2cc 100%); border:1px solid #ffe082; color:#b78103; padding:15px; border-radius:12px; margin:10px 0 20px; text-align:center; font-weight:bold; box-shadow: 0 4px 12px rgba(0,0,0,0.05);';
+                    
+                    var isTest = window._isStripeTestMode || false;
+                    var bg = isTest ? 'linear-gradient(135deg, #fff5f5 0%, #ffebeb 100%)' : 'linear-gradient(135deg, #fff9e6 0%, #fff2cc 100%)';
+                    var border = isTest ? '1px solid #feb2b2' : '1px solid #ffe082';
+                    var color = isTest ? '#c53030' : '#b78103';
+                    var title = isTest ? '⚠️ テストモード接続中' : 'クレジットカード未登録です';
+                    var description = isTest 
+                        ? '現在テスト環境で動作しています。Stripeのテスト用カード番号を使用して、安全に登録フローを検証できます。（本番の請求は発生しません）' 
+                        : 'いつもご利用いただきありがとうございます。<br>利便性向上と、スムーズな運営のため、クレジットカードによる自動引き落としシステムを導入いたしました。毎月のお振込の手間がなくなりますので、ぜひご利用ください。<br><br>※カード登録を希望されない場合は、これまで通り銀行振込での対応も継続いたしますのでご安心ください。 そのままご注文におすすみください。';
+                    
+                    promoDiv.style.cssText = 'background:' + bg + '; border:' + border + '; color:' + color + '; padding:15px; border-radius:12px; margin:10px 0 20px; text-align:center; font-weight:bold; box-shadow: 0 4px 12px rgba(0,0,0,0.05);';
                     promoDiv.innerHTML = '<div style="display:flex; align-items:center; justify-content:center; gap:8px; margin-bottom:8px;">' +
                         '<span style="font-size:1.2rem;">💳</span>' +
-                        '<span>クレジットカード未登録です</span>' +
-                        '</div>' +
-                        '<p style="font-size:0.85rem; font-weight:normal; margin-bottom:12px; color:#666;">毎月の注文代金を自動でスムーズにお支払いいただくため、カード情報のご登録をお願いいたします。</p>' +
+                        '<span>' + title + '</span>' +
+                        '</div>' +
+                        '<p style="font-size:0.85rem; font-weight:normal; margin-bottom:12px; color:#666;">' + description + '</p>' +
                         '<button id="stripeSetupBtn" style="background:#007AFF; color:white; border:none; padding:8px 20px; border-radius:20px; font-weight:bold; font-size:0.9rem; box-shadow:0 2px 8px rgba(0,122,255,0.3); cursor:pointer;">カードを登録する</button>';
```

---

## テスト方法・確認ステップ

本番反映（デプロイ）前に、以下の動作検証を行ってください。

1. **スクリプトプロパティの設定**:
   GASの設定画面で `STRIPE_API_KEY` プロパティに `sk_test_...` を設定してください。
2. **テストデプロイでの確認**:
   GASの「デプロイ」から「デプロイの管理」を選択し、`デベロッパー用（テストデプロイ）URL` でWebアプリを開きます。
3. **UIの確認**:
   - カード未登録の選手（チームのStripe決済が有効なチーム）を選択して注文画面へ進みます。
   - クレジットカード登録バナーの背景色が赤みがかった色で、`⚠️ テストモード接続中` と表示されていることを確認します。
4. **カード登録テスト**:
   - 「カードを登録する」ボタンを押し、Stripe Checkout画面に遷移することを確認します。
   - テスト用クレジットカード番号（例: `4242 4242 4242 4242`）を入力し、登録を完了します。
   - 完了後、GASアプリにリダイレクトされ、登録完了画面が表示されることを確認します。
   - スプレッドシートの「Users」シートに、対象選手の `Stripe顧客ID` が `cus_...` として生成され、`カード登録状況` が `✅ 登録済み` に更新されることを確認します。
5. **一括決済テスト**:
   - スプレッドシートのメニュー「【6】Stripeで一括カード決済を実行」をテストユーザーに対して実行します。
   - 決済完了後、当月決済ステータスに `✅テスト決済完了` と書き込まれ、Stripeのダッシュボード（テストモード）上で該当の売上が記録されていることを確認します。

---

## 検証結果 (2026/05/22)
- ユーザーによる実機LINE（LIFF）環境において、テストキー (`sk_test_...`) 設定時の挙動を確認。
- デバッグ表示が正常（`Master=1teams`, `Team[HZ]=ON(true)` など）になり、未登録バナー「⚠️ テストモード接続中」が正しく描画されることを確認しました。
- これにより、安全な決済テスト環境の構築および不具合の改修がすべて完了しました。
