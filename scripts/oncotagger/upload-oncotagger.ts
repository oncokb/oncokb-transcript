/**
 * Uploads OncoTagger gene level suggestions (gene summary, background, gene type) to Firebase,
 * where curators review them on the OncoTagger review page. Somatic only.
 *
 *   yarn oncotagger:upload --data-dir <oncotagger_outputs_YYYYMMDD> --credentials <service-account.json> [options]
 *
 * Options:
 *   --data-dir <dir>        OncoTagger output folder (contains site/data/genes and site/data/downloads/tags)
 *   --credentials <file>    Firebase service account JSON
 *   --database-url <url>    Realtime Database URL (default: oncokb-curation-dev)
 *   --batch-id <id>         Identifies this upload in suggestions and tracking (default: the data folder name)
 *   --tags-source <name>    OncoTagger tags run (default: read from site/data/downloads/README.txt)
 *   --genes <A,B,...>       Only process these genes
 *   --existing-genes-only   Do not stage suggestions for genes that are not in the curation platform yet
 *   --min-triage-level <L>  Only stage genes not in the platform whose OncoTagger triage level is L or higher
 *                           (I, II, III, IIIc, IV). Genes already in the platform are not filtered.
 *   --report <file>         Write a TSV with one row per gene and field
 *   --dry-run               Read Firebase and report, but write nothing
 *
 * What it does, per gene that exists in the curation platform and in the OncoTagger data:
 *   - Suggests summary (gene_summary.oneline) and background (gene_summary.background) only when the gene's
 *     field is empty; existing text is never replaced.
 *   - Suggests gene type (oncogene / tsg tags that OncoTagger called) when it differs from the gene's current type.
 *     Gene type is not suggested when neither role is called.
 *   - Skips a field when the suggestion matches the current value (ignoring whitespace), or when a curator
 *     already accepted / rejected it for the same batch (OncoTagger_Tracking).
 *   - Replaces the gene's pending suggestions in OncoTagger/{gene} and sets Meta/{gene}/oncoTagger.
 *     If nothing is left to suggest, any pending entry and flag for the gene are removed.
 *   - Keeps OncoTagger_Index/{gene} (used to mark genes in the "curate new gene" dropdown) in sync.
 *   - Never writes to Genes/ or to OncoTagger_Tracking/.
 *
 * Genes in the OncoTagger data that are not in the curation platform yet are NOT created. Their suggestions are
 * staged in OncoTagger/{gene} only (no Meta entry, so they do not appear in the gene list). Curators see a preview
 * when creating the gene, and creating it flags the suggestions for review.
 */
import * as fs from 'fs';
import * as path from 'path';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { Database, getDatabase } from 'firebase-admin/database';
import { OncoTaggerField, OncoTaggerTrackingEvent } from '../../src/main/webapp/app/shared/model/firebase/oncotagger.model';
import {
  CurrentGeneFields,
  RoleFlags,
  SiteGeneRecord,
  UploadFieldResult,
  TRIAGE_LEVELS,
  TriageLevel,
  buildGeneSuggestions,
  isTriageLevel,
  meetsMinTriageLevel,
  parseRoleFlagsTsv,
} from '../../src/main/webapp/app/shared/util/firebase/oncotagger-upload-builder';

// Same paths as FB_COLLECTION in src/main/webapp/app/config/constants/firebase.ts
const PATHS = {
  GENES: 'Genes',
  META: 'Meta',
  ONCOTAGGER: 'OncoTagger',
  ONCOTAGGER_TRACKING: 'OncoTagger_Tracking',
  ONCOTAGGER_INDEX: 'OncoTagger_Index',
};
const IGNORED_META_KEYS = new Set(['collaborators', 'undefined']);
const DEFAULT_DATABASE_URL = 'https://oncokb-curation-dev-9fa01-default-rtdb.firebaseio.com';
const READ_CONCURRENCY = 25;
const GENES_PER_WRITE = 100;

type Args = {
  dataDir: string;
  credentials: string;
  databaseUrl: string;
  batchId: string;
  tagsSource?: string;
  genes?: Set<string>;
  existingGenesOnly: boolean;
  minTriageLevel?: TriageLevel;
  report?: string;
  dryRun: boolean;
};

type GeneOutcome = {
  gene: string;
  results: UploadFieldResult[];
  // write / clear: gene in the platform. stage: gene not in the platform yet, suggestions stored without a Meta flag.
  action: 'write' | 'clear' | 'stage' | 'none';
  isNewGene?: boolean;
};

