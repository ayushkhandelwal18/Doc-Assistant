const messageRoles = new Set(['USER', 'ASSISTANT']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeCitation(citation) {
  if (!isRecord(citation)
    || typeof citation.documentId !== 'string'
    || typeof citation.chunkId !== 'string'
    || typeof citation.documentTitle !== 'string'
    || !Number.isInteger(citation.pageNumber)) {
    return null;
  }
  return citation;
}

function normalizePassage(passage) {
  if (!isRecord(passage)
    || typeof passage.documentId !== 'string'
    || typeof passage.chunkId !== 'string'
    || typeof passage.documentTitle !== 'string'
    || !Number.isInteger(passage.pageStart)
    || !Number.isInteger(passage.pageEnd)) {
    return null;
  }
  return passage;
}

function normalizeFeedback(feedback) {
  if (!isRecord(feedback)
    || typeof feedback.id !== 'string'
    || ![1, -1].includes(feedback.rating)) {
    return null;
  }
  return feedback;
}

export function normalizeChatMessage(value) {
  if (!isRecord(value)
    || typeof value.id !== 'string'
    || !messageRoles.has(value.role)
    || typeof value.content !== 'string') {
    throw new Error('The chat response contained an invalid message.');
  }

  return {
    ...value,
    citations: Array.isArray(value.citations)
      ? value.citations.map(normalizeCitation).filter(Boolean)
      : [],
    feedback: Array.isArray(value.feedback)
      ? value.feedback.map(normalizeFeedback).filter(Boolean)
      : [],
    relatedPassages: Array.isArray(value.relatedPassages)
      ? value.relatedPassages.map(normalizePassage).filter(Boolean)
      : [],
  };
}

export function normalizeConversation(value) {
  if (!isRecord(value) || typeof value.id !== 'string') {
    throw new Error('The chat response contained an invalid conversation.');
  }
  return {
    ...value,
    messages: Array.isArray(value.messages)
      ? value.messages.filter((message) => (
        isRecord(message) && typeof message.content === 'string'
      ))
      : [],
  };
}

export function normalizeConversationList(value) {
  if (!isRecord(value) || !Array.isArray(value.conversations)) {
    throw new Error('The conversation list response was invalid.');
  }
  return value.conversations.map(normalizeConversation);
}

export function normalizeMessageList(value) {
  if (!isRecord(value) || !Array.isArray(value.messages)) {
    throw new Error('The conversation history response was invalid.');
  }
  return value.messages.map(normalizeChatMessage);
}

export function normalizeCompletedChat(value) {
  if (!isRecord(value)) {
    throw new Error('The chat response was incomplete. Please retry your question.');
  }

  const userMessage = normalizeChatMessage(value.userMessage);
  const assistantMessage = normalizeChatMessage(value.assistantMessage);
  if (userMessage.role !== 'USER' || assistantMessage.role !== 'ASSISTANT') {
    throw new Error('The chat response was incomplete. Please retry your question.');
  }

  return {
    userMessage,
    assistantMessage,
    relatedPassages: Array.isArray(value.relatedPassages)
      ? value.relatedPassages.map(normalizePassage).filter(Boolean)
      : [],
  };
}

export function normalizePackageList(value) {
  if (!isRecord(value) || !Array.isArray(value.packages)) {
    throw new Error('The package list response was invalid.');
  }
  return value.packages.filter((item) => (
    isRecord(item)
    && typeof item.id === 'string'
    && typeof item.code === 'string'
    && typeof item.name === 'string'
  ));
}

const dummyTitlePattern = /\b(dummy|sample|test[-_\s]?fixture|placeholder)\b/i;

export function isDummyDocumentLabel(title, isEvaluationFixture = false) {
  if (isEvaluationFixture) return true;
  return typeof title === 'string' && dummyTitlePattern.test(title);
}

export function parseMessageBlocks(content) {
  if (typeof content !== 'string' || !content.trim()) return [];
  const lines = content.split(/\r?\n/);
  const blocks = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last?.type === 'ul') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ type: 'ul', items: [bulletMatch[1]] });
      }
      continue;
    }

    const orderedMatch = line.match(/^(\d+)[.)]\s+(.+)$/);
    if (orderedMatch) {
      const last = blocks[blocks.length - 1];
      if (last?.type === 'ol') {
        last.items.push(orderedMatch[2]);
      } else {
        blocks.push({ type: 'ol', start: Number(orderedMatch[1]), items: [orderedMatch[2]] });
      }
      continue;
    }

    blocks.push({ type: 'p', text: line });
  }

  return blocks;
}

export function extractCitedHint(messageContent, citation) {
  if (typeof messageContent !== 'string' || !citation?.documentTitle) return '';
  const tag = `[${citation.documentTitle}, Page ${citation.pageNumber}]`;
  const matchingLines = messageContent
    .split(/\r?\n/)
    .filter((line) => line.includes(tag))
    .map((line) => line.replace(/\[[^\]]+,\s*Page\s+\d+\]/g, '').trim())
    .filter(Boolean);
  return matchingLines.join('\n');
}

export function normalizeFeedbackResponse(value) {
  const feedback = normalizeFeedback(value?.feedback);
  if (!feedback) throw new Error('The feedback response was invalid.');
  return feedback;
}

export function restoreComposerDraft(currentDraft, submittedDraft) {
  if (typeof currentDraft === 'string' && currentDraft.length > 0) {
    return currentDraft;
  }
  return typeof submittedDraft === 'string' ? submittedDraft : '';
}
