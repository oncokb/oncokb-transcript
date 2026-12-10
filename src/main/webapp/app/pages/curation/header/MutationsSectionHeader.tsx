import { UPDATE_MUTATION_FILTERS_DEBOUNCE_MILLISECONDS } from 'app/config/constants/constants';
import { ONCOGENICITY_OPTIONS, MUTATION_EFFECT_OPTIONS, TX_LEVEL_OPTIONS } from 'app/config/constants/firebase';
import { FIREBASE_ONCOGENICITY, MetaReview, MutationList, TX_LEVELS } from 'app/shared/model/firebase/firebase.model';
import { getFilterModalStats, getMutationName, mutationNeedsReview } from 'app/shared/util/firebase/firebase-utils';
import { componentInject } from 'app/shared/util/typed-inject';
import { IRootStore } from 'app/stores';
import { DataSnapshot, onValue, ref } from 'firebase/database';
import _ from 'lodash';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaPlus, FaSort } from 'react-icons/fa';
import { FiFilter } from 'react-icons/fi';
import { Button, Col, Dropdown, DropdownMenu, DropdownToggle, FormGroup, Input, Label, Row } from 'reactstrap';
import AddMutationButton from '../button/AddMutationButton';
import ReactSelect from 'react-select';
import * as styles from './styles.module.scss';
import classNames from 'classnames';
import { Unsubscribe } from 'firebase/database';

export interface IMutationsSectionHeaderProps extends StoreProps {
  hugoSymbol: string;
  mutationsPath: string;
  metaGeneReviewPath: string;
  filteredMutationKeys: string[];
  setFilteredMutationKeys: React.Dispatch<React.SetStateAction<string[]>>;
  showAddMutationModal: boolean;
  setShowAddMutationModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowAddRangeModal: React.Dispatch<React.SetStateAction<boolean>>;
  setSortMethod: React.Dispatch<React.SetStateAction<SortOptions>>;
}

enum FilterType {
  ONCOGENICITY,
  MUTATION_EFFECT,
  TX_LEVEL,
  HOTSPOT,
  NEEDS_REVIEW,
  ATYPICAL,
}

type Filter = {
  type: FilterType;
  label: string;
  selected: boolean;
  disabled: boolean;
};

export enum SortOptions {
  DEFAULT = 'Default Sort',
  LAST_MODIFIED = 'Last Modified',
  POSITION_INCREASING = 'Position Increasing',
  POSITION_DECREASING = 'Position Decreasing',
}

const YES = 'Yes';
const NO = 'No';
const HOTSPOT_OPTIONS = [YES, NO];
const NEEDS_REVIEW_OPTIONS = [YES, NO];
const ATYPICAL_OPTIONS = [YES, NO];

