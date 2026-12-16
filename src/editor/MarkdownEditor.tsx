import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { EditorState, StateField, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  drawSelection,
  dropCursor,
  keymap,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { extractMarkdownMedia, type MediaRef } from '../lib/markdownMedia';
import type { MediaLoader } from '../lib/mediaResolver';

export interface MarkdownEditorHandle {
  scrollToOffset: (offset: number) => void;
  focus: () => void;
}

interface MarkdownEditorProps {
  value: string;
  filePath: string;
  mediaLoader?: MediaLoader;
  onChange: (value: string) => void;
  ariaLabel?: string;
}

const HEADING_LINE_CLASS: Record<number, string> = {
  1: 'cm-md-h1',
  2: 'cm-md-h2',
  3: 'cm-md-h3',
  4: 'cm-md-h4',
  5: 'cm-md-h5',
  6: 'cm-md-h6',
};

function buildDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const lineClasses = new Map<number, Set<string>>();
  const doc = view.state.doc;

  const addLineClass = (lineStart: number, className: string): void => {
    let set = lineClasses.get(lineStart);
    if (!set) {
      set = new Set();
      lineClasses.set(lineStart, set);
    }
    set.add(className);
  };

  const addMark = (from: number, to: number, className: string): void => {
    if (to > from) {
      ranges.push(Decoration.mark({ class: className }).range(from, to));
    }
  };

  const marker = (from: number, to: number): void => {
    addMark(from, to, 'cm-md-marker');
  };

  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const nodeFrom = node.from;
        const nodeTo = node.to;

        const atxHeading = /^ATXHeading([1-6])$/.exec(name);
        if (atxHeading) {
          const level = Number(atxHeading[1]);
          const line = doc.lineAt(nodeFrom);
          addLineClass(line.from, `cm-md-heading-line ${HEADING_LINE_CLASS[level]}`);
          const headerMark = node.node.getChild('HeaderMark');
          if (headerMark && headerMark.from === line.from) {
            marker(headerMark.from, headerMark.to);
            const textFrom = headerMark.to;
            if (textFrom < line.to) addMark(textFrom, line.to, 'cm-md-heading');
          } else {
            addMark(line.from, line.to, 'cm-md-heading');
          }
          return;
        }

        const setextHeading = /^SetextHeading([12])$/.exec(name);
        if (setextHeading) {
          const level = Number(setextHeading[1]);
          const firstLine = doc.lineAt(nodeFrom);
          addLineClass(firstLine.from, `cm-md-heading-line ${HEADING_LINE_CLASS[level]}`);
          addMark(firstLine.from, firstLine.to, 'cm-md-heading');
          if (nodeTo > firstLine.to) {
            const lastLine = doc.lineAt(Math.max(firstLine.to + 1, nodeTo - 1));
            if (lastLine.number > firstLine.number) marker(lastLine.from, lastLine.to);
          }
          return;
        }

        if (name === 'Blockquote') {
          let pos = nodeFrom;
          while (pos <= nodeTo) {
            const line = doc.lineAt(Math.min(pos, doc.length));
            addLineClass(line.from, 'cm-md-blockquote-line');
            if (line.to >= nodeTo || line.number === doc.lines) break;
            pos = line.to + 1;
          }
          return;
        }

        if (name === 'FencedCode' || name === 'CodeBlock') {
          let pos = nodeFrom;
          while (pos <= nodeTo) {
            const line = doc.lineAt(Math.min(pos, doc.length));
            addLineClass(line.from, 'cm-md-code-line');
            if (line.to >= nodeTo || line.number === doc.lines) break;
            pos = line.to + 1;
          }
          if (name === 'FencedCode') return;
          return;
        }

        switch (name) {
          case 'Emphasis':
            addMark(nodeFrom, nodeTo, 'cm-md-em');
            break;
          case 'StrongEmphasis':
            addMark(nodeFrom, nodeTo, 'cm-md-strong');
            break;
          case 'Strikethrough':
            addMark(nodeFrom, nodeTo, 'cm-md-strike');
            break;
          case 'InlineCode':
            addMark(nodeFrom, nodeTo, 'cm-md-inline-code');
            break;
          case 'Link':
          case 'Autolink':
            addMark(nodeFrom, nodeTo, 'cm-md-link');
            break;
          case 'Image':
            addMark(nodeFrom, nodeTo, 'cm-md-image');
            break;
          case 'URL':
            addMark(nodeFrom, nodeTo, 'cm-md-url');
            break;
          case 'CodeInfo':
            addMark(nodeFrom, nodeTo, 'cm-md-code-info');
            break;
          case 'HTMLBlock':
          case 'HTMLTag':
            addMark(nodeFrom, nodeTo, 'cm-md-html');
            break;
          case 'HorizontalRule':
            addMark(nodeFrom, nodeTo, 'cm-md-hr');
            break;
          case 'TaskMarker':
            addMark(nodeFrom, nodeTo, 'cm-md-marker cm-md-task');
            break;
          case 'TableDelimiter':
            marker(nodeFrom, nodeTo);
            break;
          case 'TableHeader':
            addMark(nodeFrom, nodeTo, 'cm-md-table-header');
            break;
          case 'EmphasisMark':
          case 'StrikethroughMark':
          case 'CodeMark':
          case 'QuoteMark':
          case 'ListMark':
          case 'LinkMark':
          case 'ImageMark':
            marker(nodeFrom, nodeTo);
            break;
          default:
            break;
        }
      },
    });
  }

  for (const [lineStart, classes] of lineClasses) {
    const line = doc.lineAt(lineStart);
    ranges.push(Decoration.line({ class: Array.from(classes).join(' ') }).range(line.from));
  }

  return Decoration.set(ranges, true);
}

