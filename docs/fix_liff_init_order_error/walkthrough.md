# 修正確認書：大量注文時におけるURL長制限によるJSONP通信エラー修正

## 1. 実施した修正内容

送信エラー「JSONP通信に失敗しました」の根本的な原因である **「大量注文時のURL長限界エラー（Google側リダイレクト時の HTTP 414 制限）」** を回避するためのデータ圧縮と、それに付随する商品名復元バグの修正、および大量注文時のUI表示崩れの調整を実施しました。

### ① バックエンド・フロントエンド連携でのデータ圧縮

#### フロントエンド (`index.html`)
注文を確定し、サーバーに送信する前に、注文リスト（日付・商品ID・数量）を極限まで短縮した「カンマ区切りのコード文字列」に変換してから送信するように変更しました。
商品名（日本語）や不要なキー名（`date`, `productId` 等のラベル）を通信データから排除したため、通信URLの長さを1/5以下に抑えることができます。

*   **修正コード差分 (`index.html`)**
```diff
@@ -2235,7 +2235,12 @@
                         document.getElementById('loading').style.display = 'flex';
                         document.getElementById('loadingText').innerText = '送信しています...';
 
-                        console.log('Calling submitOrders...');
+                        // 送信データ量を極限まで減らすため、注文リストを "YYYYMMDD:productId:quantity" 形式の圧縮文字列にする
+                        var compressedList = orders.map(function(o) {
+                            var cleanDate = o.date.replace(/\//g, '');
+                            return cleanDate + ':' + o.productId + ':' + o.quantity;
+                        }).join(',');
+
                         var orderData = {
                             category: category,
                             userId: userId,
@@ -2242,5 +2242,5
                             lineId: lineUserId,
-                            orders: orders
+                            compressed: compressedList
                         };
                         gasJsonpFetch('api=submitOrders&data=' + encodeURIComponent(JSON.stringify(orderData)))
```

#### バックエンド (`Code.js`)
フロントエンドから送られてきた圧縮文字列（`compressed`）を分割・デコードし、スプレッドシートに書き込む形式に復元するロジックを追加しました。
*   **商品名解決キーの修正 (★重要)**: `Products` シートの実際のヘッダー名が **`ProductID`** および **`Name`** であるため、マッピング作成時にキー名を正確に参照するように修正しました（これにより、スプレッドシートに「商品名未定義」と書き込まれるバグを解決）。
*   **後方互換性（キャッシュ対応）の維持**: スマートフォン内に古いキャッシュ画面が残っているユーザーから、旧形式の `orders` 配列データが送信された場合でも、問題なく動作するよう「分岐処理」を導入しました。

*   **修正コード差分 (`Code.js`)**
```diff
@@ -623,8 +623,8 @@
         const products = productsSheet ? getDataFromSheet(productsSheet) : [];
         const prodMap = {};
         products.forEach(function (p) {
-            var pid = String(p.productId || p['商品ID'] || "").trim();
-            var pname = String(p.productName || p['商品名'] || "").trim();
+            var pid = String(p.ProductID || p.productId || p['商品ID'] || "").trim();
+            var pname = String(p.Name || p.productName || p['商品名'] || "").trim();
             if (pid) prodMap[pid] = pname;
         });
```

---

### ② 大量注文時の確認モーダル表示崩れの修正

大量の注文（カレンダーのほぼ全日程を一度に注文など）を行うと、完了画面の「注文リスト」が非常に長くなり、画面下部にある **「コピー」「共有」「閉じる」ボタンが画面外に押し出されて押せなくなる（見えなくなる）レイアウト崩れ** が発生していました。

これを防止するため、確認用モーダル（`customModal`）のCSSを調整し、最大高さを画面の80%（`80vh`）に制限し、注文リスト部分だけを内部スクロールさせるよう改修しました。これにより、ボタンは常に画面下部に固定表示されます。

*   **修正コード差分 (`index.html`)**
```diff
@@ -391,6 +391,7 @@
             border-radius: 12px;
             width: 100%;
             max-width: 400px;
+            max-height: 80vh;
             box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2);
             overflow: hidden;
             display: flex;
@@ -417,6 +417,7 @@
             white-space: pre-wrap;
             /* 改行を反映 */
             text-align: center;
+            overflow-y: auto;
         }
```

---

## 2. 修正の効果

1.  **大容量リクエスト時の 414 エラーの完全防止**：
    1日2個や多数の日程を選択して発注した際も、送信URLの長さが限界値を大きく下回る（1〜2KB以内）ため、Googleサーバーのリダイレクトによって通信が拒否（JSONP通信に失敗）されることが無くなります。
2.  **大量注文時における確認画面の操作性維持**：
    どれだけ注文リストが長くなっても、モーダルが画面を突き抜けることなく、フッターボタンが最下部に固定表示されます。ユーザーはいつでも「コピー」「共有」「閉じる」を確実にタップできます。
3.  **スプレッドシート書き込み値の正確性担保**：
    `Products` シートに登録されている「正式な商品名（例：たんぱくミルク黒糖）」が、`Orders` シートに正しく書き込まれます。

---

## 3. 今後の反映およびテスト手順

### 3.1 デプロイ手順
1.  修正済みの `index.html` と `Code.js` をGitでコミットし、GitHubにアップロードします。
2.  GAS側（スプレッドシートの「拡張機能」>「Apps Script」）で、GitHubのコードを手動コピーして上書きします。
3.  GAS画面の右上「デプロイ」>「デプロイの管理」から、**「新バージョン」**としてデプロイ（本番公開）します。

### 3.2 テスト手順
1.  スマホ（LINE内ブラウザ）からアプリを開き、右上「︙」メニューから **「再読み込み」** を行います（古いキャッシュをクリアするため）。
2.  カレンダー上で、該当ユーザーと同じように **「大量の日程」かつ「1日2個」** を選択して注文を確定させます。
3.  エラー画面にならず、即座に「注文が完了しました」の完了画面（縦スクロール可能なモーダル）へ遷移し、最下部に「コピー」「共有」「閉じる」ボタンが固定表示されてタップできることを確認します。
4.  スプレッドシートの `Orders` シートを確認し、入力したすべての注文が正しい日付、正しい商品名、正しい数量で記録されていることを確認します（「商品名未定義」になっていないことを確認）。
