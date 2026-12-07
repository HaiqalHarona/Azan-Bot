import { ChannelType, EmbedBuilder, PermissionFlagsBits } from 'discord.js';

const COLOR_AZAN = 0x1abc9c;
const COLOR_REMINDER = 0xf1c40f;
const COLOR_SPLIT_NOTICE = 0x3498db;

/**
 * Selects the best target voice/stage channel for Azan playback using Option A:
 * Majority Vote of enrolled `azan_members`, then total non-bot count, `rawPosition`, and channel ID.
 * Excludes AFK channels and channels lacking Connect + Speak permissions.
 *
 * @param {import('discord.js').Guild | null | undefined} guild
 * @param {Array<string | { userId?: string }>} enrolledUserIds
 */
export function selectTargetVoiceChannel(guild, enrolledUserIds) {
  const enrolledSet = new Set(
    (enrolledUserIds ?? [])
      .map((item) => (typeof item === 'string' ? item : item?.userId))
      .filter(Boolean),
  );

  const channelsIterable = guild?.channels?.cache?.values?.() ?? [];
  const me = guild?.members?.me ?? null;
  const candidates = [];

  for (const channel of channelsIterable) {
    if (!channel) {
      continue;
    }

    if (
      channel.type !== ChannelType.GuildVoice &&
      channel.type !== ChannelType.GuildStageVoice
    ) {
      continue;
    }

    if (guild?.afkChannelId && channel.id === guild.afkChannelId) {
      continue;
    }

    if (me) {
      const permissions = channel.permissionsFor?.(me);
      if (
        !permissions ||
        !permissions.has(PermissionFlagsBits.Connect) ||
        !permissions.has(PermissionFlagsBits.Speak)
      ) {
        continue;
      }
    }

    const membersIterable =
      channel.members && typeof channel.members.values === 'function'
        ? channel.members.values()
        : [];

    let humanCount = 0;
    let enrolledCount = 0;

    for (const member of membersIterable) {
      if (member?.user?.bot) {
        continue;
      }
      humanCount += 1;
      const memberId = member?.id ?? member?.user?.id;
      if (memberId && enrolledSet.has(memberId)) {
        enrolledCount += 1;
      }
    }

    if (enrolledCount > 0) {
      candidates.push({ channel, enrolledCount, humanCount });
    }
  }

  candidates.sort((a, b) => {
    if (b.enrolledCount !== a.enrolledCount) {
      return b.enrolledCount - a.enrolledCount;
    }
    if (b.humanCount !== a.humanCount) {
      return b.humanCount - a.humanCount;
    }
    const posDiff = (a.channel.rawPosition ?? 0) - (b.channel.rawPosition ?? 0);
    if (posDiff !== 0) {
      return posDiff;
    }
    const idA = String(a.channel.id);
    const idB = String(b.channel.id);
    return idA < idB ? -1 : idA > idB ? 1 : 0;
  });

  const winner = candidates[0] ?? null;

  return {
    targetChannel: winner ? winner.channel : null,
    enrolledCount: winner ? winner.enrolledCount : 0,
    humanCount: winner ? winner.humanCount : 0,
    splitDetected: candidates.length >= 2,
    candidateCount: candidates.length,
    enrolledChannels: candidates,
  };
}

/**
 * Builds the text announcement embed when Azan is announced in text (no VC users or VC fallback).
 */
function buildAzanEmbed({ prayerName, prayerTime, hijriDate }) {
  const embed = new EmbedBuilder()
    .setTitle(`Azan — ${prayerName}`)
    .setDescription(`It is now time for **${prayerName}** prayer (**${prayerTime}**).`)
    .setColor(COLOR_AZAN)
    .addFields({ name: 'Time', value: String(prayerTime), inline: true })
    .setTimestamp();

  if (hijriDate) {
    embed.addFields({ name: 'Hijri Date', value: String(hijriDate), inline: true });
  }

  return embed;
}

/**
 * Builds a notice embed when enrolled members are split across multiple voice channels.
 */
function buildSplitVcNoticeEmbed({ prayerName, prayerTime, targetChannelId, candidateCount }) {
  return new EmbedBuilder()
    .setTitle(`Azan Playing in Voice — ${prayerName}`)
    .setDescription(
      `Enrolled members were found across ${candidateCount} voice channels. Playing **${prayerName}** (${prayerTime}) Azan in <#${targetChannelId}>.`,
    )
    .setColor(COLOR_SPLIT_NOTICE)
    .setTimestamp();
}

/**
 * Builds the pre-prayer reminder embed.
 */
function buildReminderEmbed({ prayerName, prayerTime, minutesBefore }) {
  return new EmbedBuilder()
    .setTitle(`Upcoming Prayer Reminder — ${prayerName}`)
    .setDescription(`${prayerName} is in ${minutesBefore} minutes (at ${prayerTime})`)
    .setColor(COLOR_REMINDER)
    .setTimestamp();
}

/**
 * Creates the Azan & Reminder dispatcher service.
 * Reads guild settings and enrolled members fresh from SQLite on every trigger.
 */
