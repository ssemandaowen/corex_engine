import React, { useState, useEffect } from 'react';
import { 
  Play, 
  Loader2,
  Square, 
  HelpCircle, 
  Search, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  BarChart, 
  Activity, 
  Sliders, 
  Cpu, 
  TrendingUp, 
  Database,
  Calendar,
  DollarSign,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Clock,
  Terminal,
  ExternalLink
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { useDataStore, Strategy } from '../store/dataStore';
import { strategiesApi } from '../api/strategies';
import { runApi } from '../api/run';
import { accountsApi, TradingAccount } from '../api/accounts';

export default function WorkspaceView({ 
  onMonitor,
  onBacktestStart
}: { 
  onMonitor?: (id: string) => void;
  onBacktestStart?: (strategyId: string, symbol: string, params: any) => void;
}) {
  const { showToast } = useToast();
  const { strategies, setStrategies, updateStrategyStatus, feedMetrics } = useDataStore();

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Execution modes per strategy ID (defaults to 'PAPER')
  const [rowModes, setRowModes] = useState<Record<string, 'PAPER' | 'LIVE'>>({});
  // Custom symbols per strategy ID (defaults to 'EURUSD')
  const [rowSymbols, setRowSymbols] = useState<Record<string, string>>({});
  // Expanded parameters panel per strategy ID
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  // Edited parameters per strategy ID
  const [rowParams, setRowParams] = useState<Record<string, Record<string, any>>>({});

  // Active runtime instances mapped by strategy ID
  const [activeRuntimes, setActiveRuntimes] = useState<Record<string, any>>({});
  const [allRuntimes, setAllRuntimes] = useState<any[]>([]);
  const [tradingAccounts, setTradingAccounts] = useState<TradingAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');

  // Initial loads and background sync
  const fetchData = async () => {
    try {
      const res = await strategiesApi.list();
      if (res.success) {
        setStrategies(res.payload);
        
        // Populate default values
        const modes: Record<string, 'PAPER' | 'LIVE'> = {};
        const symbols: Record<string, string> = {};
        const params: Record<string, Record<string, any>> = {};
        
        res.payload.forEach((strat: Strategy) => {
          modes[strat.id] = (strat.runtime_params?.mode === 'LIVE' ? 'LIVE' : 'PAPER');
          // Prefer the strategy's own declared symbol universe (from compiled
          // metadata) over the hardcoded 'EURUSD' default — otherwise launching
          // a strategy that only supports e.g. BTC/USD fails with
          // "Symbol 'EURUSD' is not supported".
          symbols[strat.id] = strat.runtime_params?.symbol || strat.symbols?.[0] || 'EURUSD';
          
          // Schema defaults
          const initParams: Record<string, any> = {};
          if (strat.schema) {
            Object.entries(strat.schema).forEach(([key, config]: [string, any]) => {
              initParams[key] = config.default !== undefined ? config.default : '';
            });
          }
          // Only strategy-schema keys belong in `params`. Runtime metadata
          // such as mode/symbol is sent through its own request fields.
          const savedParams = strat.runtime_params && typeof strat.runtime_params === 'object'
            ? strat.runtime_params
            : {};
          params[strat.id] = Object.fromEntries(
            Object.keys(strat.schema || {}).map((key) => [
              key,
              savedParams[key] !== undefined ? savedParams[key] : initParams[key]
            ])
          );
        });

        setRowModes(prev => ({ ...modes, ...prev }));
        setRowSymbols(prev => ({ ...symbols, ...prev }));
        setRowParams(prev => ({ ...params, ...prev }));
      }
    } catch (e) {
      console.error('Failed to load strategies', e);
      showToast('Failed to fetch strategies library', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    accountsApi.list().then((response) => {
      if (!response?.success || !Array.isArray(response.payload)) return;
      const available = response.payload.filter((account: TradingAccount) => account.status === 'active');
      setTradingAccounts(available);
      const savedId = window.localStorage.getItem('corex_selected_trading_account');
      const saved = available.find((account: TradingAccount) => account.accountId === savedId && account.type === 'paper');
      const defaultPaper = available.find((account: TradingAccount) => account.type === 'paper' && account.isDefault);
      const firstPaper = available.find((account: TradingAccount) => account.type === 'paper');
      setSelectedAccountId((saved || defaultPaper || firstPaper)?.accountId || '');
    }).catch((error) => console.error('Failed to load trading accounts', error));
    const handleAccountSelected = (event: Event) => {
      const detail = (event as CustomEvent<{ accountId?: string; type?: string }>).detail;
      if (detail?.accountId && detail.type === 'paper') setSelectedAccountId(detail.accountId);
    };
    window.addEventListener('corex:account-selected', handleAccountSelected);
    return () => window.removeEventListener('corex:account-selected', handleAccountSelected);
  }, []);

  // Runtime membership and state are authoritative WebSocket data. Do not
  // overwrite it with REST snapshots or timer-driven refreshes.
  useEffect(() => {
    const entries = feedMetrics?.engine?.strategies || [];
    const runtimes = entries.map((entry: any) => {
      const scopedName = String(entry.strategyName || '');
      const strategyId = scopedName.includes('::') ? scopedName.split('::').slice(1).join('::') : scopedName;
      const rawStatus = String(entry.status || '').toUpperCase();
      const status = ['ACTIVE', 'RUNNING', 'STARTING', 'STAGED', 'WARMING', 'WARMING_UP', 'STOPPING'].includes(rawStatus)
        ? 'running'
        : ['ERROR', 'CRASHED', 'FAILED'].includes(rawStatus)
          ? 'error'
          : rawStatus === 'PAUSED'
            ? 'paused'
            : ['STOPPED', 'OFFLINE', 'DISABLED'].includes(rawStatus)
              ? 'stopped'
              : 'unknown';
      return {
        ...entry,
        id: strategyId,
        strategyId,
        runtimeId: entry.id,
        name: strategyId || entry.strategyName || 'Unnamed Strategy',
        status,
      };
    }).filter((entry: any) => !!entry.strategyId);
    setAllRuntimes(runtimes);
    const selectedAccountRuntimes = runtimes.filter((runtime: any) =>
      !selectedAccountId || runtime.accountId === selectedAccountId
    );
    const runtimesMap: Record<string, any> = {};
    for (const runtime of selectedAccountRuntimes) {
      if (!runtimesMap[runtime.strategyId] || runtime.status === 'running') {
        runtimesMap[runtime.strategyId] = runtime;
      }
    }
    setActiveRuntimes(runtimesMap);
  }, [feedMetrics, selectedAccountId]);

  // Dispatch parameters and navigate to backtest lab
  const handleTransportBacktest = (strategyId: string) => {
    const symbol = rowSymbols[strategyId] || 'EURUSD';
    const params = rowParams[strategyId] || {};
    
    showToast('Transporting parameters to Backtest Lab simulation...', 'success');
    if (onBacktestStart) {
      onBacktestStart(strategyId, symbol, params);
    } else {
      localStorage.setItem('corex_backtest_pending', JSON.stringify({ strategyId, symbol, params }));
      window.dispatchEvent(new CustomEvent('corex:navigate', { detail: { tab: 'run' } }));
    }
  };

  // Trigger strategy stop signal
  const handleStop = async (id: string, name: string, runtimeId?: string) => {
    try {
      const res = await runApi.stop(id, runtimeId);
      if (res.success) {
        showToast(`Dispatched halt signal. Thread stopped for '${name}'`, 'warning');
        updateStrategyStatus(id, 'stopped');
      } else {
        showToast(res.error || 'Failed to stop execution runtime', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('Error sending stop signal to container', 'error');
    }
  };

  // Trigger start for Paper or Live modes
  const triggerStart = async (id: string, mode: 'PAPER' | 'LIVE') => {
    const strat = strategies.find(s => s.id === id);
    if (!strat) return;

    // Confinement check: maximum active strategies limit (e.g. max 5 active threads)
    const runningCount = allRuntimes.filter((runtime: any) => runtime.status === 'running').length;
    if (runningCount >= 5) {
      showToast('Workspace limit reached. Maximum of 5 concurrent running strategy instances allowed.', 'warning');
      return;
    }

    const symbol = rowSymbols[id] || 'EURUSD';
    const params = rowParams[id] || {};
    const selectedAccount = tradingAccounts.find(account => account.accountId === selectedAccountId);
    if (!selectedAccount || selectedAccount.type !== 'paper') {
      showToast('Select or create an active paper account under Trading Accounts before starting a paper runtime.', 'warning');
      window.dispatchEvent(new CustomEvent('corex:navigate', { detail: { tab: 'account' } }));
      return;
    }
    const canonicalSymbol = symbol.toUpperCase().replace(/[\\/_.-]/g, '');
    const duplicate = allRuntimes.find((runtime: any) =>
      runtime.strategyId === id &&
      runtime.accountId === selectedAccount.accountId &&
      String(runtime.symbol || '').toUpperCase().replace(/[\\/_.-]/g, '') === canonicalSymbol &&
      String(runtime.mode || '').toUpperCase() === mode &&
      runtime.status === 'running'
    );
    if (duplicate) {
      showToast('This strategy is already running for that symbol in the selected account.', 'warning');
      return;
    }

    try {
      const res = await runApi.start(id, {
        mode,
        accountId: selectedAccount.accountId,
        symbol,
        params
      });

      if (res.success) {
        updateStrategyStatus(id, 'running');
        showToast(`Core thread active. Running '${strat.name}' in ${mode} mode.`, 'success');
      } else {
        showToast(res.error || 'Failed to boot sandbox engine thread', 'error');
      }
    } catch (e: any) {
      console.error(e);
      showToast(e.response?.data?.error || 'Failed to spin up execution runtime', 'error');
    }
  };

  // General Dispatch handler for START button
  const handleStartDispatch = (id: string) => {
    const mode = rowModes[id] || 'PAPER';
    
    if (mode === 'LIVE') {
      showToast('Live execution is disabled until an account-bound broker adapter is implemented and validated. Configure the account under Trading Accounts.', 'warning');
      return;
    }
    triggerStart(id, 'PAPER');
  };

  // Toggle Row parameter dropdown expander
  const toggleRowExpansion = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Filtered strategies list
  const filteredStrategies = strategies.filter(strat => 
    strat.name.toLowerCase().includes(searchQuery.toLowerCase())
  );
  // FEED_METRICS is wrapped by the broadcaster as { broker, engine }.
  const feedEngineMetrics = feedMetrics?.engine || feedMetrics || {};
  const feedProvider = feedEngineMetrics.provider || feedMetrics?.broker || {};
  const feedDelivery = feedEngineMetrics.delivery || {};
  const feedSymbols = feedEngineMetrics.symbols || feedMetrics?.broker?.symbols || [];

  return (
    <div className="flex flex-col h-full overflow-hidden select-none bg-[var(--ui-bg)]">
      {/* View Header */}
      <div className="p-4 border-b border-[var(--ui-border)] shrink-0 bg-[#070e20] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-display font-black uppercase tracking-wider text-white flex items-center gap-2">
            <Cpu size={16} className="text-[var(--ui-accent)]" />
            UNIFIED EXECUTION WORKSPACE
          </h2>
          <p className="text-[10px] text-[var(--ui-muted)] uppercase tracking-wider mt-0.5 font-bold">
            Monitor and execute algorithmic strategies across Sandbox and Live Broker connections
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
          {/* Quick Search */}
          <div className="relative w-full sm:w-64">
            <Search size={12} className="absolute left-2.5 top-2.5 text-[var(--ui-muted)]" />
            <input 
              type="text"
              placeholder="Filter by strategy name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full text-xs py-1.5 pl-8 pr-3 rounded border focus:outline-none bg-[#020617] text-white transition-colors"
              style={{ borderColor: 'var(--ui-border)', fontFamily: 'var(--font-sans)' }}
            />
          </div>

          <select
            value={selectedAccountId}
            onChange={(event) => {
              setSelectedAccountId(event.target.value);
              window.localStorage.setItem('corex_selected_trading_account', event.target.value);
            }}
            className="w-full sm:w-52 rounded border border-[var(--ui-border)] bg-[#020617] px-2 py-1.5 text-[10px] font-bold text-white"
            title="Selected paper trading account"
          >
            <option value="">Select paper account</option>
            {tradingAccounts.filter(account => account.type === 'paper').map(account => (
              <option key={account.accountId} value={account.accountId}>
                {account.label || account.accountId}
              </option>
            ))}
          </select>
          <button
            onClick={() => fetchData()}
            className="p-1.5 rounded border border-[var(--ui-border)] hover:bg-[var(--ui-panel-soft)] text-white transition-all cursor-pointer flex items-center justify-center active:scale-95 self-end sm:self-auto"
            title="Refresh strategy library"
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Market-data delivery health: browser socket health is not proof that a
          provider tick reached a Paper strategy. Keep provider and runtime
          delivery counters visible beside the launcher. */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 px-4 pt-3 shrink-0">
        <div className="rounded-lg border p-3 min-w-0" style={{ borderColor: 'var(--ui-border)', background: 'var(--ui-panel)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] uppercase tracking-wider font-bold text-[var(--ui-muted)]">Market provider</span>
            <span className={`h-2 w-2 rounded-full shrink-0 ${feedProvider.connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          </div>
          <div className="text-xs font-black text-white mt-1 truncate">{feedProvider.name || 'Awaiting telemetry'}</div>
          <div className={`text-[9px] font-mono mt-1 ${feedProvider.connected ? 'text-emerald-400' : 'text-amber-400'}`}>
            {feedProvider.connected ? 'TRANSPORT CONNECTED' : 'TRANSPORT NOT CONFIRMED'}
          </div>
        </div>
        <div className="rounded-lg border p-3 min-w-0" style={{ borderColor: 'var(--ui-border)', background: 'var(--ui-panel)' }}>
          <span className="text-[9px] uppercase tracking-wider font-bold text-[var(--ui-muted)]">Market events</span>
          <div className="text-lg font-mono font-black text-white mt-1">{Number(feedEngineMetrics.totalTicks || 0).toLocaleString()}</div>
          <div className="text-[9px] text-[var(--ui-muted)] mt-1 truncate">{(feedSymbols || []).map((item: any) => item.symbol).join(', ') || 'No symbols observed yet'}</div>
        </div>
        <div className="rounded-lg border p-3 min-w-0" style={{ borderColor: 'var(--ui-border)', background: 'var(--ui-panel)' }}>
          <span className="text-[9px] uppercase tracking-wider font-bold text-[var(--ui-muted)]">Strategy callbacks</span>
          <div className="text-lg font-mono font-black text-white mt-1">{Number(feedDelivery.processedRuntimeTicks || 0).toLocaleString()}</div>
          <div className="text-[9px] text-[var(--ui-muted)] mt-1">Matched: {Number(feedDelivery.matchedRuntimeTicks || 0).toLocaleString()}</div>
        </div>
        <div className="rounded-lg border p-3 min-w-0" style={{ borderColor: 'var(--ui-border)', background: 'var(--ui-panel)' }}>
          <span className="text-[9px] uppercase tracking-wider font-bold text-[var(--ui-muted)]">Delivery health</span>
          <div className={`text-lg font-mono font-black mt-1 ${Number(feedDelivery.failedRuntimeTicks || 0) > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {Number(feedDelivery.failedRuntimeTicks || 0).toLocaleString()} failed
          </div>
          <div className="text-[9px] text-[var(--ui-muted)] mt-1">Unmatched: {Number(feedDelivery.unmatchedTicks || 0).toLocaleString()} · Subs: {Number(feedDelivery.activeSubscriptions || 0)}</div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {loading ? (
          <div className="h-48 flex flex-col items-center justify-center gap-3">
            <Loader2 className="animate-spin text-[var(--ui-accent)]" size={24} />
            <span className="text-xs text-[var(--ui-muted)] uppercase font-bold tracking-wider">
              Initializing Strategy Execution Registry...
            </span>
          </div>
        ) : filteredStrategies.length === 0 ? (
          <div className="h-48 rounded-xl border border-dashed border-[var(--ui-border)] flex flex-col items-center justify-center text-center p-6">
            <Sliders size={32} className="text-[var(--ui-muted)] mb-3" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              No strategy templates found
            </h3>
            <p className="text-[10px] text-[var(--ui-muted)] max-w-sm mt-1">
              {searchQuery ? "No results match your active workspace query filter." : "Get started by compiling or creating a strategy script inside the Strategy Library first."}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredStrategies.map((strat) => {
              const stratRuntimes = allRuntimes.filter(r => r.strategyId === strat.id || r.name === strat.name || r.strategyName === strat.name);
              const isUsed = stratRuntimes.length > 0;
              const isExpanded = !!expandedRows[strat.id];
              const activeMode = rowModes[strat.id] || 'PAPER';
              const activeSymbol = rowSymbols[strat.id] || 'EURUSD';

              // Calculate combined real-time P&L for all active instances of this strategy
              const combinedPnl = stratRuntimes.reduce((sum, run) => {
                const p = run.pnl !== undefined ? run.pnl : (run.unrealizedPnl !== undefined ? run.unrealizedPnl : 0);
                return sum + p;
              }, 0);

              return (
                <div 
                  key={strat.id} 
                  className="border rounded-xl bg-[#070e20] shadow-lg overflow-hidden transition-all duration-300 group"
                  style={{ 
                    borderColor: isExpanded 
                      ? 'var(--ui-accent)' 
                      : isUsed 
                        ? 'rgba(16, 185, 129, 0.4)' 
                        : 'var(--ui-border)',
                    boxShadow: isExpanded ? '0 0 15px rgba(30, 144, 255, 0.15)' : 'none'
                  }}
                >
                  {/* --- PARENT SLOT HEADER RACK --- */}
                  <div 
                    onClick={() => toggleRowExpansion(strat.id)}
                    className="relative flex flex-col lg:flex-row items-stretch lg:items-center justify-between p-4 cursor-pointer hover:bg-slate-900/40 transition-all gap-4 select-none"
                  >
                    {/* Left Active/Idle Accent Strip */}
                    <div 
                      className="absolute left-0 top-0 bottom-0 w-1 transition-all duration-300" 
                      style={{ 
                        backgroundColor: isExpanded 
                          ? 'var(--ui-accent)' 
                          : isUsed 
                            ? 'var(--ui-positive)' 
                            : 'rgba(255, 255, 255, 0.15)' 
                      }}
                    />

                    {/* Left side info block */}
                    <div className="flex items-center gap-3.5 pl-2 min-w-0 flex-1">
                      <div className="p-1.5 rounded-lg bg-[#020617] border border-[var(--ui-border)]/60 text-[var(--ui-muted)] group-hover:text-white transition-colors shrink-0">
                        <ChevronDown 
                          size={15} 
                          className={`transition-transform duration-300 ${isExpanded ? 'rotate-180 text-[var(--ui-accent)]' : ''}`} 
                        />
                      </div>
                      
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="font-display font-black text-xs md:text-sm text-white tracking-wide truncate uppercase">
                            {strat.name}
                          </h3>
                          <span className={`text-[8px] font-sans font-black px-2 py-0.5 rounded border tracking-wider transition-all duration-300 ${
                            isUsed 
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' 
                              : 'bg-slate-500/10 text-slate-400 border-slate-500/20'
                          }`}>
                            {isUsed ? 'ACTIVE RUNTIME' : 'IDLE SLOT'}
                          </span>
                        </div>
                        
                        <div className="flex items-center gap-2 mt-1 font-mono text-[9px] text-[var(--ui-muted)] flex-wrap">
                          <span className="text-[var(--ui-accent)] font-semibold">REF // {strat.id.slice(0, 8).toUpperCase()}</span>
                          <span>•</span>
                          <span>UPDATED: {new Date(strat.updatedAt).toLocaleTimeString()}</span>
                          {strat.schema && (
                            <>
                              <span>•</span>
                              <span>PARAMS: {Object.keys(strat.schema).length} MATRIX</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right side stats metadata */}
                    <div className="flex items-center gap-4 text-xs font-mono shrink-0 pl-2 lg:pl-0 border-l lg:border-l-0 border-[var(--ui-border)]/30">
                      <div className="flex flex-col items-start lg:items-end gap-0.5">
                        <span className="text-[9px] text-[var(--ui-muted)] uppercase tracking-wider font-bold">Threads Slot Count</span>
                        <span className="text-[11px] font-black text-white">
                          [ <span className={isUsed ? "text-[var(--ui-positive)]" : "text-slate-500"}>{stratRuntimes.length} Active</span> ]
                        </span>
                      </div>

                      {isUsed && (
                        <div className="flex flex-col items-start lg:items-end gap-0.5 border-l border-[var(--ui-border)]/30 pl-4">
                          <span className="text-[9px] text-[var(--ui-muted)] uppercase tracking-wider font-bold">Combined Float P&amp;L</span>
                          <span className={`text-[11px] font-black font-mono px-2 py-0.5 rounded ${
                            combinedPnl >= 0 
                              ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 shadow-[0_0_10px_rgba(16,185,129,0.08)]' 
                              : 'text-red-400 bg-red-500/10 border border-red-500/20 shadow-[0_0_10px_rgba(239,68,68,0.08)]'
                          }`}>
                            {combinedPnl >= 0 ? '+' : ''}${combinedPnl.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* --- CHILD SUBSLOTS PANEL --- */}
                  {isExpanded && (
                    <div className="border-t border-[var(--ui-border)] bg-[#020617]/70 p-4 space-y-5 transition-all duration-300">
                      
                      {/* Active Subslots Section */}
                      <div>
                        <div className="flex items-center justify-between mb-3.5">
                          <span className="text-[9px] font-black uppercase tracking-widest text-[var(--ui-muted)] flex items-center gap-1.5">
                            <Terminal size={10} className="text-[var(--ui-accent)]" />
                            Active Engine Instance Threads (Nested Subslots)
                          </span>
                          <span className="text-[9px] font-mono text-[var(--ui-muted)]">
                            Active allocation limit: 1 Strategy / 5 Instances
                          </span>
                        </div>

                        {isUsed ? (
                          <div className="space-y-2">
                            {stratRuntimes.map((runtime, idx) => {
                              const rStatus = (runtime.status || 'running').toLowerCase();
                              const rPnl = runtime.pnl !== undefined ? runtime.pnl : (runtime.unrealizedPnl !== undefined ? runtime.unrealizedPnl : 0);
                              const rSide = runtime.positionSnapshot?.side || runtime.side || 'FLAT';
                              const rQty = runtime.positionSnapshot?.qty || runtime.qty || 0;
                              const rEntry = runtime.positionSnapshot?.entryPrice || runtime.entryPrice || 0;
                              const runtimeFeed = feedDelivery.runtimes?.find((item: any) => item.runtimeId === (runtime.runtimeId || runtime.id));
                              const runtimeIsRunning = ['active', 'running', 'online'].includes(rStatus);
                              
                              return (
                                <div 
                                  key={runtime.runtimeId || runtime.id || idx}
                                  className="p-3 rounded-lg border bg-[#070e20]/90 border-[var(--ui-border)]/50 hover:border-[var(--ui-border-strong)] transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-3 group/row"
                                >
                                  {/* Thread ID & Mode & Symbol */}
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span className="text-[9px] font-mono font-black text-[var(--ui-muted)] bg-[#020617] px-2 py-1 rounded border border-[var(--ui-border)]/40 shrink-0">
                                      T#{String(idx + 1).padStart(2, '0')}
                                    </span>

                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className={`text-[8px] font-black font-sans px-1.5 py-0.5 rounded border tracking-wider uppercase shrink-0 ${
                                          runtime.mode === 'LIVE' 
                                            ? 'bg-amber-500/15 border-amber-500/25 text-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.05)]' 
                                            : 'bg-blue-500/15 border-blue-500/25 text-blue-400'
                                        }`}>
                                          {runtime.mode}
                                        </span>
                                        <span className="text-xs font-mono font-black text-white tracking-widest uppercase">
                                          {runtime.symbol}
                                        </span>
                                        <div className="flex items-center gap-1">
                                          <span className={`h-1.5 w-1.5 rounded-full ${runtimeIsRunning ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
                                          <span className={`text-[9px] font-bold uppercase font-sans ${runtimeIsRunning ? 'text-emerald-400' : 'text-red-400'}`}>
                                            {rStatus}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 mt-1 font-mono text-[9px] text-[var(--ui-muted)] flex-wrap">
                                        <span>UPTIME: {runtime.uptime != null ? runtime.uptime : '—'}</span>
                                        <span>•</span>
                                        <span>TICKS: {Number(runtimeFeed?.processedTicks || 0)}/{Number(runtimeFeed?.receivedTicks || 0)}</span>
                                        <span>•</span>
                                        <span>LAST TICK: {runtimeFeed?.lastTickAt ? new Date(runtimeFeed.lastTickAt).toLocaleTimeString() : '—'}</span>
                                        <span>•</span>
                                        <span>ID: {runtime.runtimeId ? runtime.runtimeId.slice(0, 10) : 'N/A'}</span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Position Snapshot & Float P&L */}
                                  <div className="flex items-center gap-4 font-mono text-xs w-full md:w-auto justify-between md:justify-end border-t md:border-t-0 pt-2.5 md:pt-0 border-[var(--ui-border)]/20">
                                    <div className="flex flex-col items-start md:items-end gap-0.5">
                                      <span className="text-[8px] uppercase font-bold text-[var(--ui-muted)] tracking-wider">Position side</span>
                                      <div className="flex items-center gap-1.5">
                                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${
                                          rSide === 'LONG' 
                                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' 
                                            : rSide === 'SHORT' 
                                              ? 'bg-red-500/10 text-red-400 border border-red-500/20' 
                                              : 'bg-slate-500/10 text-slate-400 border border-slate-500/20'
                                        }`}>
                                          {rSide}
                                        </span>
                                        {rQty > 0 && (
                                          <span className="text-[10px] text-white font-medium">
                                            {rQty.toFixed(2)} Lots @ {rEntry.toFixed(5)}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex flex-col items-start md:items-end gap-0.5 border-l border-[var(--ui-border)]/30 pl-4">
                                      <span className="text-[8px] uppercase font-bold text-[var(--ui-muted)] tracking-wider">Unrealized profit</span>
                                      <span className={`text-xs font-black tracking-wide ${rPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                        {rPnl >= 0 ? '▲' : '▼'} {rPnl >= 0 ? '+' : ''}${rPnl.toFixed(2)}
                                      </span>
                                    </div>
                                  </div>

                                  {/* Thread Control Operations */}
                                  <div className="flex items-center gap-1.5 shrink-0 w-full md:w-auto mt-2 md:mt-0 pt-2 md:pt-0 border-t md:border-t-0 border-[var(--ui-border)]/20">
                                    {onMonitor && (
                                      <button
                                        onClick={() => onMonitor(runtime.id || runtime.runtimeId)}
                                        className="flex-1 md:flex-none px-2.5 py-1.5 rounded text-[9px] font-black uppercase tracking-wider bg-[var(--ui-accent)] hover:opacity-90 text-white transition-all cursor-pointer flex items-center justify-center gap-1 active:scale-95 shadow-sm"
                                        title="Monitor active charting data and logs feed"
                                      >
                                        <Activity size={10} />
                                        <span>Monitor</span>
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleStop(runtime.id || runtime.runtimeId, `${strat.name} [T#${idx + 1}]`, runtime.runtimeId)}
                                      className="flex-1 md:flex-none px-2.5 py-1.5 rounded text-[9px] font-black uppercase tracking-wider bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 transition-all cursor-pointer flex items-center justify-center gap-1 active:scale-95"
                                      title="Dispatch emergency stop signal to strategy container"
                                    >
                                      <Square size={10} className="fill-red-400" />
                                      <span>Stop Thread</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="p-4 text-center border border-dashed border-[var(--ui-border)]/40 rounded-xl text-[10px] text-[var(--ui-muted)] italic font-mono bg-black/10">
                            NO ACTIVE RUNNING THREADS DETECTED IN THIS STRATEGY SLOT
                          </div>
                        )}
                      </div>

                      {/* Horizontal Separator */}
                      <div className="border-t border-[var(--ui-border)]/50 my-1" />

                      {/* Provisioning Console */}
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-1">
                        
                        {/* Provision New Thread */}
                        <div className="lg:col-span-1 space-y-4 pr-0 lg:pr-5 lg:border-r border-[var(--ui-border)]/40 flex flex-col justify-between">
                          <div>
                            <span className="text-[9px] font-black uppercase tracking-widest text-[var(--ui-muted)] block mb-3.5">
                              PROVISION NEW THREAD
                            </span>

                            <div className="space-y-3.5">
                              <div>
                                <label className="text-[9px] text-[var(--ui-muted)] uppercase tracking-wider font-bold block mb-1.5">Execution Environment</label>
                                <div className="flex items-center rounded border border-[var(--ui-border)] bg-[#020617] p-0.5 w-full">
                                  <button
                                    onClick={() => setRowModes(prev => ({ ...prev, [strat.id]: 'PAPER' }))}
                                    className={`flex-1 py-1 rounded text-[9px] font-sans font-black uppercase tracking-wider transition-all cursor-pointer text-center ${activeMode === 'PAPER' ? 'bg-blue-500/15 text-blue-400 border border-blue-500/20 shadow-[0_0_8px_rgba(59,130,246,0.08)]' : 'text-[var(--ui-muted)] hover:text-slate-300'}`}
                                  >
                                    Sandbox (Paper)
                                  </button>
                                  <button
                                    onClick={() => setRowModes(prev => ({ ...prev, [strat.id]: 'LIVE' }))}
                                    className={`flex-1 py-1 rounded text-[9px] font-sans font-black uppercase tracking-wider transition-all cursor-pointer text-center ${activeMode === 'LIVE' ? 'bg-amber-500/15 text-amber-500 border border-amber-500/20 shadow-[0_0_8px_rgba(245,158,11,0.08)]' : 'text-[var(--ui-muted)] hover:text-slate-300'}`}
                                  >
                                    Live Broker
                                  </button>
                                </div>
                              </div>

                              <div>
                                <label className="text-[9px] text-[var(--ui-muted)] uppercase tracking-wider font-bold block mb-1.5">Target Symbol Ticker</label>
                                <div className="flex items-center gap-1.5 bg-[#020617] px-2.5 py-1.5 rounded border border-[var(--ui-border)] w-full">
                                  <input 
                                    type="text"
                                    value={activeSymbol}
                                    onChange={(e) => setRowSymbols(prev => ({ ...prev, [strat.id]: e.target.value.toUpperCase() }))}
                                    placeholder="EURUSD"
                                    className="w-full text-xs font-mono font-black uppercase bg-transparent text-white focus:outline-none"
                                  />
                                </div>
                              </div>

                              {activeMode === 'LIVE' && (
                                <div>
                                  <p className="text-[10px] leading-relaxed text-amber-400">
                                    Live execution is not enabled yet. Configure a live trading account under Accounts; CoreX will enable execution only after its broker adapter is validated.
                                  </p>
                                  <button
                                    onClick={() => window.dispatchEvent(new CustomEvent('corex:navigate', { detail: { tab: 'account' } }))}
                                    className="w-full rounded border border-amber-500/30 px-2 py-1.5 text-[9px] font-bold uppercase text-amber-400 hover:bg-amber-500/10"
                                  >
                                    Open Trading Accounts
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="pt-4 space-y-2 mt-4 lg:mt-0">
                            <button
                              onClick={() => handleStartDispatch(strat.id)}
                              className={`w-full py-2.5 rounded text-[10px] font-black uppercase tracking-widest border transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-[0.98] shadow-md ${activeMode === 'LIVE' ? "bg-amber-500/15 border-amber-500/30 text-amber-400 hover:bg-amber-500/25" : "bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25"}`}
                            >
                              <Play size={11} className="fill-current" />
                              <span>
                                {activeMode === 'LIVE' ? 'Deploy Live Thread' : 'Boot Sandbox Instance'}
                              </span>
                            </button>

                            <button
                              onClick={() => handleTransportBacktest(strat.id)}
                              className="w-full py-2 bg-violet-600/10 hover:bg-violet-600/20 border border-violet-500/20 text-violet-400 text-[10px] font-black uppercase tracking-wider rounded flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all"
                              title="Send parameter set to Backtest report simulation panel"
                            >
                              <TrendingUp size={11} />
                              <span>Run Backtest in Lab ↗</span>
                            </button>
                          </div>
                        </div>

                        {/* Parameter Matrix Matrix */}
                        <div className="lg:col-span-2 space-y-4">
                          <span className="text-[9px] font-black uppercase tracking-widest text-[var(--ui-muted)] block">
                            STRATEGY RUNTIME PARAMETER MATRIX
                          </span>

                          {strat.schema && Object.keys(strat.schema).length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[300px] overflow-y-auto pr-1">
                              {Object.entries(strat.schema).map(([key, config]: [string, any]) => {
                                const val = (rowParams[strat.id] || {})[key];
                                const isNumeric = config.type === 'number' || config.type === 'integer';
                                const isBoolean = config.type === 'boolean';

                                return (
                                  <div key={key} className="p-3 rounded border border-[var(--ui-border)]/45 bg-[#070e20] flex flex-col justify-between min-h-[85px] hover:border-[var(--ui-border)]/80 transition-colors">
                                    <div className="flex flex-col">
                                      <span className="text-[10px] font-bold text-slate-300 font-mono tracking-wide">{key}</span>
                                      <span className="text-[9px] text-[var(--ui-muted)] leading-tight mt-0.5">{config.description || 'Custom strategy config.'}</span>
                                    </div>

                                    <div className="mt-3">
                                      {isBoolean ? (
                                        <div className="flex items-center gap-2">
                                          <button
                                            onClick={() => {
                                              setRowParams(prev => {
                                                const sParams = prev[strat.id] || {};
                                                return {
                                                  ...prev,
                                                  [strat.id]: { ...sParams, [key]: !val }
                                                };
                                              });
                                            }}
                                            className="w-8 h-4 rounded-full p-0.5 transition-colors cursor-pointer"
                                            style={{
                                              backgroundColor: val ? 'var(--ui-accent)' : 'var(--ui-border)'
                                            }}
                                          >
                                            <div 
                                              className="w-3 h-3 rounded-full bg-white transition-transform duration-200"
                                              style={{
                                                transform: val ? 'translateX(16px)' : 'translateX(0)'
                                              }}
                                            />
                                          </button>
                                          <span className="text-[9px] font-mono text-[var(--ui-muted)] uppercase">
                                            {val ? 'TRUE' : 'FALSE'}
                                          </span>
                                        </div>
                                      ) : (
                                        <input 
                                          type={isNumeric ? "number" : "text"}
                                          step={config.type === 'number' ? "0.01" : "1"}
                                          value={val !== undefined ? val : ''}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            const parsed = isNumeric ? parseFloat(raw) : raw;
                                            setRowParams(prev => {
                                              const sParams = prev[strat.id] || {};
                                              return {
                                                ...prev,
                                                [strat.id]: { ...sParams, [key]: isNaN(parsed as any) ? raw : parsed }
                                              };
                                            });
                                          }}
                                          className="w-full text-xs p-1.5 rounded border focus:outline-none bg-[#020617] border-[var(--ui-border)] text-white font-mono"
                                        />
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="p-8 rounded-xl border border-dashed border-[var(--ui-border)]/40 bg-black/15 flex flex-col items-center justify-center text-center">
                              <Database size={16} className="text-[var(--ui-muted)] mb-1" />
                              <span className="text-[9px] uppercase font-bold text-[var(--ui-muted)] font-mono">No configurable parameter matrix schema</span>
                              <p className="text-[9px] text-[var(--ui-muted)] mt-1 max-w-xs leading-normal">Use a defineSchema() block inside strategy script code to register parameter controls dynamically.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