const usage = () => {
  // eslint-disable-next-line no-console
  console.error(
    'Usage: yarn oncotagger:upload --data-dir <dir> --credentials <service-account.json> [--dry-run] [--genes A,B] [--report out.tsv]',
  );
  process.exit(1);
};

const parseArgs = (argv: string[]): Args => {
  const values: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) usage();
    const key = arg.slice(2);
    if (key === 'dry-run' || key === 'existing-genes-only') {
      values[key] = true;
    } else {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) usage();
      values[key] = value;
    }
  }
  const dataDir = values['data-dir'] as string | undefined;
  const credentials = values['credentials'] as string | undefined;
  if (!dataDir || !credentials) usage();
  const minTriageLevel = values['min-triage-level'] as string | undefined;
  if (minTriageLevel !== undefined && !isTriageLevel(minTriageLevel)) {
    // eslint-disable-next-line no-console
    console.error(`--min-triage-level must be one of ${TRIAGE_LEVELS.join(', ')}`);
    process.exit(1);
  }
  return {
    dataDir: path.resolve(dataDir!),
    credentials: path.resolve(credentials!),
    databaseUrl: (values['database-url'] as string) ?? DEFAULT_DATABASE_URL,
    batchId: (values['batch-id'] as string) ?? path.basename(path.resolve(dataDir!)),
    tagsSource: values['tags-source'] as string | undefined,
    genes: values['genes'] ? new Set((values['genes'] as string).split(',').map(gene => gene.trim())) : undefined,
    report: values['report'] ? path.resolve(values['report'] as string) : undefined,
    existingGenesOnly: values['existing-genes-only'] === true,
    minTriageLevel,
    dryRun: values['dry-run'] === true,
  };
};

const log = (...messages: unknown[]) => {
  // eslint-disable-next-line no-console
  console.log(...messages);
};

const loadSiteRecords = (dataDir: string) => {
  const genesDir = path.join(dataDir, 'site', 'data', 'genes');
  const records = new Map<string, SiteGeneRecord>();
  for (const file of fs.readdirSync(genesDir).filter(name => name.endsWith('.json'))) {
    const shard = JSON.parse(fs.readFileSync(path.join(genesDir, file), 'utf8')) as Record<string, SiteGeneRecord>;
    Object.entries(shard).forEach(([gene, record]) => records.set(gene, record));
  }
  return records;
};

const loadRoleFlags = (dataDir: string, tag: 'oncogene' | 'tsg') => {
  const file = path.join(dataDir, 'site', 'data', 'downloads', 'tags', `${tag}.tsv`);
  return parseRoleFlagsTsv(fs.readFileSync(file, 'utf8'));
};

const readTagsSource = (dataDir: string) => {
  const readme = path.join(dataDir, 'site', 'data', 'downloads', 'README.txt');
  if (!fs.existsSync(readme)) return undefined;
  return /tags: runs\/([A-Za-z0-9_.-]+?)\.?(\s|$)/.exec(fs.readFileSync(readme, 'utf8'))?.[1];
};

const inBatches = async <T, R>(items: T[], size: number, fn: (item: T) => Promise<R>) => {
  const output: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    output.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return output;
};

const readValue = async (db: Database, refPath: string) => (await db.ref(refPath).once('value')).val();

const getPlatformGenes = async (db: Database) => {
  // Meta holds one small entry per gene and is much cheaper to read than Genes
  const meta = ((await readValue(db, PATHS.META)) ?? {}) as Record<string, { oncoTagger?: unknown }>;
  return new Map(Object.entries(meta).filter(([key]) => !IGNORED_META_KEYS.has(key)));
};

