/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext, CustomInteractionsManager } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { fetchPermissions } from '@/utilities/permissions.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'help',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Shows a list of available commands.',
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

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const highest_access_level_for_user = fetchPermissions(interaction.member);
        const command_lines = CustomInteractionsManager.cached_interactions.filter(
            (custom_interaction) =>
                custom_interaction.type === Discord.InteractionType.ApplicationCommand &&
                custom_interaction.metadata.required_access_level <= highest_access_level_for_user
        ).map((custom_interaction) => {
            const { data } = custom_interaction;

            return 'description' in data ? `**/${data.name}** - ${data.description}` : undefined; // context menus don't have a description
        }).filter((line) => line !== undefined).sort();

        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    title: 'Commands List',
                    description: command_lines.join('\n').slice(0, 4096), // the maximum length that discord allows
                }),
            ],
        });
    },
});
