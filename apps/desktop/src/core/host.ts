/**
 * Abstrai recursos do sistema operacional/UI para que o núcleo do Desktop Agent rode
 * tanto dentro do Electron quanto como CLI headless.
 */
export interface DesktopHost {
  readonly kind: 'electron' | 'cli';
  readonly dataDir: string;
  /** Confirmação explícita do usuário NO COMPUTADOR LOCAL. */
  confirm(opts: { title: string; message: string; detail?: string; confirmLabel?: string }): Promise<boolean>;
  pickFolder(): Promise<string | null>;
  notify(title: string, body: string): void;
  openExternal(url: string): void;
  /** Criptografia com recursos do SO (DPAPI no Windows via safeStorage). */
  canEncrypt(): boolean;
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}
