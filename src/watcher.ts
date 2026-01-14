import { watch, type FSWatcher } from 'chokidar';
import { resolve } from 'path';
import type { ServiceConfig } from './types';

export interface WatcherOptions {
  cwd: string;
  include: string[];
  exclude: string[];
  debounce: number;
  onChange: () => void;
}

export class ServiceWatcher {
  private watcher: FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private options: WatcherOptions;

  constructor(options: WatcherOptions) {
    this.options = options;
  }

  start(): void {
    if (this.watcher) {
      return;
    }

    const { cwd, include, exclude, debounce, onChange } = this.options;

    // Resolve include patterns relative to cwd
    const watchPaths = include.map(pattern => {
      // If pattern starts with /, treat as absolute
      if (pattern.startsWith('/')) {
        return pattern;
      }
      return resolve(cwd, pattern);
    });

    this.watcher = watch(watchPaths, {
      ignored: exclude,
      persistent: true,
      ignoreInitial: true,
      cwd: cwd,
      awaitWriteFinish: {
        stabilityThreshold: 100,
        pollInterval: 50,
      },
    });

    const triggerChange = () => {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        onChange();
      }, debounce);
    };

    this.watcher
      .on('add', triggerChange)
      .on('change', triggerChange)
      .on('unlink', triggerChange);
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  isRunning(): boolean {
    return this.watcher !== null;
  }
}

// Create a watcher from service config
export function createWatcher(
  config: ServiceConfig,
  configDir: string,
  onChange: () => void
): ServiceWatcher {
  const cwd = resolve(configDir, config.service.cwd || '.');
  
  return new ServiceWatcher({
    cwd,
    include: config.watch?.include || ['**/*'],
    exclude: config.watch?.exclude || ['node_modules/**', '.git/**'],
    debounce: config.watch?.debounce || 500,
    onChange,
  });
}
