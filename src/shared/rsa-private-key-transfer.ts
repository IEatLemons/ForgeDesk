export const maxRsaTransferBytes = 16 * 1024 * 1024
export const minRsaExportPasswordLength = 8

export type RsaPrivateKeyExportInput =
  | { format: 'backup'; password: string; id?: string }
  | { format: 'pem'; password: string; id: string }

export type RsaPrivateKeyImportInput =
  | { format: 'backup'; content: string; password: string }
  | { format: 'pem'; content: string; password?: string; name: string; notes?: string }

export type RsaPrivateKeyImportResult = {
  imported: number
  skipped: number
}
