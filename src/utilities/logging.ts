/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

/* ------------------------------- Definition ------------------------------- */

/**
 * Sends an embed to one of our logging channels.
 * Never throws, returns whether the embed was sent.
 */
export async function sendToLoggingChannel(
    client: Discord.Client,
    channel_id: string,
    embed: Discord.EmbedBuilder,
): Promise<boolean> {
    try {
        const logging_channel = await client.channels.fetch(channel_id);
        if (!logging_channel?.isSendable()) throw new Error(`Unable to send messages to the logging channel: ${channel_id}`);

        await logging_channel.send({ embeds: [embed] });
    } catch (error) {
        console.trace(error);

        return false;
    }

    return true;
}
