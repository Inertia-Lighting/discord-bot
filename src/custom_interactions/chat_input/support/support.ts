/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import config from '@/utilities/bot_config.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'support',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Get support for our products!',
        options: [],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;
        if (!interaction.channel) return;

        await interaction.deferReply();

        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    description: `Click the button below to open a support ticket, or read ${Discord.channelMention(config.support_information_channel_id)} first!`,
                }),
            ],
            components: [
                {
                    type: Discord.ComponentType.ActionRow,
                    components: [
                        {
                            type: Discord.ComponentType.Button,
                            style: Discord.ButtonStyle.Primary,
                            customId: 'open_support_ticket_button', // handled by `custom_interactions/button/open_support_ticket_button.ts`
                            label: 'Open a support ticket',
                        },
                    ],
                },
            ],
        }).catch(console.warn);
    },
});
