import { FIREBASE_KEY_TO_READABLE_FIELD, READABLE_FIELD } from 'app/config/constants/firebase';
import { Gene, History, HistoryOperationType, HistoryRecord, MetaReview, Review } from 'app/shared/model/firebase/firebase.model';
import {
  GeneTypeKey,
  GeneTypeValue,
  ONCOTAGGER_EDITOR_NAME,
  OncoTaggerField,
  OncoTaggerFieldValue,
  OncoTaggerGeneSuggestions,
  OncoTaggerOutcome,
  OncoTaggerTextField,
  OncoTaggerTrackingEvent,
  isOncoTaggerTextField,
} from 'app/shared/model/firebase/oncotagger.model';
import { textToTipTapDocWithReferences } from 'app/shared/rich-text-editor/utils';
import {
  areGeneTypeValuesEqual,
  areTextValuesEquivalent,
  getChangedGeneTypeKeys,
  getPendingOncoTaggerFields,
  normalizeGeneTypeValue,
} from 'app/shared/util/firebase/oncotagger-utils';
import { getFirebaseGenePath, getFirebaseMetaGenePath, getFirebasePath } from 'app/shared/util/firebase/firebase-utils';
import { generateUuid } from 'app/shared/util/utils';
import { AuthStore } from 'app/stores';
import { FirebaseRepository } from 'app/stores/firebase/firebase-repository';
import { FirebaseHistoryService } from './firebase-history-service';
import { FirebaseMetaService } from './firebase-meta-service';

/**
 * Thrown when a decision cannot be applied because the data changed since the curator loaded it.
 * The message is meant to be shown to the curator.
 */
export class OncoTaggerConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OncoTaggerConflictError';
  }
}

export type OncoTaggerDecisionContext = {
  hugoSymbol: string;
  gene: Gene;
  metaReview: MetaReview | null;
  suggestions: OncoTaggerGeneSuggestions;
};

type DecisionArgs<F extends OncoTaggerField> = {
  hugoSymbol: string;
  field: F;
  // The gene value the curator saw when they made the decision. Used to detect concurrent edits.
  expectedCurrentValue: OncoTaggerFieldValue<F>;
};

export type AcceptArgs<F extends OncoTaggerField> = DecisionArgs<F> & {
  // The value to save. For text fields this is the (possibly edited) suggestion.
  finalValue: OncoTaggerFieldValue<F>;
};

export type RejectArgs<F extends OncoTaggerField> = DecisionArgs<F>;

export class FirebaseOncoTaggerService {
  firebaseRepository: FirebaseRepository;
  authStore: AuthStore;
  firebaseMetaService: FirebaseMetaService;
  firebaseHistoryService: FirebaseHistoryService;

  constructor(
    firebaseRepository: FirebaseRepository,
    authStore: AuthStore,
    firebaseMetaService: FirebaseMetaService,
    firebaseHistoryService: FirebaseHistoryService,
  ) {
    this.firebaseRepository = firebaseRepository;
    this.authStore = authStore;
    this.firebaseMetaService = firebaseMetaService;
    this.firebaseHistoryService = firebaseHistoryService;
  }

  acceptSuggestion = async <F extends OncoTaggerField>(args: AcceptArgs<F>) => {
    const context = await this.loadDecisionContext(args.hugoSymbol);
    const updateObject = this.getAcceptUpdateObject(context, args);
    await this.firebaseRepository.update('/', updateObject);
  };

  rejectSuggestion = async <F extends OncoTaggerField>(args: RejectArgs<F>) => {
    const context = await this.loadDecisionContext(args.hugoSymbol);
    const updateObject = this.getRejectUpdateObject(context, args);
    await this.firebaseRepository.update('/', updateObject);
  };

  loadDecisionContext = async (hugoSymbol: string): Promise<OncoTaggerDecisionContext> => {
    const [geneSnapshot, metaReviewSnapshot, suggestionsSnapshot] = await Promise.all([
      this.firebaseRepository.get(getFirebaseGenePath(false, hugoSymbol)),
      this.firebaseRepository.get(`${getFirebaseMetaGenePath(false, hugoSymbol)}/review`),
      this.firebaseRepository.get(getFirebasePath('ONCOTAGGER_GENE', hugoSymbol)),
    ]);
    const gene = geneSnapshot.val() as Gene | null;
    if (!gene) {
      throw new OncoTaggerConflictError(`${hugoSymbol} does not exist in the curation platform.`);
    }
    return {
      hugoSymbol,
      gene,
      metaReview: metaReviewSnapshot.val() as MetaReview | null,
      suggestions: (suggestionsSnapshot.val() as OncoTaggerGeneSuggestions | null) ?? {},
    };
  };

  getAcceptUpdateObject = <F extends OncoTaggerField>(context: OncoTaggerDecisionContext, args: AcceptArgs<F>) => {
    this.validateDecision(context, args);
    if (isOncoTaggerTextField(args.field)) {
      return this.getTextAcceptUpdateObject(context, args as unknown as AcceptArgs<OncoTaggerTextField>);
    }
    return this.getGeneTypeAcceptUpdateObject(context, args as unknown as AcceptArgs<OncoTaggerField.GENE_TYPE>);
  };

