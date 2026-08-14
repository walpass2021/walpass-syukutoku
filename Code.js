// === [環境設定・定数] 未来のPDF帳票自動化に向けた設定値 ===
var TEMPLATE_DOC_ID = '1R0LTfEOr9Kca57Da1nJeewjSdSgw26Vw8rHGitnemvU';
var OUTPUT_FOLDER_ID = '1oRGACNVq4V8lgvzolSX8aLJUWOqi4QMu';

/**
 * ユーティリティ：ヘッダー行から特定の名前の列を柔軟に探す（大文字開文字・空白・アンダースコアを無視）
 */
function findColIndex(headers, targetName) {
    if (!headers || !targetName) return -1;
    var normTarget = targetName.toLowerCase().replace(/[\s_]/g, '');
    for (var i = 0; i < headers.length; i++) {
        var h = String(headers[i] || "").toLowerCase().replace(/[\s_]/g, '');
        if (h === normTarget) return i;
    }
    return -1;
}


function parseNumberSafe(val) {
    if (val === undefined || val === null || val === "") return 0;
    var str = String(val).replace(/[０-９]/g, function (s) {
        return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
    });
    return Number(str) || 0;
}

/**
 * LINE Messaging API Webhook & V2.0 Frontend API Endpoint
 */
function doPost(e) {
    try {
        var postData = JSON.parse(e.postData.contents);

        // === V2.0用 API機能 (外部フロントエンドからPOSTされた場合) ===
        if (postData.action) {
            var result;
            if (postData.action === 'submitOrders') {
                result = submitOrders(postData.payload);
            } else if (postData.action === 'bindLineIdToUser') {
                result = bindLineIdToUser(postData.payload.userId, postData.payload.lineId);
            } else {
                result = JSON.stringify({ success: false, message: "Unknown API action: " + postData.action });
            }
            return ContentService.createTextOutput(result).setMimeType(ContentService.MimeType.JSON);
        }

        // === 従来のLINE Messaging API Webhook (LINEチャットからの受信) ===
        var events = postData.events;
        if (!events || events.length === 0) return ContentService.createTextOutput(JSON.stringify({ status: 'ok' })).setMimeType(ContentService.MimeType.JSON);

        var ss = SpreadsheetApp.getActiveSpreadsheet();
        var inboxSheet = ss.getSheetByName('LINE受信箱');
        if (!inboxSheet) {
            inboxSheet = ss.insertSheet('LINE受信箱');
            inboxSheet.getRange(1, 1, 1, 3).setValues([["受信日時", "送信されたお名前", "LINEユーザーID"]]);
        }

        events.forEach(function (event) {
            if (event.type === "message" && event.message.type === "text") {
                var text = event.message.text.trim();
                var lineId = event.source.userId;

                // 重複登録の防止（すでにそのLINE IDが存在するかチェック）
                var lastRow = inboxSheet.getLastRow();
                var alreadyExists = false;
                if (lastRow >= 2) {
                    var lineIdsInSheet = inboxSheet.getRange(2, 3, lastRow - 1, 1).getValues(); // C列(3列目)がLINE ID
                    for (var i = 0; i < lineIdsInSheet.length; i++) {
                        if (String(lineIdsInSheet[i][0]).trim() === lineId) {
                            alreadyExists = true;
                            break;
                        }
                    }
                }

                if (!alreadyExists) {
                    // A: 受信日時, B: 送信されたお名前, C: LINEユーザーID
                    inboxSheet.appendRow([new Date(), text, lineId]);
                }

                // 自動返信は別途設定済みのため、ここでは行わない
            }
        });

        return ContentService.createTextOutput(JSON.stringify({ status: 'ok' })).setMimeType(ContentService.MimeType.JSON);

    } catch (err) {
        console.error("doPost Error:", err);
        return ContentService.createTextOutput(JSON.stringify({ error: String(err) })).setMimeType(ContentService.MimeType.JSON);
    }
}

/**
 * 登録画面からの直接送信用関数 (Frontend から google.script.run で呼ばれる)
 */
function submitRegistration(teamCode, kanjiName, kanaName, lineId) {
    try {
        var ss = SpreadsheetApp.getActiveSpreadsheet();
        var logSheet = ss.getSheetByName('LINE連携ログ');

        if (!logSheet) {
            logSheet = ss.insertSheet('LINE連携ログ');
            logSheet.getRange(1, 1, 1, 5).setValues([["Timestamp", "チーム", "漢字名", "カタカナ名", "LINE ID"]]);
        }

        // シートに記録
        logSheet.appendRow([new Date(), teamCode || "", kanjiName || "", kanaName || "", lineId || ""]);

        return { success: true, message: "登録が完了しました。" };
    } catch (e) {
        console.error("submitRegistration error:", e);
        throw new Error("登録処理中にエラーが発生しました: " + String(e));
    }
}

/**
 * LINE Messaging API：返信（リプライ）
 */
function replyToUser(replyToken, messageText) {
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    if (!channelToken) return;

    var url = 'https://api.line.me/v2/bot/message/reply';
    var payload = {
        'replyToken': replyToken,
        'messages': [{ 'type': 'text', 'text': messageText }]
    };

    UrlFetchApp.fetch(url, {
        'headers': {
            'Content-Type': 'application/json; charset=UTF-8',
            'Authorization': 'Bearer ' + channelToken,
        },
        'method': 'post',
        'payload': JSON.stringify(payload)
    });
}

function doGet(e) {
    // 1. パラメータの正規化 (LIFFのliff.state等からも取得)
    var team = e.parameter.team || "";
    var mode = e.parameter.mode || "";

    // 2. LIFFからのリダイレクト等の場合、liff.state にパラメータがエンコードされて入ることがある
    if (e.parameter['liff.state']) {
        try {
            var stateStr = String(e.parameter['liff.state']);
            // ?team=xxx&mode=xxx 形式をパース
            var searchStr = stateStr.indexOf('?') !== -1 ? stateStr.split('?')[1] : stateStr;
            var pairs = searchStr.split('&');
            for (var i = 0; i < pairs.length; i++) {
                var kv = pairs[i].split('=');
                if (kv.length === 2) {
                    var key = decodeURIComponent(kv[0]);
                    var val = decodeURIComponent(kv[1]);
                    if (!team && key === 'team') team = val;
                    if (!mode && key === 'mode') mode = val;
                }
            }
        } catch (ex) {
            console.error("liff.state error", ex);
        }
    }

    // === Stripe連携：リッチメニューからのお支払い登録中継ぎ ===
    if (mode === 'payment_setup') {
        var setupHtmlOutput = HtmlService.createHtmlOutputFromFile('index');
        setupHtmlOutput.append('<script>var _gasInjectedTeam = ' + JSON.stringify(team) + '; var _gasInjectedMode = "payment_setup";</script>');
        return setupHtmlOutput.setTitle('お支払い設定').addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }

    // === Stripe連携：お支払い登録成功後の自動消込とサンキュー画面 ===
    if (mode === 'payment_success') {
        var sessionId = e.parameter.session_id || "";
        if (sessionId) {
            confirmStripePaymentSuccess(sessionId);
        }
        var successHtmlOutput = HtmlService.createHtmlOutputFromFile('index');
        successHtmlOutput.append('<script>var _gasInjectedTeam = ' + JSON.stringify(team) + '; var _gasInjectedMode = "payment_success";</script>');
        return successHtmlOutput.setTitle('登録完了').addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }

    // === V2.1 配送カレンダー機能 ===
    if (mode === 'calendar') {
        const calendarId = getCalendarIdByTeam(team);
        const teamSettings = getUserTeamSettings(null, team); // チーム設定を取得

        try {
            const template = HtmlService.createTemplateFromFile('calendar');
            template.calendarId = calendarId;
            template.teamCode = team;
            template.logoUrl = teamSettings ? teamSettings.logoUrl : "";
            template.themeColor = teamSettings ? teamSettings.themeColor : "#000000";

            return template.evaluate()
                .setTitle('配送カレンダー')
                .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
                .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
        } catch (fileErr) {
            return ContentService.createTextOutput("エラー: calendar.html が見つからないか、中身にエラーがあります。\n" + fileErr.toString());
        }
    }

    // === V2.0用 API機能 (JSONP対応) ===
    if (e && e.parameter && e.parameter.api) {
        var action = e.parameter.api;
        var callback = e.parameter.callback; // JSONP用 (CORS回避用)
        var result;

        try {
            if (action === 'getInitialData') {
                var lineId = e.parameter.lineId || null;
                var teamCode = e.parameter.teamCode || null;
                var mode = e.parameter.mode || null;
                result = getInitialData(lineId, teamCode, mode);
            } else if (action === 'getOrderHistory') {
                var lineId = e.parameter.lineId || null;
                var userId = e.parameter.userId || null;
                result = getOrderHistory(lineId, userId);
            } else if (action === 'getUserTeamSettings') {
                var lineId = e.parameter.lineId || null;
                var teamCode = e.parameter.teamCode || null;
                result = getUserTeamSettings(lineId, teamCode);
            } else if (action === 'submitOrders') {
                var data = e.parameter.data ? JSON.parse(e.parameter.data) : {};
                result = submitOrders(data);
            } else if (action === 'bindLineIdToUser') {
                var uid = e.parameter.userId || '';
                var lid = e.parameter.lineId || '';
                result = bindLineIdToUser(uid, lid);
            } else if (action === 'getCalendarEvents') {
                var calId = e.parameter.calendarId || null;
                result = getCalendarEvents(calId);
            } else if (action === 'getStripeSetupUrl') {
                var lineId = e.parameter.lineId || null;
                var teamCode = e.parameter.teamCode || null;
                result = getStripeSetupUrl(lineId, teamCode);
            } else {
                result = { error: "Unknown API action: " + action };
            }
        } catch (err) {
            result = { error: err.toString() };
        }

        // JSONP または JSON で返却
        if (callback) {
            var output = callback + '(' + JSON.stringify(result) + ');';
            return ContentService.createTextOutput(output).setMimeType(ContentService.MimeType.JAVASCRIPT);
        } else {
            return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
        }
    }

    // === V1.0用 従来のHTML出力 (後方互換性のため維持) ===
    var htmlOutput = HtmlService.createHtmlOutputFromFile('index');
    htmlOutput.append('<script>var _gasInjectedTeam = ' + JSON.stringify(team) + '; var _gasInjectedMode = ' + JSON.stringify(mode) + ';</script>');

    return htmlOutput
        .setTitle('WALPASS')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * 必要な初期データ（商品一覧、ユーザー一覧など）を取得する
 */
function getInitialData(lineId, urlTeamCode, mode) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    // (高速化のため日々の起動時はシート存在チェックをスキップ。スプレッドシート起動時のonOpenのみで実行させます)

    var productsSheet = ss.getSheetByName('Products');
    var products = getDataFromSheet(productsSheet);

    var rulesSheet = ss.getSheetByName('DeliveryRules');
    var rules = getDataFromSheet(rulesSheet);

    var usersSheet = ss.getSheetByName('Users');
    var allUsersObj = getDataFromSheet(usersSheet);

    var isBound = false;
    var boundUserName = "";
    var filteredUsers = [];

    if (allUsersObj.length > 0) {
        // 1. LINE IDで登録済みかチェック
        if (lineId) {
            for (let i = 0; i < allUsersObj.length; i++) {
                const u = allUsersObj[i];
                // 表記揺れ（LINE_ID、LINE ID）を許容してLINE IDを取得
                const sheetLineIdValue = String(u['LINE_ID'] || u['LINE ID'] || "").replace(/，/g, ",").trim();
                const sheetLineIds = sheetLineIdValue.split(',').map(function(s) { return s.trim(); });
                
                if (sheetLineIds.indexOf(lineId) !== -1) {
                    var tempName = String(u['Name'] || "").trim();
                    // 名前が登録されていて、かつ「未設定」「未登録」「仮登録」などではない場合のみ「紐付け済み」とする
                    if (tempName && tempName !== "未設定" && tempName !== "未登録" && tempName !== "仮登録") {
                        isBound = true;
                        boundUserName = tempName;
                        filteredUsers.push(u);
                        console.log("Matched bound user: " + boundUserName + " (row " + (i + 2) + ")");
                        break;
                    }
                }
            }
        }

        // 2. 未登録の場合は登録候補者リストを作成
        if (!isBound) {
            for (let i = 0; i < allUsersObj.length; i++) {
                const u = allUsersObj[i];
                const teamCode = String(u['チーム記号'] || "").trim();
                // urlTeamCode が指定されていればそのチームのみ、指定されていなければ（または 'null' なら）全ユーザーを出す
                if (!urlTeamCode || urlTeamCode === 'null' || teamCode === urlTeamCode) {
                    filteredUsers.push(u);
                }
            }
        }
    }

    // 3. メニュー設定シートのデータを1回だけロード（重複読み込み防止キャッシュ）
    var availableTeams = [];
    var menuHeaders = [];
    var menuData = [];
    var menuSheet = ss.getSheetByName('メニュー設定');
    if (menuSheet) {
        var menuLastRow = menuSheet.getLastRow();
        if (menuLastRow >= 2) {
            var menuMaxCol = Math.max(menuSheet.getLastColumn(), 1);
            menuHeaders = menuSheet.getRange(1, 1, 1, menuMaxCol).getValues()[0];
            menuData = menuSheet.getRange(2, 1, menuLastRow - 1, menuMaxCol).getValues();
            
            // チーム記号とStripe決済の列を探す
            var colStripe = findColIndex(menuHeaders, 'カード決済導入');
            if (colStripe === -1) colStripe = findColIndex(menuHeaders, 'カード決済');
            if (colStripe === -1) {
                for (var hi = 0; hi < menuHeaders.length; hi++) {
                    var hStr = String(menuHeaders[hi] || "").toLowerCase().replace(/\s/g, "");
                    if (hStr.indexOf("カード") !== -1 || hStr.indexOf("決済導入") !== -1 || hStr.indexOf("stripe") !== -1) {
                        colStripe = hi;
                        break;
                    }
                }
            }
            
            var colTeam = findColIndex(menuHeaders, 'チーム記号');
            if (colTeam === -1) {
                for (var hi = 0; hi < menuHeaders.length; hi++) {
                    var hStr = String(menuHeaders[hi] || "").toLowerCase().replace(/\s/g, "");
                    if (hStr.indexOf("チーム記号") !== -1 || hStr.indexOf("チーム") !== -1 || hStr.indexOf("team") !== -1) {
                        colTeam = hi;
                        break;
                    }
                }
            }
            if (colTeam === -1) colTeam = 0;

            for (var mi = 0; mi < menuData.length; mi++) {
                var tc = String(menuData[mi][colTeam] || "").trim();
                if (tc) {
                    var isStripe = false;
                    if (colStripe !== -1) {
                        var val = String(menuData[mi][colStripe] || "").trim().toLowerCase();
                        isStripe = (val === "true" || val === "〇" || val === "○" || val === "◯" || val === "◎" || val.indexOf("true") !== -1 || val.indexOf("導入") !== -1 || val === "1" || val === "yes" || val === "on" || val.indexOf("丸") !== -1 || val.indexOf("まる") !== -1);
                    }
                    availableTeams.push({
                        code: tc,
                        enableStripe: isStripe
                    });
                }
            }
        }
    }

    var orders = [];
    if (mode === 'history' && isBound && filteredUsers.length > 0) {
        var historyRes = getOrderHistory(lineId, filteredUsers[0].UserID);
        if (historyRes && historyRes.success) {
            orders = historyRes.orders;
        }
    }

    return {
        products: products,
        users: filteredUsers,
        rules: rules,
        isBound: isBound,
        boundUserName: boundUserName,
        availableTeams: availableTeams,
        urlTeamCode: urlTeamCode, // 追加：フロント側でのパスコードスキップ判定用
        teamSettings: getUserTeamSettings(lineId, urlTeamCode, allUsersObj, menuData, menuHeaders), // キャッシュデータを渡す！
        isStripeTestMode: getStripeApiKey().indexOf('sk_test_') === 0, // ★追加：テストモード判定用
        orders: orders // 通信削減のために履歴データを合算して返却
    };
}

function getOrderHistory(lineId, directUserId) {
    var result = { success: false, message: "不明なエラー" };
    try {
        if (!lineId && !directUserId) {
            result.message = "LINE IDが見つかりません。名前を再選択してください。";
            return result;
        }

        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const usersSheet = ss.getSheetByName('Users');
        const ordersSheet = ss.getSheetByName('Orders');
        if (!usersSheet || !ordersSheet) {
            result.message = "必要なシートが見つかりません。";
            return result;
        }

        var userId = directUserId || null;
        var userName = null;

        const usersData = getDataFromSheet(usersSheet);
        for (let i = 0; i < usersData.length; i++) {
            const uLineId = String(usersData[i]['LINE_ID'] || usersData[i]['LINE ID'] || "").trim();
            const uId = String(usersData[i]['UserID'] || "").trim();

            if ((lineId && uLineId === lineId) || (userId && uId === userId)) {
                userId = uId || userId;
                userName = String(usersData[i]['Name'] || "").trim();
                break;
            }
        }

        if (!userId && !userName) {
            result.message = "ユーザー情報が未登録です。名前を選択し直してください。";
            return result;
        }

        const ordersData = getDataFromSheet(ordersSheet);
        const now = new Date();
        const twoMonthsAgo = new Date();
        twoMonthsAgo.setMonth(now.getMonth() - 2);

        const myOrders = ordersData.filter(function (row) {
            const rowUid = String(row['UserID'] || "").trim();
            const rowUName = String(row['UserName'] || "").trim();

            let isMatch = false;
            // Both row and user have valid user ID -> Must match exactly
            if (rowUid !== "" && userId && userId !== "" && userId !== "undefined" && userId !== "null") {
                if (rowUid === userId) {
                    isMatch = true;
                }
            }
            // If row has no user ID, or user has no ID, fallback to exact Name matching
            else if (rowUName !== "" && userName && userName !== "" && userName !== "undefined" && userName !== "null") {
                if (rowUName === userName) {
                    isMatch = true;
                }
            }

            if (!isMatch) return false;

            var orderDateVal = row['OrderDate'];
            var orderDate;
            if (orderDateVal instanceof Date) {
                orderDate = orderDateVal;
            } else {
                orderDate = new Date(String(orderDateVal || ""));
            }
            return (orderDate >= twoMonthsAgo);
        });

        myOrders.sort(function (a, b) {
            var dA = (a.OrderDate instanceof Date) ? a.OrderDate : new Date(String(a.OrderDate || ""));
            var dB = (b.OrderDate instanceof Date) ? b.OrderDate : new Date(String(b.OrderDate || ""));
            return dB - dA;
        });

        // ★重要★ google.script.run ではDateオブジェクトがシリアライズに失敗し結果全体がnullになる
        // 全ての値を文字列/数値のプリミティブ型に変換してから返す
        var safeOrders = myOrders.map(function (row) {
            var safeRow = {};
            for (var key in row) {
                if (row.hasOwnProperty(key)) {
                    var val = row[key];
                    if (val instanceof Date) {
                        // 日付は 'YYYY/MM/DD' 形式の文字列に変換
                        safeRow[key] = val.getFullYear() + '/' + (val.getMonth() + 1) + '/' + val.getDate();
                    } else {
                        safeRow[key] = val;
                    }
                }
            }
            return safeRow;
        });

        result = { success: true, orders: safeOrders };
        return result;

    } catch (e) {
        console.error("getOrderHistory error:", e);
        result.message = "履歴取得エラー: " + String(e);
        return result;
    }
}

/**
 * 初回利用時にユーザーのLINE IDをスプレッドシートに記録し、リッチメニューを切り替える
 */
function bindLineIdToUser(userId, lineId) {
    try {
        if (!userId) return { success: false, message: "UserIDが指定されていません" };

        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const usersSheet = ss.getSheetByName('Users');
        if (!usersSheet) return { success: false, message: "Usersシートが見つかりません" };

        const lastRow = usersSheet.getLastRow();
        if (lastRow < 2) return { success: false, message: "登録候補のユーザーが見つかりません" };

        var headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
        var data = usersSheet.getRange(2, 1, Math.max(lastRow - 1, 1), headers.length).getValues();

        const colUserID = findColIndex(headers, 'UserID');
        let colLineId = findColIndex(headers, 'LINE_ID');
        if (colLineId === -1) colLineId = findColIndex(headers, 'LINE ID');
        const colTeamCode = findColIndex(headers, 'チーム記号');

        if (colUserID === -1 || colLineId === -1) {
            return { success: false, message: "スプレッドシートの列定義（UserIDまたはLINE_ID）が不足しています" };
        }

        let targetTeamCode = null;
        let foundRowIndex = -1;
        let effectiveLineId = lineId;

        for (let i = 0; i < data.length; i++) {
            const sheetUserId = String(data[i][colUserID] || "").trim();
            if (sheetUserId === String(userId).trim()) {
                foundRowIndex = i;
                const sheetLineId = String(data[i][colLineId] || "").trim();
                if (!effectiveLineId && sheetLineId) effectiveLineId = sheetLineId;
                if (colTeamCode !== -1) targetTeamCode = String(data[i][colTeamCode] || "").trim();
                break;
            }
        }

        if (foundRowIndex === -1) return { success: false, message: "対象のユーザーが見つかりませんでした" };

        // 1. LINE IDの更新（新規に指定された場合のみ追加）
        try {
            if (lineId && String(lineId).trim() !== "") {
                var newId = String(lineId).trim();
                var currentRawValue = String(data[foundRowIndex][colLineId] || "").replace(/，/g, ",");
                var currentIds = currentRawValue.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s !== ""; });
                
                // 既に登録済みのIDでなければ追加
                if (currentIds.indexOf(newId) === -1) {
                    currentIds.push(newId);
                    var updatedLineIds = currentIds.join(',');
                    usersSheet.getRange(foundRowIndex + 2, colLineId + 1).setValue(updatedLineIds);
                    SpreadsheetApp.flush();
                    effectiveLineId = newId; // 新しく登録した人にメニューを出すため
                } else {
                    effectiveLineId = newId;
                }
            }
        } catch (writeErr) {
            console.error("bindLineIdToUser write error:", writeErr);
        }

        // 2. メニュー切り替え（新しく登録したIDに対して実行）
        try {
            if (effectiveLineId && effectiveLineId !== "" && targetTeamCode) {
                var menuConfig = getRichMenuConfig(targetTeamCode);
                if (menuConfig && menuConfig.richMenuId) {
                    applyRichMenuToUser(effectiveLineId, menuConfig.richMenuId);
                }
            }
        } catch (menuErr) {
            console.error("bindLineIdToUser menu error:", menuErr);
        }

        return JSON.stringify({ success: true, message: "連携が完了しました", debug: { effectiveLineId: effectiveLineId, team: targetTeamCode } });
    } catch (e) {
        console.error("bindLineIdToUser fatal error:", e);
        return JSON.stringify({ success: false, message: "サーバー処理エラー: " + String(e) });
    }
}

/**
 * 注文データをスプレッドシートに保存し、リッチメニューを切り替える
 */
