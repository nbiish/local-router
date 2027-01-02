/**
 * usage-policy.ts — how long a member's failure should park it, and why.
 *
 * The chain mixes three economically different things and used to treat them
 * identically:
 *
 *   - subscription capacity (a rolling usage window: a GLM coding plan, or an
 *     OAuth session that meters by quota) — exhausting it is not a transient
 *     error, and retrying in 5 minutes just wastes stages for hours;
 *   - free tiers, whose allowance is undocumented and changes without notice —
 *     the honest position is "unknown", learned from observed behaviour;
 *   - metered paid keys, where a 429 is a burst limit and a 402 is a billing
 *     problem.
 *
 * "Decisions live in code": this module is a pure function from (provider
 * policy, classified error, reset evidence) to a cooldown duration. A model
 * never chooses a cooldown; at most it may *label* a body this module could not
 * classify, and the label lands in the same deterministic table.
 *
 * Reset evidence has three tiers, strongest first:
 *   1. a header the provider published (`Retry-After`, `x-ratelimit-reset*`);
 *   2. a human sentence in the body ("retry shortly", "in 30 seconds");
 *   3. nothing — fall back to the class default and record that we guessed.
 * Tier 2 is deliberately weaker than tier 1 and is recorded as `inferred`, so a
 * later analysis can tell a measured park from an assumed one.
 */

/** Economic class of an access path. `unknown` is honest, not a placeholder. */
export type UsageClass = 'subscription' | 'free' | 'paid' | 'local' | 'unknown';

export interface UsagePolicy {
  class: UsageClass;
  /**
   * Length of the provider's rolling window, when known. A subscription that
   * meters by window can be exhausted for the whole window; parking it for the
   * retry default wastes every stage that touches it.
   */
  windowMinutes?: number;
  /**
   * Rolling-window re-probe interval (minutes) when `resetPublished` is false.
   * Because usage on a rolling subscription (e.g. Z.ai 5h plan) may have begun
   * hours earlier outside Local Router, probing periodically lets Local Router
   * climb back up the fallback chain and reclaim subscription capacity as soon
   * as the rolling window frees tokens rather than waiting a blind full window.
   */
  reprobeMinutes?: number;
  /** Ceiling for rolling-window re-probe escalation (minutes, <= windowMinutes). */
  maxReprobeMinutes?: number;
  /** Does the provider publish machine-readable reset info? If not, we infer. */
  resetPublished?: boolean;
  /**
   * True when the operator explicitly configured this provider's subscription
   * reset window (via `/config/providers` or `router-settings.json`).
   */
  operatorConfigured?: boolean;
  /** Free-form evidence note; the docs/usage/<provider>.txt file carries the long form. */
  note: string;
}

export type ResetEvidenceSource = 'header' | 'body-hint' | 'window' | 'default';

export interface ResetEvidence {
  /** Seconds until the member may be usable again, when known. */
  seconds?: number;
  source: ResetEvidenceSource;
  /** True when this is a guess rather than a published or stated value. */
  inferred: boolean;
  detail?: string;
}

/** Hard ceiling on a single header-reported reset (24h) so malformed or far-future
 *  headers can never permanently park a free or subscription provider. */
const MAX_HEADER_COOLDOWN_SECONDS = 24 * 60 * 60;

function clampHeaderSeconds(rawSeconds: number): number {
  return Math.max(0, Math.min(Math.round(rawSeconds), MAX_HEADER_COOLDOWN_SECONDS));
}

