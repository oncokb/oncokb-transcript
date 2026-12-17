import { componentInject } from 'app/shared/util/typed-inject';
import { IRootStore } from 'app/stores';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Col, Input, InputGroup, Label, Row } from 'reactstrap';
import Select, { GroupBase, OptionsOrGroups } from 'react-select';
import OncoKBTable, { FilterableColumn } from 'app/shared/table/OncoKBTable';
import { filterByKeyword, parseAlterationName } from 'app/shared/util/utils';
import { AsyncSaveButton } from 'app/shared/button/AsyncSaveButton';
import { FirebaseGeneService } from 'app/service/firebase/firebase-gene-service';
import { observer } from 'mobx-react';
import StatusIcon, { Status } from 'app/shared/icons/StatusIcon';
import { FirebaseGeneReviewService } from 'app/service/firebase/firebase-gene-review-service';
import {
  DATA_IMPORT_DATA_TABLE_ID,
  DATA_IMPORT_DATA_TYPE_SELECT_ID,
  DATA_IMPORT_FILE_FORMAT_WARNING_ALERT_ID,
  DATA_IMPORT_FILE_UPLOAD_INPUT_ID,
  DATA_IMPORT_GENETIC_TYPE_SELECT_ID,
  DATA_IMPORT_IMPORT_BUTTON_ID,
  DATA_IMPORT_MISSING_REQUIRED_VALUES_INFO_ALERT_ID,
  DATA_IMPORT_OPTIONAL_COLUMNS_INFO_ALERT_ID,
  DATA_IMPORT_REQUIRED_COLUMNS_INFO_ALERT_ID,
} from 'app/config/constants/html-id';
import { downloadFile, tsvToArray } from 'app/shared/util/file-utils';
import {
  ALTERATION_HEADER_KEY,
  geneCheck,
  GenericDI,
  GenomicIndicatorDI,
  GermlineMutationDI,
  saveGenericGeneData,
  saveGenomicIndicator,
  ORIGINAL_ALTERATION_KEY,
  saveMutation,
  SomaticMutationDI,
} from 'app/components/tabs/curation-data-import-tab/import-methods';
import { validateHeaders } from 'app/components/tabs/curation-data-import-tab/header-validation';
import _, { groupBy } from 'lodash';
import { MutationList, VusObjList } from 'app/shared/model/firebase/firebase.model';
import { getFirebaseGenePath, getFirebaseVusPath } from 'app/shared/util/firebase/firebase-utils';
import { SentryError } from 'app/config/sentry-error';
import { notifyError, notifySuccess } from 'app/oncokb-commons/components/util/NotificationUtils';
import { CellInfo } from 'react-table';
import { LongText } from 'app/shared/text/LongText';
import { LONG_TEXT_CUTOFF_COMPACT } from 'app/config/constants/constants';
import InfoIcon from 'app/shared/icons/InfoIcon';
import DefaultBadge from 'app/shared/badge/DefaultBadge';

export interface ICurationToolsTabProps extends StoreProps {}

type ImportStatus = 'initialized' | 'pending' | 'complete' | 'warning' | 'error';

export type DataRow<T> = {
  data: {
    [K in keyof T]: T[K];
  };
} & DataImportStatus;

type RequiredKeys<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? never : K;
}[keyof T];

type OptionalKeys<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? K : never;
}[keyof T];

type DataImportTypeSelectOption = {
  value: DataImportType;
  label: string;
};

const SOMATIC_MATCH_HEADER_KEY = 'somatic_match';
const SOMATIC_MATCH_HEADER_LABEL = 'Somatic Match';

enum DataImportType {
  GENE_GENOMIC_INDICATOR,
  GENE_SUMMARY,
  GENE_BACKGROUND,
  SOMATIC_MUTATION,
  GERMLINE_MUTATION,
}

export class DataImportStatus {
  status: ImportStatus = 'initialized';
  message: string = '';
}

