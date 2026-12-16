import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Col, FormGroup, Input, Label, Row } from 'reactstrap';
import DiffViewer from 'app/components/diff-viewer/DiffViewer';
import DefaultBadge from 'app/shared/badge/DefaultBadge';
import { AsyncSaveButton } from 'app/shared/button/AsyncSaveButton';
import { useTextareaAutoHeight } from 'app/hooks/useTextareaAutoHeight';
import {
  GENE_TYPE_KEYS,
  GeneTypeValue,
  OncoTaggerField,
  OncoTaggerGeneTypeCallDetails,
  OncoTaggerGeneTypeSuggestion,
  OncoTaggerSuggestion,
  OncoTaggerTextField,
} from 'app/shared/model/firebase/oncotagger.model';
import {
  GENE_TYPE_KEY_TO_LABEL,
  ONCOTAGGER_FIELD_TITLE,
  applyGeneTypeSelection,
  areGeneTypeValuesEqual,
  areTextValuesEquivalent,
  getGeneTypeDisplayText,
  getRoleCallDescription,
  isWeakRoleCall,
  normalizeGeneTypeValue,
} from 'app/shared/util/firebase/oncotagger-utils';

type PendingAction = 'accept' | 'reject' | undefined;

type DecisionHandlers<T> = {
  onAccept: (finalValue: T) => Promise<boolean>;
  onReject: () => Promise<boolean>;
};

const AutoSizeTextarea = ({
  value,
  onChange,
  disabled,
  id,
}: {
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  id?: string;
}) => {
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const resize = useTextareaAutoHeight(textAreaRef, 'textarea');

  useEffect(() => {
    resize();
  }, [resize, value]);

  return (
    <Input
      id={id}
      type="textarea"
      value={value}
      disabled={disabled}
      innerRef={textAreaRef}
      onChange={event => onChange?.(event.target.value)}
      style={{ minHeight: '6rem' }}
    />
  );
};

const PendingReviewAlert = () => (
  <Alert color="warning" fade={false} className="mb-2">
    This field has unreviewed changes from a curator. Review those changes in the regular review mode before handling this suggestion.
  </Alert>
);

const ChangedSinceUploadAlert = () => (
  <Alert color="info" fade={false} className="mb-2">
    This field was changed after OncoTagger generated its suggestion. Compare against the current value carefully.
  </Alert>
);

const ROLE_CALL_LABELS: Record<keyof OncoTaggerGeneTypeCallDetails, string> = {
  oncogene: GENE_TYPE_KEY_TO_LABEL.ocg,
  tsg: GENE_TYPE_KEY_TO_LABEL.tsg,
};

export const GeneTypeCallDetails = ({ callDetails }: { callDetails?: OncoTaggerGeneTypeCallDetails }) => {
  const roles = (Object.keys(ROLE_CALL_LABELS) as (keyof OncoTaggerGeneTypeCallDetails)[]).filter(role => callDetails?.[role]);
  if (roles.length === 0) {
    return null;
  }
  return (
    <div className="mb-2 small" data-testid="oncotagger-gene-type-call-details">
      {roles.map(role => {
        const call = callDetails![role]!;
        return (
          <div key={role} className={isWeakRoleCall(call) ? 'text-warning-emphasis' : 'text-muted'}>
            {ROLE_CALL_LABELS[role]} call: {getRoleCallDescription(call)}
          </div>
        );
      })}
    </div>
  );
};

const useDecision = <T,>({ onAccept, onReject }: DecisionHandlers<T>) => {
  const [pendingAction, setPendingAction] = useState<PendingAction>();
  const run = async (action: PendingAction, fn: () => Promise<boolean>) => {
    setPendingAction(action);
    const succeeded = await fn();
    // The card unmounts on success, so only reset the state when it is still shown
    if (!succeeded) {
      setPendingAction(undefined);
    }
  };
  return {
    pendingAction,
    accept: (value: T) => run('accept', () => onAccept(value)),
    reject: () => run('reject', onReject),
  };
};

export interface IOncoTaggerTextSuggestionCardProps extends DecisionHandlers<string> {
  field: OncoTaggerTextField;
  suggestion: OncoTaggerSuggestion<string>;
  currentValue: string;
  hasPendingReview: boolean;
}

