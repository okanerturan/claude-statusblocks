import type { Segment, StatusLineData } from '../types.js';
import { color, c, visibleLength, pctColor, renderBar } from '../colors.js';

function formatTokens(n: number): string {
  const safe = Math.max(0, Math.round(n || 0));
  if (safe >= 999500) return `${(safe / 1000000).toFixed(1)}M`;
  if (safe >= 1000) return `${Math.round(safe / 1000)}K`;
  return String(safe);
}

function matchesRawTotal(tokens: number, rawTotal: number, rawPct: number): boolean {
  if (tokens <= 0 || rawTotal <= 0) return false;
  const expectedPct = (tokens / rawTotal) * 100;
  const diff = Math.abs(expectedPct - rawPct);
  const tol = Number.isInteger(rawPct)
    ? Math.max(0.6, Math.min(1, rawPct * 0.06))
    : Math.min(1, Math.max(0.1, rawPct * 0.03));
  return diff <= tol;
}

function resolveContextUsage(
  cw: StatusLineData['context_window'],
): { pct: number; used: number; total: number } {
  const rawTotal = cw.context_window_size > 0 ? cw.context_window_size : 0;
  const rawPct = typeof cw.used_percentage === 'number' && Number.isFinite(cw.used_percentage)
    ? cw.used_percentage
    : null;
  const inTokens = Math.max(0, cw.total_input_tokens ?? 0);
  const cu = cw.current_usage;
  const cuInput = cu && typeof cu === 'object'
    ? Math.max(
        0,
        (cu.input_tokens ?? 0) +
          (cu.cache_creation_input_tokens ?? 0) +
          (cu.cache_read_input_tokens ?? 0),
      )
    : 0;

  if (rawTotal <= 0) {
    const pct = rawPct != null ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0;
    return { pct, used: cuInput || inTokens, total: 0 };
  }

  if (rawPct == null) {
    const rawUsed = cuInput > 0 ? cuInput : inTokens;
    const used = Math.min(rawUsed, rawTotal);
    const pct = Math.min(100, Math.max(0, Math.round((rawUsed / rawTotal) * 100)));
    return { pct, used, total: rawTotal };
  }

  if (rawPct <= 0) {
    if (rawPct < 0) return { pct: 0, used: 0, total: rawTotal };
    const active = cuInput > 0 ? cuInput : inTokens;
    const used = active > 0 && (active / rawTotal) * 100 < 1 ? active : 0;
    return { pct: 0, used, total: rawTotal };
  }

  const pct = Math.min(100, Math.max(0, Math.round(rawPct)));
  const clampedRawPct = Math.min(100, Math.max(0, rawPct));
  const impliedCeiling = (tokens: number): number => Math.round(tokens / (rawPct / 100));
  const maxImplied = rawTotal * 1.02;

  const isPlausibleActive = (tokens: number): boolean =>
    tokens > 0 && (matchesRawTotal(tokens, rawTotal, rawPct) || impliedCeiling(tokens) <= maxImplied);

  const inValid = isPlausibleActive(inTokens);
  const cuValid = isPlausibleActive(cuInput);

  // Claude Code >=2.1.336 reports total_input_tokens as live context tokens and
  // used_percentage against the active auto-compact window (which may be smaller
  // than context_window_size, e.g. 500K on a 1M model or 167K on a 200K model).
  // Older Claude Code versions sent cumulative total_input_tokens; when both are
  // present and total_input_tokens greatly exceeds current_usage, prefer current_usage.
  let activeTokens = 0;
  if (inValid && cuValid) {
    activeTokens = inTokens > cuInput * 1.25 ? cuInput : inTokens;
  } else if (inValid) {
    activeTokens = inTokens;
  } else if (cuValid) {
    activeTokens = cuInput;
  }

  if (activeTokens > 0 && matchesRawTotal(activeTokens, rawTotal, rawPct)) {
    return { pct, used: Math.min(activeTokens, rawTotal), total: rawTotal };
  }

  if (activeTokens > 0) {
    const imp = impliedCeiling(activeTokens);
    const ceiling = imp >= rawTotal * 0.985 ? rawTotal : Math.max(1, imp);
    return { pct, used: Math.min(activeTokens, ceiling), total: ceiling };
  }

  const used = Math.min(Math.round((clampedRawPct / 100) * rawTotal), rawTotal);
  return { pct, used, total: rawTotal };
}

export const contextSegment: Segment = {
  id: 'context',
  priority: 10,
  enabled: () => true,
  render(data) {
    const { pct, used, total } = resolveContextUsage(data.context_window);
    const barColor = pctColor(pct);

    // Line 2: percentage · used/total
    const info = `${color(`${pct}%`, barColor, c.bold)}${color(' · ', c.dim)}${color(`${formatTokens(used)}/${formatTokens(total)}`, c.dim)}`;
    const cardWidth = visibleLength(info);

    // Line 1: smooth progress bar
    const lines = [renderBar(pct, cardWidth), info];
    return { id: 'context', priority: 10, width: cardWidth, lines };
  },
};
