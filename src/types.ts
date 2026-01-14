// Service configuration from TOML file
export interface ServiceConfig {
  service: {
    name?: string;
    command: string;
    cwd?: string;
    user?: string;
    env?: Record<string, string>;
  };
  watch?: {
    include?: string[];
    exclude?: string[];
    debounce?: number;
  };
}

// Runtime service state
export interface ServiceState {
  name: string;
  configPath: string;
  config: ServiceConfig;
  pid: number | null;
  status: 'running' | 'stopped' | 'errored' | 'restarting';
  restarts: number;
  startedAt: number | null;
  stoppedAt: number | null;
  lastError?: string;
}

// Persisted daemon state
export interface DaemonState {
  services: Record<string, ServiceState>;
  startedAt: number;
}

// IPC message types
export type IPCCommand =
  | { type: 'start'; configPath: string }
  | { type: 'stop'; name: string }
  | { type: 'restart'; name: string }
  | { type: 'delete'; name: string }
  | { type: 'list' }
  | { type: 'logs'; name: string; lines?: number }
  | { type: 'status' };

export type IPCResponse =
  | { success: true; data?: unknown }
  | { success: false; error: string };

export interface ServiceListItem {
  name: string;
  status: ServiceState['status'];
  pid: number | null;
  restarts: number;
  uptime: string | null;
  memory?: number;
  cpu?: number;
}

// Constants
export const PM3_DIR = `${process.env.HOME}/.pm3`;
export const SOCKET_PATH = `${PM3_DIR}/pm3.sock`;
export const STATE_PATH = `${PM3_DIR}/state.json`;
export const LOGS_DIR = `${PM3_DIR}/logs`;
export const DAEMON_PID_PATH = `${PM3_DIR}/daemon.pid`;
