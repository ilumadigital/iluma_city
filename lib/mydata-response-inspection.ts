import { parseMydataDocument, parseRequestedDoc, type MydataPage } from './mydata-parser.ts';
import { MydataReadError } from './mydata-read-errors.ts';

function items(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key] : undefined;
}

function businessErrorCode(value: unknown): string | null {
  for (const response of items(field(value, 'response'))) {
    for (const error of items(field(field(response, 'errors'), 'error'))) {
      for (const key of ['code', 'errorCode']) {
        const code = field(error, key);
        if (typeof code === 'string' && /^\d{1,6}$/.test(code)) return code;
      }
    }
  }
  return null;
}

function readDocument(xml: string, upstreamStatus: number, wrapper?: 'string') {
  try {
    return parseMydataDocument(xml);
  } catch {
    throw new MydataReadError('AADE_NON_XML_RESPONSE', upstreamStatus, null, wrapper);
  }
}

export function parseMydataResponse(xml: string, upstreamStatus: number): MydataPage {
  const outer = readDocument(xml, upstreamStatus);
  let document = outer;
  if (outer.root === 'string') {
    if (typeof outer.value !== 'string')
      throw new MydataReadError('AADE_UNKNOWN_XML_DOCUMENT', upstreamStatus, null, outer.root);

    // XML parsing has already decoded one layer of escaped text.
    const inner = outer.value.trim();
    if (!inner)
      throw new MydataReadError('AADE_EMPTY_STRING_RESPONSE', upstreamStatus, null, outer.root);
    if (!inner.startsWith('<'))
      throw new MydataReadError('AADE_STRING_RESPONSE', upstreamStatus, null, outer.root);

    document = readDocument(inner, upstreamStatus, 'string');
  }

  if (document.root === 'RequestedDoc') {
    try {
      return parseRequestedDoc(document.value);
    } catch {
      throw new MydataReadError('AADE_UNSUPPORTED_REQUESTED_DOC', upstreamStatus, null, outer.root);
    }
  }
  if (document.root === 'ResponseDoc')
    throw new MydataReadError('AADE_APPLICATION_ERROR', upstreamStatus, businessErrorCode(document.value), outer.root);

  throw new MydataReadError('AADE_UNKNOWN_XML_DOCUMENT', upstreamStatus, null, outer.root);
}
