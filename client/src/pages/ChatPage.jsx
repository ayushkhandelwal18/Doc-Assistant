import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL, apiRequest } from '../lib/api.js';
import { useAuth } from '../auth/useAuth.js';
import PdfCitationModal from '../components/PdfCitationModal.jsx';
import { cleanExtractedPassage } from '../lib/pdf-highlight.js';
import {
  extractCitedHint,
  isDummyDocumentLabel,
  normalizeChatMessage,
  normalizeCompletedChat,
  normalizeConversation,
  normalizeConversationList,
  normalizeFeedbackResponse,
  normalizeMessageList,
  normalizePackageList,
  parseMessageBlocks,
  restoreComposerDraft,
} from './chat-data.js';

const INSUFFICIENT_EVIDENCE_TEXT =
  'I could not find sufficient information in the accessible documents to answer this question.';

function messageText(message) {
  return typeof message.content === 'string' ? message.content : '';
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M11.5 2.5a1.4 1.4 0 0 1 2 2L5.2 12.8 2.5 13.5l.7-2.7L11.5 2.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4.2h11M5.8 4.2V2.7h4.4v1.5M4.3 4.2l.6 9.1h6.2l.6-9.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DocumentIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 2.2h5.2L12.5 5.5v8.3H4V2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M9 2.2v3.5h3.5M6 8.3h4.2M6 10.8h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ThumbIcon({ up = true }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {up ? (
        <path d="M5.5 7.2 7.8 2.5a1.2 1.2 0 0 1 2.2.7v2.6h2.8a1.2 1.2 0 0 1 1.2 1.4l-.8 5a1.3 1.3 0 0 1-1.3 1.1H5.5V7.2ZM2.5 7.2h3v6.1h-3V7.2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      ) : (
        <path d="M5.5 8.8 7.8 13.5a1.2 1.2 0 0 0 2.2-.7v-2.6h2.8a1.2 1.2 0 0 0 1.2-1.4l-.8-5a1.3 1.3 0 0 0-1.3-1.1H5.5v6.1ZM2.5 2.7h3v6.1h-3V2.7Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 18 18" width="17" height="17" fill="none" aria-hidden="true">
      <path d="M9 2.2 10.6 6.4 14.8 8 10.6 9.6 9 13.8 7.4 9.6 3.2 8 7.4 6.4 9 2.2Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="m13.2 13.2 3.8 3.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function CitationCard({ citation, clauseLabel, onOpen }) {
  const isDummy = citation.isDummyContent || isDummyDocumentLabel(citation.documentTitle);
  const pageLabel = citation.pageEnd && citation.pageEnd > citation.pageNumber
    ? `Page ${citation.pageNumber} (pp. ${citation.pageNumber}–${citation.pageEnd})`
    : `Page ${citation.pageNumber}`;

  return (
    <button
      className="citation-card"
      type="button"
      onClick={() => onOpen(citation)}
      title={`Open ${citation.documentTitle}, ${pageLabel}`}
    >
      <span className="citation-card-icon">
        <DocumentIcon />
      </span>
      <span className="citation-card-copy">
        <span className="citation-card-title-row">
          <strong>{citation.documentTitle}</strong>
          {isDummy && <span className="citation-dummy-tag">Test / Dummy</span>}
        </span>
        <span className="citation-card-submeta">
          <small>{pageLabel}</small>
          {clauseLabel && <span className="citation-clause-tag">Clause {clauseLabel}</span>}
        </span>
      </span>
      <span className="citation-open" aria-hidden="true">Open PDF ↗</span>
    </button>
  );
}

function FormattedAnswer({ content, isStreaming }) {
  const blocks = parseMessageBlocks(content);
  if (!blocks.length) {
    return (
      <div className="chat-message-content">
        {content}
        {isStreaming && <span className="chat-cursor" aria-hidden="true" />}
      </div>
    );
  }

  return (
    <div className="chat-message-content chat-formatted-content">
      {blocks.map((block, idx) => {
        const isLast = idx === blocks.length - 1;
        if (block.type === 'ul') {
          return (
            <ul key={idx} className="chat-list">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  {item}
                  {isStreaming && isLast && itemIdx === block.items.length - 1 && (
                    <span className="chat-cursor" aria-hidden="true" />
                  )}
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx} start={block.start} className="chat-list">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  {item}
                  {isStreaming && isLast && itemIdx === block.items.length - 1 && (
                    <span className="chat-cursor" aria-hidden="true" />
                  )}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="chat-paragraph">
            {block.text}
            {isStreaming && isLast && <span className="chat-cursor" aria-hidden="true" />}
          </p>
        );
      })}
    </div>
  );
}

function MessageFeedback({ message, onSubmit }) {
  const saved = message.feedback?.[0];
  const [comment, setComment] = useState(saved?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(rating, nextComment = comment) {
    setBusy(true);
    setError('');
    setStatusMessage('');
    try {
      await onSubmit(message.id, rating, nextComment);
      setStatusMessage('Saved');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="message-feedback">
      <span className="feedback-prompt">Was this answer helpful?</span>
      <div className="feedback-buttons">
        <button
          type="button"
          className={saved?.rating === 1 ? 'feedback-choice is-selected' : 'feedback-choice'}
          aria-label="This answer was helpful"
          aria-pressed={saved?.rating === 1}
          disabled={busy}
          onClick={() => submit(1)}
        >
          <ThumbIcon up />
          <span>Helpful</span>
        </button>
        <button
          type="button"
          className={saved?.rating === -1 ? 'feedback-choice is-selected' : 'feedback-choice'}
          aria-label="This answer was not helpful"
          aria-pressed={saved?.rating === -1}
          disabled={busy}
          onClick={() => submit(-1)}
        >
          <ThumbIcon up={false} />
          <span>Needs work</span>
        </button>
      </div>
      <div className="feedback-comment-row">
        <label className="feedback-comment">
          <span className="sr-only">Optional feedback comment</span>
          <input
            value={comment}
            maxLength={1000}
            placeholder="Add an optional comment…"
            onChange={(event) => {
              setComment(event.target.value);
              setStatusMessage('');
            }}
          />
        </label>
        {saved?.rating && comment !== (saved?.comment ?? '') && (
          <button
            type="button"
            className="button button-quiet feedback-save-button"
            disabled={busy}
            onClick={() => submit(saved.rating, comment)}
          >
            Save note
          </button>
        )}
      </div>
      {statusMessage && <span className="feedback-saved" role="status">{statusMessage}</span>}
      {error && <span className="feedback-error" role="alert">{error}</span>}
    </div>
  );
}

export default function ChatPage() {
  const { user } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [packages, setPackages] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [packageId, setPackageId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [partialAnswer, setPartialAnswer] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selectedCitation, setSelectedCitation] = useState(null);
  const [viewerError, setViewerError] = useState('');
  const abortRef = useRef(null);
  const retryRef = useRef(null);
  const messageEndRef = useRef(null);
  const createConversationLock = useRef(false);
  const sendMessageLock = useRef(false);

  const loadWorkspace = useCallback(async () => {
    try {
      const [conversationData, packageData] = await Promise.all([
        apiRequest('/chat/conversations'),
        apiRequest('/packages'),
      ]);
      setConversations(normalizeConversationList(conversationData));
      setPackages(normalizePackageList(packageData));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest('/chat/conversations'),
      apiRequest('/packages'),
    ])
      .then(([conversationData, packageData]) => {
        if (!active) return;
        setConversations(normalizeConversationList(conversationData));
        setPackages(normalizePackageList(packageData));
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeId) {
      return undefined;
    }
    let active = true;
    apiRequest(`/chat/conversations/${activeId}/messages`)
      .then((result) => {
        if (active) setMessages(normalizeMessageList(result));
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });
    return () => {
      active = false;
    };
  }, [activeId]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, partialAnswer]);

  async function createConversation({ activate = true } = {}) {
    if (createConversationLock.current) return null;
    createConversationLock.current = true;
    setError('');
    try {
      const result = await apiRequest('/chat/conversations', {
        method: 'POST',
        body: { packageId: packageId || null },
      });
      const conversation = normalizeConversation(result?.conversation);
      setConversations((current) => [conversation, ...current]);
      setMessages([]);
      if (activate) {
        setActiveId(conversation.id);
        setHistoryOpen(false);
      }
      return conversation.id;
    } catch (requestError) {
      setError(requestError.message);
      return null;
    } finally {
      createConversationLock.current = false;
    }
  }

  async function loadSse(response, onDelta, onCompleted) {
    if (!response.ok) {
      const text = await response.text();
      let payload;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }
      throw new Error(payload?.error ?? 'The chat request could not be completed.');
    }
    if (!response.body) throw new Error('The chat connection returned no stream.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let completed = null;
    let streamedError = '';

    function processEvent(block) {
      const lines = block.split(/\r?\n/);
      const eventName = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
      const dataLine = lines.find((line) => line.startsWith('data:'))?.slice(5).trim();
      if (!dataLine) return;
      let data;
      try {
        data = JSON.parse(dataLine);
      } catch {
        throw new Error('The chat stream returned malformed data.');
      }
      if (eventName === 'delta') {
        if (typeof data?.text !== 'string') {
          throw new Error('The chat stream returned an invalid answer segment.');
        }
        onDelta(data.text);
      }
      if (eventName === 'completed') completed = normalizeCompletedChat(data);
      if (eventName === 'error') {
        streamedError = typeof data?.error === 'string' && data.error
          ? data.error
          : 'The answer could not be completed.';
      }
    }

    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = blocks.pop() ?? '';
      blocks.forEach(processEvent);
      if (done) break;
    }
    if (pending.trim()) processEvent(pending);
    if (streamedError) throw new Error(streamedError);
    if (!completed) throw new Error('The response ended before the answer was saved.');
    onCompleted(completed);
  }

  async function sendQuestion(text, conversationId, requestId, {
    restoreDraftOnPreAcceptFailure = false,
    submittedDraft = text,
  } = {}) {
    if (sendMessageLock.current) return;
    sendMessageLock.current = true;
    const userTempId = `user-${requestId}`;
    const assistantTempId = `assistant-${requestId}`;
    setError('');
    setPartialAnswer('');
    setSending(true);

    setMessages((current) => {
      const withoutTemporary = current.filter((message) => (
        message.id !== userTempId && message.id !== assistantTempId
      ));
      return [
        ...withoutTemporary,
        normalizeChatMessage({ id: userTempId, role: 'USER', content: text }),
        normalizeChatMessage({
          id: assistantTempId,
          role: 'ASSISTANT',
          content: '',
          isStreaming: true,
        }),
      ];
    });

    const controller = new AbortController();
    abortRef.current = controller;
    let partial = '';
    let acceptedByServer = false;
    try {
      const response = await fetch(
        `${API_BASE_URL}/chat/conversations/${conversationId}/stream`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: text, clientRequestId: requestId }),
          signal: controller.signal,
        },
      );
      if (response.ok) {
        acceptedByServer = true;
      }
      await loadSse(
        response,
        (delta) => {
          partial += delta;
          setPartialAnswer(partial);
          setMessages((current) => current.map((message) => (
            message.id === assistantTempId ? { ...message, content: partial } : message
          )));
        },
        (result) => {
          const completedAssistant = {
            ...result.assistantMessage,
            relatedPassages: result.relatedPassages ?? [],
          };
          setMessages((current) => current.map((message) => {
            if (message.id === userTempId) return result.userMessage;
            if (message.id === assistantTempId) return completedAssistant;
            return message;
          }));
        },
      );
      setActiveId(conversationId);
      retryRef.current = null;
      setPartialAnswer('');
      await loadWorkspace();
    } catch (requestError) {
      setActiveId(conversationId);
      retryRef.current = { text, conversationId, requestId };
      if (!acceptedByServer && restoreDraftOnPreAcceptFailure && requestError.name !== 'AbortError') {
        setQuestion((current) => restoreComposerDraft(current, submittedDraft));
      }
      setError(requestError.name === 'AbortError'
        ? 'Generation cancelled. Your question is saved; retry to continue.'
        : requestError.message);
      setMessages((current) => current.map((message) => (
        message.id === assistantTempId
          ? { ...message, isStreaming: false, failed: true, content: partial }
          : message
      )));
    } finally {
      setSending(false);
      abortRef.current = null;
      sendMessageLock.current = false;
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const rawInput = question;
    const text = rawInput.trim();
    if (!text || sending || createConversationLock.current || sendMessageLock.current) return;

    setError('');
    setQuestion('');
    const conversationId = activeId ?? await createConversation({ activate: false });
    if (!conversationId) {
      setQuestion((current) => restoreComposerDraft(current, rawInput));
      return;
    }
    const requestId = retryRef.current?.text === text
      && retryRef.current.conversationId === conversationId
      ? retryRef.current.requestId
      : crypto.randomUUID();
    await sendQuestion(text, conversationId, requestId, {
      restoreDraftOnPreAcceptFailure: true,
      submittedDraft: rawInput,
    });
  }

  async function retryQuestion() {
    if (!retryRef.current || sending) return;
    const retry = retryRef.current;
    await sendQuestion(retry.text, retry.conversationId, retry.requestId);
  }

  function openConversation(conversationId) {
    retryRef.current = null;
    setMessages([]);
    setActiveId(conversationId);
    setLoadingMessages(true);
    setDeletingId(null);
    setRenamingId(null);
    setHistoryOpen(false);
    setError('');
  }

  async function renameConversation(event) {
    event.preventDefault();
    const title = renameValue.trim();
    if (!title || !renamingId) return;
    try {
      const result = await apiRequest(`/chat/conversations/${renamingId}`, {
        method: 'PATCH',
        body: { title },
      });
      setConversations((current) => current.map((conversation) => (
        conversation.id === result.conversation.id
          ? { ...conversation, ...result.conversation }
          : conversation
      )));
      setRenamingId(null);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function confirmDeleteConversation(conversationId) {
    setDeletingBusy(true);
    setError('');
    try {
      await apiRequest(`/chat/conversations/${conversationId}`, { method: 'DELETE' });
      setConversations((current) => current.filter((conversation) => conversation.id !== conversationId));
      if (activeId === conversationId) {
        setActiveId(null);
        setMessages([]);
      }
      setDeletingId(null);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDeletingBusy(false);
    }
  }

  async function submitFeedback(messageId, rating, comment) {
    const result = await apiRequest('/feedback', {
      method: 'POST',
      body: { messageId, rating, comment: comment || null },
    });
    const feedback = normalizeFeedbackResponse(result);
    setMessages((current) => current.map((message) => (
      message.id === messageId
        ? { ...message, feedback: [feedback] }
        : message
    )));
  }

  async function openCitation(citation, searchHint = '') {
    setViewerError('');
    setSelectedCitation(null);
    try {
      const result = await apiRequest(
        `/documents/${citation.documentId}/citations/${citation.chunkId}`,
      );
      setSelectedCitation({
        ...result.citation,
        searchHint: searchHint || citation.searchHint || '',
      });
    } catch (requestError) {
      setViewerError(requestError.message);
    }
  }

  const activeConversation = conversations.find((conversation) => conversation.id === activeId);

  return (
    <div className="chat-page">
      {historyOpen && (
        <div
          className="chat-history-backdrop"
          aria-hidden="true"
          onClick={() => setHistoryOpen(false)}
        />
      )}
      <aside
        className={`chat-history${historyOpen ? ' is-open' : ''}`}
        aria-label="Conversation history"
      >
        <div className="chat-history-header">
          <div className="chat-history-heading-row">
            <div>
              <p className="eyebrow">DOCUMENT INTELLIGENCE</p>
              <h1>Conversations</h1>
            </div>
            <button
              type="button"
              className="chat-history-close"
              aria-label="Close conversations panel"
              onClick={() => setHistoryOpen(false)}
            >
              ×
            </button>
          </div>
          <button
            className="button button-primary chat-new-button"
            type="button"
            onClick={() => createConversation()}
          >
            <span aria-hidden="true">＋</span> New conversation
          </button>
        </div>

        <label className="chat-package-picker">
          <span>Search scope</span>
          <select
            value={packageId}
            onChange={(event) => setPackageId(event.target.value)}
            disabled={Boolean(activeId)}
          >
            <option value="">All accessible documents</option>
            {packages.map((item) => (
              <option key={item.id} value={item.id}>{item.code} · {item.name}</option>
            ))}
          </select>
        </label>

        {loading && <p className="state-message">Loading conversations…</p>}
        {!loading && conversations.length === 0 && (
          <p className="chat-history-empty">Your saved conversations will appear here.</p>
        )}

        <nav className="chat-conversation-list" aria-label="Saved conversations">
          {conversations.map((conversation) => {
            const title = conversation.title || 'New conversation';
            const preview = conversation.messages?.[0]?.content || 'No messages yet';
            return (
              <div
                className={`chat-conversation${conversation.id === activeId ? ' is-active' : ''}`}
                key={conversation.id}
              >
                {renamingId === conversation.id ? (
                  <form className="chat-rename-form" onSubmit={renameConversation}>
                    <label>
                      <span className="sr-only">Conversation title</span>
                      <input
                        autoFocus
                        value={renameValue}
                        maxLength={120}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') setRenamingId(null);
                        }}
                      />
                    </label>
                    <div className="chat-rename-actions">
                      <button
                        type="submit"
                        className="button button-primary chat-inline-btn"
                        aria-label="Save conversation name"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="button button-quiet chat-inline-btn"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <button
                      className="chat-conversation-select"
                      type="button"
                      title={title}
                      onClick={() => openConversation(conversation.id)}
                    >
                      <strong>{title}</strong>
                      <small>{preview}</small>
                    </button>

                    {deletingId === conversation.id ? (
                      <div className="chat-delete-confirm" role="alertdialog" aria-label={`Confirm delete ${title}`}>
                        <span>Delete conversation?</span>
                        <div className="chat-delete-confirm-actions">
                          <button
                            type="button"
                            className="chat-action-btn chat-action-danger"
                            disabled={deletingBusy}
                            onClick={() => confirmDeleteConversation(conversation.id)}
                          >
                            {deletingBusy ? 'Deleting…' : 'Confirm delete'}
                          </button>
                          <button
                            type="button"
                            className="chat-action-btn"
                            disabled={deletingBusy}
                            onClick={() => setDeletingId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="chat-conversation-actions">
                        <button
                          type="button"
                          className="chat-action-btn"
                          title={`Rename "${title}"`}
                          aria-label={`Rename ${title}`}
                          onClick={() => {
                            setDeletingId(null);
                            setRenamingId(conversation.id);
                            setRenameValue(conversation.title || '');
                          }}
                        >
                          <PencilIcon />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          className="chat-action-btn chat-action-danger"
                          title={`Delete "${title}"`}
                          aria-label={`Delete ${title}`}
                          onClick={() => {
                            setRenamingId(null);
                            setDeletingId(conversation.id);
                          }}
                        >
                          <TrashIcon />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </nav>

        <div className="chat-user-scope">
          <span className="status-dot" />
          <span>{user.role === 'ENGINEER' ? 'Package-scoped retrieval' : 'Organization-wide retrieval'}</span>
        </div>
      </aside>

      <section className="chat-main">
        <header className="chat-topbar">
          <div className="chat-topbar-left">
            <button
              type="button"
              className="button button-quiet chat-history-toggle"
              aria-label="Open conversations panel"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen(true)}
            >
              Conversations
            </button>
            <span className="chat-status-mark" aria-hidden="true"><SparkIcon /></span>
            <div className="chat-topbar-title-group">
              <strong title={activeConversation?.title || 'InfraDocs assistant'}>
                {activeConversation?.title || 'InfraDocs assistant'}
              </strong>
              <small>Answers grounded in your authorized project documents</small>
            </div>
          </div>
          <span className="chat-role-chip">{user.role.replace('_', ' ')}</span>
        </header>

        <div className="chat-messages" aria-live="polite">
          {loadingMessages && <p className="state-message">Loading messages…</p>}
          {!activeId && !loadingMessages && (
            <div className="chat-welcome">
              <span className="chat-welcome-icon" aria-hidden="true"><SearchIcon /></span>
              <p className="eyebrow">ASK YOUR PROJECT LIBRARY</p>
              <h2>Find the exact detail you need.</h2>
              <p>
                Ask a question about accessible contracts, technical specifications, standards,
                circulars, and project records. Every factual statement includes a verifiable citation.
              </p>
              <div className="chat-suggestions">
                <button
                  type="button"
                  onClick={() => setQuestion('What information is available in the uploaded documents?')}
                >
                  What information is available?
                </button>
                <button
                  type="button"
                  onClick={() => setQuestion('What is Leadership and commitment?')}
                >
                  Leadership and commitment
                </button>
                <button
                  type="button"
                  onClick={() => setQuestion('What does clause 5.26 say about security incidents?')}
                >
                  Check Clause 5.26
                </button>
              </div>
            </div>
          )}
          {activeId && !loadingMessages && messages.length === 0 && (
            <div className="chat-empty-thread">
              <h2>Start with a question</h2>
              <p>Only passages from the active documents you can access are sent to the assistant.</p>
            </div>
          )}

          {messages.map((message) => {
            const text = messageText(message);
            const isInsufficient = message.role === 'ASSISTANT'
              && text.trim() === INSUFFICIENT_EVIDENCE_TEXT;
            const passages = message.relatedPassages ?? [];
            return (
              <article
                className={`chat-message chat-message-${message.role.toLowerCase()}`}
                key={message.id}
              >
                <div className="chat-message-avatar" aria-hidden="true">
                  {message.role === 'USER' ? user.fullName.slice(0, 1).toUpperCase() : 'IF'}
                </div>
                <div className="chat-message-body">
                  <div className="chat-message-meta">
                    <strong>{message.role === 'USER' ? 'You' : 'InfraDocs assistant'}</strong>
                    {!message.id.startsWith('user-') && !message.id.startsWith('assistant-') && (
                      <time>
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    )}
                    {message.isStreaming && (
                      <span className="chat-streaming-pill">Retrieving &amp; verifying…</span>
                    )}
                  </div>

                  {message.isStreaming && !text ? (
                    <div className="chat-loading-indicator" role="status">
                      <span className="loading-dot" />
                      <span>Searching authorized documents and generating grounded response…</span>
                    </div>
                  ) : message.role === 'ASSISTANT' ? (
                    <FormattedAnswer content={text} isStreaming={message.isStreaming} />
                  ) : (
                    <div className="chat-message-content">{text}</div>
                  )}

                  {message.failed && (
                    <button className="chat-retry-button" type="button" onClick={retryQuestion}>
                      Retry answer
                    </button>
                  )}

                  {message.role === 'ASSISTANT' && message.citations?.length > 0 && (
                    <div className="chat-citations">
                      <strong>Verified Sources ({message.citations.length})</strong>
                      <div className="chat-citations-grid">
                        {message.citations.map((citation) => {
                          const hint = extractCitedHint(text, citation);
                          const clauseMatch = hint.match(/\bclause\s+(\d+(?:\.\d+)*)/i);
                          return (
                            <CitationCard
                              key={`${citation.chunkId}-${citation.pageNumber}`}
                              citation={citation}
                              clauseLabel={citation.clauseNumber || clauseMatch?.[1] || null}
                              onOpen={(clicked) => openCitation(clicked, hint)}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {message.role === 'ASSISTANT' && passages.length > 0 && (
                    <details className="chat-related-passages" open={isInsufficient}>
                      <summary>
                        Closest relevant passages ({passages.length})
                      </summary>
                      <div className="chat-related-list">
                        {passages.map((passage) => {
                          const isDummy = passage.isDummyContent
                            || isDummyDocumentLabel(passage.documentTitle);
                          const rangeLabel = passage.pageEnd > passage.pageStart
                            ? `Pages ${passage.pageStart}–${passage.pageEnd}`
                            : `Page ${passage.pageStart}`;
                          const cleaned = cleanExtractedPassage(passage.passage ?? '');
                          return (
                            <button
                              className="related-passage-card"
                              type="button"
                              key={passage.chunkId}
                              onClick={() => openCitation({
                                ...passage,
                                pageNumber: passage.pageStart,
                              }, extractCitedHint(text, {
                                documentTitle: passage.documentTitle,
                                pageNumber: passage.pageStart,
                              }))}
                            >
                              <div className="related-passage-header">
                                <span className="citation-card-title-row">
                                  <strong>{passage.documentTitle}</strong>
                                  {isDummy && <span className="citation-dummy-tag">Test / Dummy</span>}
                                </span>
                                <span className="related-passage-page">{rangeLabel}</span>
                              </div>
                              {cleaned.isCorrupted ? (
                                <p className="related-passage-excerpt related-passage-corrupted">
                                  {cleaned.notice}
                                </p>
                              ) : cleaned.text && (
                                <p className="related-passage-excerpt">
                                  {cleaned.text.slice(0, 220)}
                                  {cleaned.text.length > 220 ? '…' : ''}
                                </p>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </details>
                  )}

                  {message.role === 'ASSISTANT' && !message.isStreaming && !message.failed && (
                    <MessageFeedback message={message} onSubmit={submitFeedback} />
                  )}
                </div>
              </article>
            );
          })}

          {partialAnswer && sending && <span className="sr-only">{partialAnswer}</span>}
          <div ref={messageEndRef} />
        </div>

        {error && (
          <div className="chat-alert" role="alert">
            <span>{error}</span>
            <button type="button" aria-label="Dismiss error" onClick={() => setError('')}>×</button>
          </div>
        )}

        <form className="chat-composer" onSubmit={handleSubmit}>
          <label htmlFor="chat-question">Ask about your project documents</label>
          <div className="chat-composer-row">
            <textarea
              id="chat-question"
              value={question}
              rows={3}
              maxLength={4000}
              placeholder={sending
                ? 'Generating grounded response…'
                : 'Ask a question or refer to a clause (e.g., What does Clause 13.3 say?)…'}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form.requestSubmit();
                }
              }}
              disabled={sending}
            />
            {sending ? (
              <button
                className="button button-quiet chat-stop-button"
                type="button"
                onClick={() => abortRef.current?.abort()}
              >
                Stop
              </button>
            ) : (
              <button
                className="button button-primary chat-send-button"
                type="submit"
                disabled={!question.trim()}
              >
                Send <span aria-hidden="true">↑</span>
              </button>
            )}
          </div>
          <small>
            Only current, authorized document passages are used. Press Enter to send, Shift + Enter for a new line.
          </small>
        </form>
      </section>

      <PdfCitationModal
        citation={selectedCitation}
        viewerError={viewerError}
        onClose={() => {
          setSelectedCitation(null);
          setViewerError('');
        }}
      />
    </div>
  );
}
