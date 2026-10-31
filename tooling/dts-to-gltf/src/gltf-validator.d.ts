declare module 'gltf-validator' {
  /** One validator message; severity 0 is an error, 1 a warning, 2 info, 3 a hint. */
  type Message = {
    readonly code: string;
    readonly message: string;
    readonly pointer?: string;
    readonly severity: number;
  };

  type Report = {
    readonly issues: {
      readonly messages: readonly Message[];
      readonly numErrors: number;
      readonly numInfos: number;
      readonly numWarnings: number;
    };
  };

  /** Validates a glTF or GLB file held in memory (Khronos glTF-Validator). */
  export const validateBytes: (
    data: Uint8Array,
    options?: { readonly maxIssues?: number }
  ) => Promise<Report>;
}