  getRejectUpdateObject = <F extends OncoTaggerField>(context: OncoTaggerDecisionContext, args: RejectArgs<F>) => {
    this.validateDecision(context, args);
    const currentValue = this.getCurrentValue(context.gene, args.field);
    return {
      ...this.getSuggestionResolvedUpdateObject(context, args.field),
      ...this.getTrackingUpdateObject(context, args.field, OncoTaggerOutcome.REJECTED, currentValue, currentValue),
    };
  };

  private getTextAcceptUpdateObject = (context: OncoTaggerDecisionContext, args: AcceptArgs<OncoTaggerTextField>) => {
    const { hugoSymbol, gene } = context;
    const { field } = args;
    const finalValue = args.finalValue.trim();
    const currentValue = this.getCurrentValue(gene, field) as string;
    const suggested = context.suggestions.fields![field]!.suggested;
    const outcome = areTextValuesEquivalent(finalValue, suggested) ? OncoTaggerOutcome.ACCEPTED : OncoTaggerOutcome.ACCEPTED_MODIFIED;

    let updateObject: Record<string, unknown> = {
      ...this.getSuggestionResolvedUpdateObject(context, field),
      ...this.getTrackingUpdateObject(context, field, outcome, finalValue, currentValue),
    };

    if (finalValue !== currentValue) {
      const genePath = getFirebaseGenePath(false, hugoSymbol);
      const uuid: string = gene[`${field}_uuid`] || generateUuid();
      updateObject = {
        ...updateObject,
        [`${genePath}/${field}`]: finalValue,
        // The editor renders `_json` over the plain text, so it has to be rebuilt (same as the data import tool)
        [`${genePath}/${field}_json`]: textToTipTapDocWithReferences(finalValue),
        [`${genePath}/${field}_review`]: new Review(ONCOTAGGER_EDITOR_NAME),
        [`${genePath}/${field}_uuid`]: uuid,
        ...this.firebaseMetaService.getUpdateObject(hugoSymbol, false, {}),
        ...this.getHistoryUpdateObject(hugoSymbol, [
          this.buildHistoryRecord({
            lastEditBy: ONCOTAGGER_EDITOR_NAME,
            fields: [FIREBASE_KEY_TO_READABLE_FIELD[field]],
            uuid,
            oldValue: currentValue,
            newValue: finalValue,
          }),
        ]),
      };
    }

    return updateObject;
  };

  private getGeneTypeAcceptUpdateObject = (context: OncoTaggerDecisionContext, args: AcceptArgs<OncoTaggerField.GENE_TYPE>) => {
    const { hugoSymbol, gene } = context;
    const field = OncoTaggerField.GENE_TYPE;
    const finalValue = normalizeGeneTypeValue(args.finalValue);
    const currentValue = this.getCurrentValue(gene, field) as GeneTypeValue;
    const suggested = context.suggestions.fields![field]!.suggested;

    // A curator saving a gene type that differs from the suggestion counts as rejecting the suggestion,
    // but we still record what they chose.
    const acceptedAsIs = areGeneTypeValuesEqual(finalValue, suggested);
    const outcome = acceptedAsIs ? OncoTaggerOutcome.ACCEPTED : OncoTaggerOutcome.REJECTED;
    const lastEditBy = acceptedAsIs ? ONCOTAGGER_EDITOR_NAME : this.authStore.fullName;

    let updateObject: Record<string, unknown> = {
      ...this.getSuggestionResolvedUpdateObject(context, field),
      ...this.getTrackingUpdateObject(context, field, outcome, finalValue, currentValue, acceptedAsIs ? undefined : finalValue),
    };

    const changedKeys = getChangedGeneTypeKeys(currentValue, finalValue);
    if (changedKeys.length > 0) {
      const typePath = `${getFirebaseGenePath(false, hugoSymbol)}/type`;
      const historyRecords: HistoryRecord[] = [];
      for (const key of changedKeys) {
        const uuid: string = gene.type?.[`${key}_uuid`] || generateUuid();
        updateObject[`${typePath}/${key}`] = finalValue[key];
        updateObject[`${typePath}/${key}_review`] = new Review(lastEditBy);
        updateObject[`${typePath}/${key}_uuid`] = uuid;
        historyRecords.push(
          this.buildHistoryRecord({
            lastEditBy,
            fields: [READABLE_FIELD.GENE_TYPE, FIREBASE_KEY_TO_READABLE_FIELD[key]],
            uuid,
            oldValue: currentValue[key],
            newValue: finalValue[key],
          }),
        );
      }
      updateObject = {
        ...updateObject,
        ...this.firebaseMetaService.getUpdateObject(hugoSymbol, false, {}),
        ...this.getHistoryUpdateObject(hugoSymbol, historyRecords),
      };
    }

    return updateObject;
  };

