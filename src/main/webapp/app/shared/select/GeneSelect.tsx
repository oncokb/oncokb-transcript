import React, { useState } from 'react';
import { components, GroupBase, OptionProps, Props as SelectProps } from 'react-select';
import { AsyncPaginate, LoadOptions } from 'react-select-async-paginate';
import { defaultAdditional } from 'app/components/panels/CompanionDiagnosticDevicePanel';
import { DEFAULT_ENTITY_SORT_FIELD, DEFAULT_SORT_DIRECTION, ENTITY_TYPE, SearchOptionType } from 'app/config/constants/constants';
import { IRootStore } from 'app/stores/createStore';
import { connect, InjectProps } from '../util/typed-inject';
import { IGene } from '../model/gene.model';
import { ITEMS_PER_PAGE } from '../util/pagination.constants';
import { getEntityPaginationSortParameter } from '../util/entity-utils';
import { EntitySelectOption, SelectText } from './SelectOption';
import { ISynonym } from 'app/shared/model/synonym.model';

export interface IGeneSelectProps<IsMulti extends boolean> extends SelectProps<GeneSelectOption, IsMulti>, StoreProps {
  // Rendered next to an option's hugo symbol, ie. to mark genes that have OncoTagger data
  getOptionBadge?: (hugoSymbol: string) => React.ReactNode;
  // When set, options come from this list of hugo symbols instead of the gene table. Options then have no id or synonyms.
  restrictToHugoSymbols?: string[];
}

const sortParameter = getEntityPaginationSortParameter(DEFAULT_ENTITY_SORT_FIELD[ENTITY_TYPE.GENE] ?? '', DEFAULT_SORT_DIRECTION);

export interface GeneSelectOption {
  value?: number;
  synonyms?: ISynonym[];
  label?: string;
}

/**
 * Options for a fixed list of hugo symbols: case insensitive match on the search word, sorted, paged like the gene search.
 * `page` starts at 1.
 */
export const getRestrictedGeneOptions = (hugoSymbols: string[], searchWord: string, page: number) => {
  const keyword = searchWord.trim().toLowerCase();
  const matches = hugoSymbols.filter(hugoSymbol => hugoSymbol.toLowerCase().includes(keyword)).sort();
  const start = (page - 1) * ITEMS_PER_PAGE;
  return {
    options: matches.slice(start, start + ITEMS_PER_PAGE).map((hugoSymbol): GeneSelectOption => ({ label: hugoSymbol, synonyms: [] })),
    hasMore: start + ITEMS_PER_PAGE < matches.length,
  };
};

const GeneSelect = <IsMulti extends boolean>(props: IGeneSelectProps<IsMulti>) => {
  const { getGenes, searchGenes, getOptionBadge, restrictToHugoSymbols, ...selectProps } = props;

  const [searchInput, setSearchInput] = useState('');

  const loadGeneOptions: LoadOptions<GeneSelectOption, GroupBase<GeneSelectOption>, { page: number; type: SearchOptionType }> = async (
    searchWord,
    _,
    { page, type } = { page: 0, type: SearchOptionType.GENE },
  ) => {
    if (restrictToHugoSymbols) {
      return {
        ...getRestrictedGeneOptions(restrictToHugoSymbols, searchWord, page),
        additional: { page: page + 1, type },
      };
    }

    let result: Awaited<ReturnType<typeof getGenes>> | undefined = undefined;
    let options: GeneSelectOption[] = [];
    if (searchWord) {
      result = await searchGenes({ query: searchWord, page: page - 1, size: ITEMS_PER_PAGE, sort: [sortParameter] });
    } else {
      result = await getGenes({ page: page - 1, size: ITEMS_PER_PAGE, sort: [sortParameter] });
    }

    options =
      result?.data?.map(
        (entity: IGene): GeneSelectOption => ({
          value: entity.id,
          synonyms: entity.synonyms ?? [],
          label: entity.hugoSymbol,
        }),
      ) ?? [];

    return {
      options,
      hasMore: result.data.length > 0,
      additional: {
        page: page + 1,
        type,
      },
    };
  };

  const Option: React.FunctionComponent<OptionProps<GeneSelectOption>> = optionProps => {
    const searchKeyword = searchInput || '';
    const subTitles: SelectText[] = [];
    if (optionProps.data.synonyms && optionProps.data.synonyms?.length > 0) {
      subTitles.push({
        label: 'Also known as ',
        text: optionProps.data.synonyms.map(alias => alias.name).join(', '),
        searchWords: [searchKeyword],
      });
    }
    return (
      <>
        <components.Option {...optionProps}>
          <div className="d-flex justify-content-between align-items-start">
            <EntitySelectOption
              title={{
                text: optionProps.data.label ?? '',
                searchWords: [searchKeyword],
              }}
              subTitles={subTitles}
            />
            {optionProps.data.label && getOptionBadge?.(optionProps.data.label)}
          </div>
        </components.Option>
      </>
    );
  };

  return (
    <AsyncPaginate
      {...selectProps}
      components={{
        Option,
      }}
      additional={{ ...defaultAdditional, type: SearchOptionType.GENE }}
      loadOptions={loadGeneOptions}
      cacheUniqs={[props.value, restrictToHugoSymbols]}
      placeholder="Select gene"
      onInputChange={input => setSearchInput(input)}
      isClearable
    />
  );
};

const mapStoreToProps = ({ geneStore }: IRootStore) => ({
  getGenes: geneStore.getEntities,
  searchGenes: geneStore.searchEntities,
});

type StoreProps = ReturnType<typeof mapStoreToProps>;

const InjectedGeneSelect = connect(mapStoreToProps)(GeneSelect) as unknown as <IsMulti extends boolean = false>(
  props: InjectProps<IGeneSelectProps<IsMulti>, StoreProps>,
) => React.ReactElement;

export default InjectedGeneSelect;