/** A parsed `Retry-After` / `x-ratelimit-reset*` set. */
export function parseResetHeaders(headers: Record<string, string | undefined>): ResetEvidence | null {
  const lower = new Map<string, string>();
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string' && value.trim()) lower.set(key.toLowerCase(), value.trim());
  }

  const retryAfter = lower.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return { seconds: clampHeaderSeconds(seconds), source: 'header', inferred: false, detail: `retry-after: ${retryAfter}` };
    }
    // HTTP-date form: `Retry-After: Wed, 21 Oct 2026 07:28:00 GMT`
    const when = Date.parse(retryAfter);
    if (Number.isFinite(when)) {
      const delta = clampHeaderSeconds((when - Date.now()) / 1000);
      return { seconds: delta, source: 'header', inferred: false, detail: `retry-after: ${retryAfter}` };
    }
  }

  // Providers publish reset in several shapes; take the first that parses.
  //   x-ratelimit-reset-requests: 12s / 6h
  //   x-ratelimit-reset: 1798386900000 (epoch ms, e.g. OpenRouter),
  //                      1798386900 (epoch seconds), or 30 (delta seconds)
  for (const key of ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens', 'x-ratelimit-reset']) {
    const value = lower.get(key);
    if (!value) continue;
    const compact = /^(\d+)(ms|s|m|h|d)$/i.exec(value);
    if (compact) {
      const n = Number(compact[1]);
      const unit = compact[2].toLowerCase();
      const mult = unit === 'ms' ? 0.001 : unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
      return { seconds: clampHeaderSeconds(n * mult), source: 'header', inferred: false, detail: `${key}: ${value}` };
    }
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) {
      // Distinguish epoch milliseconds (13+ digits, e.g. OpenRouter) vs epoch
      // seconds (10 digits) vs small delta seconds.
      const rawSeconds = numeric > 1_000_000_000_000
        ? (numeric - Date.now()) / 1000
        : numeric > 1_000_000_000
          ? numeric - Math.floor(Date.now() / 1000)
          : numeric;
      return { seconds: clampHeaderSeconds(rawSeconds), source: 'header', inferred: false, detail: `${key}: ${value}` };
    }
  }

  return null;
}

/**
 * Body hints. These are deliberately conservative: a provider saying "retry
 * shortly" is a burst signal, not a window signal, so the hint only ever
 * shortens a park — it never licenses parking for hours.
 */
export function parseResetHint(bodyText: string): ResetEvidence | null {
  const text = String(bodyText || '');
  const lower = text.toLowerCase();

  // ISO-8601 reset timestamp (e.g. `resets 2026-12-29T23:36:02Z` from Antigravity or Copilot CLI).
  const isoMatch = /(?:resets?|available|until|after)\s+(?:at\s+)?(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))/i.exec(text);
  if (isoMatch) {
    const when = Date.parse(isoMatch[1]);
    if (Number.isFinite(when)) {
      const delta = clampHeaderSeconds((when - Date.now()) / 1000);
      if (delta > 0) {
        return { seconds: delta, source: 'body-hint', inferred: false, detail: `resets ${isoMatch[1]}` };
      }
    }
  }

  const explicit = /(?:retry|try again|resets?|available)\s+(?:in|after)\s+(\d+)\s*(second|sec|minute|min|hour|hr)s?/.exec(lower);
  if (explicit) {
    const n = Number(explicit[1]);
    const unit = explicit[2];
    const mult = unit.startsWith('sec') ? 1 : unit.startsWith('min') ? 60 : 3600;
    return { seconds: n * mult, source: 'body-hint', inferred: false, detail: explicit[0] };
  }

  const retryAfterSeconds = /retry[- ]after[":\s]+(\d+)/.exec(lower);
  if (retryAfterSeconds) {
    return { seconds: Number(retryAfterSeconds[1]), source: 'body-hint', inferred: false, detail: retryAfterSeconds[0] };
  }

  // The most common real shape (measured 2026-11-18 on OpenRouter free tier):
  // "temporarily rate-limited upstream. Please retry shortly", plus Z.ai's
  // RPM/concurrency burst code 1302 ("Rate limit reached for requests").
  if (
    /retry shortly|temporarily rate.?limited|please try again|slow down|rate limit reached for requests/.test(lower)
    || /"code"\s*:\s*"?1302"?/.test(lower)
  ) {
    return { seconds: 60, source: 'body-hint', inferred: true, detail: 'burst hint ("retry shortly" / RPM burst)' };
  }

  return null;
}

/**
 * Signature of a *window* exhaustion rather than a burst limit. A subscription
 * plan that has spent its rolling allowance usually says so; when it does, the
 * correct park is the window, not the burst default.
 */
export function looksLikeWindowExhaustion(bodyText: string): boolean {
  const text = String(bodyText || '').toLowerCase();
  return /usage limit|freeusagelimiterror|free usage limit|quota exceeded|quota exhausted|out of quota|"type"\s*:\s*"limitation"|limit resets|window|daily limit|hourly limit|five hour limit|5-hour limit|weekly limit|weekly rate limit|session rate limit|monthly limit|plan limit|plan:\s*100%|credits exhausted|ai credit/.test(text);
}

