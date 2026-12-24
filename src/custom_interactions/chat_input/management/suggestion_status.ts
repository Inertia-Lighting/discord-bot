// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import * as Discord from 'discord.js';

import {
    CustomInteraction,
    CustomInteractionAccessLevel,
    CustomInteractionRunContext,
} from '@/common/managers/custom_interactions_manager.js';
import { SuggestionStatus } from '@/lib/prisma/enums.js';
import { STATUS_LABELS } from '@/suggestions/messages.js';
import { changeTopicStatus } from '@/suggestions/staff.js';

// ------------------------------------------------------------//

export default new CustomInteraction({
    identifier: 'suggestion_status',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Sets the status of the suggestion whose forum post you are in.',
        options: [
            {
                name: 'status',
                type: Discord.ApplicationCommandOptionType.String,
                description: 'The new status',
                required: true,
                choices: Object.values(SuggestionStatus).map((status) => ({
                    name: STATUS_LABELS[status],
                    value: status,
                })),
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Staff,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        const status = interaction.options.getString('status', true);
        if (!Object.values<string>(SuggestionStatus).includes(status)) return;

        await changeTopicStatus(interaction, status as SuggestionStatus);
    },
});
