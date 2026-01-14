import { resolve, dirname } from 'path';
import { existsSync, openSync, closeSync } from 'fs';
import type { ServiceConfig, ServiceState } from './types';
import { LOGS_DIR, PM3_DIR } from './types';

// Ensure logs directory exists
function ensureLogsDir(): void {
  if (!existsSync(LOGS_DIR)) {
    Bun.spawnSync(['mkdir', '-p', LOGS_DIR]);
  }
}

// Get log file path for a service
export function getLogPath(serviceName: string): string {
  return `${LOGS_DIR}/${serviceName}.log`;
}

// Get error log file path for a service
export function getErrorLogPath(serviceName: string): string {
  return `${LOGS_DIR}/${serviceName}.error.log`;
}

// Spawn a service process
export function spawnService(
  name: string,
  config: ServiceConfig,
  configPath: string,
  onExit: (code: number | null, signal: string | null) => void
): { proc: ReturnType<typeof Bun.spawn>; state: ServiceState } {
  ensureLogsDir();

  const configDir = dirname(resolve(configPath));
  const cwd = resolve(configDir, config.service.cwd || '.');
  const [cmd, ...args] = config.service.command.split(/\s+/);

  if (!cmd) {
    throw new Error('Invalid command');
  }

  // Open log files for stdout/stderr
  const logPath = getLogPath(name);
  const errorLogPath = getErrorLogPath(name);
  
  // Create/truncate log files
  closeSync(openSync(logPath, 'a'));
  closeSync(openSync(errorLogPath, 'a'));

  const logFile = Bun.file(logPath);
  const errorLogFile = Bun.file(errorLogPath);

  // Build environment
  const env: Record<string, string> = {
    ...process.env as Record<string, string>,
    ...config.service.env,
  };

  // Spawn with user if specified (requires sudo)
  let finalCmd = cmd;
  let finalArgs = args;

  if (config.service.user) {
    finalCmd = 'sudo';
    finalArgs = ['-u', config.service.user, cmd, ...args];
  }

  const proc = Bun.spawn([finalCmd, ...finalArgs], {
    cwd,
    env,
    stdout: logFile,
    stderr: errorLogFile,
    onExit: (proc, exitCode, signalCode, error) => {
      if (error) {
        console.error(`Service ${name} error:`, error);
      }
      onExit(exitCode, signalCode ? String(signalCode) : null);
    },
  });

  const state: ServiceState = {
    name,
    configPath: resolve(configPath),
    config,
    pid: proc.pid,
    status: 'running',
    restarts: 0,
    startedAt: Date.now(),
    stoppedAt: null,
  };

  return { proc, state };
}

// Kill a service process
export async function killService(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 'SIGTERM');
    
    // Wait for process to exit (up to 5 seconds)
    const timeout = Date.now() + 5000;
    while (Date.now() < timeout) {
      try {
        // Check if process still exists (kill with signal 0)
        process.kill(pid, 0);
        await Bun.sleep(100);
      } catch {
        // Process no longer exists
        return true;
      }
    }

    // Force kill if still running
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already gone
    }

    return true;
  } catch {
    // Process doesn't exist
    return false;
  }
}

// Get process info (memory, cpu)
export function getProcessInfo(pid: number): { memory?: number; cpu?: number } | null {
  try {
    // Use ps to get process info
    const result = Bun.spawnSync(['ps', '-o', 'rss=,pcpu=', '-p', String(pid)]);
    if (result.exitCode !== 0) {
      return null;
    }

    const output = result.stdout.toString().trim();
    const [rss, cpu] = output.split(/\s+/);
    
    return {
      memory: rss ? parseInt(rss, 10) * 1024 : undefined, // Convert KB to bytes
      cpu: cpu ? parseFloat(cpu) : undefined,
    };
  } catch {
    return null;
  }
}

// Check if a process is running
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
