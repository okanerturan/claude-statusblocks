import { describe, it, expect } from 'vitest';
import { execSync, spawnSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';

const INDEX = join(import.meta.dirname, '..', 'dist', 'index.js');

// Feed stdin via execSync's `input` option — no shell pipes or quoting, so it
// behaves identically on sh, cmd, and PowerShell (Windows CI included).
function run(input: string): string {
  return execSync(`node "${INDEX}"`, {
    encoding: 'utf8',
    input,
    env: {
      ...process.env,
      CLAUDE_STATUSBLOCKS_NO_UPDATE: '1',
      CLAUDE_STATUSBLOCKS_NO_REMOTE: '1',
      CLAUDE_STATUSBLOCKS_CACHE_DIR: join(tmpdir(), `csb-index-test-${process.pid}`),
    },
  });
}

const VALID_JSON = JSON.stringify({
  model: { id: 'test', display_name: 'Test' },
  workspace: { current_dir: '/tmp', project_dir: '/tmp' },
  version: '1.0',
  cost: { total_cost_usd: 0, total_duration_ms: 60000, total_api_duration_ms: 0, total_lines_added: 0, total_lines_removed: 0 },
  context_window: { context_window_size: 1000000, used_percentage: 20, remaining_percentage: 80, total_input_tokens: 200000, total_output_tokens: 0, current_usage: null },
  exceeds_200k_tokens: false,
  session_id: 'test',
});

describe('index (stdin pipeline)', () => {
  it('renders status blocks from valid JSON', () => {
    const output = run(VALID_JSON);
    expect(output).toContain('╭');
    expect(output).toContain('context');
    expect(output).toContain('model');
  });

  it('outputs blank line for invalid JSON', () => {
    const output = run('not json');
    expect(output.trim()).toBe('');
  });

  it('outputs blank line for empty input', () => {
    const output = run('');
    expect(output.trim()).toBe('');
  });

  it('outputs blank line for JSON array (not object)', () => {
    const output = run('[1,2,3]');
    expect(output.trim()).toBe('');
  });

  it('outputs blank line for JSON missing required fields', () => {
    const output = run('{"foo":"bar"}');
    expect(output.trim()).toBe('');
  });

  it('names the required fields on stderr when a payload lacks them', () => {
    const res = spawnSync(process.execPath, [INDEX], {
      encoding: 'utf8',
      input: '{"model":{"id":"x","display_name":"X"}}',
      env: { ...process.env, CLAUDE_STATUSBLOCKS_NO_UPDATE: '1', CLAUDE_STATUSBLOCKS_NO_REMOTE: '1' },
    });
    expect(res.stdout.trim()).toBe('');
    expect(res.stderr).toContain('workspace.current_dir');
    expect(res.stderr).toContain('context_window.context_window_size');
  });

  it('includes rate_limits usage card when provided', () => {
    const data = {
      ...JSON.parse(VALID_JSON),
      rate_limits: {
        five_hour: { used_percentage: 50, resets_at: Math.floor(Date.now() / 1000) + 3600 },
        seven_day: { used_percentage: 70, resets_at: Math.floor(Date.now() / 1000) + 86400 },
      },
    };
    const output = run(JSON.stringify(data));
    expect(output).toContain('usage');
    expect(output).toContain('5h');
    expect(output).toContain('7d');
  });
});

describe('index (usage segment gating)', () => {
  it('draws no usage box when rate_limits is empty and no remote cache exists', () => {
    const withEmpty = JSON.parse(VALID_JSON);
    withEmpty.rate_limits = {};
    const output = run(JSON.stringify(withEmpty));
    expect(output).toContain('model');
    expect(output).not.toContain('usage');
  });
});
