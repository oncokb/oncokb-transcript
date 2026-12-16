import { AUTHORITIES, CURATE_NEW_GENE_TEXT, DEFAULT_ICON_SIZE, PAGE_ROUTE } from 'app/config/constants/constants';
import GeneSelect from 'app/shared/select/GeneSelect';
import { componentInject } from 'app/shared/util/typed-inject';
import { IRootStore, hasAnyAuthority } from 'app/stores';
import { observer } from 'mobx-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FaExclamationCircle } from 'react-icons/fa';
import { Button, Col, FormGroup, Input, Label, Row, Spinner } from 'reactstrap';
import { onValue, ref } from 'firebase/database';
import DefaultBadge from 'app/shared/badge/DefaultBadge';
import './curation-tools-tab.scss';
import { MetaCollection } from 'app/shared/model/firebase/firebase.model';
import SaveGeneButton from 'app/shared/button/SaveGeneButton';
import { auditClient } from 'app/shared/api/clients';
import { notifyError, notifyInfo } from 'app/oncokb-commons/components/util/NotificationUtils';
import { downloadFile } from 'app/shared/util/file-utils';
import DefaultTooltip from 'app/shared/tooltip/DefaultTooltip';
import EvidenceDownloader from '../data-download/EvidenceDownloader';
import { getFirebaseGenePath, getFirebasePath } from 'app/shared/util/firebase/firebase-utils';
import { OncoTaggerGeneSuggestions } from 'app/shared/model/firebase/oncotagger.model';
import OncoTaggerGenePreview from 'app/pages/curation/oncotagger/OncoTaggerGenePreview';

export interface IGeneListPageToolsTab extends StoreProps {
  metaData: MetaCollection | null;
}

