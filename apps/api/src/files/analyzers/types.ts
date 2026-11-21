export type Severity = 'error' | 'warning' | 'advisory';
export type Readiness = 'READY' | 'READY_WITH_WARNINGS' | 'REVIEW_RECOMMENDED' | 'UNABLE_TO_PROCESS';

export interface Issue {
  code: string;
  severity: Severity;
  message: string;
}

export interface ArtifactOut {
  kind: string;
  fileName: string;
  contentType: string;
}

export interface AnalysisResult {
  analyzer: string;
  analyzerVersion: string;
  readiness: Readiness;
  metrics: Record<string, unknown>;
  issues: Issue[];
  artifacts: ArtifactOut[];
}

export interface AnalyzerInput {
  inputPath: string;
  outDir: string;
}

/** Readiness follows the worst issue: an error means we could not use the file,
 * a review-level warning needs an engineer, other warnings still allow pricing. */
export function readinessFrom(issues: Issue[], reviewCodes: Set<string>): Readiness {
  if (issues.some((i) => i.severity === 'error')) return 'UNABLE_TO_PROCESS';
  if (issues.some((i) => i.severity === 'warning' && reviewCodes.has(i.code))) return 'REVIEW_RECOMMENDED';
  if (issues.some((i) => i.severity === 'warning')) return 'READY_WITH_WARNINGS';
  return 'READY';
}

export class AnalysisFailure extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