const getSelectOption = (dataImportType: DataImportType): DataImportTypeSelectOption => {
  return {
    value: dataImportType,
    label: DATA_IMPORT_TYPES_LABEL[dataImportType],
  };
};
const getSelectOptions = (isGermline: boolean): OptionsOrGroups<DataImportTypeSelectOption, GroupBase<DataImportTypeSelectOption>> => {
  if (isGermline) {
    return [
      {
        label: 'Gene Level',
        options: [DataImportType.GENE_SUMMARY, DataImportType.GENE_BACKGROUND, DataImportType.GENE_GENOMIC_INDICATOR].map(getSelectOption),
      },
      {
        label: 'Mutation Level',
        options: [DataImportType.GERMLINE_MUTATION].map(getSelectOption),
      },
    ];
  } else {
    return [
      {
        label: 'Gene Level',
        options: [DataImportType.GENE_SUMMARY, DataImportType.GENE_BACKGROUND].map(getSelectOption),
      },
      {
        label: 'Mutation Level',
        options: [DataImportType.SOMATIC_MUTATION].map(getSelectOption),
      },
    ];
  }
};
const DATA_IMPORT_TYPES_LABEL: { [key in DataImportType]: string } = {
  [DataImportType.GENE_GENOMIC_INDICATOR]: 'Genomic Indicator',
  [DataImportType.GENE_SUMMARY]: 'Summary',
  [DataImportType.GENE_BACKGROUND]: 'Background',
  [DataImportType.SOMATIC_MUTATION]: 'Mutation',
  [DataImportType.GERMLINE_MUTATION]: 'Mutation',
};

export type DataImportObj = GenomicIndicatorDI | GenericDI | SomaticMutationDI | GermlineMutationDI;

const isMutationRow = (row: DataRow<DataImportObj>): row is DataRow<SomaticMutationDI | GermlineMutationDI> => {
  return 'protein_change' in row.data && 'alteration' in row.data;
};

const splitVariantName = (value: string | undefined) => {
  if (!value) return [];
  return value
    .split(',')
    .flatMap(part => parseAlterationName(part.trim()).map(parsed => parsed.alteration))
    .map(part => {
      let result = part.trim().toLowerCase();
      if (result.startsWith('p.')) {
        result = result.slice(2);
      }
      return result;
    })
    .filter(part => part.length > 0);
};

const buildSomaticVariantSet = (mutations: MutationList | null | undefined) => {
  const set = new Set<string>();
  if (!mutations) return set;
  for (const mutation of Object.values(mutations)) {
    if (mutation.name) {
      splitVariantName(mutation.name).forEach(key => set.add(key));
    }
  }
  return set;
};

const buildVusVariantSet = (vusList: VusObjList | null | undefined) => {
  const set = new Set<string>();
  if (!vusList) return set;
  for (const vus of Object.values(vusList)) {
    if (vus.name) {
      splitVariantName(vus.name).forEach(key => set.add(key));
    }
  }
  return set;
};

const fetchSomaticMutationList = async (
  firebaseGeneService: FirebaseGeneService,
  isGermline: boolean,
  hugoSymbol: string,
  dataType: DataImportType,
): Promise<{
  mutations: MutationList;
  vus: VusObjList;
  somaticVariantSet?: Set<string>;
  somaticVusVariantSet?: Set<string>;
}> => {
  const genePath = getFirebaseGenePath(isGermline, hugoSymbol);
  const mutations: MutationList = (await firebaseGeneService.firebaseRepository.get(`${genePath}/mutations`)).val() ?? {};
  const vus: VusObjList = (await firebaseGeneService.firebaseRepository.get(getFirebaseVusPath(isGermline, hugoSymbol))).val() ?? {};

  let somaticVariantSet: Set<string> | undefined;
  let somaticVusVariantSet: Set<string> | undefined;
  if (dataType === DataImportType.GERMLINE_MUTATION) {
    const somaticGenePath = getFirebaseGenePath(false, hugoSymbol);
    const somaticMutations: MutationList = (await firebaseGeneService.firebaseRepository.get(`${somaticGenePath}/mutations`)).val() ?? {};
    somaticVariantSet = buildSomaticVariantSet(somaticMutations);
    const somaticVus: VusObjList = (await firebaseGeneService.firebaseRepository.get(getFirebaseVusPath(false, hugoSymbol))).val() ?? {};
    somaticVusVariantSet = buildVusVariantSet(somaticVus);
  }

  return {
    mutations,
    vus,
    somaticVariantSet,
    somaticVusVariantSet,
  };
};

