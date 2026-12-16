import { GENE_TYPE } from 'app/config/constants/firebase';
import { GENE_TYPE_KEYS, OncoTaggerField } from 'app/shared/model/firebase/oncotagger.model';
import { GENE_TYPE_KEY_TO_LABEL } from './oncotagger-utils';
import {
  SiteGeneRecord,
  UPLOAD_GENE_TYPE_LABELS,
  UploadSkipReason,
  buildGeneSuggestions,
  meetsMinTriageLevel,
  normalizeUploadGeneType,
  parseRoleFlagsTsv,
} from './oncotagger-upload-builder';

const record = (overrides: Partial<SiteGeneRecord> = {}): SiteGeneRecord => ({
  gene: 'SMAD4',
  gene_summary: {
    oneline: 'SMAD4, a TGF-β pathway regulator, is altered in pancreatic cancer.',
    background: 'SMAD4 is the common-partner SMAD (PMID: 123).',
    source: 'gene summaries v9e',
  },
  tags: [
    { tag: 'oncogene', called: false, score: 0.24, tier: 'T3' },
    { tag: 'tsg', called: true, score: 0.9675, tier: 'T1' },
  ],
  ...overrides,
});

describe('oncotagger-upload-builder', () => {
  it('uses the same gene type labels as the app', () => {
    GENE_TYPE_KEYS.forEach(key => expect(UPLOAD_GENE_TYPE_LABELS[key]).toEqual(GENE_TYPE_KEY_TO_LABEL[key]));
    expect(normalizeUploadGeneType({ tsg: true })).toEqual({
      ocg: '',
      tsg: GENE_TYPE.TUMOR_SUPPRESSOR,
      neither: '',
      insufficient_evidence: '',
    });
  });

  it('parses role flags from the tag TSV', () => {
    const flags = parseRoleFlagsTsv(
      'gene\tscore\ttier\tsop_published_rule_met\texpression_only\tborderline\nFGFR1\t1.0\tT1\tyes\tno\tno\nABC\t0.6\tT2\tno\tyes\tyes\n',
    );
    expect(flags.get('FGFR1')).toEqual({ sopPublishedRuleMet: true, expressionOnly: false, borderline: false });
    expect(flags.get('ABC')).toEqual({ sopPublishedRuleMet: false, expressionOnly: true, borderline: true });
  });

  it('suggests empty text fields and a gene type that differs from the current one', () => {
    const { fields, results } = buildGeneSuggestions({
      record: record(),
      current: { summary: '  ', background: '', type: { ocg: 'Oncogene' } },
      tsgFlags: { sopPublishedRuleMet: true, expressionOnly: false, borderline: true },
      tagsSource: 'tags_site_v26m_final_1203',
    });

    expect(results.every(result => result.suggested)).toBe(true);
    expect(fields.summary).toEqual({
      suggested: 'SMAD4, a TGF-β pathway regulator, is altered in pancreatic cancer.',
      valueAtUpload: '  ',
      source: 'gene summaries v9e',
    });
    expect(fields.background?.valueAtUpload).toEqual('');
    expect(fields.type).toEqual({
      suggested: { ocg: '', tsg: 'Tumor Suppressor', neither: '', insufficient_evidence: '' },
      valueAtUpload: { ocg: 'Oncogene', tsg: '', neither: '', insufficient_evidence: '' },
      callDetails: { tsg: { score: 0.9675, tier: 'T1', sopPublishedRuleMet: true, expressionOnly: false, borderline: true } },
      source: 'tags_site_v26m_final_1203',
    });
  });

  it('does not suggest text for fields that already have text, but still suggests a differing gene type', () => {
    const { fields, results } = buildGeneSuggestions({
      record: record(),
      current: { summary: 'Curated summary', background: 'Curated background', type: { ocg: 'Oncogene' } },
    });
    expect(fields.summary).toBeUndefined();
    expect(fields.background).toBeUndefined();
    expect(fields.type).toBeDefined();
    expect(results.map(result => [result.field, result.skipReason])).toEqual([
      [OncoTaggerField.SUMMARY, UploadSkipReason.HAS_TEXT],
      [OncoTaggerField.BACKGROUND, UploadSkipReason.HAS_TEXT],
      [OncoTaggerField.GENE_TYPE, undefined],
    ]);
  });

  it('suggests every field for a gene that is not in the platform yet', () => {
    const { fields } = buildGeneSuggestions({ record: record(), current: {} });
    expect(Object.keys(fields).sort()).toEqual(['background', 'summary', 'type']);
  });

  it('suggests both roles when oncogene and tumor suppressor are called', () => {
    const { fields } = buildGeneSuggestions({
      record: record({
        tags: [
          { tag: 'oncogene', called: true, score: 0.96, tier: 'T1' },
          { tag: 'tsg', called: true, score: 0.87, tier: 'T2' },
        ],
      }),
      current: {},
    });
    expect(fields.type?.suggested).toEqual({ ocg: 'Oncogene', tsg: 'Tumor Suppressor', neither: '', insufficient_evidence: '' });
    expect(Object.keys(fields.type?.callDetails ?? {})).toEqual(['oncogene', 'tsg']);
  });

  it('skips gene type when neither role is called', () => {
    const { fields, results } = buildGeneSuggestions({
      record: record({ tags: [{ tag: 'oncogene', called: false, score: 0.3, tier: 'T3' }] }),
      current: {},
    });
    expect(fields.type).toBeUndefined();
    expect(results.find(result => result.field === OncoTaggerField.GENE_TYPE)?.skipReason).toEqual(UploadSkipReason.NO_CALL);
  });

  it('skips identical values, missing data and fields already reviewed for the batch', () => {
    const { fields, results } = buildGeneSuggestions({
      record: record({ gene_summary: { oneline: 'SMAD4  summary\n', background: null } }),
      current: { summary: 'SMAD4 summary', type: { tsg: 'Tumor Suppressor' } },
      reviewedFields: new Set([OncoTaggerField.GENE_TYPE]),
    });
    expect(fields).toEqual({});
    expect(results.map(result => [result.field, result.skipReason])).toEqual([
      [OncoTaggerField.SUMMARY, UploadSkipReason.IDENTICAL],
      [OncoTaggerField.BACKGROUND, UploadSkipReason.NO_DATA],
      [OncoTaggerField.GENE_TYPE, UploadSkipReason.ALREADY_REVIEWED],
    ]);
  });

  it('filters genes by minimum triage level', () => {
    const withLevel = (level: string | null) => record({ triage: { level } });
    expect(meetsMinTriageLevel(withLevel('I'), 'II')).toBe(true);
    expect(meetsMinTriageLevel(withLevel('II'), 'II')).toBe(true);
    expect(meetsMinTriageLevel(withLevel('III'), 'II')).toBe(false);
    expect(meetsMinTriageLevel(withLevel('IIIc'), 'III')).toBe(false);
    expect(meetsMinTriageLevel(withLevel('IIIc'), 'IIIc')).toBe(true);
    expect(meetsMinTriageLevel(withLevel(null), 'IV')).toBe(false);
    expect(meetsMinTriageLevel(record(), 'IV')).toBe(false);
  });
});
