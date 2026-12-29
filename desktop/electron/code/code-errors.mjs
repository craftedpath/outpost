export class CodeHarnessError extends Error {
  constructor(message, { code = "HARNESS_FAILED" } = {}) {
    super(message);
    this.name = "CodeHarnessError";
    this.code = code;
  }
}