function submitOrders(orderData) {
    var response = { success: false, message: "不明なエラー" };
    try {
        const ss = SpreadsheetApp.getActiveSpreadsheet();
        const ordersSheet = ss.getSheetByName('Orders');
        const usersSheet = ss.getSheetByName('Users');

        if (!ordersSheet) {
            response.message = "Ordersシートが見つかりません。管理者へ連絡してください。";
            return response;
        }

        const timestamp = new Date();
        let category = orderData.category;
        let userId = orderData.userId;
        const userName = orderData.userName;
        const lineId = orderData.lineId;

        // データの整合性を保つため、Usersシートから最新のカテゴリー、UserID、そして「単価」を再取得する
        var userUnitPrice = 0;
        if (usersSheet) {
            const usersData = getDataFromSheet(usersSheet);
            for (let i = 0; i < usersData.length; i++) {
                const u = usersData[i];
                // 名前またはLINE IDで一致を確認
                if (String(u['Name']).trim() === String(userName).trim() ||
                    (lineId && String(u['LINE_ID'] || u['LINE ID'] || "").trim() === String(lineId).trim())) {
                    category = u['Category'] || category;
                    userId = u['UserID'] || userId;
                    userUnitPrice = Number(u['単価'] || u['単価']) || 0;
                    break;
                }
            }
        }

        // 商品名解決用のマッピングを作成
        const productsSheet = ss.getSheetByName('Products');
        const products = productsSheet ? getDataFromSheet(productsSheet) : [];
        const prodMap = {};
        products.forEach(function (p) {
            var pid = String(p.ProductID || p.productId || p['商品ID'] || "").trim();
            var pname = String(p.Name || p.productName || p['商品名'] || "").trim();
            if (pid) prodMap[pid] = pname;
        });

        const newRows = [];

        // ① 新方式：圧縮された注文文字列 (compressed) が存在する場合
        if (orderData.compressed) {
            var items = String(orderData.compressed).split(',');
            items.forEach(function (item) {
                var parts = item.split(':');
                if (parts.length === 3) {
                    var rawDate = parts[0]; // YYYYMMDD
                    var productId = parts[1];
                    var quantity = parseInt(parts[2]) || 0;

                    if (quantity > 0) {
                        // YYYYMMDD を YYYY/MM/DD の形式に戻す
                        var formattedDate = rawDate.substring(0, 4) + '/' + rawDate.substring(4, 6) + '/' + rawDate.substring(6, 8);
                        var productName = prodMap[productId] || "商品名未定義";

                        newRows.push([
                            timestamp,
                            category,
                            userId,
                            userName,
                            formattedDate,
                            productId,
                            productName,
                            quantity,
                            userUnitPrice
                        ]);
                    }
                }
            });
        }
        // ② 従来方式：後方互換性（キャッシュ対策）の維持
        else if (orderData.orders && orderData.orders.length > 0) {
            orderData.orders.forEach(function (order) {
                if (order.quantity > 0) {
                    newRows.push([
                        timestamp,
                        category,
                        userId,
                        userName,
                        order.date,
                        order.productId,
                        order.productName,
                        order.quantity,
                        userUnitPrice
                    ]);
                }
            });
        }

        if (newRows.length > 0) {
            // 上書き保存（既存の同日注文を削除）の処理
            if (orderData.isOverwrite === true || orderData.isOverwrite === "true") {
                // 今回注文する日付リストを作成（すべて正規化）
                var overwriteDates = newRows.map(function(row) {
                    return normalizeDateStringForGAS(row[4]); // 5列目 (OrderDate)
                });

                var lastRow = ordersSheet.getLastRow();
                if (lastRow > 1) {
                    var headers = ordersSheet.getRange(1, 1, 1, ordersSheet.getLastColumn()).getValues()[0];
                    var colUserID = findColIndex(headers, 'UserID');
                    var colUserName = findColIndex(headers, 'UserName');
                    var colOrderDate = findColIndex(headers, 'OrderDate');

                    var idxUserID = colUserID !== -1 ? colUserID : 2; 
                    var idxUserName = colUserName !== -1 ? colUserName : 3; 
                    var idxOrderDate = colOrderDate !== -1 ? colOrderDate : 4; 

                    // 全行のデータを一括で取得する (2行目から最終行まで)
                    var allRowsData = ordersSheet.getRange(2, 1, lastRow - 1, headers.length).getValues();

                    // 逆順にループして削除判定（行番号は 配列インデックス + 2）
                    for (var i = allRowsData.length - 1; i >= 0; i--) {
                        var rowValues = allRowsData[i];
                        var r = i + 2; // 実際のシートの行番号
                        
                        // タイムスタンプが今回のものと全く同じ場合はスキップ
                        var rowTime = rowValues[0]; // 1列目 (Timestamp)
                        if (rowTime instanceof Date && timestamp instanceof Date) {
                            if (rowTime.getTime() === timestamp.getTime()) {
                                continue;
                            }
                        }

                        var rowUid = String(rowValues[idxUserID] || "").trim();
                        var rowUName = String(rowValues[idxUserName] || "").trim();
                        var rowDateVal = rowValues[idxOrderDate];

                        // ユーザー一致チェック
                        var userMatch = false;
                        if (userId && rowUid && rowUid === String(userId).trim()) {
                            userMatch = true;
                        } else if (userName && rowUName && rowUName === String(userName).trim()) {
                            userMatch = true;
                        }

                        if (userMatch) {
                            var rowDateStr = normalizeDateStringForGAS(rowDateVal);
                            if (overwriteDates.indexOf(rowDateStr) !== -1) {
                                ordersSheet.deleteRow(r);
                            }
                        }
                    }
                    SpreadsheetApp.flush();
                }
            }

            ordersSheet.getRange(ordersSheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
            SpreadsheetApp.flush(); // 書き込みを確実にする
        } else {
            response.message = "注文データが空です。";
            return response;
        }

        // 基本機能（注文保存）が終わったら、付加機能（メニュー変更、通知）を安全に行う
        try {
            if (usersSheet) {
                const lastRow = usersSheet.getLastRow();
                var headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
                var data = usersSheet.getRange(2, 1, Math.max(lastRow - 1, 1), headers.length).getValues();

                const colUserID = findColIndex(headers, 'UserID');
                let colLineId = findColIndex(headers, 'LINE_ID');
                if (colLineId === -1) colLineId = findColIndex(headers, 'LINE ID');
                const colTeamCode = findColIndex(headers, 'チーム記号');

                let targetTeamCode = null;
                let effectiveLineId = lineId;

                let targetRowIndex = -1;

                for (let i = 0; i < data.length; i++) {
                    const sheetUserId = String(data[i][colUserID] || "").trim();
                    const sheetLineId = colLineId !== -1 ? String(data[i][colLineId] || "").trim() : "";

                    if (sheetUserId === String(userId).trim()) {
                        targetRowIndex = i;
                        if (!effectiveLineId && sheetLineId) effectiveLineId = sheetLineId;
                        if (colTeamCode !== -1) targetTeamCode = String(data[i][colTeamCode] || "").trim();
                        break;
                    }
                }

                // もしスプレッドシート側にLINE IDが無く、引数(orderData.lineId)には存在する場合、新規書き込みを行う
                if (targetRowIndex !== -1 && colLineId !== -1 && lineId && String(lineId).trim() !== "") {
                    const sheetLineId = String(data[targetRowIndex][colLineId] || "").trim();
                    if (sheetLineId === "") {
                        try {
                            usersSheet.getRange(targetRowIndex + 2, colLineId + 1).setValue(String(lineId).trim());
                            SpreadsheetApp.flush();
                            effectiveLineId = String(lineId).trim(); // 有効なLINE IDとして採用
                            console.log("submitOrders fallback: Wrote lineId to user " + userId);
                        } catch (e) {
                            console.error("submitOrders fallback write error:", e);
                        }
                    }
                }

                if (effectiveLineId && effectiveLineId !== "") {
                    var menuConfig = getRichMenuConfig(targetTeamCode);
                    if (menuConfig && menuConfig.richMenuId) {
                        applyRichMenuToUser(effectiveLineId, menuConfig.richMenuId);
                    }
                    // 通数節約のため、注文時のプッシュメッセージ通知を無効化
                    // sendOrderConfirmation(effectiveLineId, orderData);
                }
            }
        } catch (subErr) {
            console.error("submitOrders sub-task error:", subErr);
            // 履歴への書き込みは成功しているので、ここではエラーを返さない
        }

        response.success = true;
        response.count = newRows.length;
        return JSON.stringify(response); // JSON文字列にして返すことでシリアライズエラーを100%防ぐ

    } catch (e) {
        console.error("submitOrders fatal error:", e);
        // エラー時も確実にオブジェクト文字列を返し、フロントのハングを防ぐ
        return JSON.stringify({ success: false, message: "注文の保存中にエラーが発生しました: " + String(e) });
    }
}

/**
 * LINE Messaging API：ユーザーにリッチメニューを紐付ける
 */
function applyRichMenuToUser(lineId, richMenuId) {
    try {
        var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
        if (!channelToken || !lineId) return { success: false, message: "Token or ID missing" };

        lineId = String(lineId).replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim();
        richMenuId = String(richMenuId).replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim();

        var url = 'https://api.line.me/v2/bot/user/' + lineId + '/richmenu/' + richMenuId;
        var options = {
            'method': 'POST',
            'headers': { 'Authorization': 'Bearer ' + channelToken },
            'contentType': 'application/json',
            'muteHttpExceptions': true
        };

        var response = UrlFetchApp.fetch(url, options);
        var resCode = response.getResponseCode();
        
        if (resCode === 200) {
            return { success: true };
        } else {
            var msg = "Error " + resCode;
            try {
                var json = JSON.parse(response.getContentText());
                if (json.message) msg = json.message;
            } catch(e) {}
            return { success: false, message: msg };
        }
    } catch (e) {
        return { success: false, message: e.toString() };
    }
}

function unlinkRichMenuFromUser(lineId) {
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    if (!channelToken) return;

    var url = 'https://api.line.me/v2/bot/user/' + lineId + '/richmenu';
    var options = {
        'method': 'DELETE',
        'headers': {
            'Authorization': 'Bearer ' + channelToken
        },
        'muteHttpExceptions': true
    };

    var response = UrlFetchApp.fetch(url, options);
}

/**
 * 特定の LINE ID に現在紐付いているリッチメニューIDを取得する
 */
function getBoundRichMenuId(lineId) {
    if (!lineId) return { status: 404, message: "ID missing" };
    // 極限クレンジング
    lineId = String(lineId).replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim();
    
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    if (!channelToken) return { status: 500, message: "Token missing" };

    var url = 'https://api.line.me/v2/bot/user/' + lineId + '/richmenu';
    var options = {
        'method': 'GET',
        'headers': { 'Authorization': 'Bearer ' + channelToken },
        'muteHttpExceptions': true
    };

    var response = UrlFetchApp.fetch(url, options);
    var resCode = response.getResponseCode();
    var resText = response.getContentText();
    
    // デバッグログに記録
    
    if (resCode === 200) {
        var json = JSON.parse(resText);
        return { status: 200, richMenuId: json.richMenuId };
    } else if (resCode === 404) {
        return { status: 404, message: "Not set" };
    } else {
        var msg = "Error " + resCode;
        try {
            var json = JSON.parse(resText);
            if (json.message) msg = json.message;
        } catch(e) {}
        return { status: resCode, message: msg };
    }
}

/**
 * Usersシート全件のリッチメニュー適用状況（API実態）を確認してシートを更新する
 */
function checkAllRichMenuStatus() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("Users");
    if (!sheet) return;

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return;

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var colLineId = findColIndex(headers, 'LINE_ID') !== -1 ? findColIndex(headers, 'LINE_ID') : findColIndex(headers, 'LINE ID');
    var colTeam = findColIndex(headers, 'チーム記号');
    var colStatus = findColIndex(headers, 'リッチメニュー状況');
    var colAppliedMenuId = findColIndex(headers, '適用メニューID');

    if (colLineId === -1 || colTeam === -1 || colStatus === -1) {
        SpreadsheetApp.getUi().alert('エラー', '必要な列が見つかりません。', SpreadsheetApp.getUi().ButtonSet.OK);
        return;
    }

    // 「適用メニューID」列が存在しない場合は、Usersシートの右端に自動でヘッダーを作成する
    if (colAppliedMenuId === -1) {
        var lastCol = sheet.getLastColumn();
        sheet.getRange(1, lastCol + 1).setValue('適用メニューID');
        headers.push('適用メニューID');
        colAppliedMenuId = lastCol; // 新しい列インデックス(0-indexed)
    }

    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    
    // 高速化：設定を一括取得
    var configMap = getRichMenuConfigsMap();
    
    // 高速化：書き込み用配列を準備
    var statusRange = sheet.getRange(2, colStatus + 1, lastRow - 1, 1);
    var statusValues = statusRange.getValues();
    
    var appliedMenuValues = null;
    var appliedMenuRange = null;
    if (colAppliedMenuId !== -1) {
        appliedMenuRange = sheet.getRange(2, colAppliedMenuId + 1, lastRow - 1, 1);
        appliedMenuValues = appliedMenuRange.getValues();
    }
    
    var updateCount = 0;
    for (var i = 0; i < data.length; i++) {
        var lineId = String(data[i][colLineId] || "").trim();
        var teamCode = String(data[i][colTeam] || "").trim();
        var currentStatusValue = String(statusValues[i][0]).trim();
        var currentAppliedMenuId = appliedMenuValues ? String(appliedMenuValues[i][0]).trim() : "";

        var menuConfig = configMap[teamCode] || null;
        var expectedMenuId = menuConfig ? menuConfig.richMenuId : "";

        // すでに最新のメニューIDが適用済みかつ「✅」で始まる表示になっている場合は、LINEサーバーへの通信をスキップして高速化
        if (expectedMenuId && currentAppliedMenuId === expectedMenuId && currentStatusValue.indexOf("✅") === 0) {
            continue;
        }
        
        // 診断情報を生成（キャッシュを利用）
        var status = checkRichMenuStatusForRawData(lineId, teamCode, menuConfig);
        statusValues[i][0] = status;

        // 確認した結果が「✅反映済み」であれば、適用メニューID列に最新のIDを記録する
        if (appliedMenuValues && status.indexOf("✅反映済み") !== -1) {
            appliedMenuValues[i][0] = expectedMenuId;
        }
        updateCount++;
    }
    
    // 高速化：一括書き込み
    statusRange.setValues(statusValues);
    if (appliedMenuRange && appliedMenuValues) {
        appliedMenuRange.setValues(appliedMenuValues);
    }
    
    SpreadsheetApp.flush();
    SpreadsheetApp.getUi().alert('確認完了', updateCount + ' 件の状況を更新しました。', SpreadsheetApp.getUi().ButtonSet.OK);
}

function getRichMenuConfig(teamCode) {
    var map = getRichMenuConfigsMap();
    return map[teamCode] || null;
}

/**
 * チーム設定を一括で取得し、検索用のマップを作成する（高速化用）
 */
function getRichMenuConfigsMap() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('メニュー設定');
    if (!sheet) return {};

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return {};

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();

    var colTeam = findColIndex(headers, 'チーム記号');
    var colMenuId = findColIndex(headers, 'メニューID');
    if (colMenuId === -1) colMenuId = findColIndex(headers, 'リッチメニューID');

    var btnIndices = [];
    for (var i = 1; i <= 6; i++) {
        btnIndices.push(findColIndex(headers, 'ボタン' + i));
    }

    var configMap = {};
    for (var i = 0; i < data.length; i++) {
        var teamCode = String(data[i][colTeam]).trim();
        if (!teamCode) continue;

        var urls = btnIndices.map(function(idx) {
            return (idx !== -1) ? String(data[i][idx] || "").trim() : "";
        });
        var rawMenuId = (colMenuId !== -1) ? String(data[i][colMenuId] || "") : "";
        var cleanMenuId = rawMenuId.replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim();

        configMap[teamCode] = {
            richMenuId: cleanMenuId,
            urls: urls
        };
    }
    return configMap;
}

/**
 * チーム記号に基づいて、「メニュー設定」シートからGoogleカレンダーIDを取得する
 */
function getCalendarIdByTeam(teamCode) {
    if (!teamCode) return "";
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('メニュー設定');
    if (!sheet) return "";

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return "";

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    
    var colTeam = findColIndex(headers, 'チーム記号');
    var colCal = findColIndex(headers, 'カレンダーID');
    if (colCal === -1) colCal = findColIndex(headers, '配送カレンダーID');

    if (colTeam === -1 || colCal === -1) return "";

    for (var i = 0; i < data.length; i++) {
        if (String(data[i][colTeam]).trim() === teamCode) {
            var rawId = String(data[i][colCal] || "");
            var cleanId = rawId.replace(/[\s\t\n\r\u200B-\u200D\uFEFF]/g, '').trim().replace(/[^a-zA-Z0-9@\._-]/g, '');
            return cleanId;
        }
    }
    return "";
}

/**
 * ユーザーのLINE IDからチームを特定し、UIカスタマイズ用設定を返す
 */
