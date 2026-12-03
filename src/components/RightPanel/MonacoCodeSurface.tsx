import { useEffect, useRef, useState } from 'react';
import type * as MonacoType from 'monaco-editor';

interface MonacoCodeSurfaceProps {
  mode?: 'code' | 'diff';
  value: string;
  originalValue?: string;
  language: string;
  theme: 'light' | 'dark';
  readOnly?: boolean;
  renderSideBySide?: boolean;
  highlightStartLine?: number;
  highlightEndLine?: number;
  onChange?: (next: string) => void;
  onSave?: () => void;
  onSelectionChange?: (startLine: number, endLine: number) => void;
}

type MonacoModule = typeof MonacoType;

let monacoLoadPromise: Promise<MonacoModule> | null = null;
let monacoEnvConfigured = false;

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

async function loadMonaco(): Promise<MonacoModule> {
  if (!monacoEnvConfigured && typeof window !== 'undefined') {
    monacoEnvConfigured = true;
    try {
      const workerModule = await import('monaco-editor/editor/editor.worker?worker');
      const EditorWorkerCtor = workerModule.default;
      (window as unknown as { MonacoEnvironment?: { getWorker: () => Worker } }).MonacoEnvironment = {
        getWorker: () => new EditorWorkerCtor(),
      };
    } catch {
      // Fallback if worker bundling is unavailable in test environment
    }
  }
  if (!monacoLoadPromise) {
    monacoLoadPromise = import('monaco-editor');
  }
  return monacoLoadPromise;
}

function defineSmolCodeThemes(monaco: MonacoModule) {
  monaco.editor.defineTheme('smolcode-ag-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#00000000',
      'editorGutter.background': '#00000000',
      'editorLineNumber.foreground': '#64748b',
      'editorLineNumber.activeForeground': '#cbd5e1',
      'editor.lineHighlightBackground': '#ffffff0a',
      'editor.selectionBackground': '#60a5fa38',
      'editorWidget.background': '#131829',
      'diffEditor.insertedTextBackground': '#34d39924',
      'diffEditor.removedTextBackground': '#f8717124',
    },
  });

  monaco.editor.defineTheme('smolcode-ag-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#00000000',
      'editorGutter.background': '#00000000',
      'editorLineNumber.foreground': '#94a3b8',
      'editorLineNumber.activeForeground': '#334155',
      'editor.lineHighlightBackground': '#00000008',
      'editor.selectionBackground': '#3b82f62b',
      'diffEditor.insertedTextBackground': '#10b98126',
      'diffEditor.removedTextBackground': '#ef444426',
    },
  });
}