const processGene = async (
  db: Database,
  args: Args,
  gene: string,
  record: SiteGeneRecord,
  oncogeneFlags: Map<string, RoleFlags>,
  tsgFlags: Map<string, RoleFlags>,
  tagsSource: string | undefined,
  hasPendingEntry: boolean,
  updates: Record<string, unknown>,
): Promise<GeneOutcome | undefined> => {
  const genePath = `${PATHS.GENES}/${gene}`;
  const [name, summary, background, type, tracking] = await Promise.all([
    readValue(db, `${genePath}/name`),
    readValue(db, `${genePath}/summary`),
    readValue(db, `${genePath}/background`),
    readValue(db, `${genePath}/type`),
    readValue(db, `${PATHS.ONCOTAGGER_TRACKING}/${gene}`),
  ]);
  if (name === null) {
    // Meta entry without a gene, nothing to review against
    return undefined;
  }

  const reviewedFields = new Set(
    Object.values((tracking ?? {}) as Record<string, OncoTaggerTrackingEvent>)
      .filter(event => event.batchId === args.batchId)
      .map(event => event.field),
  );
  const current: CurrentGeneFields = { summary, background, type };
  const { fields, results } = buildGeneSuggestions({
    record,
    current,
    oncogeneFlags: oncogeneFlags.get(gene),
    tsgFlags: tsgFlags.get(gene),
    tagsSource,
    reviewedFields,
  });

  const uploadedAt = Date.now();
  if (Object.keys(fields).length > 0) {
    updates[`${PATHS.ONCOTAGGER}/${gene}`] = { batchId: args.batchId, uploadedAt, fields };
    updates[`${PATHS.ONCOTAGGER_INDEX}/${gene}`] = true;
    updates[`${PATHS.META}/${gene}/oncoTagger`] = { pending: true, uploadedAt, batchId: args.batchId };
    return { gene, results, action: 'write' };
  }
  if (hasPendingEntry) {
    updates[`${PATHS.ONCOTAGGER}/${gene}`] = null;
    updates[`${PATHS.ONCOTAGGER_INDEX}/${gene}`] = null;
    updates[`${PATHS.META}/${gene}/oncoTagger`] = null;
    return { gene, results, action: 'clear' };
  }
  return { gene, results, action: 'none' };
};

const stageNewGene = (
  args: Args,
  gene: string,
  record: SiteGeneRecord,
  oncogeneFlags: Map<string, RoleFlags>,
  tsgFlags: Map<string, RoleFlags>,
  tagsSource: string | undefined,
  updates: Record<string, unknown>,
): GeneOutcome => {
  // The gene does not exist yet, so every field is empty and nothing can have been reviewed
  const { fields, results } = buildGeneSuggestions({
    record,
    current: {},
    oncogeneFlags: oncogeneFlags.get(gene),
    tsgFlags: tsgFlags.get(gene),
    tagsSource,
  });
  if (Object.keys(fields).length === 0) {
    return { gene, results, action: 'none', isNewGene: true };
  }
  updates[`${PATHS.ONCOTAGGER}/${gene}`] = { batchId: args.batchId, uploadedAt: Date.now(), fields };
  updates[`${PATHS.ONCOTAGGER_INDEX}/${gene}`] = true;
  return { gene, results, action: 'stage', isNewGene: true };
};

const writeUpdates = async (db: Database, updates: Record<string, unknown>) => {
  // Chunk so each multi-path update stays small (up to three paths per gene)
  const entries = Object.entries(updates);
  const chunkSize = GENES_PER_WRITE * 3;
  for (let i = 0; i < entries.length; i += chunkSize) {
    await db.ref().update(Object.fromEntries(entries.slice(i, i + chunkSize)));
    log(`  wrote ${Math.min(i + chunkSize, entries.length)} / ${entries.length} paths`);
  }
};

const writeReport = (file: string, outcomes: GeneOutcome[], notInData: string[]) => {
  const rows = ['gene\tin_platform\tfield\tsuggested\tskip_reason\tgene_action'];
  for (const outcome of outcomes) {
    for (const result of outcome.results) {
      rows.push(
        [
          outcome.gene,
          outcome.isNewGene ? 'no' : 'yes',
          result.field,
          result.suggested ? 'yes' : 'no',
          result.skipReason ?? '',
          outcome.action,
        ].join('\t'),
      );
    }
  }
  notInData.forEach(gene => rows.push([gene, 'yes', '', 'no', 'not_in_oncotagger_data', 'none'].join('\t')));
  fs.writeFileSync(file, rows.join('\n') + '\n');
};

const logFieldCounts = (outcomes: GeneOutcome[]) => {
  for (const field of [OncoTaggerField.SUMMARY, OncoTaggerField.BACKGROUND, OncoTaggerField.GENE_TYPE]) {
    const results = outcomes.flatMap(o => o.results).filter(r => r.field === field);
    const counts: Record<string, number> = {};
    results.forEach(r => {
      const key = r.suggested ? 'suggested' : `skipped: ${r.skipReason}`;
      counts[key] = (counts[key] ?? 0) + 1;
    });
    log(
      `  ${field}: ${Object.entries(counts)
        .map(([key, count]) => `${key} ${count}`)
        .join(', ')}`,
    );
  }
};

