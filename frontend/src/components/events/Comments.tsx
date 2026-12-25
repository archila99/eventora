import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { admin, comments, type EventComment } from "../../api";
import { useAuth } from "../../AuthContext";
import { MAX_COMMENT, MAX_COMMENT_DEPTH } from "../../lib/limits";
import { HistoryDialog } from "../AuditList";
import { ReasonDialog, type ReasonRequest } from "../ui/dialog";

/** Writes a comment or a reply. It keeps the text if posting fails. */
function CommentForm({ label, submitLabel, onPost, onCancel }: { label: string; submitLabel: string; onPost: (text: string) => Promise<unknown>; onCancel?: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    try {
      await onPost(text);
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not post it");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-2">
      {error && <p role="alert" className="text-sm text-message-error">{error}</p>}
      <label className="block text-sm font-medium">
        {label}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX_COMMENT} required readOnly={busy}
          className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? "Posting…" : submitLabel}</button>
        {onCancel && <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>}
        <span className="text-xs text-muted-foreground">{text.length}/{MAX_COMMENT}</span>
      </div>
    </form>
  );
}

/** `open` is whether new comments are accepted. Existing ones can be withdrawn and moderated at any time. */
export function Comments({ eventId, open }: { eventId: string; open: boolean }) {
  const { user } = useAuth();
  const [list, setList] = useState<EventComment[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  const [history, setHistory] = useState<string | null>(null);

  // Signing in or out changes what the server shows, so it also reloads the list.
  const userId = user?.id;
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setList(await comments.list(eventId, signal));
      setError("");
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") setError("Comments could not be loaded. Please try again.");
    }
  }, [eventId, userId]);

  useEffect(() => {
    const ac = new AbortController();
    void refresh(ac.signal);
    return () => ac.abort();
  }, [refresh]);

  const post = async (text: string, parentId?: string) => {
    await comments.create(eventId, text, parentId);
    setReplyTo(null);
    setMessage("");
    await refresh();
  };
  const ask = (request: Omit<ReasonRequest, "onConfirm">, work: (reason: string) => Promise<unknown>, done: string) =>
    setAsking({ ...request, onConfirm: async (reason) => { await work(reason); setMessage(done); await refresh(); } });

  const ids = new Set(list?.map((c) => c.id));
  const repliesTo = new Map<string | null, EventComment[]>();
  for (const comment of list ?? []) {
    // Only the latest comments are loaded. A reply to an older one stands on its own.
    const parent = comment.parentId && ids.has(comment.parentId) ? comment.parentId : null;
    repliesTo.set(parent, [...(repliesTo.get(parent) ?? []), comment]);
  }

  const show = (c: EventComment, depth: number): React.ReactNode => {
    const replies = repliesTo.get(c.id) ?? [];
    const author = c.user?.name ?? (c.state === "WITHDRAWN" ? "Withdrawn comment" : "Hidden comment");
    return (
      <li key={c.id} className="space-y-3">
        <article aria-label={`Comment by ${author}`} className="rounded-lg border bg-card/40 p-3 sm:p-4">
          <div className="flex flex-wrap items-baseline gap-2">
            {c.user && <strong className="text-sm [overflow-wrap:anywhere]">{c.user.name} [{c.user.role.toLowerCase()}]</strong>}
            <span className="text-xs text-muted-foreground">{new Date(c.createdAt).toLocaleString()}</span>
            {c.state === "HIDDEN" && c.content !== null && <span className="badge badge-pending">Hidden</span>}
          </div>
          {c.content !== null ? (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{c.content}</p>
          ) : (
            <p className="mt-2 text-sm italic text-muted-foreground">
              {c.state === "WITHDRAWN" ? "This comment was withdrawn by its author." : "This comment was hidden by a moderator."}
            </p>
          )}
          {c.hiddenReason && (
            <p className="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {c.mine ? "A moderator hid your comment. Only you and moderators can read it." : "Only its author and moderators can read this."} Reason: {c.hiddenReason}
            </p>
          )}
          {user && (
            <div className="mt-2 flex flex-wrap gap-2">
              {open && c.state === "VISIBLE" && !c.mine && depth < MAX_COMMENT_DEPTH && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReplyTo(c.id)}>Reply</button>
              )}
              {c.mine && c.state !== "WITHDRAWN" && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => ask({
                  title: "Withdraw your comment?", danger: true, confirmLabel: "Withdraw this comment",
                  explanation: "Its text and your name will no longer be shown to anyone. Replies stay. This can't be undone.",
                }, () => comments.withdraw(eventId, c.id), "Comment withdrawn")}>Withdraw</button>
              )}
              {user.role === "ADMIN" && c.state === "VISIBLE" && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => ask({
                  title: "Hide this comment?", danger: true, confirmLabel: "Hide this comment", reasonLabel: "Reason, shown to the author",
                  explanation: "Only its author and administrators will be able to read it. Replies stay. You can restore it later.",
                }, (reason) => admin.hideComment(c.id, reason), "Comment hidden")}>Hide</button>
              )}
              {user.role === "ADMIN" && c.state === "HIDDEN" && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => ask({
                  title: "Restore this comment?", confirmLabel: "Restore this comment", reasonLabel: "Reason, kept in the audit log",
                  explanation: "Everyone will be able to read it again.",
                }, (reason) => admin.restoreComment(c.id, reason), "Comment restored")}>Restore</button>
              )}
              {user.role === "ADMIN" && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHistory(c.id)}>History</button>}
            </div>
          )}
          {replyTo === c.id && <CommentForm label="Your reply" submitLabel="Post reply" onPost={(text) => post(text, c.id)} onCancel={() => setReplyTo(null)} />}
        </article>
        {replies.length > 0 && <ul className="ml-2 space-y-3 sm:ml-4">{replies.map((r) => show(r, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <section aria-labelledby="comments" className="card mt-4">
      {asking && <ReasonDialog {...asking} onClose={() => setAsking(null)} />}
      {history && <HistoryDialog title="History of this comment" entityType="EventComment" entityId={history} onClose={() => setHistory(null)} />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="comments" className="text-lg font-semibold">Comments</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => refresh()}>Refresh</button>
      </div>
      <p role="status" className="mb-3 text-sm text-message-success empty:hidden">{message}</p>
      {error ? <p role="alert" className="text-sm text-message-error">{error}</p>
        : !list ? <p className="text-muted-foreground">Loading comments…</p>
        : list.length === 0 ? <p className="text-muted-foreground">No comments yet.</p>
        : <ul className="space-y-3">{(repliesTo.get(null) ?? []).map((c) => show(c, 1))}</ul>}
      {!open ? <p className="mt-4 text-sm text-muted-foreground">Comments are closed for this event.</p>
        : user ? <CommentForm label="Add a comment" submitLabel="Post comment" onPost={(text) => post(text)} />
        : <p className="mt-4 text-muted-foreground"><Link to="/login">Log in</Link> to comment.</p>}
    </section>
  );
}
