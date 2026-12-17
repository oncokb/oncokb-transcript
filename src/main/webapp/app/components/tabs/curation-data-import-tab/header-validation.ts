export type HeaderValidationResult = {
  headers: string[];
  // Problems that have to be fixed before the file can be imported
  errors: string[];
  // Columns that are not used by the import
  ignoredCols: string[];
};

const quote = (column: string) => `"${column}"`;

// Ignores case and separators, ie "Mutation Effect" and "mutation-effect" are both treated as "mutation_effect"
const getComparableName = (column: string) => column.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Validates the header row of an import file. A column we don't recognize is never read by the import, so it has to be
 * reported instead of letting the import finish without its data. It is an error when the column looks like a supported
 * one, otherwise the column is returned in ignoredCols so that the user can be warned.
 */
export const validateHeaders = (headerRow: string[], requiredCols: string[], optionalCols: string[]): HeaderValidationResult => {
  const headers = headerRow.map(header => header.trim().toLowerCase());
  // Spreadsheet exports often have trailing empty columns. These do not shift any data, so they can be dropped.
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const supportedCols = [...requiredCols, ...optionalCols];
  const errors: string[] = [];

  const missingCols = requiredCols.filter(col => !headers.includes(col));
  if (missingCols.length > 0) {
    errors.push(`Missing required column(s): ${missingCols.map(quote).join(', ')}.`);
  }

  const unsupportedCols = [...new Set(headers.filter(header => header !== '' && !supportedCols.includes(header)))];
  const ignoredCols: string[] = [];
  unsupportedCols.forEach(header => {
    const suggestion = supportedCols.find(col => !headers.includes(col) && getComparableName(col) === getComparableName(header));
    if (suggestion) {
      errors.push(`Column ${quote(header)} is not supported, please rename it to ${quote(suggestion)}.`);
    } else {
      ignoredCols.push(header);
    }
  });

  const duplicateCols = [...new Set(headers.filter((header, index) => header !== '' && headers.indexOf(header) !== index))];
  if (duplicateCols.length > 0) {
    errors.push(`Duplicate column(s): ${duplicateCols.map(quote).join(', ')}.`);
  }

  const emptyHeaderPositions = headers.flatMap((header, index) => (header === '' ? [index + 1] : []));
  if (emptyHeaderPositions.length > 0) {
    errors.push(`Missing header name for column number(s): ${emptyHeaderPositions.join(', ')}.`);
  }

  return { headers, errors, ignoredCols };
};
