import { config } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { providerErrorCode, withProviderDiagnostics } from '../utils/chat-diagnostics.js';

export async function* streamGeminiText({
  systemInstruction,
  contents,
  apiKey = config.geminiApiKey,
  model = config.geminiChatModel,
  signal,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) {
    throw withProviderDiagnostics(
      new HttpError(503, 'Gemini chat is not configured on the server.'),
      'gemini',
      { code: 'API_KEY_UNCONFIGURED' },
    );
  }
  if (typeof systemInstruction !== 'string' || !systemInstruction.trim()
    || !Array.isArray(contents) || contents.length === 0) {
    throw new HttpError(400, 'A system instruction and chat contents are required.');
  }

  let response;
  const maxPreStreamAttempts = 3;
  for (let attempt = 1; attempt <= maxPreStreamAttempts; attempt += 1) {
    try {
      response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            generationConfig: { temperature: 0.1 },
          }),
          signal: signal ?? AbortSignal.timeout(120_000),
        },
      );
    } catch (error) {
      if (signal?.aborted) {
        throw withProviderDiagnostics(
          new HttpError(499, 'The chat request was cancelled.'),
          'gemini',
          { code: 'REQUEST_ABORTED' },
        );
      }
      throw withProviderDiagnostics(
        new HttpError(503, 'Gemini could not be reached.'),
        'gemini',
        { code: error?.cause?.code ?? error?.code ?? 'NETWORK_ERROR' },
      );
    }

    if ((response.status === 429 || response.status === 503) && attempt < maxPreStreamAttempts && !signal?.aborted) {
      await response.body?.cancel?.().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
      continue;
    }
    break;
  }

  if (!response.ok) {
    let payload;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    throw withProviderDiagnostics(
      new HttpError(response.status === 429 ? 503 : 502, 'Gemini could not complete the answer.'),
      'gemini',
      { status: response.status, code: providerErrorCode(payload) },
    );
  }
  if (!response.body) {
    throw withProviderDiagnostics(
      new HttpError(502, 'Gemini returned an empty streaming response.'),
      'gemini',
      { status: response.status, code: 'EMPTY_STREAM' },
    );
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let receivedText = false;
  let responseCode = null;

  function* parseEventLines(lines) {
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;

      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        throw withProviderDiagnostics(
          new HttpError(502, 'Gemini returned a malformed streaming response.'),
          'gemini',
          { status: response.status, code: 'MALFORMED_STREAM_EVENT' },
        );
      }
      if (payload?.error) {
        throw withProviderDiagnostics(
          new HttpError(502, 'Gemini could not complete the answer.'),
          'gemini',
          {
            status: Number.isInteger(payload.error.code) ? payload.error.code : response.status,
            code: providerErrorCode(payload),
          },
        );
      }
      const parts = payload?.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) {
        responseCode = payload?.promptFeedback?.blockReason
          ?? payload?.candidates?.[0]?.finishReason
          ?? responseCode;
        continue;
      }
      for (const part of parts) {
        if (typeof part.text === 'string' && part.text) {
          receivedText = true;
          yield part.text;
        }
      }
    }
  }

  for await (const value of response.body) {
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    yield* parseEventLines(lines);
  }

  buffer += decoder.decode();
  if (buffer) yield* parseEventLines([buffer]);
  if (!receivedText) {
    throw withProviderDiagnostics(
      new HttpError(502, 'Gemini returned no answer text.'),
      'gemini',
      { status: response.status, code: responseCode ?? 'NO_TEXT_IN_STREAM' },
    );
  }
}