function buildMediaDecorations(state: EditorState, filePath: string, loader: MediaLoader): DecorationSet {
  const refs = extractMarkdownMedia(state.doc.toString(), filePath);
  const ranges = refs.map((mediaRef) =>
    Decoration.widget({
      widget: new MarkdownMediaWidget(mediaRef, loader),
      block: true,
      side: 1,
    }).range(mediaRef.insertPos),
  );
  return Decoration.set(ranges, true);
}

class MarkdownMediaWidget extends WidgetType {
  constructor(
    readonly mediaRef: MediaRef,
    readonly loader: MediaLoader,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof MarkdownMediaWidget)) return false;
    const a = this.mediaRef;
    const b = other.mediaRef;
    return (
      a.kind === b.kind &&
      a.target === b.target &&
      a.resolvedPath === b.resolvedPath &&
      a.external === b.external &&
      a.caption === b.caption
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const ref = this.mediaRef;
    const root = document.createElement('div');
    root.className = 'cm-media';
    root.contentEditable = 'false';

    const figure = document.createElement('figure');
    figure.className = 'cm-media-figure';

    const frame = document.createElement('div');
    frame.className = 'cm-media-frame';

    const status = document.createElement('div');
    status.className = 'cm-media-status';
    status.textContent = ref.kind === 'video' ? 'Loading video…' : 'Loading image…';
    frame.appendChild(status);
    figure.appendChild(frame);

    if (ref.caption) {
      const caption = document.createElement('figcaption');
      caption.className = 'cm-media-caption';
      caption.textContent = ref.caption;
      figure.appendChild(caption);
    }

    root.appendChild(figure);

    const remeasure = () => {
      try {
        if (view.dom.isConnected) view.requestMeasure();
      } catch {
        // The editor may already be torn down when a slow asset finishes loading.
      }
    };

    const showError = (message: string) => {
      const error = document.createElement('div');
      error.className = 'cm-media-status cm-media-error';
      error.textContent = message;
      frame.replaceChildren(error);
      figure.classList.add('is-error');
      remeasure();
    };

    const mount = (url: string) => {
      if (ref.kind === 'video') {
        const video = document.createElement('video');
        video.className = 'cm-media-video';
        video.src = url;
        video.controls = true;
        video.muted = true;
        video.playsInline = true;
        video.preload = 'metadata';
        video.setAttribute('playsinline', '');
        video.setAttribute('aria-label', ref.caption || 'Video preview');
        video.addEventListener('error', () => showError(`Could not play ${ref.target}.`), { once: true });
        video.addEventListener('loadedmetadata', remeasure, { once: true });
        frame.replaceChildren(video);
      } else {
        const image = document.createElement('img');
        image.className = 'cm-media-image';
        image.src = url;
        image.alt = ref.caption;
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => showError(`Could not load ${ref.target}.`), { once: true });
        image.addEventListener('load', remeasure, { once: true });
        frame.replaceChildren(image);
      }
      remeasure();
    };

    this.loader(ref)
      .then((result) => {
        if ('error' in result) {
          showError(result.error);
          return;
        }
        mount(result.url);
      })
      .catch(() => showError(`Could not load ${ref.target}.`));

    return root;
  }
}

const markdownDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function createMediaDecorations(filePath: string, loader: MediaLoader) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildMediaDecorations(state, filePath, loader);
    },
    update(decorations, transaction) {
      return transaction.docChanged ? buildMediaDecorations(transaction.state, filePath, loader) : decorations;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

function createExtensions(onChange: (value: string) => void, filePath: string, loader: MediaLoader) {
  return [
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage }),
    search({ top: true }),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    markdownDecorations,
    createMediaDecorations(filePath, loader),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChange(update.state.doc.toString());
      }
    }),
    EditorView.contentAttributes.of({
      spellcheck: 'true',
      autocapitalize: 'sentences',
      'aria-label': 'Markdown editor',
    }),
  ];
}

const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor(
  { value, filePath, mediaLoader, onChange, ariaLabel = 'Markdown editor' },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(value);
  const filePathRef = useRef(filePath);
  const mediaLoaderRef = useRef<MediaLoader | undefined>(mediaLoader);
  onChangeRef.current = onChange;
  mediaLoaderRef.current = mediaLoader;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;
    const loader: MediaLoader = (mediaRef) => {
      const currentLoader = mediaLoaderRef.current;
      if (currentLoader) return currentLoader(mediaRef);
      return Promise.resolve({ error: 'Media previews are unavailable for this document.' });
    };
    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: createExtensions((next) => onChangeRef.current(next), filePathRef.current, loader),
    });
    const view = new EditorView({ state, parent });
    viewRef.current = view;
    view.contentDOM.setAttribute('aria-label', ariaLabel);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToOffset(offset: number) {
        const view = viewRef.current;
        if (!view) return;
        const pos = Math.max(0, Math.min(view.state.doc.length, offset));
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 96 }),
        });
        view.focus();
      },
      focus() {
        viewRef.current?.focus();
      },
    }),
    [],
  );

  return <div className="editor-mount" ref={containerRef} />;
});

export default MarkdownEditor;
