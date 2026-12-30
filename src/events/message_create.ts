/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { automatedQuickSupportHandler } from '@/common/handlers/index.js'
import { removeMessageTypedInIntake } from '@/suggestions/intake_guard.js'
import { recordTicketMessage } from '@/support_system/core/reminder-service.js'
import config from '@/utilities/bot_config.js'

/* ------------------------------- Definition ------------------------------- */

export default {
    name: Discord.Events.MessageCreate,
    async handler(
        client: Discord.Client,
        message: Discord.Message,
    ) {
        /* don't allow bots */
        if (message.author.bot) return;

        /* don't allow system accounts */
        if (message.author.system) return;

        /* only allow messages from inside of a guild */
        if (!message.inGuild()) return;

        /* only allow messages from inside of the bot guild */
        if (message.guild.id !== config.guild_id) return;

        /* only allow text channels */
        if (!message.channel.isTextBased()) return;

        /* nobody may type in the channel with the suggestion button */
        if (message.channelId === config.suggestions_intake_channel_id) {
            removeMessageTypedInIntake(message).catch(console.trace);

            return;
        }

        /* keep track of who has to answer next in a ticket */
        recordTicketMessage(message).catch(console.trace);

        /* respond to mentions of this bot */
        if (
            message.content.startsWith(
                Discord.userMention(message.client.user.id)
            )
        ) {
            await message.reply({
                content: [
                    'To see a list of commands do /help!',
                ].join('\n'),
            }).catch(console.warn);

            return;
        }

        /* attempt automated quick support */
        automatedQuickSupportHandler(message).catch(console.trace);
    },
};