function getUserTeamSettings(lineId, urlTeamCode, cachedUsers, cachedMenuData, cachedMenuHeaders) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targetTeamCode = urlTeamCode || null;

    if (lineId) {
        if (cachedUsers && cachedUsers.length > 0) {
            // キャッシュされたユーザーデータを使用（Usersシートの再ロードを回避して高速化）
            for (let i = 0; i < cachedUsers.length; i++) {
                const u = cachedUsers[i];
                const sheetLineIdValue = String(u['LINE_ID'] || u['LINE ID'] || "").replace(/，/g, ",").trim();
                const sheetLineIds = sheetLineIdValue.split(',').map(function(s) { return s.trim(); });
                if (sheetLineIds.indexOf(lineId) !== -1) {
                    targetTeamCode = String(u['チーム記号'] || "").trim();
                    break;
                }
            }
        } else {
            // 互換性フォールバック：Usersシートから直接読み込み
            const usersSheet = ss.getSheetByName('Users');
            if (usersSheet) {
                const usersLastRow = usersSheet.getLastRow();
                if (usersLastRow >= 2) {
                    const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
                    const colLineId = findColIndex(headers, 'LINE_ID') !== -1 ? findColIndex(headers, 'LINE_ID') : findColIndex(headers, 'LINE ID');
                    const colTeamCode = findColIndex(headers, 'チーム記号');
                    
                    if (colLineId !== -1 && colTeamCode !== -1) {
                        const data = usersSheet.getRange(2, 1, usersLastRow - 1, headers.length).getValues();
                        for (let i = 0; i < data.length; i++) {
                            const sheetLineIdValue = String(data[i][colLineId] || "").replace(/，/g, ",").trim();
                            const sheetLineIds = sheetLineIdValue.split(',').map(function(s) { return s.trim(); });
                            if (sheetLineIds.indexOf(lineId) !== -1) {
                                targetTeamCode = String(data[i][colTeamCode] || "").trim();
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    if (!targetTeamCode && urlTeamCode && urlTeamCode !== 'null') {
        targetTeamCode = urlTeamCode;
    }

    if (targetTeamCode) {
        var headers = null;
        var menuData = null;

        if (cachedMenuData && cachedMenuHeaders) {
            // キャッシュされたメニュー設定データを使用（メニュー設定シートの再ロードを回避して高速化）
            headers = cachedMenuHeaders;
            menuData = cachedMenuData;
        } else {
            // 互換性フォールバック：メニュー設定シートから直接読み込み
            const menuSheet = ss.getSheetByName('メニュー設定');
            if (menuSheet) {
                const menuLastRow = menuSheet.getLastRow();
                if (menuLastRow >= 2) {
                    headers = menuSheet.getRange(1, 1, 1, menuSheet.getLastColumn()).getValues()[0];
                    menuData = menuSheet.getRange(2, 1, menuLastRow - 1, headers.length).getValues();
                }
            }
        }

        if (menuData && headers) {
            const colTeam = findColIndex(headers, 'チーム記号');
            const colLogo = findColIndex(headers, 'チームロゴ画像URL');
            const colColor = findColIndex(headers, 'テーマカラー');
            const colSubColor = findColIndex(headers, 'サブタイトル色');
            const colCal = findColIndex(headers, 'カレンダーID') !== -1 ? findColIndex(headers, 'カレンダーID') : findColIndex(headers, '配送カレンダーID');
            var colStripe = findColIndex(headers, 'カード決済導入');
            const colAvgLimitQty = findColIndex(headers, '平均単価_基準数量');
            const colAvgPromoPrice = findColIndex(headers, '平均単価_達成単価');
            const colAvgNormalPrice = findColIndex(headers, '平均単価_通常単価');
            const colMinOrder = findColIndex(headers, '最低注文個数');
            if (colStripe === -1) colStripe = findColIndex(headers, 'カード決済');
            if (colStripe === -1) {
                for (var hi = 0; hi < headers.length; hi++) {
                    var hStr = String(headers[hi] || "").toLowerCase().replace(/\s/g, "");
                    if (hStr.indexOf("カード") !== -1 || hStr.indexOf("決済導入") !== -1 || hStr.indexOf("stripe") !== -1) {
                        colStripe = hi;
                        break;
                    }
                }
            }

            if (colTeam !== -1) {
                var normTargetCode = String(targetTeamCode || "").replace(/[\s\t\n\r　]/g, '').toUpperCase();
                for (var j = 0; j < menuData.length; j++) {
                    var normMenuTeam = String(menuData[j][colTeam] || "").replace(/[\s\t\n\r　]/g, '').toUpperCase();
                    if (normMenuTeam === normTargetCode) {
                        var rawLogoUrl = (colLogo !== -1) ? String(menuData[j][colLogo] || "").trim() : "";
                        var logoUrl = rawLogoUrl;
                        if (logoUrl.indexOf('drive.google.com') !== -1) {
                            var driveId = "";
                            var m = logoUrl.match(/[-\w]{25,}/);
                            if (m) driveId = m[0];
                            if (driveId) logoUrl = "https://drive.google.com/thumbnail?id=" + driveId + "&sz=w500";
                        }

                        var isStripeEnabled = false;
                        if (colStripe !== -1) {
                            var stripeVal = String(menuData[j][colStripe] || "").trim().toLowerCase();
                            isStripeEnabled = (stripeVal === "true" || stripeVal === "〇" || stripeVal === "○" || stripeVal === "◯" || stripeVal === "◎" || stripeVal.indexOf("true") !== -1 || stripeVal.indexOf("導入") !== -1 || stripeVal === "1" || stripeVal === "yes" || stripeVal === "on" || stripeVal.indexOf("丸") !== -1 || stripeVal.indexOf("まる") !== -1);
                        }

                        return {
                            teamCode: targetTeamCode,
                            logoUrl: logoUrl,
                            themeColor: (colColor !== -1) ? String(menuData[j][colColor] || "").trim() : "#e53935",
                            subtitleColor: (colSubColor !== -1) ? String(menuData[j][colSubColor] || "").trim() : null,
                            calendarId: (colCal !== -1) ? String(menuData[j][colCal] || "").replace(/[\s\t\n\r　\u200B-\u200D\uFEFF]/g, '').trim() : "",
                            enableStripe: isStripeEnabled,
                            minOrderCount: (colMinOrder !== -1) ? parseNumberSafe(menuData[j][colMinOrder]) : 0,
                            avgPriceLimitQty: (colAvgLimitQty !== -1) ? parseNumberSafe(menuData[j][colAvgLimitQty]) : 0,
                            avgPricePromoPrice: (colAvgPromoPrice !== -1) ? parseNumberSafe(menuData[j][colAvgPromoPrice]) : 0,
                            avgPriceNormalPrice: (colAvgNormalPrice !== -1) ? parseNumberSafe(menuData[j][colAvgNormalPrice]) : 0
                        };
                    }
                }
            }
        }
    }
    return null;
}

function getDataFromSheet(sheet) {
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 2) return [];
    const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    return values.map(function (row) {
        const obj = {};
        headers.forEach(function (header, index) {
            obj[header] = row[index];
        });
        return obj;
    });
}

/**
 * 初期セットアップ用：シート作成
 */
function ensureSheetsExist(ss) {
    if (!ss) {
        ss = SpreadsheetApp.getActiveSpreadsheet();
    }
    const sheets = [
        { name: 'Orders', headers: ['Timestamp', 'カテゴリー', 'UserID', 'UserName', 'OrderDate', 'ProductID', 'ProductName', 'Quantity', 'Price'] },
        { name: 'Products', headers: ['ProductID', 'Name', 'Price', 'Category'] },
        { name: 'Users', headers: ['UserID', 'Name', 'Category', 'DeliveryType', 'LINE ID', '総合計(個数)', '単価', '適用単価', '請求金額', '時期', 'カタカナ名', 'チーム記号', 'チーム名', 'パン未払_時期', 'パン未払_金額', '弁当未払_時期', '弁当未払_金額', '固定数量', 'お弁当_時期', 'お弁当_金額', '請求書送信済', 'リッチメニュー状況', '請求書PDFリンク', 'Stripe顧客ID', 'カード登録状況', '当月決済ステータス', '適用メニューID'] },
        { name: 'DeliveryRules', headers: ['DeliveryType', 'Dates', 'MustOrderAllDays'] },
        { name: 'メニュー設定', headers: ['チーム記号', 'メニューID', 'チームロゴ画像URL', 'テーマカラー', 'リッチメニュードライブ画像ID', 'パスコード', 'ボタン1', 'ボタン2', 'ボタン3', 'ボタン4', 'ボタン5', 'ボタン6', '請求書テンプレートID', '内訳表示形式', 'カレンダーID', '請求書保存先フォルダID', 'カード決済導入', '利用規約URL', '最低注文個数', '割引対象個数', '割引後単価', 'サイクル機能非表示', '平均単価_基準数量', '平均単価_達成単価', '平均単価_通常単価', '配布リスト形式', '出力ファイル形式', '発注リスト曜日グループ', 'サブタイトル色', '当月項目1ラベル', '当月項目2ラベル'] },
        { name: 'LINE受信箱', headers: ['受信日時', '送信されたお名前', 'LINEユーザーID'] },
        { name: 'メッセージテンプレート', headers: ['チーム記号', '案内メッセージ'] }
    ];

    const menuSettingNotes = {
        'チーム記号': 'チームを識別するための記号（英数字、例: A, B）。UsersシートやOrdersシートの「チーム記号」と一致させることで、各データをこのチームに紐付けます。',
        'メニューID': 'LINE公式アカウント側で作成した「リッチメニューID」を設定します。チームごとにLINEのメニューを切り替える際に使用します。',
        'チームロゴ画像URL': '注文画面の上部や、作成される請求書PDFのヘッダーに表示されるチームロゴ画像のURL（インターネット上の公開リンク）を設定します。',
        'テーマカラー': '注文アプリ画面のメインカラー（ボタンやヘッダーの色）。カラーコードで指定します（例: オレンジ系は #FF5733、ブルー系は #2B4B6F）。',
        'リッチメニュードライブ画像ID': 'LINEメニューの背景画像として使用する、Googleドライブ上の画像ファイルのIDを指定します。',
        'パスコード': 'ユーザーがこのチームに初回登録する際や、チーム切り替え時に入力を求められるパスコードを設定します。',
        'ボタン1': 'リッチメニューのボタン1（左上など）をタップした際の挙動やアクションを設定します。',
        'ボタン2': 'リッチメニューのボタン2（右上など）をタップした際の挙動やアクションを設定します。',
        'ボタン3': 'リッチメニューのボタン3（左中など）をタップした際の挙動やアクションを設定します。',
        'ボタン4': 'リッチメニューのボタン4（右中など）をタップした際の挙動やアクションを設定します。',
        'ボタン5': 'リッチメニューのボタン5（左下など）をタップした際の挙動やアクションを設定します。',
        'ボタン6': 'リッチメニューのボタン6（右下など）をタップした際の挙動やアクションを設定します。',
        '請求書テンプレートID': '請求書PDFを作成する際のテンプレートとなるGoogleドキュメントまたはGoogleスライドのファイルIDを指定します。',
        '内訳表示形式': '請求書に記載する内訳の表示方法（例: 明細を表示する、合計のみ表示するなど）のスタイルを設定します。',
        'カレンダーID': '配送スケジュールを表示・同期するためのGoogleカレンダーID（通常はカレンダーのメールアドレス形式）を設定します。',
        '請求書保存先フォルダID': '作成された請求書PDFや、パン発注リストのスプレッドシートを保存するGoogleドライブのフォルダIDを設定します。',
        'カード決済導入': 'このチームでクレジットカード決済（Stripeなど）を導入して自動引き落としを利用する場合は TRUE、利用しない場合は FALSE を入力します。',
        '利用規約URL': 'ユーザー注文画面のフッター等に表示される「利用規約」リンクのURLを設定します。',
        '最低注文個数': '1回の注文あたりに必要な最低限のパンの注文個数を設定します（例: 5 と書くと5個未満の注文はエラーになります）。',
        '割引対象個数': 'ボリュームディスカウント（まとめ割引）を適用するための基準個数。これ以上の注文で単価が安くなります。',
        '割引後単価': '割引対象個数を超えた注文に適用される、割引後のパン1個あたりの単価（例: 280）。',
        'サイクル機能非表示': '木曜〜日曜の定期自動注文（サイクル注文機能）をユーザー画面で非表示にする場合は TRUE、表示して選択可能にする場合は FALSE を入力します。',
        '平均単価_基準数量': '一定期間の注文数で単価を変える「平均単価割引」を適用する際の基準個数を設定します。',
        '平均単価_達成単価': '平均単価_基準数量をクリアした（達成した）場合に適用される、お得なパン単価（例: 250）。',
        '平均単価_通常単価': '平均単価_基準数量に達しなかった場合に適用される、通常のパン単価（例: 300）。',
        '配布リスト形式': 'パン配布リストPDFを作成する際のレイアウト形式（A, B, Cなど）。チームの運用に合わせたフォーマットを選択します。',
        '出力ファイル形式': 'パン配布リストを作成する際の保存ファイル形式。PDF または SPREADSHEET（スプレッドシート）のいずれかを設定します。',
        '発注リスト曜日グループ': 'パン発注用スプレッドシートを作成する際の集計対象となる曜日の組み合わせ（例: 火水,木金 と書くと、[火と水]、[木と金]のペアで週ごとに集計されます）。',
        'サブタイトル色': '注文アプリ画面の上部に表示されるサブタイトル（チーム名の下の文字など）の文字色をカラーコードで指定します。',
        '当月項目1ラベル': '請求書内訳での「パン」の表示名。空欄（設定なし）の場合はデフォルト値の「アスリート向け補食パン」が適用されます。',
        '当月項目2ラベル': '請求書内訳での「お弁当」の表示名。空欄（設定なし）の場合はデフォルト値の「アスリート向け弁当」が適用されます。'
    };

    const usersSettingNotes = {
        'UserID': 'ユーザーの一意の識別ID（LINEの内部ユーザーIDなど）。システムが各ユーザーを特定するための重要なIDです。',
        'Name': 'ユーザーのお名前（漢字）。請求書や注文管理に表示される本名です。',
        'Category': 'ユーザーのカテゴリ（例: 選手、指導者、スタッフ、一般など）。配送ルールなどの判定に使用されます。',
        'DeliveryType': '配送方法や受け取り場所の指定（例: 自宅配送、グラウンド受け取りなど）。',
        'LINE ID': 'LINEで請求案内を送信するための個別ID。通常はUserIDと同じ値が入ります。',
        '総合計(個数)': '今月の請求期間内に注文されたパンの合計個数です（プログラムによって自動計算され、上書きされます）。',
        '単価': 'パン1個あたりの適用単価。チーム割引などの条件に基づいて自動または手動で設定されます。',
        '請求金額': 'パンの請求金額です。「総合計(個数) × 単価」で自動計算されます。',
        '時期': '今回の請求対象となる年月（例: 2026年6月分）。請求書やLINE通知に表示されます。',
        'カタカナ名': 'ユーザーのお名前（カタカナ）。請求書PDFのファイル名や宛名の読み仮名として使用されます。',
        'チーム記号': 'ユーザーが所属するチームの記号（例: A, B）。メニュー設定シートのチーム記号と一致させてください。',
        'チーム名': 'ユーザーが所属するチームの名前。請求書のヘッダーなどに表示されます。',
        'パン未払_時期': '前月以前のパン代金に未払いがある場合、その対象となった月（例: 5月分）を入力します。当月の請求書に合算されます。',
        'パン未払_金額': '前月以前のパン代金の未払い金額を入力します。当月の請求金額に合算されて請求書が作成されます。',
        '弁当未払_時期': '前月以前のお弁当代金に未払いがある場合、その対象となった月（例: 5月分）を入力します。当月の請求書に合算されます。',
        '弁当未払_金額': '前月以前のお弁当代金の未払い金額を入力します。当月の請求金額に合算されて請求書が作成されます。',
        '固定数量': '毎回（あるいは毎週）決まった個数を自動で注文したい場合に、その個数を設定します。',
        'お弁当_時期': '今月請求するお弁当の対象月（例: 6月分）を入力します。',
        'お弁当_金額': '今月請求するお弁当の合計金額を入力します。パンの金額と合算されて請求されます。',
        '請求書送信済': 'LINEで請求書を送信完了した際にプログラムによって自動で「TRUE」や「✅」が入ります。あらかじめ手動でチェックを入れておくことで、LINE一斉送信の対象から外す（スキップさせる）ことができます。',
        'リッチメニュー状況': 'ユーザーのLINE画面におけるメニュー（注文ボタンなど）の切り替えステータス。システムが自動で管理します。',
        '請求書PDFリンク': '作成された請求書PDFのGoogleドライブ上のリンクです。一括作成時に自動で書き込まれ、LINE送信時にこのリンクがユーザーに送られます。',
        'Stripe顧客ID': 'Stripe（カード決済システム）に登録されたこのユーザーの顧客ID（cus_...）。クレジットカード登録時に自動で作成・入力されます。絶対に手動で消さないでください。',
        'カード登録状況': 'クレジットカードの登録状況。手続きが開始されると「URL発行済(未登録)」、完了すると「✅ 登録済み」に自動更新されます。',
        '当月決済ステータス': '当月のクレジットカード決済（自動引き落とし）の処理ステータス（例: 決済完了、エラーなど）。一括決済実行時に自動更新されます。'
    };

    sheets.forEach(function (def) {
        let sheet = ss.getSheetByName(def.name);
        if (!sheet) {
            sheet = ss.insertSheet(def.name);
            sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
        } else {
            // 既存シートのヘッダー差分を検出し自動追加
            let lastCol = sheet.getLastColumn();
            if (lastCol > 0) {
                let currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
                let missingHeaders = def.headers.filter(function(h) { return currentHeaders.indexOf(h) === -1; });
                if (missingHeaders.length > 0) {
                    sheet.getRange(1, lastCol + 1, 1, missingHeaders.length).setValues([missingHeaders]);
                }
            } else {
                sheet.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
            }
        }

        // ヘッダーメモの設定 (メニュー設定 & Users)
        if (def.name === 'メニュー設定' || def.name === 'Users') {
            let latestCol = sheet.getLastColumn();
            if (latestCol > 0) {
                let currentHeaders = sheet.getRange(1, 1, 1, latestCol).getValues()[0];
                let notes = currentHeaders.map(function(h) {
                    if (def.name === 'メニュー設定') {
                        return menuSettingNotes[h] || '';
                    } else {
                        return usersSettingNotes[h] || '';
                    }
                });
                sheet.getRange(1, 1, 1, latestCol).setNotes([notes]);
            }
        }
    });
}

/**
 * スプレッドシート起動時
 */
function onOpen() {
    SpreadsheetApp.getUi()
        .createMenu('WALPASSツール')
        .addItem('配送日を選択する', 'showDatePickerSidebar')
        .addSeparator()
        .addItem('【1】請求金額を計算・反映', 'updateBillingAmounts')
        .addItem('【2】請求書PDFを一括作成', 'generateInvoicePdfs')
        .addItem('【3】LINEで請求案内を一斉送信', 'sendMonthlyBilling')
        .addItem('【4】送信予約をセットする', 'scheduleBilling')
        .addItem('【5】送信予約を取消す', 'cancelSchedule')
        .addSeparator()
        .addItem('【6】Stripeで一括カード決済を実行', 'executeStripeBatchPayments')
        .addItem('【6-2】一括カード決済の予約をセットする', 'scheduleStripePayments')
        .addItem('【6-3】一括カード決済の予約を取消す', 'cancelScheduledStripePayments')
        .addItem('【6-4】現在の決済・送信予約を確認する', 'checkScheduledStatus')
        .addSeparator()
        .addItem('リッチメニュー状況を一括確認', 'checkAllRichMenuStatus')
        .addItem('最新のリッチメニューを全員に反映', 'applyRichMenusToAllUsers')
        .addSeparator()
        .addItem('【7】パン配布リストPDFを作成', 'showDistributionDialog')
        .addItem('【8】パン発注リスト作成', 'showOrderAggregationDialog')
        .addSeparator()
        .addItem('【9】個別お知らせメッセージを送信', 'sendFreeMessage')
        .addToUi();
}

function showDatePickerSidebar() {
    const html = HtmlService.createHtmlOutputFromFile('sidebar').setTitle('配送日選択').setWidth(300);
    SpreadsheetApp.getUi().showSidebar(html);
}

function setDatesToCell(datesArrayString) {
    SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getActiveCell().setValue(datesArrayString);
}

/**
 * 【ステップ1】請求金額計算
 */
function updateBillingAmounts() {
    var ui = SpreadsheetApp.getUi();
    
    // 集計対象チームの入力
    var teamPrompt = ui.prompt('集計対象のチーム記号を入力してください\n（空欄の場合は全チームを対象にします）');
    if (teamPrompt.getSelectedButton() !== ui.Button.OK) return;
    var targetTeamCode = teamPrompt.getResponseText().trim();

    // 集計対象月の入力
    var monthPrompt = ui.prompt('集計対象月(1-12)を入力してください');
    if (monthPrompt.getSelectedButton() !== ui.Button.OK) return;
    var targetMonthNum = parseInt(monthPrompt.getResponseText());
    if (isNaN(targetMonthNum) || targetMonthNum < 1 || targetMonthNum > 12) {
        ui.alert('エラー', '1から12の数値を入力してください。', ui.ButtonSet.OK);
        return;
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var usersSheet = ss.getSheetByName("Users");
    var ordersSheet = ss.getSheetByName("Orders");
    if (!usersSheet || !ordersSheet) return;

    var menuSheet = ss.getSheetByName("メニュー設定");
    var teamDiscounts = {};
    var teamAvgPrices = {};
    if (menuSheet) {
        var mData = menuSheet.getDataRange().getValues();
        if (mData.length >= 2) {
            var mHeaders = mData[0];
            var cT = findColIndex(mHeaders, 'チーム記号');
            var cDiscountQty = findColIndex(mHeaders, '割引対象個数');
            var cDiscountPrice = findColIndex(mHeaders, '割引後単価');
            var cAvgLimitQty = findColIndex(mHeaders, '平均単価_基準数量');
            var cAvgPromoPrice = findColIndex(mHeaders, '平均単価_達成単価');
            var cAvgNormalPrice = findColIndex(mHeaders, '平均単価_通常単価');
            
            for (var m = 1; m < mData.length; m++) {
                var tCode = String(mData[m][cT] || "").replace(/[\s\t\n\r　]/g, '').toUpperCase();
                if (tCode) {
                    teamDiscounts[tCode] = {
                        qty: (cDiscountQty !== -1) ? (Number(mData[m][cDiscountQty]) || 0) : 0,
                        price: (cDiscountPrice !== -1) ? (Number(mData[m][cDiscountPrice]) || 0) : 0
                    };
                    teamAvgPrices[tCode] = {
                        limitQty: (cAvgLimitQty !== -1) ? parseNumberSafe(mData[m][cAvgLimitQty]) : 0,
                        promoPrice: (cAvgPromoPrice !== -1) ? parseNumberSafe(mData[m][cAvgPromoPrice]) : 0,
                        normalPrice: (cAvgNormalPrice !== -1) ? parseNumberSafe(mData[m][cAvgNormalPrice]) : 0
                    };
                }
            }
        }
    }

    // 配送可能日数マップの作成
    var deliveryRulesSheet = ss.getSheetByName("DeliveryRules");
    var deliveryDaysMap = {};
    if (deliveryRulesSheet) {
        var rData = deliveryRulesSheet.getDataRange().getValues();
        if (rData.length >= 2) {
            var rHeaders = rData[0];
            var cDT = findColIndex(rHeaders, 'DeliveryType');
            var cDates = findColIndex(rHeaders, 'Dates');
            for (var r = 1; r < rData.length; r++) {
                var dType = String(rData[r][cDT] || "").trim();
                var datesRaw = String(rData[r][cDates] || "").trim();
                if (dType && datesRaw) {
                    var datesArray = datesRaw.split(/[\n,、\s\t]+/).filter(function(s) { return s.trim() !== ""; });
                    deliveryDaysMap[dType] = datesArray.length;
                }
            }
        }
    }

    var ordersData = ordersSheet.getDataRange().getValues();
    var ordersHeaders = ordersData[0];
    var oColID = findColIndex(ordersHeaders, 'UserID');
    var oColQty = findColIndex(ordersHeaders, 'Quantity');
    var oColDate = findColIndex(ordersHeaders, 'OrderDate');

    var userTotals = {};
    for (var j = 1; j < ordersData.length; j++) {
        var date = new Date(ordersData[j][oColDate]);
        if (date.getMonth() + 1 === targetMonthNum) {
            var uid = String(ordersData[j][oColID]).trim();
            userTotals[uid] = (userTotals[uid] || 0) + (Number(ordersData[j][oColQty]) || 0);
        }
    }

    var headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
    var uColID = findColIndex(headers, 'UserID');
    var uColPrice = findColIndex(headers, '単価');
    var uColFixedQty = findColIndex(headers, '固定数量');
    var uColTeam = findColIndex(headers, 'チーム記号');
    var uColDeliveryType = findColIndex(headers, 'DeliveryType');
    var colTotal = findColIndex(headers, '総合計(個数)');
    var colBill = findColIndex(headers, '請求金額');
    var colPeriod = findColIndex(headers, '時期');
    var colPayStatus = findColIndex(headers, '当月決済ステータス');
    var colAppliedPrice = findColIndex(headers, '適用単価');

    // 「適用単価」列がUsersシートに存在しない場合は動的に追加作成する
    if (colAppliedPrice === -1) {
        var uLastCol = usersSheet.getLastColumn();
        usersSheet.getRange(1, uLastCol + 1).setValue('適用単価');
        headers = usersSheet.getRange(1, 1, 1, uLastCol + 1).getValues()[0];
        colAppliedPrice = findColIndex(headers, '適用単価');
    }
    
    var data = usersSheet.getRange(2, 1, usersSheet.getLastRow()-1, headers.length).getValues();
    
    var totalUpdates = [];
    var billUpdates = [];
    var periodUpdates = [];
    var payStatusUpdates = [];
    var appliedPriceUpdates = [];
    var userFinalPrices = {};
    
    data.forEach(function(row) {
        var uid = String(row[uColID]).trim();
        var rawTeamCode = (uColTeam !== -1) ? String(row[uColTeam]).trim() : "";
        var teamCode = rawTeamCode.replace(/[\s\t\n\r　]/g, '').toUpperCase();
        var normTargetInput = String(targetTeamCode || "").replace(/[\s\t\n\r　]/g, '').toUpperCase();
        
        // 対象のチームかどうか判定
        var isTarget = (normTargetInput === "" || teamCode === normTargetInput);
        
        if (isTarget) {
            var totalOrders = userTotals[uid] || 0;
            var fixedQty = (uColFixedQty !== -1) ? Number(row[uColFixedQty]) || 0 : 0;
            var unitPrice = Number(row[uColPrice]) || 0;
            
            // 段階的割引（ボリュームディスカウント）の適用判定
            var discountInfo = teamDiscounts[teamCode];
            if (discountInfo && discountInfo.qty > 0 && discountInfo.price > 0 && totalOrders >= discountInfo.qty) {
                unitPrice = discountInfo.price;
            }
            
            // 平均数量に基づく単価適用判定
            var avgPriceInfo = teamAvgPrices[teamCode];
            if (avgPriceInfo && avgPriceInfo.limitQty > 0 && avgPriceInfo.promoPrice > 0) {
                var userDeliveryType = (uColDeliveryType !== -1) ? String(row[uColDeliveryType]).trim() : "";
                var totalDeliveryDays = deliveryDaysMap[userDeliveryType] || 0;
                if (totalDeliveryDays > 0) {
                    var avgQty = totalOrders / totalDeliveryDays;
                    if (avgQty >= avgPriceInfo.limitQty) {
                        unitPrice = avgPriceInfo.promoPrice;
                    } else {
                        unitPrice = avgPriceInfo.normalPrice;
                    }
                }
            }
            
            var billingAmount = 0;
            if (totalOrders === 0) {
                // 合計個数が0個の場合は、無条件で請求金額を0円にする (誤請求バグ修正)
                billingAmount = 0;
            } else if (fixedQty > 0) {
                // 固定数量がある場合：超過分は200円、固定分は単価で計算
                var additionalQty = Math.max(0, totalOrders - fixedQty);
                billingAmount = (additionalQty * 200) + (fixedQty * unitPrice);
            } else {
                // 固定数量がない場合：単純に 合計 × 単価
                billingAmount = totalOrders * unitPrice;
            }
            
            // 後ほどOrdersシートの単価を一括更新するために、最終単価を記録
            userFinalPrices[uid] = unitPrice;
            
            totalUpdates.push([totalOrders]);
            billUpdates.push([billingAmount]);
            periodUpdates.push([targetMonthNum]); // 時期列に対象月を自動入力
            payStatusUpdates.push([""]); // 月末集計時に当月決済ステータスを自動クリア（翌月決済用）
            appliedPriceUpdates.push([unitPrice]); // 適用単価（各種割引反映後）を自動入力
        } else {
            // 対象外のチームの場合は、現在のスプレッドシート上の値をそのまま維持
            var currentTotal = (colTotal !== -1) ? row[colTotal] : "";
            var currentBill = (colBill !== -1) ? row[colBill] : "";
            var currentPeriod = (colPeriod !== -1) ? row[colPeriod] : "";
            var currentPayStatus = (colPayStatus !== -1) ? row[colPayStatus] : "";
            var currentAppliedPrice = (colAppliedPrice !== -1) ? row[colAppliedPrice] : "";
            
            totalUpdates.push([currentTotal]);
            billUpdates.push([currentBill]);
            periodUpdates.push([currentPeriod]);
            payStatusUpdates.push([currentPayStatus]);
            appliedPriceUpdates.push([currentAppliedPrice]);
        }
    });

    // F列（個数）、H列（請求金額）、I列（時期）、当月決済ステータス、適用単価を個別に更新（G列の基本単価などを保護）
    if (colTotal !== -1) {
        usersSheet.getRange(2, colTotal + 1, totalUpdates.length, 1).setValues(totalUpdates);
    }
    if (colBill !== -1) {
        usersSheet.getRange(2, colBill + 1, billUpdates.length, 1).setValues(billUpdates);
    }
    if (colPeriod !== -1) {
        usersSheet.getRange(2, colPeriod + 1, periodUpdates.length, 1).setValues(periodUpdates);
    }
    if (colPayStatus !== -1) {
        usersSheet.getRange(2, colPayStatus + 1, payStatusUpdates.length, 1).setValues(payStatusUpdates);
    }
    if (colAppliedPrice !== -1) {
        usersSheet.getRange(2, colAppliedPrice + 1, appliedPriceUpdates.length, 1).setValues(appliedPriceUpdates);
    }
    
    // --- 月末集計の最後に、Ordersシートの当月分のPriceを一括で最終適用単価に上書き更新する ---
    var ordersLastRow = ordersSheet.getLastRow();
    if (ordersLastRow > 1) {
        var ordersRange = ordersSheet.getRange(2, 1, ordersLastRow - 1, ordersSheet.getLastColumn());
        var ordersDataForUpdate = ordersRange.getValues();
        var ordersHeadersForUpdate = ordersSheet.getRange(1, 1, 1, ordersSheet.getLastColumn()).getValues()[0];
        var colOPrice = findColIndex(ordersHeadersForUpdate, 'Price');
        var colOUser = findColIndex(ordersHeadersForUpdate, 'UserID');
        var colODate = findColIndex(ordersHeadersForUpdate, 'OrderDate');
        
        if (colOPrice !== -1 && colOUser !== -1 && colODate !== -1) {
            var isOrdersUpdated = false;
            for (var k = 0; k < ordersDataForUpdate.length; k++) {
                var oUid = String(ordersDataForUpdate[k][colOUser]).trim();
                var oDate = new Date(ordersDataForUpdate[k][colODate]);
                
                // 集計対象月と同じ月の場合
                if (oDate.getMonth() + 1 === targetMonthNum) {
                    var finalPrice = userFinalPrices[oUid];
                    if (finalPrice !== undefined) {
                        ordersDataForUpdate[k][colOPrice] = finalPrice;
                        isOrdersUpdated = true;
                    }
                }
            }
            if (isOrdersUpdated) {
                ordersRange.setValues(ordersDataForUpdate);
            }
        }
    }
    
    SpreadsheetApp.flush();
    ui.alert('更新完了');
}

/**
 * 【ステップ2】請求書PDFを一括作成（送信はしない）
 */
function generateInvoicePdfs() {
    var ui = SpreadsheetApp.getUi();
    
    // チーム記号の入力を促すプロンプト
    var response = ui.prompt('PDF作成対象チームの指定', 'PDFを一括作成するチーム記号を入力してください。\n（空欄のままOKを押すと、全チームを対象にします）\n例: WAL, TST', ui.ButtonSet.OK_CANCEL);
    if (response.getSelectedButton() !== ui.Button.OK) return;
    
    var targetTeamInput = response.getResponseText().trim().toUpperCase();
    var targetTeams = [];
    if (targetTeamInput) {
        targetTeams = targetTeamInput.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s !== ""; });
    }

    if (ui.alert('対象者の請求書PDFを一括作成しますか？\n（すでにPDFリンクがある場合は上書きされます）', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var usersSheet = spreadsheet.getSheetByName("Users");
    if (!usersSheet) {
        ui.alert('エラー', 'Usersシートが見つかりません。', ui.ButtonSet.OK);
        return;
    }

    var lastRow = usersSheet.getLastRow();
    if (lastRow < 2) {
        ui.alert('データがありません。');
        return;
    }
    var maxCol = usersSheet.getLastColumn();
    var headers = usersSheet.getRange(1, 1, 1, maxCol).getValues()[0];
    var data = usersSheet.getRange(2, 1, lastRow - 1, maxCol).getValues();

    var colName = findColIndex(headers, 'Name');
    var colBill = findColIndex(headers, '請求金額');
    var colPeriod = findColIndex(headers, '時期');
    var colKana = findColIndex(headers, 'カタカナ氏名') !== -1 ? findColIndex(headers, 'カタカナ氏名') : findColIndex(headers, 'カタカナ名');
    var colTeamCode = findColIndex(headers, 'チーム記号');
    var colTeamName = findColIndex(headers, 'チーム名');
    var colSent = findColIndex(headers, '請求書送信済');
    var colPdfLink = findColIndex(headers, '請求書PDFリンク');
    var colCustId = findColIndex(headers, 'Stripe顧客ID');
    var colCardStatus = findColIndex(headers, 'カード登録状況');
    var colCardStatus = findColIndex(headers, 'カード登録状況');

    if (colTeamCode === -1) {
        ui.alert('エラー', '「チーム記号」列が見つかりません。', ui.ButtonSet.OK);
        return;
    }
    if (colPdfLink === -1) {
        ui.alert('エラー', '「請求書PDFリンク」列が見つかりません。シートを更新してください。', ui.ButtonSet.OK);
        return;
    }

    var menuSheet = spreadsheet.getSheetByName("メニュー設定");
    var teamTemplates = {};
    var teamSettingsMap = {};
    if (menuSheet) {
        var mData = menuSheet.getDataRange().getValues();
        var mHeaders = mData[0];
        var cT = findColIndex(mHeaders, 'チーム記号');
        var cTemp = findColIndex(mHeaders, '請求書テンプレートID');
        var cFormat = findColIndex(mHeaders, '内訳表示形式');
        var cL1 = findColIndex(mHeaders, '当月項目1ラベル');
        var cL2 = findColIndex(mHeaders, '当月項目2ラベル');
        var cFolder = findColIndex(mHeaders, '請求書保存先フォルダID');

        for (var m = 1; m < mData.length; m++) {
            var tCode = mData[m][cT];
            if (tCode) {
                teamTemplates[tCode] = mData[m][cTemp];
                teamSettingsMap[tCode] = {
                    format: (cFormat !== -1) ? String(mData[m][cFormat] || "").trim() : "",
                    label1: (cL1 !== -1) ? String(mData[m][cL1] || "アスリート向け補食パン").trim() : "アスリート向け補食パン",
                    label2: (cL2 !== -1) ? String(mData[m][cL2] || "アスリート向け弁当").trim() : "アスリート向け弁当",
                    folderId: (cFolder !== -1) ? String(mData[m][cFolder] || "").trim() : ""
                };
            }
        }
    }

    var colBentoAmt = findColIndex(headers, 'お弁当_金額');
    var colBentoPeriod = findColIndex(headers, 'お弁当_時期');
    var colU1A = findColIndex(headers, 'パン未払_金額') !== -1 ? findColIndex(headers, 'パン未払_金額') : findColIndex(headers, '未払い1_金額');
    var colU2A = findColIndex(headers, '弁当未払_金額') !== -1 ? findColIndex(headers, '弁当未払_金額') : findColIndex(headers, '未払い2_金額');
    var colU1P = findColIndex(headers, 'パン未払_時期') !== -1 ? findColIndex(headers, 'パン未払_時期') : findColIndex(headers, '未払い1_時期');
    var colU2P = findColIndex(headers, '弁当未払_時期') !== -1 ? findColIndex(headers, '弁当未払_時期') : findColIndex(headers, '未払い2_時期');

    var createCount = 0;
    for (var i = 0; i < data.length; i++) {
        var teamCode = String(data[i][colTeamCode] || "").trim();
        var custId = (colCustId !== -1) ? String(data[i][colCustId] || "").trim() : "";
        var cardStatus = (colCardStatus !== -1) ? String(data[i][colCardStatus] || "").trim() : "";
        
        // チーム絞り込み判定 (大文字小文字無視)
        if (targetTeams.length > 0 && targetTeams.indexOf(teamCode.toUpperCase()) === -1) {
            continue; // 対象チーム以外はスキップ
        }

        var currentAmount = Number(data[i][colBill]) || 0;
        var bentoAmount = (colBentoAmt !== -1) ? Number(data[i][colBentoAmt]) || 0 : 0;
        var unpaid1 = (colU1A !== -1) ? Number(data[i][colU1A]) || 0 : 0;
        var unpaid2 = (colU2A !== -1) ? Number(data[i][colU2A]) || 0 : 0;
        
        var totalInvoiceAmount = currentAmount + bentoAmount + unpaid1 + unpaid2;
        
        // 送信済チェック (TRUE または ✅)
        var sentValue = (colSent !== -1) ? data[i][colSent] : false;
        var isSent = (sentValue === true || sentValue === "✅");
        
        // 合計請求金額が0円より大きく、かつ未送信の場合のみ作成
        if (totalInvoiceAmount > 0 && !isSent) {
            var kanjiName = String(data[i][colName] || "").trim();
            var katakanaName = String(data[i][colKana] || "").trim();
            var teamName = String(data[i][colTeamName] || "").trim();
            var period = String(data[i][colPeriod] || "").trim();

            var today = new Date();
            var deadline = new Date();
            deadline.setDate(today.getDate() + 10);
            var dateStr = today.getFullYear() + "年" + (today.getMonth() + 1) + "月" + today.getDate() + "日";
            var deadlineStr = deadline.getFullYear() + "年" + (deadline.getMonth() + 1) + "月" + deadline.getDate() + "日";

            var teamConf = teamSettingsMap[teamCode] || { label1: "アスリート向け補食パン", label2: "アスリート向け弁当", format: "" };
            
            // --- 内訳生成 ---
            var currentMonthItems = [];
            if (currentAmount > 0) currentMonthItems.push(teamConf.label1 + "：" + "¥" + currentAmount.toLocaleString());
            if (bentoAmount > 0) currentMonthItems.push(teamConf.label2 + "：" + "¥" + bentoAmount.toLocaleString());
            
            // periodStr の定義（強固に補正）
            var periodStr = "当月分";
            if (period) {
                var pStr = period.toString().trim();
                if (pStr.endsWith("月分")) {
                    periodStr = pStr;
                } else if (pStr.endsWith("月")) {
                    periodStr = pStr + "分";
                } else {
                    periodStr = pStr + "月分";
                }
            }
            
            var breakdownStr = periodStr + "：" + currentMonthItems.join(" / ");
            
            var unpaidItems = [];
            if (unpaid1 > 0) {
                var p1 = String(data[i][colU1P] || "").trim();
                unpaidItems.push(teamConf.label1 + (p1 ? "(" + p1 + "月分)" : "") + "：¥" + unpaid1.toLocaleString());
            }
            if (unpaid2 > 0) {
                var p2 = String(data[i][colU2P] || "").trim();
                unpaidItems.push(teamConf.label2 + (p2 ? "(" + p2 + "月分)" : "") + "：¥" + unpaid2.toLocaleString());
            }
            if (unpaidItems.length > 0) breakdownStr += "\n繰越分：" + unpaidItems.join(" / ");

            // --- PDF生成 ---
            var templateId = teamTemplates[teamCode] || TEMPLATE_DOC_ID;
            var outputFolderToUse = (teamConf.folderId) ? teamConf.folderId : OUTPUT_FOLDER_ID;
            var folder = DriveApp.getFolderById(outputFolderToUse);
            var tempFile = DriveApp.getFileById(templateId).makeCopy("請求書_" + teamCode + "_" + period + "_" + katakanaName, folder);
            var tempDoc = DocumentApp.openById(tempFile.getId());
            var body = tempDoc.getBody();

            body.replaceText("{Name}", kanjiName + " 選手 / 保護者様");
            body.replaceText("{KatakanaName}", katakanaName);
            body.replaceText("{Amount}", totalInvoiceAmount.toLocaleString());
            body.replaceText("{Period}", period);
            body.replaceText("{Team}", teamName);
            body.replaceText("{TeamCode}", teamCode);
            body.replaceText("{Date}", dateStr);
            body.replaceText("{Deadline}", deadlineStr);
            body.replaceText("{Breakdown}", breakdownStr);

            // --- カード決済者と銀行振込者による口座情報の自動出し分け ---
            var isCardUser = (custId && custId.indexOf("cus_") === 0 && cardStatus === "✅ 登録済み");
            if (isCardUser) {
                // 1. 上部挨拶文を置換（辻ざ合わせ）
                body.replaceText("ご入金お手続きくださいますようお願い申し上げます", "ご登録のカードより自動で決済されますので、内容をご確認いただけますようお願い申し上げます");
                
                // 2. お支払い方法を置換
                body.replaceText("銀行お振込み", "クレジットカード自動決済（ご登録のカードより自動で引き落とされます。お振込は不要です）");
                
                // 3. {BankNotice} が含まれる案内文段落を消去
                var noticeEl = body.findText("{BankNotice}");
                if (noticeEl) {
                    var noticeParagraph = noticeEl.getElement().getParent();
                    while (noticeParagraph && noticeParagraph.getType() !== DocumentApp.ElementType.PARAGRAPH) {
                        noticeParagraph = noticeParagraph.getParent();
                    }
                    if (noticeParagraph) noticeParagraph.removeFromParent();
                }

                // 4. {BankTable} が含まれる口座の表（テーブル）を消去
                var tableEl = body.findText("{BankTable}");
                if (tableEl) {
                    var targetTable = tableEl.getElement().getParent();
                    while (targetTable && targetTable.getType() !== DocumentApp.ElementType.TABLE) {
                        targetTable = targetTable.getParent();
                    }
                    if (targetTable) targetTable.removeFromParent();
                }

                // 5. {BankEnd} が含まれる振込名指定段落を消去
                var endEl = body.findText("{BankEnd}");
                if (endEl) {
                    var endParagraph = endEl.getElement().getParent();
                    while (endParagraph && endParagraph.getType() !== DocumentApp.ElementType.PARAGRAPH) {
                        endParagraph = endParagraph.getParent();
                    }
                    if (endParagraph) endParagraph.removeFromParent();
                }
            } else {
                // 銀行振込者（未登録・URL発行済も含む）の場合
                if (cardStatus && cardStatus.indexOf("登録済み") === -1 && (cardStatus.indexOf("URL") !== -1 || cardStatus.indexOf("未") !== -1)) {
                    body.replaceText("銀行お振込み", "銀行お振込み\n(※お支払い方法は銀行振込となります。お手数ですが期限内にお振込み手続きをお願いいたします)");
                }
                
                // 目印の文字だけを綺麗に消去する
                body.replaceText("{BankNotice}", "");
                body.replaceText("{BankTable}", "");
                body.replaceText("{BankEnd}", "");
            }

            tempDoc.saveAndClose();

            var pdfFile = folder.createFile(tempFile.getAs('application/pdf'));
            pdfFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
            tempFile.setTrashed(true);

            // シートにURLを書き込み
            usersSheet.getRange(i + 2, colPdfLink + 1).setValue(pdfFile.getUrl());
            createCount++;
        }
    }
    ui.alert(createCount + "件のPDF作成が完了しました。スプレッドシートで内容を確認してください。");
}

/**
 * 【ステップ3】請求案内送信（手動）
 */
function sendMonthlyBilling() {
    executeBillingSend(false);
}

/**
 * 送信予約用（自動実行トリガーから呼ばれる）
 */
function autoSendMonthlyBilling(e) {
    var props = PropertiesService.getScriptProperties();
    var triggerUid = (e && e.triggerUid) ? e.triggerUid : null;
    var targetTeam = "";
    
    // マルチ予約リストから対象チームを検索
    var listJson = props.getProperty('BILLING_SCHED_LIST');
    var list = [];
    if (listJson) {
        try { list = JSON.parse(listJson); } catch (err) {}
    }
    
    var matchedIndex = -1;
    if (triggerUid && list.length > 0) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].triggerId === triggerUid) {
                targetTeam = list[i].team || "";
                matchedIndex = i;
                break;
            }
        }
    } else {
        // 旧単一プロパティ互換
        targetTeam = props.getProperty('SCHEDULED_SEND_TEAM') || "";
    }
    
    console.log('[LINE請求予約実行] 自動送信を開始します。対象チーム: ' + (targetTeam || '全チーム'));
    
    try {
        executeBillingSend(true, targetTeam);
    } catch (err) {
        console.error('[LINE請求予約実行] エラーが発生しました: ' + err.toString());
    } finally {
        // トリガーの削除とリストからのクリーンアップ
        if (triggerUid) {
            var triggers = ScriptApp.getProjectTriggers();
            for (var t = 0; t < triggers.length; t++) {
                if (triggers[t].getUniqueId() === triggerUid) {
                    ScriptApp.deleteTrigger(triggers[t]);
                    break;
                }
            }
        }
        if (matchedIndex !== -1) {
            list.splice(matchedIndex, 1);
            if (list.length > 0) {
                props.setProperty('BILLING_SCHED_LIST', JSON.stringify(list));
            } else {
                props.deleteProperty('BILLING_SCHED_LIST');
            }
        }
        props.deleteProperty('SCHEDULED_SEND_TIME');
        props.deleteProperty('SCHEDULED_SEND_TEAM');
    }
}

/**
 * 請求案内送信のコアロジック
 */
function executeBillingSend(isAuto, targetTeamInput) {
    var ui = isAuto ? null : SpreadsheetApp.getUi();
    var targetTeams = [];

    // 自動実行時（引数にチーム指定がある場合）の処理
    if (isAuto && targetTeamInput) {
        targetTeams = targetTeamInput.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s !== ""; });
    }

    // 手動実行の場合、送信対象チームの入力を求める
    if (!isAuto) {
        var response = ui.prompt('送信対象チームの指定', '請求案内を送信するチーム記号を入力してください。\n（空欄のままOKを押すと、全チームを対象にします）\n例: WAL, TST', ui.ButtonSet.OK_CANCEL);
        if (response.getSelectedButton() !== ui.Button.OK) return;
        
        var targetTeamInput = response.getResponseText().trim().toUpperCase();
        if (targetTeamInput) {
            targetTeams = targetTeamInput.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s !== ""; });
        }
        
        if (ui.alert('作成済みのPDFリンクを使用して送信を開始しますか？\n（送信済みの人はスキップされます）', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    }

    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var usersSheet = spreadsheet.getSheetByName("Users");
    if (!usersSheet) return;

    var lastRow = usersSheet.getLastRow();
    if (lastRow < 2) return;
    var maxCol = usersSheet.getLastColumn();
    var headers = usersSheet.getRange(1, 1, 1, maxCol).getValues()[0];
    var data = usersSheet.getRange(2, 1, lastRow - 1, maxCol).getValues();

    var colName = findColIndex(headers, 'Name');
    var colLineId = findColIndex(headers, 'LINE_ID') !== -1 ? findColIndex(headers, 'LINE_ID') : findColIndex(headers, 'LINE ID');
    var colBill = findColIndex(headers, '請求金額');
    var colPeriod = findColIndex(headers, '時期');
    var colKana = findColIndex(headers, 'カタカナ氏名') !== -1 ? findColIndex(headers, 'カタカナ氏名') : findColIndex(headers, 'カタカナ名');
    var colTeamCode = findColIndex(headers, 'チーム記号');
    var colTeamName = findColIndex(headers, 'チーム名');
    var colSent = findColIndex(headers, '請求書送信済');
    var colPdfLink = findColIndex(headers, '請求書PDFリンク');
    var colCustId = findColIndex(headers, 'Stripe顧客ID');
    var colCardStatus = findColIndex(headers, 'カード登録状況');
    var colCardStatus = findColIndex(headers, 'カード登録状況');

    if (colTeamCode === -1) {
        if (!isAuto) ui.alert('エラー', '「チーム記号」列が見つかりません。', ui.ButtonSet.OK);
        return;
    }

    // メッセージテンプレートシートからテンプレートを読み込む
    var templateSheet = spreadsheet.getSheetByName("メッセージテンプレート");
    var templatesMap = {};
    if (templateSheet) {
        var tData = templateSheet.getDataRange().getValues();
        if (tData.length > 1) {
            var tHeaders = tData[0];
            var colTCode = findColIndex(tHeaders, 'チーム記号');
            var colMsg = findColIndex(tHeaders, '案内メッセージ');
            if (colTCode !== -1 && colMsg !== -1) {
                for (var j = 1; j < tData.length; j++) {
                    var code = String(tData[j][colTCode] || "").trim().toUpperCase();
                    var msg = String(tData[j][colMsg] || "").trim();
                    if (code && msg) {
                        templatesMap[code] = msg;
                    }
                }
            }
        }
    }

    var menuSheet = spreadsheet.getSheetByName("メニュー設定");
    var teamSettingsMap = {};
    if (menuSheet) {
        var mData = menuSheet.getDataRange().getValues();
        var mHeaders = mData[0];
        var cT = findColIndex(mHeaders, 'チーム記号');
        var cL1 = findColIndex(mHeaders, '当月項目1ラベル');
        var cL2 = findColIndex(mHeaders, '当月項目2ラベル');
        for (var m = 1; m < mData.length; m++) {
            var tCode = mData[m][cT];
            if (tCode) {
                teamSettingsMap[tCode] = {
                    label1: (cL1 !== -1) ? String(mData[m][cL1] || "アスリート向け補食パン").trim() : "アスリート向け補食パン",
                    label2: (cL2 !== -1) ? String(mData[m][cL2] || "アスリート向け弁当").trim() : "アスリート向け弁当"
                };
            }
        }
    }

    var sendCount = 0;
    var url = 'https://api.line.me/v2/bot/message/push';

    for (var i = 0; i < data.length; i++) {
        var teamCode = String(data[i][colTeamCode] || "").trim();
        
        // チーム指定がある場合の判定（大文字小文字無視）
        if (targetTeams.length > 0 && targetTeams.indexOf(teamCode.toUpperCase()) === -1) {
            continue; // 指定されたチーム以外はスキップ
        }

        var lineId = String(data[i][colLineId] || "").trim();
        var pdfUrl = String(data[i][colPdfLink] || "").trim();
        
        // 送信済チェック (TRUE または ✅)
        var sentValue = (colSent !== -1) ? data[i][colSent] : false;
        var isSent = (sentValue === true || sentValue === "✅");

        if (lineId && pdfUrl && !isSent) {
            var kanjiName = String(data[i][colName] || "").trim();
            var katakanaName = String(data[i][colKana] || "").trim();
            var teamName = String(data[i][colTeamName] || "").trim();
            var period = String(data[i][colPeriod] || "").trim();
            
            var currentAmount = Number(data[i][colBill]) || 0;
            var colBentoAmt = findColIndex(headers, 'お弁当_金額');
            var bentoAmount = (colBentoAmt !== -1) ? Number(data[i][colBentoAmt]) || 0 : 0;
            var colU1A = findColIndex(headers, 'パン未払_金額') !== -1 ? findColIndex(headers, 'パン未払_金額') : findColIndex(headers, '未払い1_金額');
            var colU2A = findColIndex(headers, '弁当未払_金額') !== -1 ? findColIndex(headers, '弁当未払_金額') : findColIndex(headers, '未払い2_金額');
            var totalInvoiceAmount = currentAmount + bentoAmount;
            if (colU1A !== -1) totalInvoiceAmount += (Number(data[i][colU1A]) || 0);
            if (colU2A !== -1) totalInvoiceAmount += (Number(data[i][colU2A]) || 0);

            var teamConf = teamSettingsMap[teamCode] || { label1: "アスリート向け補食パン", label2: "アスリート向け弁当" };
            var breakdownParts = [];
            if (currentAmount > 0) breakdownParts.push(teamConf.label1 + ":¥" + currentAmount.toLocaleString());
            if (bentoAmount > 0) breakdownParts.push(teamConf.label2 + ":¥" + bentoAmount.toLocaleString());
            
            // periodStr の定義（強固に補正）
            var periodStr = "当月分";
            if (period) {
                var pStr = period.toString().trim();
                if (pStr.endsWith("月分")) {
                    periodStr = pStr;
                } else if (pStr.endsWith("月")) {
                    periodStr = pStr + "分";
                } else {
                    periodStr = pStr + "月分";
                }
            }
            var breakdownStr = periodStr + ":" + breakdownParts.join("/");

            var today = new Date();
            var deadline = new Date();
            deadline.setDate(today.getDate() + 10);
            var deadlineStr = deadline.getFullYear() + "年" + (deadline.getMonth() + 1) + "月" + deadline.getDate() + "日";

            // Flexメッセージの作成 (periodStr を適用してバグ修正)
            var flexMessage = {
                "type": "bubble",
                "header": {
                    "type": "box", "layout": "vertical",
                    "contents": [
                        { "type": "text", "text": periodStr + " 請求書のご案内", "weight": "bold", "color": "#1DB446", "size": "xl" },
                        { "type": "text", "text": teamName, "size": "md", "color": "#666666", "margin": "md" },
                        { "type": "text", "text": kanjiName + " 選手 / 保護者様", "size": "md", "weight": "bold" }
                    ]
                },
                "body": {
                    "type": "box", "layout": "vertical",
                    "contents": [
                        { "type": "separator", "margin": "md" },
                        {
                            "type": "box", "layout": "horizontal", "margin": "lg",
                            "contents": [
                                { "type": "text", "text": "ご請求金額", "size": "md", "color": "#888888", "gravity": "center" },
                                { "type": "text", "text": "¥" + totalInvoiceAmount.toLocaleString(), "size": "xxl", "weight": "bold", "color": "#E63946", "align": "end" }
                            ]
                        },
                        { "type": "text", "text": "▼ 内訳確認等は下記PDFより", "size": "sm", "color": "#888888", "margin": "lg" },
                        { "type": "separator", "margin": "lg" },
                        {
                            "type": "box", "layout": "horizontal", "margin": "md",
                            "contents": [
                                { "type": "text", "text": "お振込期限", "size": "sm", "color": "#888888", "gravity": "center" },
                                { "type": "text", "text": deadlineStr, "size": "md", "color": "#555555", "align": "end" }
                            ]
                        }
                    ]
                },
                "footer": {
                    "type": "box", "layout": "vertical", "spacing": "sm",
                    "contents": [
                        {
                            "type": "button", "style": "primary", "color": "#1DB446",
                            "action": { "type": "uri", "label": "請求書PDFを表示", "uri": pdfUrl }
                        },
                        { "type": "text", "text": "振込名義：" + teamCode + period.replace(/[^0-9]/g, '') + " " + katakanaName, "size": "sm", "color": "#888888", "align": "center", "margin": "sm" }
                    ]
                }
            };

            // 案内メッセージの構築とプレースホルダー置換
            var rawTemplate = templatesMap[teamCode.toUpperCase()] || templatesMap["DEFAULT"] || "いつもお世話になっております。{TeamName}の{Period}請求書のご案内です。";
            var guideText = rawTemplate
                .replace(/{TeamName}/g, teamName)
                .replace(/{PeriodStr}/g, periodStr)
                .replace(/{Period}/g, periodStr);

            // LINEのmessages配列を構築（テキスト案内とFlexメッセージをパッケージ化）
            var pushMessages = [];
            if (guideText) {
                pushMessages.push({
                    "type": "text",
                    "text": guideText
                });
            }
            pushMessages.push({
                "type": "flex",
                "altText": periodStr + " 請求書のご案内",
                "contents": flexMessage
            });

            // IDをカンマで分割
            var ids = lineId.replace(/，/g, ",").split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s !== ""; });
            
            // 請求書の送信対象を決定（2つ以上ある場合は1番目の「子」を飛ばして2番目以降の「親」に送る）
            var targets = [];
            if (ids.length > 1) {
                targets = ids.slice(1); // 2番目以降（親）
            } else if (ids.length === 1) {
                targets = ids; // 1つだけならそのまま（本人のみ）
            }

            var anySuccess = false;
            targets.forEach(function(targetId) {
                var res = UrlFetchApp.fetch(url, {
                    'method': 'post',
                    'headers': { "Authorization": "Bearer " + channelToken },
                    'contentType': 'application/json',
                    'payload': JSON.stringify({ 'to': targetId, 'messages': pushMessages }),
                    'muteHttpExceptions': true
                });

                if (res.getResponseCode() === 200) {
                    anySuccess = true;
                } else {
                    console.error("送信失敗: " + kanjiName + " (ID: " + targetId + ") - 応答コード: " + res.getResponseCode() + " 内容: " + res.getContentText());
                }
            });

            if (anySuccess) {
                usersSheet.getRange(i + 2, colSent + 1).setValue("✅"); // ステータスを ✅ に更新
                sendCount++;
            }
        }
    }
    
    if (isAuto) {
        console.log(sendCount + "件送信しました（自動配信）。");
        PropertiesService.getScriptProperties().deleteProperty('SCHEDULED_SEND_TIME');
    PropertiesService.getScriptProperties().deleteProperty('SCHEDULED_SEND_TEAM');
    } else {
        ui.alert(sendCount + "件送信しました。");
    }
}

