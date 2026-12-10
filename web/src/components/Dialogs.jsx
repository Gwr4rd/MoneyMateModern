import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Landmark,
  Languages,
  ListPlus,
  LogIn,
  LogOut,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import { getSupabaseConfig, isSupabaseConfigured, saveSupabaseConfig } from "../lib/supabase";
import { SUPABASE_DASHBOARD_URL, SUPABASE_SQL } from "../lib/supabaseSetup";
import { accountBalances, currency, currencyCode, reconcileAt, recurringDate, today } from "../lib/finance";
import { prepareBackupImport } from "../lib/backup";
import { t } from "../i18n";

function AccountSelect({ label, name, value, accounts, onChange, language }) {
  const selected = accounts.find((account) => account.name === value);
  const activeAccounts = accounts.filter((account) => account.active);
  const inactiveAccounts = accounts.filter((account) => !account.active);
  const byType = (items, status) => [...new Set(items.map((account) => account.type || "Cuentas de Banco"))]
    .map((type) => (
      <optgroup label={`${t(type, language)} · ${t(status, language)}`} key={`${status}-${type}`}>
        {items.filter((account) => (account.type || "Cuentas de Banco") === type).map((account) => (
          <option value={account.name} key={account.name}>{account.name}</option>
        ))}
      </optgroup>
    ));

  return (
    <label>{t(label, language)}
      <select
        className={`account-select ${selected?.active ? "is-active" : "is-inactive"}`}
        name={name}
        value={value}
        onChange={onChange}
      >
        {byType(activeAccounts, "Activa")}
        {byType(inactiveAccounts, "Inactiva")}
      </select>
    </label>
  );
}

const automaticCategory = (kind) => kind === "income" ? "Ingreso" : kind === "expense" ? "Gasto" : "Transferencia";