const getRequiredColumns = <T extends DataImportObj>(dataType: DataImportType): RequiredKeys<T>[] => {
  switch (dataType) {
    case DataImportType.GENE_GENOMIC_INDICATOR:
      return ['hugo_symbol', 'genomic_indicator'] as RequiredKeys<T>[];
    case DataImportType.GENE_SUMMARY:
    case DataImportType.GENE_BACKGROUND:
      return ['hugo_symbol', 'value'] as RequiredKeys<T>[];
    case DataImportType.SOMATIC_MUTATION:
      return ['hugo_symbol', 'alteration', 'oncogenicity'] as RequiredKeys<T>[];
    case DataImportType.GERMLINE_MUTATION:
      return ['hugo_symbol', 'alteration', 'pathogenicity'] as RequiredKeys<T>[];
    default:
      return [];
  }
};

const getOptionalColumns = <T extends DataImportObj>(dataType: DataImportType): OptionalKeys<T>[] => {
  switch (dataType) {
    case DataImportType.GENE_GENOMIC_INDICATOR:
      return ['description', 'allele_state'] as OptionalKeys<T>[];
    case DataImportType.SOMATIC_MUTATION:
      return ['name', 'protein_change', 'mutation_effect', 'description'] as OptionalKeys<T>[];
    case DataImportType.GERMLINE_MUTATION:
      return ['name', 'protein_change', 'description'] as OptionalKeys<T>[];
    default:
      return [];
  }
};

type GenomicIndicatorSaveDataFunc = (
  firebaseGeneService: FirebaseGeneService,
  isGermline: boolean,
  createGene: boolean,
  data: DataRow<GenomicIndicatorDI>,
) => Promise<DataRow<GenomicIndicatorDI>>;

type GenericGeneDataSaveDataFunc = (
  firebaseGeneService: FirebaseGeneService,
  firebaseGeneReviewService: FirebaseGeneReviewService,
  isGermline: boolean,
  createGene: boolean,
  data: DataRow<GenericDI>,
) => Promise<DataRow<GenericDI>>;

type MutationSaveDataFunc<T> = (
  authStore,
  firebaseGeneService,
  firebaseGeneReviewService,
  firebaseMetaService,
  alterationStore,
  isGermline,
  createGene,
  data,
  mutationList: MutationList,
  vusList: VusObjList,
) => Promise<DataRow<T>>;

type DataImportTypeSaveDataFunc = {
  [DataImportType.GENE_GENOMIC_INDICATOR]: GenomicIndicatorSaveDataFunc;
  [DataImportType.GENE_SUMMARY]: GenericGeneDataSaveDataFunc;
  [DataImportType.GENE_BACKGROUND]: GenericGeneDataSaveDataFunc;
  [DataImportType.GERMLINE_MUTATION]: MutationSaveDataFunc<GermlineMutationDI>;
  [DataImportType.SOMATIC_MUTATION]: MutationSaveDataFunc<SomaticMutationDI>;
};

