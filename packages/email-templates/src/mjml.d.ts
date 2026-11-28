declare module 'mjml' {
  type MjmlValidationErrorItem = {
    readonly formattedMessage: string;
    readonly line: number;
    readonly message: string;
    readonly tagName: string;
  };

  type MjmlOptions = {
    readonly filePath?: string;
    readonly ignoreIncludes?: boolean;
    readonly includePath?: readonly string[];
    readonly minify?: boolean;
    readonly validationLevel?: 'skip' | 'soft' | 'strict';
  };

  type MjmlResult = {
    readonly errors: readonly MjmlValidationErrorItem[];
    readonly html: string;
  };

  const mjml2html: (
    input: string,
    options?: MjmlOptions
  ) => Promise<MjmlResult>;

  export default mjml2html;
}