export function MovementDialog({ data, initial = null, mode = "new", onClose, onSave, language }) {
  const availableAccounts = useMemo(() => accountBalances(data)
    .filter((account) => !account.hidden || (mode === "edit" && (initial?.account === account.name || initial?.toAccount === account.name)))
    .map((account, index) => ({
      ...account,
      active: !account.hidden && Math.abs(Number(account.currentBalance) || 0) >= 0.005,
      originalIndex: index,
    }))
    .sort((left, right) => Number(right.active) - Number(left.active) || left.originalIndex - right.originalIndex), [data, initial, mode]);
  const lastAccount = window.localStorage.getItem("moneymate-last-account");
  const defaultAccount = availableAccounts.find(({ name }) => name === initial?.account)?.name
    || availableAccounts.find(({ name }) => name === lastAccount)?.name || availableAccounts[0]?.name || "";
  const defaultToAccount = availableAccounts.find(({ name }) => name === initial?.toAccount)?.name
    || availableAccounts.find((account) => account.name !== defaultAccount)?.name
    || "";
  const [showNoteSuggestions, setShowNoteSuggestions] = useState(false);
  const [noteError, setNoteError] = useState(false);
  const [form, setForm] = useState({
    date: mode === "copy" ? today() : initial?.date || today(),
    time: mode === "copy" ? new Date().toTimeString().slice(0, 5) : initial?.time || new Date().toTimeString().slice(0, 5),
    kind: initial?.kind || "expense",
    account: defaultAccount,
    toAccount: defaultToAccount,
    category: initial?.category || automaticCategory("expense"),
    amount: initial?.amount ?? "",
    amountReceived: initial?.amountReceived ?? initial?.amount ?? "",
    note: initial?.note || "",
    description: initial?.description || "",
  });
  const previousNotes = useMemo(() => {
    const seen = new Set();
    const notes = [];
    for (const transaction of data.transactions) {
      const note = transaction.note?.trim();
      const key = note?.toLocaleLowerCase("es");
      if (note && !seen.has(key)) {
        seen.add(key);
        notes.push(note);
      }
      return notes;
      if (notes.length === 500) break;
    }
    return notes;
  }, [data.transactions]);
  const fromCode = currencyCode(availableAccounts.find(({ name }) => name === form.account)?.currency, data.currency);
  const toCode = currencyCode(availableAccounts.find(({ name }) => name === form.toAccount)?.currency, data.currency);
  const needsExchange = form.kind === "transfer" && fromCode !== toCode;
  const noteQuery = form.note.trim().toLocaleLowerCase("es");
  const noteSuggestions = noteQuery
    ? previousNotes
      .filter((note) => {
        const normalized = note.toLocaleLowerCase("es");
        return normalized.includes(noteQuery) && normalized !== noteQuery;
      })
      .slice(0, 6)
    : [];

  function change(event) {
    const { name, value } = event.target;
    setForm((current) => {
      const next = { ...current, [name]: value };
      if (name === "kind" && value !== "transfer") {
        next.category = initial?.kind === value && initial?.category ? initial.category : automaticCategory(value);
      }
      return next;
    });
  }

  function submit(event) {
    event.preventDefault();
    if (!form.note.trim()) {
      setNoteError(true);
      return;
    }
    if (!Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0) return;
    if (!form.account || !availableAccounts.some((account) => account.name === form.account)) return;
    if (form.kind === "transfer" && (!form.toAccount || !availableAccounts.some((account) => account.name === form.toAccount))) return;
    if (form.kind === "transfer" && form.account === form.toAccount) return;
    const arrived = needsExchange ? Number(form.amountReceived) : Number(form.amount);
    if (!Number.isFinite(arrived) || arrived <= 0) return;
    window.localStorage.setItem("moneymate-last-account", form.account);
    onSave({
      ...form,
      id: mode === "edit" ? initial.id : crypto.randomUUID(),
      amount: Number(form.amount),
      amountReceived: form.kind === "transfer" ? arrived : undefined,
      exchangeRate: form.kind === "transfer" ? arrived / Number(form.amount) : undefined,
      transferRef: form.kind === "transfer" && mode === "edit" ? initial.transferRef : undefined,
      receivedId: form.kind === "transfer" && mode === "edit" ? initial.receivedId : undefined,
      category: form.kind === "transfer" ? "Transferencia" : (form.category || automaticCategory(form.kind)),
      toAccount: form.kind === "transfer" ? form.toAccount : "",
    });
  }

  function selectKind(kind) {
    setForm((current) => ({
      ...current,
      kind,
      category: initial?.kind === kind && initial?.category ? initial.category : automaticCategory(kind),
    }));
  }

  return (
    <Modal title={t(mode === "edit" ? "Editar" : mode === "copy" ? "Copiar" : "Nuevo movimiento", language)} onClose={onClose} language={language}>
      <form className="movement-form" onSubmit={submit}>
        <fieldset className="movement-kind-switch">
          <legend>{t("Tipo de movimiento", language)}</legend>
          <div className="movement-segments glass-control">
            {[
              ["income", "Ingreso"],
              ["expense", "Gasto"],
              ["transfer", "Transferencia"],
            ].map(([kind, label]) => (
              <button
                className={`${kind} ${form.kind === kind ? "active" : ""}`}
                type="button"
                aria-pressed={form.kind === kind}
                onClick={() => selectKind(kind)}
                key={kind}
              >
                {t(label, language)}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="amount-field">{t("Importe", language)} · {fromCode}<input name="amount" type="number" min="0.01" step="0.01" value={form.amount} onChange={change} inputMode="decimal" required autoFocus /></label>
        <details className="movement-more" open={mode === "edit" || mode === "copy"}>
          <summary>{t("Fecha y hora", language)} · {form.date} {form.time}</summary>
          <div className="form-pair compact-date-time">
            <label>{t("Fecha", language)}<input name="date" type="date" value={form.date} onChange={change} /></label>
            <label>{t("Hora", language)}<input name="time" type="time" value={form.time} onChange={change} /></label>
          </div>
        </details>
        {form.kind === "transfer" ? (
          <div className="account-route">
            <strong className="route-title">{t("Cuenta origen", language)}</strong>
            <AccountSelect label="Cuenta origen" name="account" value={form.account} accounts={availableAccounts} onChange={change} language={language} />
            <strong className="route-title destination">{t("Cuenta destino", language)}</strong>
            <AccountSelect label="Cuenta destino" name="toAccount" value={form.toAccount} accounts={availableAccounts} onChange={change} language={language} />
          </div>
        ) : (
          <div className="account-route single">
            <AccountSelect label="Cuenta" name="account" value={form.account} accounts={availableAccounts} onChange={change} language={language} />
          </div>
        )}
        {needsExchange ? <>
          <label>{t("Importe recibido", language)} · {toCode}<input name="amountReceived" type="number" min="0.01" step="0.01" value={form.amountReceived} onChange={change} inputMode="decimal" required /></label>
          {Number(form.amount) > 0 && Number(form.amountReceived) > 0 ? <span>
            1 {fromCode} = {Number((Number(form.amountReceived) / Number(form.amount)).toPrecision(10))} {toCode}
          </span> : null}
        </> : null}
        <label className={`note-field ${noteError ? "has-error" : ""}`}>{t("Nota obligatoria", language)}
          <span className="note-autocomplete">
            <input
              name="note"
              value={form.note}
              onChange={(event) => {
                change(event);
                if (event.target.value.trim()) setNoteError(false);
                setShowNoteSuggestions(true);
              }}
              onFocus={() => setShowNoteSuggestions(true)}
              onBlur={() => window.setTimeout(() => setShowNoteSuggestions(false), 120)}
              autoComplete="off"
              required
              aria-invalid={noteError}
              placeholder={t("Escribe para buscar notas anteriores", language)}
            />
            {showNoteSuggestions && noteSuggestions.length ? (
              <span className="note-suggestions" role="listbox" aria-label={t("Notas anteriores", language)}>
                {noteSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    role="option"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setForm((current) => ({ ...current, note: suggestion }));
                      setShowNoteSuggestions(false);
                    }}
                    key={suggestion}
                  >
                    {suggestion}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          {noteError ? <small className="field-error">{t("La nota es obligatoria.", language)}</small> : null}
        </label>
        <button className="dialog-primary" type="submit">
          {t(mode === "edit" ? "Guardar" : mode === "copy" ? "Copiar" : "Guardar", language)}
        </button>
      </form>
    </Modal>
  );
}

export function AccountDialog({ account = null, accountTypes = [], currencyCode, onClose, onSave, language }) {
  const [form, setForm] = useState({
    name: account?.name || "",
    type: account?.type || accountTypes[0] || "Cuentas de Banco",
    newType: "",
    balance: account?.balance ?? "",
    currency: account?.currency || currencyCode,
    description: account?.description || "",
    includeTotal: account?.includeTotal !== false,
    hidden: account?.hidden || false,
  });

  function submit(event) {
    event.preventDefault();
    const name = form.name.trim();
    const type = form.type === "__new__" ? form.newType.trim() : form.type;
    if (!name || !type) return;
    const code = form.currency.trim().toUpperCase();
    try {
      if (typeof Intl.supportedValuesOf === "function" && code !== account?.currency && !Intl.supportedValuesOf("currency").includes(code)) {
        window.alert(t("Ingresa un código de moneda válido (por ejemplo, PEN).", language));
        return;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    onSave({
      ...form,
      name,
      type,
      balance: Number(form.balance) || 0,
      currency: code,
      originalName: account?.name || "",
    });
  }

  return (
    <Modal title={t(account ? "Editar cuenta" : "Nueva cuenta", language)} onClose={onClose} language={language}>
      <form className="movement-form" onSubmit={submit}>
        <label>{t("Nombre", language)}<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoFocus /></label>
        <label>{t("Tipo de cuenta", language)}
          <select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
            {accountTypes.map((type) => <option value={type} key={type}>{t(type, language)}</option>)}
            <option value="__new__">{t("Crear nuevo tipo...", language)}</option>
          </select>
        </label>
        {form.type === "__new__" ? (
          <label>{t("Nuevo tipo", language)}<input value={form.newType} onChange={(event) => setForm({ ...form, newType: event.target.value })} /></label>
        ) : null}
        <label>{t("Moneda", language)}<input required pattern="[A-Za-z]{3}" maxLength={3} value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })} /></label>
        <label>{t("Saldo inicial", language)} ({form.currency})<input type="number" step="0.01" value={form.balance} onChange={(event) => setForm({ ...form, balance: event.target.value })} /></label>
        <label>{t("Descripcion", language)}<input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label className="check-field"><input type="checkbox" checked={form.includeTotal} onChange={(event) => setForm({ ...form, includeTotal: event.target.checked })} /> {t("Incluir en el total", language)}</label>
        <button className="dialog-primary" type="submit"><Save size={18} /> {t("Guardar", language)}</button>
      </form>
    </Modal>
  );
}

export function ReconcileDialog({ data, account, onClose, onReconcile, language }) {
  const [date, setDate] = useState(today);
  const [observed, setObserved] = useState("");
  const [reason, setReason] = useState("");
  const code = currencyCode(account.currency, data.currency);
  const value = observed.trim() ? Number(observed) : NaN;
  const comparison = useMemo(() => reconcileAt(data, account.name, date, value), [data, account.name, date, value]);
  return <Modal title={t("Conciliar saldo", language)} onClose={onClose} language={language}>
    <form className="movement-form" onSubmit={(event) => {
      event.preventDefault();
      if (date && date <= today() && Number.isFinite(value) && reason.trim()) onReconcile(account, date, value, reason.trim());
    }}>
      <strong>{account.name} · {code}</strong>
      <label>{t("Fecha", language)}<input type="date" max={today()} value={date} required onChange={(event) => setDate(event.target.value)} /></label>
      <strong>{t("Saldo calculado", language)}: {currency(comparison?.calculated, code)}</strong>
      <label>{t("Saldo del extracto", language)}<input type="number" inputMode="decimal" step="0.01" value={observed} required onChange={(event) => setObserved(event.target.value)} /></label>
      {Number.isFinite(value) && comparison ? <strong>{t("Diferencia", language)}: {currency(comparison.difference, code)}</strong> : null}
      <label>{t("Motivo del ajuste", language)}<input value={reason} required onChange={(event) => setReason(event.target.value)} /></label>
      <button className="dialog-primary" type="submit">{t("Registrar ajuste", language)}</button>
    </form>
  </Modal>;
}

export function TrashDialog({ entries, onClose, onRestore, language }) {
  return <Modal title={t("Papelera", language)} onClose={onClose} language={language}>
    <div className="dialog-action-list">
      {entries.length === 0 ? <p>{t("No hay elementos en la papelera.", language)}</p> : entries.map(({ key, type, item }) =>
        <button className="action-row" key={key} onClick={() => onRestore(key)}>
          <RotateCcw size={19} /> <span><strong>{type === "account" ? item.name : item.note || item.account}</strong>
            {type !== "account" ? <small>{item.date} · {item.account}{item.toAccount ? ` → ${item.toAccount}` : ""}</small> : null}</span>
        </button>)}
    </div>
  </Modal>;
}

export function RecurringDialog({ plans, accounts, onClose, onAdd, onPost, onCancel, language }) {
  const [editing, setEditing] = useState(false);
  return <Modal title={t("Movimientos previstos", language)} onClose={onClose} language={language}>
    {editing ? <form className="movement-form" onSubmit={(event) => {
      event.preventDefault();
      const form = Object.fromEntries(new FormData(event.currentTarget));
      if (form.note.trim() && Number(form.amount) > 0 && Number.isFinite(Number(form.amount))) {
        onAdd({ ...form, note: form.note.trim(), amount: Number(form.amount) });
        setEditing(false);
      }
    }}>
      <label>{t("Cuenta", language)}<select name="account" required>{accounts.map(({ name }) => <option key={name}>{name}</option>)}</select></label>
      <label>{t("Tipo de movimiento", language)}<select name="kind"><option value="expense">{t("Gasto", language)}</option><option value="income">{t("Ingreso", language)}</option></select></label>
      <label>{t("Frecuencia", language)}<select name="frequency"><option value="monthly">{t("Mensual", language)}</option><option value="weekly">{t("Semanal", language)}</option></select></label>
      <label>{t("Primera fecha", language)}<input name="first" type="date" defaultValue={today()} required /></label>
      <label>{t("Importe", language)}<input name="amount" type="number" min="0.01" step="0.01" required /></label>
      <label>{t("Nota obligatoria", language)}<input name="note" required /></label>
      <button className="dialog-primary" type="submit">{t("Guardar", language)}</button>
    </form> : <div className="dialog-action-list">
      <button className="action-row" disabled={!accounts.length} onClick={() => setEditing(true)}><ListPlus size={19} /> {t("Nuevo movimiento previsto", language)}</button>
      {plans.map((plan) => {
        const due = recurringDate(plan);
        const account = accounts.find(({ name }) => name === plan.account);
        return <div key={plan.key} className="planned-entry">
          <strong>{plan.note}</strong>
          <small>{due} · {plan.account} · {currency(plan.amount, account?.currency)}</small>
          <div className="section-actions">
            <button className="section-secondary" disabled={!account || due > today()} onClick={() => onPost(plan)}>{t("Registrar", language)}</button>
            <button className="section-secondary" onClick={() => onCancel(plan)}>{t("Cancelar plan", language)}</button>
          </div>
        </div>;
      })}
    </div>}
  </Modal>;
}

export function MetadataDialog({ accountTypes, onClose, onSaveType, onDeleteType, language }) {
  const [typeName, setTypeName] = useState("");

  return (
    <Modal title={t("Organizar cuentas", language)} onClose={onClose} language={language}>
      <div className="metadata-form">
        <section>
          <h3>{t("Tipo de cuenta", language)}</h3>
          <div className="metadata-add">
            <input placeholder={t("Nuevo tipo", language)} value={typeName} onChange={(event) => setTypeName(event.target.value)} />
            <button type="button" onClick={() => {
              const value = typeName.trim();
              if (!value) return;
              onSaveType("", value);
              setTypeName("");
            }}><ListPlus size={18} /> {t("Agregar", language)}</button>
          </div>
          <div className="metadata-list">
            {accountTypes.map((type) => {
              const fixed = type === "Efectivo" || type === "Cuentas de Banco";
              return (
                <div key={type}>
                  <span>{t(type, language)}{fixed ? <small>{t("Predeterminado", language)}</small> : null}</span>
                  {!fixed ? <>
                    <button type="button" onClick={() => {
                      const value = window.prompt(t("Nuevo nombre del tipo", language), type)?.trim();
                      if (value) onSaveType(type, value);
                    }}>{t("Editar", language)}</button>
                    <button className="danger" type="button" onClick={() => onDeleteType(type)}><Trash2 size={16} /></button>
                  </> : null}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </Modal>
  );
}

const CURRENCIES = [
  ["PEN", "Peru", "S/"],
  ["USD", "Estados Unidos", "$"],
  ["EUR", "Union Europea", "€"],
  ["MXN", "Mexico", "MX$"],
  ["COP", "Colombia", "COL$"],
  ["CLP", "Chile", "CLP$"],
  ["ARS", "Argentina", "AR$"],
  ["BRL", "Brasil", "R$"],
];

export function CurrencyDialog({ value, onClose, onSave, language }) {
  const [currencyCode, setCurrencyCode] = useState(value || "PEN");
  return (
    <Modal title={t("Moneda y pais", language)} onClose={onClose} language={language}>
      <div className="currency-form">
        <p>{t("La moneda preferida se usa para cuentas nuevas; no cambia las existentes.", language)}</p>
        <div className="currency-options">
          {CURRENCIES.map(([code, country, symbol]) => (
            <button className={currencyCode === code ? "active" : ""} onClick={() => setCurrencyCode(code)} key={code}>
              <Landmark size={19} />
              <span><strong>{t(country, language)}</strong><small>{code} · {symbol}</small></span>
            </button>
          ))}
        </div>
        <button className="dialog-primary" onClick={() => onSave(currencyCode)}><Save size={18} /> {t("Guardar", language)}</button>
      </div>
    </Modal>
  );
}

export function SyncDialog({
  onClose,
  onUpload,
  onDownload,
  onSignIn,
  onSignOut,
  onCreateAccount,
  onConfigSaved,
  user,
  busy,
  message,
  conflict,
  language,
}) {
  const initialConfig = getSupabaseConfig();
  const [stage, setStage] = useState(() => isSupabaseConfigured() ? (user ? "connected" : "account") : "config");
  const [url, setUrl] = useState(initialConfig.url);
  const [key, setKey] = useState(initialConfig.key);
  const [accountMode, setAccountMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localMessage, setLocalMessage] = useState("");

  useEffect(() => {
    setStage((current) => {
      if (user) return "connected";
      return current === "connected" ? "account" : current;
    });
  }, [user]);

  function storeConnection() {
    try {
      saveSupabaseConfig(url, key);
      setLocalMessage("Conexion guardada. Ahora conecta tu cuenta.");
      setStage("account");
      Promise.resolve(onConfigSaved?.());
    } catch (error) {
      setLocalMessage(error.message);
    }
  }

  async function copySql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_SQL);
      setLocalMessage("Script SQL copiado.");
    } catch {
      const area = document.createElement("textarea");
      area.value = SUPABASE_SQL;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      setLocalMessage("Script SQL copiado.");
    }
  }

  const connectionStage = user ? "connected" : (isSupabaseConfigured() ? "account" : "config");

  return (
    <Modal title={t("Cuenta y sincronizacion", language)} onClose={onClose} language={language}>
      <div className="sync-form">
        {stage === "help" ? (
          <SupabaseGuide
            onBack={() => {
              setLocalMessage("");
              setStage(connectionStage);
            }}
            onCopy={copySql}
            language={language}
          />
        ) : null}
        {stage === "config" ? (
          <>
            <div className="sync-status">{t("Supabase no configurado. Guarda primero la conexion del proyecto.", language)}</div>
            <label>{t("URL del proyecto", language)}
              <input type="url" placeholder="https://tu-proyecto.supabase.co" value={url} onChange={(event) => setUrl(event.target.value)} />
            </label>
            <label>{t("Clave publica", language)}
              <input type="text" placeholder={t("Clave publishable o anon", language)} value={key} onChange={(event) => setKey(event.target.value)} />
            </label>
            <p className="dialog-message">{t("Usa solamente la clave publica. Nunca coloques una clave service_role.", language)}</p>
            <button className="dialog-primary" onClick={storeConnection}>
              <Save size={19} /> {t("Guardar conexion", language)}
            </button>
            <button className="sync-guide-button" onClick={() => setStage("help")}>
              <BookOpen size={19} /> {t("Como crear y configurar Supabase", language)}
            </button>
          </>
        ) : null}
        {stage === "account" ? (
          <>
            <div className="sync-status ready">{t("Configuracion de Supabase guardada. Conecta tu cuenta para sincronizar.", language)}</div>
            <div className="sync-account-tabs glass-control" role="tablist" aria-label={t("Acceso a Supabase", language)}>
              <button className={accountMode === "login" ? "active" : ""} onClick={() => setAccountMode("login")}>{t("Iniciar sesion", language)}</button>
              <button className={accountMode === "create" ? "active" : ""} onClick={() => setAccountMode("create")}>{t("Crear cuenta", language)}</button>
            </div>
            <label>{t("Correo", language)}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>{t("Contrasena", language)}<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            {accountMode === "create" ? (
              <button className="dialog-primary" disabled={busy || !email || !password} onClick={() => onCreateAccount(email, password)}>
                <UserPlus size={19} /> {t("Crear cuenta", language)}
              </button>
            ) : (
              <button className="dialog-primary" disabled={busy || !email || !password} onClick={() => onSignIn(email, password)}>
                <LogIn size={19} /> {t("Iniciar sesion", language)}
              </button>
            )}
            <button className="sync-guide-button" onClick={() => setStage("help")}>
              <BookOpen size={19} /> {t("Manual y script SQL", language)}
            </button>
            <button className="sync-change" onClick={() => { setLocalMessage(""); setStage("config"); }}>
              {t("Cambiar conexion de Supabase", language)}
            </button>
          </>
        ) : null}
        {stage === "connected" ? (
          <>
            <div className={`sync-status connected ${conflict ? "conflict" : ""}`}>
              {conflict ? <AlertTriangle size={21} /> : <CheckCircle2 size={21} />}
              <span><strong>{t(conflict ? "Conflicto de sincronización" : "Cuenta conectada", language)}</strong><small>{user?.email}</small><small>{t(conflict ? "Elige qué copia deseas conservar" : "Sesion activa y sincronizacion automatica", language)}</small></span>
            </div>
            <button className="dialog-primary sync-upload" disabled={busy} onClick={onUpload}>
              <CloudUpload size={20} /> {t(conflict ? "Conservar copia local" : "Subir ahora", language)}
            </button>
            <div className="dialog-action-list">
              <button className="action-row" disabled={busy} onClick={onDownload}>
                <CloudDownload size={19} /> {t(conflict ? "Usar copia de la nube" : "Descargar", language)}
              </button>
              <button className="action-row" onClick={() => setStage("help")}>
                <BookOpen size={19} /> {t("Manual y script SQL", language)}
              </button>
              <button className="action-row" onClick={() => { setLocalMessage(""); setStage("config"); }}>
                <SlidersHorizontal size={19} /> {t("Cambiar conexion de Supabase", language)}
              </button>
              <button className="action-row" disabled={busy} onClick={onSignOut}>
                <LogOut size={19} /> {t("Cerrar sesion", language)}
              </button>
            </div>
          </>
        ) : null}
        {localMessage || message ? <p className="dialog-message">{t(localMessage || message, language)}</p> : null}
      </div>
    </Modal>
  );
}

export function BackupDialog({ data, canUndo, onClose, onExport, onApply, onUndo, language }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");

  async function readBackup(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setPreview(null);
    try {
      const raw = JSON.parse(await file.text());
      setPreview(prepareBackupImport(raw, data, file.name));
    } catch {
      setError(t("El archivo JSON no es un respaldo válido.", language));
    } finally {
      event.target.value = "";
    }
  }

  return (
    <Modal title={t("Datos y respaldos", language)} onClose={onClose} language={language}>
      <div className="backup-dialog">
        <div className="backup-actions dialog-action-list">
          <label className="action-row"><Download size={20} /><span>{t("Importar respaldo JSON", language)}</span><input type="file" accept="application/json,.json" onChange={readBackup} /></label>
          <button className="action-row" onClick={onExport}><Upload size={20} /><span>{t("Exportar respaldo JSON", language)}</span></button>
          {canUndo ? <button className="action-row" onClick={onUndo}><RotateCcw size={20} /><span>{t("Deshacer última importación", language)}</span></button> : null}
        </div>
        {error ? <p className="dialog-message">{error}</p> : null}
        {preview ? (
          <div className="backup-preview">
            <strong>{preview.fileName}</strong>
            <div className="backup-preview-grid">
              <PreviewValue label={t("Movimientos", language)} value={preview.movements} />
              <PreviewValue label={t("Transferencias", language)} value={preview.transfers} />
              <PreviewValue label={t("Cuentas", language)} value={preview.accounts} />
              {preview.totals.flatMap(([code, totals]) => [
                <PreviewValue key={`income-${code}`} label={`${t("Ingresos", language)} · ${code}`} value={currency(totals.income, code)} />,
                <PreviewValue key={`expense-${code}`} label={`${t("Gastos", language)} · ${code}`} value={currency(totals.expense, code)} />,
              ])}
            </div>
            {preview.firstDate ? <p>{t("Periodo", language)}: <strong>{preview.firstDate} → {preview.lastDate}</strong></p> : null}
            {preview.warnings.map((warning) => <p className="backup-warning" key={warning}>{t(warning, language)}</p>)}
            <p className="dialog-message">{t("Al confirmar se reemplazarán los datos de este navegador y se guardará una copia para deshacer.", language)}</p>
            <button className="dialog-primary" onClick={() => onApply(preview.data)}><CloudUpload size={19} /> {t("Importar ahora", language)}</button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function PreviewValue({ label, value }) {
  return <div><span>{label}</span><strong>{value}</strong></div>;
}

function SupabaseGuide({ onBack, onCopy, language }) {
  return (
    <div className="sync-guide">
      <button className="sync-guide-back" onClick={onBack}><ArrowLeft size={20} /> {t("Volver a la conexion", language)}</button>
      <div className="sync-guide-heading">
        <h2>{t("Configurar Supabase", language)}</h2>
        <p>{t("Sigue estos pasos una sola vez para activar la sincronizacion segura por cuenta.", language)}</p>
      </div>
      <GuideStep number="1" title={t("Crear el proyecto", language)}>
        {t("Abre Supabase, crea un proyecto llamado Control Financiero, guarda la contrasena de la base de datos y elige la region mas cercana.", language)}
      </GuideStep>
      <a className="dialog-primary sync-external" href={SUPABASE_DASHBOARD_URL} target="_blank" rel="noreferrer">
        <ExternalLink size={19} /> {t("Abrir Supabase", language)}
      </a>
      <GuideStep number="2" title={t("Crear la tabla segura", language)}>
        {t("En SQL Editor pulsa New query, pega el script de configuracion y selecciona Run.", language)}
      </GuideStep>
      <button className="sync-guide-button" onClick={onCopy}><Copy size={19} /> {t("Copiar script SQL", language)}</button>
      <GuideStep number="3" title={t("Habilitar correo y contrasena", language)}>
        {t("En Authentication > Sign In / Providers abre Email y activa el proveedor. Para una prueba puedes desactivar Confirm email.", language)}
      </GuideStep>
      <GuideStep number="4" title={t("Copiar la conexion", language)}>
        {t("En Connect o Settings > API Keys copia Project URL y Publishable key. Nunca copies Secret key ni service_role.", language)}
      </GuideStep>
      <GuideStep number="5" title={t("Conectar tus dispositivos", language)}>
        {t("Guarda la URL y la clave publica. Crea la cuenta una vez e inicia sesion con la misma cuenta en Android y web.", language)}
      </GuideStep>
      <div className="sync-guide-ready">
        <CheckCircle2 size={21} />
        <span>{t("La configuracion esta lista cuando Authentication > Users muestra tu correo y money_snapshots contiene una fila despues de la primera subida.", language)}</span>
      </div>
    </div>
  );
}

function GuideStep({ number, title, children }) {
  return (
    <div className="sync-guide-step">
      <span className="sync-guide-number">{number}</span>
      <div><strong>{title}</strong><p>{children}</p></div>
    </div>
  );
}

export function ReportDialog({ onClose, onExport, language }) {
  const [scope, setScope] = useState("mensual");
  const [anchor, setAnchor] = useState(today());
  const [format, setFormat] = useState("xlsx");
  return (
    <Modal title={t("Generar reporte", language)} onClose={onClose} language={language}>
      <div className="report-form">
        <label>{t("Periodo", language)}
          <select value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="diario">{t("Diario", language)}</option>
            <option value="semanal">{t("Semanal", language)}</option>
            <option value="mensual">{t("Mensual", language)}</option>
            <option value="semestral">{t("Semestral", language)}</option>
            <option value="anual">{t("Anual", language)}</option>
            <option value="todo">{t("Todo", language)}</option>
          </select>
        </label>
        {scope !== "todo" ? <label>{t("Fecha", language)}<input type="date" value={anchor} onChange={(event) => setAnchor(event.target.value)} /></label> : null}
        <label>{t("Formato", language)}
          <select value={format} onChange={(event) => setFormat(event.target.value)}>
            <option value="xlsx">XLSX</option>
            <option value="xls">{t("XLS compatible", language)}</option>
          </select>
        </label>
        <button className="dialog-primary" onClick={() => onExport(scope, anchor, format)}>
          <FileSpreadsheet size={19} /> {t("Descargar reporte", language)}
        </button>
      </div>
    </Modal>
  );
}

export function LanguageDialog({ value, onClose, onSave }) {
  const [language, setLanguage] = useState(value || "es");
  const languages = [
    ["es", "Español"],
    ["en", "English"],
    ["pt", "Português"],
    ["fr", "Français"],
  ];
  return (
    <Modal title={t("Idioma", value)} onClose={onClose} language={value}>
      <div className="language-options">
        {languages.map(([code, label]) => (
          <button className={language === code ? "active" : ""} onClick={() => setLanguage(code)} key={code}>
            <Languages size={19} /> {label}
          </button>
        ))}
        <button className="dialog-primary" onClick={() => onSave(language)}><Save size={18} /> {t("Guardar", language)}</button>
      </div>
    </Modal>
  );
}

export function AboutDialog({ version, language, onClose }) {
  return (
    <Modal title={t("Acerca de", language)} onClose={onClose} language={language}>
      <div className="about-dialog">
        <img src="/pig.png" alt="" />
        <h3>Control Financiero</h3>
        <p><strong>{t("Version", language)}:</strong> {version}</p>
        <p><strong>{t("Desarrollador", language)}:</strong> Gwr4rd</p>
        <a className="dialog-primary" href="https://github.com/Gwr4rd" target="_blank" rel="noreferrer">
          <ExternalLink size={18} /> {t("Ver repositorios", language)}
        </a>
      </div>
    </Modal>
  );
}

function Modal({ title, onClose, children, language }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button onClick={onClose} aria-label={t("Cerrar dialogo", language)}><X size={22} /></button>
        </header>
        {children}
      </section>
    </div>
  );
}
