declare module 'ejs' {
  type EjsCompileOptions = {
    readonly closeDelimiter?: string;
    readonly delimiter?: string;
    readonly localsName?: string;
    readonly openDelimiter?: string;
    readonly strict?: boolean;
  };

  type EjsTemplateFunction = (
    data?: Readonly<Record<string, unknown>>
  ) => string;

  type EjsModule = {
    readonly compile: (
      template: string,
      options?: EjsCompileOptions
    ) => EjsTemplateFunction;
  };

  const ejs: EjsModule;

  export default ejs;
}
