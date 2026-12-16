import { GENE_TYPE } from 'app/config/constants/firebase';
import {
  GENE_TYPE_KEYS,
  GeneTypeKey,
  GeneTypeValue,
  ONCOTAGGER_FIELDS,
  OncoTaggerField,
  OncoTaggerGeneSuggestions,
  OncoTaggerRoleCall,
} from 'app/shared/model/firebase/oncotagger.model';
import { Meta, MetaOncoTagger } from 'app/shared/model/firebase/firebase.model';

export const GENE_TYPE_KEY_TO_LABEL: Record<GeneTypeKey, GENE_TYPE> = {
  ocg: GENE_TYPE.ONCOGENE,
  tsg: GENE_TYPE.TUMOR_SUPPRESSOR,
  neither: GENE_TYPE.NEITHER,
  insufficient_evidence: GENE_TYPE.INSUFFICIENT_EVIDENCE,
};

export const geneNeedsOncoTaggerReview = (meta: Meta | null | undefined) => {
  return !!meta?.oncoTagger?.pending;
};

/**
 * Converts any gene type like object into the exact shape stored in Firebase.
 * Any truthy value is treated as selected (the label is stored), anything else as not selected ('').
 */
export const normalizeGeneTypeValue = (value: Partial<Record<GeneTypeKey, unknown>> | null | undefined): GeneTypeValue => {
  return GENE_TYPE_KEYS.reduce((acc, key) => {
    acc[key] = value?.[key] ? GENE_TYPE_KEY_TO_LABEL[key] : '';
    return acc;
  }, {} as GeneTypeValue);
};

export const areGeneTypeValuesEqual = (a: Partial<GeneTypeValue> | null | undefined, b: Partial<GeneTypeValue> | null | undefined) => {
  const normalizedA = normalizeGeneTypeValue(a);
  const normalizedB = normalizeGeneTypeValue(b);
  return GENE_TYPE_KEYS.every(key => normalizedA[key] === normalizedB[key]);
};

export const getChangedGeneTypeKeys = (from: GeneTypeValue, to: GeneTypeValue) => {
  return GENE_TYPE_KEYS.filter(key => from[key] !== to[key]);
};

export const getGeneTypeDisplayText = (value: Partial<GeneTypeValue> | null | undefined) => {
  const normalized = normalizeGeneTypeValue(value);
  const labels = GENE_TYPE_KEYS.filter(key => normalized[key]).map(key => GENE_TYPE_KEY_TO_LABEL[key]);
  return labels.length > 0 ? labels.join(', ') : 'None';
};

/**
 * Mirrors the gene type checkbox rules on the curation page:
 * Oncogene and Tumor Suppressor can be selected together, Neither and Insufficient Evidence are exclusive.
 */
export const applyGeneTypeSelection = (value: GeneTypeValue, key: GeneTypeKey, checked: boolean): GeneTypeValue => {
  const next = { ...value };
  if (!checked) {
    next[key] = '';
    return next;
  }
  next[key] = GENE_TYPE_KEY_TO_LABEL[key];
  const exclusive: GeneTypeKey[] = key === 'ocg' || key === 'tsg' ? ['neither', 'insufficient_evidence'] : GENE_TYPE_KEYS;
  exclusive.filter(otherKey => otherKey !== key).forEach(otherKey => (next[otherKey] = ''));
  return next;
};

const normalizeWhitespace = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * Whether two pieces of text are the same, ignoring differences in whitespace only.
 * Used to decide whether a curator modified OncoTagger text before accepting.
 */
export const areTextValuesEquivalent = (a: string | null | undefined, b: string | null | undefined) => {
  return normalizeWhitespace(a) === normalizeWhitespace(b);
};

export const getPendingOncoTaggerFields = (suggestions: OncoTaggerGeneSuggestions | null | undefined) => {
  return ONCOTAGGER_FIELDS.filter(field => suggestions?.fields?.[field] !== undefined && suggestions?.fields?.[field] !== null);
};

export const ONCOTAGGER_FIELD_TITLE: Record<OncoTaggerField, string> = {
  [OncoTaggerField.GENE_TYPE]: 'Gene Type',
  [OncoTaggerField.SUMMARY]: 'Gene Summary',
  [OncoTaggerField.BACKGROUND]: 'Background',
};

/**
 * Short description of OncoTagger's confidence in an oncogene / tumor suppressor call,
 * ie. "T2 · Evidence Score: 62% · expression-only evidence · OncoKB SOP rule not met"
 */
export const getRoleCallDescription = (call: OncoTaggerRoleCall) => {
  const parts = [call.tier, `Evidence Score: ${Math.round(call.score * 100)}%`];
  if (call.expressionOnly) {
    parts.push('expression-only evidence');
  }
  if (call.borderline) {
    parts.push('borderline');
  }
  if (!call.sopPublishedRuleMet) {
    parts.push('OncoKB SOP rule not met');
  }
  return parts.join(' · ');
};

export const isWeakRoleCall = (call: OncoTaggerRoleCall) => call.expressionOnly || call.borderline || !call.sopPublishedRuleMet;

/**
 * The meta flag for a gene that has pending OncoTagger suggestions, or null when there is nothing to review.
 */
export const getOncoTaggerMetaFlag = (suggestions: OncoTaggerGeneSuggestions | null | undefined): MetaOncoTagger | null => {
  if (getPendingOncoTaggerFields(suggestions).length === 0) {
    return null;
  }
  return {
    pending: true,
    uploadedAt: suggestions?.uploadedAt ?? new Date().getTime(),
    ...(suggestions?.batchId ? { batchId: suggestions.batchId } : {}),
  };
};
