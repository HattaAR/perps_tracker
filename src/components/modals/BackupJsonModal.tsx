import { memo, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  parseWatchlistExportJson,
  type WatchlistValidationIssue,
} from '../../schemas/watchlistExport';
import type {
  WatchlistImportMode,
  WatchlistImportOptions,
  WatchlistImportResult,
} from '../../services/watchlistBackup';
import { Button, SegmentedControl, type SegmentedOption } from '../ui/Primitives';

interface BackupJsonModalProps {
  open: boolean;
  walletCount: number;
  categoryCount?: number;
  existingAddresses?: readonly string[];
  /** When `'import'`, focuses directly on Import/Restore without repeating Export buttons. */
  focusMode?: 'both' | 'import';
  onClose: () => void;
  onExportJson: () => string;
  onImportJson: (
    rawJson: string,
    mode: WatchlistImportMode,
    options?: Pick<WatchlistImportOptions, 'updateExistingMetadata'>,
  ) => Promise<WatchlistImportResult>;
}

const IMPORT_MODE_OPTIONS: readonly SegmentedOption<WatchlistImportMode>[] = [
  { value: 'merge', label: 'Merge (Gabungkan)' },
  { value: 'replace', label: 'Replace (Timpa Semua)' },
];

export const BackupJsonModal = memo(function BackupJsonModal({
  open,
  walletCount,
  categoryCount = 0,
  existingAddresses = [],
  focusMode = 'both',
  onClose,
  onExportJson,
  onImportJson,
}: BackupJsonModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [importMode, setImportMode] = useState<WatchlistImportMode>('merge');
  const [updateExistingMetadata, setUpdateExistingMetadata] = useState(false);
  const [pastedJson, setPastedJson] = useState('');
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [copiedExport, setCopiedExport] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [validationErrors, setValidationErrors] = useState<WatchlistValidationIssue[]>([]);
  const [importSummary, setImportSummary] = useState<WatchlistImportResult | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setImportSummary(null);
      setValidationErrors([]);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const existingNormalizedSet = useMemo(() => {
    const set = new Set<string>();
    for (const addr of existingAddresses) {
      set.add(addr.trim().toLowerCase());
    }
    return set;
  }, [existingAddresses]);

  /**
   * Live case-insensitive duplicate & update preview whenever valid JSON is pasted before committing import.
   */
  const importPreview = useMemo(() => {
    const trimmed = pastedJson.trim();
    if (!trimmed) return null;
    const parsed = parseWatchlistExportJson(trimmed);
    if (!parsed.success) return null;

    const seenInFile = new Set<string>();
    let newCount = 0;
    let alreadyExistingCount = 0;
    let internalDupCount = 0;

    for (const item of parsed.data.wallets) {
      const norm = item.address.trim().toLowerCase();
      if (seenInFile.has(norm)) {
        internalDupCount++;
        continue;
      }
      seenInFile.add(norm);

      if (importMode === 'merge' && existingNormalizedSet.has(norm)) {
        alreadyExistingCount++;
      } else {
        newCount++;
      }
    }

    const willUpdateCount =
      importMode === 'merge' && updateExistingMetadata ? alreadyExistingCount : 0;
    const willSkipCount =
      importMode === 'merge' && updateExistingMetadata
        ? internalDupCount
        : alreadyExistingCount + internalDupCount;

    return {
      totalInFile: parsed.data.wallets.length,
      categoriesInFile: parsed.data.categories?.length ?? 0,
      newCount,
      willUpdateCount,
      totalSkipped: willSkipCount,
    };
  }, [pastedJson, importMode, updateExistingMetadata, existingNormalizedSet]);

  if (!open) return null;

  const handleDownloadExport = () => {
    const json = onExportJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hl-tracker-watchlist-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(onExportJson());
      setCopiedExport(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedExport(false);
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const runImport = async (rawJson: string) => {
    if (!rawJson.trim() || isImporting) return;
    setIsImporting(true);
    setValidationErrors([]);
    setImportSummary(null);
    try {
      const result = await onImportJson(rawJson, importMode, {
        updateExistingMetadata: importMode === 'merge' ? updateExistingMetadata : false,
      });
      if (!result.ok) {
        setValidationErrors(
          result.issues.length > 0
            ? result.issues
            : [
                {
                  path: 'root',
                  message: result.error ?? 'Validasi gagal',
                  formatted: result.error ?? 'Validasi gagal',
                },
              ],
        );
        return;
      }
      setPastedJson('');
      setSelectedFileName(null);
      setValidationErrors([]);
      setImportSummary(result);
    } finally {
      setIsImporting(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    const text = await file.text();
    setPastedJson(text);
    setValidationErrors([]);
    setImportSummary(null);
    e.target.value = '';
    await runImport(text);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export / Import Watchlist JSON"
      data-testid="backup-json-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-[640px] rounded-t-[16px] sm:rounded-[14px] bg-surface-panel border-t sm:border border-white/[0.1] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sm:hidden pt-2.5 pb-1 flex justify-center bg-rail shrink-0"
          aria-hidden="true"
        >
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
            <h2 className="text-[15px] font-semibold text-text-primary">
              {focusMode === 'import'
                ? 'Import / Pulihkan Watchlist JSON'
                : 'Export / Import Watchlist JSON'}
            </h2>
            <span className="text-[11px] text-text-muted">Skema v1 · Anti-Duplikat</span>
          </div>
          <Button
            variant="secondary"
            size="icon"
            onClick={onClose}
            aria-label="Tutup modal"
            className="shrink-0"
          >
            <X className="w-4 h-4 text-text-secondary" />
          </Button>
        </div>

        {focusMode !== 'import' ? (
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="space-y-0.5 min-w-0">
              <div className="text-[12.5px] font-semibold text-text-primary">
                Cadangkan Watchlist Lokal (<span className="num-mono">{walletCount}</span> Wallet
                {categoryCount > 0 ? (
                  <>
                    {' · '}
                    <span className="num-mono">{categoryCount}</span> Kategori
                  </>
                ) : null}
                )
              </div>
              <div className="text-[11px] text-text-muted">
                Termasuk label, kategori buatan Anda, catatan, tag &amp; tanda Dibintangi · Tanpa
                cache harga
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => void handleCopyExport()}>
                {copiedExport ? (
                  <Check className="w-3.5 h-3.5 text-perp-long" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-text-secondary" />
                )}
                <span>{copiedExport ? 'Tersalin' : 'Salin JSON'}</span>
              </Button>
              <Button variant="secondary" size="sm" onClick={handleDownloadExport}>
                <Download className="w-3.5 h-3.5 text-text-secondary" />
                <span>Export JSON</span>
              </Button>
            </div>
          </div>
        ) : null}

        <div className="px-4 sm:px-5 py-4 space-y-3.5 overflow-y-auto overscroll-contain">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="text-text-secondary">Mode Impor:</span>
              <SegmentedControl
                options={IMPORT_MODE_OPTIONS}
                value={importMode}
                onChange={setImportMode}
                ariaLabel="Mode impor watchlist JSON"
                size="xs"
                accentActive
              />
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileChange}
                className="hidden"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="w-3.5 h-3.5 text-accent-brand" />
                <span>Pilih File .json</span>
              </Button>
            </div>
          </div>

          {/* Merge mode option: update existing wallets' name, categories & pinned star */}
          {importMode === 'merge' ? (
            <label className="rounded-[9px] bg-surface-plot/80 border border-white/[0.06] px-3 py-2.5 flex items-start gap-2.5 cursor-pointer select-none hover:border-white/[0.12] transition-colors">
              <input
                type="checkbox"
                checked={updateExistingMetadata}
                onChange={(e) => setUpdateExistingMetadata(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-[#4B9CE2] cursor-pointer shrink-0"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="text-[12px] font-medium text-text-primary">
                  Perbarui nama, kategori &amp; bintang untuk wallet yang sudah ada
                </div>
                <div className="text-[11px] text-text-muted leading-[1.4]">
                  Cocok untuk sinkronisasi kategori dari laptop ke HP tanpa terhambat status
                  duplikat. Catatan pribadi lama tetap aman.
                </div>
              </div>
            </label>
          ) : null}

          <textarea
            rows={5}
            value={pastedJson}
            onChange={(e) => {
              setPastedJson(e.target.value);
              if (validationErrors.length > 0) setValidationErrors([]);
              if (importSummary) setImportSummary(null);
            }}
            aria-label="Tempel isi file JSON backup"
            placeholder='Tempel isi file JSON backup di sini: {"schemaVersion": 1, "exportedAt": "…", "categories": […], "wallets": […]}'
            className="w-full rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border p-3 text-[16px] sm:text-[11.5px] leading-[1.55] text-text-body placeholder:text-text-dim num-mono resize-y transition-colors"
          />

          {/* Live Pre-Import Preview */}
          {importPreview ? (
            <div
              role="status"
              className="rounded-[7px] bg-surface-plot/80 border border-border-default px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
            >
              <div className="flex items-center gap-2 text-text-body">
                <ShieldCheck className="w-4 h-4 text-accent-brand shrink-0" aria-hidden="true" />
                <span>
                  Pratinjau ({importPreview.totalInFile} wallet
                  {importPreview.categoriesInFile > 0
                    ? ` · ${importPreview.categoriesInFile} kategori`
                    : ''}
                  ):
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 num-mono">
                <span className="text-perp-long font-semibold">
                  +{importPreview.newCount} baru
                </span>
                {importPreview.willUpdateCount > 0 ? (
                  <span className="text-accent-blue font-semibold">
                    · {importPreview.willUpdateCount} diperbarui
                  </span>
                ) : null}
                {importPreview.totalSkipped > 0 ? (
                  <span className="text-risk-med font-medium">
                    · {importPreview.totalSkipped} duplikat dilewati
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Post-Import Result Summary Banner */}
          {importSummary ? (
            <div
              role="status"
              data-testid="backup-import-summary"
              className={`rounded-[8px] px-3.5 py-3 flex items-start gap-2.5 border ${
                importSummary.addedCount > 0 ||
                (importSummary.updatedCount ?? 0) > 0 ||
                (importSummary.categoriesAddedCount ?? 0) > 0 ||
                importSummary.mode === 'replace'
                  ? 'bg-[rgba(46,184,114,0.10)] border-perp-long/30'
                  : 'bg-[#17130C] border-[#E5A93B]/30'
              }`}
            >
              <CheckCircle2
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  importSummary.addedCount > 0 ||
                  (importSummary.updatedCount ?? 0) > 0 ||
                  (importSummary.categoriesAddedCount ?? 0) > 0 ||
                  importSummary.mode === 'replace'
                    ? 'text-perp-long'
                    : 'text-risk-med'
                }`}
                aria-hidden="true"
              />
              <div className="space-y-1 min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-text-primary">
                  {importSummary.mode === 'replace'
                    ? `Watchlist diganti (${importSummary.totalCount} wallet)`
                    : importSummary.addedCount > 0 || (importSummary.updatedCount ?? 0) > 0
                      ? `Impor berhasil: ${importSummary.addedCount} baru${
                          (importSummary.updatedCount ?? 0) > 0
                            ? ` · ${importSummary.updatedCount ?? 0} diperbarui`
                            : ''
                        }`
                      : (importSummary.categoriesAddedCount ?? 0) > 0
                        ? `${importSummary.categoriesAddedCount ?? 0} kategori baru ditambahkan`
                        : 'Tidak ada perubahan baru ditambahkan'}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-text-secondary num-mono">
                  <span>Baru: {importSummary.addedCount}</span>
                  {(importSummary.updatedCount ?? 0) > 0 ? (
                    <>
                      <span>·</span>
                      <span>Diperbarui: {importSummary.updatedCount ?? 0}</span>
                    </>
                  ) : null}
                  {(importSummary.categoriesAddedCount ?? 0) > 0 ? (
                    <>
                      <span>·</span>
                      <span>Kategori baru: {importSummary.categoriesAddedCount ?? 0}</span>
                    </>
                  ) : null}
                  <span>·</span>
                  <span>Dilewati: {importSummary.skippedCount}</span>
                  <span>·</span>
                  <span>Total: {importSummary.totalCount}</span>
                </div>
              </div>
            </div>
          ) : null}

          {validationErrors.length > 0 ? (
            <div
              role="alert"
              data-testid="backup-zod-error"
              className="rounded-[7px] bg-[#191012] border border-[#E55353]/30 px-3.5 py-3 flex items-start gap-2.5"
            >
              <AlertTriangle
                className="w-4 h-4 text-perp-short shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[12px] font-semibold text-[#FECACA]">
                  Validasi Zod Strict Gagal
                  {selectedFileName ? ` — File ${selectedFileName}` : ''} Ditolak (Data Lama Aman)
                </div>
                <ul className="space-y-0.5 text-[11px] text-[#FCA5A5] num-mono">
                  {validationErrors.slice(0, 6).map((err, idx) => (
                    <li key={`${err.path}:${idx}`} className="break-words">
                      • {err.formatted}
                    </li>
                  ))}
                  {validationErrors.length > 6 ? (
                    <li className="text-text-secondary">
                      …dan {validationErrors.length - 6} error lainnya
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : null}
        </div>

        <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-text-muted">
            {importMode === 'merge'
              ? updateExistingMetadata
                ? 'Wallet yang sudah ada akan diperbarui nama, kategori & bintangnya.'
                : 'File JSON versi lama (tanpa kategori) tetap valid. Duplikat dilewati otomatis.'
              : 'Mode Replace mengganti seluruh watchlist & kategori secara atomik.'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {importSummary ? 'Selesai' : 'Tutup'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void runImport(pastedJson)}
              disabled={!pastedJson.trim() || isImporting}
            >
              {isImporting ? 'Memvalidasi…' : 'Validasi & Impor JSON'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});
