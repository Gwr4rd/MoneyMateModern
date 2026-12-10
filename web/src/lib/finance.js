const formatters = new Map();
export const ADJUSTMENT = "Ajuste de conciliación";

export function currencyCode(value, fallback = "PEN") {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : fallback;
}

export function currency(value, code = "PEN") {
  code = currencyCode(code);
  if (!formatters.has(code)) formatters.set(code, new Intl.NumberFormat("es-PE", {
    style: "currency", currency: code, minimumFractionDigits: 2,
  }));
  return formatters.get(code).format(value);
}

export const receivedAmount = (row) => Number(row.amountReceived ?? row.amount);
export const accountCurrencyMap = (accounts, fallback) => new Map(
  accounts.map((account) => [account.name, currencyCode(account.currency, fallback)]),
);

export function flowRowsByCurrency(transactions, accounts, fallback) {
  const codes = accountCurrencyMap(accounts, fallback);
  const groups = new Map();
  const add = (row) => {
    if (!row.account) return;
    const code = codes.get(row.account) || fallback;
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(row);
  };
  for (const row of transactions) {
    if (row.kind !== "transfer") add(row);
    else {
      add({ ...row, kind: "expense" });
      add({ ...row, kind: "income", account: row.toAccount, amount: receivedAmount(row) });
    }
  }
  return groups;
}

export function summariesByCurrency(transactions, accounts, fallback) {
  const codes = accountCurrencyMap(accounts, fallback);
  const groups = new Map();
  for (const row of transactions) {
    const code = codes.get(row.account) || fallback;
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(row);
  }
  if (!groups.size) groups.set(fallback, []);
  return [...groups].map(([code, rows]) => [code, summary(rows)]);
}

export function reconcileAt(data, accountName, date, observed) {
  const account = data.accounts.find((item) => item.name === accountName);
  if (!account) return null;
  let calculated = Number(account.balance) || 0;
  for (const row of data.transactions) {
    if (row.date > date) continue;
    if (row.account === accountName) calculated += row.kind === "income" ? Number(row.amount) : -Number(row.amount);
    if (row.kind === "transfer" && row.toAccount === accountName) calculated += receivedAmount(row);
  }
  const delta = observed - calculated;
  const difference = Math.sign(delta) * Math.round((Math.abs(delta) + 1e-9) * 100) / 100;
  return { calculated, difference };
}

export function recurringDate(schedule) {
  const [year, month, day] = schedule.first.split("-").map(Number);
  const date = new Date(year, month - 1, 1, 12);
  if (schedule.frequency === "weekly") date.setDate(day + schedule.occurrence * 7);
  else {
    date.setMonth(date.getMonth() + schedule.occurrence, 1);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(day, lastDay));
  }
  return iso(date);
}

export function accountReportRows(data, range) {
  const values = new Map(data.accounts.map((account) => [account.name, {
    Cuenta: account.name, Moneda: currencyCode(account.currency, data.currency),
    Desde: range.start || "", Hasta: range.end || "",
    "Saldo inicial": Number(account.balance) || 0,
    Ingresos: 0, Gastos: 0, "Transferencias enviadas": 0, "Transferencias recibidas": 0, "Ajustes netos": 0,
  }]));
  const add = (name, date, column, amount, sign = 1) => {
    const item = values.get(name);
    if (!item) return;
    if (range.start && date < range.start) item["Saldo inicial"] += amount * sign;
    else if (!range.end || date <= range.end) item[column] += column === "Ajustes netos" ? amount * sign : amount;
  };
  for (const row of data.transactions) {
    const amount = Number(row.amount);
    if (row.kind === "transfer") {
      add(row.account, row.date, "Transferencias enviadas", amount, -1);
      add(row.toAccount, row.date, "Transferencias recibidas", receivedAmount(row));
    } else {
      const incoming = row.kind === "income";
      add(row.account, row.date, row.category === ADJUSTMENT ? "Ajustes netos" : incoming ? "Ingresos" : "Gastos", amount, incoming ? 1 : -1);
    }
  }
  return [...values.values()].map((row) => ({
    ...row,
    "Saldo final": row["Saldo inicial"] + row.Ingresos - row.Gastos
      - row["Transferencias enviadas"] + row["Transferencias recibidas"] + row["Ajustes netos"],
  }));
}

