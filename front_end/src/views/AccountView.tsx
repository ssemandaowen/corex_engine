import React, { useCallback, useEffect, useState } from 'react';
import { useToast } from '../context/ToastContext';
import { accountsApi, TradingAccount, TradingAccountType } from '../api/accounts';
import { connectorSettingsApi } from '../api/connectorSettings';
import { Check, CircleAlert, Plus, RefreshCw, ShieldCheck, Trash2, Wallet } from 'lucide-react';

type ConnectorSnapshot = {
  hasSecrets?: boolean;
  maskedKeys?: Record<string, string>;
  config?: Record<string, unknown>;
};

export default function AccountView() {
  const { showToast } = useToast();
  const [accounts, setAccounts] = useState<TradingAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [accountType, setAccountType] = useState<TradingAccountType>('paper');
  const [accountLabel, setAccountLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingConnector, setSavingConnector] = useState(false);
  const [connector, setConnector] = useState<ConnectorSnapshot | null>(null);
  const [providerAccountId, setProviderAccountId] = useState('');
  const [providerRegion, setProviderRegion] = useState('mt4-us-01');
  const [providerToken, setProviderToken] = useState('');
  const [marketDataKey, setMarketDataKey] = useState('');

  const selected = accounts.find(account => account.accountId === selectedAccountId) || null;
  const connectorType = selected?.type === 'live' ? 'metaapi' : 'twelvedata';

  const loadAccounts = useCallback(async (preferredId?: string) => {
    setLoading(true);
    try {
      const response = await accountsApi.list();
      if (!response?.success || !Array.isArray(response.payload)) {
        throw new Error(response?.message || response?.error || 'Account list could not be loaded.');
      }
      const next = response.payload as TradingAccount[];
      setAccounts(next);
      const savedId = window.localStorage.getItem('corex_selected_trading_account');
      const preferred = next.find(item => item.accountId === preferredId && item.status === 'active');
      const saved = next.find(item => item.accountId === savedId && item.status === 'active');
      const current = next.find(item => item.accountId === selectedAccountId && item.status === 'active');
      const fallback = next.find(item => item.type === 'paper' && item.isDefault && item.status === 'active')
        || next.find(item => item.type === 'paper' && item.status === 'active')
        || next.find(item => item.isDefault && item.status === 'active')
        || next.find(item => item.status === 'active');
      setSelectedAccountId((preferred || saved || current || fallback)?.accountId || '');
    } catch (error: any) {
      showToast(error?.response?.data?.message || error?.message || 'Failed to load trading accounts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedAccountId, showToast]);

  useEffect(() => { void loadAccounts(); }, []);

  useEffect(() => {
    if (!selectedAccountId) return;
    window.localStorage.setItem('corex_selected_trading_account', selectedAccountId);
    const selected = accounts.find(account => account.accountId === selectedAccountId);
    window.dispatchEvent(new CustomEvent('corex:account-selected', {
      detail: { accountId: selectedAccountId, type: selected?.type }
    }));
  }, [selectedAccountId]);

  useEffect(() => {
    let cancelled = false;
    const loadConnector = async () => {
      if (!selected) {
        setConnector(null);
        return;
      }
      setConnector(null);
      setProviderToken('');
      setMarketDataKey('');
      setProviderAccountId('');
      setProviderRegion('mt4-us-01');
      try {
        const response = await connectorSettingsApi.get(selected.accountId, connectorType);
        if (cancelled) return;
        const snapshot = (response?.payload || {}) as ConnectorSnapshot;
        setConnector(snapshot);
        setProviderAccountId(String(snapshot.config?.accountId || ''));
        setProviderRegion(String(snapshot.config?.region || 'mt4-us-01'));
      } catch (error: any) {
        if (!cancelled && error?.response?.status !== 404) {
          showToast(error?.response?.data?.message || 'Could not read account connection settings.', 'error');
        }
      }
    };
    void loadConnector();
    return () => { cancelled = true; };
  }, [selectedAccountId, selected?.type]);

  const handleCreateAccount = async () => {
    setSavingAccount(true);
    try {
      const response = await accountsApi.create(accountType, accountLabel.trim() || undefined);
      if (!response?.success || !response.payload?.accountId) {
        throw new Error(response?.message || response?.error || 'Account creation failed.');
      }
      setAccountLabel('');
      await loadAccounts(response.payload.accountId);
      showToast(`${accountType === 'paper' ? 'Paper' : 'Live'} account created.`, 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || error?.message || 'Account creation failed.', 'error');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSetDefault = async () => {
    if (!selected) return;
    try {
      await accountsApi.setDefault(selected.accountId);
      await loadAccounts(selected.accountId);
      showToast('Default account updated.', 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || 'Could not set default account.', 'error');
    }
  };

  const handleArchive = async () => {
    if (!selected || !window.confirm(`Archive account “${selected.label || selected.accountId}”? This does not delete its history.`)) return;
    try {
      await accountsApi.archive(selected.accountId);
      await loadAccounts();
      showToast('Account archived. Its records remain preserved.', 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || 'Could not archive account.', 'error');
    }
  };

  const handleSaveConnector = async () => {
    if (!selected) return;
    setSavingConnector(true);
    try {
      if (selected.type === 'live') {
        if (!providerAccountId.trim()) {
          showToast('Enter the broker account identifier.', 'warning');
          return;
        }
        await connectorSettingsApi.save(
          selected.accountId,
          'metaapi',
          { accountId: providerAccountId.trim(), region: providerRegion.trim() || 'mt4-us-01' },
          providerToken.trim() ? { token: providerToken.trim() } : {}
        );
      } else {
        if (!marketDataKey.trim() && !connector?.hasSecrets) {
          showToast('Enter the Twelve Data API key.', 'warning');
          return;
        }
        await connectorSettingsApi.save(
          selected.accountId,
          'twelvedata',
          {},
          marketDataKey.trim() ? { apiKey: marketDataKey.trim() } : {}
        );
      }
      const response = await connectorSettingsApi.get(selected.accountId, connectorType);
      setConnector(response?.payload || null);
      setProviderToken('');
      setMarketDataKey('');
      showToast('Account connection settings saved securely.', 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || error?.message || 'Connection settings could not be saved.', 'error');
    } finally {
      setSavingConnector(false);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-[var(--ui-bg)] p-4 md:p-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-black tracking-wide text-[var(--ui-text)]">Trading Accounts</h1>
          <p className="mt-1 text-xs text-[var(--ui-muted)]">Create separate paper and live account identities, then attach provider connections to the selected account.</p>
        </div>
        <button onClick={() => void loadAccounts()} className="inline-flex items-center gap-2 rounded border border-[var(--ui-border)] px-3 py-2 text-xs text-[var(--ui-text)] hover:border-[var(--ui-accent)]">
          <RefreshCw size={13} /> Refresh
        </button>
      </header>

      <section className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)] gap-4">
        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black uppercase tracking-wider text-[var(--ui-text)]">Your accounts</h2>
            <span className="text-[10px] text-[var(--ui-muted)]">{accounts.filter(a => a.status === 'active').length} active</span>
          </div>
          {loading ? (
            <div className="py-8 text-center text-xs text-[var(--ui-muted)]"><RefreshCw size={16} className="inline animate-spin mr-2" />Loading accounts…</div>
          ) : accounts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--ui-border)] p-6 text-center text-xs text-[var(--ui-muted)]">No trading accounts yet. Create a paper account to begin.</div>
          ) : (
            <div className="space-y-2">
              {accounts.map(account => (
                <button key={account.accountId} disabled={account.status !== 'active'} onClick={() => setSelectedAccountId(account.accountId)} className={`w-full rounded-lg border p-3 text-left transition-colors ${selectedAccountId === account.accountId ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)]/10' : 'border-[var(--ui-border)] bg-[var(--ui-panel-soft)] hover:border-[var(--ui-border-strong)]'} ${account.status !== 'active' ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-bold text-[var(--ui-text)]"><Wallet size={14} />{account.label || (account.type === 'paper' ? 'Paper Account' : 'Live Account')}</span>
                    <span className="flex items-center gap-2">
                      {account.isDefault && <span className="text-[9px] uppercase text-[var(--ui-accent)]">Default</span>}
                      <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase ${account.type === 'live' ? 'bg-amber-500/10 text-amber-400' : 'bg-sky-500/10 text-sky-400'}`}>{account.type}</span>
                      {account.status !== 'active' && <span className="text-[9px] text-[var(--ui-muted)]">Archived</span>}
                    </span>
                  </div>
                  <span className="mt-1 block truncate font-mono text-[10px] text-[var(--ui-muted)]">{account.accountId}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel)] p-4 space-y-3">
          <h2 className="text-xs font-black uppercase tracking-wider text-[var(--ui-text)]">Create account</h2>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setAccountType('paper')} className={`rounded border px-3 py-2 text-xs font-bold ${accountType === 'paper' ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)]/10 text-[var(--ui-text)]' : 'border-[var(--ui-border)] text-[var(--ui-muted)]'}`}>Paper</button>
            <button onClick={() => setAccountType('live')} className={`rounded border px-3 py-2 text-xs font-bold ${accountType === 'live' ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)]/10 text-[var(--ui-text)]' : 'border-[var(--ui-border)] text-[var(--ui-muted)]'}`}>Live</button>
          </div>
          <input value={accountLabel} onChange={e => setAccountLabel(e.target.value)} maxLength={80} placeholder={accountType === 'paper' ? 'e.g. Strategy Testing' : 'e.g. OANDA Live'} className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)] outline-none focus:border-[var(--ui-accent)]" />
          <button disabled={savingAccount} onClick={() => void handleCreateAccount()} className="inline-flex w-full items-center justify-center gap-2 rounded bg-[var(--ui-accent)] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
            <Plus size={14} />{savingAccount ? 'Creating…' : `Create ${accountType} account`}
          </button>
          <p className="text-[10px] leading-relaxed text-[var(--ui-muted)]">Limits are enforced by the server: up to 10 paper accounts and 3 live accounts per user.</p>
        </div>
      </section>

      {selected && (
        <section className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-panel)] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--ui-text)]">{selected.label || (selected.type === 'paper' ? 'Paper Account' : 'Live Account')}</h2>
              <p className="mt-1 font-mono text-[10px] text-[var(--ui-muted)]">{selected.accountId}</p>
            </div>
            <div className="flex gap-2">
              {!selected.isDefault && <button onClick={() => void handleSetDefault()} className="rounded border border-[var(--ui-border)] px-3 py-2 text-[10px] font-bold text-[var(--ui-text)]">Make default</button>}
              <button onClick={() => void handleArchive()} className="inline-flex items-center gap-1 rounded border border-red-500/30 px-3 py-2 text-[10px] font-bold text-red-400"><Trash2 size={12} />Archive</button>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel-soft)] p-3 text-[10px] leading-relaxed text-[var(--ui-muted)]">
            {selected.type === 'live' ? <CircleAlert size={14} className="mt-0.5 shrink-0 text-amber-400" /> : <ShieldCheck size={14} className="mt-0.5 shrink-0 text-sky-400" />}
            {selected.type === 'live'
              ? 'Live account identity is ready for provider setup. Live execution must remain disabled until a real provider adapter is connected, verified and account-scoped.'
              : 'This account identity is separate in the account registry. Account-specific paper balances, positions and order ledgers must be enforced by runtime persistence before independent execution is enabled.'}
          </div>
          <div className="border-t border-[var(--ui-border)] pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-[var(--ui-text)]">{selected.type === 'live' ? 'MetaApi execution connection' : 'Twelve Data market-data connection'}</h3>
                <p className="mt-1 text-[10px] text-[var(--ui-muted)]">Credentials are encrypted by the server and never returned in plaintext.</p>
              </div>
              {connector?.hasSecrets && <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400"><Check size={12} />Credentials saved</span>}
            </div>
            {selected.type === 'live' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="text-[10px] text-[var(--ui-muted)]">MetaApi account ID<input value={providerAccountId} onChange={e => setProviderAccountId(e.target.value)} className="mt-1 w-full rounded border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)]" /></label>
                <label className="text-[10px] text-[var(--ui-muted)]">Region<input value={providerRegion} onChange={e => setProviderRegion(e.target.value)} className="mt-1 w-full rounded border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)]" /></label>
                <label className="text-[10px] text-[var(--ui-muted)]">Access token<input type="password" value={providerToken} onChange={e => setProviderToken(e.target.value)} placeholder={connector?.hasSecrets ? 'Leave blank to retain saved token' : 'Enter MetaApi token'} className="mt-1 w-full rounded border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)]" /></label>
              </div>
            ) : (
              <label className="block max-w-xl text-[10px] text-[var(--ui-muted)]">Twelve Data API key<input type="password" value={marketDataKey} onChange={e => setMarketDataKey(e.target.value)} placeholder={connector?.hasSecrets ? 'Leave blank to retain saved key' : 'Enter API key'} className="mt-1 w-full rounded border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)]" /></label>
            )}
            <button disabled={savingConnector} onClick={() => void handleSaveConnector()} className="rounded bg-[var(--ui-accent)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{savingConnector ? 'Saving…' : 'Save connection settings'}</button>
          </div>
        </section>
      )}
    </div>
  );
}
