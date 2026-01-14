#!/usr/bin/env bun
import { program } from 'commander';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { sendCommand, isDaemonRunning } from './ipc';
import { tailLog, formatLogEntry } from './logger';
import type { ServiceListItem, LogEntry } from './types';
import { DAEMON_PID_PATH, PM3_DIR } from './types';

// ANSI colors
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
};

// Ensure daemon is running, start if not
async function ensureDaemon(): Promise<void> {
  if (await isDaemonRunning()) {
    return;
  }

  console.log(`${colors.cyan}Starting PM3 daemon...${colors.reset}`);
  
  // Ensure PM3 directory exists
  if (!existsSync(PM3_DIR)) {
    Bun.spawnSync(['mkdir', '-p', PM3_DIR]);
  }

  // Start daemon in background using nohup to fully detach
  const daemonPath = resolve(import.meta.dir, 'daemon.ts');
  const logPath = `${PM3_DIR}/daemon.log`;
  
  // Use nohup + shell to fully detach the daemon process
  const proc = Bun.spawn(['sh', '-c', `nohup bun run "${daemonPath}" > "${logPath}" 2>&1 &`], {
    stdout: 'ignore',
    stderr: 'ignore',
    stdin: 'ignore',
  });
  
  // Wait for shell to finish (it just starts the background process and exits)
  await proc.exited;

  // Wait for daemon to be ready
  for (let i = 0; i < 30; i++) {
    await Bun.sleep(100);
    if (await isDaemonRunning()) {
      console.log(`${colors.green}PM3 daemon started${colors.reset}`);
      return;
    }
  }

  throw new Error('Failed to start daemon');
}

// Format bytes to human readable
function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;
  
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }
  
  return `${size.toFixed(1)}${units[unitIndex]}`;
}

// Print services table
function printServicesTable(services: ServiceListItem[]): void {
  if (services.length === 0) {
    console.log(`${colors.dim}No services running${colors.reset}`);
    return;
  }

  // Table header
  console.log();
  console.log(
    `${colors.bold}` +
    'Name'.padEnd(20) +
    'Status'.padEnd(12) +
    'PID'.padEnd(10) +
    'Restarts'.padEnd(10) +
    'Uptime'.padEnd(12) +
    'Memory'.padEnd(10) +
    'CPU'.padEnd(8) +
    `${colors.reset}`
  );
  console.log('-'.repeat(82));

  // Table rows
  for (const service of services) {
    const statusColor = 
      service.status === 'running' ? colors.green :
      service.status === 'stopped' ? colors.red :
      service.status === 'errored' ? colors.red :
      colors.yellow;

    console.log(
      service.name.padEnd(20) +
      `${statusColor}${service.status.padEnd(12)}${colors.reset}` +
      (service.pid?.toString() || '-').padEnd(10) +
      service.restarts.toString().padEnd(10) +
      (service.uptime || '-').padEnd(12) +
      (service.memory ? formatBytes(service.memory) : '-').padEnd(10) +
      (service.cpu !== undefined ? `${service.cpu.toFixed(1)}%` : '-').padEnd(8)
    );
  }
  console.log();
}

// CLI setup
program
  .name('pm3')
  .description('A PM2-like process manager')
  .version('1.0.0');

