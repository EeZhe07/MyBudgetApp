export const helperHistoryKey = 'helper-conversation-v1';
export function recentHelperMessages(messages, now = Date.now()) {
  if (!Array.isArray(messages)) return [];
  return messages.filter(message => message && Number.isFinite(message.createdAt) &&
    message.createdAt <= now && now - message.createdAt < 3 * 86400000 &&
    ['user', 'text', 'saved', 'analysis'].includes(message.kind)).slice(-10);
}
