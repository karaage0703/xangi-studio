import { documentOverviews } from "../shared/document-overview.mjs";
import { Eye, EyeOff, LocateFixed, MessageSquarePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  request,
  reviewApi,
  type PageNote,
  type PagePosition,
  type Review,
  type ReviewSummary,
} from "./api";
import "./document-page-notes.css";

const center = { x: 0.5, y: 0.5 };
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const pointStyle = ({ x, y }: PagePosition) => ({
  left: `clamp(23px, ${x * 100}%, calc(100% - 23px))`,
  top: `clamp(23px, ${y * 100}%, calc(100% - 23px))`,
});
function focusDocumentItem(id: string) {
  const element = document.getElementById(id);
  element?.scrollIntoView({ block: "nearest" });
  element?.focus({ preventScroll: true });
}

export function DocumentPage({
  review,
  pages,
  onSelect,
  showPins,
  onShowPinsChange,
}: {
  review: Review;
  pages: ReviewSummary[];
  onSelect: (id: string) => void;
  showPins: boolean;
  onShowPinsChange: (visible: boolean) => void;
}) {
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [placing, setPlacing] = useState(false);
  const [cursor, setCursor] = useState(center);
  const [position, setPosition] = useState<PagePosition | null>(null);
  const [notes, setNotes] = useState(review.pageNotes ?? []);
  const [comment, setComment] = useState("");
  const [selected, setSelected] = useState("");
  const [openGroup, setOpenGroup] = useState("");
  const [saving, setSaving] = useState(false);
  const [noteError, setNoteError] = useState("");
  const receipt = useRef<{ body: string; id: string } | null>(null);
  const target = useRef<HTMLButtonElement>(null);
  const groupMenu = useRef<HTMLDivElement>(null);
  const pinToFocus = useRef("");
  const pending = useRef(false);
  const path = `/api/reviews/${encodeURIComponent(review.id)}/notes`;
  useEffect(() => {
    let active = true;
    setImage("");
    setError("");
    void reviewApi
      .pageImage(review.id)
      .then((src) => {
        if (active) setImage(src);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [review.id]);
  useEffect(() => {
    if (placing) target.current?.focus({ preventScroll: true });
  }, [placing]);
  useEffect(() => {
    if (openGroup) {
      groupMenu.current?.scrollIntoView({ block: "nearest" });
      groupMenu.current?.focus({ preventScroll: true });
    }
  }, [openGroup]);
  useEffect(() => {
    if (showPins && pinToFocus.current) {
      focusDocumentItem(pinToFocus.current);
      pinToFocus.current = "";
    }
  }, [showPins]);
  const sorted = [...pages].sort((a, b) => a.document!.page - b.document!.page);
  const index = sorted.findIndex((p) => p.id === review.id);
  const findings = (review.explanations ?? []).filter(
    (entry) => !entry.heading.endsWith("資料全体の概要"),
  );
  const aiLabels = new Map<number, string>();
  for (const [index, finding] of findings.entries()) {
    if (finding.position) aiLabels.set(index, `AI${aiLabels.size + 1}`);
  }
  const pins = [
    ...notes.map((note, index) => ({
      id: `user-${note.id}`,
      position: note.position,
      label: `${index + 1}`,
      ai: false,
    })),
    ...findings.flatMap((finding, index) =>
      finding.position
        ? [
            {
              id: `ai-${index}`,
              position: finding.position,
              label: aiLabels.get(index)!,
              ai: true,
            },
          ]
        : [],
    ),
  ];
  const groups = new Map<string, typeof pins>();
  for (const pin of pins) {
    const key = `${pin.position.x}-${pin.position.y}`;
    const entries = groups.get(key);
    if (entries) entries.push(pin);
    else groups.set(key, [pin]);
  }
  const choices = groups.get(openGroup);
  const overview = documentOverviews(pages);

  function focusItem(id: string, part: "pin" | "card") {
    setSelected(id);
    const group =
      part === "pin"
        ? [...groups].find(([, entries]) =>
            entries.some((entry) => entry.id === id),
          )
        : null;
    const targetId = `document-${part}-${group?.[0] ?? id}`;
    if (part === "pin" && !showPins) {
      pinToFocus.current = targetId;
      onShowPinsChange(true);
    } else {
      focusDocumentItem(targetId);
    }
  }

  async function mutate(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setNoteError("");
    try {
      await action();
    } catch (cause) {
      setNoteError((cause as Error).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function saveNote() {
    if (!position || !comment.trim()) return;
    const fields = {
      expectedVersion: review.version,
      position,
      comment: comment.trim(),
    };
    const body = JSON.stringify(fields);
    if (receipt.current?.body !== body)
      receipt.current = { body, id: crypto.randomUUID() };
    const note = await request<PageNote>(path, {
      method: "POST",
      body: JSON.stringify({ ...fields, noteId: receipt.current.id }),
      signal: AbortSignal.timeout(15000),
    });
    setNotes((current) => [
      ...current.filter((entry) => entry.id !== note.id),
      note,
    ]);
    setSelected(`user-${note.id}`);
    setPosition(null);
    setComment("");
    receipt.current = null;
  }
  return (
    <div className="document-view">
      <nav className="document-navigation" aria-label="PDFページ移動">
        <button
          disabled={index <= 0}
          onClick={() => onSelect(sorted[index - 1].id)}
        >
          前のページ
        </button>
        <label>
          ページ{" "}
          <select
            aria-label="PDFページ"
            value={review.id}
            onChange={(e) => onSelect(e.target.value)}
          >
            {sorted.map((p) => (
              <option key={p.id} value={p.id}>
                {p.document!.page} / {p.document!.pages}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={index >= sorted.length - 1}
          onClick={() => onSelect(sorted[index + 1].id)}
        >
          次のページ
        </button>
      </nav>
      <div className="document-columns">
        <div className="document-slide">
          <div className="document-note-toolbar">
            <button
              type="button"
              className="quiet-button"
              disabled={!image || saving || Boolean(position)}
              aria-pressed={placing}
              onClick={() => {
                setCursor(center);
                setPlacing(!placing);
              }}
            >
              <MessageSquarePlus size={16} />{" "}
              {placing ? "位置指定を取り消す" : "付箋を付ける"}
            </button>
            <button
              type="button"
              className="quiet-button"
              onClick={() => {
                setOpenGroup("");
                onShowPinsChange(!showPins);
              }}
            >
              {showPins ? <EyeOff size={16} /> : <Eye size={16} />}
              {showPins ? "ピンを隠す" : "ピンを表示"}
            </button>
            {placing && (
              <span role="status">
                ページ上の指摘箇所をタップしてください。
              </span>
            )}
          </div>
          {choices && choices.length > 1 && (
            <div
              ref={groupMenu}
              tabIndex={-1}
              role="group"
              aria-label="同じ位置のコメント"
              className="document-note-toolbar"
            >
              {choices.map((pin) => (
                <button
                  type="button"
                  className="quiet-button"
                  key={pin.id}
                  onClick={() => {
                    setOpenGroup("");
                    focusItem(pin.id, "card");
                  }}
                >
                  {pin.ai ? "AI指摘" : "付箋"} {pin.label}
                </button>
              ))}
            </div>
          )}
          {position && (
            <form
              className="document-sticky-note document-note-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void mutate(saveNote);
              }}
            >
              <label htmlFor="document-note-input">付箋コメント</label>
              <textarea
                autoFocus
                id="document-note-input"
                required
                maxLength={2000}
                rows={3}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
              <div className="document-note-actions">
                <button
                  className="document-note-save"
                  disabled={saving || !comment.trim()}
                >
                  付箋を保存
                </button>
                <button
                  type="button"
                  className="quiet-button"
                  disabled={saving}
                  onClick={() => {
                    setPosition(null);
                    setComment("");
                  }}
                >
                  取り消す
                </button>
              </div>
            </form>
          )}
          {noteError && <p role="alert">{noteError}</p>}
          <div className="document-image">
            {error ? (
              <p role="alert">
                {review.document!.page}ページ: {error}
              </p>
            ) : image ? (
              <>
                <img
                  src={image}
                  alt={`${review.document!.name} ${review.document!.page}ページ`}
                />
                {showPins &&
                  [...groups].map(([key, entries]) => {
                    const [pin] = entries;
                    const multiple = entries.length > 1;
                    return (
                      <button
                        type="button"
                        key={key}
                        id={`document-pin-${key}`}
                        className={`document-note-pin${pin.ai ? " ai" : ""}`}
                        aria-label={
                          multiple
                            ? `同じ位置のコメント${entries.length}件を開く`
                            : `${pin.ai ? "AI指摘" : "付箋"} ${pin.label}のコメントを開く`
                        }
                        aria-pressed={entries.some(
                          (entry) => entry.id === selected,
                        )}
                        aria-expanded={multiple ? openGroup === key : undefined}
                        style={pointStyle(pin.position)}
                        onClick={() =>
                          multiple
                            ? setOpenGroup(openGroup === key ? "" : key)
                            : focusItem(pin.id, "card")
                        }
                      >
                        {multiple ? `${entries.length}件` : pin.label}
                      </button>
                    );
                  })}
                {position && (
                  <span
                    className="document-note-pin pending"
                    aria-hidden="true"
                    style={pointStyle(position)}
                  >
                    ＋
                  </span>
                )}
                {placing && (
                  <button
                    type="button"
                    className="document-note-target"
                    ref={target}
                    aria-label="付箋の位置を指定。矢印キーで移動、Enterで決定"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setPlacing(false);
                        return;
                      }
                      const move: Record<string, PagePosition> = {
                        ArrowUp: { x: 0, y: -0.025 },
                        ArrowDown: { x: 0, y: 0.025 },
                        ArrowLeft: { x: -0.025, y: 0 },
                        ArrowRight: { x: 0.025, y: 0 },
                      };
                      const delta = move[event.key];
                      if (!delta) return;
                      event.preventDefault();
                      setCursor((current) => ({
                        x: clamp(current.x + delta.x),
                        y: clamp(current.y + delta.y),
                      }));
                    }}
                    onClick={(event) => {
                      const bounds =
                        event.currentTarget.getBoundingClientRect();
                      setPosition(
                        event.detail === 0
                          ? cursor
                          : {
                              x: clamp(
                                (event.clientX - bounds.left) / bounds.width,
                              ),
                              y: clamp(
                                (event.clientY - bounds.top) / bounds.height,
                              ),
                            },
                      );
                      setPlacing(false);
                    }}
                  >
                    <span
                      className="document-note-pin pending"
                      style={pointStyle(cursor)}
                      aria-hidden="true"
                    >
                      ＋
                    </span>
                  </button>
                )}
              </>
            ) : (
              <p>ページ画像を読み込み中…</p>
            )}
          </div>
          <section className="document-overview" aria-label="資料全体の概要">
            <h2>資料全体の概要</h2>
            {overview.length ? (
              overview.map((entry, index) => (
                <div key={index}>
                  <strong>{entry.label}</strong>
                  <p>{entry.text}</p>
                </div>
              ))
            ) : (
              <p>
                概要は未作成です。「レビューを開始」でページごとの確認と概要を作成できます。
              </p>
            )}
          </section>
        </div>
        <aside className="document-notes" aria-label="ページのレビュー">
          <section aria-label="ページの付箋">
            <h2>{review.document!.page}ページの付箋</h2>
            {notes.map((note, index) => {
              const id = `user-${note.id}`;
              return (
                <article
                  key={note.id}
                  tabIndex={-1}
                  id={`document-card-${id}`}
                  data-selected={selected === id}
                  className="document-sticky-note"
                >
                  <div className="document-note-actions">
                    <strong>付箋 {index + 1}</strong>
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => focusItem(id, "pin")}
                    >
                      <LocateFixed size={14} /> ページ上の位置へ
                    </button>
                  </div>
                  <p>{note.comment}</p>
                  <button
                    type="button"
                    className="quiet-button"
                    disabled={saving}
                    onClick={() =>
                      void mutate(async () => {
                        await request(
                          `${path}/${encodeURIComponent(note.id)}`,
                          { method: "DELETE" },
                        );
                        setNotes((current) =>
                          current.filter((item) => item.id !== note.id),
                        );
                      })
                    }
                  >
                    付箋を削除
                  </button>
                </article>
              );
            })}
            {!notes.length && (
              <p className="document-note-empty">付箋はまだありません。</p>
            )}
          </section>
          <h2>{review.document!.page}ページのレビュー</h2>
          {findings.map((e, index) => (
            <article
              key={index}
              tabIndex={e.position ? -1 : undefined}
              id={`document-card-ai-${index}`}
              data-selected={selected === `ai-${index}`}
              className={`document-note severity-${e.severity}`}
            >
              <h3>
                {e.severity === "danger"
                  ? "危険 · "
                  : e.severity === "warning"
                    ? "要注意 · "
                    : ""}
                {e.heading}
              </h3>
              <p>{e.summary}</p>
              <p>{e.review}</p>
              {e.impact && <p>{e.impact}</p>}
              {e.position && (
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => focusItem(`ai-${index}`, "pin")}
                >
                  <LocateFixed size={14} /> {aiLabels.get(index)}の位置へ
                </button>
              )}
            </article>
          ))}
          <details>
            <summary>抽出テキスト</summary>
            <pre>
              {review.content ||
                "抽出テキストがありません。ページ画像を確認してください。"}
            </pre>
          </details>
        </aside>
      </div>
    </div>
  );
}