export const OncoTaggerTextSuggestionCard = ({
  field,
  suggestion,
  currentValue,
  hasPendingReview,
  onAccept,
  onReject,
}: IOncoTaggerTextSuggestionCardProps) => {
  const suggested = suggestion.suggested ?? '';
  const [draft, setDraft] = useState(suggested);
  const { pendingAction, accept, reject } = useDecision({ onAccept, onReject });

  useEffect(() => {
    setDraft(suggested);
  }, [suggested]);

  const isEdited = !areTextValuesEquivalent(draft, suggested);
  const changedSinceUpload = suggestion.valueAtUpload !== undefined && suggestion.valueAtUpload !== currentValue;
  const disabled = pendingAction !== undefined || hasPendingReview;

  return (
    <Card className="mb-3" data-testid={`oncotagger-card-${field}`}>
      <CardHeader className="d-flex align-items-center">
        <span className="fw-bold">{ONCOTAGGER_FIELD_TITLE[field]}</span>
        {isEdited && (
          <DefaultBadge square color="info" className="ms-2">
            Edited
          </DefaultBadge>
        )}
      </CardHeader>
      <CardBody>
        {hasPendingReview && <PendingReviewAlert />}
        {changedSinceUpload && <ChangedSinceUploadAlert />}
        <Row>
          <Col md={6}>
            <Label className="fw-bold">Current</Label>
            <AutoSizeTextarea value={currentValue} disabled />
          </Col>
          <Col md={6}>
            <Label className="fw-bold" for={`oncotagger-${field}-draft`}>
              OncoTagger suggestion (editable)
            </Label>
            <AutoSizeTextarea id={`oncotagger-${field}-draft`} value={draft} onChange={setDraft} disabled={disabled} />
          </Col>
        </Row>
        <div className="mt-3">
          <div className="fw-bold">Changes compared to current</div>
          <DiffViewer type="merged" new={draft} old={currentValue} />
        </div>
        <div className="d-flex justify-content-end mt-3">
          {isEdited && (
            <Button color="link" size="sm" className="me-2" disabled={disabled} onClick={() => setDraft(suggested)}>
              Reset to suggestion
            </Button>
          )}
          <AsyncSaveButton
            outline
            color="danger"
            size="sm"
            className="me-2"
            confirmText="Reject"
            disabled={disabled}
            isSavePending={pendingAction === 'reject'}
            onClick={reject}
            data-testid={`oncotagger-reject-${field}`}
          />
          <AsyncSaveButton
            color="primary"
            size="sm"
            confirmText={isEdited ? 'Accept with edits' : 'Accept'}
            disabled={disabled || draft.trim() === ''}
            isSavePending={pendingAction === 'accept'}
            onClick={() => accept(draft)}
            data-testid={`oncotagger-accept-${field}`}
          />
        </div>
      </CardBody>
    </Card>
  );
};

export interface IOncoTaggerGeneTypeSuggestionCardProps extends DecisionHandlers<GeneTypeValue> {
  suggestion: OncoTaggerGeneTypeSuggestion;
  currentValue: GeneTypeValue;
  hasPendingReview: boolean;
}

export const OncoTaggerGeneTypeSuggestionCard = ({
  suggestion,
  currentValue,
  hasPendingReview,
  onAccept,
  onReject,
}: IOncoTaggerGeneTypeSuggestionCardProps) => {
  const field = OncoTaggerField.GENE_TYPE;
  const suggested = normalizeGeneTypeValue(suggestion.suggested);
  const suggestedKey = JSON.stringify(suggested);
  const [draft, setDraft] = useState<GeneTypeValue>(suggested);
  const { pendingAction, accept, reject } = useDecision({ onAccept, onReject });

  useEffect(() => {
    setDraft(suggested);
  }, [suggestedKey]);

  const isChanged = !areGeneTypeValuesEqual(draft, suggested);
  const changedSinceUpload = suggestion.valueAtUpload !== undefined && !areGeneTypeValuesEqual(suggestion.valueAtUpload, currentValue);
  const disabled = pendingAction !== undefined || hasPendingReview;

  return (
    <Card className="mb-3" data-testid={`oncotagger-card-${field}`}>
      <CardHeader className="d-flex align-items-center">
        <span className="fw-bold">{ONCOTAGGER_FIELD_TITLE[field]}</span>
        {isChanged && (
          <DefaultBadge square color="warning" className="ms-2">
            Changed from suggestion
          </DefaultBadge>
        )}
      </CardHeader>
      <CardBody>
        {hasPendingReview && <PendingReviewAlert />}
        {changedSinceUpload && <ChangedSinceUploadAlert />}
        <Row>
          <Col md={6}>
            <div className="fw-bold mb-2">Current</div>
            <div>{getGeneTypeDisplayText(currentValue)}</div>
          </Col>
          <Col md={6}>
            <div className="fw-bold mb-2">
              OncoTagger suggestion: <span className="fw-normal">{getGeneTypeDisplayText(suggested)}</span>
            </div>
            <GeneTypeCallDetails callDetails={suggestion.callDetails} />
            {GENE_TYPE_KEYS.map(key => (
              <FormGroup check inline key={key}>
                <Input
                  id={`oncotagger-gene-type-${key}`}
                  type="checkbox"
                  checked={!!draft[key]}
                  disabled={disabled}
                  onChange={event => setDraft(applyGeneTypeSelection(draft, key, event.target.checked))}
                />
                <Label check for={`oncotagger-gene-type-${key}`}>
                  {GENE_TYPE_KEY_TO_LABEL[key]}
                </Label>
              </FormGroup>
            ))}
          </Col>
        </Row>
        {isChanged && (
          <Alert color="warning" fade={false} className="mt-3 mb-0">
            Saving a gene type that differs from the OncoTagger suggestion is recorded as rejecting the suggestion. Your selection is saved
            to the gene and noted alongside the rejection.
          </Alert>
        )}
        <div className="d-flex justify-content-end mt-3">
          {isChanged && (
            <Button color="link" size="sm" className="me-2" disabled={disabled} onClick={() => setDraft(suggested)}>
              Reset to suggestion
            </Button>
          )}
          <AsyncSaveButton
            outline
            color="danger"
            size="sm"
            className="me-2"
            confirmText="Reject"
            disabled={disabled}
            isSavePending={pendingAction === 'reject'}
            onClick={reject}
            data-testid={`oncotagger-reject-${field}`}
          />
          <AsyncSaveButton
            color="primary"
            size="sm"
            confirmText={isChanged ? 'Save my selection' : 'Accept'}
            disabled={disabled}
            isSavePending={pendingAction === 'accept'}
            onClick={() => accept(draft)}
            data-testid={`oncotagger-accept-${field}`}
          />
        </div>
      </CardBody>
    </Card>
  );
};
