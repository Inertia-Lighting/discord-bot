// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import { postIntakePanel } from '@/suggestions/flow.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: 'suggestions_panel',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Posts the "Make a suggestion" button in the suggestions intake channel.',
        options: [],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CompanyManagement,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const panel_message = await postIntakePanel(discord_client);

        await interaction.editReply({ content: `The suggestions panel has been posted: ${panel_message.url}` });
    },
});
