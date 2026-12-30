export interface HostInfo {
  id: string;
  label: string;
  short_label: string;
  type: 'local' | 'ssh';
}

export interface TelemetrySnapshot {
  ts: number;
  host_id?: string;
  uptime_sec: number;
  host_label: string;
  cpu: {
    percent: number;
    temp_c: number | null;
    model: string;
    cores: number;
    threads: number;
    history: number[];
  };
  memory: {
    used_bytes: number;
    total_bytes: number;
    available_bytes: number;
    percent: number;
    swap_used_bytes: number;
    swap_total_bytes: number;
  };
  gpu: {
    available: boolean;
    hidden?: boolean;
    name?: string;
    temp_c?: number | null;
    mem_used_mb?: number;
    mem_total_mb?: number;
    util_pct?: number;
    driver_version?: string;
    error?: string;
  };
  disk: {
    used_bytes: number;
    total_bytes: number;
    free_bytes: number;
    percent: number;
    type: string;
  };
  network: {
    physical: {
      iface: string;
      ip: string | null;
      online: boolean;
      health_ok?: boolean;
      latency_ms?: number | null;
      rx_bps: number;
      tx_bps: number;
      rx_history: number[];
      tx_history: number[];
    };
    tailscale: {
      iface: string;
      ip: string | null;
      host: string;
      online: boolean;
      health_ok?: boolean;
      latency_ms?: number | null;
      rx_bps: number;
      tx_bps: number;
      rx_history: number[];
      tx_history: number[];
    };
    clash: {
      online: boolean;
      hidden?: boolean;
      health_ok?: boolean;
      latency_ms?: number | null;
      rx_bps: number;
      tx_bps: number;
      connections: number;
      port_label?: string;
      route?: string;
      error?: string;
      rx_history: number[];
      tx_history: number[];
    };
  };
}

export interface ServiceItem {
  id: string;
  name: string;
  label: string;
  source: string;
  source_label: string;
  group: 'app' | 'infra';
  status: 'running' | 'stopped' | 'errored';
  state_text: string;
  health?: string | null;
  ports: number[];
  port_label: string;
  route?: string | null;
  url?: string | null;
  custom_url?: string | null;
  tags?: string[];
  memory_bytes: number;
  uptime_sec?: number;
  uptime_text?: string;
  restarts: number;
  restart_warn: boolean;
  restart_warn_threshold?: number;
  protected: boolean;
  allow_stop: boolean;
  warning?: string | null;
  cwd?: string | null;
  description?: string | null;
  pm_id?: number;
  image?: string | null;
  proxy_rules?: Array<{ location: string; target: string }>;
}

export interface JobRule {
  schedule: string;
  command: string;
  rule_tag?: string;
}

export interface JobItem {
  id: string;
  name: string;
  type: 'user_timer' | 'system_timer' | 'crontab';
  type_label: string;
  schedule: string;
  description: string;
  last_trigger: string;
  next_trigger: string;
  status: string;
  cwd?: string | null;
  control_target: string | null;
  log_hint?: string;
  rules: JobRule[];
}

export interface SourceStatus {
  key: string;
  label: string;
  ok: boolean;
  count: number;
  error?: string | null;
}

export interface DiscoveryResponse {
  host_id?: string;
  scanned_at: number;
  duration_ms: number;
  services: ServiceItem[];
  jobs: JobItem[];
  sources: SourceStatus[];
  orders?: {
    app?: string[];
    infra?: string[];
    jobs?: string[];
    software?: string[];
  };
}

export interface SoftwareItem {
  id: string;
  name: string;
  category: string;
  version: string;
  status: string;
  path: string;
  note: string;
}

export interface SoftwareResponse {
  host_id: string;
  scanned_at: number;
  duration_ms: number;
  items: SoftwareItem[];
}

export interface UiPreferences {
  host?: string;
  theme?: 'dark' | 'light';
  collapsed_app?: boolean;
  collapsed_infra?: boolean;
  collapsed_jobs?: boolean;
  collapsed_software?: boolean;
  app_col_widths?: number[];
  infra_col_widths?: number[];
  jobs_col_widths?: number[];
  software_col_widths?: number[];
  app_col_order?: string[];
  infra_col_order?: string[];
  jobs_col_order?: string[];
  software_col_order?: string[];
  software_categories?: string[];
}
