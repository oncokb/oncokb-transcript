import React, { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import { RouteComponentProps, generatePath, useHistory } from 'react-router-dom';
import { Alert, Button, Col, Row } from 'reactstrap';
import { onValue, ref, Unsubscribe } from 'firebase/database';
import { componentInject } from 'app/shared/util/typed-inject';
import { IRootStore } from 'app/stores';
import { useMatchGeneEntity } from 'app/hooks/useMatchGeneEntity';
import { PAGE_ROUTE } from 'app/config/constants/constants';
import LoadingIndicator, { LoaderSize } from 'app/oncokb-commons/components/loadingIndicator/LoadingIndicator';
import { notifyError, notifySuccess } from 'app/oncokb-commons/components/util/NotificationUtils';
import { getFirebaseGenePath, getFirebaseMetaGenePath, getFirebasePath } from 'app/shared/util/firebase/firebase-utils';
import { GeneType, MetaReview } from 'app/shared/model/firebase/firebase.model';
import {
  GENE_TYPE_KEYS,
  GeneTypeValue,
  OncoTaggerField,
  OncoTaggerGeneSuggestions,
  OncoTaggerTextField,
  isOncoTaggerTextField,
} from 'app/shared/model/firebase/oncotagger.model';
import { getPendingOncoTaggerFields, normalizeGeneTypeValue, ONCOTAGGER_FIELD_TITLE } from 'app/shared/util/firebase/oncotagger-utils';
import { getSectionClassName } from 'app/shared/util/utils';
import GeneHeader from '../header/GeneHeader';
import { OncoTaggerGeneTypeSuggestionCard, OncoTaggerTextSuggestionCard } from './OncoTaggerSuggestionCards';

type GeneFields = {
  summary?: string;
  summary_uuid?: string;
  background?: string;
  background_uuid?: string;
  type?: GeneType;
};

interface IOncoTaggerReviewPageProps extends StoreProps, RouteComponentProps<{ hugoSymbol: string }> {}

const OncoTaggerReviewPage = (props: IOncoTaggerReviewPageProps) => {
  const history = useHistory();
  const hugoSymbolParam = decodeURIComponent(props.match.params.hugoSymbol ?? '');
  const { geneEntity, hugoSymbol, geneIsFound } = useMatchGeneEntity(hugoSymbolParam, props.searchGeneEntities, props.geneEntities ?? []);

  const firebaseGenePath = getFirebaseGenePath(false, hugoSymbol);
  const suggestionsPath = getFirebasePath('ONCOTAGGER_GENE', hugoSymbol);
  const metaReviewPath = `${getFirebaseMetaGenePath(false, hugoSymbol)}/review`;

  const [suggestions, setSuggestions] = useState<OncoTaggerGeneSuggestions | null>();
  const [geneFields, setGeneFields] = useState<GeneFields>({});
  const [metaReview, setMetaReview] = useState<MetaReview | null>(null);
  const hasAcceptedRef = useRef(false);

  useEffect(() => {
    if (!props.firebaseDb || !hugoSymbol || !props.firebaseInitSuccess) {
      return;
    }
    const db = props.firebaseDb;
    const geneFieldKeys: (keyof GeneFields)[] = ['summary', 'summary_uuid', 'background', 'background_uuid', 'type'];
    const callbacks: Unsubscribe[] = [
      onValue(ref(db, suggestionsPath), snapshot => setSuggestions(snapshot.val())),
      onValue(ref(db, metaReviewPath), snapshot => setMetaReview(snapshot.val())),
      ...geneFieldKeys.map(key =>
        onValue(ref(db, `${firebaseGenePath}/${key}`), snapshot =>
          setGeneFields(prev => ({ ...prev, [key]: snapshot.val() ?? undefined })),
        ),
      ),
    ];
    return () => callbacks.forEach(callback => callback?.());
  }, [props.firebaseDb, props.firebaseInitSuccess, hugoSymbol]);

  useEffect(() => {
    // Accepted changes are pushed to staging when the curator leaves, same as the regular review page
    const saveIfNeeded = () => {
      if (hasAcceptedRef.current && hugoSymbol) {
        hasAcceptedRef.current = false;
        props.firebaseGeneService?.saveGene(hugoSymbol);
      }
    };
    window.addEventListener('beforeunload', saveIfNeeded);
    return () => {
      window.removeEventListener('beforeunload', saveIfNeeded);
      saveIfNeeded();
    };
  }, [hugoSymbol]);

  const pendingFields = useMemo(() => getPendingOncoTaggerFields(suggestions), [suggestions]);

  const currentGeneType: GeneTypeValue = useMemo(() => normalizeGeneTypeValue(geneFields.type), [geneFields.type]);

  const hasPendingReview = (field: OncoTaggerField) => {
    const uuids = isOncoTaggerTextField(field)
      ? [geneFields[`${field}_uuid`]]
      : GENE_TYPE_KEYS.map(key => geneFields.type?.[`${key}_uuid`]);
    return uuids.some(uuid => !!uuid && metaReview?.[uuid] === true);
  };

  const curationPageLink = hugoSymbol ? generatePath(PAGE_ROUTE.CURATION_GENE_SOMATIC, { hugoSymbol }) : PAGE_ROUTE.CURATION_SOMATIC;

  const handleDecision = async (decision: () => Promise<void>, successMessage: string) => {
    try {
      await decision();
      notifySuccess(successMessage);
      return true;
    } catch (error) {
      notifyError(error);
      return false;
    }
  };

  const getCurrentValue = (field: OncoTaggerField) => (isOncoTaggerTextField(field) ? geneFields[field] ?? '' : currentGeneType);

  const accept = (field: OncoTaggerField) => (finalValue: string | GeneTypeValue) =>
    handleDecision(async () => {
      await props.firebaseOncoTaggerService!.acceptSuggestion({
        hugoSymbol: hugoSymbol!,
        field,
        finalValue,
        expectedCurrentValue: getCurrentValue(field),
      });
      hasAcceptedRef.current = true;
    }, `${ONCOTAGGER_FIELD_TITLE[field]} saved`);

  const reject = (field: OncoTaggerField) => () =>
    handleDecision(
      () =>
        props.firebaseOncoTaggerService!.rejectSuggestion({
          hugoSymbol: hugoSymbol!,
          field,
          expectedCurrentValue: getCurrentValue(field),
        }),
      `${ONCOTAGGER_FIELD_TITLE[field]} suggestion rejected`,
    );

  if (!geneIsFound) {
    return <div>the gene &quot;{hugoSymbolParam}&quot; was not found</div>;
  }

  if (!props.firebaseInitSuccess || !geneEntity || !hugoSymbol || suggestions === undefined) {
    return <LoadingIndicator key="oncotagger-review-page-loading" size={LoaderSize.LARGE} center isLoading />;
  }

  return (
    <div data-testid="oncotagger-review-page">
      <Row>
        <Col className="d-flex align-items-baseline">
          <GeneHeader firebaseGenePath={firebaseGenePath} geneEntity={geneEntity} isReviewing={true} />
        </Col>
        <Col className="d-flex justify-content-end align-items-center">
          <Button color="primary" onClick={() => history.push(curationPageLink)} data-testid="oncotagger-review-done-button">
            OncoTagger Review Complete
          </Button>
        </Col>
      </Row>
      <Row className={getSectionClassName()}>
        <Col>
          {pendingFields.length === 0 ? (
            <Alert color="success" fade={false}>
              <div className="d-flex justify-content-center">
                All OncoTagger suggestions have been reviewed. Click the OncoTagger Review Complete button to exit.
              </div>
            </Alert>
          ) : (
            <Alert color="warning" fade={false}>
              <div className="d-flex flex-column align-items-center">
                <div>You are reviewing AI generated suggestions from OncoTagger.</div>
                <div>
                  Accepted values are saved to the gene immediately and do not go through the regular review. Your actions CANNOT be
                  reverted.
                </div>
              </div>
            </Alert>
          )}
        </Col>
      </Row>
      {pendingFields.map(field => {
        const suggestion = suggestions?.fields?.[field];
        if (!suggestion) {
          return null;
        }
        if (isOncoTaggerTextField(field)) {
          const textField = field;
          return (
            <OncoTaggerTextSuggestionCard
              key={field}
              field={textField}
              suggestion={suggestions.fields![textField]!}
              currentValue={geneFields[textField] ?? ''}
              hasPendingReview={hasPendingReview(field)}
              onAccept={accept(field)}
              onReject={reject(field)}
            />
          );
        }
        return (
          <OncoTaggerGeneTypeSuggestionCard
            key={field}
            suggestion={suggestions.fields![OncoTaggerField.GENE_TYPE]!}
            currentValue={currentGeneType}
            hasPendingReview={hasPendingReview(field)}
            onAccept={accept(field)}
            onReject={reject(field)}
          />
        );
      })}
    </div>
  );
};

const mapStoreToProps = ({ firebaseAppStore, firebaseOncoTaggerService, firebaseGeneService, geneStore }: IRootStore) => ({
  firebaseDb: firebaseAppStore.firebaseDb,
  firebaseInitSuccess: firebaseAppStore.firebaseInitSuccess,
  firebaseOncoTaggerService,
  firebaseGeneService,
  searchGeneEntities: geneStore.searchEntities,
  geneEntities: geneStore.entities,
});

type StoreProps = Partial<ReturnType<typeof mapStoreToProps>>;

export default componentInject(mapStoreToProps)(observer(OncoTaggerReviewPage));
