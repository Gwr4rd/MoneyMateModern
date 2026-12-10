import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { Header, MobileNav, SideNav } from "./components/AppChrome";
import { AccountsPanel } from "./components/AccountsPanel";
import {
  AccountDialog,
  AboutDialog,
  BackupDialog,
  CurrencyDialog,
  MetadataDialog,
  LanguageDialog,
  MovementDialog,
  ReconcileDialog,
  RecurringDialog,
  ReportDialog,
  SyncDialog,
  TrashDialog,
} from "./components/Dialogs";
import { Filters, TransactionPeriods } from "./components/Filters";
import { StatusPanel } from "./components/StatusPanel";
import { Summary } from "./components/Summary";
import { TransactionList } from "./components/TransactionList";
import { APP_VERSION, seedData, STORAGE_KEY } from "./data";
import { t } from "./i18n";
import {
  accountBalances,
  accountCurrencyMap,
  accountReportRows,
  ADJUSTMENT,
  filterTransactions,
  inRange,
  rangeFor,
  reconcileAt,
  recurringDate,
  reportRows,
  statusReportRows,
  summariesByCurrency,
  today,
} from "./lib/finance";
import { IMPORT_UNDO_KEY, normalizeSnapshot, validateSnapshot } from "./lib/backup";
import {
  createAccount,
  downloadSnapshot,
  getCurrentUser,
  signIn,
  signOut,
  SYNC_CONFLICT_KEY,
  SYNC_PENDING_KEY,
  SYNC_REMOTE_KEY,
  SnapshotConflict,
  uploadSnapshot,
} from "./lib/supabase";