export function rangeFor(scope, anchorValue, language = "es") {
  const candidate = new Date(`${anchorValue}T12:00:00`);
  const anchor = Number.isNaN(candidate.getTime()) ? new Date() : candidate;
  if (scope === "todo") {
    const label = language === "en" ? "All" : language === "pt" ? "Tudo" : language === "fr" ? "Tout" : "Total";
    return { start: null, end: null, label };
  }
  const start = new Date(anchor);
  const end = new Date(anchor);
  if (scope === "anual") {
    start.setMonth(0, 1);
    end.setMonth(11, 31);
    return { start: iso(start), end: iso(end), label: String(anchor.getFullYear()) };
  }
  if (scope === "semestral") {
    const firstMonth = anchor.getMonth() < 6 ? 0 : 6;
    start.setMonth(firstMonth, 1);
    end.setMonth(firstMonth + 6, 0);
    const monthFormatter = new Intl.DateTimeFormat(locale(language), { month: "short" });
    return {
      start: iso(start),
      end: iso(end),
      label: `${monthFormatter.format(start)} - ${monthFormatter.format(end)} ${anchor.getFullYear()}`,
    };
  }
  if (scope === "semanal") {
    const day = start.getDay();
    start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
    end.setTime(start.getTime());
    end.setDate(end.getDate() + 6);
    return { start: iso(start), end: iso(end), label: `${shortDate(start, language)} - ${shortDate(end, language)}` };
  }
  if (scope === "diario") {
    return { start: iso(start), end: iso(end), label: longDate(start, language) };
  }
  start.setDate(1);
  end.setMonth(end.getMonth() + 1, 0);
  return { start: iso(start), end: iso(end), label: monthLabel(start, language) };
}

export function inRange(transaction, range) {
  if (!range.start || !range.end) return true;
  return transaction.date >= range.start && transaction.date <= range.end;
}

export function filterTransactions(transactions, filters) {
  const query = filters.query.trim().toLocaleLowerCase("es");
  return transactions.filter((transaction) => {
    if (!inRange(transaction, filters.range)) return false;
    if (filters.account && transaction.account !== filters.account && transaction.toAccount !== filters.account) return false;
    if (!query) return true;
    const searchable = [
      transaction.date,
      transaction.time,
      transaction.kind,
      transaction.account,
      transaction.toAccount,
      transaction.category,
      transaction.note,
      transaction.description,
      String(transaction.amount),
      String(transaction.amountReceived ?? ""),
    ].join(" ").toLocaleLowerCase("es");
    return searchable.includes(query);
  });
}

export function summary(transactions) {
  let income = 0;
  let expense = 0;
  let transfer = 0;
  for (const transaction of transactions) {
    if (transaction.kind === "income") income += Number(transaction.amount);
    if (transaction.kind === "expense") expense += Number(transaction.amount);
    if (transaction.kind === "transfer") transfer += Number(transaction.amount);
  }
  return { income, expense, transfer, balance: income - expense };
}

export function accountFlowsByType(transactions, accounts) {
  const types = new Map(accounts.map(({ name, type }) => [name, type]));
  const flows = new Map();
  for (const kind of ["income", "expense"]) {
    for (const { label, value } of accountFlowTotals(transactions, kind)) {
      const row = flows.get(label) || { label, type: types.get(label) || "Cuentas de Banco", income: 0, expense: 0 };
      row[kind] = value;
      flows.set(label, row);
    }
  }
  return [...flows.values()].sort((a, b) =>
    Number(b.type === "Efectivo") - Number(a.type === "Efectivo") || a.type.localeCompare(b.type) || a.label.localeCompare(b.label));
}

export function statusSummary(transactions) {
  let income = 0;
  let expense = 0;
  for (const transaction of transactions) {
    const amount = Number(transaction.amount) || 0;
    if (transaction.kind === "income" || transaction.kind === "transfer") income += transaction.kind === "transfer" ? receivedAmount(transaction) : amount;
    if (transaction.kind === "expense" || transaction.kind === "transfer") expense += amount;
  }
  return { income, expense, balance: income - expense };
}

