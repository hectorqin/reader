import type { AiThinkingMode } from './business-settings.ts';

const thinkingOptions = {
  enable_thinking: { enable_thinking: false },
  thinking: { thinking: { type: 'disabled' } },
  reasoning_effort: { reasoning_effort: 'none' },
};

export async function requestAiCompletion(
  send: (extra?: object) => Promise<Response>,
  mode: AiThinkingMode,
): Promise<Response> {
  if (!Object.hasOwn(thinkingOptions, mode)) return send();
  const option = mode as keyof typeof thinkingOptions;
  const response = await send(thinkingOptions[option]);
  if (response.status === 400 || response.status === 422) {
    const error = await response
      .clone()
      .text()
      .catch(() => '');
    // A validation error naming the extra field indicates the default payload is worth retrying.
    if (new RegExp(`\\b${option}\\b`, 'i').test(error)) return send();
  }
  return response;
}

/** Extract the answer when a compatible endpoint includes reasoning in message.content. */
export function finalAiText(content: unknown): string {
  if (typeof content !== 'string') return '';
  const parts: string[] = [];
  let depth = 0;
  let offset = 0;
  for (const tag of content.matchAll(/<\/?think(?:\s+[^>]*)?>/gi)) {
    const index = tag.index;
    if (tag[0].startsWith('</')) {
      // Some endpoints prefill the opening tag and only emit the closing one.
      if (depth) depth--;
    } else {
      if (depth === 0) parts.push(content.slice(offset, index));
      depth++;
    }
    offset = index + tag[0].length;
  }
  if (depth === 0) parts.push(content.slice(offset));
  return parts.join('').trim();
}