const saveDataToFirebase: {
  [key in DataImportType]: key extends keyof DataImportTypeSaveDataFunc ? DataImportTypeSaveDataFunc[key] : null;
} = {
  async [DataImportType.GENE_GENOMIC_INDICATOR](firebaseGeneService, isGermline, createGene, data) {
    const hugoSymbol = data.data.hugo_symbol.trim();
    return {
      data: data.data,
      ...(await saveGenomicIndicator(firebaseGeneService, data, hugoSymbol, isGermline, createGene)),
    };
  },
  async [DataImportType.GENE_SUMMARY](firebaseGeneService, firebaseGeneReviewService, isGermline, createGene, data) {
    return {
      data: data.data,
      ...(await saveGenericGeneData(firebaseGeneService, firebaseGeneReviewService, isGermline, createGene, 'summary', data)),
    };
  },
  async [DataImportType.GENE_BACKGROUND](firebaseGeneService, firebaseGeneReviewService, isGermline, createGene, data) {
    return {
      data: data.data,
      ...(await saveGenericGeneData(firebaseGeneService, firebaseGeneReviewService, isGermline, createGene, 'background', data)),
    };
  },
  async [DataImportType.SOMATIC_MUTATION](
    authStore,
    firebaseGeneService,
    firebaseGeneReviewService,
    firebaseMetaService,
    alterationStore,
    isGermline,
    createGene,
    data,
    mutationList: MutationList,
    vusList: VusObjList,
  ) {
    return {
      data: data.data,
      ...(await saveMutation(
        authStore,
        firebaseGeneService,
        firebaseGeneReviewService,
        firebaseMetaService,
        alterationStore,
        isGermline,
        createGene,
        data as DataRow<GermlineMutationDI>,
        mutationList,
        vusList,
      )),
    };
  },
  async [DataImportType.GERMLINE_MUTATION](
    authStore,
    firebaseGeneService,
    firebaseGeneReviewService,
    firebaseMetaService,
    annotateAlterations,
    isGermline,
    createGene,
    data,
    mutationList: MutationList,
    vusList: VusObjList,
  ) {
    return {
      data: data.data,
      ...(await saveMutation(
        authStore,
        firebaseGeneService,
        firebaseGeneReviewService,
        firebaseMetaService,
        annotateAlterations,
        isGermline,
        createGene,
        data as DataRow<GermlineMutationDI>,
        mutationList,
        vusList,
      )),
    };
  },
};

