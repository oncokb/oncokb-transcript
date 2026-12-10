import { AlterationTypeEnum } from 'app/shared/api/generated/curation';
import { Alteration, Mutation, Review } from 'app/shared/model/firebase/firebase.model';
import {
  AlterationData,
  convertToAtypicalAlteration,
  getAtypicalMutationErrors,
  getAtypicalMutationWarning,
  getUndecidedAtypicalCandidates,
} from './alteration-utils';

function createAlterationData(alteration: string, overrides: Partial<AlterationData> = {}): AlterationData {
  return {
    type: AlterationTypeEnum.Unknown,
    alteration,
    name: alteration,
    consequence: '',
    comment: '',
    excluding: [],
    ...overrides,
  };
}

describe('getAtypicalMutationErrors', () => {
  it.each(['vIII', 'p.V600E', 'vIII/V7', 'Oncogenic Mutations'])('should allow %s', alteration => {
    expect(getAtypicalMutationErrors([createAlterationData(alteration)])).toEqual([]);
  });

  it('should allow a separate name, exclusions and a comment', () => {
    const alterationData = createAlterationData('Exon2', {
      name: 'Exon 2 Deletions',
      excluding: [createAlterationData('V7')],
      comment: 'note',
    });
    expect(getAtypicalMutationErrors([alterationData])).toEqual([]);
  });

  it('should only allow one alteration', () => {
    expect(getAtypicalMutationErrors([createAlterationData('vIII'), createAlterationData('V7')])).toEqual([
      'An atypical mutation can only have one alteration',
    ]);
    expect(getAtypicalMutationErrors([])).toEqual(['An atypical mutation can only have one alteration']);
  });
});

describe('getUndecidedAtypicalCandidates', () => {
  const candidate = createAlterationData('vIII', { atypicalCandidate: true });
  const proteinChange = createAlterationData('V600E', { type: AlterationTypeEnum.ProteinChange, atypicalCandidate: false });

  it('should require a decision on a candidate that is not flagged', () => {
    expect(getUndecidedAtypicalCandidates([candidate], false)).toEqual([candidate]);
  });

  it('should not require a decision once the mutation is atypical', () => {
    expect(getUndecidedAtypicalCandidates([candidate], true)).toEqual([]);
  });

  it('should not require a decision once the curator confirms it is not atypical', () => {
    expect(getUndecidedAtypicalCandidates([{ ...candidate, notAtypicalConfirmed: true }], false)).toEqual([]);
  });

  it('should still require a decision when the flag is set on a mutation with more than one alteration', () => {
    expect(getUndecidedAtypicalCandidates([candidate, proteinChange], true)).toEqual([candidate]);
  });

  it('should not treat alterations loaded from firebase as candidates', () => {
    expect(getUndecidedAtypicalCandidates([createAlterationData('vIII')], false)).toEqual([]);
  });
});

describe('convertToAtypicalAlteration', () => {
  it('should remove the protein change the parser derived from an atypical name and set the type and consequence to any', () => {
    const alteration = new Alteration();
    alteration.alteration = 'V7';
    alteration.proteinChange = 'V7';
    alteration.proteinStart = 7;
    alteration.proteinEnd = 7;
    alteration.refResidues = 'V';
    alteration.type = AlterationTypeEnum.ProteinChange;
    alteration.consequence = 'Missense Variant';

    const cleared = convertToAtypicalAlteration(alteration);

    expect(cleared.alteration).toEqual('V7');
    expect(cleared.proteinChange).toEqual('');
    expect(cleared.proteinStart).toBeUndefined();
    expect(cleared.proteinEnd).toBeUndefined();
    expect(cleared.refResidues).toEqual('');
    expect(cleared.varResidues).toEqual('');
    expect(cleared.type).toEqual(AlterationTypeEnum.Any);
    expect(cleared.consequence).toEqual('Any');
  });
});

describe('getAtypicalMutationWarning', () => {
  function createMutation(name: string, overrides: Partial<Mutation> = {}): Mutation {
    return { ...new Mutation(name), name_review: new Review('curator'), ...overrides };
  }

  it('should warn that a new atypical mutation should not be renamed once reviewed', () => {
    expect(getAtypicalMutationWarning(null, [createAlterationData('vIII')], true)).toEqual(
      'After review, vIII should not be renamed unless it is unlocked',
    );
  });

  it('should warn when a reviewed mutation is renamed as it becomes atypical', () => {
    expect(
      getAtypicalMutationWarning(createMutation('V200_G300del [Exon 2 Deletions]'), [createAlterationData('Exon 2 Deletions')], true),
    ).toEqual(
      'V200_G300del [Exon 2 Deletions] will be renamed to Exon 2 Deletions. After review, its name should not be changed unless it is unlocked',
    );
  });

  it('should not mention a rename when a reviewed mutation keeps its name as it becomes atypical', () => {
    expect(getAtypicalMutationWarning(createMutation('V7'), [createAlterationData('V7')], true)).toEqual(
      'After review, V7 should not be renamed unless it is unlocked',
    );
  });

  it('should not mention the old name of a mutation that has never been reviewed', () => {
    const mutation = createMutation('V200_G300del', { name_review: new Review('curator', undefined, true) });
    expect(getAtypicalMutationWarning(mutation, [createAlterationData('Exon 2 Deletions')], true)).toEqual(
      'After review, Exon 2 Deletions should not be renamed unless it is unlocked',
    );
  });

  it('should not warn when nothing about an atypical mutation changes', () => {
    const mutation = createMutation('vIII', { atypical: true });
    expect(getAtypicalMutationWarning(mutation, [createAlterationData('vIII')], true)).toBeUndefined();
    expect(getAtypicalMutationWarning(null, [createAlterationData('V600E')], false)).toBeUndefined();
  });
});