export interface CooldownDecision {
  seconds: number;
  evidence: ResetEvidence;
  /** Human-readable justification, surfaced on the health API and in the log. */
  reason: string;
}

export interface CooldownInput {
  policy: UsagePolicy | undefined;
  /** Classified error type (`upstream_http_rate_limit`, `upstream_http_quota`, …). */
  errorType: string;
  /** Headers from the failing response, when the caller captured them. */
  headers?: Record<string, string | undefined>;
  /** Body text from the failing response, when available. */
  bodyText?: string;
  /** Class default for retryable failures (seconds). */
  defaultRetrySeconds: number;
  /** Class default for auth/payment failures (seconds). */
  defaultAuthSeconds: number;
  /** Class default for quota exhaustion when no header/window is published (seconds). */
  defaultQuotaSeconds?: number;
  /**
   * Consecutive failed half-open re-probes since the initial park (0 on first park).
   * Used to apply bounded escalating backoff so recovered free/subscription models
   * are reclaimed quickly while persistently retired/unfunded endpoints stop thrashing.
   */
  reprobeStreak?: number;
}

const MAX_QUOTA_AUTH_REPROBE_SECONDS = 2 * 60 * 60; // 2h ceiling for quota/auth/payment re-probes
const MAX_PERMANENT_REPROBE_SECONDS = 4 * 60 * 60;  // 4h ceiling for retired/404 model re-probes

function envPosInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

/**
 * Decide how long to park a member. Pure and deterministic — the same inputs
 * always produce the same cooldown, which is what makes it testable and what
 * keeps a model out of the decision path.
 */
