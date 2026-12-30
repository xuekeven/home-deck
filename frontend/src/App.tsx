import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Moon, RefreshCw, Search, Settings, Sun } from 'lucide-react';
import { apiUrl, fetchDiscovery, fetchHosts, fetchPreferences, fetchSoftware, fetchTelemetry, patchJobOverride, patchPreferences, patchServiceOverride, patchSoftwareOverride, postJobScheduleAction, postRunJob, postServiceAction, saveHostOrder, type JobOverridePatch, type ServiceOverridePatch, type SoftwareOverridePatch } from './api';
import { ConfirmModal } from './components/ConfirmModal';
import { DetailDrawer, type DrawerTarget } from './components/DetailDrawer';
import { DiscoveryModal } from './components/DiscoveryModal';
import { JobEditModal } from './components/JobEditModal';
import { JobsTable, JOBS_DEFAULT_COLUMNS } from './components/JobsTable';
import { OrderModal } from './components/OrderModal';
import { ServiceEditModal } from './components/ServiceEditModal';
import { SectionHeader } from './components/SectionHeader';
import { ServiceTable, SERVICE_DEFAULT_COLUMNS, resolveColKeys } from './components/ServiceTable';
import { SettingsModal } from './components/SettingsModal';
import { DEFAULT_SOFTWARE_CATEGORIES, SoftwareCategoriesModal } from './components/SoftwareCategoriesModal';
import { SoftwareEditModal } from './components/SoftwareEditModal';
import { SoftwareView, SOFTWARE_DEFAULT_COLUMNS } from './components/SoftwareView';
import { TelemetrySection } from './components/TelemetrySection';
import type { DiscoveryResponse, HostInfo, JobItem, ServiceItem, SoftwareItem, SoftwareResponse, TelemetrySnapshot, UiPreferences } from './types';

type TabKey = 'all' | 'apps' | 'infra' | 'jobs' | 'software';