const CurationDataImportTab = observer(
  ({ authStore, firebaseGeneService, firebaseGeneReviewService, firebaseMetaService, alterationStore }: ICurationToolsTabProps) => {
    const [numImported, setNumImported] = useState(0);
    const [isGermline, setIsGermline] = useState(false);
    const [createGene, setCreateGene] = useState(false);
    const [selectedDataTypeOption, setSelectedDateTypeOption] = useState<DataImportTypeSelectOption | null>(null);
    const [fileHeaders, setFileHeaders] = useState<string[]>([]);
    const [ignoredFileCols, setIgnoredFileCols] = useState<string[]>([]);
    const [fileRows, setFileRows] = useState<DataRow<DataImportObj>[]>([]);
    const [fileUploadErrorMsg, setFileUploadErrorMsg] = useState('');
    const [hasFileUploadParseError, setHasFileUploadParseError] = useState(false);
    const [importStatus, setImportStatus] = useState<'' | 'uploaded' | 'importing' | 'imported' | 'error'>('');
    const fileUploadInputRef = useRef<HTMLInputElement>(null);
    const IMPORT_STATUS_HEADER_KEY = 'status';
    const IMPORT_STATUS_ERR_MSG_HEADER_KEY = 'message';
    const ROW_COLUMN_KEY = 'row_id';

    // Initiate a file reader and attach the onload event after uploading the file from the user
    const fileReader = new FileReader();
    fileReader.onload = event => {
      setFileUploadErrorMsg('');
      const text = (event.target?.result ?? '') as string;
      tsvFileToArray(text);
    };

    const requiredCols: RequiredKeys<DataImportObj>[] =
      selectedDataTypeOption !== null ? getRequiredColumns(selectedDataTypeOption.value) : [];
    const optionalCols: OptionalKeys<DataImportObj>[] =
      selectedDataTypeOption !== null ? getOptionalColumns(selectedDataTypeOption.value) : [];

    // reset import status after changing gene type and data type
    useEffect(() => {
      resetFileStatus();
    }, [isGermline, selectedDataTypeOption]);

    const resetFileStatus = () => {
      setFileUploadErrorMsg('');
      setImportStatus('');
      setFileHeaders([]);
      setIgnoredFileCols([]);
      setFileRows([]);
      setHasFileUploadParseError(false);

      if (fileUploadInputRef.current) {
        fileUploadInputRef.current.value = '';
      }
    };

    const tsvFileToArray = (fileString: string) => {
      const contentList = tsvToArray(fileString);

      const { headers, errors, ignoredCols } = validateHeaders(
        contentList[0] ?? [],
        requiredCols.map(col => col.toString()),
        optionalCols.map(col => col.toString()),
      );
      const rows = contentList.slice(1);

      if (errors.length > 0) {
        setFileUploadErrorMsg(errors.join(' '));
        // Clear the previous file, otherwise it could still be imported while the error is about the new file
        setFileHeaders([]);
        setFileRows([]);
        setIgnoredFileCols([]);
        setHasFileUploadParseError(false);
        return;
      }
      setFileHeaders(headers);
      setIgnoredFileCols(ignoredCols);

      let hasParsingError = false;
      const content = rows.map((row, rowIndex) => {
        const obj = headers.reduce(
          (object, header, index) => {
            let columnValue = (row[index] || '').trim();
            if (columnValue.startsWith('"') && columnValue.endsWith('"')) {
              columnValue = columnValue.substring(1, columnValue.length - 1);
            }
            object.data[header] = columnValue;

            // Check if a required column is missing its value
            if (requiredCols.some(col => header === col.toString()) && columnValue === '') {
              object.status = 'error';
              object.message = 'Missing required value(s)';
              hasParsingError = true;
            }

            return object;
          },
          {
            data: {},
            status: 'initialized',
            message: '',
          } as DataRow<DataImportObj>,
        );

        obj.data[ROW_COLUMN_KEY] = `${rowIndex + 1}`;
        return obj;
      });
      setHasFileUploadParseError(hasParsingError);
      setFileRows(content);
    };

    const onFileUpload = e => {
      if (e.target.files.length === 0) {
        setFileUploadErrorMsg('No file is selected.');
      } else if (e.target.files.length > 1) {
        setFileUploadErrorMsg('We only support uploading one file at a time.');
      } else {
        setImportStatus('uploaded');
        fileReader.readAsText(e.target.files[0]);
      }
    };

    const getImportStatusIcon = (status: ImportStatus, message?: string) => {
      let siStatus: undefined | Status;
      switch (status) {
        case 'complete':
          siStatus = 'success';
          break;
        case 'error':
          siStatus = 'fail';
          break;
        case 'warning':
          siStatus = 'warning';
          break;
        case 'initialized':
          return 'Parsed';
        default:
          break;
      }
      if (siStatus) {
        return <StatusIcon className={siStatus} type={message ? 'tooltip' : undefined} status={siStatus} message={message} />;
      } else {
        return <></>;
      }
    };

    const onImportConfirm = async () => {
      if (!authStore || !firebaseGeneService || !firebaseGeneReviewService || !firebaseMetaService || !selectedDataTypeOption) {
        return;
      }
      setImportStatus('importing');

      // initiate file rows
      for (let i = 0; i < fileRows.length; i++) {
        const row = fileRows[i];
        // clean up the import status fields before importing
        row.message = '';
        row.status = 'initialized';
      }

      // Validate the genes in batch
      const geneGroups = groupBy(fileRows, row => row.data.hugo_symbol);

      try {
        for (const [hugoSymbol, group] of Object.entries(geneGroups)) {
          const status = await geneCheck(firebaseGeneService, isGermline, createGene, hugoSymbol, () =>
            Promise.resolve(new DataImportStatus()),
          );
          if (status.status !== 'error') {
            const mutationContext = await fetchSomaticMutationList(
              firebaseGeneService,
              isGermline,
              hugoSymbol,
              selectedDataTypeOption.value,
            );
            const { mutations, vus, somaticVariantSet, somaticVusVariantSet } = mutationContext;

            for (let i = 0; i < group.length; i++) {
              const row = group[i];
              if (selectedDataTypeOption.value === DataImportType.GERMLINE_MUTATION && isMutationRow(row)) {
                const proteinChange = row.data.protein_change;
                const alteration = row.data.alteration;
                const candidates = splitVariantName(proteinChange || alteration);
                let matchLabel = 'No';
                if (candidates.length === 0) {
                  matchLabel = 'Unknown';
                } else if (somaticVariantSet && candidates.some(key => somaticVariantSet.has(key))) {
                  matchLabel = 'Mutation';
                } else if (somaticVusVariantSet && candidates.some(key => somaticVusVariantSet.has(key))) {
                  matchLabel = 'VUS';
                }
                row.data[SOMATIC_MATCH_HEADER_KEY] = matchLabel;
              }
              switch (selectedDataTypeOption.value) {
                case DataImportType.GENE_SUMMARY:
                case DataImportType.GENE_BACKGROUND:
                  group[i] = await saveDataToFirebase[selectedDataTypeOption.value](
                    firebaseGeneService,
                    firebaseGeneReviewService,
                    isGermline,
                    createGene,
                    group[i] as DataRow<GenericDI>,
                  );
                  break;
                case DataImportType.GENE_GENOMIC_INDICATOR:
                  group[i] = await saveDataToFirebase[DataImportType.GENE_GENOMIC_INDICATOR](
                    firebaseGeneService,
                    isGermline,
                    createGene,
                    group[i] as DataRow<GenomicIndicatorDI>,
                  );
                  break;
                case DataImportType.SOMATIC_MUTATION:
                case DataImportType.GERMLINE_MUTATION:
                  group[i] = await saveDataToFirebase[selectedDataTypeOption.value](
                    authStore,
                    firebaseGeneService,
                    firebaseGeneReviewService,
                    firebaseMetaService,
                    alterationStore,
                    isGermline,
                    createGene,
                    group[i],
                    mutations,
                    vus,
                  );
                  break;
                default:
                  break;
              }
              setNumImported(prev => prev + 1);
            }
          } else {
            group.forEach(row => {
              row.status = status.status;
              row.message = status.message;
            });
            setNumImported(prev => prev + group.length);
          }
        }
      } catch (error) {
        setImportStatus('error');
        notifyError(
          new SentryError('Failed to import data', {
            errorMessage: (error as { message: string }).message,
            errorStack: (error as { stack: string }).stack,
          }),
        );
        return;
      }
      setFileRows(_.flatten(_.values(geneGroups)));

      setImportStatus('imported');
      notifySuccess('Finished importing', { position: 'top-right' });
    };

    const getTableColumns = () => {
      const columns: FilterableColumn<DataImportObj>[] = [
        {
          disableHeaderFiltering: true,
          accessor: ROW_COLUMN_KEY,
          Header: 'Row #',
          maxWidth: 60,
        },
      ];
      if (importStatus === 'imported' || importStatus === 'uploaded') {
        columns.push({
          accessor: IMPORT_STATUS_HEADER_KEY,
          Header: importStatus === 'imported' ? 'Import Status' : 'Upload Status',
          maxWidth: 120,
          disableHeaderFiltering: true,
          Cell(data) {
            return (
              <div className={'text-center'}>
                {getImportStatusIcon(data.original[IMPORT_STATUS_HEADER_KEY], data.original[IMPORT_STATUS_ERR_MSG_HEADER_KEY])}
              </div>
            );
          },
        });
      }
      if (selectedDataTypeOption?.value === DataImportType.GERMLINE_MUTATION && importStatus === 'imported') {
        columns.push({
          accessor: SOMATIC_MATCH_HEADER_KEY,
          Header: (
            <div className="d-flex align-items-center">
              <span>{SOMATIC_MATCH_HEADER_LABEL}</span>
              <span className="ms-1">
                <InfoIcon
                  placement="top"
                  overlay={
                    <div>
                      <div>
                        <b>Mutation</b>: Found in somatic mutations list for this gene.
                      </div>
                      <div>
                        <b>VUS</b>: Found in somatic VUS list for this gene.
                      </div>
                      <div>
                        <b>No</b>: Not found in somatic mutations or VUS lists.
                      </div>
                      <div>
                        <b>Unknown</b>: Missing or empty protein change.
                      </div>
                    </div>
                  }
                />
              </span>
            </div>
          ),
          maxWidth: 140,
          disableHeaderFiltering: true,
        });
      }
      columns.push(
        ...fileHeaders.map(header => {
          const isAlterationColumn = header === ALTERATION_HEADER_KEY;
          return {
            disableHeaderFiltering: true,
            accessor: header,
            Header: header,
            // the normalized badge sits next to the value, so the column needs room for both on one line
            ...(isAlterationColumn ? { minWidth: 220 } : {}),
            onSearchFilter: (data, keyword) => filterByKeyword(data[header], keyword),
            Cell({ value, original }: CellInfo) {
              const originalAlteration = isAlterationColumn ? original[ORIGINAL_ALTERATION_KEY] : undefined;
              if (!originalAlteration) {
                return <LongText text={value} cutoff={LONG_TEXT_CUTOFF_COMPACT}></LongText>;
              }
              return (
                <div className={'d-flex align-items-center'}>
                  <LongText text={value} cutoff={LONG_TEXT_CUTOFF_COMPACT}></LongText>
                  <DefaultBadge
                    color={'warning'}
                    className={'flex-shrink-0'}
                    tooltipOverlay={<div>Normalized from {originalAlteration}</div>}
                  >
                    Normalized
                  </DefaultBadge>
                </div>
              );
            },
          };
        }),
      );
      return columns;
    };

    const currentImportProgressPercent = Math.round((numImported / (fileRows.length ?? 1)) * 100);

    function handleDownload() {
      const columns = getTableColumns();
      const headerRow = columns.map(column => column.Header).join('\t');
      const dataRows: string[] = [];
      for (const data of fileRows) {
        const dataRow: string[] = [];
        for (const column of columns) {
          if (column.accessor) {
            if (column.accessor === IMPORT_STATUS_HEADER_KEY) {
              dataRow.push(`${data.data[IMPORT_STATUS_HEADER_KEY]}: ${data.data[IMPORT_STATUS_ERR_MSG_HEADER_KEY]}`);
            } else {
              dataRow.push(data.data[column.accessor.toString()]);
            }
          }
        }
        dataRows.push(dataRow.join('\t'));
      }
      const tsvContent = [headerRow, ...dataRows].join('\n');
      downloadFile('import_status.tsv', tsvContent);
    }

    return (
      <div className={'mb-5'}>
        <Row>
          <Col>
            <div className={'d-flex flex-wrap align-items-center'}>
              <Select
                id={DATA_IMPORT_GENETIC_TYPE_SELECT_ID}
                instanceId={DATA_IMPORT_GENETIC_TYPE_SELECT_ID}
                styles={{
                  container: base => ({
                    ...base,
                    minWidth: 150,
                    marginRight: '0.5rem',
                  }),
                }}
                className={'mb-2'}
                options={[
                  {
                    label: 'Somatic',
                    value: 'somatic',
                  },
                  {
                    label: 'Germline',
                    value: 'germline',
                  },
                ]}
                isSearchable={false}
                defaultValue={{ value: 'somatic', label: 'Somatic' }}
                onChange={option => {
                  setIsGermline(option?.value === 'germline');
                  setSelectedDateTypeOption(null);
                }}
              ></Select>
              <Select
                id={DATA_IMPORT_DATA_TYPE_SELECT_ID}
                instanceId={DATA_IMPORT_DATA_TYPE_SELECT_ID}
                value={selectedDataTypeOption}
                options={getSelectOptions(isGermline)}
                className={'mb-2 me-2'}
                onChange={option => setSelectedDateTypeOption(option)}
                isClearable
                placeholder={'Select data type to import'}
              ></Select>
              <div className={'mb-2 nowrap'}>
                <Input
                  type="checkbox"
                  name="createGene"
                  id={'DI-createGene'}
                  value="Error"
                  checked={createGene}
                  onClick={() => setCreateGene(!createGene)}
                />
                <Label check for={'DI-createGene'} className={'ms-1'}>
                  Create gene if not exist
                </Label>
              </div>
            </div>
          </Col>
        </Row>
        {selectedDataTypeOption !== null && (
          <Row>
            <Col>
              <div>
                <Alert color={'warning'} className={'mt-3'} id={DATA_IMPORT_FILE_FORMAT_WARNING_ALERT_ID}>
                  Please upload file that is tab delimited only. The file needs to include the headers as the first row.
                </Alert>
                <Alert className={'mt-3'}>
                  <div id={DATA_IMPORT_REQUIRED_COLUMNS_INFO_ALERT_ID}>
                    The following columns are required <b>{requiredCols.join(', ')}</b>
                  </div>
                  {optionalCols.length > 0 && (
                    <div id={DATA_IMPORT_OPTIONAL_COLUMNS_INFO_ALERT_ID}>
                      The following columns are optional <b>{optionalCols.join(', ')}</b>
                    </div>
                  )}
                </Alert>
                <div className={'d-flex'}>
                  <InputGroup>
                    <Input
                      id={DATA_IMPORT_FILE_UPLOAD_INPUT_ID}
                      name="file"
                      type="file"
                      onChange={onFileUpload}
                      innerRef={fileUploadInputRef}
                    />
                    <Button color="secondary" onClick={resetFileStatus}>
                      Clear
                    </Button>
                  </InputGroup>
                </div>
                {fileUploadErrorMsg && (
                  <Alert color={'danger'} className={'mt-3'}>
                    {fileUploadErrorMsg}
                  </Alert>
                )}
                {ignoredFileCols.length > 0 && (
                  <Alert color={'warning'} className={'mt-3'}>
                    The following columns are not supported and will not be imported <b>{ignoredFileCols.join(', ')}</b>
                  </Alert>
                )}
                {hasFileUploadParseError && (
                  <Alert color={'danger'} className={'mt-3'}>
                    <div id={DATA_IMPORT_MISSING_REQUIRED_VALUES_INFO_ALERT_ID}>
                      {"Some rows in your TSV file have issues, possibly due to missing required values. Tip: Sort 'Upload Status' column"}
                    </div>
                  </Alert>
                )}
              </div>
            </Col>
          </Row>
        )}

        {fileRows.length > 0 && (
          <>
            <Row>
              <Col className={'mt-3'} id={DATA_IMPORT_DATA_TABLE_ID}>
                <OncoKBTable
                  columns={getTableColumns()}
                  data={fileRows.map(row => {
                    const dataRow = row.data;
                    dataRow[IMPORT_STATUS_HEADER_KEY] = row.status;
                    dataRow[IMPORT_STATUS_ERR_MSG_HEADER_KEY] = row.message;
                    return dataRow;
                  })}
                  showPagination
                  defaultPageSize={5}
                  handleDownload={handleDownload}
                />
              </Col>
            </Row>
            {(importStatus === 'importing' || importStatus === 'error') && (
              <div className="progress mt-2" style={{ height: '25px' }}>
                <div
                  className={`progress-bar progress-bar-striped progress-bar-animated ${importStatus === 'error' ? 'bg-danger' : ''}`}
                  role="progressbar"
                  style={{ width: `${currentImportProgressPercent}%` }}
                >
                  {currentImportProgressPercent}%
                </div>
              </div>
            )}
            <Row>
              <Col className={'d-flex justify-content-md-end mt-2'}>
                <AsyncSaveButton
                  id={DATA_IMPORT_IMPORT_BUTTON_ID}
                  isSavePending={importStatus === 'importing'}
                  onClick={onImportConfirm}
                  confirmText={'Import'}
                  disabled={
                    isGermline === undefined ||
                    selectedDataTypeOption === null ||
                    fileRows.length === 0 ||
                    importStatus === 'importing' ||
                    hasFileUploadParseError
                  }
                />
              </Col>
            </Row>
          </>
        )}
      </div>
    );
  },
);

const mapStoreToProps = ({
  authStore,
  firebaseGeneService,
  firebaseGeneReviewService,
  firebaseMetaService,
  alterationStore,
}: IRootStore) => ({
  authStore,
  firebaseGeneService,
  firebaseGeneReviewService,
  firebaseMetaService,
  alterationStore,
});

type StoreProps = Partial<ReturnType<typeof mapStoreToProps>>;

export default componentInject(mapStoreToProps)(CurationDataImportTab);
