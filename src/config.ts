import { parse } from '@iarna/toml';
import { readFileSync, existsSync } from 'fs';
import { resolve, basename } from 'path';
import type { ServiceConfig } from './types';

export function parseConfig(configPath: string): ServiceConfig {
  const absolutePath = resolve(configPath);
  
  if (!existsSync(absolutePath)) {
    throw new Error(`Config file not found: ${absolutePath}`);
  }

  const content = readFileSync(absolutePath, 'utf-8');
  const parsed = parse(content) as unknown as ServiceConfig;

  // Validate required fields
  if (!parsed.service) {
    throw new Error('Config must have a [service] section');
  }

  if (!parsed.service.command) {
    throw new Error('Config must specify service.command');
  }

  // Set defaults
  if (!parsed.service.name) {
    // Derive name from filename (e.g., "premiere.toml" -> "premiere")
    parsed.service.name = basename(configPath, '.toml');
  }

  if (!parsed.service.cwd) {
    parsed.service.cwd = '.';
  }

  // Normalize watch config
  if (!parsed.watch) {
    parsed.watch = {};
  }

  if (!parsed.watch.include) {
    parsed.watch.include = ['**/*'];
  }

  if (!parsed.watch.exclude) {
    parsed.watch.exclude = ['node_modules/**', '.git/**', '**/*.log'];
  }

  if (!parsed.watch.debounce) {
    parsed.watch.debounce = 500;
  }

  return parsed;
}

export function validateConfig(config: ServiceConfig): string[] {
  const errors: string[] = [];

  if (!config.service.command.trim()) {
    errors.push('service.command cannot be empty');
  }

  if (config.service.name && !/^[a-zA-Z0-9_-]+$/.test(config.service.name)) {
    errors.push('service.name must contain only alphanumeric characters, underscores, and hyphens');
  }

  if (config.watch?.debounce && config.watch.debounce < 0) {
    errors.push('watch.debounce must be a positive number');
  }

  return errors;
}