export function accountBalances(data) {
  const balances = new Map(data.accounts.map((account) => [account.name, Number(account.balance) || 0]));
  for (const transaction of data.transactions) {
    const amount = Number(transaction.amount) || 0;
    if (transaction.kind === "income") balances.set(transaction.account, (balances.get(transaction.account) || 0) + amount);
    if (transaction.kind === "expense") balances.set(transaction.account, (balances.get(transaction.account) || 0) - amount);
    if (transaction.kind === "transfer") {
      balances.set(transaction.account, (balances.get(transaction.account) || 0) - amount);
      balances.set(transaction.toAccount, (balances.get(transaction.toAccount) || 0) + receivedAmount(transaction));
    }
  }
  return data.accounts.map((account) => ({ ...account, currentBalance: balances.get(account.name) || 0 }));
}

export function categoryTotals(transactions, kind) {
  const totals = new Map();
  for (const transaction of transactions) {
    if (transaction.kind !== kind && transaction.kind !== "transfer") continue;
    const category = transaction.kind === "transfer" ? "Transferencia" : transaction.category;
    totals.set(category, (totals.get(category) || 0) + Number(transaction.amount));
  }
  return [...totals.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((left, right) => right.value - left.value);
}

export function accountFlowTotals(transactions, kind) {
  const totals = new Map();
  for (const transaction of transactions) {
    let account = "";
    if (transaction.kind === kind) account = transaction.account;
    if (transaction.kind === "transfer") {
      account = kind === "income" ? transaction.toAccount : transaction.account;
    }
    if (!account) continue;
    const amount = transaction.kind === "transfer" && kind === "income" ? receivedAmount(transaction) : Number(transaction.amount);
    totals.set(account, (totals.get(account) || 0) + amount);
  }
  return [...totals.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
}

export function reportRows(transactions, codes = new Map(), fallback = "PEN") {
  return transactions.map((transaction) => ({
    Fecha: transaction.date,
    Hora: transaction.time,
    Tipo: transaction.kind === "transfer" ? "Transferencia" : transaction.kind === "income" ? "Ingreso" : "Gasto",
    "Cuenta origen": transaction.account,
    "Cuenta destino o categoria": transaction.kind === "transfer" ? transaction.toAccount : transaction.category,
    Nota: transaction.note,
    Descripcion: transaction.description,
    Importe: Number(transaction.amount),
    Moneda: codes.get(transaction.account) || fallback,
    "Importe recibido": transaction.kind === "transfer" ? receivedAmount(transaction) : undefined,
    "Moneda destino": transaction.kind === "transfer" ? (codes.get(transaction.toAccount) || fallback) : undefined,
    "Tipo de cambio": transaction.kind === "transfer" ? receivedAmount(transaction) / Number(transaction.amount) : undefined,
  }));
}

export function statusReportRows(transactions, codes = new Map(), fallback = "PEN") {
  return transactions.flatMap((transaction) => {
    if (transaction.kind !== "transfer") return [{
      Fecha: transaction.date,
      Hora: transaction.time,
      Tipo: transaction.kind === "income" ? "Ingreso" : "Gasto",
      Cuenta: transaction.account,
      Categoria: transaction.category,
      Nota: transaction.note,
      Descripcion: transaction.description,
      Importe: Number(transaction.amount),
      Moneda: codes.get(transaction.account) || fallback,
    }];
    const common = {
      Fecha: transaction.date,
      Hora: transaction.time,
      Categoria: "Transferencia",
      Nota: transaction.note,
      Descripcion: transaction.description,
      Importe: Number(transaction.amount),
    };
    return [
      { ...common, Tipo: "Gasto", Cuenta: transaction.account, Moneda: codes.get(transaction.account) || fallback },
      { ...common, Tipo: "Ingreso", Cuenta: transaction.toAccount, Importe: receivedAmount(transaction), Moneda: codes.get(transaction.toAccount) || fallback },
    ];
  });
}

export function iso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function today() {
  return iso(new Date());
}

function shortDate(date, language) {
  return new Intl.DateTimeFormat(locale(language), { day: "2-digit", month: "short" }).format(date);
}

function longDate(date, language) {
  return new Intl.DateTimeFormat(locale(language), { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function monthLabel(date, language) {
  return new Intl.DateTimeFormat(locale(language), { month: "short", year: "numeric" }).format(date);
}

function locale(language) {
  return language === "en" ? "en-US" : language === "pt" ? "pt-BR" : language === "fr" ? "fr-FR" : "es-PE";
}
