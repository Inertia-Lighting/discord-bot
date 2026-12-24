// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import { handleDuplicateCheckAnswered } from '@/suggestions/flow.js';
import { MATCH_BUTTON_ID } from '@/suggestions/messages.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: MATCH_BUTTON_ID,
    type: Discord.InteractionType.MessageComponent,
    data: undefined,
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isButton()) return;
        if (!interaction.inCachedGuild()) return;

        await handleDuplicateCheckAnswered(interaction);
    },
});