function GeneListPageToolsTab({ metaData, isDev, createGene, getGeneObject, firebaseDb }: IGeneListPageToolsTab) {
  const selectedGene = useRef<string>();
  const [createButtonDisabled, setCreateButtonDisabled] = useState(true);
  const [showGeneExistsWarning, setShowGeneExistsWarning] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [isCheckingGeneExists, setIsCheckingGeneExists] = useState(false);
  const [oncoTaggerIndex, setOncoTaggerIndex] = useState<Record<string, boolean>>({});
  const [onlyOncoTaggerGenes, setOnlyOncoTaggerGenes] = useState(false);

  useEffect(() => {
    if (!firebaseDb) {
      return;
    }
    return onValue(ref(firebaseDb, getFirebasePath('ONCOTAGGER_INDEX')), snapshot => setOncoTaggerIndex(snapshot.val() ?? {}));
  }, [firebaseDb]);

  // Genes with OncoTagger data that are not in the curation platform yet, ie. the ones that can be created
  const newOncoTaggerGenes = useMemo(
    () => Object.keys(oncoTaggerIndex).filter(gene => oncoTaggerIndex[gene] && !metaData?.[gene]),
    [oncoTaggerIndex, metaData],
  );

  const getOncoTaggerBadge = (hugoSymbol: string) =>
    oncoTaggerIndex[hugoSymbol] ? (
      <DefaultBadge square color="info" className="ms-2" style={{ fontSize: '0.7rem' }}>
        OncoTagger
      </DefaultBadge>
    ) : undefined;

  // undefined: not looked up (no gene selected, or the gene already exists)
  const [oncoTaggerSuggestions, setOncoTaggerSuggestions] = useState<OncoTaggerGeneSuggestions | null | undefined>(undefined);

  async function loadOncoTaggerSuggestions(gene: string) {
    try {
      const snapshot = await getGeneObject?.(getFirebasePath('ONCOTAGGER_GENE', gene));
      // Ignore the response if the curator picked another gene in the meantime
      if (selectedGene.current === gene) {
        setOncoTaggerSuggestions((snapshot?.val() as OncoTaggerGeneSuggestions | null) ?? null);
      }
    } catch (error) {
      notifyError(error, 'Issue checking OncoTagger data for the gene');
    }
  }

  async function handleChangeSelectedGene(option) {
    const gene = option?.label;
    selectedGene.current = gene;
    setOncoTaggerSuggestions(undefined);

    if (!gene) {
      setCreateButtonDisabled(true);
      setShowGeneExistsWarning(false);
      setIsCheckingGeneExists(false);
      return;
    }

    if (metaData && Object.keys(metaData).includes(gene)) {
      setCreateButtonDisabled(true);
      setShowGeneExistsWarning(true);
      setIsCheckingGeneExists(false);
      return;
    }

    setCreateButtonDisabled(true);
    setShowGeneExistsWarning(false);
    setIsCheckingGeneExists(true);

    try {
      const snapshot = await getGeneObject?.(getFirebaseGenePath(false, gene));
      if (snapshot?.exists()) {
        setCreateButtonDisabled(true);
        setShowGeneExistsWarning(true);
      } else {
        setCreateButtonDisabled(false);
        setShowGeneExistsWarning(false);
        loadOncoTaggerSuggestions(gene);
      }
    } catch (error) {
      notifyError(error, 'Issue checking whether gene already exists');
      setCreateButtonDisabled(true);
      setShowGeneExistsWarning(false);
    } finally {
      setIsCheckingGeneExists(false);
    }
  }

  async function handleCreateGene() {
    if (selectedGene.current !== undefined) {
      await createGene?.(selectedGene.current, false, `${PAGE_ROUTE.CURATION}/${selectedGene.current}/somatic`);
    }
  }

  async function fetchNewlyReleasedGenes() {
    setDownloadPending(true);
    try {
      const newGenesResp = await auditClient.getNewlyReleasedGenes();
      const newGenes = newGenesResp.data ?? [];
      if (newGenes.length === 0) {
        notifyInfo(
          'No new genes released. If you believe this is an error, please check if the gene is released. Otherwise, contact developer.',
        );
        return;
      }

      const somaticGenes = newGenes.filter(entry => entry.releaseType === 'SOMATIC').map(entry => entry.hugoSymbol);
      const germlineGenes = newGenes.filter(entry => entry.releaseType === 'GERMLINE').map(entry => entry.hugoSymbol);
      const maxRows = Math.max(somaticGenes.length, germlineGenes.length);

      const fileContent = [
        `Addition of ${somaticGenes.length} somatic and ${germlineGenes.length} germline new genes`,
        'Somatic Gene\tGermline Gene',
        ...Array.from({ length: maxRows }).map((_, idx) => `${somaticGenes[idx] ?? ''}\t${germlineGenes[idx] ?? ''}`),
      ].join('\n');
      downloadFile(`new-gene-releases-${new Date().getTime().toString()}`, fileContent);
    } catch (error) {
      notifyError(error, 'Issue fetching newly released gene list');
    } finally {
      setDownloadPending(false);
    }
  }

  return (
    <>
      <Row>
        <Col className="mb-3">
          <div>
            <h6 className="mb-2">{CURATE_NEW_GENE_TEXT}</h6>
            <FormGroup check className="mb-2">
              <Input
                id="only-oncotagger-genes"
                type="checkbox"
                checked={onlyOncoTaggerGenes}
                onChange={event => setOnlyOncoTaggerGenes(event.target.checked)}
              />
              <Label check for="only-oncotagger-genes">
                Only genes with OncoTagger data ({newOncoTaggerGenes.length})
              </Label>
            </FormGroup>
            <div className="mb-2">
              <GeneSelect
                onChange={handleChangeSelectedGene}
                getOptionBadge={getOncoTaggerBadge}
                restrictToHugoSymbols={onlyOncoTaggerGenes ? newOncoTaggerGenes : undefined}
              />
            </div>
            {selectedGene.current && oncoTaggerSuggestions !== undefined && (
              <OncoTaggerGenePreview hugoSymbol={selectedGene.current} suggestions={oncoTaggerSuggestions} />
            )}
            <div className={`d-flex align-items-center ${showGeneExistsWarning ? 'justify-content-between' : 'justify-content-end'}`}>
              {showGeneExistsWarning && (
                <div className="error-message me-2">
                  <FaExclamationCircle className="me-2" size={DEFAULT_ICON_SIZE} color="danger" />
                  <span>Gene already exists</span>
                </div>
              )}
              <Button color="primary" disabled={createButtonDisabled || isCheckingGeneExists} onClick={handleCreateGene}>
                {isCheckingGeneExists && <Spinner size="sm" className="me-2" />}
                Create
              </Button>
            </div>
          </div>
        </Col>
      </Row>
      <Row className="pt-3 border-top mb-3">
        <div>
          <h6 className="mb-2">Download Latest Data</h6>
          <EvidenceDownloader />
        </div>
      </Row>
      {isDev && (
        <Row className="pt-3 border-top mb-3">
          <DefaultTooltip overlay={<span>Developers: use ArgoCD to trigger a cronjob to refresh</span>}>
            <div>
              <SaveGeneButton disabled />
            </div>
          </DefaultTooltip>
        </Row>
      )}
      <Row>
        <Col>
          <DefaultTooltip
            overlay={'Click this button to download a file containing a list of newly released genes since the last OncoKB data release.'}
            mouseEnterDelay={0.25}
          >
            <Button color="primary" outline onClick={fetchNewlyReleasedGenes} disabled={downloadPending}>
              {downloadPending && <Spinner size="sm" className="me-2" />}
              Download New Genes List
            </Button>
          </DefaultTooltip>
        </Col>
      </Row>
    </>
  );
}

const mapStoreToProps = ({ firebaseGeneService, firebaseAppStore, authStore, routerStore }: IRootStore) => ({
  firebaseDb: firebaseAppStore.firebaseDb,
  createGene: firebaseGeneService.createGene,
  getGeneObject: firebaseGeneService.getObject,
  isDev: hasAnyAuthority(authStore.account.authorities, [AUTHORITIES.DEV]),
});

type StoreProps = Partial<ReturnType<typeof mapStoreToProps>>;

export default componentInject(mapStoreToProps)(observer(GeneListPageToolsTab));
