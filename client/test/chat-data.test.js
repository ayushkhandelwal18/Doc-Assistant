import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractCitedHint,
  isDummyDocumentLabel,
  normalizeCompletedChat,
  normalizeConversation,
  normalizeConversationList,
  normalizeMessageList,
  parseMessageBlocks,
  restoreComposerDraft,
} from '../src/pages/chat-data.js';

test('new conversation responses without messages normalize to an empty preview list', () => {
  const [conversation] = normalizeConversationList({
    conversations: [{
      id: 'conversation-id',
      title: 'New conversation',
      packageId: 'package-id',
    }],
  });

  assert.deepEqual(conversation.messages, []);
  assert.equal(conversation.messages?.[0]?.content || 'No messages yet', 'No messages yet');
});

test('conversation previews accept the backend list shape and discard malformed entries', () => {
  const conversation = normalizeConversation({
    id: 'conversation-id',
    messages: [
      { role: 'USER', content: 'Where is the access requirement?' },
      { role: 'ASSISTANT' },
      null,
    ],
  });

  assert.deepEqual(conversation.messages, [
    { role: 'USER', content: 'Where is the access requirement?' },
  ]);
});

test('message and completion payloads default missing optional arrays and reject incomplete replies', () => {
  const [message] = normalizeMessageList({
    messages: [{ id: 'assistant-id', role: 'ASSISTANT', content: 'An answer.' }],
  });
  assert.deepEqual(message.citations, []);
  assert.deepEqual(message.feedback, []);
  assert.deepEqual(message.relatedPassages, []);

  assert.throws(
    () => normalizeCompletedChat({
      userMessage: { id: 'user-id', role: 'USER', content: 'Question' },
      relatedPassages: [],
    }),
    /invalid message|incomplete/i,
  );
});

test('dummy and evaluation fixture labels are identified clearly', () => {
  assert.equal(isDummyDocumentLabel('dummy dataset', false), true);
  assert.equal(isDummyDocumentLabel('sample contract', false), true);
  assert.equal(isDummyDocumentLabel('ISO 27001 Standard', true), true);
  assert.equal(isDummyDocumentLabel('ISO/IEC 27001:2022 Standard', false), false);
});

test('parseMessageBlocks formats bullet lists, numbered lists, and paragraphs cleanly', () => {
  const blocks = parseMessageBlocks([
    'Summary of requirements:',
    '* Policy must be established. [ISO, Page 7]',
    '* Resources must be available. [ISO, Page 7]',
    '1. First step. [ISO, Page 8]',
    '2. Second step. [ISO, Page 8]',
  ].join('\n'));

  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], { type: 'p', text: 'Summary of requirements:' });
  assert.equal(blocks[1].type, 'ul');
  assert.equal(blocks[1].items.length, 2);
  assert.equal(blocks[2].type, 'ol');
  assert.equal(blocks[2].start, 1);
  assert.equal(blocks[2].items.length, 2);
});

test('extractCitedHint isolates lines matching the clicked citation tag', () => {
  const hint = extractCitedHint(
    'Line A. [Doc 1, Page 7]\nLine B. [Doc 2, Page 9]',
    { documentTitle: 'Doc 1', pageNumber: 7 },
  );
  assert.equal(hint, 'Line A.');
});

test('restoreComposerDraft restores failed pre-acceptance question without overwriting new typing', () => {
  assert.equal(restoreComposerDraft('', 'What does Clause 13.3 say?'), 'What does Clause 13.3 say?');
  assert.equal(restoreComposerDraft('New follow-up draft', 'Old question'), 'New follow-up draft');
});
