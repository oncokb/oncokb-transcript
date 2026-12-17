import { validateHeaders } from './header-validation';

describe('validateHeaders', () => {
  const REQUIRED = ['hugo_symbol', 'alteration', 'oncogenicity'];
  const OPTIONAL = ['name', 'protein_change', 'mutation_effect', 'description'];
  const validate = (headers: string[]) => validateHeaders(headers, REQUIRED, OPTIONAL);

  it('should accept required columns with any of the optional columns', () => {
    expect(validate(REQUIRED)).toEqual({ headers: REQUIRED, errors: [], ignoredCols: [] });
    expect(validate([...OPTIONAL, ...REQUIRED])).toEqual({ headers: [...OPTIONAL, ...REQUIRED], errors: [], ignoredCols: [] });
  });

  it('should ignore case, surrounding whitespace and trailing empty columns', () => {
    expect(validate([' Hugo_Symbol ', 'ALTERATION', 'oncogenicity', '', ' '])).toEqual({ headers: REQUIRED, errors: [], ignoredCols: [] });
  });

  it('should report every missing required column', () => {
    expect(validate(['hugo_symbol']).errors).toEqual(['Missing required column(s): "alteration", "oncogenicity".']);
    expect(validate([]).errors).toEqual(['Missing required column(s): "hugo_symbol", "alteration", "oncogenicity".']);
  });

  it.each(['mutation effect', 'Mutation Effect', 'mutation-effect', 'mutationEffect'])('should report "%s" as an error', header => {
    expect(validate([...REQUIRED, header])).toMatchObject({
      errors: [`Column "${header.toLowerCase()}" is not supported, please rename it to "mutation_effect".`],
      ignoredCols: [],
    });
  });

  it('should return columns that do not resemble a supported column as ignored', () => {
    expect(validate([...REQUIRED, 'notes'])).toMatchObject({ errors: [], ignoredCols: ['notes'] });
  });

  it('should not suggest a column that is already in the file', () => {
    expect(validate([...REQUIRED, 'mutation_effect', 'mutation effect'])).toMatchObject({ errors: [], ignoredCols: ['mutation effect'] });
  });

  it('should report duplicate columns', () => {
    expect(validate([...REQUIRED, 'description', 'Description']).errors).toEqual(['Duplicate column(s): "description".']);
  });

  it('should report an empty header between columns', () => {
    expect(validate(['hugo_symbol', '', 'alteration', 'oncogenicity']).errors).toEqual(['Missing header name for column number(s): 2.']);
  });

  it('should report all problems at once', () => {
    expect(validate(['hugo_symbol', 'alteration', 'mutation effect']).errors).toEqual([
      'Missing required column(s): "oncogenicity".',
      'Column "mutation effect" is not supported, please rename it to "mutation_effect".',
    ]);
  });
});