/**
 * 送信予約をセットする（マルチ予約対応）
 */
function scheduleBilling() {
    var ui = SpreadsheetApp.getUi();
    
    // 1. チーム記号の入力
    var teamPrompt = ui.prompt('送信予約 - チーム選択', 
        '送信予約をセットするチーム記号（A や B など）を入力してください。\n空欄のまま「OK」を押すと、全チームを対象にします。', 
        ui.ButtonSet.OK_CANCEL);
    if (teamPrompt.getSelectedButton() !== ui.Button.OK) return;
    var team = teamPrompt.getResponseText().trim();

    // 2. 配信日時の入力
    var response = ui.prompt('送信予約をセット', '配信したい日時を入力してください（形式: MM/DD HH:mm）\n例: 05/06 09:00', ui.ButtonSet.OK_CANCEL);
    if (response.getSelectedButton() !== ui.Button.OK) return;
    
    var input = response.getResponseText().trim();
    var match = input.match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{1,2})$/);
    if (!match) {
        ui.alert('エラー', '形式が正しくありません。 (MM/DD HH:mm)', ui.ButtonSet.OK);
        return;
    }
    
    var now = new Date();
    var month = parseInt(match[1]) - 1;
    var day = parseInt(match[2]);
    var hour = parseInt(match[3]);
    var minute = parseInt(match[4]);
    
    var targetDate = new Date(now.getFullYear(), month, day, hour, minute);
    if (targetDate < now) {
        targetDate.setFullYear(now.getFullYear() + 1);
    }
    
    // 新しいトリガーを作成（既存の予約は上書き消去せずに追加保持）
    var trigger = ScriptApp.newTrigger('autoSendMonthlyBilling')
        .timeBased()
        .at(targetDate)
        .create();
    
    var timeStr = Utilities.formatDate(targetDate, "Asia/Tokyo", "yyyy/MM/dd HH:mm");
    var props = PropertiesService.getScriptProperties();
    
    // リスト構造でマルチ保存
    var listJson = props.getProperty('BILLING_SCHED_LIST');
    var list = [];
    if (listJson) {
        try { list = JSON.parse(listJson); } catch (err) {}
    }
    list.push({
        triggerId: trigger.getUniqueId(),
        time: timeStr,
        team: team
    });
    props.setProperty('BILLING_SCHED_LIST', JSON.stringify(list));
    
    var targetMsg = team ? '【チーム: ' + team + '】' : '【全チーム対象】';
    ui.alert('予約完了', 
        timeStr + ' に送信予約を追加しました。\n' +
        '■ 対象: ' + targetMsg + '\n\n' +
        '※【6-4】現在の決済・送信予約を確認する メニューから全予約の確認が可能です。', ui.ButtonSet.OK);
}

