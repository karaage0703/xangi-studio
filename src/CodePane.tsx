import { useEffect, useRef } from "react";
import { basicSetup } from "codemirror";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { markdown } from "@codemirror/lang-markdown";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";

function language(file: string) {
  if (/\.md$/i.test(file)) return markdown();
  if (/\.[jt]sx?$/i.test(file))
    return javascript({
      typescript: /\.tsx?$/i.test(file),
      jsx: /x$/i.test(file),
    });
  if (/\.jsonl?$/i.test(file)) return json();
  return [];
}

const theme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "var(--xangi-font-code)",
    background: "var(--surface)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    overflow: "auto",
    lineHeight: "1.8",
  },
  ".cm-content": { padding: "18px 0", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0 18px" },
  ".cm-gutters": {
    background: "var(--surface)",
    color: "var(--muted)",
    border: "none",
    paddingLeft: "6px",
  },
  "&.cm-focused": { outline: "none" },
  // CodeMirror draws selections behind the content. Keep line fills translucent.
  ".cm-activeLine": { backgroundColor: "rgb(120 119 116 / 9%)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--subtle)" },
  "@media (max-width: 800px)": {
    "&": { fontSize: "var(--xangi-font-reading)" },
    ".cm-line": { padding: "0 10px" },
  },
});

type Span = { id: string; from: number; to: number; active: boolean };
const setNoteMarks = StateEffect.define<Span[]>();
const noteMarks = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setNoteMarks))
        value = Decoration.set(
          effect.value.map(({ id, from, to, active }) =>
            Decoration.mark({
              attributes: { "data-note-id": id },
              class: active ? "manuscript-mark selected" : "manuscript-mark",
            }).range(from, to),
          ),
          true,
        );
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

type AnchorPosition = { id: string; from: number };

type Props = {
  content: string;
  before?: string;
  file: string;
  mode: "edit" | "diff" | "read";
  readOnly?: boolean;
  mobile?: boolean;
  resetKey: string;
  onChange?: (text: string) => void;
  marks?: Span[];
  focusRange?: { from: number; to: number } | null;
  onSelect?: (from: number, to: number) => void;
  anchors?: AnchorPosition[];
  onAnchorOffsets?: (offsets: Map<string, number>) => void;
};

export function CodePane({
  content,
  before = "",
  file,
  mode,
  readOnly = false,
  mobile,
  resetKey,
  onChange,
  marks,
  focusRange,
  onSelect,
  anchors,
  onAnchorOffsets,
}: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const syncing = useRef(false);
  const onChangeRef = useRef(onChange);
  const contentRef = useRef(content);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  onChangeRef.current = onChange;
  contentRef.current = content;

  useEffect(() => {
    if (!parent.current) return;
    const readonly = readOnly || mode === "read";
    const extensions = (locked: boolean) => [
      basicSetup,
      theme,
      language(file),
      EditorView.lineWrapping,
      EditorState.readOnly.of(locked),
      EditorView.editable.of(!locked),
      EditorView.contentAttributes.of({
        "aria-label": locked ? "ファイルの内容" : "ファイルを編集",
        spellcheck: "false",
        ...(onSelectRef.current ? { tabindex: "0" } : {}),
      }),
      ...(onSelectRef.current ? [noteMarks] : []),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !syncing.current)
          onChangeRef.current?.(update.state.doc.toString());
        if (
          onSelectRef.current &&
          update.selectionSet &&
          update.state.selection.ranges.length === 1
        ) {
          const { from, to } = update.state.selection.main;
          onSelectRef.current?.(from, to);
        }
      }),
    ];
    if (mode === "diff" && !mobile) {
      const merge = new MergeView({
        a: { doc: before, extensions: extensions(true) },
        b: { doc: contentRef.current, extensions: extensions(readonly) },
        parent: parent.current,
        highlightChanges: true,
        gutter: true,
      });
      editor.current = merge.b;
      return () => {
        editor.current = null;
        merge.destroy();
      };
    }
    const view = new EditorView({
      doc: contentRef.current,
      parent: parent.current,
      extensions: [
        ...extensions(readonly),
        ...(mode === "diff"
          ? [
              unifiedMergeView({
                original: before,
                mergeControls: false,
                highlightChanges: true,
                gutter: true,
              }),
            ]
          : []),
      ],
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [before, file, mode, readOnly, mobile, resetKey]);

  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === content) return;
    syncing.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
      });
    } finally {
      syncing.current = false;
    }
  }, [content]);

  useEffect(() => {
    if (marks) editor.current?.dispatch({ effects: setNoteMarks.of(marks) });
  }, [marks, before, file, mode, readOnly, mobile, resetKey]);

  useEffect(() => {
    const view = editor.current;
    const container = parent.current;
    if (!view || !container || !anchors || !onAnchorOffsets) return;
    let active = true;
    const measure = {
      read() {
        const top = container.getBoundingClientRect().top;
        const docTop = view.documentTop;
        return new Map(
          anchors.map(({ id, from }) => {
            if (from < 0) return [id, container.offsetHeight];
            const lineTop = docTop + view.lineBlockAt(from).top;
            const anchorTop = view.coordsAtPos(from, 1)?.top ?? lineTop;
            return [id, Math.round(anchorTop - top)];
          }),
        );
      },
      write(offsets: Map<string, number>) {
        if (active) onAnchorOffsets(offsets);
      },
    };
    const schedule = () => view.requestMeasure(measure);
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    // Wrapping coordinates become available when CodeMirror renders the passage.
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    schedule();
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("scroll", schedule, true);
    };
  }, [
    anchors,
    onAnchorOffsets,
    before,
    file,
    mode,
    readOnly,
    mobile,
    resetKey,
  ]);

  useEffect(() => {
    if (focusRange)
      editor.current?.dispatch({
        effects: EditorView.scrollIntoView(focusRange.from, { y: "center" }),
      });
  }, [focusRange]);

  return <div ref={parent} className={`code-pane ${mode}`} />;
}
