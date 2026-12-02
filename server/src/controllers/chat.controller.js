import { chatService } from '../services/chat.service.js';
import { logChatFailure } from '../utils/chat-diagnostics.js';
import { HttpError } from '../utils/http-error.js';

export async function listConversations(request, response) {
  const conversations = await chatService.listConversations(request.user.id);
  response.status(200).json({ conversations });
}

export async function createConversation(request, response) {
  const conversation = await chatService.createConversation(request.user, request.body);
  response.status(201).json({ conversation });
}

export async function getConversation(request, response) {
  const conversation = await chatService.getConversation(
    request.params.conversationId,
    request.user.id,
  );
  response.status(200).json({ conversation });
}

export async function getConversationMessages(request, response) {
  const conversation = await chatService.getConversation(
    request.params.conversationId,
    request.user.id,
  );
  response.status(200).json({ messages: conversation.messages });
}

export async function renameConversation(request, response) {
  const conversation = await chatService.renameConversation(
    request.params.conversationId,
    request.user.id,
    request.body.title,
  );
  response.status(200).json({ conversation });
}

export async function deleteConversation(request, response) {
  await chatService.deleteConversation(request.params.conversationId, request.user.id);
  response.status(204).end();
}

export async function sendMessage(request, response) {
  const result = await chatService.sendMessage(
    request.user,
    request.params.conversationId,
    request.body,
  );
  response.status(201).json(result);
}

function sendEvent(response, eventName, data) {
  response.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function streamMessage(request, response) {
  const abortController = new AbortController();
  const trace = { stage: 'conversation-validation' };
  let disconnected = false;
  let emittedText = false;

  response.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  response.on('close', () => {
    if (!response.writableEnded) {
      disconnected = true;
      abortController.abort();
    }
  });

  try {
    const result = await chatService.sendMessage(
      request.user,
      request.params.conversationId,
      request.body,
      {
        signal: abortController.signal,
        onStage: (stage) => {
          trace.stage = stage;
        },
        onDelta: async (text) => {
          if (disconnected || response.destroyed) return;
          emittedText = true;
          sendEvent(response, 'delta', { text });
        },
      },
    );
    if (disconnected || response.destroyed) return;
    if (!emittedText) {
      sendEvent(response, 'delta', { text: result.assistantMessage.content });
    }
    sendEvent(response, 'completed', {
      userMessage: result.userMessage,
      assistantMessage: result.assistantMessage,
      relatedPassages: result.relatedPassages,
    });
    response.end();
  } catch (error) {
    if (!disconnected && !response.destroyed) {
      if (!(error instanceof HttpError) || error.status >= 500) {
        logChatFailure({
          requestId: request.body.clientRequestId,
          conversationId: request.params.conversationId,
          stage: trace.stage,
          error,
        });
      }
      sendEvent(response, 'error', {
        error: error instanceof HttpError && error.status < 500
          ? error.message
          : 'The answer could not be completed. Your question remains in the conversation.',
      });
      response.end();
    }
  }
}

export async function submitFeedback(request, response) {
  const feedback = await chatService.submitFeedback(request.user.id, request.body);
  response.status(200).json({ feedback });
}