function MutationsSectionHeader({
  hugoSymbol,
  mutationsPath,
  metaGeneReviewPath,
  filteredMutationKeys,
  setFilteredMutationKeys,
  showAddMutationModal,
  setShowAddMutationModal,
  setShowAddRangeModal,
  setSortMethod,
  firebaseDb,
  annotatedAltsCache,
  isMutationListRendered,
}: IMutationsSectionHeaderProps) {
  const [mutationsInitialized, setMutationsInitialized] = useState(false);
  const [mutations, setMutations] = useState<MutationList>({});
  const [metaReview, setMetaReview] = useState<MetaReview | null>(null);

  const [showFilterDropdown, setShowFilterDropdown] = useState(false);
  const [mutationFilter, setMutationFilter] = useState('');
  const [enabledCheckboxes, setEnabledCheckboxes] = useState<string[]>([]);

  const [oncogenicityFilter, setOncogenicityFilter] = useState(initFilterCheckboxState(FilterType.ONCOGENICITY, ONCOGENICITY_OPTIONS));
  const [mutationEffectFilter, setMutationEffectFilter] = useState(
    initFilterCheckboxState(FilterType.MUTATION_EFFECT, MUTATION_EFFECT_OPTIONS),
  );
  const [txLevelFilter, setTxLevelFilter] = useState(initFilterCheckboxState(FilterType.TX_LEVEL, TX_LEVEL_OPTIONS));
  const [hotspotFilter, setHotspotFilter] = useState(initFilterCheckboxState(FilterType.HOTSPOT, HOTSPOT_OPTIONS));
  const [needsReviewFilter, setNeedsReviewFilter] = useState(initFilterCheckboxState(FilterType.NEEDS_REVIEW, NEEDS_REVIEW_OPTIONS));
  const [atypicalFilter, setAtypicalFilter] = useState(initFilterCheckboxState(FilterType.ATYPICAL, ATYPICAL_OPTIONS));

  const sortSelectRef = useRef<HTMLDivElement>(null);

  const setMutationsDebounced = _.debounce((snapshot: DataSnapshot) => {
    setMutations(snapshot.val() ?? {});
  }, UPDATE_MUTATION_FILTERS_DEBOUNCE_MILLISECONDS);

  useEffect(() => {
    if (!firebaseDb) {
      return;
    }
    const callbacks: Unsubscribe[] = [];

    callbacks.push(
      onValue(ref(firebaseDb, mutationsPath), snapshot => {
        if (mutationsInitialized) {
          setMutationsDebounced(snapshot);
        } else {
          setMutations(snapshot.val() ?? {});
          setMutationsInitialized(true);
        }
      }),
    );
    callbacks.push(
      onValue(ref(firebaseDb, metaGeneReviewPath), snapshot => {
        setMetaReview(snapshot.val());
      }),
    );

    return () => callbacks.forEach(callback => callback?.());
  }, [mutationsInitialized, mutationsPath, metaGeneReviewPath]);

  useEffect(() => {
    const newFilteredArrayKeys =
      Object.entries(mutations ?? {}).reduce((accumulator: string[], [mutationKey, mutation]) => {
        const matchesName =
          !mutationFilter || getMutationName(mutation.name, mutation.alterations).toLowerCase().includes(mutationFilter.toLowerCase());

        const selectedOncogenicities = oncogenicityFilter.filter(filter => filter.selected);
        const matchesOncogenicity =
          selectedOncogenicities.length === 0 ||
          selectedOncogenicities.some(oncogenicity => (oncogenicity.label as FIREBASE_ONCOGENICITY) === mutation.mutation_effect.oncogenic);

        const selectedMutationEffects = mutationEffectFilter.filter(filter => filter.selected);
        const matchesMutationEffect =
          selectedMutationEffects.length === 0 ||
          selectedMutationEffects.some(mutationEffect => mutationEffect.label === (mutation.mutation_effect.effect as string));

        const selectedHotspot = hotspotFilter.filter(filter => filter.selected).map(option => option.label);

        // when the hotspot filter is selected, we only show hotspot mutations
        let isHotspotMatch = true;
        if (selectedHotspot.length > 0) {
          const uniqueHotspotStatus = annotatedAltsCache
            ?.get(hugoSymbol, [
              {
                alterations: mutation.alterations ?? [],
                name: mutation.name ?? '',
              },
            ])
            .map(result => result?.annotation?.hotspot?.hotspot);
          isHotspotMatch =
            !!uniqueHotspotStatus &&
            uniqueHotspotStatus.filter(status => {
              const mappedOption = status ? YES : NO;
              return selectedHotspot.includes(mappedOption);
            }).length > 0;
        }

        function matchesTxLevel() {
          const selectedTxLevels = txLevelFilter.filter(txLevel => txLevel.selected);
          if (selectedTxLevels.length === 0) {
            return true;
          }

          if (!mutation.tumors) {
            return false;
          }

          for (const tumor of Object.values(mutation.tumors)) {
            for (const TI of tumor.TIs) {
              if (!TI.treatments) {
                continue;
              }

              for (const treatment of Object.values(TI.treatments)) {
                if (selectedTxLevels.some(txLevel => (txLevel.label as TX_LEVELS) === treatment.level)) {
                  return true;
                }
              }
            }
          }
          return false;
        }

        function matchesReview() {
          if (!metaReview) {
            return false;
          }

          const selectedReviews = needsReviewFilter.filter(filter => filter.selected);
          const needsReview = mutationNeedsReview(mutation, metaReview);

          if (selectedReviews.length === 0) {
            return true;
          } else if (selectedReviews.length > 1) {
            return false;
          } else if (selectedReviews[0].label === YES) {
            return needsReview;
          } else {
            return !needsReview;
          }
        }

        function matchesAtypical() {
          const selectedAtypical = atypicalFilter.filter(filter => filter.selected);
          if (selectedAtypical.length !== 1) {
            return true;
          }
          return (selectedAtypical[0].label === YES) === !!mutation.atypical;
        }

        if (
          matchesName &&
          matchesOncogenicity &&
          matchesMutationEffect &&
          matchesTxLevel() &&
          isHotspotMatch &&
          matchesReview() &&
          matchesAtypical()
        ) {
          return [...accumulator, mutationKey];
        }

        return accumulator;
      }, []) || [];

    if (!_.isEqual(filteredMutationKeys, newFilteredArrayKeys)) {
      setFilteredMutationKeys(newFilteredArrayKeys);
    }
  }, [
    mutations,
    metaReview,
    filteredMutationKeys,
    mutationFilter,
    oncogenicityFilter,
    mutationEffectFilter,
    txLevelFilter,
    hotspotFilter,
    needsReviewFilter,
    atypicalFilter,
  ]);

  const hasSelectedFilters = useMemo(() => {
    return [oncogenicityFilter, mutationEffectFilter, txLevelFilter, hotspotFilter, needsReviewFilter, atypicalFilter]
      .flat()
      .some(filter => filter.selected);
  }, [oncogenicityFilter, mutationEffectFilter, txLevelFilter, hotspotFilter, needsReviewFilter, atypicalFilter]);

  const mutationsAreFiltered = hasSelectedFilters || !!mutationFilter;

  useEffect(() => {
    const availableFilters = getFilterModalStats(Object.values(mutations));
    setEnabledCheckboxes([
      ...availableFilters.oncogencities.map(option => getCheckboxUniqKey(FilterType.ONCOGENICITY, option)),
      ...availableFilters.mutationEffects.map(option => getCheckboxUniqKey(FilterType.MUTATION_EFFECT, option)),
      ...availableFilters.txLevels.map(option => getCheckboxUniqKey(FilterType.TX_LEVEL, option)),
      ...HOTSPOT_OPTIONS.map(option => getCheckboxUniqKey(FilterType.HOTSPOT, option)),
      ...NEEDS_REVIEW_OPTIONS.map(option => getCheckboxUniqKey(FilterType.NEEDS_REVIEW, option)),
      ...ATYPICAL_OPTIONS.map(option => getCheckboxUniqKey(FilterType.ATYPICAL, option)),
    ]);
  }, [mutations]);

  const getCheckboxUniqKey = (type: FilterType, label: string) => {
    return `${type}-${label}`;
  };

  const checkboxEnabled = (type: FilterType, label: string) => {
    return enabledCheckboxes.includes(getCheckboxUniqKey(type, label));
  };

  function resetFilters() {
    setOncogenicityFilter(initFilterCheckboxState(FilterType.ONCOGENICITY, ONCOGENICITY_OPTIONS));
    setMutationEffectFilter(initFilterCheckboxState(FilterType.MUTATION_EFFECT, MUTATION_EFFECT_OPTIONS));
    setTxLevelFilter(initFilterCheckboxState(FilterType.TX_LEVEL, TX_LEVEL_OPTIONS));
    setHotspotFilter(initFilterCheckboxState(FilterType.HOTSPOT, HOTSPOT_OPTIONS));
    setNeedsReviewFilter(initFilterCheckboxState(FilterType.NEEDS_REVIEW, NEEDS_REVIEW_OPTIONS));
    setAtypicalFilter(initFilterCheckboxState(FilterType.ATYPICAL, ATYPICAL_OPTIONS));
  }

  function initFilterCheckboxState(type: FilterType, options: string[]): Filter[] {
    return options.map(option => ({ type, label: option, selected: false, disabled: false }));
  }

  function handleFilterCheckboxChange(index: number, setState: React.Dispatch<React.SetStateAction<Filter[]>>) {
    setState(currentState =>
      currentState.map((filter, filterIndex) => {
        if (index === filterIndex) {
          return { ...filter, label: filter.label, selected: !filter.selected };
        }
        return filter;
      }),
    );
  }

  if (!mutations || Object.keys(mutations).length === 0) {
    return (
      <AddMutationButton
        showAddMutationModal={showAddMutationModal}
        onClickHandler={(show: boolean) => setShowAddMutationModal(!show)}
        showFullTitle
      />
    );
  }

  function getCheckboxGroup(filter: Filter, onChange: () => void) {
    const isDisabled = !checkboxEnabled(filter.type, filter.label);

    return (
      <FormGroup check className={styles.formGroupCheck}>
        <Input
          className={styles.formCheckInput}
          id={`${filter.type}-${filter.label}`}
          onChange={onChange}
          checked={filter.selected}
          disabled={isDisabled}
          type="checkbox"
        />
        <Label className={classNames('form-check-label', styles.formCheckLabel)} for={`${filter.type}-${filter.label}`}>
          {filter.label}
        </Label>
      </FormGroup>
    );
  }

  return (
    <div className="mb-2 mt-4">
      <div className="d-flex align-items-center mb-2">
        <h5 className="mb-0 me-2">Mutations:</h5>
        <AddMutationButton showAddMutationModal={showAddMutationModal} onClickHandler={(show: boolean) => setShowAddMutationModal(!show)} />
        <Button
          size="sm"
          outline
          color="primary"
          className="d-flex align-items-center text-nowrap"
          onClick={() => setShowAddRangeModal(true)}
        >
          <FaPlus className="me-2" />
          Add Range
        </Button>
        {Object.values(mutations ?? {}).length > 0 && isMutationListRendered && (
          <div className="d-flex align-items-center ms-auto">
            <Dropdown isOpen={showFilterDropdown} toggle={() => setShowFilterDropdown(show => !show)}>
              <DropdownToggle
                outline
                color="primary"
                className="d-flex align-items-center text-nowrap"
                data-testid="mutation-filter-toggle"
              >
                <span className="position-relative d-inline-flex me-2">
                  <FiFilter />
                  {hasSelectedFilters && (
                    <span className={classNames('position-absolute bg-warning rounded-circle', styles.filterDot)}>
                      <span className="visually-hidden">Filters applied</span>
                    </span>
                  )}
                </span>
                Filter
              </DropdownToggle>
              <DropdownMenu end className={classNames('px-3 py-2', styles.filterDropdownMenu)}>
                <div className="d-flex align-items-center justify-content-between border-bottom pb-2 mb-2">
                  <span className="fw-bold">Filters</span>
                  <Button color="link" size="sm" className="p-0" disabled={!hasSelectedFilters} onClick={resetFilters}>
                    Reset filters
                  </Button>
                </div>
                <h6 className="mb-2">Needs Review</h6>
                <Row className="align-items-start justify-content-start">
                  {needsReviewFilter.map((filter, index) => {
                    return (
                      <Col className="col-3" key={filter.label}>
                        {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setNeedsReviewFilter))}
                      </Col>
                    );
                  })}
                </Row>
                <h6 className="mb-2 mt-2">Atypical Alteration</h6>
                <Row className="align-items-start justify-content-start">
                  {atypicalFilter.map((filter, index) => {
                    return (
                      <Col className="col-3" key={filter.label}>
                        {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setAtypicalFilter))}
                      </Col>
                    );
                  })}
                </Row>
                <h6 className="mb-2 mt-2">Oncogenicity</h6>
                <Row>
                  {oncogenicityFilter.map((filter, index) => {
                    return (
                      <Col className="col-6" key={filter.label}>
                        {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setOncogenicityFilter))}
                      </Col>
                    );
                  })}
                </Row>
                <h6 className="mb-2 mt-2">Mutation effect</h6>
                <Row>
                  {mutationEffectFilter.map((filter, index) => {
                    return (
                      <Col className="col-6" key={filter.label}>
                        {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setMutationEffectFilter))}
                      </Col>
                    );
                  })}
                </Row>
                <h6 className="mb-2 mt-2">Therapeutic levels</h6>
                <Row className="align-items-start justify-content-start">
                  {txLevelFilter.map((filter, index) => {
                    return (
                      <Col className="col-2" key={filter.label}>
                        {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setTxLevelFilter))}
                      </Col>
                    );
                  })}
                </Row>
                {!annotatedAltsCache?.loading && (
                  <>
                    <h6 className="mb-2 mt-2">Hotspot</h6>
                    <Row className="align-items-start justify-content-start">
                      {hotspotFilter.map((filter, index) => {
                        return (
                          <Col className="col-3" key={filter.label}>
                            {getCheckboxGroup(filter, () => handleFilterCheckboxChange(index, setHotspotFilter))}
                          </Col>
                        );
                      })}
                    </Row>
                  </>
                )}
              </DropdownMenu>
            </Dropdown>
            <div ref={sortSelectRef} className="mx-2" style={{ width: 320 }}>
              <ReactSelect
                defaultValue={{ label: SortOptions.DEFAULT, value: SortOptions.DEFAULT }}
                options={Object.values(SortOptions).map(option => ({ label: option, value: option }))}
                components={{
                  DropdownIndicator: () => <FaSort className="mx-1" />,
                }}
                classNames={{
                  control: () => 'border',
                }}
                onChange={newValue => {
                  if (newValue) {
                    setSortMethod(newValue.value);
                  }
                }}
              />
            </div>
            <Input
              style={{ minHeight: sortSelectRef.current?.clientHeight }}
              placeholder={'Search Mutation'}
              value={mutationFilter}
              onChange={event => setMutationFilter(event.target.value)}
            />
          </div>
        )}
      </div>
      {mutationsAreFiltered && (
        <div className="mb-2">{`Showing ${filteredMutationKeys.length} of ${Object.keys(mutations ?? {}).length} matching the search`}</div>
      )}
    </div>
  );
}

const mapStoreToProps = ({ firebaseAppStore, curationPageStore }: IRootStore) => ({
  firebaseDb: firebaseAppStore.firebaseDb,
  annotatedAltsCache: curationPageStore.annotatedAltsCache,
  readOnly: curationPageStore.readOnly,
  isMutationListRendered: curationPageStore.isMutationListRendered,
});

type StoreProps = Partial<ReturnType<typeof mapStoreToProps>>;

export default componentInject(mapStoreToProps)(MutationsSectionHeader);
