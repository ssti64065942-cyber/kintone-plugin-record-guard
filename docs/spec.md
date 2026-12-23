# レコード入力・表示制御プラグイン 仕様書

## 1. 概要
- **プラグイン名**: レコード入力・表示制御プラグイン
- **バージョン**: `1.0.1`
- **依存関係**: なし（純粋な HTML / CSS / JavaScript）
- **統合元プラグイン**:
  - `二重入力チェックプラグイン`（ID: `lihdolbnnblcihcpdiiinkhbkcmkockp`）
  - `フィールドロックプラグイン`（ID: `cgmopmhkonadcjmoeipcabamoiloifki`）
  - `関連レコード合計表示プラグイン`（ID: `kpeakjdollmlgpgidlpgniakfpgomcoa`）

## 2. イベント処理フロー

1. **`app.record.create.show` / `app.record.edit.show`（同期 return）**
   - フィールドロック有効かつ非管理者の場合、対象フィールドの初期値を退避し、DOM読み取り専用化・赤ラベルハイライト・注釈を適用。
   - 二重入力チェック＋強制重複チェック有効時、バックグラウンドで同日付×同物件の既存レコードを検索し、重複があればヘッダーに警告バナー（登録済みレコードリンク付き）を表示。
2. **`app.record.create.change.<日付/物件>` / `app.record.edit.change.<日付/物件>`（同期 return）**
   - リアルタイム重複警告バナーを更新。
3. **`app.record.create.submit` / `app.record.edit.submit`（非同期・順序保証）**
   - Step 1: フィールドロック違反チェック（非管理者がロック項目を変更していれば即ブロック）
   - Step 2: 二重入力チェック（空値補完 → 除外条件 → 変更禁止/詳細重複/強制重複）
4. **`app.record.detail.show`**
   - 関連レコード一覧の定義（関連先アプリ・キー条件・`filterCond`）から REST API（`$id > lastRecordId` 方式）で全件集計し、関連先フィールド定義の単位（`unit` / `unitPosition`）で整形した合計行を末尾に追加（API失敗時はDOM集計にフォールバック）。
