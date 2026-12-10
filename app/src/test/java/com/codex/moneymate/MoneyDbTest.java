package com.codex.moneymate;

import android.content.Context;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import java.util.Collections;
import java.util.List;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 29)
public class MoneyDbTest {
    private MoneyDb db;
    private Context context;

    @Before public void setUp() {
        context = RuntimeEnvironment.getApplication();
        context.deleteDatabase("regression.sqlite");
        db = new MoneyDb(context, "regression.sqlite");
        db.replaceFromImport(List.of(new ImportedAccount("Banco", 100, "PEN"),
                new ImportedAccount("Efectivo", 10, "PEN")), Collections.emptyList(), Collections.emptyList());
    }
    @After public void tearDown() { db.close(); context.deleteDatabase("regression.sqlite"); }

    private double balance(String name) {
        return db.accountTotals().stream().filter(a -> a.name.equals(name)).findFirst().orElseThrow().balance;
    }

    @Test public void incomeExpenseAndTransferPreserveCombinedBalance() {
        db.addTransaction("2026-12-01", "09:00", "Banco", "Sueldo", "income", 50, "Ingreso", "");
        db.addTransaction("2026-12-01", "10:00", "Efectivo", "Comida", "expense", 5, "Compra", "");
        db.addTransfer("2026-12-01", "11:00", "Banco", "Efectivo", 20, "Retiro", "");
        assertEquals(130, balance("Banco"), 0.001);
        assertEquals(25, balance("Efectivo"), 0.001);
        assertEquals(3, db.transactionsForDisplay(null, null).size());
    }

    @Test public void editingAndDeletingTransferUpdatesBothSides() {
        db.addTransfer("2026-12-01", "11:00", "Banco", "Efectivo", 20, "Retiro", "");
        MoneyDb.Row transfer = db.transactionsForDisplay(null, null).get(0);
        db.updateTransfer(transfer, "2026-12-02", "12:00", "Banco", "Efectivo", 35, 35, "Editado", "");
        assertEquals(65, balance("Banco"), 0.001);
        assertEquals(45, balance("Efectivo"), 0.001);
        db.deleteMovement(db.transactionsForDisplay(null, null).get(0));
        assertEquals(100, balance("Banco"), 0.001);
        assertEquals(10, balance("Efectivo"), 0.001);
        assertTrue(db.allTransactions().isEmpty());
    }

    @Test public void backupRoundTripPreservesTransfersIdsAndBalances() {
        db.addTransfer("2026-12-01", "11:00", "Banco", "Efectivo", 20, "Retiro", "Detalle");
        MoneyDb.ImportBundle bundle = db.exportImportBundle();
        String id = db.transactionsForDisplay(null, null).get(0).syncId;
        db.replaceFromImport(bundle.accounts, bundle.categories, bundle.transactions, bundle.accountTypes);
        assertEquals(80, balance("Banco"), 0.001);
        assertEquals(30, balance("Efectivo"), 0.001);
        assertEquals(1, db.transactionsForDisplay(null, null).size());
        assertEquals(id, db.transactionsForDisplay(null, null).get(0).syncId);
        assertEquals("ok", db.sqliteIntegrityCheck());
    }
}
