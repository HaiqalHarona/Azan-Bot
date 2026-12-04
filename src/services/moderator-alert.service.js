import { MessageFlags } from 'discord.js';

const MAX_MESSAGE_LENGTH = 2000;

/**
 * Resolves configured moderator Discord user IDs from the bot client services.
 * @param {any} client
 * @returns {readonly string[]}
 */
export function resolveModeratorIds(client) {
  const getter = client?.services?.getModeratorIds;
  if (typeof getter === 'function') {
    const ids = getter();
    if (Array.isArray(ids)) {
      return ids;
    }
  }

  const staticIds = client?.services?.moderatorIds;
  return Array.isArray(staticIds) ? staticIds : [];
}

/**
 * Formats moderator mentions ("<@id1> <@id2>") or returns an empty string if none are configured.
 * @param {readonly string[]} moderatorIds
 * @returns {string}
 */
export function formatModeratorMentions(moderatorIds = []) {
  if (!Array.isArray(moderatorIds) || moderatorIds.length === 0) {
    return '';
  }
  return moderatorIds.map((id) => `<@${id}>`).join(' ');
}

/**
 * Builds an ephemeral Discord error reply that pings configured moderators without leaking sensitive values.
 * @param {string} message
 * @param {readonly string[]} [moderatorIds]
 */
export function buildErrorReplyPayload(message, moderatorIds = []) {
  const safeMessage = typeof message === 'string' ? message : String(message ?? '');
  const mentions = formatModeratorMentions(moderatorIds);
  const suffix = mentions ? `\nModerators: ${mentions}` : '';

  let content;
  if (safeMessage.length + suffix.length <= MAX_MESSAGE_LENGTH) {
    content = `${safeMessage}${suffix}`;
  } else if (suffix && suffix.length < MAX_MESSAGE_LENGTH - 3) {
    const budget = MAX_MESSAGE_LENGTH - suffix.length - 3;
    content = `${safeMessage.slice(0, budget)}...${suffix}`;
  } else {
    content = `${`${safeMessage}${suffix}`.slice(0, MAX_MESSAGE_LENGTH - 3)}...`;
  }

  return {
    content,
    flags: MessageFlags.Ephemeral,
    ...(mentions ? { allowedMentions: { users: [...moderatorIds] } } : {}),
  };
}