export default function App() {
  const [data, setData] = useState(loadData);
  const [storageError, setStorageError] = useState(false);
  const [active, setActive] = useState("transactions");
  const [dark, setDark] = useState(() => localStorage.getItem("moneymate-theme") === "dark");
  const [language, setLanguage] = useState(() => localStorage.getItem("moneymate-language") || "es");
  const [filters, setFilters] = useState({ query: "", account: "", anchor: latestDate(data.transactions) });
  const [scope, setScope] = useState("diario");
  const [statusScope, setStatusScope] = useState("mensual");
  const [statusAnchor, setStatusAnchor] = useState(() => latestDate(data.transactions));
  const [showHiddenAccounts, setShowHiddenAccounts] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [syncUser, setSyncUser] = useState(null);
  const [syncRevision, setSyncRevision] = useState(0);
  const [syncConflict, setSyncConflict] = useState(() => localStorage.getItem(SYNC_CONFLICT_KEY) === "1");
  const searchRef = useRef(null);
  const syncTimerRef = useRef(null);
  const syncOperationRef = useRef(false);
  const localRevisionRef = useRef(0);

  useEffect(() => {
    if (data.unreadable) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [data]);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("moneymate-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    localStorage.setItem("moneymate-language", language);
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((user) => {
        if (!active) return;
        setSyncUser(user);
        if (user && localStorage.getItem(SYNC_PENDING_KEY) === "1") {
          setSyncRevision((value) => value + 1);
        }
      })
      .catch((error) => active && setSyncMessage(error.message));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!syncUser || syncRevision === 0 || syncConflict || data.unreadable) return undefined;
    const localRevision = localRevisionRef.current;
    window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(async () => {
      if (syncOperationRef.current) {
        setSyncRevision((value) => value + 1);
        return;
      }
      syncOperationRef.current = true;
      try {
        const result = await uploadSnapshot(portableData(data), localStorage.getItem(SYNC_REMOTE_KEY) || "");
        if (result?.updated_at) localStorage.setItem(SYNC_REMOTE_KEY, result.updated_at);
        if (localRevision === localRevisionRef.current) {
          localStorage.removeItem(SYNC_PENDING_KEY);
          setSyncMessage("Cambios guardados automáticamente.");
        }
      } catch (error) {
        if (error instanceof SnapshotConflict) {
          localStorage.setItem(SYNC_CONFLICT_KEY, "1");
          setSyncConflict(true);
          setSyncMessage("Hay cambios locales y en la nube. Abre Sincronización y elige qué copia conservar.");
          return;
        }
        localStorage.setItem(SYNC_PENDING_KEY, "1");
        setSyncMessage(`Sincronización pendiente: ${error.message}`);
        syncTimerRef.current = window.setTimeout(
          () => setSyncRevision((value) => value + 1),
          15000,
        );
      } finally {
        syncOperationRef.current = false;
      }
    }, 900);
    return () => window.clearTimeout(syncTimerRef.current);
  }, [syncRevision, syncUser, syncConflict]);

  useEffect(() => {
    if (!syncUser) return undefined;
    let active = true;
    async function pollCloud() {
      if (!active || syncOperationRef.current || localStorage.getItem(SYNC_PENDING_KEY) === "1"
          || localStorage.getItem(SYNC_CONFLICT_KEY) === "1") return;
      syncOperationRef.current = true;
      try {
        const remote = await downloadSnapshot();
        if (!active || localStorage.getItem(SYNC_PENDING_KEY) === "1") return;
        const previous = localStorage.getItem(SYNC_REMOTE_KEY) || "";
        if (!previous) {
          localStorage.setItem(SYNC_CONFLICT_KEY, "1");
          setSyncConflict(true);
          setSyncMessage("Ya existe una copia en Supabase. Elige qué copia conservar.");
        } else if (remote.updated_at && remote.updated_at !== previous) {
          validateSnapshot(remote.data);
          setData((current) => current.unreadable ? current : { ...current, ...normalizeSnapshot(remote.data).data });
          localStorage.setItem(SYNC_REMOTE_KEY, remote.updated_at);
          setSyncMessage("Cambios recientes recibidos desde Supabase.");
        }
      } catch (error) {
        if (!String(error.message).includes("Todavia no existe")) {
          setSyncMessage(`No se pudo comprobar la nube: ${error.message}`);
        }
      } finally {
        syncOperationRef.current = false;
      }
    }
    const firstCheck = window.setTimeout(pollCloud, 2500);
    const interval = window.setInterval(pollCloud, 30000);
    return () => {
      active = false;
      window.clearTimeout(firstCheck);
      window.clearInterval(interval);
    };
  }, [syncUser]);

  const range = useMemo(() => rangeFor(scope === "diario" ? "todo" : scope, filters.anchor, language), [scope, filters.anchor, language]);
  const deferredQuery = useDeferredValue(filters.query);
  const visibleTransactions = useMemo(
    () => filterTransactions(data.transactions, { query: deferredQuery, account: filters.account, range }),
    [data.transactions, deferredQuery, filters.account, range],
  );
  const summaryValues = useMemo(() => summariesByCurrency(scope === "todo" ? data.transactions : visibleTransactions, data.accounts, data.currency),
    [scope, data.transactions, data.accounts, data.currency, visibleTransactions]);
  const accounts = useMemo(() => accountBalances(data), [data]);
  const accountCodes = useMemo(() => accountCurrencyMap(data.accounts, data.currency), [data.accounts, data.currency]);
  const trash = data.localTrash || [];
  const plans = data.localPlans || [];

  function navigate(next) {
    setActive(next);
    window.scrollTo(0, 0);
  }

  function openSearch() {
    setActive("transactions");
    if (scope === "todo") setScope("diario");
    requestAnimationFrame(() => searchRef.current?.querySelector("input")?.focus());
  }

  function commitData(update, closeDialog = true) {
    localRevisionRef.current += 1;
    localStorage.setItem(SYNC_PENDING_KEY, "1");
    setData(update);
    setSyncRevision((value) => value + 1);
    if (closeDialog) setDialog(null);
  }

  function saveMovement(transaction) {
    commitData((current) => {
      const exists = current.transactions.some((item) => item.id === transaction.id);
      const transactions = exists
        ? current.transactions.map((item) => item.id === transaction.id ? transaction : item)
        : [transaction, ...current.transactions];
      return { ...current, transactions: transactions.sort(sortTransactions) };
    });
    setFilters((current) => ({ ...current, anchor: transaction.date }));
  }

  function deleteMovement(transaction) {
    if (!window.confirm(t("¿Enviar este movimiento a la papelera?", language))) return;
    const key = crypto.randomUUID();
    commitData((current) => ({
      ...current,
      transactions: current.transactions.filter((item) => item.id !== transaction.id),
      localTrash: [{ key, type: "movement", item: transaction }, ...(current.localTrash || [])],
    }), false);
  }

  function reconcile(account, date, actual, reason) {
    const values = reconcileAt(data, account.name, date, actual);
    if (!values || !Number.isFinite(values.difference)) return;
    if (!values.difference) {
      window.alert(t("El saldo coincide.", language));
      setDialog(null);
      return;
    }
    saveMovement({ id: crypto.randomUUID(), date, time: new Date().toTimeString().slice(0, 5), kind: values.difference > 0 ? "income" : "expense",
      account: account.name, toAccount: "", category: ADJUSTMENT, amount: Math.abs(values.difference), note: reason, description: "" });
  }

  function restoreTrash(key) {
    const entry = trash.find((item) => item.key === key);
    if (!entry) return;
    const { item } = entry;
    if (entry.type === "account" ? data.accounts.some((account) => canonicalName(account.name) === canonicalName(item.name)) :
      data.transactions.some((row) => row.id === item.id) || !accountCodes.has(item.account) || (item.toAccount && !accountCodes.has(item.toAccount))) {
      window.alert(t("No se pudo restaurar. Verifica las cuentas o si el elemento ya existe.", language));
      return;
    }
    commitData((current) => ({
      ...current,
      accounts: entry.type === "account" ? [...current.accounts, item] : current.accounts,
      accountTypes: entry.type === "account" ? [...new Set([...(current.accountTypes || []), item.type])] : current.accountTypes,
      transactions: entry.type === "movement" ? [...current.transactions, item].sort(sortTransactions) : current.transactions,
      localTrash: (current.localTrash || []).filter((value) => value.key !== key),
    }), false);
  }

  function addPlan(plan) {
    const item = { ...plan, key: crypto.randomUUID(), occurrence: 0 };
    setData((current) => ({ ...current, localPlans: [...(current.localPlans || []), item] }));
  }

  function cancelPlan(plan) {
    if (window.confirm(t("¿Cancelar este plan? Los movimientos ya registrados se conservan.", language))) {
      setData((current) => ({ ...current, localPlans: (current.localPlans || []).filter((item) => item.key !== plan.key) }));
    }
  }

  function postPlan(plan) {
    const date = recurringDate(plan);
    if (date > today() || !accountCodes.has(plan.account)) return;
    const item = { id: `${plan.key}:${plan.occurrence}`, date, time: new Date().toTimeString().slice(0, 5),
      kind: plan.kind, account: plan.account, toAccount: "", category: plan.kind === "income" ? "Ingreso" : "Gasto",
      amount: plan.amount, note: plan.note, description: "" };
    commitData((current) => {
      if (!(current.localPlans || []).some((value) => value.key === plan.key && value.occurrence === plan.occurrence)) return current;
      return { ...current,
        localPlans: current.localPlans.map((value) => value.key === plan.key ? { ...value, occurrence: value.occurrence + 1 } : value),
        transactions: current.transactions.some((value) => value.id === item.id) ? current.transactions : [...current.transactions, item].sort(sortTransactions),
      };
    }, false);
  }

  function saveAccount(account) {
    const originalName = account.originalName;
    const duplicate = data.accounts.some((item) => item.name !== originalName && canonicalName(item.name) === canonicalName(account.name));
    if (duplicate) {
      window.alert(t("Ya existe una cuenta con ese nombre.", language));
      return;
    }
    if (trash.some((entry) => entry.type === "account" && canonicalName(entry.item.name) === canonicalName(account.name))) {
      window.alert(t("Restaura primero la cuenta desde la papelera.", language));
      return;
    }
    if (originalName && accountCodes.get(originalName) !== account.currency &&
      (data.transactions.some((row) => hasAccount(row, originalName)) || plans.some((plan) => plan.account === originalName)
        || trash.some((entry) => entry.type === "movement" && hasAccount(entry.item, originalName)))) {
      window.alert(t("No se puede cambiar la moneda de una cuenta con historial.", language));
      return;
    }
    commitData((current) => {
      const clean = { ...account };
      delete clean.originalName;
      delete clean.newType;
      const accounts = originalName
        ? current.accounts.map((item) => item.name === originalName ? clean : item)
        : [...current.accounts, clean];
      const transactions = originalName && originalName !== clean.name
        ? current.transactions.map((item) => ({
            ...item,
            account: item.account === originalName ? clean.name : item.account,
            toAccount: item.toAccount === originalName ? clean.name : item.toAccount,
          }))
        : current.transactions;
      const accountTypes = [...new Set([...(current.accountTypes || []), clean.type])];
      const renamed = originalName && originalName !== clean.name;
      const localPlans = renamed ? (current.localPlans || []).map((plan) => plan.account === originalName ? { ...plan, account: clean.name } : plan) : current.localPlans;
      const localTrash = renamed ? (current.localTrash || []).map((entry) => entry.type === "account" ? entry : { ...entry,
        item: { ...entry.item, account: entry.item.account === originalName ? clean.name : entry.item.account,
          toAccount: entry.item.toAccount === originalName ? clean.name : entry.item.toAccount },
      }) : current.localTrash;
      return { ...current, accountTypes, accounts, transactions, localPlans, localTrash };
    });
  }

  function saveAccountType(original, name) {
    const clean = name.trim();
    if (!clean) return;
    commitData((current) => ({
      ...current,
      accountTypes: original
        ? [...new Set((current.accountTypes || []).map((type) => type === original ? clean : type))]
        : [...new Set([...(current.accountTypes || []), clean])],
      accounts: original
        ? current.accounts.map((account) => account.type === original ? { ...account, type: clean } : account)
        : current.accounts,
    }), false);
  }

  function deleteAccountType(type) {
    if (data.accounts.some((account) => account.type === type)) {
      window.alert(t("No se puede eliminar un tipo que tiene cuentas.", language));
      return;
    }
    commitData((current) => ({
      ...current,
      accountTypes: (current.accountTypes || []).filter((item) => item !== type),
    }), false);
  }

  function toggleAccountHidden(account) {
    commitData((current) => ({
      ...current,
      accounts: current.accounts.map((item) => item.name === account.name ? { ...item, hidden: !item.hidden } : item),
    }), false);
  }

  function deleteAccount(account) {
    if (plans.some((plan) => plan.account === account.name)) {
      window.alert(t("Cancela los movimientos previstos de esta cuenta antes de eliminarla.", language));
      return;
    }
    if (data.transactions.some((item) => hasAccount(item, account.name))) {
      if (!account.hidden && window.confirm(t("Esta cuenta tiene movimientos. ¿Ocultarla y conservar su historial?", language))) toggleAccountHidden(account);
      else if (account.hidden) window.alert(t("No se puede eliminar una cuenta que tiene movimientos.", language));
      return;
    }
    if (!window.confirm(`${t("Enviar a la papelera", language)}: ${account.name}?`)) return;
    const { currentBalance, ...item } = account;
    const key = crypto.randomUUID();
    commitData((current) => ({
      ...current,
      accounts: current.accounts.filter((item) => item.name !== account.name),
      localTrash: [{ key, type: "account", item }, ...(current.localTrash || [])],
    }), false);
  }

  function saveCurrency(currencyCode) {
    commitData((current) => ({
      ...current,
      currency: currencyCode,
    }));
  }

  async function syncLogin(email, password) {
    setSyncBusy(true);
    setSyncMessage("");
    syncOperationRef.current = true;
    try {
      const result = await signIn(email, password);
      setSyncUser(result.user);
      setSyncMessage("Cuenta conectada. La sesión permanecerá activa.");
      if (localStorage.getItem(SYNC_PENDING_KEY) === "1") {
        setSyncRevision((value) => value + 1);
      }
    } catch (error) {
      setSyncMessage(error.message);
    } finally {
      syncOperationRef.current = false;
      setSyncBusy(false);
    }
  }

  async function syncUpload() {
    if (syncOperationRef.current) return;
    if (syncConflict && !window.confirm(t("¿Reemplazar la copia de la nube con los cambios locales?", language))) return;
    const revision = localRevisionRef.current;
    setSyncBusy(true);
    setSyncMessage("");
    syncOperationRef.current = true;
    try {
      const result = await uploadSnapshot(portableData(data), syncConflict ? undefined : localStorage.getItem(SYNC_REMOTE_KEY) || "");
      if (result?.updated_at) localStorage.setItem(SYNC_REMOTE_KEY, result.updated_at);
      if (revision === localRevisionRef.current) localStorage.removeItem(SYNC_PENDING_KEY);
      localStorage.removeItem(SYNC_CONFLICT_KEY);
      setSyncConflict(false);
      setSyncMessage("Copia subida correctamente.");
    } catch (error) {
      if (error instanceof SnapshotConflict) {
        localStorage.setItem(SYNC_CONFLICT_KEY, "1");
        setSyncConflict(true);
        setSyncMessage("Hay cambios en la nube. Elige qué copia conservar.");
        return;
      }
      localStorage.setItem(SYNC_PENDING_KEY, "1");
      setSyncMessage(error.message);
    } finally {
      syncOperationRef.current = false;
      setSyncBusy(false);
    }
  }

  async function syncDownload() {
    if (syncOperationRef.current) return;
    if (!window.confirm(t("La copia de Supabase reemplazara los datos guardados en este navegador.", language))) return;
    const revision = localRevisionRef.current;
    setSyncBusy(true);
    setSyncMessage("");
    syncOperationRef.current = true;
    try {
      const remote = await downloadSnapshot();
      if (revision !== localRevisionRef.current) throw new Error("Hay cambios posteriores a la confirmación. Vuelve a descargar la copia.");
      validateSnapshot(remote.data);
      setData((current) => ({ ...current, ...normalizeSnapshot(remote.data).data }));
      if (remote.updated_at) localStorage.setItem(SYNC_REMOTE_KEY, remote.updated_at);
      localStorage.removeItem(SYNC_PENDING_KEY);
      localStorage.removeItem(SYNC_CONFLICT_KEY);
      setSyncConflict(false);
      setSyncMessage("Datos descargados correctamente.");
    } catch (error) {
      setSyncMessage(error.message);
    } finally {
      syncOperationRef.current = false;
      setSyncBusy(false);
    }
  }

  async function syncCreateAccount(email, password) {
    setSyncBusy(true);
    setSyncMessage("");
    syncOperationRef.current = true;
    try {
      const result = await createAccount(email, password);
      if (result.session?.user) setSyncUser(result.session.user);
      setSyncMessage(result.session
        ? "Cuenta creada y conectada. La sesión permanecerá activa."
        : "Cuenta creada. Revisa tu correo para confirmarla antes de iniciar sesion.");
    } catch (error) {
      setSyncMessage(error.message);
    } finally {
      syncOperationRef.current = false;
      setSyncBusy(false);
    }
  }

  async function syncSignOut() {
    setSyncBusy(true);
    syncOperationRef.current = true;
    try {
      await signOut();
      setSyncUser(null);
      setSyncConflict(false);
      setSyncMessage("Sesión cerrada en este navegador.");
    } catch (error) {
      setSyncMessage(error.message);
    } finally {
      syncOperationRef.current = false;
      setSyncBusy(false);
    }
  }

  async function syncConfigSaved() {
    setSyncConflict(localStorage.getItem(SYNC_CONFLICT_KEY) === "1");
    try {
      setSyncUser(await getCurrentUser());
    } catch {
      setSyncUser(null);
    }
  }

  async function exportReport(reportScope, anchor, format) {
    const reportRange = rangeFor(reportScope, anchor, language);
    const rows = data.transactions.filter((transaction) => inRange(transaction, reportRange));
    const XLSX = await import("xlsx");
    const worksheet = XLSX.utils.json_to_sheet(reportRows(rows, accountCodes, data.currency));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Reporte");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(accountReportRows(data, reportRange)), "Resumen por cuenta");
    const extension = format === "xls" ? "xls" : "xlsx";
    XLSX.writeFile(workbook, `moneymate_reporte_${reportScope}_${anchor}.${extension}`, {
      bookType: format === "xls" ? "biff8" : "xlsx",
    });
    setDialog(null);
  }

  async function exportStatus(reportScope, anchor) {
    const reportRange = rangeFor(reportScope, anchor, language);
    const rows = data.transactions.filter((transaction) => inRange(transaction, reportRange));
    const XLSX = await import("xlsx");
    const worksheet = XLSX.utils.json_to_sheet(statusReportRows(rows, accountCodes, data.currency));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Estado");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(accountReportRows(data, reportRange)), "Resumen por cuenta");
    XLSX.writeFile(workbook, `moneymate_estado_${reportScope}_${anchor}.xlsx`);
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(portableData(data), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `control-financiero-${today()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function applyBackupImport(nextData) {
    localStorage.setItem(IMPORT_UNDO_KEY, JSON.stringify(data));
    commitData(nextData);
    const anchor = latestDate(nextData.transactions);
    setFilters((current) => ({ ...current, anchor, account: "", query: "" }));
  }

  function undoBackupImport() {
    if (!window.confirm(t("Se reemplazarán los datos actuales por la copia anterior a la última importación.", language))) return;
    try {
      const previous = JSON.parse(localStorage.getItem(IMPORT_UNDO_KEY));
      if (!previous) return;
      const restored = normalizeSnapshot(previous).data;
      localStorage.removeItem(IMPORT_UNDO_KEY);
      commitData(restored);
      setFilters((current) => ({ ...current, anchor: latestDate(restored.transactions), account: "", query: "" }));
    } catch {
      localStorage.removeItem(IMPORT_UNDO_KEY);
    }
  }

  if (data.unreadable) return <main className="empty-state" role="alert">{t("No se pudieron leer los datos locales. No se sobrescribió el respaldo del navegador.", language)}</main>;

  return (
    <div className="app-shell">
      <Header
        active={active}
        dark={dark}
        language={language}
        onNav={navigate}
        onTheme={() => setDark((value) => !value)}
        onCurrency={() => setDialog("currency")}
        onSearch={openSearch}
        onNew={() => setDialog("movement")}
        onReport={() => setDialog("report")}
        onData={() => setDialog("backup")}
        onTrash={() => setDialog("trash")}
        onSync={() => { setSyncMessage(""); setDialog("sync"); }}
        onManage={() => { navigate("accounts"); setDialog("metadata"); }}
        onLanguage={() => setDialog("language")}
        onAbout={() => setDialog("about")}
      />
      <div className="app-body">
        <SideNav active={active} onChange={navigate} language={language} />
        <main className="main-content">
          {storageError ? <p role="alert">{t("No se pudieron guardar los cambios en este navegador. Exporta un respaldo.", language)}</p> : null}
          {syncUser && (syncConflict || localStorage.getItem(SYNC_PENDING_KEY) === "1") ? (
            <button type="button" className="sync-indicator" onClick={() => setDialog("sync")}>
              {t(syncConflict ? "Conflicto de sincronización" : "Sincronización pendiente", language)}
            </button>
          ) : null}
          {active === "transactions" ? (
            <>
              <h1 className="page-heading">{t("Transacciones", language)}</h1>
              <TransactionPeriods value={scope} onChange={setScope} language={language} />
              <button className="mobile-new" onClick={() => setDialog("movement")}><Plus size={20} /> {t("Nuevo movimiento", language)}</button>
              <button className="section-secondary planned-button" onClick={() => setDialog("recurring")}><CalendarClock size={17} /> {t("Movimientos previstos", language)}</button>
              {scope !== "todo" ? <div ref={searchRef}>
                <Filters
                  filters={filters}
                  accounts={data.accounts}
                  scope={scope}
                  onChange={setFilters}
                  onClear={() => setFilters({ query: "", account: "", anchor: today() })}
                  language={language}
                />
              </div> : null}
              {scope !== "diario" ? <div className="period-summary">
                <h2>{range.label}</h2>
                {summaryValues.map(([code, value]) => <div key={code}>
                  {summaryValues.length > 1 ? <h3>{code}</h3> : null}
                  <Summary value={value} currencyCode={code} language={language} />
                </div>)}
              </div> : null}
              {scope !== "todo" ? <TransactionList
                key={JSON.stringify([scope, filters.account, deferredQuery, scope === "diario" ? "" : filters.anchor])}
                transactions={visibleTransactions}
                currencyCode={data.currency}
                accountCodes={accountCodes}
                onEdit={(transaction) => setDialog({ type: "movement", mode: "edit", item: transaction })}
                onCopy={(transaction) => setDialog({ type: "movement", mode: "copy", item: transaction })}
                onDelete={deleteMovement}
                language={language}
              /> : null}
            </>
          ) : null}
          {active === "status" ? (
            <StatusPanel
              data={data}
              scope={statusScope}
              anchor={statusAnchor}
              onScope={setStatusScope}
              onAnchor={setStatusAnchor}
              onExport={exportStatus}
              language={language}
            />
          ) : null}
          {active === "accounts" ? (
            <AccountsPanel
              accounts={accounts}
              currencyCode={data.currency}
              full
              showHidden={showHiddenAccounts}
              onShowHidden={() => setShowHiddenAccounts((value) => !value)}
              onAdd={() => setDialog({ type: "account" })}
              onManage={() => setDialog("metadata")}
              onEdit={(account) => setDialog({ type: "account", item: account })}
              onReconcile={(account) => setDialog({ type: "reconcile", item: account })}
              onToggleHidden={toggleAccountHidden}
              onDelete={deleteAccount}
              onSelect={(account) => {
                setFilters((current) => ({ ...current, account: account.name, query: "" }));
                setScope("diario");
                navigate("transactions");
              }}
              language={language}
            />
          ) : null}
        </main>
      </div>
      <MobileNav active={active} onChange={navigate} language={language} />
      {(dialog === "movement" || dialog?.type === "movement") ? (
        <MovementDialog
          data={data}
          initial={dialog?.item || null}
          mode={dialog?.mode || "new"}
          onClose={() => setDialog(null)}
          onSave={saveMovement}
          language={language}
        />
      ) : null}
      {dialog?.type === "account" ? (
        <AccountDialog
          account={dialog.item || null}
          currencyCode={data.currency}
          onClose={() => setDialog(null)}
          onSave={saveAccount}
          accountTypes={data.accountTypes}
          language={language}
        />
      ) : null}
      {dialog?.type === "reconcile" ? <ReconcileDialog data={data} account={dialog.item} onReconcile={reconcile} onClose={() => setDialog(null)} language={language} /> : null}
      {dialog === "recurring" ? <RecurringDialog plans={plans} accounts={accounts} onAdd={addPlan} onPost={postPlan} onCancel={cancelPlan} onClose={() => setDialog(null)} language={language} /> : null}
      {dialog === "trash" ? <TrashDialog entries={trash} onRestore={restoreTrash} onClose={() => setDialog(null)} language={language} /> : null}
      {dialog === "metadata" ? (
        <MetadataDialog
          accountTypes={data.accountTypes}
          onClose={() => setDialog(null)}
          onSaveType={saveAccountType}
          onDeleteType={deleteAccountType}
          language={language}
        />
      ) : null}
      {dialog === "currency" ? <CurrencyDialog value={data.currency} onClose={() => setDialog(null)} onSave={saveCurrency} language={language} /> : null}
      {dialog === "language" ? <LanguageDialog value={language} onClose={() => setDialog(null)} onSave={(value) => { setLanguage(value); setDialog(null); }} /> : null}
      {dialog === "about" ? <AboutDialog version={APP_VERSION} language={language} onClose={() => setDialog(null)} /> : null}
      {dialog === "sync" ? (
        <SyncDialog
          onClose={() => setDialog(null)}
          onUpload={syncUpload}
          onDownload={syncDownload}
          onSignIn={syncLogin}
          onSignOut={syncSignOut}
          onCreateAccount={syncCreateAccount}
          onConfigSaved={syncConfigSaved}
          user={syncUser}
          busy={syncBusy}
          message={syncMessage}
          conflict={syncConflict}
          language={language}
        />
      ) : null}
      {dialog === "report" ? <ReportDialog onClose={() => setDialog(null)} onExport={exportReport} language={language} /> : null}
      {dialog === "backup" ? (
        <BackupDialog
          data={data}
          canUndo={Boolean(localStorage.getItem(IMPORT_UNDO_KEY))}
          onClose={() => setDialog(null)}
          onExport={exportBackup}
          onApply={applyBackupImport}
          onUndo={undoBackupImport}
          language={language}
        />
      ) : null}
    </div>
  );
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved) return seedData;
    validateSnapshot(saved);
    return { ...normalizeSnapshot(saved).data,
      localTrash: Array.isArray(saved.localTrash) ? saved.localTrash : [],
      localPlans: Array.isArray(saved.localPlans) ? saved.localPlans : [],
    };
  } catch {
    return { ...seedData, unreadable: true };
  }
}

function portableData({ localTrash, localPlans, unreadable, ...data }) {
  return data;
}

function hasAccount(transaction, name) {
  return transaction.account === name || transaction.toAccount === name;
}

function canonicalName(name) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
}

function sortTransactions(left, right) {
  return `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`);
}

function latestDate(transactions) {
  return transactions.reduce((last, row) => row.date > last ? row.date : last, "") || today();
}

function scopeLabel(scope) {
  return scope === "anual" ? "Anual" : scope === "semestral" ? "Semestral" : scope === "semanal" ? "Semanal" : scope === "diario" ? "Diario" : scope === "todo" ? "Todo" : "Mensual";
}
