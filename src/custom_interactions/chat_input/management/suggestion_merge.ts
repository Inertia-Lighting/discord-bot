// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import { mergeTopicIntoAnother } from '@/suggestions/staff.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: 'suggestion_merge',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Combines the suggestion whose forum post you are in with another one. This post gets closed.',
        options: [
            {
                name: 'into',
                type: Discord.ApplicationCommandOptionType.Channel,
                description: 'The forum post that should remain',
                channel_types: [Discord.ChannelType.PublicThread],
                required: true,
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Dev,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        await mergeTopicIntoAnother(interaction, interaction.options.getChannel('into', true).id);
    },
});
