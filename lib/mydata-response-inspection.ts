import { XMLParser, XMLValidator } from 'fast-xml-parser';

// Inspect only the structural shape of an upstream response after our strict
// RequestedDoc parser fails. Never return freeform tags, messages or XML.
export type MydataResponseShape =
  | 'AADE_APPLICATION_ERROR'
  | 'AADE_UNSUPPORTED_REQUESTED_DOC'
  | 'AADE_NON_XML_RESPONSE'
  | 'AADE_UNKNOWN_XML_DOCUMENT';
export type MydataResponseInspection = {
  shape: MydataResponseShape;
  aadeErrorCode: string | null;
};

type Dict = Record<string, unknown>;
function dict(value: unknown): Dict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Dict : {};
}
function items(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}
function numericCode(value: unknown): string | null {
  const code = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  return /^\d{1,6}$/.test(code) ? code : null;
}

export function inspectMydataResponse(xml: string): MydataResponseInspection {
  const none:MydataResponseInspection={shape:'AADE_NON_XML_RESPONSE',aadeErrorCode:null};
  if (!xml || xml.length > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return none;
  if (XMLValidator.validate(xml) !== true) return none;
  let parsed: Dict;
  try {
    parsed=dict(new XMLParser({
      ignoreAttributes:true,removeNSPrefix:true,parseTagValue:false,
      parseAttributeValue:false,processEntities:false
    }).parse(xml) as unknown);
  } catch { return none; }
  if (Object.prototype.hasOwnProperty.call(parsed,'RequestedDoc')) {
    return {shape:'AADE_UNSUPPORTED_REQUESTED_DOC',aadeErrorCode:null};
  }
  if (Object.prototype.hasOwnProperty.call(parsed,'ResponseDoc')) {
    const root=dict(parsed.ResponseDoc);
    let code:string|null=null;
    for (const response of items(root.response)) {
      const errors=dict(dict(response).errors);
      for (const error of items(errors.error)) {
        const item=dict(error);
        code=numericCode(item.code) || numericCode(item.errorCode);
        if (code) break;
      }
      if (code) break;
    }
    return {shape:'AADE_APPLICATION_ERROR',aadeErrorCode:code};
  }
  return {shape:'AADE_UNKNOWN_XML_DOCUMENT',aadeErrorCode:null};
}
