import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { OncoTaggerGenePreview } from './OncoTaggerGenePreview';

describe('OncoTaggerGenePreview', () => {
  it('says when OncoTagger has no data for the gene', () => {
    render(<OncoTaggerGenePreview hugoSymbol="ABC1" suggestions={null} />);
    expect(screen.getByTestId('oncotagger-gene-preview-empty')).toHaveTextContent('No OncoTagger data for ABC1.');
  });

  it('lists the kinds of data OncoTagger has, not the data itself', () => {
    render(
      <OncoTaggerGenePreview
        hugoSymbol="ABC1"
        suggestions={{
          batchId: 'batch-1',
          fields: {
            summary: { suggested: 'ABC1 summary sentence.', valueAtUpload: '' },
            background: { suggested: 'ABC1 background (PMID: 1).', valueAtUpload: '' },
            type: {
              suggested: { ocg: 'Oncogene' },
              callDetails: { oncogene: { score: 0.62, tier: 'T2', expressionOnly: true, borderline: false, sopPublishedRuleMet: false } },
            },
          },
        }}
      />,
    );
    const preview = screen.getByTestId('oncotagger-gene-preview');
    expect(preview).toHaveTextContent('OncoTagger has data for ABC1');
    expect(screen.getByTestId('oncotagger-gene-preview-fields')).toHaveTextContent('Gene Type, Gene Summary, Background');
    expect(preview).toHaveTextContent('not added to the gene automatically');
    expect(preview).not.toHaveTextContent('ABC1 summary sentence.');
    expect(preview).not.toHaveTextContent('ABC1 background');
    expect(preview).not.toHaveTextContent('Oncogene');
  });
});
