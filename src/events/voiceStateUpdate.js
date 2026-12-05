import { Events } from 'discord.js';
import { VoiceConnectionStatus, getVoiceConnection } from '@discordjs/voice';
import { leaveGuildVoice } from '../services/voice.service.js';

export default {
  name: Events.VoiceStateUpdate,

  /**
   * Disconnects the bot from a voice channel when all non-bot listeners have left.
   * @param {import('discord.js').VoiceState} oldState
   * @param {import('discord.js').VoiceState} newState
   * @param {{
   *   getVoiceConnection?: typeof getVoiceConnection,
   *   leaveGuildVoice?: typeof leaveGuildVoice,
   * }} [deps]
   */
  execute(oldState, newState, deps = {}) {
    const getConn = deps.getVoiceConnection ?? getVoiceConnection;
    const leaveVoice = deps.leaveGuildVoice ?? leaveGuildVoice;

    const guild = newState?.guild ?? oldState?.guild;
    if (!guild?.id) {
      return { action: 'ignored_no_guild' };
    }

    const connection = getConn(guild.id);
    if (!connection || connection.state?.status === VoiceConnectionStatus.Destroyed) {
      return { action: 'ignored_no_connection' };
    }

    const connectedChannelId = connection.joinConfig?.channelId;
    if (!connectedChannelId) {
      return { action: 'ignored_no_channel' };
    }

    if (oldState?.channelId !== connectedChannelId && newState?.channelId !== connectedChannelId) {
      return { action: 'ignored_other_channel' };
    }

    if (
      newState?.member?.user?.bot &&
      newState?.channelId === connectedChannelId &&
      oldState?.channelId !== connectedChannelId
    ) {
      return { action: 'ignored_bot_join' };
    }

    const channel =
      guild.channels?.cache?.get(connectedChannelId) ??
      (oldState?.channel?.id === connectedChannelId ? oldState.channel : null) ??
      (newState?.channel?.id === connectedChannelId ? newState.channel : null);

    if (!channel) {
      leaveVoice(guild.id);
      return {
        action: 'disconnected_missing_channel',
        guildId: guild.id,
        channelId: connectedChannelId,
      };
    }

    if (!channel.members || typeof channel.members.values !== 'function') {
      return {
        action: 'ignored_missing_members',
        guildId: guild.id,
        channelId: connectedChannelId,
      };
    }

    let humanCount = 0;
    for (const member of channel.members.values()) {
      if (!member?.user?.bot) {
        humanCount += 1;
      }
    }

    if (humanCount === 0) {
      leaveVoice(guild.id);
      return {
        action: 'disconnected_empty_vc',
        guildId: guild.id,
        channelId: connectedChannelId,
      };
    }

    return {
      action: 'kept_connection',
      guildId: guild.id,
      channelId: connectedChannelId,
      humanCount,
    };
  },
};
