import { getRestrictedGeneOptions } from './GeneSelect';
import { ITEMS_PER_PAGE } from '../util/pagination.constants';

describe('getRestrictedGeneOptions', () => {
  it('matches the search word case insensitively and sorts the results', () => {
    const { options, hasMore } = getRestrictedGeneOptions(['TP53', 'ABCC1', 'ABL2', 'BRAF'], 'ab', 1);
    expect(options.map(option => option.label)).toEqual(['ABCC1', 'ABL2']);
    expect(hasMore).toBe(false);
  });

  it('returns every gene when there is no search word', () => {
    expect(getRestrictedGeneOptions(['B', 'A'], '', 1).options.map(option => option.label)).toEqual(['A', 'B']);
  });

  it('pages the results', () => {
    const genes = Array.from({ length: ITEMS_PER_PAGE + 1 }, (_, index) => `GENE${String(index).padStart(3, '0')}`);
    const firstPage = getRestrictedGeneOptions(genes, '', 1);
    expect(firstPage.options).toHaveLength(ITEMS_PER_PAGE);
    expect(firstPage.hasMore).toBe(true);
    const secondPage = getRestrictedGeneOptions(genes, '', 2);
    expect(secondPage.options.map(option => option.label)).toEqual([genes[ITEMS_PER_PAGE]]);
    expect(secondPage.hasMore).toBe(false);
  });
});
