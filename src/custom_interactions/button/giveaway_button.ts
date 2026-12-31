/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { handleGiveawayComponent } from '@/giveaways/flow.js'
import { giveaway_component_id } from '@/giveaways/messages.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: giveaway_component_id,
    type: Discord.InteractionType.MessageComponent,
    data: undefined,
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.inCachedGuild()) return;
        if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;

        await handleGiveawayComponent(interaction);
    },
});
