import { unlinkSync, existsSync } from 'fs';
import type { IPCCommand, IPCResponse } from './types';
import { SOCKET_PATH, PM3_DIR } from './types';

// IPC Client - used by CLI to talk to daemon
export async function sendCommand(command: IPCCommand): Promise<IPCResponse> {
  return new Promise((resolve, reject) => {
    let resolved = false;
    
    const socketPromise = Bun.connect({
      unix: SOCKET_PATH,
      socket: {
        data(socket, data) {
          if (resolved) return;
          resolved = true;
          try {
            const response = JSON.parse(data.toString()) as IPCResponse;
            socket.end();
            resolve(response);
          } catch {
            socket.end();
            reject(new Error('Invalid response from daemon'));
          }
        },
        error(socket, error) {
          if (resolved) return;
          resolved = true;
          socket.end();
          reject(error);
        },
        close() {
          // Connection closed
        },
        open(socket) {
          socket.write(JSON.stringify(command));
        },
        connectError(_socket, error) {
          if (resolved) return;
          resolved = true;
          reject(new Error(`Cannot connect to daemon: ${error.message}`));
        },
      },
    });

    // Handle connection promise rejection
    socketPromise.catch((err) => {
      if (!resolved) {
        resolved = true;
        reject(err);
      }
    });
  });
}

// Check if daemon is running
export async function isDaemonRunning(): Promise<boolean> {
  if (!existsSync(SOCKET_PATH)) {
    return false;
  }

  try {
    const response = await sendCommand({ type: 'status' });
    return response.success;
  } catch {
    return false;
  }
}

// IPC Server - used by daemon
export type CommandHandler = (command: IPCCommand) => Promise<IPCResponse>;

export function createIPCServer(handler: CommandHandler): ReturnType<typeof Bun.listen> {
  // Ensure PM3 directory exists
  if (!existsSync(PM3_DIR)) {
    Bun.spawnSync(['mkdir', '-p', PM3_DIR]);
  }

  // Remove old socket if exists
  if (existsSync(SOCKET_PATH)) {
    unlinkSync(SOCKET_PATH);
  }

  return Bun.listen({
    unix: SOCKET_PATH,
    socket: {
      async data(socket, data) {
        try {
          const command = JSON.parse(data.toString()) as IPCCommand;
          const response = await handler(command);
          socket.write(JSON.stringify(response));
        } catch (error) {
          const response: IPCResponse = {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          };
          socket.write(JSON.stringify(response));
        }
        socket.end();
      },
      error(_socket, error) {
        console.error('Socket error:', error);
      },
      close() {
        // Client disconnected
      },
      open() {
        // Client connected
      },
    },
  });
}

export function cleanupSocket(): void {
  if (existsSync(SOCKET_PATH)) {
    unlinkSync(SOCKET_PATH);
  }
}
