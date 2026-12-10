package com.codex.moneymate;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class LedgerChecks extends Instrumentation {
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        Context context = getTargetContext();
        try {
            checkMigration(context, 5);
            checkMigration(context, 9);
            checkLedger(context);
            result.putString("stream", "\nPASS: v5/v9 migrations, native backup, reconciliation, trash, transfer pairing, recurrence and 25,000-row XLSX.\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("stream", "\nFAIL: " + android.util.Log.getStackTraceString(failure));
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void checkMigration(Context context, int version) {
        String name = "fixture-v" + version + ".sqlite";
        context.deleteDatabase(name);
        try {
            try (SQLiteDatabase old = context.openOrCreateDatabase(name, Context.MODE_PRIVATE, null)) {
                old.execSQL("CREATE TABLE accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,balance REAL,currency TEXT,type TEXT,description TEXT,include_total INTEGER,hidden INTEGER)");
                old.execSQL("CREATE TABLE categories(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,kind TEXT,color TEXT)");
                old.execSQL("CREATE TABLE budgets(id INTEGER PRIMARY KEY AUTOINCREMENT,category TEXT,month TEXT,amount REAL)");
                old.execSQL("CREATE TABLE transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT,time TEXT,account TEXT,category TEXT,kind TEXT,amount REAL,note TEXT,description TEXT)");
                old.execSQL("INSERT INTO accounts VALUES(17,'Caja QA',500,'PEN','Efectivo','',1,0),(23,'Banco QA',100,'USD','Cuentas de Banco','',1,0)");
                old.execSQL("INSERT INTO transactions VALUES(41,'2026-01-31','10:00','Caja QA','Transferencia','expense',380,'Cambio QA',''),(54,'2026-01-31','10:00','Banco QA','Transferencia','income',380,'Cambio QA','')");
                if (version >= 9) {
                    old.execSQL("CREATE TABLE account_types(name TEXT PRIMARY KEY COLLATE NOCASE)");
                    old.execSQL("INSERT INTO account_types VALUES('Efectivo'),('Cuentas de Banco')");
                    old.execSQL("ALTER TABLE transactions ADD COLUMN transfer_ref TEXT");
                    old.execSQL("ALTER TABLE transactions ADD COLUMN sync_id TEXT");
                    old.execSQL("UPDATE transactions SET transfer_ref='old-ref',sync_id='sync-'||id,amount=CASE WHEN id=54 THEN 100 ELSE amount END");
                }
                old.setVersion(version);
                require(MmbakImporter.isNativeBackup(old), "Old app backup is recognized");
            }
            try (MoneyDb db = new MoneyDb(context, name)) {
                List<MoneyDb.Row> rows = db.transactionsForDisplay(null, null);
                require(rows.size() == 1, "Transfer remains one logical movement");
                MoneyDb.Row row = rows.get(0);
                require(row.id == 41 && row.linkedId == 54, "Old row identifiers were preserved");
                require(!row.transferRef.isEmpty() && !row.syncId.isEmpty(), "Link and sync ID exist");
                require(version != 9 || ("old-ref".equals(row.transferRef) && "sync-41".equals(row.syncId) && "sync-54".equals(row.receivedId)), "Existing references and sync IDs were preserved");
                expect(db.balanceAt("Caja QA", "2026-02-01"), 120);
                expect(db.balanceAt("Banco QA", "2026-02-01"), version == 9 ? 200 : 480);
                require(db.accountOptions().stream().anyMatch(a -> a.id == 23), "Account identifier was preserved");
                require("ok".equals(db.sqliteIntegrityCheck()), "SQLite consistency after migration");
            }
        } finally {
            context.deleteDatabase(name);
        }
    }

    private void checkLedger(Context context) throws Exception {
        String source = "ledger-qa.sqlite", target = "ledger-restore-qa.sqlite";
        context.deleteDatabase(source);
        context.deleteDatabase(target);
        File snapshot = File.createTempFile("ledger-qa-", ".mmbak", context.getCacheDir());
        try (MoneyDb db = new MoneyDb(context, source); MoneyDb restored = new MoneyDb(context, target)) {
            db.addAccount("Caja QA", "PEN", "Efectivo", 500, "", true, false);
            db.addAccount("Banco QA", "USD", "Cuentas de Banco", 100, "", true, false);
            db.addTransfer("2026-01-31", "10:00", "Caja QA", "Banco QA", 380, 100, "Cambio QA", "");
            MoneyDb.Row row = db.transactionsForDisplayAccount("Banco QA", null, null).get(0);
            expect(row.amountReceived, 100);
            require("PEN".equals(row.currency) && "USD".equals(row.toCurrency), "Leg currencies are independent");
            expect(db.balanceAt("Caja QA", "2026-01-31"), 120);
            expect(db.balanceAt("Banco QA", "2026-01-31"), 200);
            expect(db.reconcile("Banco QA", "2026-02-01", "10:00", 195, "Extracto QA"), -5);
            expect(db.reconcile("Banco QA", "2026-02-01", "11:00", 195, "Sin diferencia"), 0);
            db.deleteMovement(row);
            require(db.rawTransactionCount() == 1, "Both transfer legs were deleted together");
            require(db.restoreTrash(db.trash().get(0)), "Entire transfer restored");
            MoneyDb.Row again = db.transactionsForDisplayAccount("Caja QA", null, null).get(0);
            require(again.id == row.id && again.linkedId == row.linkedId, "Trash preserved identifiers");
            expect(again.amountReceived, 100);
            MoneyDb.AccountOption empty = db.accountOptions().stream().filter(item -> "Cuenta".equals(item.name)).findFirst().get();
            require(db.deleteAccount(empty.id, empty.name), "Unused account moved to trash");
            db.addSchedule("Caja QA", "expense", 10, "Plan QA", "2026-01-31", "monthly");
            MoneyDb.Scheduled rule = db.scheduled().get(0);
            require(!db.postSchedule(rule, "2026-01-30", "12:00"), "Future plan not posted");
            require(db.postSchedule(rule, "2026-01-31", "12:00"), "Due plan posted");
            require(!db.postSchedule(rule, "2026-01-31", "12:00"), "Same occurrence cannot post again");
            require("2026-02-28".equals(db.scheduled().get(0).due()), "Monthly dates are clamped");
            require(db.postSchedule(db.scheduled().get(0), "2026-02-28", "12:00"), "February occurrence posted");
            require("2026-03-31".equals(db.scheduled().get(0).due()), "Month-end anchor did not drift");
            String[] usd = db.reportSummary("2026-02-01", "2026-02-28").stream().filter(item -> item[0].equals("Banco QA")).findFirst().get();
            require(usd[4].equals("200.00") && usd[9].equals("-5.00") && usd[10].equals("195.00"), "Report separates adjustments and opening balance");
            db.copyDatabaseTo(snapshot, context);
            new MmbakImporter(context).importInto(Uri.fromFile(snapshot), restored);
            require("2026-03-31".equals(restored.scheduled().get(0).due()) && restored.trash().get(0).account, "Native backup preserved local features");
            require(restored.transactionsForDisplayAccount("Banco QA", null, null).stream().anyMatch(item -> item.id == row.id && item.linkedId == row.linkedId), "Native backup preserved IDs");
            require(restored.restoreTrash(restored.trash().get(0)), "Archived account restored from native backup");
            require(restored.accountOptions().stream().anyMatch(item -> item.id == empty.id), "Account restore preserved ID");
            MoneyDb.ImportBundle bundle = db.exportImportBundle();
            restored.replaceFromImport(bundle.accounts, bundle.categories, bundle.transactions, bundle.accountTypes);
            MoneyDb.Row imported = restored.transactionsForDisplayAccount("Caja QA", null, null).stream().filter(MoneyDb.Row::isTransfer).findFirst().get();
            expect(imported.amountReceived, 100);
            require(row.transferRef.equals(imported.transferRef) && row.receivedId.equals(imported.receivedId), "Snapshot bundle preserves both legs");
            benchmark(db);
        } finally {
            context.deleteDatabase(source);
            context.deleteDatabase(target);
            snapshot.delete();
        }
    }

    private void benchmark(MoneyDb db) throws Exception {
        SQLiteDatabase conn = db.getWritableDatabase();
        conn.beginTransaction();
        try (SQLiteStatement insert = conn.compileStatement("INSERT INTO transactions(date,time,account,category,kind,amount,note,description) VALUES(?,'09:00','Caja QA','Gasto','expense',2,'QA-search','')")) {
            for (int i = 0; i < 25000; i++) {
                insert.bindString(1, String.format(java.util.Locale.US, "%04d-%02d-15", 2020 + i % 7, 1 + i % 12));
                insert.executeInsert();
            }
            conn.setTransactionSuccessful();
        } finally {
            conn.endTransaction();
        }
        long start = SystemClock.elapsedRealtime();
        List<MoneyDb.Row> all = db.transactionsForDisplay(null, null);
        require(all.stream().filter(row -> row.note.contains("QA-search")).count() == 25000, "Search can read all expected history");
        require(db.accountFlowTotalsBetween("expense", "2025-01-01", "2025-12-31").size() == 1, "Annual chart query");
        require(!db.recentNotes().isEmpty(), "Recent note lookup");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        List<MoneyDb.Row> year = db.transactionsForDisplay("2025-01-01", "2025-12-31");
        SpreadsheetExchange.writeLedgerReport(out, SpreadsheetExchange.movementRows(year, "PEN", false), "QA", false,
                db.reportSummary("2025-01-01", "2025-12-31"));
        Map<String, String> sheets = new HashMap<>();
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(out.toByteArray()))) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) if (entry.getName().startsWith("xl/worksheets/")) {
                ByteArrayOutputStream content = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int read;
                while ((read = in.read(buffer)) != -1) content.write(buffer, 0, read);
                sheets.put(entry.getName(), new String(content.toByteArray(), StandardCharsets.UTF_8));
            }
        }
        require(sheets.get("xl/worksheets/sheet1.xml").contains("QA-search"), "Export has movement sheet");
        require(sheets.get("xl/worksheets/sheet2.xml").contains("Saldo inicial"), "Export has currency/account summary");
        android.util.Log.i("LedgerChecks", "25,000 rows search, charts and annual Excel in " + (SystemClock.elapsedRealtime() - start) + " ms");
    }

    private void expect(double actual, double expected) {
        require(Math.abs(actual - expected) < 0.00001, "Expected " + expected + " but got " + actual);
    }

    private void require(boolean value, String reason) {
        if (!value) throw new AssertionError(reason);
    }
}
