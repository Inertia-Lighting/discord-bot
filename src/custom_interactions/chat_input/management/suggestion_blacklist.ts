// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import {
    addToSuggestionBlacklist,
    lookUpSuggestionBlacklist,
    removeFromSuggestionBlacklist,
} from '@/suggestions/blacklist.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: 'suggestion_blacklist',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Used by staff to stop a user from making suggestions.',
        options: [
            {
                name: 'add',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Stop a user from making suggestions.',
                options: [
                    {
                        name: 'user',
                        type: Discord.ApplicationCommandOptionType.User,
                        description: 'Who should no longer make suggestions?',
                        required: true,
                    },
                    {
                        name: 'reason',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'Why? Only staff can see this.',
                        minLength: 1,
                        maxLength: 256,
                        required: true,
                    },
                ],
            },
            {
                name: 'remove',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Let a user make suggestions again.',
                options: [
                    {
                        name: 'user',
                        type: Discord.ApplicationCommandOptionType.User,
                        description: 'Who can make suggestions again?',
                        required: true,
                    },
                ],
            },
            {
                name: 'lookup',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'See whether a user is stopped from making suggestions, by whom and why.',
                options: [
                    {
                        name: 'user',
                        type: Discord.ApplicationCommandOptionType.User,
                        description: 'Who are you looking up?',
                        required: true,
                    },
                ],
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.TeamLeaders,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const user = interaction.options.getUser('user', true);

        switch (interaction.options.getSubcommand(true)) {
            case 'add':
                await addToSuggestionBlacklist(interaction, user, interaction.options.getString('reason', true));
                break;
            case 'remove':
                await removeFromSuggestionBlacklist(interaction, user);
                break;
            case 'lookup':
                await lookUpSuggestionBlacklist(interaction, user);
                break;
            default:
                throw new Error('Unrecognized subcommand for /suggestion_blacklist');
        }
    },
});
