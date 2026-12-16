/**
 * Builds OncoTagger suggestions from the OncoTagger website gene records (site/data/genes/<shard>.json).
 * Used by scripts/oncotagger/upload-oncotagger.ts, which runs under ts-node outside of webpack,
 * so this file must only use relative imports (no `app/...` aliases).
 */
import {
  GENE_TYPE_KEYS,
  GeneTypeKey,
  GeneTypeValue,
  OncoTaggerField,
  OncoTaggerGeneTypeCallDetails,
  OncoTaggerRoleCall,
  OncoTaggerSuggestionFields,
} from '../../model/firebase/oncotagger.model';

// Must match GENE_TYPE in app/config/constants/firebase (checked in the spec)
export const UPLOAD_GENE_TYPE_LABELS: Record<GeneTypeKey, string> = {
  ocg: 'Oncogene',
  tsg: 'Tumor Suppressor',
  neither: 'Neither',
  insufficient_evidence: 'Insufficient Evidence',
};

export type SiteGeneTag = {
  tag: string;
  called: boolean;
  score: number;
  tier: string | null;
};

export type SiteGeneRecord = {
  gene: string;
  gene_summary?: {
    oneline?: string | null;
    background?: string | null;
    source?: string | null;
  } | null;
  tags?: SiteGeneTag[] | null;
  triage?: {
    level?: string | null;
  } | null;
};

// OncoTagger triage levels, most to least clinical evidence
export const TRIAGE_LEVELS = ['I', 'II', 'III', 'IIIc', 'IV'] as const;
export type TriageLevel = (typeof TRIAGE_LEVELS)[number];

export const isTriageLevel = (value: string): value is TriageLevel => (TRIAGE_LEVELS as readonly string[]).includes(value);

/**
 * Whether the gene's triage level is at least `minLevel` (ie. min II accepts I and II).
 * Genes without a known level never qualify.
 */
export const meetsMinTriageLevel = (record: SiteGeneRecord, minLevel: TriageLevel) => {
  const level = record.triage?.level;
  if (!level || !isTriageLevel(level)) {
    return false;
  }
  return TRIAGE_LEVELS.indexOf(level) <= TRIAGE_LEVELS.indexOf(minLevel);
};

export type RoleFlags = Pick<OncoTaggerRoleCall, 'expressionOnly' | 'borderline' | 'sopPublishedRuleMet'>;

export type CurrentGeneFields = {
  summary?: string | null;
  background?: string | null;
  type?: Partial<Record<GeneTypeKey, unknown>> | null;
};

export enum UploadSkipReason {
  NO_DATA = 'no_data', // OncoTagger has nothing for this field
  NO_CALL = 'no_call', // Neither oncogene nor tumor suppressor was called
  IDENTICAL = 'identical', // The suggestion matches the current value
  ALREADY_REVIEWED = 'already_reviewed', // A curator already handled this field for this batch
  HAS_TEXT = 'has_text', // Text fields are only suggested when the gene's field is empty
}

export type UploadFieldResult = {
  field: OncoTaggerField;
  suggested: boolean;
  skipReason?: UploadSkipReason;
};

const normalizeWhitespace = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

export const normalizeUploadGeneType = (value: Partial<Record<GeneTypeKey, unknown>> | null | undefined): GeneTypeValue => {
  return GENE_TYPE_KEYS.reduce((acc, key) => {
    acc[key] = value?.[key] ? UPLOAD_GENE_TYPE_LABELS[key] : '';
    return acc;
  }, {} as GeneTypeValue);
};

const geneTypesEqual = (a: GeneTypeValue, b: GeneTypeValue) => GENE_TYPE_KEYS.every(key => a[key] === b[key]);

/**
 * Parses site/data/downloads/tags/{oncogene,tsg}.tsv into flags per gene.
 * Columns: gene, score, tier, sop_published_rule_met, expression_only, borderline
 */
export const parseRoleFlagsTsv = (text: string): Map<string, RoleFlags> => {
  const [headerLine, ...lines] = text.split(/\r?\n/).filter(line => line.trim() !== '');
  const headers = headerLine.split('\t');
  const column = (name: string) => {
    const index = headers.indexOf(name);
    if (index < 0) {
      throw new Error(`Missing column "${name}" in tag TSV`);
    }
    return index;
  };
  const geneIndex = column('gene');
  const sopIndex = column('sop_published_rule_met');
  const expressionIndex = column('expression_only');
  const borderlineIndex = column('borderline');

  const flags = new Map<string, RoleFlags>();
  for (const line of lines) {
    const cells = line.split('\t');
    flags.set(cells[geneIndex], {
      sopPublishedRuleMet: cells[sopIndex] === 'yes',
      expressionOnly: cells[expressionIndex] === 'yes',
      borderline: cells[borderlineIndex] === 'yes',
    });
  }
  return flags;
};