const summarize = (outcomes: GeneOutcome[], notInData: string[], platformGeneCount: number, args: Args, belowMinLevel: number) => {
  const existing = outcomes.filter(o => !o.isNewGene);
  log(`\nPlatform genes: ${platformGeneCount}`);
  log(`  not in OncoTagger data: ${notInData.length}`);
  log(`  processed: ${existing.length}`);
  log(`  genes with suggestions: ${existing.filter(o => o.action === 'write').length}`);
  log(`  genes whose stale pending suggestions are cleared: ${existing.filter(o => o.action === 'clear').length}`);
  logFieldCounts(existing);

  if (args.existingGenesOnly) {
    log('\nGenes not in the platform: skipped (--existing-genes-only)');
    return;
  }
  const newGenes = outcomes.filter(o => o.isNewGene);
  log(`\nOncoTagger genes not in the platform: ${newGenes.length + belowMinLevel}`);
  if (args.minTriageLevel) {
    log(`  below triage level ${args.minTriageLevel}, skipped: ${belowMinLevel}`);
  }
  log(`  staged (suggestions stored, gene not created): ${newGenes.filter(o => o.action === 'stage').length}`);
  logFieldCounts(newGenes);
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  log(`OncoTagger upload${args.dryRun ? ' (DRY RUN, nothing will be written)' : ''}`);
  log(`  data:     ${args.dataDir}`);
  log(`  database: ${args.databaseUrl}`);
  log(`  batch:    ${args.batchId}`);

  const records = loadSiteRecords(args.dataDir);
  const oncogeneFlags = loadRoleFlags(args.dataDir, 'oncogene');
  const tsgFlags = loadRoleFlags(args.dataDir, 'tsg');
  const tagsSource = args.tagsSource ?? readTagsSource(args.dataDir);
  log(`  OncoTagger genes: ${records.size}, tags source: ${tagsSource ?? 'unknown'}`);

  const serviceAccount = JSON.parse(fs.readFileSync(args.credentials, 'utf8'));
  const app = initializeApp({ credential: cert(serviceAccount), databaseURL: args.databaseUrl });
  const db = getDatabase(app);

  try {
    const platformGenes = await getPlatformGenes(db);
    let genes = [...platformGenes.keys()];
    if (args.genes) {
      const unknown = [...args.genes].filter(gene => !platformGenes.has(gene) && !records.has(gene));
      if (unknown.length > 0) log(`  in neither the curation platform nor the OncoTagger data, skipped: ${unknown.join(', ')}`);
      genes = genes.filter(gene => args.genes!.has(gene));
    }
    const notInData = genes.filter(gene => !records.has(gene));
    const candidates = genes.filter(gene => records.has(gene));

    const updates: Record<string, unknown> = {};
    const outcomes = (
      await inBatches(candidates, READ_CONCURRENCY, gene =>
        processGene(
          db,
          args,
          gene,
          records.get(gene)!,
          oncogeneFlags,
          tsgFlags,
          tagsSource,
          !!platformGenes.get(gene)?.oncoTagger,
          updates,
        ),
      )
    ).filter((outcome): outcome is GeneOutcome => outcome !== undefined);

    let belowMinLevel = 0;
    if (!args.existingGenesOnly) {
      const newGenes = [...records.keys()].filter(gene => !platformGenes.has(gene) && (!args.genes || args.genes.has(gene)));
      for (const gene of newGenes) {
        const record = records.get(gene)!;
        if (args.minTriageLevel && !meetsMinTriageLevel(record, args.minTriageLevel)) {
          belowMinLevel++;
          continue;
        }
        outcomes.push(stageNewGene(args, gene, record, oncogeneFlags, tsgFlags, tagsSource, updates));
      }
    }

    summarize(outcomes, notInData, genes.length, args, belowMinLevel);
    if (args.report) {
      writeReport(args.report, outcomes, notInData);
      log(`\nReport: ${args.report}`);
    }

    if (args.dryRun) {
      log('\nDry run: nothing was written.');
    } else if (Object.keys(updates).length > 0) {
      log('\nWriting to Firebase...');
      await writeUpdates(db, updates);
      log('Done.');
    } else {
      log('\nNothing to write.');
    }
  } finally {
    await deleteApp(app);
  }
};

main().catch(error => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
