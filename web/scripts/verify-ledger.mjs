import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { normalizeSnapshot, validateSnapshot } from "../src/lib/backup.js";
import {
  accountBalances, accountReportRows, ADJUSTMENT, filterTransactions, flowRowsByCurrency,
  rangeFor, reconcileAt, recurringDate, reportRows, statusReportRows, summariesByCurrency,
} from "../src/lib/finance.js";

const accounts = [{ name: "Caja QA", currency: "PEN", balance: 500 }, { name: "Banco QA", currency: "USD", balance: 100 }];
const transfer = { id: "old-debit", receivedId: "old-credit", transferRef: "old-ref",
  date: "2026-01-31", time: "10:00", kind: "transfer", account: "Caja QA", toAccount: "Banco QA",
  amount: 380, amountReceived: 100, note: "Cambio", category: "Transferencia" };
const adjustment = { id: "adjustment", date: "2026-02-01", time: "11:00", kind: "expense", account: "Banco QA",
  amount: 5, category: ADJUSTMENT, note: "Diferencia de extracto" };
const expense = { id: "purchase", date: "2026-02-02", time: "11:00", kind: "expense", account: "Caja QA", amount: 2, category: "Gasto" };
const snapshot = { version: 2, currency: "PEN", accounts, transactions: [transfer, adjustment, expense] };
validateSnapshot(snapshot);
const data = normalizeSnapshot(JSON.parse(JSON.stringify(snapshot))).data;
const restoredTransfer = data.transactions.find((row) => row.kind === "transfer");
assert.equal(restoredTransfer.id, transfer.id);
assert.equal(restoredTransfer.receivedId, transfer.receivedId);
assert.equal(restoredTransfer.transferRef, transfer.transferRef);
assert.equal(restoredTransfer.amountReceived, 100);
assert.equal(restoredTransfer.exchangeRate, 100 / 380);
assert.throws(() => validateSnapshot({ ...snapshot, transactions: [{ ...transfer, amountReceived: -1 }] }));
assert.deepEqual(accountBalances(data).map((account) => account.currentBalance), [118, 195]);
assert.deepEqual(reconcileAt(data, "Banco QA", "2026-01-31", 195), { calculated: 200, difference: -5 });
assert.deepEqual(reconcileAt(data, "Banco QA", "2026-02-01", 195), { calculated: 195, difference: 0 });
const byCode = flowRowsByCurrency(data.transactions, accounts, "PEN");
assert.equal(byCode.get("USD").find((row) => row.kind === "income").amount, 100);
assert.equal(byCode.get("PEN").find((row) => row.id === transfer.id).amount, 380);
assert.equal(new Map(summariesByCurrency(data.transactions, accounts, "PEN")).get("USD").expense, 5);
const summary = accountReportRows(data, rangeFor("mensual", "2026-02-15"));
assert.deepEqual(summary.map((row) => [row.Moneda, row["Saldo inicial"], row.Gastos, row["Ajustes netos"], row["Saldo final"]]),
  [["PEN", 120, 2, 0, 118], ["USD", 200, 0, -5, 195]]);
assert.deepEqual([1, 2].map((occurrence) => recurringDate({ first: "2026-01-31", frequency: "monthly", occurrence })), ["2026-02-28", "2026-03-31"]);
assert.equal(recurringDate({ first: "2026-01-31", frequency: "weekly", occurrence: 1 }), "2026-02-07");
assert.equal(statusReportRows([transfer])[1].Importe, 100);
assert.equal(reportRows([transfer])[0]["Importe recibido"], 100);

const start = performance.now();
const largeData = { ...data, transactions: Array.from({ length: 25000 }, (_, i) => ({
  ...expense, id: `test-${i}`, date: `${2020 + i % 7}-${String(1 + i % 12).padStart(2, "0")}-15`, note: i % 3 === 0 ? "prueba" : "otro",
})) };
const reportRange = rangeFor("anual", "2025-12-31");
const filtered = filterTransactions(largeData.transactions, { query: "prueba", account: "Caja QA", range: reportRange });
assert.ok(filtered.length > 1000);
assert.equal(accountBalances(largeData)[0].currentBalance, 500 - 25000 * 2);
const workbook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(reportRows(filtered)), "Movimientos");
XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(accountReportRows(largeData, reportRange)), "Resumen");
const exported = XLSX.read(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
assert.equal(XLSX.utils.sheet_to_json(exported.Sheets.Movimientos).length, filtered.length);
assert.equal(XLSX.utils.sheet_to_json(exported.Sheets.Resumen).length, 2);
console.log(`Ledger checks passed (25,000 transactions, search and XLSX: ${Math.round(performance.now() - start)} ms).`);