const getRoleCall = (record: SiteGeneRecord, tag: 'oncogene' | 'tsg', flags: RoleFlags | undefined): OncoTaggerRoleCall | undefined => {
  const siteTag = record.tags?.find(t => t.tag === tag);
  if (!siteTag?.called) {
    return undefined;
  }
  return {
    score: siteTag.score,
    tier: siteTag.tier ?? '',
    // A called gene missing from the TSV has no flags raised
    expressionOnly: flags?.expressionOnly ?? false,
    borderline: flags?.borderline ?? false,
    sopPublishedRuleMet: flags?.sopPublishedRuleMet ?? true,
  };
};

export type BuildGeneSuggestionsArgs = {
  record: SiteGeneRecord;
  current: CurrentGeneFields;
  oncogeneFlags?: RoleFlags;
  tsgFlags?: RoleFlags;
  tagsSource?: string;
  // Fields a curator already accepted / rejected for this batch (from the tracking log)
  reviewedFields?: Set<OncoTaggerField>;
};

export const buildGeneSuggestions = ({
  record,
  current,
  oncogeneFlags,
  tsgFlags,
  tagsSource,
  reviewedFields = new Set(),
}: BuildGeneSuggestionsArgs): { fields: OncoTaggerSuggestionFields; results: UploadFieldResult[] } => {
  const fields: OncoTaggerSuggestionFields = {};
  const results: UploadFieldResult[] = [];
  const skip = (field: OncoTaggerField, skipReason: UploadSkipReason) => results.push({ field, suggested: false, skipReason });

  const textSources: [OncoTaggerField.SUMMARY | OncoTaggerField.BACKGROUND, string | null | undefined][] = [
    [OncoTaggerField.SUMMARY, record.gene_summary?.oneline],
    [OncoTaggerField.BACKGROUND, record.gene_summary?.background],
  ];
  for (const [field, text] of textSources) {
    const suggested = (text ?? '').trim();
    const currentValue = current[field] ?? '';
    if (!suggested) {
      skip(field, UploadSkipReason.NO_DATA);
    } else if (reviewedFields.has(field)) {
      skip(field, UploadSkipReason.ALREADY_REVIEWED);
    } else if (normalizeWhitespace(suggested) === normalizeWhitespace(currentValue)) {
      skip(field, UploadSkipReason.IDENTICAL);
    } else if (normalizeWhitespace(currentValue) !== '') {
      // Never suggest replacing existing text, only fill empty fields (always the case for genes not in the platform yet)
      skip(field, UploadSkipReason.HAS_TEXT);
    } else {
      fields[field] = {
        suggested,
        valueAtUpload: currentValue,
        ...(record.gene_summary?.source ? { source: record.gene_summary.source } : {}),
      };
      results.push({ field, suggested: true });
    }
  }

  const geneTypeField = OncoTaggerField.GENE_TYPE;
  const oncogene = getRoleCall(record, 'oncogene', oncogeneFlags);
  const tsg = getRoleCall(record, 'tsg', tsgFlags);
  const currentType = normalizeUploadGeneType(current.type);
  if (!oncogene && !tsg) {
    skip(geneTypeField, UploadSkipReason.NO_CALL);
  } else {
    const suggested = normalizeUploadGeneType({ ocg: !!oncogene, tsg: !!tsg });
    if (reviewedFields.has(geneTypeField)) {
      skip(geneTypeField, UploadSkipReason.ALREADY_REVIEWED);
    } else if (geneTypesEqual(suggested, currentType)) {
      skip(geneTypeField, UploadSkipReason.IDENTICAL);
    } else {
      const callDetails: OncoTaggerGeneTypeCallDetails = {};
      if (oncogene) callDetails.oncogene = oncogene;
      if (tsg) callDetails.tsg = tsg;
      fields[geneTypeField] = {
        suggested,
        valueAtUpload: currentType,
        callDetails,
        ...(tagsSource ? { source: tagsSource } : {}),
      };
      results.push({ field: geneTypeField, suggested: true });
    }
  }

  return { fields, results };
};
