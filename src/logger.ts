import { existsSync, statSync, createReadStream } from 'fs';
import { createInterface } from 'readline';
import { getLogPath, getErrorLogPath } from './service';

export interface LogEntry {
  type: 'stdout' | 'stderr';
  line: string;
  timestamp?: number;
}

// Read last N lines from a log file
export async function readLastLines(filePath: string, lines: number = 100): Promise<string[]> {
  if (!existsSync(filePath)) {
    return [];
  }

  const file = Bun.file(filePath);
  const content = await file.text();
  const allLines = content.split('\n').filter(line => line.length > 0);
  
  return allLines.slice(-lines);
}

// Get combined logs for a service
export async function getServiceLogs(serviceName: string, lines: number = 100): Promise<LogEntry[]> {
  const logPath = getLogPath(serviceName);
  const errorLogPath = getErrorLogPath(serviceName);

  const [stdoutLines, stderrLines] = await Promise.all([
    readLastLines(logPath, lines),
    readLastLines(errorLogPath, lines),
  ]);

  const entries: LogEntry[] = [
    ...stdoutLines.map(line => ({ type: 'stdout' as const, line })),
    ...stderrLines.map(line => ({ type: 'stderr' as const, line })),
  ];

  // Return last N lines (combined)
  return entries.slice(-lines);
}

// Tail a log file (stream new lines)
export async function tailLog(
  serviceName: string,
  onLine: (entry: LogEntry) => void,
  signal?: AbortSignal
): Promise<void> {
  const logPath = getLogPath(serviceName);
  const errorLogPath = getErrorLogPath(serviceName);

  // Get initial file sizes
  let stdoutPos = existsSync(logPath) ? statSync(logPath).size : 0;
  let stderrPos = existsSync(errorLogPath) ? statSync(errorLogPath).size : 0;

  // Poll for new content
  const pollInterval = 100;

  while (!signal?.aborted) {
    // Check stdout log
    if (existsSync(logPath)) {
      const stat = statSync(logPath);
      if (stat.size > stdoutPos) {
        const file = Bun.file(logPath);
        const content = await file.text();
        const newContent = content.slice(stdoutPos);
        const lines = newContent.split('\n').filter(l => l.length > 0);
        
        for (const line of lines) {
          onLine({ type: 'stdout', line });
        }
        
        stdoutPos = stat.size;
      }
    }

    // Check stderr log
    if (existsSync(errorLogPath)) {
      const stat = statSync(errorLogPath);
      if (stat.size > stderrPos) {
        const file = Bun.file(errorLogPath);
        const content = await file.text();
        const newContent = content.slice(stderrPos);
        const lines = newContent.split('\n').filter(l => l.length > 0);
        
        for (const line of lines) {
          onLine({ type: 'stderr', line });
        }
        
        stderrPos = stat.size;
      }
    }

    await Bun.sleep(pollInterval);
  }
}

// Clear logs for a service
export async function clearLogs(serviceName: string): Promise<void> {
  const logPath = getLogPath(serviceName);
  const errorLogPath = getErrorLogPath(serviceName);

  if (existsSync(logPath)) {
    await Bun.write(logPath, '');
  }
  if (existsSync(errorLogPath)) {
    await Bun.write(errorLogPath, '');
  }
}

// Format log entry for display
export function formatLogEntry(entry: LogEntry): string {
  const prefix = entry.type === 'stderr' ? '\x1b[31m[ERR]\x1b[0m' : '\x1b[32m[OUT]\x1b[0m';
  return `${prefix} ${entry.line}`;
}