/**
 * 送信予約を全件取消す
 */
function cancelSchedule(isSilent) {
    var triggers = ScriptApp.getProjectTriggers();
    var count = 0;
    for (var i = 0; i < triggers.length; i++) {
        if (triggers[i].getHandlerFunction() === 'autoSendMonthlyBilling') {
            ScriptApp.deleteTrigger(triggers[i]);
            count++;
        }
    }
    var props = PropertiesService.getScriptProperties();
    props.deleteProperty('BILLING_SCHED_LIST');
    props.deleteProperty('SCHEDULED_SEND_TIME');
    props.deleteProperty('SCHEDULED_SEND_TEAM');
    
    if (!isSilent) {
        var ui = SpreadsheetApp.getUi();
        ui.alert('予約取消', count + '件のLINE送信予約を取り消しました。', ui.ButtonSet.OK);
    }
}

/**
 * 管理画面からの編集検知
 */
function handleSheetEdit(e) {
    try {
        var range = e.range;
        var sheet = range.getSheet();
        if (sheet.getName() !== 'Users') return;
        var row = range.getRow();
        var col = range.getColumn();
        if (row < 2) return;

        var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
        var colLineId = findColIndex(headers, 'LINE_ID');
        if (colLineId === -1) colLineId = findColIndex(headers, 'LINE ID');
        var colTeam = findColIndex(headers, 'チーム記号');
        
        if (col === (colLineId + 1) || col === (colTeam + 1)) {
            var lineId = String(sheet.getRange(row, colLineId + 1).getValue()).trim();
            var teamCode = String(sheet.getRange(row, colTeam + 1).getValue()).trim();
            if (lineId && teamCode) {
                var menuConfig = getRichMenuConfig(teamCode);
                if (menuConfig && menuConfig.richMenuId) {
                    applyRichMenuToUser(lineId, menuConfig.richMenuId);
                }
            }
        }
    } catch(err) {}
}

/**
 * リッチメニュー作成機能
 */
function createApiRichMenus() {
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    if (!channelToken) { console.log("Token missing"); return; }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('メニュー設定');
    if (!sheet) return;
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return;
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var colT = findColIndex(headers, 'チーム記号');
    var colM = findColIndex(headers, 'メニューID') !== -1 ? findColIndex(headers, 'メニューID') : findColIndex(headers, 'リッチメニューID');
    var colD = findColIndex(headers, 'リッチメニュードライブ画像ID');
    var btnCols = []; for (var b=1; b<=6; b++) btnCols.push(findColIndex(headers, 'ボタン'+b));
    var data = sheet.getRange(2, 1, lastRow-1, headers.length).getValues();

    for (var i = 0; i < data.length; i++) {
        var team = String(data[i][colT]||"").trim();
        var menuId = String(data[i][colM]||"").trim();
        var driveId = String(data[i][colD]||"").trim();
        if (team && driveId && !menuId) {
            console.log("Creating menu for " + team);
            var areas = []; var gridW = [833, 834, 833]; var gridH = 843;
            var liffUrl = "https://liff.line.me/2009233341-VFgBMdDu?team=" + team;
            for (var r=0; r<2; r++) {
               for (var c=0; c<3; c++) {
                   var url = (btnCols[r*3+c] !== -1) ? String(data[i][btnCols[r*3+c]]||"").trim() : "";
                   var xOffset = 0; for (var k=0; k<c; k++) xOffset += gridW[k];
                   areas.push({
                       "bounds": { "x": xOffset, "y": r*gridH, "width": gridW[c], "height": gridH },
                       "action": { "type": "uri", "uri": url || liffUrl }
                   });
               }
            }
            var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu', {
                'method': 'post', 'headers': { 'Authorization': 'Bearer ' + channelToken, 'Content-Type': 'application/json' },
                'payload': JSON.stringify({ "size": { "width": 2500, "height": 1686 }, "selected": true, "name": team + "Menu", "chatBarText": "メニュー", "areas": areas }),
                'muteHttpExceptions': true
            });
            if (res.getResponseCode() === 200) {
                var newId = JSON.parse(res.getContentText()).richMenuId;
                var blob = DriveApp.getFileById(driveId).getBlob();
                var upload = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/richmenu/'+newId+'/content', {
                    'method': 'post', 'headers': { 'Authorization': 'Bearer ' + channelToken, 'Content-Type': blob.getContentType() },
                    'payload': blob.getBytes(), 'muteHttpExceptions': true
                });
                if (upload.getResponseCode() === 200) {
                    sheet.getRange(i+2, colM+1).setValue(newId);
                    console.log("Success: " + team);
                }
            }
        }
    }
}

/**
 * 【重要】登録済みの全ユーザーに対して、最新のリッチメニューを強制的に反映し直す
 * 反映失敗時は具体的な理由（User not found等）を記録する
 */
/**
 * 【重要】登録済みの全ユーザーに対して、最新のリッチメニューを強制的に反映し直す
 * 反映失敗時は具体的な理由（User not found等）を記録する
 */
function applyRichMenusToAllUsers() {
    var ui = SpreadsheetApp.getUi();
    var response = ui.alert('一括反映の確認', '全ユーザーにリッチメニューを適用し直します。よろしいですか？（未反映の方のみ順次実行します）', ui.ButtonSet.YES_NO);
    if (response !== ui.Button.YES) return;

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var usersSheet = ss.getSheetByName("Users");
    if (!usersSheet) return;

    var lastRow = usersSheet.getLastRow();
    if (lastRow < 2) return;

    var headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
    var data = usersSheet.getRange(2, 1, lastRow - 1, headers.length).getValues();

    var colLineId = findColIndex(headers, 'LINE_ID') !== -1 ? findColIndex(headers, 'LINE_ID') : findColIndex(headers, 'LINE ID');
    var colTeamCode = findColIndex(headers, 'チーム記号');
    var colStatus = findColIndex(headers, 'リッチメニュー状況');
    var colAppliedMenuId = findColIndex(headers, '適用メニューID');

    if (colLineId === -1 || colTeamCode === -1) {
        ui.alert("列定義が不足しています。");
        return;
    }

    // 「適用メニューID」列が存在しない場合は、Usersシートの右端に自動でヘッダーを作成する
    if (colAppliedMenuId === -1) {
        var lastCol = usersSheet.getLastColumn();
        usersSheet.getRange(1, lastCol + 1).setValue('適用メニューID');
        headers.push('適用メニューID');
        colAppliedMenuId = lastCol; // 新しい列インデックス(0-indexed)
    }

    // 高速化：設定を一括取得
    var configMap = getRichMenuConfigsMap();
    
    // 高速化：書き込み用配列を準備
    var statusRange = usersSheet.getRange(2, colStatus + 1, lastRow - 1, 1);
    var statusValues = statusRange.getValues();

    var appliedMenuValues = null;
    var appliedMenuRange = null;
    if (colAppliedMenuId !== -1) {
        appliedMenuRange = usersSheet.getRange(2, colAppliedMenuId + 1, lastRow - 1, 1);
        appliedMenuValues = appliedMenuRange.getValues();
    }

    var count = 0;
    for (var i = 0; i < data.length; i++) {
        var lineId = String(data[i][colLineId] || "").trim();
        var teamCode = String(data[i][colTeamCode] || "").trim();
        var currentStatusValue = String(statusValues[i][0]).trim();
        var currentAppliedMenuId = appliedMenuValues ? String(appliedMenuValues[i][0]).trim() : "";

        var menuConfig = configMap[teamCode] || null;
        var expectedMenuId = menuConfig ? menuConfig.richMenuId : "";

        // すでに最新 of メニューIDが適用済みかつ「✅」で始まる表示になっている場合は、適用処理をスキップして高速化
        if (expectedMenuId && currentAppliedMenuId === expectedMenuId && currentStatusValue.indexOf("✅") === 0) {
            continue;
        }

        var currentStatus = "";

        if (lineId && teamCode) {
            if (menuConfig && menuConfig.richMenuId) {
                var ids = lineId.replace(/，/g, ",").split(',').map(function(s) { 
                    return String(s).replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim(); 
                }).filter(function(s) { return s !== ""; });
                
                var allSuccess = true;
                var pushDetails = [];
                ids.forEach(function(tid) {
                    var res = applyRichMenuToUser(tid, menuConfig.richMenuId);
                    if (res.success) {
                        count++;
                    } else {
                        allSuccess = false;
                        pushDetails.push("Err:" + res.message);
                    }
                    // 帯域幅制限（Rate Limit）を避けるために少し待機
                    Utilities.sleep(200);
                });
                
                if (allSuccess) {
                    currentStatus = "✅反映済み";
                    if (appliedMenuValues) {
                        appliedMenuValues[i][0] = menuConfig.richMenuId;
                    }
                } else {
                    currentStatus = "⚠️一部失敗 (" + pushDetails.join("/") + ")";
                }
            } else {
                currentStatus = "⚠️設定不備(ID無) [" + teamCode + "]";
            }
        } else {
            currentStatus = "⚠️情報不足";
        }

        // 配列を更新
        statusValues[i][0] = currentStatus;
    }
    
    // 高速化：一括書き込み
    statusRange.setValues(statusValues);
    if (appliedMenuRange && appliedMenuValues) {
        appliedMenuRange.setValues(appliedMenuValues);
    }
    
    SpreadsheetApp.flush();
    ui.alert("反映処理が終了しました", count + "枚のメニュー切替に成功しました。", ui.ButtonSet.OK);
}