  private validateDecision = <F extends OncoTaggerField>(context: OncoTaggerDecisionContext, args: DecisionArgs<F>) => {
    const { gene, metaReview, suggestions } = context;
    const { field, expectedCurrentValue } = args;

    if (!suggestions.fields?.[field]) {
      throw new OncoTaggerConflictError('This OncoTagger suggestion was already handled. Refresh the page to see the latest data.');
    }

    const currentValue = this.getCurrentValue(gene, field);
    const valueChanged = isOncoTaggerTextField(field)
      ? currentValue !== ((expectedCurrentValue as string) ?? '')
      : !areGeneTypeValuesEqual(currentValue as GeneTypeValue, expectedCurrentValue as GeneTypeValue);
    if (valueChanged) {
      throw new OncoTaggerConflictError('This field was changed by someone else. Refresh the page to see the latest data.');
    }

    if (this.getFieldUuids(gene, field).some(uuid => metaReview?.[uuid] === true)) {
      throw new OncoTaggerConflictError(
        'This field has unreviewed changes from a curator. Review those changes before handling the OncoTagger suggestion.',
      );
    }
  };

  getCurrentValue = (gene: Gene, field: OncoTaggerField): string | GeneTypeValue => {
    if (isOncoTaggerTextField(field)) {
      return gene[field] ?? '';
    }
    return normalizeGeneTypeValue(gene.type);
  };

  private getFieldUuids = (gene: Gene, field: OncoTaggerField): string[] => {
    if (isOncoTaggerTextField(field)) {
      return [gene[`${field}_uuid`]].filter(Boolean);
    }
    const keys: GeneTypeKey[] = ['ocg', 'tsg', 'neither', 'insufficient_evidence'];
    return keys.map(key => gene.type?.[`${key}_uuid`]).filter(Boolean);
  };

  /**
   * Removes the suggestion. When it was the last pending suggestion for the gene,
   * the whole entry, its index entry and the "needs OncoTagger review" flag in the meta collection are removed.
   */
  private getSuggestionResolvedUpdateObject = (context: OncoTaggerDecisionContext, field: OncoTaggerField) => {
    const { hugoSymbol, suggestions } = context;
    const suggestionsPath = getFirebasePath('ONCOTAGGER_GENE', hugoSymbol);
    const remaining = getPendingOncoTaggerFields(suggestions).filter(pendingField => pendingField !== field);
    if (remaining.length > 0) {
      return { [`${suggestionsPath}/fields/${field}`]: null };
    }
    return {
      [suggestionsPath]: null,
      [getFirebasePath('ONCOTAGGER_INDEX_GENE', hugoSymbol)]: null,
      [`${getFirebaseMetaGenePath(false, hugoSymbol)}/oncoTagger`]: null,
    };
  };

  private getTrackingUpdateObject = (
    context: OncoTaggerDecisionContext,
    field: OncoTaggerField,
    outcome: OncoTaggerOutcome,
    finalValue: string | GeneTypeValue,
    valueAtDecision: string | GeneTypeValue,
    curatorValue?: GeneTypeValue,
  ) => {
    const { hugoSymbol, suggestions } = context;
    const suggestion = suggestions.fields![field]!;
    const isTextField = isOncoTaggerTextField(field);
    const normalize = (value: unknown) => (isTextField ? (value as string) ?? '' : normalizeGeneTypeValue(value as GeneTypeValue));

    const event: OncoTaggerTrackingEvent = {
      batchId: suggestions.batchId ?? null,
      modelVersion: suggestions.modelVersion ?? null,
      source: suggestion.source ?? null,
      field,
      isTextField,
      outcome,
      suggestedValue: normalize(suggestion.suggested),
      finalValue,
      valueAtUpload: suggestion.valueAtUpload === undefined ? null : normalize(suggestion.valueAtUpload),
      valueAtDecision,
      reviewer: this.authStore.fullName,
      timestamp: new Date().getTime(),
    };
    if (curatorValue) {
      event.curatorValue = curatorValue;
    }
    if (field === OncoTaggerField.GENE_TYPE) {
      const callDetails = suggestions.fields?.[OncoTaggerField.GENE_TYPE]?.callDetails;
      if (callDetails) {
        event.callDetails = callDetails;
      }
    }

    const trackingPath = getFirebasePath('ONCOTAGGER_TRACKING_GENE', hugoSymbol);
    const key = this.firebaseRepository.getArrayKey(trackingPath);
    return { [`${trackingPath}/${key}`]: event };
  };

  private getHistoryUpdateObject = (hugoSymbol: string, records: HistoryRecord[]) => {
    const history = new History(this.authStore.fullName, records);
    return this.firebaseHistoryService.getUpdateObject(history, hugoSymbol, false);
  };

  private buildHistoryRecord = ({
    lastEditBy,
    fields,
    uuid,
    oldValue,
    newValue,
  }: {
    lastEditBy: string;
    fields: READABLE_FIELD[];
    uuid: string;
    oldValue: string;
    newValue: string;
  }): HistoryRecord => ({
    lastEditBy,
    location: fields.join(', '),
    operation: HistoryOperationType.UPDATE,
    uuids: uuid,
    info: { fields },
    old: oldValue,
    new: newValue,
  });
}
