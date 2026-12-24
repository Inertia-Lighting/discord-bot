// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import { handleSuggestionSubmitted } from '@/suggestions/flow.js';
import { MODAL_ID } from '@/suggestions/messages.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: MODAL_ID,
    type: Discord.InteractionType.ModalSubmit,
    data: undefined,
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isModalSubmit()) return;
        if (!interaction.inCachedGuild()) return;

        await handleSuggestionSubmitted(interaction);
    },
});