function checkRichMenuStatusForRawData(lineId, teamCode, cachedMenuConfig) {
    if (!lineId || !teamCode) return "未設定";

    var menuConfig = cachedMenuConfig || getRichMenuConfig(teamCode);
    var expectedMenuId = menuConfig ? menuConfig.richMenuId : null;
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');

    var ids = lineId.replace(/，/g, ",").split(',').map(function(s) { 
        return String(s).replace(/[\s\t\n\r　\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '').trim(); 
    }).filter(function(s) { return s !== ""; });
    
    if (ids.length === 0) return "❌ID形式不正";

    var statusParts = [];
    var lastErrorCode = "0";

    ids.forEach(function(id, idx) {
        var label = (ids.length > 1) ? (idx === 0 ? "子:" : "親:") : "";
        
        // 友達か確認（失敗してもリッチメニューの紐付けが優先）
        var profileOk = false;
        try {
            var pRes = UrlFetchApp.fetch('https://api.line.me/v2/bot/user/' + id + '/profile', {
                'headers': { 'Authorization': 'Bearer ' + channelToken }, 'muteHttpExceptions': true
            });
            if (pRes.getResponseCode() === 200) profileOk = true;
        } catch(e) {}

        // リッチメニューの紐付け実態を最優先で確認
        var res = getBoundRichMenuId(id);
        if (res.status === 200) {
            // メニューが紐付いていれば、その時点で実態として「OK」
            if (expectedMenuId && res.richMenuId === expectedMenuId) {
                statusParts.push(label + "✅反映済み");
            } else {
                statusParts.push(label + "⚠️旧メニューあり");
            }
        } else {
            // 紐付けがない場合
            if (profileOk) {
                // 友達だけどメニューがない ＝ 送付待ち
                statusParts.push(label + "❌送付待ち");
            } else {
                // プロフィールもメニューもダメ ＝ 友達登録がないかID間違い
                statusParts.push(label + "⚠️要友達登録");
            }
        }
    });

    return statusParts.join(", ");
}


/**
 * Googleカレンダーからイベント取得
 */
function getCalendarEvents(calendarId) {
    try {
        if (!calendarId) return [];
        var cal = CalendarApp.getCalendarById(calendarId);
        if (!cal) return { error: "Not found (ID: [" + calendarId + "])" };
        var now = new Date();
        var events = cal.getEvents(new Date(now.getFullYear(), now.getMonth()-1, 1), new Date(now.getFullYear(), now.getMonth()+2, 0));
        return events.map(function(e) {
            return {
                title: e.getTitle(),
                start: e.getStartTime().toISOString(),
                end: e.getEndTime().toISOString(),
                color: getHexColorForGCalIndex(e.getColor()),
                allDay: e.isAllDayEvent()
            };
        });
    } catch (e) { return { error: e.toString() }; }
}

function getHexColorForGCalIndex(index) {
    var colors = { "": "#3a87ad", "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73", "5": "#fbc02d", "6": "#f4511e", "7": "#039be5", "8": "#616161", "9": "#3f51b5", "10": "#32b780", "11": "#d50000" };
    return colors[String(index)] || colors[""];
}

// =========================================================================
// === [V2.2 Stripe 決済基盤統合] クレジットカード登録・消込・自動一括決済 ===
// =========================================================================

function getStripeApiKey() {
    var key = PropertiesService.getScriptProperties().getProperty('STRIPE_API_KEY');
    if (!key) {
        console.error("Critical: STRIPE_API_KEY is not set in Script Properties.");
    } else if (key.indexOf('sk_test_') === 0) {
        console.log("[Stripe] Running in TEST MODE (sk_test_...)");
    } else if (key.indexOf('sk_live_') === 0) {
        console.log("[Stripe] Running in PRODUCTION MODE (sk_live_...)");
    }
    return key || "";
}

/**
 * リッチメニューまたはアプリ内導線から呼ばれる：ユーザー専用のカード登録URLを発行
 */
function getStripeSetupUrl(lineId, teamCode) {
    var result = { success: false, url: "", message: "不明なエラー" };
    try {
        if (!lineId) {
            result.message = "LINE IDが指定されていません。";
            return result;
        }

        var ss = SpreadsheetApp.getActiveSpreadsheet();
        var usersSheet = ss.getSheetByName('Users');
        if (!usersSheet) {
            result.message = "Usersシートが見つかりません。";
            return result;
        }

        var lastRow = usersSheet.getLastRow();
        if (lastRow < 2) {
            result.message = "ユーザーデータが存在しません。";
            return result;
        }

        var headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
        var colLineId = findColIndex(headers, 'LINE_ID') !== -1 ? findColIndex(headers, 'LINE_ID') : findColIndex(headers, 'LINE ID');
        var colUserId = findColIndex(headers, 'UserID');
        var colName = findColIndex(headers, 'Name');
        
        // ヘッダーにStripe関連列がなければ動的に確保する（絶対思想：既存構造への敬意と拡張性）
        var colStripeCustId = findColIndex(headers, 'Stripe顧客ID');
        var colCardStatus = findColIndex(headers, 'カード登録状況');
        var colPayStatus = findColIndex(headers, '当月決済ステータス');

        if (colStripeCustId === -1 || colCardStatus === -1 || colPayStatus === -1) {
            // 足りない列をヘッダーの末尾に追加
            var addedHeaders = [];
            if (colStripeCustId === -1) addedHeaders.push("Stripe顧客ID");
            if (colCardStatus === -1) addedHeaders.push("カード登録状況");
            if (colPayStatus === -1) addedHeaders.push("当月決済ステータス");

            var nextCol = headers.length + 1;
            usersSheet.getRange(1, nextCol, 1, addedHeaders.length).setValues([addedHeaders]);
            SpreadsheetApp.flush();
            
            // ヘッダー配列を再取得してインデックスを再解決
            headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
            colStripeCustId = findColIndex(headers, 'Stripe顧客ID');
            colCardStatus = findColIndex(headers, 'カード登録状況');
            colPayStatus = findColIndex(headers, '当月決済ステータス');
        }

        var data = usersSheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
        var targetRowIndex = -1;
        var sheetUserId = "";
        var sheetUserName = "";
        var stripeCustId = "";

        // 極限クレンジング照合
        for (var i = 0; i < data.length; i++) {
            var sheetLineIdValue = String(data[i][colLineId] || "").replace(/，/g, ",").trim();
            var sheetLineIds = sheetLineIdValue.split(',').map(function(s) { return s.trim(); });
            if (sheetLineIds.indexOf(lineId) !== -1) {
                targetRowIndex = i + 2; // 1-indexedかつヘッダー分
                sheetUserId = String(data[i][colUserId] || "").trim();
                sheetUserName = String(data[i][colName] || "").trim();
                stripeCustId = String(data[i][colStripeCustId] || "").trim();
                break;
            }
        }

        if (targetRowIndex === -1) {
            result.message = "対象のLINEアカウントに紐づくユーザーが見つかりません。先に初期登録を完了してください。";
            return result;
        }

        var apiKey = getStripeApiKey();
        if (!apiKey) {
            result.message = "決済システムのAPIキーが設定されていません。";
            return result;
        }

        // ① Stripe顧客IDがなければ新規作成
        if (!stripeCustId || stripeCustId.indexOf("cus_") !== 0) {
            var newCustObj = createStripeCustomer(sheetUserId, sheetUserName, lineId, apiKey);
            if (!newCustObj.success) {
                result.message = "顧客の作成に失敗しました: " + newCustObj.error;
                return result;
            }
            stripeCustId = newCustObj.id;
            // シートへ即時書き込み
            usersSheet.getRange(targetRowIndex, colStripeCustId + 1).setValue(stripeCustId);
            usersSheet.getRange(targetRowIndex, colCardStatus + 1).setValue("URL発行済 (未登録)");
            SpreadsheetApp.flush();
        }

        // ② その顧客IDを使って Setup Session のURLを発行
        var sessionObj = createStripeSetupSession(stripeCustId, teamCode, apiKey);
        if (!sessionObj.success) {
            result.message = "登録セッションの発行に失敗しました: " + sessionObj.error;
            return result;
        }

        result.success = true;
        result.url = sessionObj.url;
        result.message = "URLの発行に成功しました。";
        return result;

    } catch (e) {
        console.error("getStripeSetupUrl error:", e);
        result.message = "サーバー処理エラー: " + String(e);
        return result;
    }
}

/**
 * Stripe Customer を新規作成するヘルパー関数
 */
function createStripeCustomer(userId, userName, lineId, apiKey) {
    try {
        var url = "https://api.stripe.com/v1/customers";
        var payload = {
            name: userName || "未設定",
            description: "WALPASS UserID: " + (userId || "なし") + " / LINE: " + (lineId || "なし")
        };
        
        var options = {
            method: "post",
            headers: { "Authorization": "Bearer " + apiKey },
            payload: payload,
            muteHttpExceptions: true
        };

        var response = UrlFetchApp.fetch(url, options);
        var code = response.getResponseCode();
        var text = response.getContentText();

        if (code === 200) {
            var json = JSON.parse(text);
            return { success: true, id: json.id };
        } else {
            var msg = "HTTP " + code;
            try { var errJson = JSON.parse(text); if (errJson.error && errJson.error.message) msg = errJson.error.message; } catch(e){}
            return { success: false, error: msg };
        }
    } catch (e) {
        return { success: false, error: String(e) };
    }
}

/**
 * Stripe Checkout Session (Setupモード) を作成するヘルパー関数
 */
function createStripeSetupSession(customerId, teamCode, apiKey) {
    try {
        var url = "https://api.stripe.com/v1/checkout/sessions";
        var webAppUrl = ScriptApp.getService().getUrl();
        
        // 消込用パラメータ付きのリダイレクトURLを構築
        var successUrl = webAppUrl + "?mode=payment_success&session_id={CHECKOUT_SESSION_ID}";
        if (teamCode) successUrl += "&team=" + encodeURIComponent(teamCode);

        // 配列パラメータをフラットなキーとして指定（Stripeの標準フォーム要件に準拠）
        var payload = {
            customer: customerId,
            mode: "setup",
            "payment_method_types[0]": "card",
            success_url: successUrl,
            cancel_url: webAppUrl + (teamCode ? "?team=" + encodeURIComponent(teamCode) : "")
        };

        var options = {
            method: "post",
            headers: { "Authorization": "Bearer " + apiKey },
            payload: payload,
            muteHttpExceptions: true
        };

        var response = UrlFetchApp.fetch(url, options);
        var code = response.getResponseCode();
        var text = response.getContentText();

        if (code === 200) {
            var json = JSON.parse(text);
            return { success: true, url: json.url };
        } else {
            var msg = "HTTP " + code;
            try { var errJson = JSON.parse(text); if (errJson.error && errJson.error.message) msg = errJson.error.message; } catch(e){}
            return { success: false, error: msg };
        }
    } catch (e) {
        return { success: false, error: String(e) };
    }
}

/**
 * リダイレクト受け取り時：Stripeセッションを検証し、自動消込を行う
 */
function confirmStripePaymentSuccess(sessionId) {
    try {
        var apiKey = getStripeApiKey();
        if (!apiKey || !sessionId) return;

        var url = "https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(sessionId);
        var options = {
            method: "get",
            headers: { "Authorization": "Bearer " + apiKey },
            muteHttpExceptions: true
        };

        var response = UrlFetchApp.fetch(url, options);
        if (response.getResponseCode() === 200) {
            var json = JSON.parse(response.getContentText());
            var customerId = json.customer;
            if (customerId) {
                // シートを検索して消込
                var ss = SpreadsheetApp.getActiveSpreadsheet();
                var sheet = ss.getSheetByName('Users');
                if (!sheet) return;

                var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
                var colCustId = findColIndex(headers, 'Stripe顧客ID');
                var colStatus = findColIndex(headers, 'カード登録状況');

                if (colCustId !== -1 && colStatus !== -1) {
                    var lastRow = sheet.getLastRow();
                    if (lastRow < 2) return;
                    var custIds = sheet.getRange(2, colCustId + 1, lastRow - 1, 1).getValues();
                    for (var i = 0; i < custIds.length; i++) {
                        if (String(custIds[i][0]).trim() === customerId) {
                            sheet.getRange(i + 2, colStatus + 1).setValue("✅ 登録済み");
                            SpreadsheetApp.flush();
                            console.log("Auto-reconciliation successful for customer: " + customerId);
                            break;
                        }
                    }
                }
            }
        }
    } catch (e) {
        console.error("confirmStripePaymentSuccess error:", e);
    }
}

/**
 * 管理者メニューから実行：月末の一括カード決済処理（二段構えリカバリー設計）
 */
function executeStripeBatchPayments(targetTeam) {
    // 予約（バックグラウンド）実行時は UI は存在しないため null にする
    var isAuto = (targetTeam !== undefined && targetTeam !== null);
    var ui = isAuto ? null : SpreadsheetApp.getUi();
    
    // 引数としてチーム記号が指定されていない（手動実行）場合は、プロンプトで入力させる
    var filterTeam = targetTeam;
    if (!isAuto) {
        var teamPrompt = ui.prompt('一括カード決済の実行', 
            '決済を実行するチーム記号（A や B など）を入力してください。\n空欄のまま「OK」を押すと、全チームを対象に決済を実行します。', 
            ui.ButtonSet.OK_CANCEL);
        if (teamPrompt.getSelectedButton() !== ui.Button.OK) return;
        filterTeam = teamPrompt.getResponseText().trim();
    }

    var confirmMsg = 'Usersシートの「請求金額」が0円より大きく、かつStripe顧客IDが存在する全ユーザーに対して決済を実行します。\\nよろしいですか？';
    if (filterTeam) {
        confirmMsg = '【チーム絞り込み: ' + filterTeam + '】\\n上記チームの対象ユーザーに対して一括カード決済を実行します。よろしいですか？';
    }

    // 手動実行時のみUI確認ダイアログを出す
    if (!isAuto) {
        var response = ui.alert('【一括カード決済実行】', confirmMsg, ui.ButtonSet.YES_NO);
        if (response !== ui.Button.YES) return;
    }

    var apiKey = getStripeApiKey();
    if (!apiKey) {
        if (ui) ui.alert('エラー', 'スクリプトプロパティに STRIPE_API_KEY が設定されていません。', ui.ButtonSet.OK);
        else console.error('エラー: スクリプトプロパティに STRIPE_API_KEY が設定されていません。');
        return;
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Users');
    if (!sheet) {
        if (ui) ui.alert('エラー', 'Usersシートが見つかりません。', ui.ButtonSet.OK);
        else console.error('エラー: Usersシートが見つかりません。');
        return;
    }

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
        ui.alert('通知', '対象者がいません。', ui.ButtonSet.OK);
        return;
    }

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var colName = findColIndex(headers, 'Name');
    var colLineId = findColIndex(headers, 'LINE_ID');
    if (colLineId === -1) colLineId = findColIndex(headers, 'LINE ID');
    var colBill = findColIndex(headers, '請求金額');
    var colBento = findColIndex(headers, 'お弁当_金額');
    var colBentoMibarai = findColIndex(headers, '弁当未払_金額');
    var colPanMibarai = findColIndex(headers, 'パン未払_金額');
    var colCustId = findColIndex(headers, 'Stripe顧客ID');
    var colCardStatus = findColIndex(headers, 'カード登録状況');
    var colPayStatus = findColIndex(headers, '当月決済ステータス');
    var colTeamCode = findColIndex(headers, 'チーム記号');

    if (colBill === -1 || colCustId === -1 || colPayStatus === -1) {
        ui.alert('エラー', 'Stripe顧客IDまたは請求金額の列が見つかりません。列定義を確認してください。', ui.ButtonSet.OK);
        return;
    }

    var data = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    var payStatusRange = sheet.getRange(2, colPayStatus + 1, lastRow - 1, 1);
    var payStatusValues = payStatusRange.getValues();

    var successCount = 0;
    var errorCount = 0;
    var skippedCount = 0;

    // LINE通知用のチャンネルトークンをフォールバック付きで取得
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');

    for (var i = 0; i < data.length; i++) {
        var userName = String(data[i][colName] || "").trim();
        var lineUserId = colLineId !== -1 ? String(data[i][colLineId] || "").trim() : "";
        var custId = String(data[i][colCustId] || "").trim();
        var cardStatus = colCardStatus !== -1 ? String(data[i][colCardStatus] || "").trim() : "";
        var currentPayStatus = String(payStatusValues[i][0]).trim();
        var teamCode = colTeamCode !== -1 ? String(data[i][colTeamCode] || "").trim() : "";

        // チーム記号での絞り込みが指定されている場合、一致しないチームはスキップ
        if (filterTeam && teamCode !== filterTeam) {
            continue;
        }

        // ★各項目の自動合算処理
        var billPan = Number(data[i][colBill]) || 0;
        var billBento = colBento !== -1 ? (Number(data[i][colBento]) || 0) : 0;
        var billBentoMibarai = colBentoMibarai !== -1 ? (Number(data[i][colBentoMibarai]) || 0) : 0;
        var billPanMibarai = colPanMibarai !== -1 ? (Number(data[i][colPanMibarai]) || 0) : 0;
        // Stripe APIは小数を許容しないため、必ず完全な整数(Integer)へ丸める
        var totalAmount = Math.round(billPan + billBento + billBentoMibarai + billPanMibarai);

        // 既に成功している場合は二重引き落とし防止のため絶対にスキップ
        if (currentPayStatus.indexOf("✅決済完了") === 0) {
            skippedCount++;
            continue;
        }

        if (totalAmount > 0 && custId.indexOf("cus_") === 0) {
            // ★二段構えリカバリー強化：Customerに紐づく具体的なカードID(pm_...)を自動取得して明示指定する
            var pmUrl = "https://api.stripe.com/v1/payment_methods?customer=" + encodeURIComponent(custId) + "&type=card";
            var pmRes = UrlFetchApp.fetch(pmUrl, {
                method: "get",
                headers: { "Authorization": "Bearer " + apiKey },
                muteHttpExceptions: true
            });
            var targetPmId = "";
            if (pmRes.getResponseCode() === 200) {
                try {
                    var pmJson = JSON.parse(pmRes.getContentText());
                    if (pmJson.data && pmJson.data.length > 0) {
                        targetPmId = pmJson.data[0].id; // 最新の登録カード手段を取得
                    }
                } catch(e){}
            }

            var url = "https://api.stripe.com/v1/payment_intents";
            var payload = {
                customer: custId,
                amount: totalAmount.toFixed(0),
                currency: "jpy",
                off_session: "true",
                confirm: "true"
            };

            // 取得したカードIDがあれば明示指定（Stripeの missing a payment method エラーを完全回避）
            if (targetPmId) {
                payload.payment_method = targetPmId;
            }

            var options = {
                method: "post",
                headers: { "Authorization": "Bearer " + apiKey },
                payload: payload,
                muteHttpExceptions: true
            };

            var res = UrlFetchApp.fetch(url, options);
            var code = res.getResponseCode();
            var text = res.getContentText();

            if (code === 200) {
                // 明細サマリー付きのログを残す
                var breakdownStr = "パン:" + billPan;
                if (billBento > 0) breakdownStr += "/弁当:" + billBento;
                if (billPanMibarai > 0) breakdownStr += "/パン未払:" + billPanMibarai;
                if (billBentoMibarai > 0) breakdownStr += "/弁当未払:" + billBentoMibarai;

                var isTest = apiKey.indexOf('sk_test_') === 0;
                var successLabel = isTest ? "✅テスト決済完了" : "✅決済完了";
                payStatusValues[i][0] = successLabel + " (" + totalAmount + "円) [" + breakdownStr + "]";
                
                if (colCardStatus !== -1 && cardStatus !== "✅ 登録済み") {
                    sheet.getRange(i + 2, colCardStatus + 1).setValue("✅ 登録済み");
                }
                successCount++;

                // ★相手側（保護者・選手）への明細付きLINE自動通知
                if (channelToken && lineUserId.indexOf('U') === 0) {
                    try {
                        // Stripeのデジタル領収書・明細レシートURLを安全に探索して抽出
                        var resJson = JSON.parse(text);
                        var receiptUrl = "";
                        if (resJson.charges && resJson.charges.data && resJson.charges.data.length > 0) {
                            receiptUrl = resJson.charges.data[0].receipt_url || "";
                        }
                        if (!receiptUrl && resJson.latest_charge) {
                            var chRes = UrlFetchApp.fetch("https://api.stripe.com/v1/charges/" + encodeURIComponent(resJson.latest_charge), {
                                method: "get",
                                headers: { "Authorization": "Bearer " + apiKey },
                                muteHttpExceptions: true
                            });
                            if (chRes.getResponseCode() === 200) {
                                try { receiptUrl = JSON.parse(chRes.getContentText()).receipt_url || ""; } catch(e){}
                            }
                        }

                        // ★通知メッセージを極上のリッチUI（Flex Message）で組み立てる
                        var flexBubble = {
                            type: "bubble",
                            size: "mega",
                            body: {
                                type: "box",
                                layout: "vertical",
                                paddingAll: "25px",
                                contents: [
                                    // ヘッダータイトル
                                    { type: "text", text: "決済完了のご案内", weight: "bold", color: "#4CAF50", size: "xl" },
                                    // 選手名
                                    { type: "text", text: userName + " 選手 / 保護者様", weight: "bold", size: "md", margin: "md", color: "#333333" },
                                    // 区切り線
                                    { type: "separator", margin: "xl" },
                                    // 金額エリア
                                    {
                                        type: "box",
                                        layout: "horizontal",
                                        margin: "xl",
                                        contents: [
                                            { type: "text", text: "合計引き落とし額", size: "sm", color: "#666666", gravity: "center" },
                                            { type: "text", text: "￥" + totalAmount.toLocaleString(), size: "xxl", color: "#d9534f", weight: "bold", align: "end" }
                                        ]
                                    },
                                    // 内訳の案内
                                    { type: "text", text: "▼ 内訳詳細および領収書は下記ボタンより", size: "xs", color: "#888888", margin: "md" },
                                    { type: "separator", margin: "md" },
                                    // お支払い方法
                                    {
                                        type: "box",
                                        layout: "horizontal",
                                        margin: "md",
                                        contents: [
                                            { type: "text", text: "お支払方法", size: "sm", color: "#666666" },
                                            { type: "text", text: "カード自動決済", size: "sm", color: "#333333", align: "end" }
                                        ]
                                    },
                                    // ボタン（Stripe公式領収書へリンク）
                                    {
                                        type: "button",
                                        style: "primary",
                                        color: "#4CAF50",
                                        margin: "xl",
                                        action: {
                                            type: "uri",
                                            label: "領収書・明細を表示",
                                            uri: receiptUrl || "https://stripe.com" // URLがない場合の安全フォールバック
                                        }
                                    }
                                ]
                            }
                        };

                        var pushUrl = "https://api.line.me/v2/bot/message/push";
                        var pushPayload = {
                            to: lineUserId,
                            messages: [{
                                type: "flex",
                                altText: "【WALPASS】決済完了のご案内（￥" + totalAmount.toLocaleString() + "）",
                                contents: flexBubble
                            }]
                        };
                        UrlFetchApp.fetch(pushUrl, {
                            method: "post",
                            headers: { "Authorization": "Bearer " + channelToken },
                            contentType: "application/json",
                            payload: JSON.stringify(pushPayload),
                            muteHttpExceptions: true
                        });
                    } catch(e) { console.error("LINE notification error:", e); }
                }
            } else {
                var errReason = "失敗";
                try { 
                    var errJson = JSON.parse(text); 
                    if (errJson.error && errJson.error.message) errReason = errJson.error.message; 
                } catch(e){}
                payStatusValues[i][0] = "❌決済エラー: " + errReason;
                errorCount++;
            }
            Utilities.sleep(250);
        } else if (totalAmount > 0) {
            payStatusValues[i][0] = "⚠️顧客ID未設定";
            skippedCount++;
        } else {
            payStatusValues[i][0] = "-";
        }
    }

    payStatusRange.setValues(payStatusValues);
    SpreadsheetApp.flush();

    if (ui) {
        ui.alert('決済処理完了', 
            '成功: ' + successCount + '件\nエラー: ' + errorCount + '件\nスキップ: ' + skippedCount + '件\n\n詳細は「当月決済ステータス」列をご確認ください。', 
            ui.ButtonSet.OK);
    } else {
        console.log('決済処理完了 - 成功: ' + successCount + '件, エラー: ' + errorCount + '件, スキップ: ' + skippedCount + '件');
    }
}

/**
 * 日付オブジェクトまたは日付文字列を 'YYYY/MM/DD' (月日は2桁) の形式に正規化するヘルパー関数
 */
function normalizeDateStringForGAS(val) {
    if (!val) return "";
    var date;
    if (val instanceof Date) {
        date = val;
    } else {
        date = new Date(String(val).replace(/-/g, '/'));
    }
    if (isNaN(date.getTime())) {
        return String(val).trim();
    }
    var y = date.getFullYear();
    var m = date.getMonth() + 1;
    var d = date.getDate();
    return y + '/' + (m < 10 ? '0' + m : m) + '/' + (d < 10 ? '0' + d : d);
}

/**
 * パン配布リスト作成ダイアログの表示
 */
function showDistributionDialog() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var teams = [];
  var menuSheet = ss.getSheetByName('メニュー設定');
  if (menuSheet) {
    var lastRow = menuSheet.getLastRow();
    if (lastRow >= 2) {
      var maxCol = menuSheet.getLastColumn();
      var headers = menuSheet.getRange(1, 1, 1, maxCol).getValues()[0];
      var teamColIndex = findColIndex(headers, 'チーム記号');
      var teamNameColIndex = findColIndex(headers, 'チーム名'); // もしあれば
      if (teamColIndex !== -1) {
        var data = menuSheet.getRange(2, 1, lastRow - 1, maxCol).getValues();
        for (var i = 0; i < data.length; i++) {
          var code = String(data[i][teamColIndex]).trim();
          var name = (teamNameColIndex !== -1) ? String(data[i][teamNameColIndex]).trim() : "";
          if (code) {
            teams.push({ code: code, name: name });
          }
        }
      }
    }
  }
  
  var template = HtmlService.createTemplateFromFile('distributionDialog');
  template.teams = teams;
  
  var html = template.evaluate()
      .setTitle('パン配布リストPDF作成')
      .setWidth(450)
      .setHeight(360);
  
  SpreadsheetApp.getUi().showModalDialog(html, 'パン配布リストPDF作成');
}

/**
 * パン配布リストPDFを自動生成するコア関数（月まとめ・改ページ対応）
 * @param {Object} params - { targetMonth, teamCode }
 */


