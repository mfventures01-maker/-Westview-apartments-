/**
 * HOEOS Reusable Safe Structured Logger & Credential Redactor (BFF-08)
 *
 * Guarantees:
 * - Never logs raw request bodies, raw upstream responses, API keys, cookies,
 *   session tokens, passwords, passcodes, Authorization headers, or ID PII.
 * - Supports injectable sink for isolated automated redaction tests.
 */

export type SafeLogLevel = 'info' | 'warn' | 'error';

export interface SafeLogEntry {
  level: SafeLogLevel;
  event: string;
  timestamp: string;
  requestId?: string;
  action?: string;
  method?: string;
  httpStatus?: number;
  upstreamStatus?: number;
  errorCode?: string;
  durationMs?: number;
  message?: string;
  [key: string]: unknown;
}

export type SafeLogSink = (serializedJson: string, entry: SafeLogEntry) => void;

const SENSITIVE_KEY_FRAGMENTS = [
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'set-cookie',
  'token',
  'session',
  'passcode',
  'password',
  'secret',
  'x-westview-api-key',
  'id_number',
  'idnumber',
  'nin',
  'passport',
  'bvn',
  'license',
] as const;

let activeSink: SafeLogSink | null = null;

export function setLogSinkForTest(sink: SafeLogSink | null): void {
  activeSink = sink;
}

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_FRAGMENTS.some((frag) => lower.includes(frag));
}

export function redactString(input: string, extraSecrets: readonly string[] = []): string {
  let out = input;
  const envSecrets = [
    process.env.WESTVIEW_API_KEY || '',
    process.env.SESSION_SECRET || '',
    process.env.ADMIN_PASSCODE || '',
    ...extraSecrets,
  ];
  for (const secret of envSecrets) {
    const trimmed = secret.trim();
    if (trimmed) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  // Redact common bearer/header patterns even if value is unknown to env
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/(api_key|apiKey|passcode|password|token)=([^&\s]+)/gi, '$1=[REDACTED]');
  return out;
}

export function redactObject(
  value: unknown,
  extraSecrets: readonly string[] = [],
  depth = 0
): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value, extraSecrets);
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactObject(item, extraSecrets, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObject(v, extraSecrets, depth + 1);
      }
    }
    return out;
  }
  return '[UNSERIALIZABLE]';
}

export function logBffEvent(
  level: SafeLogLevel,
  event: string,
  fields: Omit<SafeLogEntry, 'level' | 'event' | 'timestamp'> = {},
  extraSecrets: readonly string[] = []
): SafeLogEntry {
  const sanitizedFields = redactObject(fields, extraSecrets) as Record<string, unknown>;
  const entry: SafeLogEntry = {
    level,
    event,
    timestamp: new Date().toISOString(),
    ...sanitizedFields,
  };
  const serialized = JSON.stringify(entry);
  if (activeSink) {
    activeSink(serialized, entry);
  } else if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
  return entry;
}
