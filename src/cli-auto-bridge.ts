import {
  promptFromBody,
  stripCliStats,
  runCopilotCliBridge,
  runCursorCliBridge
} from './cli-subscription-bridge';

export { promptFromBody, stripCliStats };

export type CliAutoBridgeResult = {
  ok: boolean;
  providerName: 'github-copilot' | 'cursor';
  actualModel: 'auto';
  content?: string;
  errorMessage?: string;
  errorStatus?: number;
  elapsedMs: number;
};

/**
 * Backwards-compatible helper preserved for existing callers and unit tests.
 * Delegates to the hardened first-party CLI subscription bridge in
 * `src/cli-subscription-bridge.ts`.
 */
export async function runCliAuto(
  label: 'copilot' | 'cursor',
  body: any
): Promise<CliAutoBridgeResult> {
  const startedAt = Date.now();
  const targetModelName = label === 'copilot' ? 'github-copilot-auto' : 'cursor-auto';
  const result = label === 'copilot'
    ? await runCopilotCliBridge(body, 'auto', targetModelName, false, startedAt)
    : await runCursorCliBridge(body, 'auto', targetModelName, false, startedAt);

  if (!result.ok) {
    return {
      ok: false,
      providerName: label === 'copilot' ? 'github-copilot' : 'cursor',
      actualModel: 'auto',
      errorMessage: result.error.message,
      errorStatus: result.error.status,
      elapsedMs: Date.now() - startedAt
    };
  }

  let content = '';
  try {
    const json = await result.value.response.json() as any;
    content = String(json?.choices?.[0]?.message?.content || '');
  } catch {
    content = '';
  }

  return {
    ok: Boolean(content),
    providerName: label === 'copilot' ? 'github-copilot' : 'cursor',
    actualModel: 'auto',
    content: content || undefined,
    errorMessage: content ? undefined : `${label} CLI auto bridge returned an empty response.`,
    errorStatus: content ? undefined : 502,
    elapsedMs: Date.now() - startedAt
  };
}
