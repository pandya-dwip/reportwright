/**
 * Describes a single configuration validation failure.
 */
export interface ConfigValidationIssue {
  /** Dot-delimited configuration path identifying the invalid field (e.g., `"attachments.mode"`). */
  readonly field: string;
  /** Human-readable description of why the value is invalid. */
  readonly message: string;
}

/**
 * Error thrown when user-supplied ReportWright configuration fails validation.
 */
export class ConfigValidationError extends Error {
  /** Primary invalid configuration field path. */
  readonly field: string;
  /** All validation issues detected during configuration validation. */
  readonly issues: readonly ConfigValidationIssue[];

  constructor(issues: readonly ConfigValidationIssue[]) {
    const primary = issues[0] ?? { field: '<root>', message: 'Invalid configuration.' };
    const summary =
      issues.length === 1
        ? `Invalid configuration for "${primary.field}": ${primary.message}`
        : `Invalid configuration (${String(issues.length)} issues): ${issues
            .map((issue) => `"${issue.field}": ${issue.message}`)
            .join('; ')}`;

    super(summary);
    this.name = 'ConfigValidationError';
    this.field = primary.field;
    this.issues = Object.freeze([...issues]);
  }
}
