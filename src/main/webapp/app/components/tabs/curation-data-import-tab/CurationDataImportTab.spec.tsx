import '@testing-library/jest-dom';
import React from 'react';
import { Provider } from 'mobx-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CurationDataImportTab from './CurationDataImportTab';
import { DATA_IMPORT_FILE_UPLOAD_INPUT_ID, DATA_IMPORT_IMPORT_BUTTON_ID } from 'app/config/constants/html-id';

describe('CurationDataImportTab', () => {
  const VALID_FILE = 'hugo_symbol\talteration\tmutation_effect\toncogenicity\nBRAF\tV600E\tGain-of-function\tYes';
  const INVALID_FILE = VALID_FILE.replace('mutation_effect', 'mutation effect');

  const upload = (content: string) => {
    const input = document.getElementById(DATA_IMPORT_FILE_UPLOAD_INPUT_ID)!;
    fireEvent.change(input, { target: { files: [new File([content], 'import.tsv')] } });
  };

  beforeEach(() => {
    render(
      <Provider authStore={{}} firebaseGeneService={{}} firebaseGeneReviewService={{}} firebaseMetaService={{}} alterationStore={{}}>
        <CurationDataImportTab />
      </Provider>,
    );
    fireEvent.keyDown(screen.getAllByRole('combobox')[1], { key: 'ArrowDown' });
    fireEvent.click(screen.getByText('Mutation'));
  });

  it('should show the rows of a file with supported columns', async () => {
    upload(VALID_FILE);
    expect(await screen.findByText('V600E')).toBeInTheDocument();
    expect(document.getElementById(DATA_IMPORT_IMPORT_BUTTON_ID)).toBeInTheDocument();
  });

  it('should block a file with a misspelled column and clear the previous file', async () => {
    upload(VALID_FILE);
    await screen.findByText('V600E');

    upload(INVALID_FILE);
    expect(await screen.findByText(/please rename it to "mutation_effect"/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('V600E')).not.toBeInTheDocument());
    expect(document.getElementById(DATA_IMPORT_IMPORT_BUTTON_ID)).not.toBeInTheDocument();
  });

  it('should warn about unused columns without blocking the import', async () => {
    upload(VALID_FILE.replace('\toncogenicity', '\toncogenicity\tnotes'));
    expect(await screen.findByText('V600E')).toBeInTheDocument();
    expect(screen.getByText(/will not be imported/)).toHaveTextContent('notes');
    expect(document.getElementById(DATA_IMPORT_IMPORT_BUTTON_ID)).toBeInTheDocument();
  });
});
