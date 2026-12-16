import React from 'react';
import { Alert } from 'reactstrap';
import { OncoTaggerGeneSuggestions } from 'app/shared/model/firebase/oncotagger.model';
import { ONCOTAGGER_FIELD_TITLE, getPendingOncoTaggerFields } from 'app/shared/util/firebase/oncotagger-utils';

export interface IOncoTaggerGenePreviewProps {
  hugoSymbol: string;
  suggestions: OncoTaggerGeneSuggestions | null;
}

/**
 * Shown while creating a gene: which kinds of data OncoTagger has for it (not the data itself).
 * Nothing is added to the gene when it is created, the suggestions are reviewed on the OncoTagger review page afterwards.
 */
export const OncoTaggerGenePreview = ({ hugoSymbol, suggestions }: IOncoTaggerGenePreviewProps) => {
  const fields = getPendingOncoTaggerFields(suggestions);

  if (fields.length === 0) {
    return (
      <div className="small text-muted mb-2" data-testid="oncotagger-gene-preview-empty">
        No OncoTagger data for {hugoSymbol}.
      </div>
    );
  }

  return (
    <Alert color="info" fade={false} className="small p-2 mb-2" data-testid="oncotagger-gene-preview">
      <div className="fw-bold mb-1">OncoTagger has data for {hugoSymbol}</div>
      <div className="mb-1" data-testid="oncotagger-gene-preview-fields">
        {fields.map(field => ONCOTAGGER_FIELD_TITLE[field]).join(', ')}
      </div>
      <div>
        It is not added to the gene automatically. After the gene is created, use the OncoTagger Review button to accept, edit or reject
        each suggestion.
      </div>
    </Alert>
  );
};

export default OncoTaggerGenePreview;
