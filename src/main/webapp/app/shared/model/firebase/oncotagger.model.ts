/**
 * OncoTagger is an AI pipeline that generates gene level data. Its output is staged in Firebase,
 * separate from the curated gene data, until a curator accepts or rejects each suggestion.
 *
 * Firebase layout:
 *   OncoTagger/{hugoSymbol}                  -> OncoTaggerGeneSuggestions (written by the upload script)
 *   Meta/{hugoSymbol}/oncoTagger             -> MetaOncoTagger flag (written by the upload script)
 *   OncoTagger_Tracking/{hugoSymbol}/{key}   -> OncoTaggerTrackingEvent (one per curator decision, append only)
 *   OncoTagger_Index/{hugoSymbol}            -> true while the gene has pending suggestions (written by the upload script)
 *
 * Only somatic gene level data is supported.
 */

export const ONCOTAGGER_EDITOR_NAME = 'OncoTagger';

export enum OncoTaggerField {
  SUMMARY = 'summary',
  BACKGROUND = 'background',
  GENE_TYPE = 'type',
}

export type OncoTaggerTextField = OncoTaggerField.SUMMARY | OncoTaggerField.BACKGROUND;

export const ONCOTAGGER_TEXT_FIELDS: OncoTaggerTextField[] = [OncoTaggerField.SUMMARY, OncoTaggerField.BACKGROUND];

// Order in which suggestions are displayed
export const ONCOTAGGER_FIELDS: OncoTaggerField[] = [OncoTaggerField.GENE_TYPE, OncoTaggerField.SUMMARY, OncoTaggerField.BACKGROUND];

export const isOncoTaggerTextField = (field: OncoTaggerField): field is OncoTaggerTextField => {
  return (ONCOTAGGER_TEXT_FIELDS as OncoTaggerField[]).includes(field);
};

export type GeneTypeKey = 'ocg' | 'tsg' | 'neither' | 'insufficient_evidence';
export const GENE_TYPE_KEYS: GeneTypeKey[] = ['ocg', 'tsg', 'neither', 'insufficient_evidence'];

// Same shape as the values in Genes/{hugoSymbol}/type, ie. { ocg: 'Oncogene', tsg: '', neither: '', insufficient_evidence: '' }
export type GeneTypeValue = Record<GeneTypeKey, string>;

export type OncoTaggerFieldValue<F extends OncoTaggerField> = F extends OncoTaggerTextField ? string : GeneTypeValue;

export type OncoTaggerSuggestion<T> = {
  suggested: T;
  // The value of the gene field when the suggestion was uploaded
  valueAtUpload?: T;
  // The OncoTagger run / writer that produced this suggestion
  source?: string;
};

/**
 * How confident OncoTagger is in an oncogene or tumor suppressor call.
 * score: 0-1, banded by tier (T1 0.75-1, T2 0.5-0.75).
 * expressionOnly: oncogene call rests only on overexpression evidence (score capped at 0.7).
 * borderline: the gene only just met OncoTagger's call rule.
 * sopPublishedRuleMet: the evidence meets the OncoKB SOP published rule.
 */
export type OncoTaggerRoleCall = {
  score: number;
  tier: string;
  expressionOnly: boolean;
  borderline: boolean;
  sopPublishedRuleMet: boolean;
};

export type OncoTaggerGeneTypeCallDetails = {
  oncogene?: OncoTaggerRoleCall;
  tsg?: OncoTaggerRoleCall;
};

export type OncoTaggerGeneTypeSuggestion = OncoTaggerSuggestion<Partial<GeneTypeValue>> & {
  callDetails?: OncoTaggerGeneTypeCallDetails;
};

export type OncoTaggerSuggestionFields = {
  [OncoTaggerField.SUMMARY]?: OncoTaggerSuggestion<string>;
  [OncoTaggerField.BACKGROUND]?: OncoTaggerSuggestion<string>;
  [OncoTaggerField.GENE_TYPE]?: OncoTaggerGeneTypeSuggestion;
};

export type OncoTaggerGeneSuggestions = {
  batchId?: string;
  modelVersion?: string;
  uploadedAt?: number;
  fields?: OncoTaggerSuggestionFields;
};

export enum OncoTaggerOutcome {
  ACCEPTED = 'accepted',
  // Text field was edited by the curator before it was accepted
  ACCEPTED_MODIFIED = 'accepted_modified',
  // Suggestion was rejected. For non text fields this includes the curator saving a different value (see curatorValue).
  REJECTED = 'rejected',
}

export type OncoTaggerTrackingEvent = {
  batchId: string | null;
  modelVersion: string | null;
  // The OncoTagger run / writer that produced the suggestion
  source: string | null;
  // Gene type only: OncoTagger's confidence in the suggested call, so acceptance can be analyzed by tier and flag
  callDetails?: OncoTaggerGeneTypeCallDetails;
  field: OncoTaggerField;
  isTextField: boolean;
  outcome: OncoTaggerOutcome;
  suggestedValue: string | GeneTypeValue;
  // Value of the gene field after the decision
  finalValue: string | GeneTypeValue;
  // Only set when the curator changed a non text suggestion and saved their own value instead
  curatorValue?: GeneTypeValue;
  valueAtUpload: string | GeneTypeValue | null;
  valueAtDecision: string | GeneTypeValue;
  reviewer: string;
  timestamp: number;
};
