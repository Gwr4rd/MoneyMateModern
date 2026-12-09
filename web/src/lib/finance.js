export function currency(value, code = "PEN") {
  return new Intl.NumberFormat("es-PE", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 2,
  }).format(value);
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
    if (transaction.kind === "income" || transaction.kind === "transfer") income += amount;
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
      balances.set(transaction.toAccount, (balances.get(transaction.toAccount) || 0) + amount);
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
    totals.set(account, (totals.get(account) || 0) + Number(transaction.amount));
  }
  return [...totals.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
}

export function reportRows(transactions) {
  return transactions.map((transaction) => ({
    Fecha: transaction.date,
    Hora: transaction.time,
    Tipo: transaction.kind === "transfer" ? "Transferencia" : transaction.kind === "income" ? "Ingreso" : "Gasto",
    "Cuenta origen": transaction.account,
    "Cuenta destino o categoria": transaction.kind === "transfer" ? transaction.toAccount : transaction.category,
    Nota: transaction.note,
    Descripcion: transaction.description,
    Importe: Number(transaction.amount),
  }));
}

export function statusReportRows(transactions) {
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
      { ...common, Tipo: "Gasto", Cuenta: transaction.account },
      { ...common, Tipo: "Ingreso", Cuenta: transaction.toAccount },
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
