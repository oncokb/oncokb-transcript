import { Alteration, Mutation } from 'app/shared/model/firebase/firebase.model';
import { isNumber } from 'react-jhipster';
import { AlterationAnnotationStatus, AlterationTypeEnum, Gene as ApiGene } from 'app/shared/api/generated/curation';

export type AlterationData = {
  type: AlterationTypeEnum;
  alteration: string;
  name: string;
  consequence: string;
  comment: string;
  excluding: AlterationData[];
  genes?: ApiGene[];
  proteinChange?: string;
  proteinStart?: number;
  proteinEnd?: number;
  refResidues?: string;
  varResidues?: string;
  warnings?: string[];
  error?: string;
  alterationFieldValueWhileFetching?: string;
  atypicalCandidate?: boolean;
  annotatedType?: AlterationTypeEnum;
  annotatedConsequence?: string;
  notAtypicalConfirmed?: boolean;
};

export function getAtypicalMutationErrors(alterationData: AlterationData[]): string[] {
  if (alterationData.length !== 1) {
    return ['An atypical mutation can only have one alteration'];
  }
  return [];
}

export function getAtypicalMutationWarning(
  mutationToEdit: Mutation | null,
  alterationData: AlterationData[],
  isAtypical: boolean,
): string | undefined {
  const newMutationName = alterationData.map(alteration => getFullAlterationName(alteration)).join(', ');
  if (isAtypical && !mutationToEdit?.atypical && alterationData.length === 1) {
    const isRenamed = !!mutationToEdit && !mutationToEdit.name_review?.added && mutationToEdit.name !== newMutationName;
    return isRenamed
      ? `${mutationToEdit.name} will be renamed to ${newMutationName}. After review, its name should not be changed unless it is unlocked`
      : `After review, ${newMutationName} should not be renamed unless it is unlocked`;
  }
  return undefined;
}

export function getUndecidedAtypicalCandidates(alterationData: AlterationData[], isAtypical: boolean): AlterationData[] {
  if (isAtypical && alterationData.length === 1) {
    return [];
  }
  return alterationData.filter(alteration => alteration.atypicalCandidate && !alteration.notAtypicalConfirmed);
}

const toProteinPosition = (value?: number | string) => {
  if (!value || !isNumber(value)) {
    return undefined;
  }
  return Number(value);
};

export function getFullAlterationName(alterationData: AlterationData, includeVariantName = true): string {
  const variantName = includeVariantName && alterationData.name !== alterationData.alteration ? ` [${alterationData.name}]` : '';
  const excluding =
    alterationData.excluding.length > 0 ? ` {excluding ${alterationData.excluding.map(ex => ex.alteration).join(' ; ')}}` : '';
  const comment = alterationData.comment ? ` (${alterationData.comment})` : '';
  return `${alterationData.alteration}${variantName}${excluding}${comment}`;
}

export function convertEntityStatusAlterationToAlterationData(
  entityStatusAlteration: AlterationAnnotationStatus,
  alterationName: string,
  excluding: AlterationData[],
  comment: string,
  variantName?: string,
): AlterationData {
  const alteration = entityStatusAlteration.entity;
  const type = alteration?.type ?? AlterationTypeEnum.Unknown;
  const consequence = alteration?.consequence?.name ?? '';
  const alterationData: AlterationData = {
    type,
    alteration: alterationName,
    name: (variantName || alteration?.name) ?? '',
    consequence,
    comment,
    excluding,
    genes: alteration?.genes,
    proteinChange: alteration?.proteinChange,
    proteinStart: alteration?.start,
    proteinEnd: alteration?.end,
    refResidues: alteration?.refResidues,
    varResidues: alteration?.variantResidues,
    warnings: entityStatusAlteration.warning && entityStatusAlteration.messages?.length ? entityStatusAlteration.messages : undefined,
    error: entityStatusAlteration.error && entityStatusAlteration.messages?.length ? entityStatusAlteration.messages[0] : undefined,
    atypicalCandidate: entityStatusAlteration.atypicalCandidate,
    annotatedType: type,
    annotatedConsequence: consequence,
  };

  if (alteration?.alteration !== alterationName) {
    alterationData.alteration = alteration?.alteration ?? '';
  }

  return alterationData;
}

export function convertAlterationDataToAlteration(alterationData: AlterationData): Alteration {
  const alteration = new Alteration();
  alteration.type = alterationData.type;
  alteration.alteration = alterationData.alteration;
  alteration.name = getFullAlterationName(alterationData);
  alteration.proteinChange = alterationData.proteinChange || '';
  const proteinStart = toProteinPosition(alterationData.proteinStart);
  if (proteinStart !== undefined) {
    alteration.proteinStart = proteinStart;
  }
  const proteinEnd = toProteinPosition(alterationData.proteinEnd);
  if (proteinEnd !== undefined) {
    alteration.proteinEnd = proteinEnd;
  }
  alteration.refResidues = alterationData.refResidues || '';
  alteration.varResidues = alterationData.varResidues || '';
  alteration.consequence = alterationData.consequence;
  alteration.comment = alterationData.comment;
  alteration.excluding = alterationData.excluding.map(ex => convertAlterationDataToAlteration(ex));
  alteration.genes = alterationData.genes || [];
  return alteration;
}

const ATYPICAL_ALTERATION_CONSEQUENCE = 'Any';

export function convertToAtypicalAlteration(alteration: Alteration): Alteration {
  alteration.type = AlterationTypeEnum.Any;
  alteration.consequence = ATYPICAL_ALTERATION_CONSEQUENCE;
  alteration.proteinChange = '';
  delete alteration.proteinStart;
  delete alteration.proteinEnd;
  alteration.refResidues = '';
  alteration.varResidues = '';
  return alteration;
}