export function MonacoCodeSurface({
  mode = 'code',
  value,
  originalValue = '',
  language,
  theme,
  readOnly = false,
  renderSideBySide = false,
  highlightStartLine,
  highlightEndLine,
  onChange,
  onSave,
  onSelectionChange,
}: MonacoCodeSurfaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MonacoType.editor.IStandaloneCodeEditor | null>(null);
  const diffEditorRef = useRef<MonacoType.editor.IStandaloneDiffEditor | null>(null);
  const monacoRef = useRef<MonacoModule | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onSelectionRef = useRef(onSelectionChange);
  const latestValueRef = useRef(value);
  const latestOrigRef = useRef(originalValue);
  const latestLangRef = useRef(language);
  const latestThemeRef = useRef<'light' | 'dark'>(theme);
  const [fallbackMode, setFallbackMode] = useState(() => isJsdomEnvironment());

  useEffect(() => {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
    onSelectionRef.current = onSelectionChange;
  }, [onChange, onSave, onSelectionChange]);

  useEffect(() => {
    latestValueRef.current = value;
    latestOrigRef.current = originalValue;
    latestLangRef.current = language;
    latestThemeRef.current = theme;
  }, [value, originalValue, language, theme]);

  const monacoThemeName = theme === 'dark' ? 'smolcode-ag-dark' : 'smolcode-ag-light';

  useEffect(() => {
    if (isJsdomEnvironment()) return;
    const host = containerRef.current;
    if (!host) return;

    let disposed = false;
    let codeEditor: MonacoType.editor.IStandaloneCodeEditor | null = null;
    let diffEditor: MonacoType.editor.IStandaloneDiffEditor | null = null;
    let ro: ResizeObserver | null = null;

    void loadMonaco()
      .then((monaco) => {
        if (disposed || !containerRef.current) return;
        monacoRef.current = monaco;
        defineSmolCodeThemes(monaco);
        const initialTheme =
          latestThemeRef.current === 'dark' ? 'smolcode-ag-dark' : 'smolcode-ag-light';
        const initialLang = latestLangRef.current || 'plaintext';
        const textScale =
          Number(getComputedStyle(document.documentElement).getPropertyValue('--text-scale')) || 1;
        const scaledFontSize = Math.round(12 * textScale);
        const scaledLineHeight = Math.round(19 * textScale);

        if (mode === 'diff') {
          diffEditor = monaco.editor.createDiffEditor(containerRef.current, {
            theme: initialTheme,
            readOnly: true,
            renderSideBySide,
            automaticLayout: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontSize: scaledFontSize,
            lineHeight: scaledLineHeight,
            fontFamily: "var(--font-mono), 'JetBrains Mono', monospace",
            renderLineHighlight: 'none',
            overviewRulerBorder: false,
            padding: { top: 8, bottom: 8 },
          });
          const origModel = monaco.editor.createModel(latestOrigRef.current, initialLang);
          const modModel = monaco.editor.createModel(latestValueRef.current, initialLang);
          diffEditor.setModel({ original: origModel, modified: modModel });
          diffEditorRef.current = diffEditor;
        } else {
          codeEditor = monaco.editor.create(containerRef.current, {
            value: latestValueRef.current,
            language: initialLang,
            theme: initialTheme,
            readOnly,
            automaticLayout: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontSize: scaledFontSize,
            lineHeight: scaledLineHeight,
            fontFamily: "var(--font-mono), 'JetBrains Mono', monospace",
            lineNumbersMinChars: 3,
            glyphMargin: false,
            folding: true,
            smoothScrolling: true,
            cursorSmoothCaretAnimation: 'on',
            padding: { top: 8, bottom: 12 },
          });

          codeEditor.onDidChangeModelContent(() => {
            const next = codeEditor?.getValue() ?? '';
            onChangeRef.current?.(next);
          });

          codeEditor.onDidChangeCursorSelection((ev) => {
            const s = ev.selection;
            const start = Math.min(s.startLineNumber, s.endLineNumber);
            const end = Math.max(s.startLineNumber, s.endLineNumber);
            onSelectionRef.current?.(start, end);
          });

          codeEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
            onSaveRef.current?.();
          });

          editorRef.current = codeEditor;
        }

        if (typeof ResizeObserver !== 'undefined') {
          ro = new ResizeObserver(() => {
            codeEditor?.layout();
            diffEditor?.layout();
          });
          ro.observe(containerRef.current);
        }
      })
      .catch(() => {
        if (!disposed) setFallbackMode(true);
      });

    return () => {
      disposed = true;
      ro?.disconnect();
      if (codeEditor) {
        const model = codeEditor.getModel();
        codeEditor.dispose();
        model?.dispose();
        editorRef.current = null;
      }
      if (diffEditor) {
        const models = diffEditor.getModel();
        diffEditor.dispose();
        models?.original?.dispose();
        models?.modified?.dispose();
        diffEditorRef.current = null;
      }
    };
  }, [mode, readOnly, renderSideBySide]);

  // Sync theme without recreating editor
  useEffect(() => {
    monacoRef.current?.editor.setTheme(monacoThemeName);
  }, [monacoThemeName]);

  // Sync value / language in code mode
  useEffect(() => {
    const monaco = monacoRef.current;
    const ed = editorRef.current;
    if (!monaco || !ed || mode !== 'code') return;
    const model = ed.getModel();
    if (!model) return;
    if (model.getLanguageId() !== language) {
      monaco.editor.setModelLanguage(model, language || 'plaintext');
    }
    if (ed.getValue() !== value) {
      ed.setValue(value);
    }
    ed.updateOptions({ readOnly });
  }, [value, language, readOnly, mode]);

  // Sync models in diff mode
  useEffect(() => {
    const monaco = monacoRef.current;
    const diff = diffEditorRef.current;
    if (!monaco || !diff || mode !== 'diff') return;
    const prev = diff.getModel();
    const origModel = monaco.editor.createModel(originalValue, language || 'plaintext');
    const modModel = monaco.editor.createModel(value, language || 'plaintext');
    diff.setModel({ original: origModel, modified: modModel });
    prev?.original?.dispose();
    prev?.modified?.dispose();
  }, [originalValue, value, language, mode]);

  // Highlight requested line range
  useEffect(() => {
    const monaco = monacoRef.current;
    const ed = editorRef.current;
    if (!monaco || !ed || mode !== 'code') return;
    if (!highlightStartLine || highlightStartLine < 1) {
      decorationsRef.current = ed.deltaDecorations(decorationsRef.current, []);
      return;
    }
    const end = Math.max(highlightStartLine, highlightEndLine ?? highlightStartLine);
    decorationsRef.current = ed.deltaDecorations(decorationsRef.current, [
      {
        range: new monaco.Range(highlightStartLine, 1, end, 1),
        options: {
          isWholeLine: true,
          className: 'ag-monaco-line-highlight',
        },
      },
    ]);
    ed.revealLineInCenter(highlightStartLine);
  }, [highlightStartLine, highlightEndLine, mode, value]);

  if (fallbackMode) {
    if (mode === 'diff') {
      return (
        <div className="ag-monaco-fallback mono" data-testid="monaco-diff-fallback">
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
            {originalValue ? `--- original\n${originalValue}\n+++ modified\n${value}` : value}
          </pre>
        </div>
      );
    }
    return (
      <textarea
        className="ag-monaco-fallback mono"
        aria-label="Code editor"
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            onSave?.();
          }
        }}
      />
    );
  }

  return <div ref={containerRef} className="ag-monaco-host" />;
}
