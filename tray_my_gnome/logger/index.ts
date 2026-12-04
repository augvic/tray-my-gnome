/**
 * Logger — the one place that writes diagnostics, always tagged with the
 * extension name so `journalctl` output can be filtered.
 */
export class Logger {
    constructor(private readonly prefix: string) {}

    info(message: string): void {
        console.log(`[${this.prefix}] ${message}`);
    }

    warn(message: string): void {
        console.warn(`[${this.prefix}] ${message}`);
    }

    error(message: string, error: unknown): void {
        const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
        console.error(`[${this.prefix}] ${message}: ${detail}`);
    }
}
