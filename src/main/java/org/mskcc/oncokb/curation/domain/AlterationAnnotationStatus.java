package org.mskcc.oncokb.curation.domain;

import org.mskcc.oncokb.curation.domain.dto.AnnotationDTO;

public class AlterationAnnotationStatus extends EntityStatus<Alteration> {

    String queryId;

    AnnotationDTO annotation = new AnnotationDTO();

    boolean atypicalCandidate = false;

    public String getQueryId() {
        return queryId;
    }

    public void setQueryId(String queryId) {
        this.queryId = queryId;
    }

    public AnnotationDTO getAnnotation() {
        return annotation;
    }

    public void setAnnotation(AnnotationDTO annotation) {
        this.annotation = annotation;
    }

    public boolean isAtypicalCandidate() {
        return atypicalCandidate;
    }

    public void setAtypicalCandidate(boolean atypicalCandidate) {
        this.atypicalCandidate = atypicalCandidate;
    }
}
