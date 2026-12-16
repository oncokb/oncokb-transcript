import { mock, mockReset } from 'jest-mock-extended';
import { FirebaseRepository } from 'app/stores/firebase/firebase-repository';
import { AuthStore } from 'app/stores';
import { FirebaseMetaService } from './firebase-meta-service';
import { FirebaseHistoryService } from './firebase-history-service';
import { FirebaseOncoTaggerService, OncoTaggerConflictError, OncoTaggerDecisionContext } from './firebase-oncotagger-service';
import { Gene, HistoryOperationType, Review } from 'app/shared/model/firebase/firebase.model';
import { ONCOTAGGER_EDITOR_NAME, OncoTaggerField, OncoTaggerOutcome } from 'app/shared/model/firebase/oncotagger.model';
import { textToTipTapDocWithReferences } from 'app/shared/rich-text-editor/utils';
import { normalizeGeneTypeValue } from 'app/shared/util/firebase/oncotagger-utils';
import { GENE_TYPE } from 'app/config/constants/firebase';

describe('FirebaseOncoTaggerService', () => {
  const CURATOR = 'Test User';
  const DEFAULT_DATE = new Date('2026-01-01');
  const HUGO = 'BRAF';
  const mockFirebaseRepository = mock<FirebaseRepository>();
  const mockAuthStore = mock<AuthStore>();
  let service: FirebaseOncoTaggerService;
  let arrayKeys: string[];

  const buildGene = (): Gene => {
    const gene = new Gene(HUGO);
    gene.summary = 'old summary';
    gene.summary_uuid = 'summary-uuid';
    gene.background = 'old background';
    gene.background_uuid = 'background-uuid';
    gene.type.ocg = GENE_TYPE.ONCOGENE;
    gene.type.ocg_uuid = 'ocg-uuid';
    gene.type.tsg_uuid = 'tsg-uuid';
    gene.type.neither_uuid = 'neither-uuid';
    gene.type.insufficient_evidence_uuid = 'ie-uuid';
    return gene;
  };

  const buildContext = (overrides: Partial<OncoTaggerDecisionContext> = {}): OncoTaggerDecisionContext => ({
    hugoSymbol: HUGO,
    gene: buildGene(),
    metaReview: null,
    suggestions: {
      batchId: 'batch-1',
      modelVersion: 'v1',
      fields: {
        summary: { suggested: 'new summary', valueAtUpload: 'old summary', source: 'gene summaries v9e' },
        background: { suggested: 'new background' },
        type: {
          suggested: { ocg: 'Oncogene', tsg: 'Tumor Suppressor' },
          source: 'tags_site_v26m_final_1203',
          callDetails: {
            oncogene: { score: 0.62, tier: 'T2', expressionOnly: true, borderline: false, sopPublishedRuleMet: false },
            tsg: { score: 0.91, tier: 'T1', expressionOnly: false, borderline: false, sopPublishedRuleMet: true },
          },
        },
      },
    },
    ...overrides,
  });

  beforeEach(() => {
    mockReset(mockFirebaseRepository);
    mockReset(mockAuthStore);
    jest.useFakeTimers().setSystemTime(DEFAULT_DATE);
    Object.defineProperty(mockAuthStore, 'fullName', { get: () => CURATOR, configurable: true });

    arrayKeys = [];
    mockFirebaseRepository.getArrayKey.mockImplementation(() => {
      const key = `key-${arrayKeys.length}`;
      arrayKeys.push(key);
      return key;
    });

    // Use the real meta and history services since they only build update objects
    const metaService = new FirebaseMetaService(mockFirebaseRepository, mockAuthStore);
    const historyService = new FirebaseHistoryService(mockFirebaseRepository);
    service = new FirebaseOncoTaggerService(mockFirebaseRepository, mockAuthStore, metaService, historyService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const getTrackingEvent = (updateObject: Record<string, any>) => {
    const trackingKey = Object.keys(updateObject).find(key => key.startsWith(`OncoTagger_Tracking/${HUGO}/`));
    return trackingKey ? updateObject[trackingKey] : undefined;
  };

  const getHistory = (updateObject: Record<string, any>) => {
    const historyKey = Object.keys(updateObject).find(key => key.startsWith(`History/${HUGO}/api/`));
    return historyKey ? updateObject[historyKey] : undefined;
  };

  describe('text fields', () => {
    it('accepts an unmodified suggestion, records history as OncoTagger and tracks it as accepted', () => {
      const updateObject = service.getAcceptUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.SUMMARY,
        finalValue: 'new summary',
        expectedCurrentValue: 'old summary',
      });

      expect(updateObject[`Genes/${HUGO}/summary`]).toEqual('new summary');
      expect(updateObject[`Genes/${HUGO}/summary_json`]).toEqual(textToTipTapDocWithReferences('new summary'));
      expect(updateObject[`Genes/${HUGO}/summary_review`]).toEqual(new Review(ONCOTAGGER_EDITOR_NAME));
      expect(updateObject[`Genes/${HUGO}/summary_uuid`]).toEqual('summary-uuid');
      expect(updateObject[`Meta/${HUGO}/lastModifiedBy`]).toEqual(CURATOR);

      // Other suggestions remain, so only this field is removed
      expect(updateObject[`OncoTagger/${HUGO}/fields/summary`]).toBeNull();
      expect(updateObject).not.toHaveProperty(`OncoTagger/${HUGO}`);
      expect(updateObject).not.toHaveProperty(`OncoTagger_Index/${HUGO}`);
      expect(updateObject).not.toHaveProperty(`Meta/${HUGO}/oncoTagger`);

      const history = getHistory(updateObject);
      expect(history.admin).toEqual(CURATOR);
      expect(history.records).toEqual([
        {
          lastEditBy: ONCOTAGGER_EDITOR_NAME,
          location: 'Summary',
          operation: HistoryOperationType.UPDATE,
          uuids: 'summary-uuid',
          info: { fields: ['Summary'] },
          old: 'old summary',
          new: 'new summary',
        },
      ]);

      expect(getTrackingEvent(updateObject)).toEqual({
        batchId: 'batch-1',
        modelVersion: 'v1',
        source: 'gene summaries v9e',
        field: OncoTaggerField.SUMMARY,
        isTextField: true,
        outcome: OncoTaggerOutcome.ACCEPTED,
        suggestedValue: 'new summary',
        finalValue: 'new summary',
        valueAtUpload: 'old summary',
        valueAtDecision: 'old summary',
        reviewer: CURATOR,
        timestamp: DEFAULT_DATE.getTime(),
      });
    });

    it('treats whitespace only differences as unmodified', () => {
      const updateObject = service.getAcceptUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.SUMMARY,
        finalValue: '  new   summary\n',
        expectedCurrentValue: 'old summary',
      });
      expect(getTrackingEvent(updateObject).outcome).toEqual(OncoTaggerOutcome.ACCEPTED);
      expect(updateObject[`Genes/${HUGO}/summary`]).toEqual('new   summary');
    });

    it('tracks an edited suggestion as accepted_modified with both texts', () => {
      const updateObject = service.getAcceptUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.BACKGROUND,
        finalValue: 'curator edited background',
        expectedCurrentValue: 'old background',
      });
      const event = getTrackingEvent(updateObject);
      expect(event.outcome).toEqual(OncoTaggerOutcome.ACCEPTED_MODIFIED);
      expect(event.suggestedValue).toEqual('new background');
      expect(event.finalValue).toEqual('curator edited background');
      expect(event.valueAtUpload).toBeNull();
      expect(updateObject[`Genes/${HUGO}/background`]).toEqual('curator edited background');
      expect(getHistory(updateObject).records[0].lastEditBy).toEqual(ONCOTAGGER_EDITOR_NAME);
    });

    it('rejects without touching the gene', () => {
      const updateObject = service.getRejectUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.SUMMARY,
        expectedCurrentValue: 'old summary',
      });
      expect(Object.keys(updateObject).some(key => key.startsWith('Genes/'))).toBe(false);
      expect(getHistory(updateObject)).toBeUndefined();
      const event = getTrackingEvent(updateObject);
      expect(event.outcome).toEqual(OncoTaggerOutcome.REJECTED);
      expect(event.finalValue).toEqual('old summary');
    });
  });

  describe('gene type', () => {
    it('accepts the suggestion and only writes the keys that changed', () => {
      const updateObject = service.getAcceptUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.GENE_TYPE,
        finalValue: normalizeGeneTypeValue({ ocg: 'Oncogene', tsg: 'Tumor Suppressor' }),
        expectedCurrentValue: normalizeGeneTypeValue({ ocg: 'Oncogene' }),
      });

      expect(updateObject[`Genes/${HUGO}/type/tsg`]).toEqual('Tumor Suppressor');
      expect(updateObject[`Genes/${HUGO}/type/tsg_review`]).toEqual(new Review(ONCOTAGGER_EDITOR_NAME));
      expect(updateObject).not.toHaveProperty(`Genes/${HUGO}/type/ocg`);

      expect(getHistory(updateObject).records).toEqual([
        {
          lastEditBy: ONCOTAGGER_EDITOR_NAME,
          location: 'Gene Type, Tumor Suppressor',
          operation: HistoryOperationType.UPDATE,
          uuids: 'tsg-uuid',
          info: { fields: ['Gene Type', 'Tumor Suppressor'] },
          old: '',
          new: 'Tumor Suppressor',
        },
      ]);
      const event = getTrackingEvent(updateObject);
      expect(event.outcome).toEqual(OncoTaggerOutcome.ACCEPTED);
      expect(event.isTextField).toBe(false);
      expect(event).not.toHaveProperty('curatorValue');
      expect(event.source).toEqual('tags_site_v26m_final_1203');
      expect(event.callDetails).toEqual({
        oncogene: { score: 0.62, tier: 'T2', expressionOnly: true, borderline: false, sopPublishedRuleMet: false },
        tsg: { score: 0.91, tier: 'T1', expressionOnly: false, borderline: false, sopPublishedRuleMet: true },
      });
    });

    it('records a changed gene type as a rejection with the curator value and attributes history to the curator', () => {
      const curatorValue = normalizeGeneTypeValue({ neither: 'Neither' });
      const updateObject = service.getAcceptUpdateObject(buildContext(), {
        hugoSymbol: HUGO,
        field: OncoTaggerField.GENE_TYPE,
        finalValue: curatorValue,
        expectedCurrentValue: normalizeGeneTypeValue({ ocg: 'Oncogene' }),
      });

      expect(updateObject[`Genes/${HUGO}/type/ocg`]).toEqual('');
      expect(updateObject[`Genes/${HUGO}/type/neither`]).toEqual('Neither');
      expect(getHistory(updateObject).records.map(record => record.lastEditBy)).toEqual([CURATOR, CURATOR]);

      const event = getTrackingEvent(updateObject);
      expect(event.outcome).toEqual(OncoTaggerOutcome.REJECTED);
      expect(event.curatorValue).toEqual(curatorValue);
      expect(event.finalValue).toEqual(curatorValue);
      expect(event.suggestedValue).toEqual(normalizeGeneTypeValue({ ocg: 'Oncogene', tsg: 'Tumor Suppressor' }));
    });
  });

  it('removes the gene entry and the meta flag when the last suggestion is handled', () => {
    const context = buildContext({ suggestions: { fields: { summary: { suggested: 'new summary' } } } });
    const updateObject = service.getRejectUpdateObject(context, {
      hugoSymbol: HUGO,
      field: OncoTaggerField.SUMMARY,
      expectedCurrentValue: 'old summary',
    });
    expect(updateObject[`OncoTagger/${HUGO}`]).toBeNull();
    expect(updateObject[`OncoTagger_Index/${HUGO}`]).toBeNull();
    expect(updateObject[`Meta/${HUGO}/oncoTagger`]).toBeNull();
    expect(updateObject).not.toHaveProperty(`OncoTagger/${HUGO}/fields/summary`);
    expect(getTrackingEvent(updateObject).batchId).toBeNull();
  });

  describe('conflicts', () => {
    it('throws when the suggestion was already handled', () => {
      const context = buildContext({ suggestions: { fields: {} } });
      expect(() =>
        service.getRejectUpdateObject(context, { hugoSymbol: HUGO, field: OncoTaggerField.SUMMARY, expectedCurrentValue: 'old summary' }),
      ).toThrow(OncoTaggerConflictError);
    });

    it('throws when the gene value changed since the curator loaded it', () => {
      expect(() =>
        service.getAcceptUpdateObject(buildContext(), {
          hugoSymbol: HUGO,
          field: OncoTaggerField.SUMMARY,
          finalValue: 'new summary',
          expectedCurrentValue: 'something else',
        }),
      ).toThrow(OncoTaggerConflictError);
    });

    it('throws when the field has a pending regular review', () => {
      const context = buildContext({ metaReview: { currentReviewer: '', 'tsg-uuid': true } });
      expect(() =>
        service.getAcceptUpdateObject(context, {
          hugoSymbol: HUGO,
          field: OncoTaggerField.GENE_TYPE,
          finalValue: normalizeGeneTypeValue({ ocg: 'Oncogene', tsg: 'Tumor Suppressor' }),
          expectedCurrentValue: normalizeGeneTypeValue({ ocg: 'Oncogene' }),
        }),
      ).toThrow(OncoTaggerConflictError);
    });
  });

  it('acceptSuggestion loads the latest data and commits a single update', async () => {
    const context = buildContext();
    const snapshots: Record<string, unknown> = {
      [`Genes/${HUGO}`]: context.gene,
      [`Meta/${HUGO}/review`]: null,
      [`OncoTagger/${HUGO}`]: context.suggestions,
    };
    mockFirebaseRepository.get.mockImplementation(path => Promise.resolve({ val: () => snapshots[path] } as any));

    await service.acceptSuggestion({
      hugoSymbol: HUGO,
      field: OncoTaggerField.SUMMARY,
      finalValue: 'new summary',
      expectedCurrentValue: 'old summary',
    });

    expect(mockFirebaseRepository.update).toHaveBeenCalledTimes(1);
    expect(mockFirebaseRepository.update.mock.calls[0][0]).toEqual('/');
    expect(mockFirebaseRepository.update.mock.calls[0][1][`Genes/${HUGO}/summary`]).toEqual('new summary');
  });
});
