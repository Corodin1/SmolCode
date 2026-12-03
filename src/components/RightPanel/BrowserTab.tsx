import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Code2,
  ExternalLink,
  Globe,
  RotateCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComposerChip } from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';

interface BrowserTabProps {
  initialUrl?: string;
  onAttachChip: (chip: ComposerChip) => void;
  onTitleChange?: (title: string, url: string) => void;
  onToast: (msg: string) => void;
}

interface ElectronWebviewEl extends HTMLElement {
  src: string;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  stop?: () => void;
  loadURL?: (url: string) => Promise<void> | void;
  openDevTools?: () => void;
  capturePage?: () => Promise<{ toPNG: () => { toString: (enc: 'base64') => string } }>;
  getTitle?: () => string;
  getURL?: () => string;
}

const QUICK_PRESETS = [
  { label: 'localhost:3000', url: 'http://localhost:3000' },
  { label: 'localhost:5173', url: 'http://localhost:5173' },
  { label: 'localhost:8080', url: 'http://localhost:8080' },
  { label: 'MDN Docs', url: 'https://developer.mozilla.org' },
];

export function normalizeBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function BrowserTab({
  initialUrl = '',
  onAttachChip,
  onTitleChange,
  onToast,
}: BrowserTabProps) {
  const [currentUrl, setCurrentUrl] = useState(initialUrl);
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [pageTitle, setPageTitle] = useState('Browser');
  const [loading, setLoading] = useState(false);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const webviewRef = useRef<ElectronWebviewEl | null>(null);

  const syncNavState = useCallback(() => {
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      setCanBack(Boolean(wv.canGoBack?.()));
      setCanForward(Boolean(wv.canGoForward?.()));
    } catch {
      // Ignore before webview attaches
    }
  }, []);

  const navigateTo = useCallback(
    (raw: string) => {
      const normalized = normalizeBrowserUrl(raw);
      if (!normalized) return;
      setLoadError(null);
      setUrlInput(normalized);
      setCurrentUrl(normalized);
      onTitleChange?.(pageTitle === 'Browser' ? normalized : pageTitle, normalized);
      const wv = webviewRef.current;
      if (wv && typeof wv.loadURL === 'function' && currentUrl) {
        try {
          void wv.loadURL(normalized);
        } catch {
          // Handled via src binding on initial mount
        }
      }
    },
    [currentUrl, onTitleChange, pageTitle],
  );

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !currentUrl) return;

    const onStartLoad = () => {
      setLoading(true);
      setLoadError(null);
    };
    const onStopLoad = () => {
      setLoading(false);
      syncNavState();
    };
    const onNavigate = (ev: Event) => {
      const nextUrl = (ev as CustomEvent & { url?: string }).url || wv.getURL?.() || '';
      if (nextUrl) {
        setUrlInput(nextUrl);
        setCurrentUrl(nextUrl);
        onTitleChange?.(wv.getTitle?.() || nextUrl, nextUrl);
      }
      syncNavState();
    };
    const onTitleUpdated = (ev: Event) => {
      const nextTitle = (ev as CustomEvent & { title?: string }).title || '';
      if (nextTitle) {
        setPageTitle(nextTitle);
        onTitleChange?.(nextTitle, wv.getURL?.() || currentUrl);
      }
    };
    const onFailLoad = (ev: Event) => {
      const failEv = ev as CustomEvent & {
        errorCode?: number;
        errorDescription?: string;
        isMainFrame?: boolean;
      };
      if (failEv.isMainFrame !== false && failEv.errorCode !== -3) {
        setLoading(false);
        setLoadError(failEv.errorDescription || 'Failed to load page');
      }
    };

    wv.addEventListener('did-start-loading', onStartLoad);
    wv.addEventListener('did-stop-loading', onStopLoad);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('page-title-updated', onTitleUpdated);
    wv.addEventListener('did-fail-load', onFailLoad);

    return () => {
      wv.removeEventListener('did-start-loading', onStartLoad);
      wv.removeEventListener('did-stop-loading', onStopLoad);
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      wv.removeEventListener('page-title-updated', onTitleUpdated);
      wv.removeEventListener('did-fail-load', onFailLoad);
    };
  }, [currentUrl, onTitleChange, syncNavState]);

  const handleAttachToChat = async () => {
    const activeUrl = webviewRef.current?.getURL?.() || currentUrl || urlInput.trim();
    if (!activeUrl) return;
    try {
      const img = await webviewRef.current?.capturePage?.();
      const base64 = img?.toPNG?.().toString('base64');
      if (base64) {
        onAttachChip({
          id: `browser-shot:${Date.now()}`,
          kind: 'image',
          label: pageTitle !== 'Browser' ? `${pageTitle} (${activeUrl})` : activeUrl,
          mimeType: 'image/png',
          dataBase64: base64,
        });
        onToast('Attached browser screenshot to prompt');
        return;
      }
    } catch {
      // Fallback to attaching URL context
    }
    onAttachChip({
      id: `browser-url:${Date.now()}`,
      kind: 'comment',
      label: pageTitle !== 'Browser' ? pageTitle : activeUrl,
      body: `Browser URL: ${activeUrl}`,
    });
    onToast('Attached browser URL to prompt');
  };

  const WebviewTag = 'webview' as unknown as React.ElementType;

  return (
    <div className="ag-browser-tab" aria-label="Built-in Browser">
      {/* Omnibar & Navigation Controls */}
      <div className="ag-browser-toolbar">
        <div className="ag-browser-nav-group">
          <Tooltip label="Back">
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!canBack}
              onClick={() => webviewRef.current?.goBack?.()}
              aria-label="Browser back"
            >
              <ArrowLeft size={13} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip label="Forward">
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!canForward}
              onClick={() => webviewRef.current?.goForward?.()}
              aria-label="Browser forward"
            >
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip label={loading ? 'Stop loading' : 'Reload'}>
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!currentUrl}
              onClick={() =>
                loading ? webviewRef.current?.stop?.() : webviewRef.current?.reload?.()
              }
              aria-label={loading ? 'Stop loading' : 'Reload page'}
            >
              {loading ? (
                <X size={13} aria-hidden="true" />
              ) : (
                <RotateCw size={12.5} aria-hidden="true" />
              )}
            </button>
          </Tooltip>
        </div>

        <form
          className="ag-browser-omnibar"
          onSubmit={(e) => {
            e.preventDefault();
            navigateTo(urlInput);
          }}
        >
          <Globe size={12.5} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Enter URL or localhost:3000..."
            aria-label="Browser URL"
            className="ag-browser-url-input mono"
          />
        </form>

        <div className="ag-browser-nav-group">
          <Tooltip label="Attach screenshot / URL to prompt">
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!currentUrl}
              onClick={() => void handleAttachToChat()}
              aria-label="Attach browser page to prompt"
            >
              <Camera size={13} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip label="Open DevTools">
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!currentUrl}
              onClick={() => webviewRef.current?.openDevTools?.()}
              aria-label="Open browser DevTools"
            >
              <Code2 size={13} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip label="Open in external browser">
            <button
              type="button"
              className="ag-mini-icon-btn pressable"
              disabled={!currentUrl}
              onClick={() => {
                if (currentUrl) window.open(currentUrl, '_blank', 'noopener,noreferrer');
              }}
              aria-label="Open in external browser"
            >
              <ExternalLink size={12.5} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Viewport */}
      <div className="ag-browser-viewport">
        {!currentUrl ? (
          <div className="ag-browser-start">
            <div className="ag-browser-start-icon">
              <Globe size={20} strokeWidth={1.6} aria-hidden="true" />
            </div>
            <div className="ag-panel-empty-title">Built-in Browser</div>
            <div className="ag-panel-empty-sub">
              Preview local dev servers or inspect docs side-by-side with your thread.
            </div>
            <div className="ag-browser-presets">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.url}
                  type="button"
                  className="codex-pill pressable hover-surface mono"
                  onClick={() => navigateTo(preset.url)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <WebviewTag
              ref={(el: ElectronWebviewEl | null) => {
                webviewRef.current = el;
              }}
              src={currentUrl}
              className="ag-browser-webview"
            />
            {loadError && (
              <div className="ag-browser-error-banner">
                <span>{loadError}</span>
                <button
                  type="button"
                  className="codex-pill pressable hover-surface"
                  onClick={() => navigateTo(currentUrl)}
                >
                  Retry
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