function generateDistributionListPdf(params) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var originalVisibleSheets = [];
  var tempSheets = [];
  
  try {
    var ordersSheet = ss.getSheetByName('Orders');
    var usersSheet = ss.getSheetByName('Users');
    var menuSheet = ss.getSheetByName('メニュー設定');
    
    if (!ordersSheet || !usersSheet) {
      return { success: false, message: "OrdersシートまたはUsersシートが見つかりません。" };
    }
    
    // パラメータ取得とパース（YYYY-MM）
    var targetMonthStr = String(params.targetMonth || "").trim(); // 例: "2026-06"
    if (!targetMonthStr || targetMonthStr.indexOf("-") === -1) {
      return { success: false, message: "対象月が正しく指定されていません。" };
    }
    var parts = targetMonthStr.split("-");
    var year = parseInt(parts[0]);
    var month = parseInt(parts[1]);
    
    var targetTeam = String(params.teamCode || "").trim();
    
    // 対象月のすべての「木曜日」を算出
    var thursdays = [];
    var date = new Date(year, month - 1, 1);
    while (date.getMonth() === month - 1) {
      if (date.getDay() === 4) { // 4 = 木曜日
        thursdays.push(new Date(date));
      }
      date.setDate(date.getDate() + 1);
    }
    
    if (thursdays.length === 0) {
      return { success: false, message: "指定された月に木曜日が見つかりません。" };
    }
    
    // 1. Usersデータのインデックスとマップの作成
    var uLastRow = usersSheet.getLastRow();
    if (uLastRow < 2) {
      return { success: false, message: "Usersシートにデータがありません。" };
    }
    var uHeaders = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
    var colUserId = findColIndex(uHeaders, 'UserID');
    var colName = findColIndex(uHeaders, 'Name');
    var colCategory = findColIndex(uHeaders, 'Category');
    var colTeamCode = findColIndex(uHeaders, 'チーム記号');
    var colKana = findColIndex(uHeaders, 'カタカナ氏名') !== -1 ? findColIndex(uHeaders, 'カタカナ氏名') : findColIndex(uHeaders, 'カタカナ名');
    
    var usersData = usersSheet.getRange(2, 1, uLastRow - 1, uHeaders.length).getValues();
    var userMap = {}; // Key: UserID or Name -> { teamCode, category, kanaName, name }
    
    for (var i = 0; i < usersData.length; i++) {
      var uid = String(usersData[i][colUserId]).trim();
      var uname = String(usersData[i][colName]).trim();
      var uTeam = colTeamCode !== -1 ? String(usersData[i][colTeamCode]).trim() : "";
      var uCat = colCategory !== -1 ? String(usersData[i][colCategory]).trim() : "";
      var uKana = colKana !== -1 ? String(usersData[i][colKana]).trim() : "";
      
      var uInfo = { teamCode: uTeam, category: uCat, kanaName: uKana, name: uname };
      if (uid) userMap[uid] = uInfo;
      if (uname) userMap[uname] = uInfo;
    }
    
    // 2. チームごとの「配布リスト形式」と「保存先フォルダID」および「出力ファイル形式」を取得
    var teamFormatMap = {}; // Key: teamCode -> { format, folderId, outFormat }
    if (menuSheet) {
      var mLastRow = menuSheet.getLastRow();
      if (mLastRow >= 2) {
        var mHeaders = menuSheet.getRange(1, 1, 1, menuSheet.getLastColumn()).getValues()[0];
        var colMT = findColIndex(mHeaders, 'チーム記号');
        var colMF = findColIndex(mHeaders, '配布リスト形式');
        var colMFolder = findColIndex(mHeaders, '請求書保存先フォルダID');
        var colMOutFormat = findColIndex(mHeaders, '出力ファイル形式');
        
        var menuData = menuSheet.getRange(2, 1, mLastRow - 1, mHeaders.length).getValues();
        for (var j = 0; j < menuData.length; j++) {
          var tCode = String(menuData[j][colMT]).trim();
          var tFormat = colMF !== -1 ? String(menuData[j][colMF]).trim().toUpperCase() : "A";
          if (!tFormat) tFormat = "A";
          var tFolder = colMFolder !== -1 ? String(menuData[j][colMFolder]).trim() : "";
          var tOutRaw = colMOutFormat !== -1 ? String(menuData[j][colMOutFormat]).trim() : "PDF";
          var tOutFormat = "PDF";
          if (tOutRaw.toUpperCase().indexOf("SPREAD") !== -1 || tOutRaw.indexOf("スプレッド") !== -1) {
            tOutFormat = "SPREADSHEET";
          }
          
          if (tCode) {
            teamFormatMap[tCode] = { format: tFormat, folderId: tFolder, outFormat: tOutFormat };
          }
        }
      }
    }
    
    // 3. Ordersデータの抽出
    var oLastRow = ordersSheet.getLastRow();
    if (oLastRow < 2) {
      return { success: false, message: "Ordersシートにデータがありません。" };
    }
    var oHeaders = ordersSheet.getRange(1, 1, 1, ordersSheet.getLastColumn()).getValues()[0];
    var colOUserId = findColIndex(oHeaders, 'UserID');
    var colOUserName = findColIndex(oHeaders, 'UserName');
    var colOOrderDate = findColIndex(oHeaders, 'OrderDate');
    var colOProductName = findColIndex(oHeaders, 'ProductName');
    var colOQuantity = findColIndex(oHeaders, 'Quantity');
    
    var ordersData = ordersSheet.getRange(2, 1, oLastRow - 1, oHeaders.length).getValues();
    
    // チームごとに注文データを分類
    var teamOrders = {}; // Key: teamCode -> Array of orders
    
    // 月全体の範囲（木〜日のサイクルをカバーするため、指定月の1日から翌月7日まで広めにフィルタ）
    var startCompareLimit = year + '/' + (month < 10 ? '0' + month : month) + '/01';
    var nextMonth = month === 12 ? 1 : month + 1;
    var nextYear = month === 12 ? year + 1 : year;
    var endCompareLimit = nextYear + '/' + (nextMonth < 10 ? '0' + nextMonth : nextMonth) + '/07';
    
    for (var k = 0; k < ordersData.length; k++) {
      var oDateStr = normalizeDateStringForGAS(ordersData[k][colOOrderDate]);
      if (oDateStr >= startCompareLimit && oDateStr <= endCompareLimit) {
        var oUid = String(ordersData[k][colOUserId]).trim();
        var oUname = String(ordersData[k][colOUserName]).trim();
        
        var uInfo = userMap[oUid] || userMap[oUname];
        if (!uInfo) continue;
        
        var oTeam = uInfo.teamCode;
        if (targetTeam && oTeam !== targetTeam) continue;
        
        if (!teamOrders[oTeam]) {
          teamOrders[oTeam] = [];
        }
        
        teamOrders[oTeam].push({
          orderDate: oDateStr,
          userId: oUid,
          userName: uInfo.name,
          category: uInfo.category,
          kanaName: uInfo.kanaName,
          productName: String(ordersData[k][colOProductName]).trim(),
          quantity: parseNumberSafe(ordersData[k][colOQuantity])
        });
      }
    }
    
    var teamCodesWithOrders = Object.keys(teamOrders);
    if (teamCodesWithOrders.length === 0) {
      return { success: false, message: "指定された月の注文データが見つかりませんでした。" };
    }
    
    var generatedPdfs = [];
    
    // 4. 各チームの配布リストを作成してPDFまたはスプレッドシート化
    for (var t = 0; t < teamCodesWithOrders.length; t++) {
      var tCode = teamCodesWithOrders[t];
      var oList = teamOrders[tCode];
      
      var tSettings = teamFormatMap[tCode] || { format: "A", folderId: "", outFormat: "PDF" };
      var format = tSettings.format;
      var folderId = tSettings.folderId || OUTPUT_FOLDER_ID;
      var outFormat = tSettings.outFormat;
      
      var ssId = ss.getId();
      var currentTeamTempSheets = [];
      var isWeeklySplit = (format === "A"); // フォーマットAのみ週サイクル分割
      
      try {
        if (isWeeklySplit) {
          var weekCount = 0;
          
          // 週（木曜日）ごとに別々の一時シートを作成
          thursdays.forEach(function(thursday) {
            var distDateStr = normalizeDateStringForGAS(thursday); // PDF表示用
            var startCompare = normalizeDateStringForGAS(thursday); // 期間開始
            
            var endDateObj = new Date(thursday);
            endDateObj.setDate(thursday.getDate() + 3);
            var endCompare = normalizeDateStringForGAS(endDateObj); // 期間終了
            
            var weeklyOrders = oList.filter(function(item) {
              return item.orderDate >= startCompare && item.orderDate <= endCompare;
            });
            
            if (weeklyOrders.length === 0) return;
            
            weekCount++;
            
            // 一時シートの追加
            var tempSheetName = "Temp_" + tCode + "_W" + weekCount + "_" + Utilities.formatDate(new Date(), "GMT+9", "mmss");
            var tempSheet = ss.insertSheet(tempSheetName);
            tempSheets.push(tempSheet);
            currentTeamTempSheets.push(tempSheet);
            
            // 週次データを書き込んで装飾
            writeAndDecorateSheet(tempSheet, weeklyOrders, format, distDateStr);
          });
          
        } else {
          // 月全体で1枚の一時シートを作成（フォーマットB, C）
          var tempSheetName = "Temp_" + tCode + "_Month_" + Utilities.formatDate(new Date(), "GMT+9", "mmss");
          var tempSheet = ss.insertSheet(tempSheetName);
          tempSheets.push(tempSheet);
          currentTeamTempSheets.push(tempSheet);
          
          // 月次データを書き込んで装飾（日付の集約は行わないため、distDateStrはnullを渡す）
          writeAndDecorateSheet(tempSheet, oList, format, null);
        }
        
        if (currentTeamTempSheets.length === 0) {
          continue;
        }
        
        if (outFormat === "SPREADSHEET") {
          // --- スプレッドシートファイルとして新規作成し保存する ---
          var fileName = "パン配布リスト_" + tCode + "_" + targetMonthStr.replace("-", "");
          var newSS = SpreadsheetApp.create(fileName);
          var newSSFile = DriveApp.getFileById(newSS.getId());
          
          // 保存先フォルダに移動
          var folder = DriveApp.getFolderById(folderId);
          folder.addFile(newSSFile);
          try {
            DriveApp.getRootFolder().removeFile(newSSFile);
          } catch(e) {}
          
          // 一時シートをコピー
          currentTeamTempSheets.forEach(function(tempSheet, index) {
            var copiedSheet = tempSheet.copyTo(newSS);
            if (isWeeklySplit) {
              copiedSheet.setName("週_" + (index + 1));
            } else {
              copiedSheet.setName("配布リスト");
            }
          });
          
          // デフォルトで用意される「シート1」を削除
          var defaultSheet = newSS.getSheetByName("シート1") || newSS.getSheetByName("Sheet1");
          if (defaultSheet) {
            newSS.deleteSheet(defaultSheet);
          }
          
          // 共有リンク設定
          newSSFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
          
          generatedPdfs.push({ teamCode: tCode, url: newSS.getUrl(), isSpreadsheet: true });
          
        } else {
          // --- PDFとしてエクスポート ---
          // 既存の通常シートを非表示にする
          var allSheets = ss.getSheets();
          allSheets.forEach(function(s) {
            if (s.getName().indexOf("Temp_") !== 0 && !s.isSheetHidden()) {
              originalVisibleSheets.push(s);
            }
          });
          
          originalVisibleSheets.forEach(function(s) {
            s.hideSheet();
          });
          
          // 他のチームの一時シートを非表示、このチームの一時シートだけを表示
          tempSheets.forEach(function(s) {
            if (currentTeamTempSheets.indexOf(s) === -1) {
              s.hideSheet();
            } else {
              s.showSheet();
            }
          });
          
          var folder = DriveApp.getFolderById(folderId);
          var pdfUrl = "https://docs.google.com/spreadsheets/d/" + ssId + "/export?" + 
              "exportFormat=pdf&format=pdf" + 
              "&size=A4" + 
              "&portrait=true" + 
              "&fitw=true" + 
              "&gridlines=false" + 
              "&printtitle=false&sheetnames=false&fzr=true";
              
          var response = UrlFetchApp.fetch(pdfUrl, {
            headers: {
              'Authorization': 'Bearer ' +  ScriptApp.getOAuthToken(),
            },
            muteHttpExceptions: true
          });
          
          if (response.getResponseCode() === 200) {
            var pdfName = "パン配布リスト_" + tCode + "_" + targetMonthStr.replace("-", "") + ".pdf";
            var blob = response.getBlob().setName(pdfName);
            var file = folder.createFile(blob);
            file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
            
            generatedPdfs.push({ teamCode: tCode, url: file.getUrl(), isSpreadsheet: false });
          } else {
            throw new Error("PDF出力のHTTP通信エラー: " + response.getResponseCode());
          }
        }
        
      } finally {
        originalVisibleSheets.forEach(function(s) {
          try { s.showSheet(); } catch(e){}
        });
        originalVisibleSheets = [];
        
        currentTeamTempSheets.forEach(function(s) {
          try { ss.deleteSheet(s); } catch(e){}
        });
      }
    }
    
    if (generatedPdfs.length === 1) {
      return { success: true, pdfUrl: generatedPdfs[0].url, isSpreadsheet: generatedPdfs[0].isSpreadsheet };
    } else {
      var htmlLinks = "<div style='text-align: left; margin-top: 10px;'>";
      generatedPdfs.forEach(function(item) {
        var label = item.isSpreadsheet ? "スプレッドシートを表示" : "PDFを表示";
        htmlLinks += "<div style='margin-bottom: 8px;'>・" + item.teamCode + "チーム: <a href='" + item.url + "' target='_blank' style='color:#2b4b6f; font-weight:600;'>" + label + "</a></div>";
      });
      htmlLinks += "</div>";
      return { success: true, pdfUrl: "", htmlLinks: htmlLinks };
    }
    
  } catch (e) {
    console.error("generateDistributionListPdf error:", e);
    return { success: false, message: e.toString() };
  }
}

/**
 * データを書き込み、書式設定・セルマージを適用する共通ヘルパー関数
 */
function writeAndDecorateSheet(sheet, ordersList, format, distDateStr) {
  var displayHeaders = [];
  var writeData = [];
  
  if (format === "A" || format === "B") {
    displayHeaders = ['日付', 'カテゴリー', 'UserName', 'ProductName', '個数'];
  } else if (format === "C") {
    displayHeaders = ['日付', 'カテゴリー', 'ProductName', 'UserName', '個数'];
  }
  
  if (format === "A") {
    var aggregateMap = {};
    ordersList.forEach(function(item) {
      var aggKey = item.userId + "_" + item.productName;
      if (!aggregateMap[aggKey]) {
        aggregateMap[aggKey] = {
          date: distDateStr, // 配布日の日付
          category: item.category,
          userName: item.userName,
          kanaName: item.kanaName,
          productName: item.productName,
          quantity: 0
        };
      }
      aggregateMap[aggKey].quantity += item.quantity;
    });
    
    var aggList = Object.keys(aggregateMap).map(function(k) { return aggregateMap[k]; });
    
    aggList.sort(function(a, b) {
      var catA = getCategorySortKey(a.category);
      var catB = getCategorySortKey(b.category);
      if (catA !== catB) return catA - catB;
      
      var nameA = a.kanaName || a.userName;
      var nameB = b.kanaName || b.userName;
      if (nameA !== nameB) return nameA.localeCompare(nameB, 'ja');
      
      return a.productName.localeCompare(b.productName, 'ja');
    });
    
    aggList.forEach(function(item) {
      writeData.push([item.date, item.category, item.userName, item.productName, item.quantity]);
    });
    
  } else if (format === "B") {
    var aggregateMap = {};
    ordersList.forEach(function(item) {
      var aggKey = item.orderDate + "_" + item.userId + "_" + item.productName;
      if (!aggregateMap[aggKey]) {
        aggregateMap[aggKey] = {
          date: item.orderDate,
          category: item.category,
          userName: item.userName,
          kanaName: item.kanaName,
          productName: item.productName,
          quantity: 0
        };
      }
      aggregateMap[aggKey].quantity += item.quantity;
    });
    
    var aggList = Object.keys(aggregateMap).map(function(k) { return aggregateMap[k]; });
    
    aggList.sort(function(a, b) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      
      var catA = getCategorySortKey(a.category);
      var catB = getCategorySortKey(b.category);
      if (catA !== catB) return catA - catB;
      
      var nameA = a.kanaName || a.userName;
      var nameB = b.kanaName || b.userName;
      if (nameA !== nameB) return nameA.localeCompare(nameB, 'ja');
      
      return a.productName.localeCompare(b.productName, 'ja');
    });
    
    aggList.forEach(function(item) {
      writeData.push([item.date, item.category, item.userName, item.productName, item.quantity]);
    });
    
  } else if (format === "C") {
    var aggregateMap = {};
    ordersList.forEach(function(item) {
      var aggKey = item.orderDate + "_" + item.category + "_" + item.productName + "_" + item.userId;
      if (!aggregateMap[aggKey]) {
        aggregateMap[aggKey] = {
          date: item.orderDate,
          category: item.category,
          userName: item.userName,
          kanaName: item.kanaName,
          productName: item.productName,
          quantity: 0
        };
      }
      aggregateMap[aggKey].quantity += item.quantity;
    });
    
    var aggList = Object.keys(aggregateMap).map(function(k) { return aggregateMap[k]; });
    
    aggList.sort(function(a, b) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      
      var catA = getCategorySortKey(a.category);
      var catB = getCategorySortKey(b.category);
      if (catA !== catB) return catA - catB;
      
      if (a.productName !== b.productName) return a.productName.localeCompare(b.productName, 'ja');
      
      var nameA = a.kanaName || a.userName;
      var nameB = b.kanaName || b.userName;
      return nameA.localeCompare(nameB, 'ja');
    });
    
    aggList.forEach(function(item) {
      writeData.push([item.date, item.category, item.productName, item.userName, item.quantity]);
    });
  }
  
  // 書き込み
  sheet.appendRow(displayHeaders);
  if (writeData.length > 0) {
    sheet.getRange(2, 1, writeData.length, displayHeaders.length).setValues(writeData);
  }
  
  var lastRow = sheet.getLastRow();
  
  // --- 装飾 ---
  if (lastRow >= 1) {
    sheet.setFrozenRows(1);
    
    var allRange = sheet.getRange(1, 1, lastRow, displayHeaders.length);
    allRange.setFontFamily("Arial");
    allRange.setFontSize(10);
    allRange.setVerticalAlignment("middle");
    allRange.setWrap(true);
    
    var headerRange = sheet.getRange(1, 1, 1, displayHeaders.length);
    headerRange.setBackground("#2c3e50");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    headerRange.setHorizontalAlignment("center");
    
    if (lastRow >= 2) {
      sheet.getRange(2, 1, lastRow - 1, 2).setHorizontalAlignment("center");
      
      if (format === "A" || format === "B") {
        sheet.getRange(2, 3, lastRow - 1, 1).setHorizontalAlignment("center");
        sheet.getRange(2, 4, lastRow - 1, 1).setHorizontalAlignment("left");
        sheet.getRange(2, 5, lastRow - 1, 1).setHorizontalAlignment("center");
      } else if (format === "C") {
        sheet.getRange(2, 3, lastRow - 1, 1).setHorizontalAlignment("left");
        sheet.getRange(2, 4, lastRow - 1, 1).setHorizontalAlignment("center");
        sheet.getRange(2, 5, lastRow - 1, 1).setHorizontalAlignment("center");
      }
      
      var dataRange = sheet.getRange(2, 1, lastRow - 1, displayHeaders.length);
      dataRange.setBorder(true, true, true, true, true, true, "#cccccc", SpreadsheetApp.BorderStyle.SOLID);
      headerRange.setBorder(true, true, true, true, true, true, "#ffffff", SpreadsheetApp.BorderStyle.SOLID);
      
      // 安全なメモリベースのセル結合（マージ）
      applyMergeRanges(sheet, writeData);
    }
    
    sheet.autoResizeColumns(1, displayHeaders.length);
    for (var c = 1; c <= displayHeaders.length; c++) {
      var currentWidth = sheet.getColumnWidth(c);
      sheet.setColumnWidth(c, currentWidth + 35);
    }
  }
}

/**
 * 学年文字列からソート順数値を抽出するヘルパー関数
 */
function getCategorySortKey(catStr) {
  if (!catStr) return 999;
  var match = String(catStr).replace(/[２-９]/g, function (s) {
    return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
  }).replace(/１/g, "1").match(/\d+/);
  return match ? parseInt(match[0]) : 999;
}

/**
 * メモリベースのセル結合（マージ）実行ヘルパー関数
 */
function applyMergeRanges(sheet, writeData) {
  var lastRow = writeData.length + 1;
  if (lastRow < 2) return;
  
  // A列(日付)のマージ範囲計算
  var aRanges = [];
  var start = 0;
  for (var i = 1; i < writeData.length; i++) {
    if (writeData[i][0] !== writeData[start][0]) {
      if (i - start > 1) {
        aRanges.push({row: start + 2, numRows: i - start});
      }
      start = i;
    }
  }
  if (writeData.length - start > 1) {
    aRanges.push({row: start + 2, numRows: writeData.length - start});
  }
  
  // B列(カテゴリー)のマージ範囲計算 (A列が一致かつB列が一致)
  var bRanges = [];
  start = 0;
  for (var i = 1; i < writeData.length; i++) {
    if (writeData[i][0] !== writeData[start][0] || writeData[i][1] !== writeData[start][1]) {
      if (i - start > 1) {
        bRanges.push({row: start + 2, numRows: i - start});
      }
      start = i;
    }
  }
  if (writeData.length - start > 1) {
    bRanges.push({row: start + 2, numRows: writeData.length - start});
  }
  
  // C列(UserName/ProductName)のマージ範囲計算 (A列, B列が一致かつC列が一致)
  var cRanges = [];
  start = 0;
  for (var i = 1; i < writeData.length; i++) {
    if (writeData[i][0] !== writeData[start][0] || writeData[i][1] !== writeData[start][1] || writeData[i][2] !== writeData[start][2]) {
      if (i - start > 1) {
        cRanges.push({row: start + 2, numRows: i - start});
      }
      start = i;
    }
  }
  if (writeData.length - start > 1) {
    cRanges.push({row: start + 2, numRows: writeData.length - start});
  }
  
  // マージをスプレッドシートに適用
  aRanges.forEach(function(r) {
    sheet.getRange(r.row, 1, r.numRows, 1).merge().setVerticalAlignment("middle").setHorizontalAlignment("center");
  });
  bRanges.forEach(function(r) {
    sheet.getRange(r.row, 2, r.numRows, 1).merge().setVerticalAlignment("middle").setHorizontalAlignment("center");
  });
  cRanges.forEach(function(r) {
    sheet.getRange(r.row, 3, r.numRows, 1).merge().setVerticalAlignment("middle").setHorizontalAlignment("center");
  });
}

/**
 * パン発注リスト作成ダイアログの表示
 */
function showOrderAggregationDialog() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var teams = [];
  var menuSheet = ss.getSheetByName('メニュー設定');
  if (menuSheet) {
    var lastRow = menuSheet.getLastRow();
    if (lastRow >= 2) {
      var maxCol = menuSheet.getLastColumn();
      var headers = menuSheet.getRange(1, 1, 1, maxCol).getValues()[0];
      var teamColIndex = findColIndex(headers, 'チーム記号');
      var teamNameColIndex = findColIndex(headers, 'チーム名');
      if (teamColIndex !== -1) {
        var data = menuSheet.getRange(2, 1, lastRow - 1, maxCol).getValues();
        for (var i = 0; i < data.length; i++) {
          var code = String(data[i][teamColIndex]).trim();
          var name = (teamNameColIndex !== -1) ? String(data[i][teamNameColIndex]).trim() : "";
          if (code) {
            teams.push({ code: code, name: name });
          }
        }
      }
    }
  }
  
  var template = HtmlService.createTemplateFromFile('orderDialog');
  template.teams = teams;
  
  var html = template.evaluate()
      .setTitle('パン発注リスト作成')
      .setWidth(450)
      .setHeight(360);
  
  SpreadsheetApp.getUi().showModalDialog(html, 'パン発注リスト作成');
}

/**
 * パン発注リスト（スプレッドシート）を自動生成するコア関数
 * @param {Object} params - { targetMonth, teamCode }
 */
