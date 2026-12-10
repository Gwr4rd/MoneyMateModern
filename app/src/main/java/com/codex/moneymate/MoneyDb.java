package com.codex.moneymate;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.time.LocalDate;

public final class MoneyDb extends SQLiteOpenHelper {
    static final String DB_NAME = "moneymate.sqlite";
    private static final int VERSION = 10;
    private static final String MOVEMENT_COLUMNS = "id,date,time,account,category,kind,amount,note,description,transfer_ref,sync_id";
    private static final String ACCOUNT_COLUMNS = "id,name,balance,currency,type,description,include_total,hidden";
    static final String ADJUSTMENT = "Ajuste de conciliación";
    private final String databaseName;

    MoneyDb(Context context) {
        this(context, DB_NAME);
    }

    MoneyDb(Context context, String databaseName) {
        super(context, databaseName, null, VERSION);
        this.databaseName = databaseName;
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE accounts(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, balance REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', type TEXT NOT NULL DEFAULT 'Cuentas de Banco', description TEXT, include_total INTEGER NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE TABLE account_types(name TEXT PRIMARY KEY COLLATE NOCASE)");
        db.execSQL("CREATE TABLE categories(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#0E8F70')");
        db.execSQL("CREATE TABLE transactions(id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, time TEXT NOT NULL DEFAULT '00:00', account TEXT NOT NULL, category TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, note TEXT, description TEXT, transfer_ref TEXT, sync_id TEXT)");
        db.execSQL("CREATE TABLE budgets(id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, month TEXT NOT NULL, amount REAL NOT NULL)");
        seed(db);
        createLedgerFeatures(db);
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            try {
                db.execSQL("ALTER TABLE transactions ADD COLUMN time TEXT NOT NULL DEFAULT '00:00'");
            } catch (Exception ignored) {
            }
            try {
                db.execSQL("ALTER TABLE transactions ADD COLUMN description TEXT");
            } catch (Exception ignored) {
            }
        }
        if (oldVersion < 3) {
            addColumn(db, "accounts", "type TEXT NOT NULL DEFAULT 'Cuentas de Banco'");
            addColumn(db, "accounts", "description TEXT");
            addColumn(db, "accounts", "include_total INTEGER NOT NULL DEFAULT 1");
            addColumn(db, "accounts", "hidden INTEGER NOT NULL DEFAULT 0");
        }
        if (oldVersion < 5) {
            normalizeAccountGroups(db);
        }
        if (oldVersion < 6) {
            addColumn(db, "transactions", "transfer_ref TEXT");
            backfillTransferRefs(db);
        }
        if (oldVersion < 8) {
            ensureAccountTypes(db);
        }
        if (oldVersion < 9) {
            addColumn(db, "transactions", "sync_id TEXT");
            db.execSQL("UPDATE transactions SET sync_id=lower(hex(randomblob(16))) WHERE sync_id IS NULL");
        }
        if (oldVersion < 10) createLedgerFeatures(db);
    }

    private void createLedgerFeatures(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE trashed_transactions AS SELECT " + MOVEMENT_COLUMNS + ",CAST(NULL AS TEXT) AS batch FROM transactions WHERE 0");
        db.execSQL("CREATE TABLE trashed_accounts AS SELECT " + ACCOUNT_COLUMNS + " FROM accounts WHERE 0");
        db.execSQL("CREATE TABLE recurring(id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL, first_date TEXT NOT NULL, frequency TEXT NOT NULL, occurrence INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE INDEX transactions_date_order ON transactions(date DESC,time DESC,id DESC)");
        db.execSQL("CREATE INDEX transactions_account_date ON transactions(account,date)");
        db.execSQL("CREATE INDEX transactions_transfer_ref ON transactions(transfer_ref)");
        db.execSQL("CREATE INDEX accounts_name ON accounts(name)");
    }

    void seed(SQLiteDatabase db) {
        seedAccountTypes(db);
        db.execSQL("INSERT INTO accounts(name,balance,currency,type,description,include_total,hidden) VALUES('Efectivo',0,'USD','Efectivo','',1,0),('Cuenta',0,'USD','Cuentas de Banco','',1,0)");
        db.execSQL("INSERT INTO categories(name,kind,color) VALUES('Comida','expense','#D94A4A'),('Transporte','expense','#DB8A35'),('Hogar','expense','#4067B2'),('Salario','income','#168A5A')");
    }

    Summary summary() {
        return summary(null);
    }

    Summary summary(String month) {
        String start = month == null ? null : month + "-01";
        String end = month == null ? null : month + "-31";
        return summaryBetween(start, end);
    }

    Summary summaryBetween(String startDate, String endDate) {
        SQLiteDatabase db = getReadableDatabase();
        double income = sumBetween(db, "income", startDate, endDate);
        double expense = sumBetween(db, "expense", startDate, endDate);
        int count = transactionsForDisplay(startDate, endDate).size();
        return new Summary(income, expense, income - expense, count);
    }