export function createAzanDispatcherService({
  guildSettingsService,
  azanListService,
  voiceService,
  client,
  defaultAnnouncementChannelId = null,
  getDefaultAnnouncementChannelId = null,
  audioVolume = null,
  getAudioVolume = null,
}) {
  if (!guildSettingsService || typeof guildSettingsService.getSettings !== 'function') {
    throw new Error('[Azan Dispatcher Error] Valid guildSettingsService is required.');
  }
  if (!azanListService || typeof azanListService.getEnrolledMembers !== 'function') {
    throw new Error('[Azan Dispatcher Error] Valid azanListService is required.');
  }
  if (!voiceService || typeof voiceService.playAzanAudio !== 'function') {
    throw new Error('[Azan Dispatcher Error] Valid voiceService with playAzanAudio is required.');
  }
  if (!client) {
    throw new Error('[Azan Dispatcher Error] Discord client is required.');
  }

  function resolveAnnouncementChannelId(settings) {
    const dbChannelId = settings?.announcementChannelId;
    if (typeof dbChannelId === 'string' && dbChannelId.trim().length > 0) {
      return dbChannelId.trim();
    }

    const envDefault =
      typeof getDefaultAnnouncementChannelId === 'function'
        ? getDefaultAnnouncementChannelId()
        : defaultAnnouncementChannelId;

    if (typeof envDefault === 'string' && envDefault.trim().length > 0) {
      return envDefault.trim();
    }

    return null;
  }

  async function resolveGuild(guildId) {
    const cached = client.guilds?.cache?.get(guildId);
    if (cached) {
      return cached;
    }
    if (typeof client.guilds?.fetch === 'function') {
      return client.guilds.fetch(guildId).catch(() => null);
    }
    return null;
  }

  async function sendAnnouncementEmbed(guild, channelId, embed) {
    if (!channelId) {
      return { status: 'skipped_no_channel' };
    }

    const channel =
      guild.channels?.cache?.get(channelId) ??
      (await guild.channels?.fetch?.(channelId).catch(() => null));

    if (!channel || typeof channel.send !== 'function' || channel.isTextBased?.() === false) {
      return { status: 'skipped_no_channel' };
    }

    try {
      await channel.send({ embeds: [embed] });
      return { status: 'sent' };
    } catch (error) {
      console.error(
        `[Azan Dispatcher] Failed to send announcement embed to channel ${channelId}:`,
        error,
      );
      return { status: 'failed_text' };
    }
  }

  async function dispatchPrayer({ guildId, prayerName, prayerTime, hijriDate = null }) {
    const settings = guildSettingsService.getSettings(guildId);
    if (!settings?.azanEnabled) {
      return { guildId, prayerName, action: 'skipped_disabled' };
    }

    const guild = await resolveGuild(guildId);
    if (!guild) {
      return { guildId, prayerName, action: 'skipped_missing_guild' };
    }

    const announcementChannelId = resolveAnnouncementChannelId(settings);
    const members = azanListService.getEnrolledMembers(guildId) ?? [];
    const enrolledUserIds = members.map((m) => (typeof m === 'string' ? m : m.userId));
    const { targetChannel, splitDetected, candidateCount } = selectTargetVoiceChannel(
      guild,
      enrolledUserIds,
    );

    if (targetChannel) {
      try {
        const resolvedVolume =
          typeof getAudioVolume === 'function' ? getAudioVolume() : audioVolume;
        await voiceService.playAzanAudio({
          guildId,
          channelId: targetChannel.id,
          adapterCreator: guild.voiceAdapterCreator,
          mode: settings.audioMode,
          ...(resolvedVolume !== null && resolvedVolume !== undefined ? { volume: resolvedVolume } : {}),
        });

        if (splitDetected && announcementChannelId) {
          const splitNoticeEmbed = buildSplitVcNoticeEmbed({
            prayerName,
            prayerTime,
            targetChannelId: targetChannel.id,
            candidateCount,
          });
          await sendAnnouncementEmbed(guild, announcementChannelId, splitNoticeEmbed);
        }

        return {
          guildId,
          prayerName,
          action: 'played_vc',
          channelId: targetChannel.id,
          audioMode: settings.audioMode,
          splitDetected,
        };
      } catch (error) {
        console.error(
          `[Azan Dispatcher] Voice playback failed for guild ${guildId} (${prayerName}); falling back to text:`,
          error,
        );
        const azanEmbed = buildAzanEmbed({ prayerName, prayerTime, hijriDate });
        const fallbackResult = await sendAnnouncementEmbed(
          guild,
          announcementChannelId,
          azanEmbed,
        );
        return {
          guildId,
          prayerName,
          action:
            fallbackResult.status === 'sent' ? 'announced_text_fallback' : fallbackResult.status,
          channelId: announcementChannelId,
        };
      }
    }

    const azanEmbed = buildAzanEmbed({ prayerName, prayerTime, hijriDate });
    const textResult = await sendAnnouncementEmbed(guild, announcementChannelId, azanEmbed);
    return {
      guildId,
      prayerName,
      action: textResult.status === 'sent' ? 'announced_text' : textResult.status,
      channelId: announcementChannelId,
    };
  }

  async function dispatchReminder({ guildId, prayerName, prayerTime, minutesBefore }) {
    const settings = guildSettingsService.getSettings(guildId);
    if (!settings?.azanEnabled || !settings?.reminderEnabled) {
      return { guildId, prayerName, action: 'skipped_disabled' };
    }

    const guild = await resolveGuild(guildId);
    if (!guild) {
      return { guildId, prayerName, action: 'skipped_missing_guild' };
    }

    const announcementChannelId = resolveAnnouncementChannelId(settings);
    const reminderEmbed = buildReminderEmbed({ prayerName, prayerTime, minutesBefore });
    const textResult = await sendAnnouncementEmbed(guild, announcementChannelId, reminderEmbed);

    return {
      guildId,
      prayerName,
      action: textResult.status === 'sent' ? 'reminded_text' : textResult.status,
      channelId: announcementChannelId,
      minutesBefore,
    };
  }

  return {
    dispatchPrayer,
    dispatchReminder,
  };
}