export function decideCooldown(input: CooldownInput): CooldownDecision {
  const { policy, errorType, headers, bodyText } = input;
  const reprobeStreak = Math.max(0, Math.floor(input.reprobeStreak ?? 0));

  // Tier 1: a published header always wins — the provider told us exactly.
  const fromHeader = headers ? parseResetHeaders(headers) : null;
  if (fromHeader?.seconds != null) {
    return {
      seconds: fromHeader.seconds,
      evidence: fromHeader,
      reason: `provider published a reset (${fromHeader.detail})`
    };
  }

  // Auth / payment / permanent-404 classes cannot heal by waiting a few minutes.
  const isAuthClass = errorType === 'upstream_http_auth' || errorType === 'upstream_http_payment_required';
  const isPermanentClass = errorType === 'upstream_route_not_found' || errorType === 'upstream_model_not_found';

  // A subscription whose rolling window is spent: if the provider does not
  // publish exact reset timestamps (`reprobeMinutes` configured), probe
  // periodically (e.g. 15m -> 20m -> 30m) rather than parking blindly for the
  // entire 5-hour window — usage may have started hours earlier outside Local
  // Router and rolling windows free capacity continuously.
  //
  // When the operator explicitly enabled a subscription limit and configured
  // `windowMinutes` ("usage per __ hours"), treat quota exhaustion OR a rate
  // limit without a short-burst hint as window exhaustion: park for the
  // operator's window on strike 1, then if the half-open re-probe after that
  // window still fails (model not ready yet), fail gracefully and re-park for
  // a shorter bounded recovery step (15m–60m, capped at windowMinutes).
  const windowMinutes = policy?.windowMinutes;
  const fromBody = bodyText ? parseResetHint(bodyText) : null;
  const hasShortBurstHint = Boolean(fromBody && fromBody.inferred && fromBody.seconds != null && fromBody.seconds <= 120);
  const operatorWindowTriggered = Boolean(
    policy?.operatorConfigured
    && windowMinutes
    && !isAuthClass
    && !isPermanentClass
    && (
      errorType === 'upstream_http_quota'
      || (errorType === 'upstream_http_rate_limit' && !hasShortBurstHint)
    )
  );
  if (
    windowMinutes
    && !isAuthClass
    && !isPermanentClass
    && ((bodyText && looksLikeWindowExhaustion(bodyText)) || operatorWindowTriggered)
  ) {
    if (policy?.operatorConfigured && !policy.reprobeMinutes) {
      const hoursLabel = Math.round((windowMinutes / 60) * 100) / 100;
      if (reprobeStreak > 0) {
        const recoveryMin = Math.min(windowMinutes, Math.max(15, Math.min(60, Math.round(windowMinutes * 0.15))));
        const seconds = Math.max(60, recoveryMin * 60);
        return {
          seconds,
          evidence: { seconds, source: 'window', inferred: true, detail: `subscription window ${hoursLabel}h (not ready yet, re-probe #${reprobeStreak + 1} in ${recoveryMin}m)` },
          reason: `subscription window (${hoursLabel}h) not ready yet on re-probe #${reprobeStreak + 1} — trying next model and re-probing in ${recoveryMin}m`
        };
      }
      const seconds = Math.max(60, Math.round(windowMinutes * 60));
      return {
        seconds,
        evidence: { seconds, source: 'window', inferred: false, detail: `operator subscription window ${hoursLabel}h` },
        reason: `subscription limit (${hoursLabel}h window) exhausted — parked for ${hoursLabel}h before next probe`
      };
    }
    if (policy?.reprobeMinutes && policy.resetPublished !== true) {
      const baseMin = envPosInt('LOCAL_ROUTER_SUBSCRIPTION_REPROBE_MIN', policy.reprobeMinutes);
      const maxMin = Math.min(
        windowMinutes,
        envPosInt('LOCAL_ROUTER_SUBSCRIPTION_REPROBE_MAX', policy.maxReprobeMinutes ?? Math.max(baseMin * 2, 30))
      );
      const stepMin = reprobeStreak === 0
        ? baseMin
        : reprobeStreak === 1
          ? Math.round(baseMin + (maxMin - baseMin) * 0.4)
          : maxMin;
      const seconds = Math.max(60, Math.min(stepMin, maxMin) * 60);
      return {
        seconds,
        evidence: { seconds, source: 'window', inferred: true, detail: `rolling window ${windowMinutes}m (re-probe ${Math.round(seconds / 60)}m)` },
        reason: `subscription rolling window (${windowMinutes}m) exhausted — re-probing in ${Math.round(seconds / 60)}m to reclaim capacity`
      };
    }
    return {
      seconds: windowMinutes * 60,
      evidence: { seconds: windowMinutes * 60, source: 'window', inferred: false, detail: `window ${windowMinutes}m` },
      reason: `subscription window exhausted — parked for the ${windowMinutes}m window`
    };
  }

  // Tier 2: a body hint. Never longer than the window it might be describing.
  if (fromBody?.seconds != null) {
    const cap = windowMinutes ? windowMinutes * 60 : Number.POSITIVE_INFINITY;
    return {
      seconds: Math.min(fromBody.seconds, cap),
      evidence: fromBody,
      reason: `body carried a reset hint (${fromBody.detail})`
    };
  }

  // Tier 3: class default with bounded escalating re-probe on repeated misses.
  const isQuotaClass = errorType === 'upstream_http_quota';
  const mult = reprobeStreak > 0 ? Math.min(2 ** reprobeStreak, isPermanentClass ? 8 : 4) : 1;
  let seconds: number;
  if (isPermanentClass) {
    seconds = Math.min(input.defaultAuthSeconds * mult, MAX_PERMANENT_REPROBE_SECONDS);
  } else if (isAuthClass) {
    seconds = Math.min(input.defaultAuthSeconds * mult, MAX_QUOTA_AUTH_REPROBE_SECONDS);
  } else if (isQuotaClass) {
    const baseQuota = input.defaultQuotaSeconds ?? input.defaultAuthSeconds;
    seconds = Math.min(baseQuota * mult, MAX_QUOTA_AUTH_REPROBE_SECONDS);
  } else {
    seconds = input.defaultRetrySeconds;
  }
  const streakNote = reprobeStreak > 0 ? ` (re-probe #${reprobeStreak + 1})` : '';
  return {
    seconds,
    evidence: { seconds, source: 'default', inferred: true, detail: `${errorType} class default${streakNote}` },
    reason: `no reset published or stated — ${errorType} class default${streakNote}`
  };
}
