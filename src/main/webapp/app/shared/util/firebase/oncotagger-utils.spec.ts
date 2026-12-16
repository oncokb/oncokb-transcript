import {
  applyGeneTypeSelection,
  areGeneTypeValuesEqual,
  areTextValuesEquivalent,
  geneNeedsOncoTaggerReview,
  getGeneTypeDisplayText,
  getPendingOncoTaggerFields,
  getRoleCallDescription,
  isWeakRoleCall,
  normalizeGeneTypeValue,
} from './oncotagger-utils';
import { Meta } from 'app/shared/model/firebase/firebase.model';
import { OncoTaggerField } from 'app/shared/model/firebase/oncotagger.model';

describe('oncotagger-utils', () => {
  it('normalizes gene type values from any truthy input', () => {
    expect(normalizeGeneTypeValue({ ocg: true as unknown as string, tsg: '' })).toEqual({
      ocg: 'Oncogene',
      tsg: '',
      neither: '',
      insufficient_evidence: '',
    });
    expect(normalizeGeneTypeValue(undefined)).toEqual({ ocg: '', tsg: '', neither: '', insufficient_evidence: '' });
  });

  it('compares gene types after normalizing', () => {
    expect(areGeneTypeValuesEqual({ ocg: 'Oncogene' }, normalizeGeneTypeValue({ ocg: 'Oncogene' }))).toBe(true);
    expect(areGeneTypeValuesEqual({ ocg: 'Oncogene' }, { tsg: 'Tumor Suppressor' })).toBe(false);
  });

  it('follows the curation page gene type selection rules', () => {
    const empty = normalizeGeneTypeValue({});
    const ocgAndTsg = applyGeneTypeSelection(applyGeneTypeSelection(empty, 'ocg', true), 'tsg', true);
    expect(getGeneTypeDisplayText(ocgAndTsg)).toEqual('Oncogene, Tumor Suppressor');
    expect(getGeneTypeDisplayText(applyGeneTypeSelection(ocgAndTsg, 'neither', true))).toEqual('Neither');
    expect(getGeneTypeDisplayText(applyGeneTypeSelection(ocgAndTsg, 'ocg', false))).toEqual('Tumor Suppressor');
    const insufficient = applyGeneTypeSelection(empty, 'insufficient_evidence', true);
    expect(getGeneTypeDisplayText(applyGeneTypeSelection(insufficient, 'ocg', true))).toEqual('Oncogene');
    expect(getGeneTypeDisplayText(empty)).toEqual('None');
  });

  it('ignores whitespace when comparing text', () => {
    expect(areTextValuesEquivalent(' a  b\nc ', 'a b c')).toBe(true);
    expect(areTextValuesEquivalent('a b', 'a c')).toBe(false);
  });

  it('lists pending fields in display order', () => {
    expect(getPendingOncoTaggerFields({ fields: { background: { suggested: 'b' }, type: { suggested: {} }, summary: undefined } })).toEqual(
      [OncoTaggerField.GENE_TYPE, OncoTaggerField.BACKGROUND],
    );
    expect(getPendingOncoTaggerFields(null)).toEqual([]);
  });

  it('reads the needs OncoTagger review flag from meta', () => {
    const meta = new Meta();
    expect(geneNeedsOncoTaggerReview(meta)).toBe(false);
    meta.oncoTagger = { pending: true };
    expect(geneNeedsOncoTaggerReview(meta)).toBe(true);
  });

  it('describes OncoTagger role calls and flags weak ones', () => {
    const strong = { score: 0.912, tier: 'T1', expressionOnly: false, borderline: false, sopPublishedRuleMet: true };
    expect(getRoleCallDescription(strong)).toEqual('T1 · Evidence Score: 91%');
    expect(isWeakRoleCall(strong)).toBe(false);
    const weak = { score: 0.62, tier: 'T2', expressionOnly: true, borderline: true, sopPublishedRuleMet: false };
    expect(getRoleCallDescription(weak)).toEqual(
      'T2 · Evidence Score: 62% · expression-only evidence · borderline · OncoKB SOP rule not met',
    );
    expect(isWeakRoleCall(weak)).toBe(true);
  });
});