// Start command
program
  .command('start <config>')
  .description('Start a service from a TOML config file')
  .action(async (configPath: string) => {
    try {
      await ensureDaemon();
      
      const absolutePath = resolve(configPath);
      if (!existsSync(absolutePath)) {
        console.error(`${colors.red}Config file not found: ${absolutePath}${colors.reset}`);
        process.exit(1);
      }

      const response = await sendCommand({ type: 'start', configPath: absolutePath });
      
      if (response.success) {
        const data = response.data as { name: string; pid: number };
        console.log(`${colors.green}✓ Service '${data.name}' started (PID: ${data.pid})${colors.reset}`);
      } else {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Stop command
program
  .command('stop <name>')
  .description('Stop a running service')
  .action(async (name: string) => {
    try {
      await ensureDaemon();
      
      const response = await sendCommand({ type: 'stop', name });
      
      if (response.success) {
        console.log(`${colors.green}✓ Service '${name}' stopped${colors.reset}`);
      } else {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Restart command
program
  .command('restart <name>')
  .description('Restart a service')
  .action(async (name: string) => {
    try {
      await ensureDaemon();
      
      const response = await sendCommand({ type: 'restart', name });
      
      if (response.success) {
        console.log(`${colors.green}✓ Service '${name}' restarted${colors.reset}`);
      } else {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Delete command
program
  .command('delete <name>')
  .description('Stop and remove a service')
  .action(async (name: string) => {
    try {
      await ensureDaemon();
      
      const response = await sendCommand({ type: 'delete', name });
      
      if (response.success) {
        console.log(`${colors.green}✓ Service '${name}' deleted${colors.reset}`);
      } else {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// List command
program
  .command('list')
  .alias('ls')
  .description('List all services')
  .action(async () => {
    try {
      await ensureDaemon();
      
      const response = await sendCommand({ type: 'list' });
      
      if (response.success) {
        printServicesTable(response.data as ServiceListItem[]);
      } else {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Logs command
program
  .command('logs <name>')
  .description('View logs for a service')
  .option('-n, --lines <number>', 'Number of lines to show', '50')
  .option('-f, --follow', 'Follow log output')
  .action(async (name: string, options: { lines: string; follow?: boolean }) => {
    try {
      await ensureDaemon();
      
      const lines = parseInt(options.lines, 10);
      const response = await sendCommand({ type: 'logs', name, lines });
      
      if (!response.success) {
        console.error(`${colors.red}✗ ${response.error}${colors.reset}`);
        process.exit(1);
      }

      const logs = response.data as LogEntry[];
      for (const entry of logs) {
        console.log(formatLogEntry(entry));
      }

      if (options.follow) {
        console.log(`${colors.dim}--- Following logs (Ctrl+C to exit) ---${colors.reset}`);
        
        const controller = new AbortController();
        process.on('SIGINT', () => {
          controller.abort();
          process.exit(0);
        });

        await tailLog(name, (entry) => {
          console.log(formatLogEntry(entry));
        }, controller.signal);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Daemon command (manual start)
program
  .command('daemon')
  .description('Start the PM3 daemon manually')
  .action(async () => {
    if (await isDaemonRunning()) {
      console.log(`${colors.yellow}Daemon is already running${colors.reset}`);
      return;
    }

    // Import and run daemon directly (foreground)
    const { startDaemon } = await import('./daemon');
    await startDaemon();
  });

// Kill daemon command
program
  .command('kill')
  .description('Stop the PM3 daemon and all services')
  .action(async () => {
    if (!existsSync(DAEMON_PID_PATH)) {
      console.log(`${colors.dim}Daemon is not running${colors.reset}`);
      return;
    }

    try {
      const pid = parseInt(readFileSync(DAEMON_PID_PATH, 'utf-8'), 10);
      process.kill(pid, 'SIGTERM');
      console.log(`${colors.green}✓ Daemon stopped${colors.reset}`);
    } catch {
      console.log(`${colors.dim}Daemon is not running${colors.reset}`);
    }
  });

// Docs command
program
  .command('docs <type>')
  .description('Generate documentation/rules for editors')
  .action(async (type: string) => {
    if (type !== 'cursor') {
      console.error(`${colors.red}Unknown docs type: ${type}. Available: cursor${colors.reset}`);
      process.exit(1);
    }

    const packageJsonPath = resolve(import.meta.dir, '../package.json');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
    const currentVersion = packageJson.version;

    const cursorRulesDir = resolve(process.cwd(), '.cursor/rules');
    const cursorRulesFile = resolve(cursorRulesDir, 'pm3.mdc');

    // Check if file exists and check version
    if (existsSync(cursorRulesFile)) {
      const existingContent = readFileSync(cursorRulesFile, 'utf-8');
      const versionMatch = existingContent.match(/# PM3 Process Manager \(v([\d\.]+)\)/);
      if (versionMatch && versionMatch[1]) {
        const existingVersion = versionMatch[1];
        if (existingVersion >= currentVersion) {
          console.log(`${colors.yellow}Existing docs version (${existingVersion}) is up to date or newer than current version (${currentVersion}). Skipping.${colors.reset}`);
          return;
        }
      }
    }

    // Create .cursor/rules directory if it doesn't exist
    if (!existsSync(cursorRulesDir)) {
      Bun.spawnSync(['mkdir', '-p', cursorRulesDir]);
    }

    const rulesContent = `---
description: PM3 process manager configuration and usage
globs: ["**/*.toml"]
---

# PM3 Process Manager (v${currentVersion})

PM3 is a PM2-like process manager with file watching and hot reload capabilities.

## TOML Configuration Format

Create a \`.toml\` file to define a service:

\`\`\`toml
[service]
name = "myapp"           # Service name (optional, defaults to filename)
command = "node app.js"  # Command to run
cwd = "./app"            # Working directory (relative or absolute)
user = "www-data"        # User to run as (optional, requires sudo)

[service.env]
NODE_ENV = "production"
PORT = "3000"

[watch]
include = ["src/**/*.ts", "config/**/*.json"]  # Files to watch for changes
exclude = ["node_modules/**", ".git/**"]        # Files to ignore
debounce = 500                                   # Milliseconds before restart
\`\`\`

## Commands

| Command | Description |
|---------|-------------|
| \`pm3 start <config.toml>\` | Start a service from TOML config |
| \`pm3 stop <name>\` | Stop a running service |
| \`pm3 restart <name>\` | Restart a service |
| \`pm3 list\` | List all services with status |
| \`pm3 logs <name> [-f]\` | View logs (\`-f\` to follow) |
| \`pm3 delete <name>\` | Stop and remove a service |
| \`pm3 docs cursor\` | Update/generate this documentation file |
| \`pm3 status\` | Show daemon status |
| \`pm3 kill\` | Stop daemon and all services |

## File Locations

- Daemon socket: \`~/.pm3/pm3.sock\`
- State file: \`~/.pm3/state.json\`
- Logs: \`~/.pm3/logs/{service-name}.log\`

## Hot Reload

When files matching the \`watch.include\` patterns change (excluding \`watch.exclude\`), PM3 automatically restarts the service after the debounce period.

## Tips

- The service name defaults to the TOML filename (e.g., \`api.toml\` → service name \`api\`)
- Use \`pm3 logs <name> -f\` to follow logs in real-time
- All managed processes are visible in \`ps -a\`
- The daemon auto-starts on first \`pm3 start\` command
`;

    await Bun.write(cursorRulesFile, rulesContent);
    console.log(`${colors.green}✓ Updated ${cursorRulesFile} to v${currentVersion}${colors.reset}`);
  });

// Status command
program
  .command('status')
  .description('Show daemon status')
  .action(async () => {
    try {
      if (!(await isDaemonRunning())) {
        console.log(`${colors.red}Daemon is not running${colors.reset}`);
        return;
      }

      const response = await sendCommand({ type: 'status' });
      
      if (response.success) {
        const data = response.data as { uptime: string; services: number };
        console.log(`${colors.green}Daemon is running${colors.reset}`);
        console.log(`  Uptime: ${data.uptime}`);
        console.log(`  Services: ${data.services}`);
      }
    } catch (error) {
      console.error(`${colors.red}Error: ${error instanceof Error ? error.message : 'Unknown error'}${colors.reset}`);
      process.exit(1);
    }
  });

// Parse and run
program.parse();