function applyOrder<T extends { id: string }>(items: T[], order?: string[]): T[] {
  if (!order || order.length === 0) return items;
  const idxMap = new Map(order.map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ai = idxMap.has(a.id) ? (idxMap.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
    const bi = idxMap.has(b.id) ? (idxMap.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return 0;
  });
}

export default function App() {
  const [hosts, setHosts] = useState<HostInfo[]>([
    { id: 'homeserver', label: 'homeserver · Ubuntu 24.04', short_label: 'homeserver', type: 'local' },
    { id: 'txserver', label: 'txserver · Ubuntu 26.04', short_label: 'txserver', type: 'ssh' },
  ]);
  const [activeHost, setActiveHost] = useState<string>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('homedeck-host') : null;
    return saved || 'homeserver';
  });
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const hostMenuRef = useRef<HTMLDivElement | null>(null);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [software, setSoftware] = useState<SoftwareResponse | null>(null);
  const [loadingSoftware, setLoadingSoftware] = useState(false);
  const [loadingDiscovery, setLoadingDiscovery] = useState(true);
  const [syncAgo, setSyncAgo] = useState<number>(0);
  const [scanning, setScanning] = useState(false);

  const hostCacheRef = useRef<Record<string, { telemetry?: TelemetrySnapshot; discovery?: DiscoveryResponse; software?: SoftwareResponse }>>({});
  const activeHostRef = useRef<string>(activeHost);
  activeHostRef.current = activeHost;

  const [orderModalGroup, setOrderModalGroup] = useState<'app' | 'infra' | 'jobs' | 'software' | null>(null);
  const [editingSvc, setEditingSvc] = useState<ServiceItem | null>(null);
  const [editingJob, setEditingJob] = useState<JobItem | null>(null);
  const [editingSoftware, setEditingSoftware] = useState<SoftwareItem | null>(null);
  const [softwareCatOpen, setSoftwareCatOpen] = useState(false);
  const [appCollapsed, setAppCollapsed] = useState<boolean>(false);
  const [infraCollapsed, setInfraCollapsed] = useState<boolean>(false);
  const [jobsCollapsed, setJobsCollapsed] = useState<boolean>(false);
  const [softwareCollapsed, setSoftwareCollapsed] = useState<boolean>(false);
  const [prefs, setPrefs] = useState<UiPreferences>({});

  const [activeTab, setActiveTab] = useState<TabKey>('all');
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [filterKey, setFilterKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [busyJobIds, setBusyJobIds] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    svc: ServiceItem | null;
    action: 'start' | 'stop' | 'restart' | null;
    warning: string;
  }>({ svc: null, action: null, warning: '' });

  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const loadDiscovery = useCallback(
    async (force = false, targetHost?: string) => {
      const h = targetHost || activeHostRef.current;
      if (force) setScanning(true);
      try {
        const res = await fetchDiscovery(h, force);
        hostCacheRef.current[h] = { ...hostCacheRef.current[h], discovery: res };
        if (activeHostRef.current === h) {
          setDiscovery(res);
          setLoadingDiscovery(false);
          setSyncAgo(0);
        }
      } catch (e: unknown) {
        if (activeHostRef.current === h) setLoadingDiscovery(false);
        if (force) notify(e instanceof Error ? e.message : '扫描失败', true);
      } finally {
        if (force) setScanning(false);
      }
    },
    [notify],
  );

  const loadSoftware = useCallback(
    async (force = false, targetHost?: string) => {
      const h = targetHost || activeHostRef.current;
      setLoadingSoftware(true);
      try {
        const res = await fetchSoftware(h, force);
        hostCacheRef.current[h] = { ...hostCacheRef.current[h], software: res };
        if (activeHostRef.current === h) setSoftware(res);
      } catch (e: unknown) {
        if (force) notify(e instanceof Error ? e.message : '扫描安装软件失败', true);
      } finally {
        if (activeHostRef.current === h) setLoadingSoftware(false);
      }
    },
    [notify],
  );

  // Fetch configured hosts once and warm cache for background hosts
  useEffect(() => {
    fetchHosts()
      .then((list) => {
        if (list.length > 0) {
          setHosts(list);
          list.forEach((h) => {
            if (h.id !== activeHostRef.current && !hostCacheRef.current[h.id]?.discovery) {
              fetchDiscovery(h.id, false)
                .then((d) => {
                  hostCacheRef.current[h.id] = { ...hostCacheRef.current[h.id], discovery: d };
                })
                .catch(() => {});
              fetchTelemetry(h.id)
                .then((t) => {
                  hostCacheRef.current[h.id] = { ...hostCacheRef.current[h.id], telemetry: t };
                })
                .catch(() => {});
            }
          });
        }
      })
      .catch(() => {});
  }, []);

  const savePref = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    patchPreferences(patch).catch(() => {});
  }, []);

  // Load UI preferences from server once on mount
  useEffect(() => {
    fetchPreferences()
      .then((p) => {
        setPrefs(p);
        if (p.theme === 'light' || p.theme === 'dark') setTheme(p.theme);
        if (typeof p.collapsed_app === 'boolean') setAppCollapsed(p.collapsed_app);
        if (typeof p.collapsed_infra === 'boolean') setInfraCollapsed(p.collapsed_infra);
        if (typeof p.collapsed_jobs === 'boolean') setJobsCollapsed(p.collapsed_jobs);
        if (typeof p.collapsed_software === 'boolean') setSoftwareCollapsed(p.collapsed_software);
      })
      .catch(() => {});
  }, []);

  // Close host dropdown on outside click
  useEffect(() => {
    if (!hostMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (hostMenuRef.current && !hostMenuRef.current.contains(e.target as Node)) {
        setHostMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [hostMenuOpen]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Lock background page scroll while any modal or drawer is open
  const hasOverlay = Boolean(drawer || settingsOpen || discoveryOpen || orderModalGroup || editingSvc || editingJob || editingSoftware || softwareCatOpen || confirmState.svc);
  useEffect(() => {
    if (!hasOverlay) return;
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarW = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarW > 0) {
      document.body.style.paddingRight = `${scrollbarW}px`;
    }
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, [hasOverlay]);

  // Initial load + periodic discovery refresh (instant cache hit on host switch)
  useEffect(() => {
    const cached = hostCacheRef.current[activeHost];
    if (cached?.telemetry) setTelemetry(cached.telemetry);
    if (cached?.discovery) {
      setDiscovery(cached.discovery);
      setLoadingDiscovery(false);
    } else {
      setDiscovery(null);
      setLoadingDiscovery(true);
    }
    if (cached?.software) {
      setSoftware(cached.software);
    } else {
      setSoftware(null);
    }
    setDrawer(null);
    setFilterKey(null);
    setSyncAgo(0);

    fetchTelemetry(activeHost)
      .then((t) => {
        hostCacheRef.current[activeHost] = { ...hostCacheRef.current[activeHost], telemetry: t };
        if (activeHostRef.current === activeHost) setTelemetry(t);
      })
      .catch(() => {});
    loadDiscovery(false, activeHost);
    loadSoftware(false, activeHost);
    const discTimer = window.setInterval(() => {
      loadDiscovery(false, activeHost);
      loadSoftware(false, activeHost);
    }, 600000);
    const agoTimer = window.setInterval(() => setSyncAgo((v) => v + 1), 1000);
    return () => {
      window.clearInterval(discTimer);
      window.clearInterval(agoTimer);
    };
  }, [activeHost, loadDiscovery, loadSoftware]);

  const refreshAll = useCallback(() => {
    loadDiscovery(true);
    loadSoftware(true);
  }, [loadDiscovery, loadSoftware]);

  // SSE telemetry stream (re-connects on host switch)
  useEffect(() => {
    const es = new EventSource(apiUrl(`api/telemetry/stream?host=${encodeURIComponent(activeHost)}`));
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        if (!parsed.error) {
          hostCacheRef.current[activeHost] = { ...hostCacheRef.current[activeHost], telemetry: parsed };
          if (activeHostRef.current === activeHost) setTelemetry(parsed);
        }
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, [activeHost]);

  // Cmd/Ctrl+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'Escape') {
        setDrawer(null);
        setSettingsOpen(false);
        setDiscoveryOpen(false);
        setOrderModalGroup(null);
        setEditingSvc(null);
        setEditingJob(null);
        setHostMenuOpen(false);
        setConfirmState({ svc: null, action: null, warning: '' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const runAction = useCallback(
    async (svc: ServiceItem, action: 'start' | 'stop' | 'restart', confirmed = false) => {
      if (svc.protected && (action === 'stop' || action === 'restart') && !confirmed) {
        setConfirmState({
          svc,
          action,
          warning: svc.warning || `操作 ${svc.label} 可能会影响依赖它的其他服务。`,
        });
        return;
      }
      setBusyIds((p) => ({ ...p, [svc.id]: true }));
      try {
        const res = await postServiceAction(activeHost, svc.id, action, confirmed);
        if (res.require_confirm) {
          setConfirmState({ svc, action, warning: res.warning || '请二次确认操作。' });
          return;
        }
        notify(res.message || `已执行 ${action}`);
        await loadDiscovery(true, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '操作失败', true);
      } finally {
        setBusyIds((p) => ({ ...p, [svc.id]: false }));
      }
    },
    [activeHost, loadDiscovery, notify],
  );

  const handleRunJob = useCallback(
    async (job: JobItem) => {
      try {
        const res = await postRunJob(activeHost, job.id);
        notify(res.message);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '触发失败', true);
      }
    },
    [activeHost, notify],
  );

  const handleToggleJob = useCallback(
    async (job: JobItem, action: 'start' | 'stop') => {
      setBusyJobIds((prev) => ({ ...prev, [job.id]: true }));
      try {
        const res = await postJobScheduleAction(activeHost, job.id, action);
        notify(res.message);
        await loadDiscovery(true, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '操作失败', true);
      } finally {
        setBusyJobIds((prev) => ({ ...prev, [job.id]: false }));
      }
    },
    [activeHost, loadDiscovery, notify],
  );

  const handleSaveServiceOverride = useCallback(
    async (svc: ServiceItem, updates: ServiceOverridePatch) => {
      try {
        const res = await patchServiceOverride(activeHost, svc.id, updates);
        notify(res.message || '服务配置已保存');
        await loadDiscovery(true, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '保存失败', true);
        throw e;
      }
    },
    [activeHost, loadDiscovery, notify],
  );

  const handleSaveJobOverride = useCallback(
    async (job: JobItem, updates: JobOverridePatch) => {
      try {
        const res = await patchJobOverride(activeHost, job.id, updates);
        notify(res.message || '定时任务配置已保存');
        await loadDiscovery(true, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '保存失败', true);
        throw e;
      }
    },
    [activeHost, loadDiscovery, notify],
  );

  const softwareCategories = useMemo(
    () => (prefs.software_categories && prefs.software_categories.length > 0 ? prefs.software_categories : DEFAULT_SOFTWARE_CATEGORIES),
    [prefs.software_categories],
  );

  const handleSaveSoftwareCategories = useCallback(
    async (nextCategories: string[], renames: Array<{ from: string; to: string }>) => {
      try {
        savePref({ software_categories: nextCategories });
        if (renames.length > 0 && software?.items?.length) {
          const renameMap = new Map(renames.map((r) => [r.from, r.to]));
          const toPatch = software.items.filter((it) => renameMap.has(it.category));
          await Promise.all(
            toPatch.map((it) => patchSoftwareOverride(activeHost, it.id, { category: renameMap.get(it.category)! })),
          );
          await loadSoftware(false, activeHost);
        }
        notify('分类已保存');
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '保存分类失败', true);
        throw e;
      }
    },
    [activeHost, loadSoftware, notify, savePref, software?.items],
  );

  const handleSaveSoftwareOverride = useCallback(
    async (item: SoftwareItem, updates: SoftwareOverridePatch) => {
      try {
        const res = await patchSoftwareOverride(activeHost, item.id, updates);
        notify(res.message || '软件信息已保存');
        await loadSoftware(false, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '保存失败', true);
        throw e;
      }
    },
    [activeHost, loadSoftware, notify],
  );

  const handleSaveOrder = useCallback(
    async (group: 'app' | 'infra' | 'jobs' | 'software', ids: string[]) => {
      try {
        const res = await saveHostOrder(activeHost, group, ids);
        notify(res.message || '顺序已保存');
        await loadDiscovery(false, activeHost);
      } catch (e: unknown) {
        notify(e instanceof Error ? e.message : '保存排序失败', true);
        throw e;
      }
    },
    [activeHost, loadDiscovery, notify],
  );

  const handleSaveColOrder = useCallback(
    async (group: 'app' | 'infra' | 'jobs' | 'software', keys: string[]) => {
      const defaults =
        group === 'jobs'
          ? JOBS_DEFAULT_COLUMNS
          : group === 'software'
            ? SOFTWARE_DEFAULT_COLUMNS
            : SERVICE_DEFAULT_COLUMNS;
      const orderKey = `${group}_col_order` as const;
      const widthKey = `${group}_col_widths` as const;
      const curOrder = resolveColKeys(defaults, prefs[orderKey]);
      const curWidths = prefs[widthKey];
      const nextOrder = keys.length > 0 ? resolveColKeys(defaults, keys) : defaults.map((c) => c.id);
      const widthMap = new Map<string, number>();
      defaults.forEach((c) => widthMap.set(c.id, c.defaultWidth));
      if (Array.isArray(curWidths) && curWidths.length === curOrder.length) {
        curOrder.forEach((k, i) => widthMap.set(k, curWidths[i]));
      }
      const nextWidths = nextOrder.map((k) => widthMap.get(k) ?? 120);
      savePref({
        [orderKey]: keys.length > 0 ? nextOrder : undefined,
        [widthKey]: nextWidths,
      });
      notify(keys.length > 0 ? '列顺序已保存' : '已恢复默认列序');
    },
    [notify, prefs, savePref],
  );

  const allServices = discovery?.services ?? [];
  const allJobs = useMemo(
    () => applyOrder(discovery?.jobs ?? [], discovery?.orders?.jobs),
    [discovery?.jobs, discovery?.orders?.jobs],
  );
  const orderedSoftwareItems = useMemo(
    () => applyOrder(software?.items ?? [], discovery?.orders?.software),
    [software?.items, discovery?.orders?.software],
  );
  const mergedSoftwareCategories = useMemo(() => {
    const merged = [...softwareCategories];
    for (const it of orderedSoftwareItems) {
      if (it.category && !merged.includes(it.category)) merged.push(it.category);
    }
    return merged;
  }, [softwareCategories, orderedSoftwareItems]);

  const appServices = useMemo(
    () => applyOrder(allServices.filter((s) => s.group === 'app'), discovery?.orders?.app),
    [allServices, discovery?.orders?.app],
  );
  const infraServices = useMemo(
    () => applyOrder(allServices.filter((s) => s.group === 'infra'), discovery?.orders?.infra),
    [allServices, discovery?.orders?.infra],
  );
  const scopedServices = useMemo(
    () => (activeTab === 'apps' ? appServices : activeTab === 'infra' ? infraServices : allServices),
    [activeTab, appServices, infraServices, allServices],
  );
  const runningCount = useMemo(() => scopedServices.filter((s) => s.status === 'running').length, [scopedServices]);
  const stoppedCount = useMemo(() => scopedServices.filter((s) => s.status === 'stopped').length, [scopedServices]);

  const matchSearchAndFilter = useCallback(
    (s: ServiceItem) => {
      if (filterKey === 'running' && s.status !== 'running') return false;
      if (filterKey === 'stopped' && s.status !== 'stopped') return false;
      if (filterKey && ['Docker', 'PM2', 'systemd', 'user'].includes(filterKey) && s.source_label !== filterKey) {
        return false;
      }
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return `${s.label} ${s.id} ${s.port_label} ${s.route || ''} ${s.source_label} ${(s.tags || []).join(' ')}`.toLowerCase().includes(q);
    },
    [filterKey, search],
  );

  const visibleApps = useMemo(() => appServices.filter(matchSearchAndFilter), [appServices, matchSearchAndFilter]);
  const visibleInfra = useMemo(() => infraServices.filter(matchSearchAndFilter), [infraServices, matchSearchAndFilter]);
  const visibleJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allJobs;
    return allJobs.filter((j) => `${j.name} ${j.description} ${j.type_label} ${j.schedule}`.toLowerCase().includes(q));
  }, [allJobs, search]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Header */}
      <header className="sticky top-0 z-30 min-h-[58px] px-4 md:px-6 py-2 bg-[var(--header-bg)] backdrop-blur-md border-b border-[var(--border)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="w-7 h-7 rounded-lg border grid place-items-center transition-colors bg-[var(--surface)] border-[var(--border)]"
          >
            <svg width="18" height="18" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <rect x="12" y="11" width="10" height="42" fill="var(--text)" />
              <rect x="42" y="11" width="10" height="42" fill="var(--text)" />
              <path d="M21 33.5 L32 26.5 L43 33.5 L43 41.5 L32 34.5 L21 41.5 Z" fill="var(--text)" />
              <circle cx="32" cy="17.5" r="5.5" fill="#16a34a" />
            </svg>
          </div>
          <span className="text-[15.5px] font-bold tracking-tight">HomeDeck</span>
          <div className="relative" ref={hostMenuRef}>
            <button
              onClick={() => setHostMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] transition"
              title="切换服务器"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
              <span>{hosts.find((h) => h.id === activeHost)?.label || activeHost}</span>
              <ChevronDown className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform ${hostMenuOpen ? 'rotate-180' : ''}`} />
            </button>
            {hostMenuOpen && (
              <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-64 rounded-xl bg-[var(--surface)] border border-[var(--border-strong)] shadow-2xl p-1.5">
                {hosts.map((h) => {
                  const selected = h.id === activeHost;
                  return (
                    <button
                      key={h.id}
                      onClick={() => {
                        setHostMenuOpen(false);
                        if (h.id !== activeHost) {
                          setActiveHost(h.id);
                          window.localStorage.setItem('homedeck-host', h.id);
                        }
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs transition ${
                        selected
                          ? 'bg-[#22c55e]/10 text-[var(--text)] font-semibold'
                          : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{h.label}</div>
                        <div className="text-xs text-[var(--muted)] font-normal mt-0.5">
                          {h.type === 'local' ? '本地直连' : 'SSH over Tailscale'}
                        </div>
                      </div>
                      {selected && <Check className="w-3.5 h-3.5 text-[var(--accent-green)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-w-[200px] max-w-[440px]">
          <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索服务、端口、路径..."
            className="w-full h-9 pl-9 pr-14 rounded-lg border border-[var(--border)] bg-[var(--surface)] focus:bg-[var(--surface-2)] focus:border-[var(--border-strong)] outline-none text-[13px] placeholder:text-[var(--muted)]"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono-code text-xs text-[var(--muted)] px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--surface-2)]">
            ⌘K
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setDiscoveryOpen(true)}
            title="点击查看自动发现机制说明"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--surface)] hover:bg-[var(--surface-2)] border border-[var(--border-soft)] hover:border-[var(--border-strong)] text-xs text-[var(--text-2)] hover:text-[var(--text)] num transition"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e] shadow-[0_0_0_3px_rgba(34,197,94,0.18)]" />
            {scanning ? '同步中...' : '状态正常'}
          </button>
          <button
            onClick={refreshAll}
            title="立即重新扫描"
            className="w-8.5 h-8.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark';
              setTheme(next);
              savePref({ theme: next });
            }}
            title={theme === 'dark' ? '切换到日间模式' : '切换到暗黑模式'}
            aria-label={theme === 'dark' ? '切换到日间模式' : '切换到暗黑模式'}
            className="w-8.5 h-8.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center transition"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="overrides.yaml 配置"
            className="w-8.5 h-8.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center transition"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-4 md:px-6 py-4">
        <TelemetrySection data={telemetry} />

        {/* Tab bar */}
        <div className="flex items-center justify-start mb-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex-wrap">
              {(
                [
                  ['all', '全部服务', allServices.length + allJobs.length],
                  ['apps', '业务应用', appServices.length],
                  ['infra', '基础设施', infraServices.length],
                  ['jobs', '定时任务', allJobs.length],
                  ['software', '安装软件', software?.items?.length ?? 0],
                ] as [TabKey, string, number][]
              ).map(([key, label, count]) => (
                <React.Fragment key={key}>
                  {key === 'software' && (
                    <span className="w-px h-4 bg-[var(--border-strong)] mx-1 shrink-0" aria-hidden="true" />
                  )}
                  <button
                    onClick={() => setActiveTab(key)}
                    className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 transition ${
                      activeTab === key
                        ? 'bg-[#22c55e]/12 text-[var(--accent-green)] shadow-[inset_0_0_0_1px_rgba(34,197,94,0.3)] font-semibold'
                        : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-white/[0.03]'
                    }`}
                  >
                    {label}
                    <span className="font-mono-code text-xs opacity-80">{count}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="pl-2 md:pl-3">
          {activeTab !== 'jobs' && activeTab !== 'software' && (
            <div className="flex items-center gap-1.5 flex-wrap min-h-7 mb-2">
              <button
                onClick={() => setFilterKey((prev) => (prev === 'running' ? null : 'running'))}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 transition num ${
                  filterKey === 'running'
                    ? 'bg-[#22c55e]/12 border-[#22c55e]/40 text-[var(--accent-green)]'
                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
                运行中 {runningCount}
              </button>
              {stoppedCount > 0 && (
                <button
                  onClick={() => setFilterKey((prev) => (prev === 'stopped' ? null : 'stopped'))}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 transition num ${
                    filterKey === 'stopped'
                      ? 'bg-[var(--surface-2)] border-[var(--border-strong)] text-[var(--text)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#64748b]" />
                  未启动 {stoppedCount}
                </button>
              )}
              <span className="w-px h-4 bg-[var(--border)] mx-0.5 hidden sm:inline-block" />
              {[
                { key: 'Docker', label: 'Docker', tip: 'Docker 容器服务' },
                { key: 'PM2', label: 'PM2', tip: 'PM2 托管的 Node / Python 进程' },
                { key: 'systemd', label: 'systemd', tip: '系统级服务（/etc/systemd/system/，启停需 sudo）' },
                { key: 'user', label: 'user', tip: '用户级 systemd 服务（~/.config/systemd/user/，无需 sudo）' },
              ].map((chip) => (
                <button
                  key={chip.key}
                  title={chip.tip}
                  onClick={() => setFilterKey((prev) => (prev === chip.key ? null : chip.key))}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                    filterKey === chip.key
                      ? 'bg-[var(--surface-2)] border-[#38bdf8]/40 text-[var(--accent-blue)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}

        {/* Main Content */}
        {activeTab === 'software' ? (
          <SoftwareView
            items={orderedSoftwareItems}
            categories={softwareCategories}
            loading={loadingSoftware}
            search={search}
            collapsed={softwareCollapsed}
            onToggleCollapse={() => {
              const next = !softwareCollapsed;
              setSoftwareCollapsed(next);
              savePref({ collapsed_software: next });
            }}
            colOrder={prefs.software_col_order}
            savedWidths={prefs.software_col_widths}
            onWidthsChange={(w) => savePref({ software_col_widths: w })}
            onEdit={(it) => setEditingSoftware(it)}
            onManageCategories={() => setSoftwareCatOpen(true)}
            onReorder={() => setOrderModalGroup('software')}
          />
        ) : activeTab === 'jobs' ? (
          <section>
            <SectionHeader
              title="定时任务"
              count={visibleJobs.length}
              onReorder={() => setOrderModalGroup('jobs')}
              reorderTitle="调整定时任务顺序"
              collapsed={jobsCollapsed}
              onToggleCollapse={() => {
                const next = !jobsCollapsed;
                setJobsCollapsed(next);
                savePref({ collapsed_jobs: next });
              }}
            />
            {!jobsCollapsed && (
              <JobsTable
                jobs={visibleJobs}
                colOrder={prefs.jobs_col_order}
                savedWidths={prefs.jobs_col_widths}
                onWidthsChange={(w) => savePref({ jobs_col_widths: w })}
                onRunJob={handleRunJob}
                onToggleJob={handleToggleJob}
                busyJobIds={busyJobIds}
                onEditJob={(job) => setEditingJob(job)}
                onOpenJobLogs={(job) => setDrawer({ kind: 'job', item: job })}
              />
            )}
          </section>
        ) : (
          <div className="space-y-6">
            {activeTab !== 'infra' && (
              <section>
                <SectionHeader
                  title="业务应用"
                  count={visibleApps.length}
                  onReorder={() => setOrderModalGroup('app')}
                  reorderTitle="调整业务应用顺序"
                  collapsed={appCollapsed}
                  onToggleCollapse={() => {
                    const next = !appCollapsed;
                    setAppCollapsed(next);
                    savePref({ collapsed_app: next });
                  }}
                />
                {!appCollapsed &&
                  (loadingDiscovery && !discovery ? (
                    <div className="space-y-2">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="h-[44px] rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <ServiceTable
                      variant="app"
                      items={visibleApps}
                      busyIds={busyIds}
                      colOrder={prefs.app_col_order}
                      savedWidths={prefs.app_col_widths}
                      onWidthsChange={(w) => savePref({ app_col_widths: w })}
                      onAction={(s, a) => runAction(s, a, false)}
                      onEdit={(s) => setEditingSvc(s)}
                      onOpenDrawer={(s) => setDrawer({ kind: 'service', item: s })}
                    />
                  ))}
              </section>
            )}

            {activeTab !== 'apps' && (
              <section>
                <SectionHeader
                  title="基础设施"
                  count={visibleInfra.length}
                  onReorder={() => setOrderModalGroup('infra')}
                  reorderTitle="调整基础设施顺序"
                  collapsed={infraCollapsed}
                  onToggleCollapse={() => {
                    const next = !infraCollapsed;
                    setInfraCollapsed(next);
                    savePref({ collapsed_infra: next });
                  }}
                />
                {!infraCollapsed &&
                  (loadingDiscovery && !discovery ? (
                    <div className="space-y-2">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="h-[44px] rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <ServiceTable
                      variant="infra"
                      items={visibleInfra}
                      busyIds={busyIds}
                      colOrder={prefs.infra_col_order}
                      savedWidths={prefs.infra_col_widths}
                      onWidthsChange={(w) => savePref({ infra_col_widths: w })}
                      onAction={(s, a) => runAction(s, a, false)}
                      onEdit={(s) => setEditingSvc(s)}
                      onOpenDrawer={(s) => setDrawer({ kind: 'service', item: s })}
                    />
                  ))}
              </section>
            )}

            {activeTab === 'all' && !filterKey && visibleJobs.length > 0 && (
              <section>
                <SectionHeader
                  title="定时任务"
                  count={visibleJobs.length}
                  onReorder={() => setOrderModalGroup('jobs')}
                  reorderTitle="调整定时任务顺序"
                  collapsed={jobsCollapsed}
                  onToggleCollapse={() => {
                    const next = !jobsCollapsed;
                    setJobsCollapsed(next);
                    savePref({ collapsed_jobs: next });
                  }}
                />
                {!jobsCollapsed && (
                  <JobsTable
                    jobs={visibleJobs}
                    colOrder={prefs.jobs_col_order}
                    savedWidths={prefs.jobs_col_widths}
                    onWidthsChange={(w) => savePref({ jobs_col_widths: w })}
                    onRunJob={handleRunJob}
                    onToggleJob={handleToggleJob}
                    busyJobIds={busyJobIds}
                    onEditJob={(job) => setEditingJob(job)}
                    onOpenJobLogs={(job) => setDrawer({ kind: 'job', item: job })}
                  />
                )}
              </section>
            )}
          </div>
        )}
        </div>
      </main>

      <DetailDrawer
        host={activeHost}
        target={drawer}
        onClose={() => setDrawer(null)}
        onServiceAction={(s, a) => runAction(s, a, false)}
        onRunJob={handleRunJob}
      />

      <ConfirmModal
        svc={confirmState.svc}
        action={confirmState.action}
        warning={confirmState.warning}
        onCancel={() => setConfirmState({ svc: null, action: null, warning: '' })}
        onConfirm={() => {
          const { svc, action } = confirmState;
          setConfirmState({ svc: null, action: null, warning: '' });
          if (svc && action) runAction(svc, action, true);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(msg) => {
          notify(msg);
          loadDiscovery(true);
        }}
      />

      <DiscoveryModal
        open={discoveryOpen}
        discovery={discovery}
        softwareCount={orderedSoftwareItems.length}
        syncAgo={syncAgo}
        scanning={scanning}
        onRescan={refreshAll}
        onClose={() => setDiscoveryOpen(false)}
      />

      <OrderModal
        open={orderModalGroup !== null}
        title={
          orderModalGroup === 'infra'
            ? '基础设施'
            : orderModalGroup === 'jobs'
              ? '定时任务'
              : orderModalGroup === 'software'
                ? '安装软件'
                : '业务应用'
        }
        items={
          orderModalGroup === 'infra'
            ? infraServices
            : orderModalGroup === 'jobs'
              ? allJobs.map((j) => ({
                  id: j.id,
                  label: j.name,
                  status: j.status === 'active' || j.status === 'running' ? 'running' : 'stopped',
                }))
              : orderModalGroup === 'software'
                ? orderedSoftwareItems.map((it) => ({
                    id: it.id,
                    label: it.name,
                    status: it.status.includes('运行') ? 'running' : 'stopped',
                  }))
                : appServices
        }
        columns={
          orderModalGroup === 'jobs'
            ? resolveColKeys(JOBS_DEFAULT_COLUMNS, prefs.jobs_col_order).map((k) => {
                const c = JOBS_DEFAULT_COLUMNS.find((d) => d.id === k)!;
                return { id: c.id, label: c.label };
              })
            : orderModalGroup === 'software'
              ? resolveColKeys(SOFTWARE_DEFAULT_COLUMNS, prefs.software_col_order).map((k) => {
                  const c = SOFTWARE_DEFAULT_COLUMNS.find((d) => d.id === k)!;
                  return { id: c.id, label: c.label };
                })
              : orderModalGroup === 'infra'
                ? resolveColKeys(SERVICE_DEFAULT_COLUMNS, prefs.infra_col_order).map((k) => {
                    const c = SERVICE_DEFAULT_COLUMNS.find((d) => d.id === k)!;
                    return { id: c.id, label: c.label };
                  })
                : resolveColKeys(SERVICE_DEFAULT_COLUMNS, prefs.app_col_order).map((k) => {
                    const c = SERVICE_DEFAULT_COLUMNS.find((d) => d.id === k)!;
                    return { id: c.id, label: c.label };
                  })
        }
        onClose={() => setOrderModalGroup(null)}
        onSave={(ids) => handleSaveOrder(orderModalGroup || 'app', ids)}
        onSaveColumns={(keys) => handleSaveColOrder(orderModalGroup || 'app', keys)}
      />

      <ServiceEditModal
        svc={editingSvc}
        onClose={() => setEditingSvc(null)}
        onSave={handleSaveServiceOverride}
      />

      <JobEditModal
        job={editingJob}
        onClose={() => setEditingJob(null)}
        onSave={handleSaveJobOverride}
      />

      <SoftwareEditModal
        item={editingSoftware}
        categories={mergedSoftwareCategories}
        onClose={() => setEditingSoftware(null)}
        onSave={handleSaveSoftwareOverride}
      />

      <SoftwareCategoriesModal
        open={softwareCatOpen}
        categories={mergedSoftwareCategories}
        onClose={() => setSoftwareCatOpen(false)}
        onSave={handleSaveSoftwareCategories}
      />

      {toast && (
        <div
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl border text-[12.5px] shadow-2xl ${
            toast.error
              ? 'bg-[var(--toast-err-bg)] border-[#f87171]/40 text-[var(--toast-err-text)]'
              : 'bg-[var(--toast-bg)] border-[var(--border-strong)] text-[#f1f5f9]'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
