import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LocateFixed, MessageSquarePlus } from "lucide-react";
import {
  locateAnchor,
  makeAnchor,
  manuscriptText,
} from "../shared/manuscript-notes.mjs";
import {
  request,
  type ManuscriptNote,
  type Review,
  type TextAnchor,
} from "./api";
import { CodePane } from "./CodePane";
import "./manuscript-notes.css";

type Work = {
  id: string;
  purpose?: "manuscript-review" | "manuscript-revision";
  baseVersion: string;
  status: string;
  findings?: { quote: string; comment: string; anchor: TextAnchor | null }[];
  revision?: { noteId: string; from: number; quote: string };
  replacement?: string;
  error?: string;
};
type Card = {
  id: string;
  comment: string;
  quote: string;
  from: number;
  ai: boolean;
};

const draftId = "new-note";

export function ManuscriptNotes({
  review,
  locked,
  managed,
  onApply,
  onNotesChange,
}: {
  review: Review;
  locked: boolean;
  managed: boolean;
  onApply: (content: string) => void;
  onNotesChange: (notes: ManuscriptNote[]) => void;
}) {
  const notes = review.manuscriptNotes;
  const [works, setWorks] = useState<Work[]>([]);
  const [selection, setSelection] = useState<TextAnchor | null>(null);
  const [composing, setComposing] = useState<TextAnchor | null>(null);
  const [comment, setComment] = useState("");
  const [selected, setSelected] = useState("");
  const [focusRange, setFocusRange] = useState<{
    from: number;
    to: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(false);
  const rail = useRef<HTMLElement>(null);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const [offsets, setOffsets] = useState(() => new Map<string, number>());
  const updateOffsets = useCallback((next: Map<string, number>) => {
    setOffsets((previous) =>
      previous.size === next.size &&
      [...next].every(([id, top]) => previous.get(id) === top)
        ? previous
        : next,
    );
  }, []);
  const noteReceipt = useRef<{ body: string; id: string } | null>(null);
  const aiReceipt = useRef<{ body: string; id: string } | null>(null);
  const content = manuscriptText(review.content);
  const path = `/api/reviews/${encodeURIComponent(review.id)}`;
  const newestFirst = useMemo(() => [...works].reverse(), [works]);
  const latestReview = newestFirst.find(
    (work) => work.purpose === "manuscript-review",
  );
  const completed = newestFirst.find(
    (work) =>
      work.purpose === "manuscript-review" && work.status === "succeeded",
  );
  const active = works.some((work) =>
    ["dispatching", "queued", "running"].includes(work.status),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const cards = useMemo<Card[]>(() => {
    const user = (notes ?? []).map((note) => ({
      id: note.id,
      comment: note.comment,
      quote: note.anchor.quote,
      from: locateAnchor(
        content,
        note.anchor,
        note.baseVersion === review.version,
      ),
      ai: false,
    }));
    const findings = completed?.findings ?? [];
    const ai = findings.map((finding, index) => ({
      id: `${completed?.id}-${index}`,
      comment: finding.comment,
      quote: finding.quote,
      from: finding.anchor
        ? locateAnchor(
            content,
            finding.anchor,
            completed?.baseVersion === review.version,
          )
        : -1,
      ai: true,
    }));
    const lines = content.split("\n");
    const legacy = (review.explanations ?? []).map((finding, index) => {
      const line = finding.newStart - 1;
      const quote = lines[line] ?? "";
      return {
        id: `review-${index}`,
        ai: true,
        comment: [finding.heading, finding.summary, finding.review]
          .filter(Boolean)
          .join("\n"),
        quote,
        from: quote.trim()
          ? lines.slice(0, line).join("\n").length + (line ? 1 : 0)
          : -1,
      };
    });
    return [...user, ...ai, ...legacy].sort(
      (a, b) =>
        (a.from < 0 ? Infinity : a.from) - (b.from < 0 ? Infinity : b.from),
    );
  }, [notes, completed, content, review.explanations, review.version]);
  const draft = composing ?? (!locked ? selection : null);
  const anchors = useMemo(
    () =>
      [...cards, ...(draft ? [{ id: draftId, from: draft.from }] : [])].sort(
        (a, b) =>
          (a.from < 0 ? Infinity : a.from) - (b.from < 0 ? Infinity : b.from),
      ),
    [cards, draft],
  );
  const priority = draft ? draftId : selected;

  useLayoutEffect(() => {
    // The add button and form share an anchor but replace each other in the DOM.
    const container = rail.current;
    if (!container) return;
    const entries = anchors.flatMap(({ id }) => {
      const element = document.getElementById(`manuscript-card-${id}`);
      const top = offsets.get(id);
      return element && top !== undefined ? [{ element, id, top }] : [];
    });
    const placeCards = () => {
      const gap = 8;
      // Keep the note being written or inspected beside its passage.
      const pinned = entries.find((entry) => entry.id === priority);
      const reservedBottom = pinned
        ? pinned.top + pinned.element.offsetHeight + gap
        : 0;
      let bottom = 0;
      for (const { element, id, top } of entries) {
        const height = element.offsetHeight;
        let y = Math.max(top, bottom);
        if (id === priority) y = top;
        else if (pinned && y < reservedBottom && y + height + gap > pinned.top)
          y = reservedBottom;
        element.style.top = `${y}px`;
        bottom = Math.max(bottom, y + height + gap);
      }
      container.style.minHeight = `${bottom}px`;
    };
    placeCards();
    const observer = new ResizeObserver(placeCards);
    for (const { element } of entries) observer.observe(element);
    return () => observer.disconnect();
  }, [anchors, offsets, priority, composing]);

  useLayoutEffect(() => {
    if (composing) commentInput.current?.focus({ preventScroll: true });
  }, [composing]);

  const marks = useMemo(
    () =>
      cards.flatMap((card) =>
        card.from < 0
          ? []
          : [
              {
                id: card.id,
                from: card.from,
                to: card.from + card.quote.length,
                active: selected === card.id,
              },
            ],
      ),
    [cards, selected],
  );

  useEffect(() => {
    if (!managed) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const list = await request<Work[]>(`${path}/requests`, {
          signal: AbortSignal.timeout(15000),
        });
        if (alive) {
          setWorks(list);
          setLoadError("");
          setAiReady(true);
        }
      } catch (cause) {
        if (alive) setLoadError((cause as Error).message);
      } finally {
        if (alive) timer = setTimeout(load, 2000);
      }
    }
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [managed, path]);

  async function mutate(operation: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function saveNote() {
    if (!composing || locked || !comment.trim()) return;
    const data = {
      expectedVersion: review.version,
      from: composing.from,
      to: composing.from + composing.quote.length,
      comment: comment.trim(),
    };
    const body = JSON.stringify(data);
    if (noteReceipt.current?.body !== body)
      noteReceipt.current = { body, id: crypto.randomUUID() };
    const note = await request<ManuscriptNote>(`${path}/notes`, {
      method: "POST",
      body: JSON.stringify({ ...data, noteId: noteReceipt.current.id }),
    });
    onNotesChange([
      ...(notes ?? []).filter((entry) => entry.id !== note.id),
      note,
    ]);
    setSelected(note.id);
    setComment("");
    setComposing(null);
    noteReceipt.current = null;
  }

  async function ask(noteId?: string) {
    if (locked || !aiReady || active) return;
    const data = {
      purpose: noteId ? "manuscript-revision" : "manuscript-review",
      instruction: noteId ? "付箋に沿った置換案を作成" : "原稿をレビュー",
      expectedVersion: review.version,
      ...(noteId ? { noteId } : {}),
    };
    const body = JSON.stringify(data);
    if (aiReceipt.current?.body !== body)
      aiReceipt.current = { body, id: crypto.randomUUID() };
    const work = await request<Work>(`${path}/requests`, {
      method: "POST",
      body: JSON.stringify({ ...data, requestId: aiReceipt.current.id }),
      signal: AbortSignal.timeout(15000),
    });
    setWorks((current) => [
      ...current.filter((entry) => entry.id !== work.id),
      work,
    ]);
    aiReceipt.current = null;
  }

  return (
    <section className="manuscript-notes" aria-label="原稿の付箋">
      <div className="manuscript-tools">
        {managed && (
          <button
            type="button"
            className="quiet-button"
            disabled={locked || active || busy || !aiReady}
            onClick={() => void mutate(() => ask())}
          >
            AIレビューを依頼
          </button>
        )}
        {active && <span role="status">AI処理中</span>}
        {locked && (
          <span role="status">本文を保存すると付箋を追加・修正できます。</span>
        )}
        {!locked && !selection && !composing && (
          <span>指摘したい本文を1,200文字以内で選択してください。</span>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {latestReview?.error && <p role="alert">{latestReview.error}</p>}
      {completed?.findings?.length === 0 && (
        <p role="status">AIレビューで指摘はありませんでした。</p>
      )}
      <div className="manuscript-layout">
        <div
          className="manuscript-source"
          onPointerUp={(event) => {
            if (event.button !== 0 || window.getSelection()?.toString()) return;
            const marker = (event.target as Element).closest<HTMLElement>(
              "[data-note-id]",
            );
            const id = marker?.dataset.noteId;
            if (id) {
              setSelected(id);
              requestAnimationFrame(() => {
                document
                  .getElementById(`manuscript-card-${id}`)
                  ?.scrollIntoView({ block: "nearest" });
              });
            }
          }}
        >
          <CodePane
            content={content}
            file={review.file}
            mode="read"
            resetKey={review.id}
            onSelect={(from, to) => setSelection(makeAnchor(content, from, to))}
            marks={marks}
            focusRange={focusRange}
            anchors={anchors}
            onAnchorOffsets={updateOffsets}
          />
        </div>
        <aside className="manuscript-rail" aria-label="付箋一覧" ref={rail}>
          {draft && !composing && (
            <button
              id={`manuscript-card-${draftId}`}
              type="button"
              className="quiet-button manuscript-add-note manuscript-positioned"
              disabled={busy}
              onClick={() => {
                setComposing(draft);
                setSelection(null);
                setComment("");
              }}
            >
              <MessageSquarePlus size={15} /> 選択範囲に付箋
            </button>
          )}
          {composing && (
            <form
              id={`manuscript-card-${draftId}`}
              className="manuscript-note manuscript-positioned"
              onSubmit={(event) => {
                event.preventDefault();
                void mutate(saveNote);
              }}
            >
              <blockquote>{composing.quote}</blockquote>
              <label htmlFor="manuscript-comment">コメント</label>
              <textarea
                id="manuscript-comment"
                ref={commentInput}
                required
                maxLength={2000}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
              <div className="manuscript-note-actions">
                <button
                  className="primary-button"
                  disabled={locked || busy || !comment.trim()}
                >
                  付箋を保存
                </button>
                <button
                  type="button"
                  className="quiet-button"
                  disabled={busy}
                  onClick={() => {
                    setSelection(composing);
                    setComposing(null);
                  }}
                >
                  取り消す
                </button>
              </div>
            </form>
          )}
          {cards.map((card) => {
            const work = newestFirst.find(
              (entry) => entry.revision?.noteId === card.id,
            );
            const revision = work?.revision;
            const applicable =
              work?.status === "succeeded" &&
              work.baseVersion === review.version &&
              revision &&
              revision.from === card.from &&
              content.startsWith(revision.quote, revision.from) &&
              work.replacement !== undefined &&
              work.replacement !== revision.quote;
            return (
              <article
                key={card.id}
                id={`manuscript-card-${card.id}`}
                data-selected={selected === card.id}
                className="manuscript-note manuscript-positioned"
              >
                <div className="manuscript-note-label">
                  <strong>{card.ai ? "AIレビュー" : "コメント"}</strong>
                  {card.from >= 0 ? (
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => {
                        setSelected(card.id);
                        setFocusRange({
                          from: card.from,
                          to: card.from + card.quote.length,
                        });
                      }}
                    >
                      <LocateFixed size={14} /> 本文へ
                    </button>
                  ) : (
                    <small>位置を特定できません</small>
                  )}
                </div>
                {card.quote && <blockquote>{card.quote}</blockquote>}
                <p>{card.comment}</p>
                {!card.ai && (
                  <div className="manuscript-note-actions">
                    {managed && !review.readOnly && (
                      <button
                        type="button"
                        className="quiet-button"
                        disabled={
                          card.from < 0 || locked || active || busy || !aiReady
                        }
                        onClick={() => void mutate(() => ask(card.id))}
                      >
                        AIに修正案を依頼
                      </button>
                    )}
                    <button
                      type="button"
                      className="quiet-button"
                      disabled={busy}
                      onClick={() =>
                        void mutate(async () => {
                          await request(
                            `${path}/notes/${encodeURIComponent(card.id)}`,
                            { method: "DELETE" },
                          );
                          onNotesChange(
                            (notes ?? []).filter((note) => note.id !== card.id),
                          );
                        })
                      }
                    >
                      付箋を削除
                    </button>
                  </div>
                )}
                {work?.error && <p role="alert">{work.error}</p>}
                {applicable && (
                  <div className="manuscript-proposal">
                    <strong>置換案</strong>
                    <p>{work.replacement || "選択範囲を削除"}</p>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={locked || busy || review.readOnly}
                      onClick={() =>
                        void mutate(async () => {
                          const latest = await request<Review>(path);
                          if (latest.version !== review.version)
                            throw new Error(
                              "本文が更新されました。開き直してから修正案を確認してください。",
                            );
                          if (!mounted.current) return;
                          onApply(
                            content.slice(0, revision.from) +
                              work.replacement +
                              content.slice(
                                revision.from + revision.quote.length,
                              ),
                          );
                        })
                      }
                    >
                      修正案を下書きに反映
                    </button>
                  </div>
                )}
                {work?.status === "succeeded" && !applicable && (
                  <p role="status">
                    {work.baseVersion === review.version
                      ? "置換案に変更はありません。"
                      : "本文が変わりました。もう一度修正案を依頼してください。"}
                  </p>
                )}
              </article>
            );
          })}
          {!cards.length && !draft && (
            <p className="manuscript-empty">付箋はまだありません。</p>
          )}
        </aside>
      </div>
    </section>
  );
}
