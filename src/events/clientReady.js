import { Events } from 'discord.js';

export default {
  name: Events.ClientReady,
  once: true,
  async execute(readyClient) {
    console.log(`Ready! Logged in as ${readyClient.user.tag}`);

    try {
      const armed = await readyClient?.services?.schedulerService?.start?.();
      if (armed) {
        console.log(
          `[Scheduler] Started (${armed.timeZone}) — armed ${armed.azanJobs.length} Azan job(s) and ${armed.reminderJobs.length} reminder job(s).`,
        );
      }
    } catch (error) {
      console.error(
        '[Scheduler Error] Failed to start scheduler:',
        error instanceof Error ? error.message : String(error),
      );
    }
  },
};
