import { RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { admin, comments, type EventComment } from "../../api";
import { useAuth } from "../../AuthContext";
import { MAX_COMMENT, MAX_COMMENT_DEPTH } from "../../lib/limits";
import { usePages } from "../../hooks/usePages";
import { HistoryDialog } from "../AuditList";
import { LoadMore } from "../LoadMore";
import { Alert, LoadFailed } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ReasonDialog, type ReasonRequest } from "../ui/dialog";
import { control } from "../ui/field";
import { Skeleton } from "../ui/skeleton";
import { useToast } from "../ui/toast";
import { moment } from "../../lib/dates";
import { cn } from "../../lib/utils";

const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).map((word) => [...word][0]).filter((_, i, all) => i === 0 || i === all.length - 1).join("").toUpperCase();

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
    <form onSubmit={submit} className="space-y-3">
      {error && <Alert kind="danger">{error}</Alert>}
      <label className="block text-sm font-semibold">
        {label}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX_COMMENT} required readOnly={busy} className={cn(control(), "mt-1.5 block h-auto py-2.5 font-normal")} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={busy}>{busy ? "Posting…" : submitLabel}</Button>
        {onCancel && <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{text.length}/{MAX_COMMENT}</span>
      </div>
    </form>
  );
}

/** `open` is whether new comments are accepted. Existing ones can be withdrawn and moderated at any time. */
export function Comments({ eventId, open }: { eventId: string; open: boolean }) {
  const { user } = useAuth();
  const notify = useToast();
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  const [history, setHistory] = useState<string | null>(null);

  // Signing in or out changes what the server shows, so it also reloads the list.
  const userId = user?.id;
  const pages = usePages(useCallback((cursor, signal) => comments.list(eventId, cursor, signal), [eventId, userId]));
  const { items: list, reload: refresh } = pages;

  const post = async (text: string, parentId?: string) => {
    await comments.create(eventId, text, parentId);
    setReplyTo(null);
    await refresh();
  };
  const ask = (request: Omit<ReasonRequest, "onConfirm">, work: (reason: string) => Promise<unknown>, done: string) =>
    setAsking({ ...request, onConfirm: async (reason) => { await work(reason); notify("ok", done); await refresh(); } });

  const ids = new Set(list?.map((c) => c.id));
  const repliesTo = new Map<string | null, EventComment[]>();
  for (const comment of list ?? []) {
    // Older comments are on later pages. Until then, a reply to one stands on its own; it moves into place afterwards.
    const parent = comment.parentId && ids.has(comment.parentId) ? comment.parentId : null;
    repliesTo.set(parent, [...(repliesTo.get(parent) ?? []), comment]);
  }

  const show = (c: EventComment, depth: number): React.ReactNode => {
    const replies = repliesTo.get(c.id) ?? [];
    const author = c.user?.name ?? (c.state === "WITHDRAWN" ? "Withdrawn comment" : "Hidden comment");
    return (
      <li key={c.id} className="space-y-5">
        <article aria-label={`Comment by ${author}`} className="flex gap-3">
          <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold", c.user ? "bg-info-soft text-info" : "bg-muted text-muted-foreground")}>{c.user ? initials(c.user.name) : "–"}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {c.user && <strong className="written text-sm">{c.user.name}</strong>}
              {c.user && c.user.role !== "USER" && <Badge tone="info">{c.user.role === "ARTIST" ? "Artist" : "Administrator"}</Badge>}
              <time dateTime={c.createdAt} className="text-xs text-muted-foreground">{moment(c.createdAt)}</time>
              {c.state === "HIDDEN" && c.content !== null && <Badge tone="warning">Hidden</Badge>}
            </div>
            {c.parentId && !ids.has(c.parentId) && <p className="mt-1 text-xs text-muted-foreground">In reply to an older comment</p>}
            {c.content !== null ? (
              <p className="written mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{c.content}</p>
            ) : (
              <p className="mt-1.5 text-sm italic text-muted-foreground">
                {c.state === "WITHDRAWN" ? "This comment was withdrawn by its author." : "This comment was hidden by a moderator."}
              </p>
            )}
            {c.hiddenReason && (
              <p className="written mt-1.5 text-sm text-muted-foreground">
                {c.mine ? "A moderator hid your comment. Only you and moderators can read it." : "Only its author and moderators can read this."} Reason: {c.hiddenReason}
              </p>
            )}
            {user && (
              <div className="-ml-3 mt-1 flex flex-wrap">
                {open && c.state === "VISIBLE" && !c.mine && depth < MAX_COMMENT_DEPTH && (
                  <Button size="sm" variant="ghost" onClick={() => setReplyTo(c.id)}>Reply</Button>
                )}
                {c.mine && c.state !== "WITHDRAWN" && (
                  <Button size="sm" variant="ghost" onClick={() => ask({
                    title: "Withdraw your comment?", danger: true, confirmLabel: "Withdraw this comment",
                    explanation: "Its text and your name will no longer be shown to anyone. Replies stay. This can't be undone.",
                  }, () => comments.withdraw(eventId, c.id), "Comment withdrawn")}>Withdraw</Button>
                )}
                {user.role === "ADMIN" && c.state === "VISIBLE" && (
                  <Button size="sm" variant="ghost" className="text-danger" onClick={() => ask({
                    title: "Hide this comment?", danger: true, confirmLabel: "Hide this comment", reasonLabel: "Reason, shown to the author",
                    explanation: "Only its author and administrators will be able to read it. Replies stay. You can restore it later.",
                  }, (reason) => admin.hideComment(c.id, reason), "Comment hidden")}>Hide</Button>
                )}
                {user.role === "ADMIN" && c.state === "HIDDEN" && c.content !== null && (
                  <Button size="sm" variant="ghost" onClick={() => ask({
                    title: "Restore this comment?", confirmLabel: "Restore this comment", reasonLabel: "Reason, kept in the audit log",
                    explanation: "Everyone will be able to read it again.",
                  }, (reason) => admin.restoreComment(c.id, reason), "Comment restored")}>Restore</Button>
                )}
                {user.role === "ADMIN" && <Button size="sm" variant="ghost" onClick={() => setHistory(c.id)}>History</Button>}
              </div>
            )}
            {replyTo === c.id && <div className="mt-2"><CommentForm label="Your reply" submitLabel="Post reply" onPost={(text) => post(text, c.id)} onCancel={() => setReplyTo(null)} /></div>}
          </div>
        </article>
        {/* The line joins the replies to their comment. A small step keeps five levels readable on a phone. */}
        {replies.length > 0 && <ul aria-label={`Replies to ${author}`} className="ml-1 space-y-5 border-l-2 border-border pl-3 sm:ml-4 sm:pl-6">{replies.map((r) => show(r, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <section aria-labelledby="comments" className="card p-5 sm:p-7">
      {asking && <ReasonDialog {...asking} onClose={() => setAsking(null)} />}
      {history && <HistoryDialog title="History of this comment" entityType="EventComment" entityId={history} onClose={() => setHistory(null)} />}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 id="comments" className="text-lg font-bold tracking-tight">Comments</h2>
        <Button size="sm" variant="ghost" className="-mr-3" onClick={() => refresh()}><RefreshCw aria-hidden="true" className="size-4" />Refresh</Button>
      </div>
      <div className="mb-7">
        {!open ? <p className="text-sm text-muted-foreground">Comments are closed for this event.</p>
          : user ? <CommentForm label="Add a comment" submitLabel="Post comment" onPost={(text) => post(text)} />
          : <p className="text-sm text-muted-foreground"><Link to="/login" state={{ from: `/events/${eventId}` }} className="link">Log in</Link> to comment.</p>}
      </div>
      {!list && pages.error ? <LoadFailed onRetry={refresh}>Comments could not be loaded. Please try again.</LoadFailed>
        : !list ? <Skeleton label="Loading comments…" />
        : list.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p>
        : <ul className="space-y-6">{(repliesTo.get(null) ?? []).map((c) => show(c, 1))}</ul>}
      <LoadMore {...pages} label="comments" />
    </section>
  );
}