function generateOrderAggregationSheet(params) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tempSheet = null;
  
  try {
    var ordersSheet = ss.getSheetByName('Orders');
    var usersSheet = ss.getSheetByName('Users');
    var menuSheet = ss.getSheetByName('メニュー設定');
    
    if (!ordersSheet || !usersSheet) {
      return { success: false, message: "OrdersシートまたはUsersシートが見つかりません。" };
    }
    
    // パラメータ取得とパース（YYYY-MM）
    var targetMonthStr = String(params.targetMonth || "").trim(); // 例: "2026-06"
    if (!targetMonthStr || targetMonthStr.indexOf("-") === -1) {
      return { success: false, message: "対象月が正しく指定されていません。" };
    }
    var parts = targetMonthStr.split("-");
    var year = parseInt(parts[0]);
    var month = parseInt(parts[1]);
    
    var targetTeam = String(params.teamCode || "").trim();
    if (!targetTeam) {
      return { success: false, message: "対象チームが指定されていません。" };
    }
    
    // 1. チームの設定から「発注リスト曜日グループ」と「保存先フォルダID」を取得
    var groupSetting = "";
    var folderId = "";
    if (menuSheet) {
      var mLastRow = menuSheet.getLastRow();
      if (mLastRow >= 2) {
        var mHeaders = menuSheet.getRange(1, 1, 1, menuSheet.getLastColumn()).getValues()[0];
        var colMT = findColIndex(mHeaders, 'チーム記号');
        var colMGroup = findColIndex(mHeaders, '発注リスト曜日グループ');
        var colMFolder = findColIndex(mHeaders, '請求書保存先フォルダID');
        
        var menuData = menuSheet.getRange(2, 1, mLastRow - 1, mHeaders.length).getValues();
        for (var j = 0; j < menuData.length; j++) {
          var tCode = String(menuData[j][colMT]).trim();
          if (tCode === targetTeam) {
            groupSetting = colMGroup !== -1 ? String(menuData[j][colMGroup]).trim() : "";
            folderId = colMFolder !== -1 ? String(menuData[j][colMFolder]).trim() : "";
            break;
          }
        }
      }
    }
    
    if (!groupSetting) {
      return { success: false, message: "対象チームの設定に「発注リスト曜日グループ」が登録されていないか、空欄です。" };
    }
    
    // 曜日グループのパース (例: "火水,木金" -> [[2, 3], [4, 5]])
    var WEEKDAY_MAP = { '日': 0, '月': 1, '火': 2, '水': 3, '木': 4, '金': 5, '土': 6 };
    var rawGroups = groupSetting.split(",");
    var parsedGroups = [];
    for (var g = 0; g < rawGroups.length; g++) {
      var rawGroup = rawGroups[g].trim();
      if (!rawGroup) continue;
      var groupDays = [];
      for (var c = 0; c < rawGroup.length; c++) {
        var char = rawGroup.charAt(c);
        if (WEEKDAY_MAP[char] !== undefined) {
          groupDays.push(WEEKDAY_MAP[char]);
        }
      }
      if (groupDays.length > 0) {
        parsedGroups.push(groupDays);
      }
    }
    
    if (parsedGroups.length === 0) {
      return { success: false, message: "「発注リスト曜日グループ」を正しくパースできませんでした。入力例: 火水,木金" };
    }
    
    // 2. 指定月内の該当曜日を週ごとに算出
    function getMondayOfDate(d) {
      var day = d.getDay();
      var diff = d.getDate() - (day === 0 ? 6 : day - 1);
      var mon = new Date(d.getFullYear(), d.getMonth(), diff);
      var y = mon.getFullYear();
      var m = ("0" + (mon.getMonth() + 1)).slice(-2);
      var dd = ("0" + mon.getDate()).slice(-2);
      return y + "-" + m + "-" + dd;
    }
    
    var weeks = {};
    var tempDate = new Date(year, month - 1, 1);
    var daysInMonth = [];
    while (tempDate.getMonth() === month - 1) {
      daysInMonth.push(new Date(tempDate));
      tempDate.setDate(tempDate.getDate() + 1);
    }
    
    daysInMonth.forEach(function(d) {
      var day = d.getDay();
      for (var gIdx = 0; gIdx < parsedGroups.length; gIdx++) {
        var groupDays = parsedGroups[gIdx];
        if (groupDays.indexOf(day) !== -1) {
          var mondayStr = getMondayOfDate(d);
          if (!weeks[mondayStr]) {
            var emptyGroups = [];
            for (var i = 0; i < parsedGroups.length; i++) {
              emptyGroups.push([]);
            }
            weeks[mondayStr] = { mondayStr: mondayStr, groups: emptyGroups };
          }
          weeks[mondayStr].groups[gIdx].push(d);
          break;
        }
      }
    });
    
    var sortedWeeks = Object.keys(weeks).sort().map(function(key) {
      return weeks[key];
    });
    
    // 列構成の定義
    var columns = [];
    sortedWeeks.forEach(function(week) {
      week.groups.forEach(function(groupDates, gIdx) {
        if (groupDates.length === 0) return;
        
        groupDates.sort(function(a, b) { return a.getTime() - b.getTime(); });
        
        var startCol = columns.length + 2; // A列(1)の後ろから始まるため + 2
        groupDates.forEach(function(d) {
          var label = d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
          columns.push({ type: "date", dateStr: label, label: label });
        });
        var endCol = columns.length + 1;
        
        columns.push({ type: "sum", label: "合計", startColIdx: startCol, endColIdx: endCol });
      });
    });
    
    if (columns.length === 0) {
      return { success: false, message: "指定された曜日ペアに該当する日付が今月内に見つかりません。" };
    }
    
    // 3. 対象チームのユーザーリストの抽出
    var uLastRow = usersSheet.getLastRow();
    if (uLastRow < 2) {
      return { success: false, message: "Usersシートにデータがありません。" };
    }
    var uHeaders = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
    var colUserId = findColIndex(uHeaders, 'UserID');
    var colName = findColIndex(uHeaders, 'Name');
    var colTeamCode = findColIndex(uHeaders, 'チーム記号');
    
    var usersData = usersSheet.getRange(2, 1, uLastRow - 1, uHeaders.length).getValues();
    var targetUserIds = {};
    for (var i = 0; i < usersData.length; i++) {
      var uTeam = colTeamCode !== -1 ? String(usersData[i][colTeamCode]).trim() : "";
      if (uTeam === targetTeam) {
        var uid = String(usersData[i][colUserId]).trim();
        var uname = String(usersData[i][colName]).trim();
        if (uid) targetUserIds[uid] = true;
        if (uname) targetUserIds[uname] = true;
      }
    }
    
    // 4. 注文データの抽出と集計
    var oLastRow = ordersSheet.getLastRow();
    if (oLastRow < 2) {
      return { success: false, message: "Ordersシートに注文データがありません。" };
    }
    var oHeaders = ordersSheet.getRange(1, 1, 1, ordersSheet.getLastColumn()).getValues()[0];
    var colOUserId = findColIndex(oHeaders, 'UserID');
    var colOUserName = findColIndex(oHeaders, 'UserName');
    var colOOrderDate = findColIndex(oHeaders, 'OrderDate');
    var colOProductName = findColIndex(oHeaders, 'ProductName');
    var colOQuantity = findColIndex(oHeaders, 'Quantity');
    
    var ordersData = ordersSheet.getRange(2, 1, oLastRow - 1, oHeaders.length).getValues();
    var productSet = {};
    var orderMap = {};
    
    for (var k = 0; k < ordersData.length; k++) {
      var oUid = String(ordersData[k][colOUserId]).trim();
      var oUname = String(ordersData[k][colOUserName]).trim();
      if (!targetUserIds[oUid] && !targetUserIds[oUname]) continue;
      
      var oDateStr = normalizeDateStringForGAS(ordersData[k][colOOrderDate]);
      var dateParts = oDateStr.split("/");
      if (dateParts.length < 3) continue;
      var oYear = parseInt(dateParts[0]);
      var oMonth = parseInt(dateParts[1]);
      if (oYear !== year || oMonth !== month) continue;
      
      var pName = String(ordersData[k][colOProductName]).trim();
      var qty = parseInt(ordersData[k][colOQuantity]);
      if (isNaN(qty) || qty <= 0) continue;
      
      productSet[pName] = true;
      if (!orderMap[pName]) {
        orderMap[pName] = {};
      }
      var cleanDateStr = oYear + "/" + oMonth + "/" + parseInt(dateParts[2]);
      if (!orderMap[pName][cleanDateStr]) {
        orderMap[pName][cleanDateStr] = 0;
      }
      orderMap[pName][cleanDateStr] += qty;
    }
    
    var productList = Object.keys(productSet).sort();
    if (productList.length === 0) {
      return { success: false, message: "対象チームの注文データが今月内に見つかりません。" };
    }
    
    // 5. データ配列の作成
    var rowCount = productList.length + 2;
    var colCount = columns.length + 1;
    var values = [];
    
    var headerRow = ["ProductName"];
    columns.forEach(function(col) {
      headerRow.push(col.label);
    });
    values.push(headerRow);
    
    productList.forEach(function(pName, pIdx) {
      var rowIdx = pIdx + 2;
      var row = [pName];
      columns.forEach(function(col) {
        if (col.type === "date") {
          var qty = orderMap[pName][col.dateStr] || "";
          row.push(qty);
        } else if (col.type === "sum") {
          var formula = "=SUM(" + getColLetter(col.startColIdx) + rowIdx + ":" + getColLetter(col.endColIdx) + rowIdx + ")";
          row.push(formula);
        }
      });
      values.push(row);
    });
    
    var totalRow = ["総計"];
    columns.forEach(function(col, cIdx) {
      var colLetter = getColLetter(cIdx + 2);
      var formula = "=SUM(" + colLetter + "2:" + colLetter + (productList.length + 1) + ")";
      totalRow.push(formula);
    });
    values.push(totalRow);
    
    // 6. 一時シートへの書き込みと装飾
    tempSheet = ss.insertSheet("temp_order_sheet");
    var range = tempSheet.getRange(1, 1, rowCount, colCount);
    range.setValues(values);
    
    // 全体装飾
    var allRange = tempSheet.getRange(1, 1, rowCount, colCount);
    allRange.setFontFamily("Inter");
    allRange.setFontSize(10);
    allRange.setBorder(true, true, true, true, true, true, "#e2e8f0", SpreadsheetApp.BorderStyle.SOLID);
    
    // ヘッダー行装飾
    var headerRange = tempSheet.getRange(1, 1, 1, colCount);
    headerRange.setFontWeight("bold");
    headerRange.setBackgroundColor("#f1f5f9");
    headerRange.setHorizontalAlignment("center");
    headerRange.setVerticalAlignment("middle");
    
    // データセル
    var dataRange = tempSheet.getRange(2, 2, rowCount - 1, colCount - 1);
    dataRange.setHorizontalAlignment("right");
    
    var nameRange = tempSheet.getRange(2, 1, rowCount - 1, 1);
    nameRange.setHorizontalAlignment("left");
    nameRange.setFontWeight("bold");
    
    // 合計列装飾
    columns.forEach(function(col, cIdx) {
      if (col.type === "sum") {
        var colNum = cIdx + 2;
        var sumColRange = tempSheet.getRange(1, colNum, rowCount, 1);
        sumColRange.setBackgroundColor("#fce5cd"); // 薄いオレンジ
        sumColRange.setFontWeight("bold");
      }
    });
    
    // 総計行装飾
    var totalRange = tempSheet.getRange(rowCount, 1, 1, colCount);
    totalRange.setFontWeight("bold");
    totalRange.setBackgroundColor("#f8fafc");
    totalRange.setBorder(true, null, true, null, null, null, "#1e293b", SpreadsheetApp.BorderStyle.DOUBLE);
    
    // 列幅調整
    tempSheet.autoResizeColumn(1);
    var currentWidth = tempSheet.getColumnWidth(1);
    tempSheet.setColumnWidth(1, Math.max(currentWidth + 20, 150));
    for (var c = 2; c <= colCount; c++) {
      tempSheet.setColumnWidth(c, 85);
    }
    
    // 7. 新規スプレッドシートへのコピーと保存先への移動
    var fileName = "パン発注リスト_" + targetTeam + "_" + targetMonthStr.replace("-", "");
    var newSS = SpreadsheetApp.create(fileName);
    var copiedSheet = tempSheet.copyTo(newSS);
    
    var sheets = newSS.getSheets();
    sheets.forEach(function(sh) {
      if (sh.getName() !== copiedSheet.getName()) {
        newSS.deleteSheet(sh);
      }
    });
    copiedSheet.setName("発注リスト_" + year + "年" + month + "月");
    copiedSheet.setHiddenGridlines(false);
    
    if (folderId) {
      try {
        var file = DriveApp.getFileById(newSS.getId());
        var folder = DriveApp.getFolderById(folderId);
        folder.addFile(file);
        DriveApp.getRootFolder().removeFile(file);
      } catch (err) {
        console.error("フォルダ移動エラー: " + err.message);
      }
    }
    
    try {
      var file = DriveApp.getFileById(newSS.getId());
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (err) {
      console.error("共有設定エラー: " + err.message);
    }
    
    return { success: true, sheetUrl: newSS.getUrl() };
    
  } catch (error) {
    return { success: false, message: error.message };
  } finally {
    if (tempSheet) {
      try {
        ss.deleteSheet(tempSheet);
      } catch (e) {
        console.error("一時シート削除エラー: " + e.message);
      }
    }
  }
}

/**
 * 列インデックスをアルファベット表記に変換するヘルパー関数
 */
function getColLetter(colNum) {
  var temp, letter = '';
  while (colNum > 0) {
    temp = (colNum - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    colNum = (colNum - temp - 1) / 26;
  }
  return letter;
}


/**
 * 一括カード決済の予約（タイマー実行）をセットする
 */
/**
 * 一括カード決済の予約（タイマー実行）をセットする（マルチ予約対応）
 */
function scheduleStripePayments() {
    var ui = SpreadsheetApp.getUi();
    
    // 1. チーム記号の入力
    var teamPrompt = ui.prompt('カード決済予約 - チーム選択', 
        '決済予約をセットするチーム記号（A や B など）を入力してください。\n空欄のまま「OK」を押すと、全チームを対象にします。', 
        ui.ButtonSet.OK_CANCEL);
    if (teamPrompt.getSelectedButton() !== ui.Button.OK) return;
    var team = teamPrompt.getResponseText().trim();

    // 2. 実行日時の入力 (デフォルトで翌朝9:00を提示)
    var tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    var defaultTimeStr = tomorrow.getFullYear() + "/" + 
                         ("0" + (tomorrow.getMonth() + 1)).slice(-2) + "/" + 
                         ("0" + tomorrow.getDate()).slice(-2) + " 09:00";

    var timePrompt = ui.prompt('カード決済予約 - 実行時間', 
        '決済を自動実行する日時を以下の形式で入力してください。\n例: ' + defaultTimeStr, 
        ui.ButtonSet.OK_CANCEL);
    if (timePrompt.getSelectedButton() !== ui.Button.OK) return;
    var timeStr = timePrompt.getResponseText().trim();

    // 日時文字列のバリデーション
    var targetDate = new Date(timeStr);
    if (isNaN(targetDate.getTime())) {
        ui.alert('エラー', '日時の形式が正しくありません。入力例の形式で再設定してください。', ui.ButtonSet.OK);
        return;
    }

    if (targetDate <= new Date()) {
        ui.alert('エラー', '予約日時は現在時刻より未来の時間を設定してください。', ui.ButtonSet.OK);
        return;
    }

    // タイムベースのワンショットトリガーを作成（既存の予約は保持）
    var trigger = ScriptApp.newTrigger('runScheduledStripePayments')
        .timeBased()
        .at(targetDate)
        .create();

    var props = PropertiesService.getScriptProperties();
    var listJson = props.getProperty('STRIPE_SCHED_LIST');
    var list = [];
    if (listJson) {
        try { list = JSON.parse(listJson); } catch (err) {}
    }
    list.push({
        triggerId: trigger.getUniqueId(),
        time: timeStr,
        team: team
    });
    props.setProperty('STRIPE_SCHED_LIST', JSON.stringify(list));

    var targetMsg = team ? '【チーム: ' + team + '】' : '【全チーム対象】';
    ui.alert('予約完了', 
        '一括カード決済の自動実行予約を追加しました。\n\n' +
        '■ 実行日時: ' + timeStr + '\n' +
        '■ 決済対象: ' + targetMsg + '\n\n' +
        '※【6-4】現在の決済・送信予約を確認する メニューから全予約の確認が可能です。', 
        ui.ButtonSet.OK);
}

/**
 * 予約時間になるとシステムから自動起動される関数（マルチ予約対応）
 */
function runScheduledStripePayments(e) {
    var props = PropertiesService.getScriptProperties();
    var triggerUid = (e && e.triggerUid) ? e.triggerUid : null;
    var targetTeam = "";
    
    var listJson = props.getProperty('STRIPE_SCHED_LIST');
    var list = [];
    if (listJson) {
        try { list = JSON.parse(listJson); } catch (err) {}
    }
    
    var matchedIndex = -1;
    if (triggerUid && list.length > 0) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].triggerId === triggerUid) {
                targetTeam = list[i].team || "";
                matchedIndex = i;
                break;
            }
        }
    } else {
        targetTeam = props.getProperty('STRIPE_SCHED_TEAM') || "";
    }
    
    console.log('[Stripe予約実行] 自動決済を開始します。対象チーム: ' + (targetTeam || '全チーム'));
    
    try {
        executeStripeBatchPayments(targetTeam || "");
        console.log('[Stripe予約実行] 自動決済が正常に終了しました。');
    } catch (err) {
        console.error('[Stripe予約実行] エラーが発生しました: ' + err.toString());
    } finally {
        // トリガーの削除とリストからのクリーンアップ
        if (triggerUid) {
            var triggers = ScriptApp.getProjectTriggers();
            for (var t = 0; t < triggers.length; t++) {
                if (triggers[t].getUniqueId() === triggerUid) {
                    ScriptApp.deleteTrigger(triggers[t]);
                    break;
                }
            }
        }
        if (matchedIndex !== -1) {
            list.splice(matchedIndex, 1);
            if (list.length > 0) {
                props.setProperty('STRIPE_SCHED_LIST', JSON.stringify(list));
            } else {
                props.deleteProperty('STRIPE_SCHED_LIST');
            }
        }
        props.deleteProperty('STRIPE_SCHED_TEAM');
        props.deleteProperty('STRIPE_SCHED_TIME');
        props.deleteProperty('STRIPE_SCHED_TRIGGER_ID');
    }
}

/**
 * セットされている一括カード決済の予約を全件取り消す
 */
function cancelScheduledStripePayments(isSilent) {
    var triggers = ScriptApp.getProjectTriggers();
    var count = 0;
    for (var i = 0; i < triggers.length; i++) {
        if (triggers[i].getHandlerFunction() === 'runScheduledStripePayments') {
            ScriptApp.deleteTrigger(triggers[i]);
            count++;
        }
    }

    var props = PropertiesService.getScriptProperties();
    props.deleteProperty('STRIPE_SCHED_LIST');
    props.deleteProperty('STRIPE_SCHED_TEAM');
    props.deleteProperty('STRIPE_SCHED_TIME');
    props.deleteProperty('STRIPE_SCHED_TRIGGER_ID');

    if (!isSilent) {
        SpreadsheetApp.getUi().alert('予約取消完了', count + '件のカード決済自動予約を取り消しました。', SpreadsheetApp.getUi().ButtonSet.OK);
    }
}


/**
 * 【9】個別お知らせメッセージを送信（メッセージテンプレートの「FREE」を自動読込）
 */
function sendFreeMessage() {
    var ui = SpreadsheetApp.getUi();
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    
    // 1. Usersシートから送信対象者を抽出
    var usersSheet = spreadsheet.getSheetByName("Users");
    if (!usersSheet) {
        ui.alert('エラー', 'Usersシートが見つかりません。', ui.ButtonSet.OK);
        return;
    }
    
    var lastRow = usersSheet.getLastRow();
    if (lastRow < 2) {
        ui.alert('データがありません。');
        return;
    }
    
    var maxCol = usersSheet.getLastColumn();
    var headers = usersSheet.getRange(1, 1, 1, maxCol).getValues()[0];
    var data = usersSheet.getRange(2, 1, lastRow - 1, maxCol).getValues();
    
    var colLineId = findColIndex(headers, 'LINE_ID');
    if (colLineId === -1) colLineId = findColIndex(headers, 'LINE ID');
    var colName = findColIndex(headers, 'Name');
    var colTeamCode = findColIndex(headers, 'チーム記号');
    var colTeamName = findColIndex(headers, 'チーム名');
    var colPeriod = findColIndex(headers, '時期');
    
    // 「個別送信対象」列を探す（U列付近）
    var colSelect = findColIndex(headers, '個別送信対象');
    if (colSelect === -1) {
        ui.alert('エラー', 'Usersシートに「個別送信対象」列が見つかりません。列名を確認してください。', ui.ButtonSet.OK);
        return;
    }
    
    // チェックが入っているユーザーを抽出
    var targets = [];
    for (var i = 0; i < data.length; i++) {
        var isChecked = data[i][colSelect];
        // TRUE またはチェックボックスのチェックが入っている状態
        if (isChecked === true || isChecked === "TRUE" || isChecked === "✅") {
            targets.push({
                rowIdx: i + 2, // スプレッドシート上の行番号 (1-indexed, ヘッダー除外で+2)
                lineId: String(data[i][colLineId] || "").trim(),
                name: String(data[i][colName] || "").trim(),
                teamCode: String(data[i][colTeamCode] || "").trim(),
                teamName: String(data[i][colTeamName] || "").trim(),
                period: String(data[i][colPeriod] || "").trim()
            });
        }
    }
    
    if (targets.length === 0) {
        ui.alert('通知', '送信対象者がいません。Usersシートの「個別送信対象」列にチェックを入れてから実行してください。', ui.ButtonSet.OK);
        return;
    }
    
    // 2. メッセージテンプレートシートから「FREE」の文章を取得
    var templateSheet = spreadsheet.getSheetByName("メッセージテンプレート");
    var freeMessageTemplate = "";
    if (templateSheet) {
        var tData = templateSheet.getDataRange().getValues();
        var tHeaders = tData[0];
        var colTCode = findColIndex(tHeaders, 'チーム記号');
        var colMsg = findColIndex(tHeaders, '案内メッセージ');
        
        if (colTCode !== -1 && colMsg !== -1) {
            for (var j = 1; j < tData.length; j++) {
                var code = String(tData[j][colTCode] || "").trim().toUpperCase();
                if (code === "FREE") {
                    freeMessageTemplate = String(tData[j][colMsg] || "").trim();
                    break;
                }
            }
        }
    }
    
    var messageToSend = "";
    // FREEテンプレートがある場合、確認画面を表示
    if (freeMessageTemplate) {
        var confirmMsg = '「メッセージテンプレート」の【FREE】に登録されている以下の文章を、チェックが入っている ' + targets.length + ' 名に送信します。よろしいですか？\n\n' +
                         '--------------------------------------------------\n' +
                         freeMessageTemplate + '\n' +
                         '--------------------------------------------------';
        var response = ui.alert('送信メッセージの確認', confirmMsg, ui.ButtonSet.YES_NO);
        if (response !== ui.Button.YES) return;
        messageToSend = freeMessageTemplate;
    } else {
        // FREEテンプレートがない場合は、その場で手入力を求める (フォールバック)
        var promptRes = ui.prompt('お知らせメッセージ送信（FREE未設定）', 
            'メッセージテンプレートの【FREE】が空欄です。代わりに送信したいメッセージ内容を以下に入力してください。', 
            ui.ButtonSet.OK_CANCEL);
        if (promptRes.getSelectedButton() !== ui.Button.OK) return;
        messageToSend = promptRes.getResponseText().trim();
    }
    
    if (!messageToSend) {
        ui.alert('エラー', '送信するメッセージが空欄のため、処理を中止しました。', ui.ButtonSet.OK);
        return;
    }
    
    // LINEのチャンネルアクセストークン取得
    var channelToken = PropertiesService.getScriptProperties().getProperty('CHANNEL_ACCESS_TOKEN');
    if (!channelToken) {
        ui.alert('エラー', 'チャンネルアクセストークンが設定されていません。', ui.ButtonSet.OK);
        return;
    }
    
    // 3. メッセージ送信処理
    var sendCount = 0;
    var errorCount = 0;
    var pushUrl = "https://api.line.me/v2/bot/message/push";
    
    for (var k = 0; k < targets.length; k++) {
        var target = targets[k];
        if (!target.lineId || target.lineId.indexOf("U") !== 0) {
            errorCount++;
            continue;
        }
        
        // 個人に合わせたプレースホルダー置換
        var periodStr = target.period;
        if (periodStr && !periodStr.endsWith("分") && !periodStr.endsWith("月分")) {
            periodStr = periodStr + "月分";
        }
        var customizedText = messageToSend
            .replace(/{Name}/g, target.name)
            .replace(/{TeamName}/g, target.teamName)
            .replace(/{Period}/g, periodStr || "当月分")
            .replace(/{PeriodStr}/g, periodStr || "当月分");
            
        var payload = {
            to: target.lineId,
            messages: [{
                type: "text",
                text: customizedText
            }]
        };
        
        var options = {
            method: "post",
            headers: { "Authorization": "Bearer " + channelToken },
            contentType: "application/json",
            payload: JSON.stringify(payload),
            muteHttpExceptions: true
        };
        
        var res = UrlFetchApp.fetch(pushUrl, options);
        if (res.getResponseCode() === 200) {
            sendCount++;
            // 送信完了後、シートのチェックボックスをクリア (false) する
            usersSheet.getRange(target.rowIdx, colSelect + 1).setValue(false);
        } else {
            errorCount++;
            console.error("LINE送信失敗 (行 " + target.rowIdx + "): " + res.getContentText());
        }
        Utilities.sleep(100); // 連続送信用の短い待機
    }
    
    var resultMsg = sendCount + " 件のメッセージ送信が完了しました！";
    if (errorCount > 0) {
        resultMsg += "\n（内、" + errorCount + " 件は宛先不明などの原因で送信できませんでした）";
    }
    ui.alert('送信完了', resultMsg, ui.ButtonSet.OK);
}


/**
 * 現在のカード決済予約およびLINE送信予約の状況を確認する（マルチ表示対応）
 */
function checkScheduledStatus() {
    var ui = SpreadsheetApp.getUi();
    var props = PropertiesService.getScriptProperties();
    
    var msg = "【現在の自動実行の予約状況】\n\n";
    
    // 1. LINE送信予約
    var billingListJson = props.getProperty('BILLING_SCHED_LIST');
    var billingList = [];
    if (billingListJson) {
        try { billingList = JSON.parse(billingListJson); } catch (e) {}
    }
    // 旧形式補換
    if (billingList.length === 0 && props.getProperty('SCHEDULED_SEND_TIME')) {
        billingList.push({
            time: props.getProperty('SCHEDULED_SEND_TIME'),
            team: props.getProperty('SCHEDULED_SEND_TEAM') || ""
        });
    }
    
    if (billingList.length > 0) {
        msg += "💬 LINE請求送信の予約 (" + billingList.length + "件):\n";
        for (var b = 0; b < billingList.length; b++) {
            var bTarget = billingList[b].team ? "チーム: " + billingList[b].team : "全チーム対象";
            msg += "　 " + (b + 1) + ". " + billingList[b].time + " (" + bTarget + ")\n";
        }
        msg += "\n";
    } else {
        msg += "💬 LINE請求送信の予約:\n　・なし\n\n";
    }
    
    // 2. カード決済予約
    var stripeListJson = props.getProperty('STRIPE_SCHED_LIST');
    var stripeList = [];
    if (stripeListJson) {
        try { stripeList = JSON.parse(stripeListJson); } catch (e) {}
    }
    // 旧形式補換
    if (stripeList.length === 0 && props.getProperty('STRIPE_SCHED_TIME')) {
        stripeList.push({
            time: props.getProperty('STRIPE_SCHED_TIME'),
            team: props.getProperty('STRIPE_SCHED_TEAM') || ""
        });
    }
    
    if (stripeList.length > 0) {
        msg += "💳 一括カード決済の予約 (" + stripeList.length + "件):\n";
        for (var s = 0; s < stripeList.length; s++) {
            var sTarget = stripeList[s].team ? "チーム: " + stripeList[s].team : "全チーム対象";
            msg += "　 " + (s + 1) + ". " + stripeList[s].time + " (" + sTarget + ")\n";
        }
        msg += "\n";
    } else {
        msg += "💳 一括カード決済の予約:\n　・なし\n\n";
    }
    
    ui.alert('予約状況確認', msg, ui.ButtonSet.OK);
}