    String latestMonth() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT substr(date,1,7) FROM transactions ORDER BY date DESC,time DESC,id DESC LIMIT 1", null)) {
            return c.moveToFirst() ? c.getString(0) : new java.text.SimpleDateFormat("yyyy-MM", java.util.Locale.US).format(new java.util.Date());
        }
    }

    String latestDate() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT date FROM transactions ORDER BY date DESC,time DESC,id DESC LIMIT 1", null)) {
            return c.moveToFirst() ? c.getString(0) : new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
        }
    }

    List<String> accounts() {
        return accounts(false);
    }

    List<String> accounts(boolean includeHidden) {
        if (includeHidden) {
            return strings("SELECT name FROM accounts ORDER BY CASE WHEN COALESCE(type,'')='Efectivo' THEN 0 ELSE 1 END,name", "name");
        }
        return strings("SELECT name FROM accounts WHERE COALESCE(hidden,0)=0 ORDER BY CASE WHEN COALESCE(type,'')='Efectivo' THEN 0 ELSE 1 END,name", "name");
    }

    List<AccountOption> accountOptions() {
        SQLiteDatabase db = getReadableDatabase();
        List<AccountOption> out = new ArrayList<>();
        try (Cursor c = db.rawQuery("SELECT id,name,currency,COALESCE(type,'Cuentas de Banco'),COALESCE(balance,0),COALESCE(description,''),COALESCE(include_total,1),COALESCE(hidden,0) FROM accounts ORDER BY CASE WHEN COALESCE(type,'')='Efectivo' THEN 0 ELSE 1 END,type,name", null)) {
            while (c.moveToNext()) out.add(new AccountOption(c.getLong(0), c.getString(1), c.getString(2), c.getDouble(4), c.getString(3), c.getString(5), c.getInt(6) == 1, c.getInt(7) == 1));
        }
        return out;
    }

    List<String> accountTypes() {
        ensureAccountTypes(getWritableDatabase());
        return strings("SELECT name FROM account_types ORDER BY CASE WHEN name='Efectivo' THEN 0 WHEN name='Cuentas de Banco' THEN 1 ELSE 2 END,name COLLATE NOCASE", "name");
    }

    void addAccountType(String name) {
        String clean = cleanAccountType(name);
        if (clean.isEmpty()) return;
        getWritableDatabase().execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{clean});
    }

    void updateAccountType(String oldName, String newName) {
        String clean = cleanAccountType(newName);
        if (clean.isEmpty() || oldName.equals(clean)) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{clean});
            db.execSQL("UPDATE accounts SET type=? WHERE type=?", new Object[]{clean, oldName});
            db.delete("account_types", "name=?", new String[]{oldName});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    boolean deleteAccountType(String name) {
        if ("Efectivo".equalsIgnoreCase(name) || "Cuentas de Banco".equalsIgnoreCase(name)) return false;
        SQLiteDatabase db = getWritableDatabase();
        try (Cursor c = db.rawQuery("SELECT 1 FROM accounts WHERE type=? LIMIT 1", new String[]{name})) {
            if (c.moveToFirst()) return false;
        }
        db.delete("account_types", "name=?", new String[]{name});
        return true;
    }

    String primaryCurrency() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT currency FROM accounts GROUP BY currency ORDER BY COUNT(*) DESC LIMIT 1", null)) {
            return c.moveToFirst() ? c.getString(0) : "USD";
        }
    }

    List<String> categories(String kind) {
        SQLiteDatabase db = getReadableDatabase();
        List<String> out = new ArrayList<>();
        try (Cursor c = db.rawQuery("SELECT name FROM categories WHERE kind=? ORDER BY name", new String[]{kind})) {
            while (c.moveToNext()) out.add(c.getString(0));
        }
        return out;
    }

    List<CategoryOption> categoryOptions(String kind) {
        SQLiteDatabase db = getReadableDatabase();
        List<CategoryOption> out = new ArrayList<>();
        try (Cursor c = db.rawQuery("SELECT id,name,kind FROM categories WHERE kind=? ORDER BY name", new String[]{kind})) {
            while (c.moveToNext()) out.add(new CategoryOption(c.getLong(0), c.getString(1), c.getString(2)));
        }
        return out;
    }

    List<Row> transactions() {
        return transactions(null);
    }

    List<Row> transactions(String month) {
        String start = month == null ? null : month + "-01";
        String end = month == null ? null : month + "-31";
        return rawTransactions(start, end, 500);
    }

    List<Row> transactionsForAccount(String account, String datePrefix) {
        String start = datePrefix == null ? null : datePrefix + "-01";
        String end = datePrefix == null ? null : datePrefix + "-31";
        return transactionsForDisplayAccount(account, start, end);
    }

    List<Row> allTransactions() {
        List<Row> rows = rawTransactions(null, null, 0);
        java.util.Collections.reverse(rows);
        return rows;
    }

    List<String> recentNotes() {
        Map<String, String> unique = new LinkedHashMap<>();
        for (Row row : rawTransactions(null, null, 2000)) {
            String note = row.note == null ? "" : row.note.trim();
            if (note.isEmpty()) continue;
            String key = note.toLowerCase(Locale.ROOT);
            if (!unique.containsKey(key)) unique.put(key, note);
            if (unique.size() >= 100) break;
        }
        return new ArrayList<>(unique.values());
    }

    List<Row> transactionsForDisplay(String startDate, String endDate) {
        return collapseTransfers(rawTransactions(startDate, endDate, 0));
    }

    List<Row> transactionsForDisplayAccount(String account, String startDate, String endDate) {
        List<Row> out = new ArrayList<>();
        for (Row row : collapseTransfers(rawTransactions(startDate, endDate, 0, account))) {
            if (row.isTransfer()) {
                if (account.equals(row.transferFrom) || account.equals(row.transferTo)) out.add(row);
            } else if (account.equals(row.account)) {
                out.add(row);
            }
        }
        return out;
    }

    String accountCurrency(String name, String fallback) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT currency FROM accounts WHERE name=? ORDER BY id LIMIT 1", new String[]{name})) {
            if (!c.moveToFirst()) return fallback;
            String code = LedgerRules.currencyCode(c.getString(0));
            return code == null ? fallback : code;
        }
    }

    List<String[]> reportSummary(String start, String end) {
        List<String[]> rows = new ArrayList<>();
        rows.add(new String[]{"Cuenta", "Moneda", "Desde", "Hasta", "Saldo inicial", "Ingresos", "Gastos", "Transferencias enviadas", "Transferencias recibidas", "Ajustes netos", "Saldo final"});
        Map<String, double[]> totals = new LinkedHashMap<>();
        for (Row row : rawTransactions(start, end, 0)) {
            double[] values = totals.computeIfAbsent(row.account, name -> new double[5]);
            boolean income = "income".equals(row.kind);
            if (row.isTransferPart()) values[income ? 3 : 2] += row.amount;
            else if (ADJUSTMENT.equals(row.category)) values[4] += income ? row.amount : -row.amount;
            else values[income ? 0 : 1] += row.amount;
        }
        String before = start == null ? null : LocalDate.parse(start).minusDays(1).toString();
        for (AccountTotal account : accountTotals()) {
            double opening = before == null ? account.balance - account.income + account.expense : balanceAt(account.name, before);
            double[] values = totals.getOrDefault(account.name, new double[5]);
            rows.add(new String[]{account.name, account.currency, start == null ? "" : start, end == null ? "" : end,
                    decimal(opening), decimal(values[0]), decimal(values[1]), decimal(values[2]), decimal(values[3]), decimal(values[4]),
                    decimal(opening + values[0] - values[1] - values[2] + values[3] + values[4])});
        }
        return rows;
    }

    private String decimal(double value) {
        return String.format(Locale.US, "%.2f", value == 0 ? 0 : value);
    }

    private List<Row> rawTransactions(String startDate, String endDate, int limit) {
        return rawTransactions(startDate, endDate, limit, null);
    }

    private List<Row> rawTransactions(String startDate, String endDate, int limit, String account) {
        SQLiteDatabase db = getReadableDatabase();
        List<Row> rows = new ArrayList<>();
        String sql = "SELECT t.id,t.date,COALESCE(t.time,'00:00'),t.account,t.category,t.kind,t.amount,COALESCE(t.note,''),COALESCE(t.description,''),COALESCE(t.transfer_ref,''),COALESCE(t.sync_id,''),COALESCE(a.currency,'') FROM transactions t LEFT JOIN accounts a ON a.id=(SELECT MIN(id) FROM accounts WHERE name=t.account)";
        List<String> args = new ArrayList<>();
        sql += " WHERE 1=1";
        if (startDate != null && endDate != null) {
            sql += " AND t.date>=? AND t.date<=?";
            args.add(startDate);
            args.add(endDate);
        }
        if (account != null) {
            sql += " AND (t.account=? OR t.transfer_ref IN (SELECT transfer_ref FROM transactions WHERE account=? AND transfer_ref<>''))";
            args.add(account);
            args.add(account);
        }
        sql += " ORDER BY t.date DESC,t.time DESC,t.id DESC";
        if (limit > 0) sql += " LIMIT " + limit;
        try (Cursor c = db.rawQuery(sql, args.toArray(new String[0]))) {
            while (c.moveToNext()) {
                rows.add(new Row(c.getLong(0), -1, c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5), c.getDouble(6), c.getString(7), c.getString(8), c.getString(9), "", "", c.getString(10), c.getDouble(6), c.getString(11), ""));
            }
        }
        return rows;
    }

    private List<Row> collapseTransfers(List<Row> rows) {
        List<Row> out = new ArrayList<>();
        Set<Long> used = new HashSet<>();
        TransferCandidates candidates = new TransferCandidates(rows);
        for (Row row : rows) {
            if (used.contains(row.id)) continue;
            if (!row.isTransferPart()) {
                out.add(row);
                continue;
            }
            Row pair = findTransferPair(row, candidates.forRow(row), used);
            if (pair == null) {
                out.add(row.asUnpairedTransfer());
                used.add(row.id);
                continue;
            }
            Row expense = "expense".equals(row.kind) ? row : pair;
            Row income = "income".equals(row.kind) ? row : pair;
            out.add(Row.transfer(expense, income));
            used.add(expense.id);
            used.add(income.id);
        }
        return out;
    }

    private static final class TransferCandidates {
        private final Map<String, List<Row>> references = new HashMap<>();
        private final Map<List<String>, List<Row>> legacy = new HashMap<>();

        TransferCandidates(List<Row> rows) {
            for (Row row : rows) {
                if (!row.isTransferPart()) continue;
                if (row.transferRef.isEmpty()) {
                    legacy.computeIfAbsent(legacyKey(row), key -> new ArrayList<>(2)).add(row);
                } else {
                    references.computeIfAbsent(row.transferRef, key -> new ArrayList<>(2)).add(row);
                }
            }
        }

        List<Row> forRow(Row row) {
            return row.transferRef.isEmpty() ? legacy.get(legacyKey(row)) : references.get(row.transferRef);
        }

        private static List<String> legacyKey(Row row) {
            return Arrays.asList(row.date, row.time, row.note, row.description);
        }
    }

    private Row findTransferPair(Row row, List<Row> rows, Set<Long> used) {
        if (rows == null) return null;
        Row best = null;
        long bestDistance = Long.MAX_VALUE;
        for (Row candidate : rows) {
            if (candidate.id == row.id || used.contains(candidate.id) || !candidate.isTransferPart()) continue;
            if (candidate.kind.equals(row.kind)) continue;
            if (!sameTransfer(row, candidate)) continue;
            long distance = Math.abs(candidate.id - row.id);
            if (distance < bestDistance) {
                best = candidate;
                bestDistance = distance;
            }
        }
        return best;
    }

    private boolean sameTransfer(Row left, Row right) {
        if (!left.transferRef.isEmpty() || !right.transferRef.isEmpty()) return left.transferRef.equals(right.transferRef);
        return left.date.equals(right.date)
                && left.time.equals(right.time)
                && !left.account.equalsIgnoreCase(right.account)
                && Math.abs(left.amount - right.amount) < 0.005
                && left.note.equals(right.note)
                && left.description.equals(right.description);
    }

    List<AccountTotal> accountTotals() {
        SQLiteDatabase db = getReadableDatabase();
        List<AccountTotal> out = new ArrayList<>();
        try (Cursor c = db.rawQuery(
                "SELECT a.id,a.name,a.currency,COALESCE(a.balance,0),COALESCE(a.type,'Cuentas de Banco'),COALESCE(a.description,''),COALESCE(a.include_total,1),COALESCE(a.hidden,0)," +
                        "COALESCE(SUM(CASE WHEN t.kind='income' THEN t.amount ELSE 0 END),0)," +
                        "COALESCE(SUM(CASE WHEN t.kind='expense' THEN t.amount ELSE 0 END),0) " +
                        "FROM accounts a LEFT JOIN transactions t ON t.account=a.name " +
                        "GROUP BY a.id,a.name,a.currency,a.balance,a.type,a.description,a.include_total,a.hidden ORDER BY CASE WHEN COALESCE(a.type,'')='Efectivo' THEN 0 ELSE 1 END,a.type,a.name", null)) {
            while (c.moveToNext()) {
                double start = c.getDouble(3);
                double income = c.getDouble(8);
                double expense = c.getDouble(9);
                out.add(new AccountTotal(c.getLong(0), c.getString(1), c.getString(2), start + income - expense, income, expense, c.getString(4), c.getString(5), c.getInt(6) == 1, c.getInt(7) == 1));
            }
        }
        return out;
    }

    List<Bar> categoryTotals(String kind) {
        return categoryTotals(kind, null);
    }

    List<Bar> categoryTotals(String kind, String month) {
        String start = month == null ? null : month + "-01";
        String end = month == null ? null : month + "-31";
        return categoryTotalsBetween(kind, start, end);
    }

    List<Bar> categoryTotalsBetween(String kind, String startDate, String endDate) {
        SQLiteDatabase db = getReadableDatabase();
        List<Bar> rows = new ArrayList<>();
        String sql = "SELECT category,SUM(amount) FROM transactions WHERE kind=?";
        List<String> args = new ArrayList<>();
        args.add(kind);
        if (startDate != null && endDate != null) {
            sql += " AND date>=? AND date<=?";
            args.add(startDate);
            args.add(endDate);
        }
        sql += " GROUP BY category ORDER BY SUM(amount) DESC LIMIT 8";
        try (Cursor c = db.rawQuery(sql, args.toArray(new String[0]))) {
            while (c.moveToNext()) rows.add(new Bar(c.getString(0), c.getDouble(1)));
        }
        return rows;
    }

    List<Bar> accountFlowTotalsBetween(String kind, String startDate, String endDate) {
        SQLiteDatabase db = getReadableDatabase();
        List<Bar> rows = new ArrayList<>();
        String sql = "SELECT account,SUM(amount) FROM transactions WHERE kind=?";
        List<String> args = new ArrayList<>();
        args.add(kind);
        if (startDate != null && endDate != null) {
            sql += " AND date>=? AND date<=?";
            args.add(startDate);
            args.add(endDate);
        }
        sql += " GROUP BY account ORDER BY SUM(amount) DESC,account COLLATE NOCASE";
        try (Cursor c = db.rawQuery(sql, args.toArray(new String[0]))) {
            while (c.moveToNext()) rows.add(new Bar(c.getString(0), c.getDouble(1)));
        }
        return rows;
    }

    void addTransaction(String date, String account, String category, String kind, double amount, String note) {
        addTransaction(date, "00:00", account, category, kind, amount, note, "");
    }

    void addTransaction(String date, String time, String account, String category, String kind, double amount, String note, String description) {
        insertTransaction(getWritableDatabase(), date, time, account, category, kind, amount, note, description, null);
    }

    void addTransfer(String date, String time, String from, String to, double amount, String note, String description) {
        addTransfer(date, time, from, to, amount, amount, note, description);
    }

    void addTransfer(String date, String time, String from, String to, double amount, double received, String note, String description) {
        SQLiteDatabase db = getWritableDatabase();
        String ref = UUID.randomUUID().toString();
        db.beginTransaction();
        try {
            insertTransaction(db, date, time, from, "Transferencia", "expense", amount, note, description, ref);
            insertTransaction(db, date, time, to, "Transferencia", "income", received, note, description, ref);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    void updateTransaction(long id, String date, String time, String account, String category, String kind, double amount, String note, String description) {
        getWritableDatabase().execSQL(
                "UPDATE transactions SET date=?,time=?,account=?,category=?,kind=?,amount=?,note=?,description=? WHERE id=?",
                new Object[]{date, time, account, category, kind, amount, note, description, id}
        );
    }

    void deleteTransaction(long id) {
        getWritableDatabase().delete("transactions", "id=?", new String[]{String.valueOf(id)});
    }

    void updateTransfer(Row row, String date, String time, String from, String to, double amount, double received, String note, String description) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (!row.isTransfer()) {
                String ref = UUID.randomUUID().toString();
                db.execSQL("UPDATE transactions SET date=?,time=?,account=?,category='Transferencia',kind='expense',amount=?,note=?,description=?,transfer_ref=? WHERE id=?",
                        new Object[]{date, time, from, amount, note, description, ref, row.id});
                insertTransaction(db, date, time, to, "Transferencia", "income", received, note, description, ref);
            } else if (!row.transferRef.isEmpty() && row.linkedId > 0) {
                db.execSQL("UPDATE transactions SET date=?,time=?,account=?,amount=?,note=?,description=? WHERE id=?",
                        new Object[]{date, time, from, amount, note, description, row.id});
                db.execSQL("UPDATE transactions SET date=?,time=?,account=?,amount=?,note=?,description=? WHERE id=?",
                        new Object[]{date, time, to, received, note, description, row.linkedId});
            } else {
                String ref = UUID.randomUUID().toString();
                db.execSQL("UPDATE transactions SET date=?,time=?,account=?,category='Transferencia',kind='expense',amount=?,note=?,description=?,transfer_ref=? WHERE id=?",
                        new Object[]{date, time, from, amount, note, description, ref, row.id});
                if (row.linkedId > 0) {
                    db.execSQL("UPDATE transactions SET date=?,time=?,account=?,category='Transferencia',kind='income',amount=?,note=?,description=?,transfer_ref=? WHERE id=?",
                            new Object[]{date, time, to, received, note, description, ref, row.linkedId});
                } else {
                    insertTransaction(db, date, time, to, "Transferencia", "income", received, note, description, ref);
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    void deleteMovement(Row row) {
        SQLiteDatabase db = getWritableDatabase();
        String[] ids = {String.valueOf(row.id), String.valueOf(row.linkedId)};
        db.beginTransaction();
        try {
            db.execSQL("INSERT INTO trashed_transactions SELECT " + MOVEMENT_COLUMNS + ",? FROM transactions WHERE id IN (?,?)",
                    new Object[]{UUID.randomUUID().toString(), ids[0], ids[1]});
            db.delete("transactions", "id IN (?,?)", ids);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    void convertTransfer(Row row, String date, String time, String account, String category, String kind,
                         double amount, String note, String description) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("transactions", "id=?", new String[]{String.valueOf(row.linkedId)});
            db.execSQL("UPDATE transactions SET date=?,time=?,account=?,category=?,kind=?,amount=?,note=?,description=?,transfer_ref=NULL WHERE id=?",
                    new Object[]{date, time, account, category, kind, amount, note, description, row.id});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    void addAccount(String name, String currency) {
        addAccount(name, currency, "Cuentas de Banco", 0, "", true, false);
    }

    void addAccount(String name, String currency, String type, double balance, String description, boolean includeTotal, boolean hidden) {
        SQLiteDatabase db = getWritableDatabase();
        String normalizedType = accountType(type, name);
        db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{normalizedType});
        db.execSQL("INSERT INTO accounts(name,balance,currency,type,description,include_total,hidden) VALUES(?,?,?,?,?,?,?)",
                new Object[]{name, balance, currency, normalizedType, description, includeTotal ? 1 : 0, hidden ? 1 : 0});
        dedupeAccounts(db);
    }

    void updateAccount(long id, String oldName, String newName, String currency) {
        updateAccount(id, oldName, newName, currency, "Cuentas de Banco", 0, "", true, false);
    }

    void updateAccount(long id, String oldName, String newName, String currency, String type, double balance, String description, boolean includeTotal, boolean hidden) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String normalizedType = accountType(type, newName);
            db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{normalizedType});
            db.execSQL("UPDATE accounts SET name=?,currency=?,type=?,balance=?,description=?,include_total=?,hidden=? WHERE id=?",
                    new Object[]{newName, currency, normalizedType, balance, description, includeTotal ? 1 : 0, hidden ? 1 : 0, id});
            if (!oldName.equals(newName)) {
                db.execSQL("UPDATE transactions SET account=? WHERE account=?", new Object[]{newName, oldName});
                db.execSQL("UPDATE trashed_transactions SET account=? WHERE account=?", new Object[]{newName, oldName});
                db.execSQL("UPDATE recurring SET account=? WHERE account=?", new Object[]{newName, oldName});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    boolean deleteAccount(long id, String name) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (hasTransactionsFor("account", name) || exists(db, "SELECT 1 FROM recurring WHERE account=?", name)) return false;
            db.execSQL("INSERT INTO trashed_accounts SELECT " + ACCOUNT_COLUMNS + " FROM accounts WHERE id=?", new Object[]{id});
            boolean deleted = db.delete("accounts", "id=?", new String[]{String.valueOf(id)}) == 1;
            db.setTransactionSuccessful();
            return deleted;
        } finally {
            db.endTransaction();
        }
    }

    boolean accountHasHistory(String name) {
        SQLiteDatabase db = getReadableDatabase();
        return hasTransactionsFor("account", name)
                || exists(db, "SELECT 1 FROM trashed_transactions WHERE account=?", name)
                || exists(db, "SELECT 1 FROM recurring WHERE account=?", name);
    }

    boolean isTrashedAccount(String name) {
        return exists(getReadableDatabase(), "SELECT 1 FROM trashed_accounts WHERE name=? COLLATE NOCASE", name);
    }

    private boolean exists(SQLiteDatabase db, String sql, String value) {
        try (Cursor cursor = db.rawQuery(sql + " LIMIT 1", new String[]{value})) {
            return cursor.moveToFirst();
        }
    }

    List<TrashEntry> trash() {
        List<TrashEntry> entries = new ArrayList<>();
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT batch,MAX(date),MAX(COALESCE(note,'')),COUNT(*) FROM trashed_transactions GROUP BY batch ORDER BY MAX(rowid) DESC", null)) {
            while (c.moveToNext()) entries.add(new TrashEntry(c.getString(0), c.getString(1) + " · " + c.getString(2), false));
        }
        try (Cursor c = db.rawQuery("SELECT id,name FROM trashed_accounts ORDER BY rowid DESC", null)) {
            while (c.moveToNext()) entries.add(new TrashEntry(c.getString(0), c.getString(1), true));
        }
        return entries;
    }

    boolean restoreTrash(TrashEntry item) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String[] key = {item.key};
            if (item.account) {
                if (exists(db, "SELECT 1 FROM trashed_accounts t JOIN accounts a ON a.id=t.id OR a.name=t.name COLLATE NOCASE WHERE t.id=?", item.key)) return false;
                db.execSQL("INSERT INTO accounts(" + ACCOUNT_COLUMNS + ") SELECT " + ACCOUNT_COLUMNS + " FROM trashed_accounts WHERE id=?", key);
                db.execSQL("INSERT OR IGNORE INTO account_types SELECT type FROM trashed_accounts WHERE id=?", key);
                db.delete("trashed_accounts", "id=?", key);
            } else {
                if (exists(db, "SELECT 1 FROM trashed_transactions t WHERE batch=? AND (NOT EXISTS(SELECT 1 FROM accounts a WHERE a.name=t.account) OR EXISTS(SELECT 1 FROM transactions m WHERE m.id=t.id OR (COALESCE(t.sync_id,'')<>'' AND m.sync_id=t.sync_id) OR (COALESCE(t.transfer_ref,'')<>'' AND m.transfer_ref=t.transfer_ref)))", item.key)) return false;
                db.execSQL("INSERT INTO transactions(" + MOVEMENT_COLUMNS + ") SELECT " + MOVEMENT_COLUMNS + " FROM trashed_transactions WHERE batch=?", key);
                db.delete("trashed_transactions", "batch=?", key);
            }
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    double balanceAt(String name, String end) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT a.balance+COALESCE(SUM(CASE t.kind WHEN 'income' THEN t.amount WHEN 'expense' THEN -t.amount ELSE 0 END),0) FROM accounts a LEFT JOIN transactions t ON t.account=a.name AND t.date<=? WHERE a.name=? GROUP BY a.id", new String[]{end, name})) {
            return c.moveToFirst() ? c.getDouble(0) : Double.NaN;
        }
    }

    double reconcile(String name, String date, String time, double actual, String reason) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            double difference = LedgerRules.difference(actual, balanceAt(name, date));
            if (difference != 0) insertTransaction(db, date, time, name, ADJUSTMENT,
                    difference > 0 ? "income" : "expense", Math.abs(difference), reason.trim(), "", null);
            db.setTransactionSuccessful();
            return difference;
        } finally {
            db.endTransaction();
        }
    }

    List<Scheduled> scheduled() {
        List<Scheduled> list = new ArrayList<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,account,kind,amount,note,first_date,frequency,occurrence FROM recurring ORDER BY id", null)) {
            while (c.moveToNext()) list.add(new Scheduled(c.getLong(0), c.getString(1), c.getString(2), c.getDouble(3), c.getString(4), c.getString(5), c.getString(6), c.getInt(7)));
        }
        list.sort(java.util.Comparator.comparing(Scheduled::due));
        return list;
    }

    void addSchedule(String account, String kind, double amount, String note, String first, String frequency) {
        getWritableDatabase().execSQL("INSERT INTO recurring(account,kind,amount,note,first_date,frequency) VALUES(?,?,?,?,?,?)",
                new Object[]{account, kind, amount, note, first, frequency});
    }

    void deleteSchedule(long id) {
        getWritableDatabase().delete("recurring", "id=?", new String[]{String.valueOf(id)});
    }

    boolean postSchedule(Scheduled schedule, String today, String time) {
        String due = schedule.due();
        if (due.compareTo(today) > 0) return false;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try (android.database.sqlite.SQLiteStatement update = db.compileStatement("UPDATE recurring SET occurrence=occurrence+1 WHERE id=? AND occurrence=? AND EXISTS(SELECT 1 FROM accounts a WHERE a.name=recurring.account)")) {
            update.bindLong(1, schedule.id);
            update.bindLong(2, schedule.occurrence);
            if (update.executeUpdateDelete() != 1) return false;
            insertTransaction(db, due, time, schedule.account, schedule.kind.equals("income") ? "Ingreso" : "Gasto",
                    schedule.kind, schedule.amount, schedule.note, "", null);
            db.setTransactionSuccessful();
            return true;
        } finally {
            db.endTransaction();
        }
    }

    static final class TrashEntry {
        final String key, label;
        final boolean account;
        TrashEntry(String key, String label, boolean account) {
            this.key = key;
            this.label = label;
            this.account = account;
        }
    }

    static final class Scheduled {
        final long id;
        final String account, kind, note, first, frequency;
        final double amount;
        final int occurrence;
        Scheduled(long id, String account, String kind, double amount, String note, String first, String frequency, int occurrence) {
            this.id = id;
            this.account = account;
            this.kind = kind;
            this.amount = amount;
            this.note = note;
            this.first = first;
            this.frequency = frequency;
            this.occurrence = occurrence;
        }
        String due() {
            return LedgerRules.due(LocalDate.parse(first), frequency, occurrence).toString();
        }
    }

    void addCategory(String name, String kind) {
        String color = "income".equals(kind) ? "#168A5A" : "#D94A4A";
        getWritableDatabase().execSQL("INSERT INTO categories(name,kind,color) VALUES(?,?,?)", new Object[]{name, kind, color});
    }

    void updateCategory(long id, String oldName, String newName, String kind) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String color = "income".equals(kind) ? "#168A5A" : "#D94A4A";
            db.execSQL("UPDATE categories SET name=?,kind=?,color=? WHERE id=?", new Object[]{newName, kind, color, id});
            if (!oldName.equals(newName)) {
                db.execSQL("UPDATE transactions SET category=? WHERE category=?", new Object[]{newName, oldName});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    boolean deleteCategory(long id, String name) {
        SQLiteDatabase db = getWritableDatabase();
        if (hasTransactionsFor("category", name)) return false;
        db.delete("categories", "id=?", new String[]{String.valueOf(id)});
        return true;
    }

    void addBudget(String category, String month, double amount) {
        getWritableDatabase().execSQL("INSERT INTO budgets(category,month,amount) VALUES(?,?,?)", new Object[]{category, month, amount});
    }

    List<String> budgets() {
        return strings("SELECT month || ' · ' || category || ' · ' || printf('%.2f',amount) AS label FROM budgets ORDER BY month DESC,category", "label");
    }

    void replaceFromImport(List<ImportedAccount> accounts, List<ImportedCategory> categories, List<ImportedTxn> txns) {
        replaceFromImport(accounts, categories, txns, java.util.Collections.emptyList());
    }

    void replaceFromImport(List<ImportedAccount> accounts, List<ImportedCategory> categories, List<ImportedTxn> txns, List<String> types) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("accounts", null, null);
            db.delete("account_types", null, null);
            db.delete("categories", null, null);
            db.delete("transactions", null, null);
            seedAccountTypes(db);
            for (String type : types) {
                db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{type});
            }
            if (accounts.isEmpty()) seedAccountsOnly(db);
            for (ImportedAccount a : accounts) {
                String normalizedType = accountType(a.type, a.name);
                db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES(?)", new Object[]{normalizedType});
                db.execSQL("INSERT INTO accounts(name,balance,currency,type,description,include_total,hidden) VALUES(?,?,?,?,?,?,?)", new Object[]{a.name, a.balance, a.currency, normalizedType, a.description, a.includeTotal ? 1 : 0, a.hidden ? 1 : 0});
            }
            if (categories.isEmpty()) seedCategoriesOnly(db);
            for (ImportedCategory c : categories) {
                db.execSQL("INSERT INTO categories(name,kind,color) VALUES(?,?,?)", new Object[]{c.name, c.kind, c.color});
            }
            for (int i = 0; i < txns.size(); i++) {
                ImportedTxn t = txns.get(i);
                String transferRef = t.transferRef.isEmpty() ? null : t.transferRef;
                if (transferRef == null && isTransferExpense(t) && i + 1 < txns.size() && isMatchingTransferIncome(t, txns.get(i + 1))) {
                    transferRef = UUID.randomUUID().toString();
                    insertTransaction(db, t.date, t.time, t.account, t.category, t.kind, t.amount, t.note, t.description, transferRef, t.syncId);
                    ImportedTxn income = txns.get(++i);
                    insertTransaction(db, income.date, income.time, income.account, income.category, income.kind, income.amount, income.note, income.description, transferRef, income.syncId);
                    continue;
                }
                insertTransaction(db, t.date, t.time, t.account, t.category, t.kind, t.amount, t.note, t.description, transferRef, t.syncId);
            }
            dedupeAccounts(db);
            backfillTransferRefs(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    ImportBundle exportImportBundle() {
        SQLiteDatabase db = getReadableDatabase();
        List<ImportedAccount> accounts = new ArrayList<>();
        List<ImportedCategory> categories = new ArrayList<>();
        List<ImportedTxn> transactions = new ArrayList<>();
        try (Cursor c = db.rawQuery("SELECT name,COALESCE(balance,0),currency,COALESCE(type,'Cuentas de Banco'),COALESCE(description,''),COALESCE(include_total,1),COALESCE(hidden,0) FROM accounts ORDER BY id", null)) {
            while (c.moveToNext()) {
                accounts.add(new ImportedAccount(c.getString(0), c.getDouble(1), c.getString(2), c.getString(3), c.getString(4), c.getInt(5) == 1, c.getInt(6) == 1));
            }
        }
        try (Cursor c = db.rawQuery("SELECT name,kind,color FROM categories ORDER BY id", null)) {
            while (c.moveToNext()) categories.add(new ImportedCategory(c.getString(0), c.getString(1), c.getString(2)));
        }
        try (Cursor c = db.rawQuery("SELECT date,COALESCE(time,'00:00'),account,category,kind,amount,COALESCE(note,''),COALESCE(description,''),COALESCE(sync_id,''),COALESCE(transfer_ref,'') FROM transactions ORDER BY id", null)) {
            while (c.moveToNext()) {
                transactions.add(new ImportedTxn(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getDouble(5), c.getString(6), c.getString(7), c.getString(8), c.getString(9)));
            }
        }
        return new ImportBundle(accounts, categories, transactions, accountTypes());
    }

    int removeExactDuplicateTransactions() {
        SQLiteDatabase db = getWritableDatabase();
        int before = rawTransactionCount();
        db.beginTransaction();
        try {
            db.execSQL(
                    "DELETE FROM transactions WHERE id NOT IN (" +
                            "SELECT MIN(id) FROM transactions WHERE category<>'Transferencia' GROUP BY date,COALESCE(time,'00:00')," +
                            "lower(trim(account)),lower(trim(category)),kind,round(amount,2)," +
                            "lower(trim(COALESCE(note,''))),lower(trim(COALESCE(description,'')))) AND category<>'Transferencia'"
            );
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return Math.max(0, before - rawTransactionCount());
    }

    int rawTransactionCount() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM transactions", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    int duplicateTransactionCount() {
        SQLiteDatabase db = getReadableDatabase();
        String sql = "SELECT COUNT(*) FROM transactions WHERE category<>'Transferencia' AND id NOT IN (" +
                "SELECT MIN(id) FROM transactions GROUP BY date,COALESCE(time,'00:00')," +
                "lower(trim(account)),lower(trim(category)),kind,round(amount,2)," +
                "lower(trim(COALESCE(note,''))),lower(trim(COALESCE(description,''))))";
        try (Cursor c = db.rawQuery(sql, null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    int orphanTransactionCount() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM transactions t LEFT JOIN accounts a ON lower(trim(a.name))=lower(trim(t.account)) WHERE a.id IS NULL", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    int invalidTransactionCount() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM transactions WHERE amount<=0 OR date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' OR COALESCE(time,'') NOT GLOB '[0-9][0-9]:[0-9][0-9]'", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    String sqliteIntegrityCheck() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("PRAGMA integrity_check", null)) {
            return c.moveToFirst() ? c.getString(0) : "unknown";
        }
    }

    void repairSafeIntegrityIssues() {
        SQLiteDatabase db = getWritableDatabase();
        String currency = primaryCurrency();
        db.beginTransaction();
        try {
            db.execSQL(
                    "INSERT INTO accounts(name,balance,currency,type,description,include_total,hidden) " +
                            "SELECT DISTINCT trim(t.account),0,?,'Cuentas de Banco','Recuperada automáticamente',1,0 " +
                            "FROM transactions t LEFT JOIN accounts a ON lower(trim(a.name))=lower(trim(t.account)) " +
                            "WHERE a.id IS NULL AND trim(t.account)<>''",
                    new Object[]{currency}
            );
            dedupeAccounts(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    String earliestDate() {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT MIN(date) FROM transactions", null)) {
            return c.moveToFirst() && !c.isNull(0) ? c.getString(0) : "";
        }
    }

    File databaseFile(Context context) {
        return context.getDatabasePath(databaseName);
    }

    synchronized void copyDatabaseTo(File target, Context context) throws IOException {
        close();
        try (FileInputStream in = new FileInputStream(databaseFile(context)); FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
        getWritableDatabase();
    }

    synchronized void restoreDatabaseFrom(File source, Context context) throws IOException {
        if (source == null || !source.isFile()) throw new IOException("No existe una copia de recuperación.");
        close();
        File database = databaseFile(context);
        File parent = database.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("No se pudo preparar la base de datos.");
        deleteSidecar(database, "-wal");
        deleteSidecar(database, "-shm");
        try (FileInputStream in = new FileInputStream(source); FileOutputStream out = new FileOutputStream(database, false)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
        getWritableDatabase();
    }

    private void deleteSidecar(File database, String suffix) {
        File sidecar = new File(database.getAbsolutePath() + suffix);
        if (sidecar.exists()) sidecar.delete();
    }

    private void insertTransaction(SQLiteDatabase db, String date, String time, String account, String category, String kind, double amount, String note, String description, String transferRef) {
        insertTransaction(db, date, time, account, category, kind, amount, note, description, transferRef, "");
    }

    private void insertTransaction(SQLiteDatabase db, String date, String time, String account, String category, String kind, double amount, String note, String description, String transferRef, String syncId) {
        db.execSQL(
                "INSERT INTO transactions(date,time,account,category,kind,amount,note,description,transfer_ref,sync_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
                new Object[]{date, time, account, category, kind, amount, note, description, transferRef, syncId.isEmpty() ? UUID.randomUUID().toString() : syncId}
        );
    }

    private boolean isTransferExpense(ImportedTxn txn) {
        return "Transferencia".equals(txn.category) && "expense".equals(txn.kind);
    }

    private boolean isMatchingTransferIncome(ImportedTxn expense, ImportedTxn income) {
        return "Transferencia".equals(income.category)
                && "income".equals(income.kind)
                && expense.date.equals(income.date)
                && expense.time.equals(income.time)
                && Math.abs(expense.amount - income.amount) < 0.005
                && expense.note.equals(income.note)
                && expense.description.equals(income.description);
    }

    private void backfillTransferRefs(SQLiteDatabase db) {
        List<Row> rows = new ArrayList<>();
        try (Cursor c = db.rawQuery("SELECT id,date,COALESCE(time,'00:00'),account,category,kind,amount,COALESCE(note,''),COALESCE(description,''),COALESCE(transfer_ref,'') FROM transactions WHERE category='Transferencia' AND COALESCE(transfer_ref,'')='' ORDER BY id", null)) {
            while (c.moveToNext()) {
                rows.add(new Row(c.getLong(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5), c.getDouble(6), c.getString(7), c.getString(8), c.getString(9)));
            }
        }
        Set<Long> used = new HashSet<>();
        TransferCandidates candidates = new TransferCandidates(rows);
        for (Row row : rows) {
            if (used.contains(row.id) || !"expense".equals(row.kind)) continue;
            Row pair = findTransferPair(row, candidates.forRow(row), used);
            if (pair == null) continue;
            String ref = UUID.randomUUID().toString();
            db.execSQL("UPDATE transactions SET transfer_ref=? WHERE id IN (?,?)", new Object[]{ref, row.id, pair.id});
            used.add(row.id);
            used.add(pair.id);
        }
    }

    private void seedAccountsOnly(SQLiteDatabase db) {
        seedAccountTypes(db);
        db.execSQL("INSERT INTO accounts(name,balance,currency,type,description,include_total,hidden) VALUES('Efectivo',0,'USD','Efectivo','',1,0),('Cuenta',0,'USD','Cuentas de Banco','',1,0)");
    }

    private void seedCategoriesOnly(SQLiteDatabase db) {
        db.execSQL("INSERT INTO categories(name,kind,color) VALUES('Comida','expense','#D94A4A'),('Transporte','expense','#DB8A35'),('Hogar','expense','#4067B2'),('Salario','income','#168A5A')");
    }

    private void addColumn(SQLiteDatabase db, String table, String definition) {
        try {
            db.execSQL("ALTER TABLE " + table + " ADD COLUMN " + definition);
        } catch (Exception ignored) {
        }
    }

    private String accountType(String type, String name) {
        String value = cleanAccountType(type);
        String lower = value.toLowerCase(java.util.Locale.US);
        if (lower.equals("cuentas") || lower.equals("banco") || lower.equals("bank")) return "Cuentas de Banco";
        if (isCashLike(name) || lower.equals("efectivo") || lower.equals("cash")) return "Efectivo";
        return value.isEmpty() ? "Cuentas de Banco" : value;
    }

    private String cleanAccountType(String type) {
        return type == null ? "" : type.trim();
    }

    private void seedAccountTypes(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS account_types(name TEXT PRIMARY KEY COLLATE NOCASE)");
        db.execSQL("INSERT OR IGNORE INTO account_types(name) VALUES('Efectivo'),('Cuentas de Banco')");
    }

    private void ensureAccountTypes(SQLiteDatabase db) {
        seedAccountTypes(db);
        db.execSQL("INSERT OR IGNORE INTO account_types(name) SELECT DISTINCT trim(type) FROM accounts WHERE type IS NOT NULL AND trim(type)<>''");
    }

    private void normalizeAccountGroups(SQLiteDatabase db) {
        try {
            db.execSQL("UPDATE accounts SET type='Cuentas de Banco' WHERE type IS NULL OR trim(type)='' OR lower(type)='cuentas'");
        } catch (Exception ignored) {
        }
        try {
            db.execSQL("UPDATE accounts SET type='Efectivo' WHERE lower(name) LIKE '%efectivo%' OR lower(name) LIKE '%cash%' OR lower(name)='ahorro s/' OR lower(name)='ahorro s' OR lower(name) LIKE 'ahorro s/%'");
        } catch (Exception ignored) {
        }
    }

    private void dedupeAccounts(SQLiteDatabase db) {
        Map<String, Long> canonicalIds = new LinkedHashMap<>();
        Map<String, String> canonicalNames = new LinkedHashMap<>();
        List<Long> duplicateIds = new ArrayList<>();
        List<String> duplicateNames = new ArrayList<>();
        List<String> replacementNames = new ArrayList<>();
        try (Cursor cursor = db.rawQuery("SELECT id,name,currency FROM accounts ORDER BY id", null)) {
            while (cursor.moveToNext()) {
                long id = cursor.getLong(0);
                String name = cursor.getString(1);
                String key = accountKey(name) + "|" + cursor.getString(2);
                if (key.isEmpty() || !canonicalIds.containsKey(key)) {
                    canonicalIds.put(key, id);
                    canonicalNames.put(key, name);
                    continue;
                }
                duplicateIds.add(id);
                duplicateNames.add(name);
                replacementNames.add(canonicalNames.get(key));
            }
        }
        for (int i = 0; i < duplicateIds.size(); i++) {
            String duplicateName = duplicateNames.get(i);
            String canonicalName = replacementNames.get(i);
            if (!canonicalName.equals(duplicateName)) {
                db.execSQL("UPDATE transactions SET account=? WHERE account=?", new Object[]{canonicalName, duplicateName});
            }
            db.delete("accounts", "id=?", new String[]{String.valueOf(duplicateIds.get(i))});
        }
    }

    private String accountKey(String name) {
        if (name == null) return "";
        return name.trim()
                .replaceAll("\\s+", " ")
                .replaceAll("\\s*/\\s*", "/")
                .toLowerCase(Locale.US);
    }

    private boolean isCashLike(String name) {
        String lower = name == null ? "" : name.trim().toLowerCase(java.util.Locale.US);
        return lower.contains("efectivo") || lower.contains("cash") || lower.equals("ahorro s/") || lower.equals("ahorro s") || lower.startsWith("ahorro s/");
    }

    private List<String> strings(String sql, String col) {
        SQLiteDatabase db = getReadableDatabase();
        List<String> out = new ArrayList<>();
        try (Cursor c = db.rawQuery(sql, null)) {
            int idx = c.getColumnIndexOrThrow(col);
            while (c.moveToNext()) out.add(c.getString(idx));
        }
        return out;
    }

    private double sumBetween(SQLiteDatabase db, String kind, String startDate, String endDate) {
        String sql = "SELECT COALESCE(SUM(amount),0) FROM transactions WHERE kind=?";
        List<String> args = new ArrayList<>();
        args.add(kind);
        if (startDate != null && endDate != null) {
            sql += " AND date>=? AND date<=?";
            args.add(startDate);
            args.add(endDate);
        }
        try (Cursor c = db.rawQuery(sql, args.toArray(new String[0]))) {
            return c.moveToFirst() ? c.getDouble(0) : 0;
        }
    }

    private boolean hasTransactionsFor(String column, String value) {
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT 1 FROM transactions WHERE " + column + "=? LIMIT 1", new String[]{value})) {
            return c.moveToFirst();
        }
    }

    static final class Summary {
        final double income;
        final double expense;
        final double balance;
        final int count;
        Summary(double income, double expense, double balance, int count) {
            this.income = income;
            this.expense = expense;
            this.balance = balance;
            this.count = count;
        }
    }

    static final class Row {
        final long id;
        final long linkedId;
        final String date, time, account, category, kind, note, description, transferRef, transferFrom, transferTo, syncId;
        final double amount, amountReceived;
        final String currency, toCurrency;
        String receivedId = "";
        Row(long id, String date, String time, String account, String category, String kind, double amount, String note, String description) {
            this(id, date, time, account, category, kind, amount, note, description, "");
        }
        Row(long id, String date, String time, String account, String category, String kind, double amount, String note, String description, String transferRef) {
            this(id, date, time, account, category, kind, amount, note, description, transferRef, "");
        }
        Row(long id, String date, String time, String account, String category, String kind, double amount, String note, String description, String transferRef, String syncId) {
            this(id, -1, date, time, account, category, kind, amount, note, description, transferRef, "", "", syncId, amount, "", "");
        }
        private Row(long id, long linkedId, String date, String time, String account, String category, String kind, double amount, String note, String description, String transferRef, String transferFrom, String transferTo, String syncId, double amountReceived, String currency, String toCurrency) {
            this.id = id;
            this.linkedId = linkedId;
            this.date = date;
            this.time = time;
            this.account = account;
            this.category = category;
            this.kind = kind;
            this.amount = amount;
            this.amountReceived = amountReceived;
            this.currency = currency;
            this.toCurrency = toCurrency;
            this.note = note;
            this.description = description;
            this.transferRef = transferRef == null ? "" : transferRef;
            this.transferFrom = transferFrom == null ? "" : transferFrom;
            this.transferTo = transferTo == null ? "" : transferTo;
            this.syncId = syncId;
        }
        static Row transfer(Row expense, Row income) {
            String ref = !expense.transferRef.isEmpty() ? expense.transferRef : income.transferRef;
            Row transfer = new Row(expense.id, income.id, expense.date, expense.time, expense.account, "Transferencia", "transfer", expense.amount, expense.note, expense.description, ref, expense.account, income.account, expense.syncId, income.amount, expense.currency, income.currency);
            transfer.receivedId = income.syncId;
            return transfer;
        }
        Row asUnpairedTransfer() {
            String from = "expense".equals(kind) ? account : "";
            String to = "income".equals(kind) ? account : "";
            return new Row(id, -1, date, time, account, "Transferencia", "transfer", amount, note, description, transferRef, from, to, syncId, amount, currency, to.isEmpty() ? "" : currency);
        }
        boolean isTransferPart() {
            return "Transferencia".equals(category);
        }
        boolean isTransfer() {
            return "transfer".equals(kind) || isTransferPart();
        }
    }

    static final class Bar {
        final String label;
        final double value;
        Bar(String label, double value) {
            this.label = label;
            this.value = value;
        }
    }

    static final class AccountTotal {
        final long id;
        final String name;
        final String currency;
        final String type;
        final String description;
        final double balance;
        final double income;
        final double expense;
        final boolean includeTotal;
        final boolean hidden;
        AccountTotal(long id, String name, String currency, double balance, double income, double expense, String type, String description, boolean includeTotal, boolean hidden) {
            this.id = id;
            this.name = name;
            this.currency = currency;
            this.balance = balance;
            this.income = income;
            this.expense = expense;
            this.type = type == null || type.trim().isEmpty() ? "Cuentas de Banco" : type;
            this.description = description == null ? "" : description;
            this.includeTotal = includeTotal;
            this.hidden = hidden;
        }
    }

    static final class AccountOption {
        final long id;
        final String name;
        final String currency;
        final String type;
        final String description;
        final double balance;
        final boolean includeTotal;
        final boolean hidden;
        AccountOption(long id, String name, String currency, double balance, String type, String description, boolean includeTotal, boolean hidden) {
            this.id = id;
            this.name = name;
            this.currency = currency;
            this.balance = balance;
            this.type = type == null || type.trim().isEmpty() ? "Cuentas de Banco" : type;
            this.description = description == null ? "" : description;
            this.includeTotal = includeTotal;
            this.hidden = hidden;
        }
    }

    static final class ImportBundle {
        final List<ImportedAccount> accounts;
        final List<ImportedCategory> categories;
        final List<ImportedTxn> transactions;
        final List<String> accountTypes;

        ImportBundle(List<ImportedAccount> accounts, List<ImportedCategory> categories, List<ImportedTxn> transactions, List<String> accountTypes) {
            this.accounts = accounts;
            this.categories = categories;
            this.transactions = transactions;
            this.accountTypes = accountTypes;
        }
    }

    static final class CategoryOption {
        final long id;
        final String name;
        final String kind;
        CategoryOption(long id, String name, String kind) {
            this.id = id;
            this.name = name;
            this.kind = kind;
        }
    }
}
