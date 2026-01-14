#!/usr/bin/env bun
import { existsSync, writeFileSync, readFileSync, unlinkSync } from 'fs';
import { dirname, resolve } from 'path';
import { createIPCServer, cleanupSocket } from './ipc';
import { parseConfig, validateConfig } from './config';
import { spawnService, killService, isProcessRunning, getProcessInfo } from './service';
import { createWatcher, ServiceWatcher } from './watcher';
import { getServiceLogs } from './logger';
import type { 
  DaemonState, 
  ServiceState, 
  IPCCommand, 
  IPCResponse, 
  ServiceListItem 
} from './types';
import { 
  PM3_DIR, 
  STATE_PATH, 
  DAEMON_PID_PATH,
  LOGS_DIR 
} from './types';

// In-memory state
const state: DaemonState = {
  services: {},
  startedAt: Date.now(),
};

// Active processes and watchers
const processes: Map<string, ReturnType<typeof Bun.spawn>> = new Map();
const watchers: Map<string, ServiceWatcher> = new Map();

// Ensure directories exist
function ensureDirs(): void {
  if (!existsSync(PM3_DIR)) {
    Bun.spawnSync(['mkdir', '-p', PM3_DIR]);
  }
  if (!existsSync(LOGS_DIR)) {
    Bun.spawnSync(['mkdir', '-p', LOGS_DIR]);
  }
}

// Save state to disk
function saveState(): void {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

// Load state from disk
function loadState(): void {
  if (existsSync(STATE_PATH)) {
    try {
      const saved = JSON.parse(readFileSync(STATE_PATH, 'utf-8')) as DaemonState;
      
      // Validate saved services are still running
      for (const [name, service] of Object.entries(saved.services)) {
        if (service.pid && isProcessRunning(service.pid)) {
          state.services[name] = service;
        } else {
          // Service died while daemon was down
          state.services[name] = {
            ...service,
            status: 'stopped',
            pid: null,
            stoppedAt: Date.now(),
          };
        }
      }
      
      saveState();
    } catch {
      // Corrupted state, start fresh
    }
  }
}

// Format uptime
function formatUptime(startedAt: number | null): string | null {
  if (!startedAt) return null;
  
  const ms = Date.now() - startedAt;
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

// Start a service
async function startService(configPath: string): Promise<IPCResponse> {
  try {
    const absolutePath = resolve(configPath);
    const config = parseConfig(absolutePath);
    const errors = validateConfig(config);
    
    if (errors.length > 0) {
      return { success: false, error: errors.join(', ') };
    }

    const name = config.service.name!;
    
    // Check if already running
    if (state.services[name]?.status === 'running') {
      return { success: false, error: `Service '${name}' is already running` };
    }

    // Stop existing watcher if any
    const existingWatcher = watchers.get(name);
    if (existingWatcher) {
      existingWatcher.stop();
      watchers.delete(name);
    }

    // Spawn the service
    const { proc, state: serviceState } = spawnService(
      name,
      config,
      absolutePath,
      (code, signal) => {
        const service = state.services[name];
        if (service) {
          service.status = 'stopped';
          service.pid = null;
          service.stoppedAt = Date.now();
          if (code !== 0) {
            service.lastError = `Exited with code ${code}${signal ? ` (signal: ${signal})` : ''}`;
          }
          saveState();
        }
        processes.delete(name);
      }
    );

    processes.set(name, proc);
    state.services[name] = serviceState;
    saveState();

    // Setup file watcher
    const configDir = dirname(absolutePath);
    const watcher = createWatcher(config, configDir, async () => {
      console.log(`[${name}] File change detected, restarting...`);
      await restartService(name);
    });
    watcher.start();
    watchers.set(name, watcher);

    return { success: true, data: { name, pid: proc.pid } };
  } catch (error) {
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

// Stop a service
async function stopService(name: string): Promise<IPCResponse> {
  const service = state.services[name];
  
  if (!service) {
    return { success: false, error: `Service '${name}' not found` };
  }

  // Stop watcher
  const watcher = watchers.get(name);
  if (watcher) {
    watcher.stop();
    watchers.delete(name);
  }

  if (service.pid) {
    await killService(service.pid);
  }

  service.status = 'stopped';
  service.pid = null;
  service.stoppedAt = Date.now();
  processes.delete(name);
  saveState();

  return { success: true };
}

// Restart a service
async function restartService(name: string): Promise<IPCResponse> {
  const service = state.services[name];
  
  if (!service) {
    return { success: false, error: `Service '${name}' not found` };
  }

  service.status = 'restarting';
  saveState();

  // Stop existing process
  if (service.pid) {
    await killService(service.pid);
    processes.delete(name);
  }

  // Restart from config
  const result = await startService(service.configPath);
  
  if (result.success) {
    service.restarts++;
    saveState();
  }

  return result;
}

// Delete a service
async function deleteService(name: string): Promise<IPCResponse> {
  const result = await stopService(name);
  
  if (!result.success && result.error !== `Service '${name}' not found`) {
    return result;
  }

  delete state.services[name];
  saveState();

  return { success: true };
}

// List all services
function listServices(): IPCResponse {
  const list: ServiceListItem[] = Object.values(state.services).map(service => {
    const info = service.pid ? getProcessInfo(service.pid) : null;
    
    return {
      name: service.name,
      status: service.status,
      pid: service.pid,
      restarts: service.restarts,
      uptime: formatUptime(service.startedAt),
      memory: info?.memory,
      cpu: info?.cpu,
    };
  });

  return { success: true, data: list };
}

// Get logs for a service
async function getLogs(name: string, lines: number = 100): Promise<IPCResponse> {
  const service = state.services[name];
  
  if (!service) {
    return { success: false, error: `Service '${name}' not found` };
  }

  const logs = await getServiceLogs(name, lines);
  return { success: true, data: logs };
}

// Handle IPC commands
async function handleCommand(command: IPCCommand): Promise<IPCResponse> {
  switch (command.type) {
    case 'start':
      return startService(command.configPath);
    
    case 'stop':
      return stopService(command.name);
    
    case 'restart':
      return restartService(command.name);
    
    case 'delete':
      return deleteService(command.name);
    
    case 'list':
      return listServices();
    
    case 'logs':
      return getLogs(command.name, command.lines);
    
    case 'status':
      return { 
        success: true, 
        data: { 
          uptime: formatUptime(state.startedAt),
          services: Object.keys(state.services).length,
        } 
      };
    
    default:
      return { success: false, error: 'Unknown command' };
  }
}

// Cleanup on shutdown
function cleanup(): void {
  console.log('Daemon shutting down...');
  
  // Stop all watchers
  for (const watcher of watchers.values()) {
    watcher.stop();
  }
  
  // Kill all processes
  for (const [name, proc] of processes) {
    console.log(`Stopping service: ${name}`);
    proc.kill();
  }
  
  // Remove socket and PID file
  cleanupSocket();
  if (existsSync(DAEMON_PID_PATH)) {
    unlinkSync(DAEMON_PID_PATH);
  }
  
  process.exit(0);
}

// Main daemon entry point
export async function startDaemon(): Promise<void> {
  ensureDirs();
  loadState();

  // Write PID file
  writeFileSync(DAEMON_PID_PATH, String(process.pid));

  // Start IPC server
  const server = createIPCServer(handleCommand);
  console.log(`PM3 daemon started (PID: ${process.pid})`);

  // Handle signals
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGHUP', cleanup);

  // Keep daemon running
  await new Promise(() => {});
}

// Run daemon if executed directly
if (import.meta.main) {
  startDaemon().catch(console.error);
}
